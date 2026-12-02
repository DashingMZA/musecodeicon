import { useCallback, useEffect, useRef, useState } from "react";
import { useApp, useController } from "../../app/context.js";
import { errorMessage } from "../../client.js";
import { seedTone } from "../../model/fileicons.js";
import type { SkillEntry, SkillSearchView } from "../../types.js";
import { PuzzlePieceIcon, TrashIcon } from "../ui/icons.js";
import { Button, cn } from "../ui/primitives.js";

/** One more folder of skills to keep, by typed path. The server refuses what is not a folder. */
export function SkillFolderForm() {
  const controller = useController();
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const clean = path.trim();
    if (!clean || busy) {
      return;
    }
    setBusy(true);
    try {
      await controller.addSkillFolder(clean);
      setPath("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <input
        type="text"
        value={path}
        onChange={(e) => setPath(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            void add();
          }
        }}
        placeholder="D:\skills  or  ~/skills"
        aria-label="Skill folder path"
        spellCheck={false}
        className="h-7 min-w-0 flex-1 rounded-md bg-sunken px-2 font-mono text-xs text-fg outline-none placeholder:text-subtle focus-visible:ring-2 focus-visible:ring-accent"
      />
      <Button size="sm" variant="secondary" disabled={!path.trim() || busy} onClick={() => void add()}>
        Add
      </Button>
    </div>
  );
}

/** Kept folders with remove buttons, plus what the shared agents folder contributes. */
export function SkillFolderRows() {
  const controller = useController();
  const folders = useApp((s) => s.skillFolders);
  if (!folders) {
    return <p className="text-xs text-subtle">Loading…</p>;
  }
  return (
    <div className="flex w-full flex-col gap-1">
      <div className="flex items-center gap-2 text-xs">
        <PuzzlePieceIcon size={13} className="shrink-0 text-subtle" />
        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted" title={folders.agentsDir}>
          {folders.agentsDir}
        </span>
        {/* A capped scan must say so here; a bare "1,000 skills" reads as the whole folder. */}
        <span className="shrink-0 tabular-nums text-2xs text-subtle">
          {!folders.agentsFound
            ? "not found"
            : folders.agentsTruncated
              ? `${folders.agentsCount.toLocaleString()} of ${(folders.agentsTotal ?? 0).toLocaleString()} scanned`
              : `${folders.agentsCount} skill${folders.agentsCount === 1 ? "" : "s"}`}
        </span>
      </div>
      {folders.agentsTruncated ? (
        <p className="pl-5 text-2xs text-warn-text">
          Only the first {folders.agentsCount.toLocaleString()} folders are read.{" "}
          {Math.max(0, (folders.agentsTotal ?? 0) - folders.agentsCount).toLocaleString()} more were not scanned.
        </p>
      ) : null}
      {folders.folders.map((folder) => (
        <div key={folder} className="group flex items-center gap-2 text-xs">
          <PuzzlePieceIcon size={13} className={cn("shrink-0", seedTone(folder))} />
          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-fg" title={folder}>
            {folder}
          </span>
          <button
            type="button"
            aria-label={`Remove ${folder}`}
            title="Stop scanning this folder"
            onClick={() => void controller.removeSkillFolder(folder)}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-subtle transition-colors hover:bg-hover hover:text-fg"
          >
            <TrashIcon size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

/**
 * A workspace's skills for picking: click one to start typing its /command in the composer.
 *
 * Paged, one slice at a time: the folder on this machine holds far more skills than a browser should
 * hold at once, so the list grows as it is scrolled and the request carries only the page asked for.
 */
export function WorkspaceSkills(props: { sessionId: string; cwd: string; onPick: () => void; query?: string }) {
  const controller = useController();
  const query = (props.query ?? "").trim();
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [next, setNext] = useState<number | null>(0);
  /** Folders the search has actually opened here, so a short answer can say how short it is. */
  const [examined, setExamined] = useState(0);
  /** True when the scan stopped at its folder budget with folders left unread. */
  const [capped, setCapped] = useState(false);
  /** Where a search's answer came from, and whether the index behind it was still building. */
  const [source, setSource] = useState<SkillSearchView["source"] | null>(null);
  const [indexState, setIndexState] = useState<SkillSearchView["state"] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sentinel = useRef<HTMLLIElement>(null);
  const busy = useRef(false);
  const load = useCallback(
    async (offset: number) => {
      if (busy.current) {
        return;
      }
      busy.current = true;
      setLoading(true);
      try {
        // Browsing reads a page of folders; a search asks the index, which covers every folder it read.
        const page =
          query === "" ? await controller.skillPage(props.cwd, offset, query) : await controller.searchSkills(offset, query);
        setSkills((previous) => (offset === 0 ? page.skills : [...previous, ...page.skills]));
        setTotal(page.total);
        setNext(page.next);
        setExamined((previous) => (offset === 0 ? page.examined : previous + page.examined));
        setCapped(page.capped);
        if (query !== "") {
          const search = page as SkillSearchView;
          setSource(search.source);
          setIndexState(search.state);
        }
        setError(null);
      } catch (caught) {
        setError(errorMessage(caught));
      } finally {
        busy.current = false;
        setLoading(false);
      }
    },
    [controller, props.cwd, query],
  );
  // A new folder or a new search starts the list again from the first page.
  useEffect(() => {
    setSkills([]);
    setTotal(null);
    setNext(0);
    setExamined(0);
    setCapped(false);
    setSource(null);
    setIndexState(null);
    setError(null);
    void load(0);
  }, [load]);
  // Opening the strip is what starts the index build on a fresh install; it runs behind this list.
  useEffect(() => {
    void controller.skillIndexStatus().catch(() => undefined);
  }, [controller]);
  // The next page is asked for when the end of the list comes into view.
  useEffect(() => {
    const node = sentinel.current;
    if (!node || next === null || next === 0 || loading) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void load(next);
        }
      },
      { rootMargin: "160px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [next, loading, load]);
  const pick = (skill: SkillEntry) => {
    controller.prefillComposer(props.sessionId, `/${skill.name} `);
    props.onPick();
  };
  if (error) {
    return <p className="px-2 py-1 text-xs text-subtle">{error}</p>;
  }
  if (skills.length === 0) {
    const searched = examined.toLocaleString();
    return (
      <p className="px-2 py-1 text-xs text-subtle">
        {loading
          ? "Loading skills…"
          : query === ""
            ? "No skills here. Add a folder below."
            : total !== null && examined < total
              ? `No match for “${query}” in the first ${searched} of ${total.toLocaleString()} folders searched — type more of the name to narrow it.`
              : `No match for “${query}” in ${searched} folder${examined === 1 ? "" : "s"} searched.`}
      </p>
    );
  }
  const unscanned = total === null ? 0 : Math.max(0, total - examined);
  return (
    <>
      <p className="px-2 pt-1 pb-0.5 text-2xs tabular-nums text-subtle">
        {query === ""
          ? `${skills.length.toLocaleString()} of ${total === null ? "…" : total.toLocaleString()} skills`
          : `${skills.length.toLocaleString()} match${skills.length === 1 ? "" : "es"} in ${examined.toLocaleString()} of ${
              total === null ? "…" : total.toLocaleString()
            } folders searched`}
      </p>
      {query !== "" && indexState === "scanning" ? (
        <p className="px-2 pb-1 text-2xs text-subtle">
          The skill index is still being built, so this search read the folders directly.
        </p>
      ) : null}
      {query !== "" && capped && unscanned > 0 ? (
        // The scan budget is real: a folder it never opened could hold a match, so say so plainly.
        <p className="px-2 pb-1 text-2xs text-warn-text">
          The search stopped after {examined.toLocaleString()} of {total?.toLocaleString()} folders, so a match could
          still be in the {unscanned.toLocaleString()} it did not read. Scroll for more, or add more of the name.
        </p>
      ) : null}
      <ul className="max-h-64 overflow-y-auto">
      {skills.map((skill) => (
        <li key={skill.id}>
          <button
            type="button"
            onClick={() => pick(skill)}
            title={skill.description || skill.name}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent-text/10 focus-visible:bg-accent-text/10 focus-visible:outline-none"
          >
            <PuzzlePieceIcon size={13} className={cn("shrink-0", seedTone(skill.name))} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-mono text-[11.5px] text-fg">/{skill.name}</span>
              {skill.shortDescription || skill.description ? (
                <span className={cn("block truncate text-2xs text-subtle")}>{skill.shortDescription || skill.description}</span>
              ) : null}
            </span>
            {skill.scope === "folder" ? (
              <span className="shrink-0 rounded bg-accent-text px-1 py-px text-2xs font-semibold text-black">folder</span>
            ) : null}
          </button>
        </li>
        ))}
        <li ref={sentinel} className="px-2 py-1 text-2xs text-subtle">
          {next === null
            ? query === ""
              ? "End of list"
              : `End of matches in ${examined.toLocaleString()} folder${examined === 1 ? "" : "s"}`
            : loading
              ? "Loading more…"
              : capped
                ? "Scroll to search the next folders"
                : "Scroll for more"}
        </li>
      </ul>
    </>
  );
}
