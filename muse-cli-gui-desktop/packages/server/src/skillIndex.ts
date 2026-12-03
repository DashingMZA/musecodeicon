import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { firstSentence, parseFrontmatter, type FolderSkill } from "./skills.js";

/** Bumped when the cached shape changes, so an old file is rebuilt rather than misread. */
const INDEX_VERSION = 1;
/** How long a cached index is trusted before it is rebuilt in the background. */
export const INDEX_TTL_MS = 15 * 60 * 1000;
/** Skill files read at once: enough parallel reads to hide the latency of tens of thousands of them. */
const READ_CONCURRENCY = 16;

/** Where an index stands: what it holds, how much of the folder it managed to read, and why not. */
export interface SkillIndexStatus {
  /** `scanning` while a build runs; it can serve a previous build at the same time. */
  state: "idle" | "scanning" | "ready";
  /** Folders the index has opened; equal to `total` only when nothing was missed. */
  scanned: number;
  /** Folders on disk when the index was built. */
  total: number;
  /** True when every folder on disk was read, so a short answer really is the whole answer. */
  complete: boolean;
  indexedAt: number | null;
  /** Where the cache lives, or null for a server that keeps it in memory only. */
  cacheFile: string | null;
  /** Why the last build failed, when it did; the previous index stays in use if there was one. */
  error: string | null;
}

/** One page of matches from the index, with what it covers so a count never passes for a total. */
export interface SkillSearchResult {
  skills: FolderSkill[];
  /** Folders the index read when it was built. */
  examined: number;
  /** Folders on disk at that moment. */
  total: number;
  /** Offset of the next page of matches, or null at the end of them. */
  next: number | null;
  complete: boolean;
  indexedAt: number;
}

interface CachedIndex {
  version: number;
  dirs: string[];
  indexedAt: number;
  total: number;
  read: number;
  skills: FolderSkill[];
}

/**
 * Every skill folder on the machine, read once in the background and kept in memory, with a copy on
 * disk so the next start is instant.
 *
 * The paged scan in `skills.ts` reads a slice per request and stops a search at a folder budget. This
 * exists for the other job: a search that covers the whole folder without making the strip wait. It
 * is built off the request path, published in one assignment so a half-built index is never served,
 * and it reports how much it read so a partial index cannot pass for a complete one.
 */
export class SkillIndex {
  private data: CachedIndex | null = null;
  private scan: Promise<void> | null = null;
  private load: Promise<void> | null = null;
  private progress = { read: 0, total: 0 };
  private error: string | null = null;

  constructor(private readonly options: { dirs: () => string[]; cacheFile: string | null }) {}

  status(): SkillIndexStatus {
    const data = this.data;
    return {
      state: this.scan ? "scanning" : data ? "ready" : "idle",
      scanned: data ? data.read : this.progress.read,
      total: data ? data.total : this.progress.total,
      complete: data ? data.read >= data.total : false,
      indexedAt: data?.indexedAt ?? null,
      cacheFile: this.options.cacheFile,
      error: this.error,
    };
  }

  /**
   * Answer with the index, starting (or refreshing) a build when there is none.
   *
   * Never waits for a scan: the first call of a fresh install returns `scanning` and the build runs
   * behind it, so the cache can serve an older copy in the meantime instead of blocking the strip.
   */
  async ensure(): Promise<SkillIndexStatus> {
    if (!this.data) {
      this.load ??= this.readCache();
      await this.load;
    }
    const dirs = this.options.dirs();
    const stale =
      this.data === null ||
      this.data.indexedAt + INDEX_TTL_MS < Date.now() ||
      !sameDirs(this.data.dirs, dirs);
    if (stale) {
      this.startScan(dirs);
    }
    return this.status();
  }

  /** Matches across the whole index; null when there is nothing built yet. */
  search(query: string, offset: number, limit: number): SkillSearchResult | null {
    const data = this.data;
    if (!data) {
      return null;
    }
    const needle = query.trim().toLowerCase();
    const matches =
      needle === ""
        ? data.skills
        : data.skills.filter((skill) => `${skill.name} ${skill.displayName} ${skill.description}`.toLowerCase().includes(needle));
    const start = Math.max(0, offset);
    const skills = matches.slice(start, start + limit);
    const end = start + skills.length;
    return {
      skills,
      examined: data.read,
      total: data.total,
      next: end < matches.length ? end : null,
      complete: data.read >= data.total,
      indexedAt: data.indexedAt,
    };
  }

  /** The cached index no longer describes the folders, so the next `ensure()` rebuilds it. */
  invalidate(): void {
    this.data = null;
    this.load = null;
    this.progress = { read: 0, total: 0 };
    this.error = null;
  }

  /** Waits for a running build; for tests, which cannot poll a background scan. */
  async settle(): Promise<void> {
    while (this.scan) {
      await this.scan;
    }
  }

  private startScan(dirs: string[]): void {
    if (this.scan) {
      return;
    }
    this.error = null;
    this.scan = this.build(dirs)
      .catch((error: unknown) => {
        this.error = error instanceof Error ? error.message : String(error);
      })
      .finally(() => {
        this.scan = null;
      });
  }

  private async build(dirs: string[]): Promise<void> {
    const entries: Array<{ dir: string; name: string }> = [];
    for (const dir of dirs) {
      let names: string[];
      try {
        names = await readdir(dir);
      } catch {
        continue;
      }
      for (const name of names.filter((entry) => !entry.startsWith(".")).sort()) {
        entries.push({ dir, name });
      }
    }
    this.progress = { read: 0, total: entries.length };
    // Filled by index so the index keeps folder order however the reads interleave.
    const found: Array<FolderSkill | null> = new Array<FolderSkill | null>(entries.length).fill(null);
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < entries.length) {
        const at = cursor;
        cursor += 1;
        const entry = entries[at] as { dir: string; name: string };
        found[at] = await readSkillFile(join(entry.dir, entry.name, "SKILL.md"), entry.name);
        this.progress.read += 1;
      }
    };
    const workers = Math.min(READ_CONCURRENCY, Math.max(1, entries.length));
    await Promise.all(Array.from({ length: workers }, worker));
    // Published in one step: a reader never sees half a build.
    this.data = {
      version: INDEX_VERSION,
      dirs,
      indexedAt: Date.now(),
      total: entries.length,
      read: this.progress.read,
      skills: found.filter((skill): skill is FolderSkill => skill !== null),
    };
    await this.saveCache();
  }

  private async readCache(): Promise<void> {
    const file = this.options.cacheFile;
    if (!file) {
      return;
    }
    try {
      const parsed = JSON.parse(await readFile(file, "utf8")) as CachedIndex;
      // A file from another version, or one truncated mid-write, is ignored rather than trusted.
      // Every field the scan consults is checked: dirs feeds the reuse test, indexedAt the freshness one.
      if (
        parsed.version !== INDEX_VERSION ||
        !Array.isArray(parsed.skills) ||
        typeof parsed.read !== "number" ||
        !Array.isArray(parsed.dirs) ||
        typeof parsed.indexedAt !== "number"
      ) {
        return;
      }
      this.data = parsed;
    } catch {
      // No cache yet, or one that cannot be read: the scan writes a fresh one.
    }
  }

  private async saveCache(): Promise<void> {
    const file = this.options.cacheFile;
    const data = this.data;
    if (!file || !data) {
      return;
    }
    const temp = `${file}.${process.pid}.tmp`;
    try {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(temp, JSON.stringify(data), "utf8");
      await rename(temp, file);
    } catch {
      // A cache that cannot be written costs the next start a scan, not this one.
      await unlink(temp).catch(() => undefined);
    }
  }
}

/** One SKILL.md as an index entry; null when the folder holds no readable one. */
async function readSkillFile(file: string, folder: string): Promise<FolderSkill | null> {
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > 1024 * 1024) {
      return null;
    }
    const text = await readFile(file, "utf8");
    const { data, body } = parseFrontmatter(text);
    const name = data["name"]?.trim() || folder;
    const description =
      data["description"]?.trim() || body.split("\n").map((line) => line.trim()).find((line) => line.length > 0) || "";
    return {
      id: `folder:${folder}`,
      name,
      displayName: name,
      description,
      shortDescription: firstSentence(description),
      path: file,
    };
  } catch {
    return null;
  }
}

function sameDirs(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((dir, index) => dir === b[index]);
}
