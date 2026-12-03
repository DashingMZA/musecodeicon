import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SkillIndex } from "../src/skillIndex.js";

async function warmCache() {
  const dir = await mkdtemp(join(tmpdir(), "musecodeicon-skillindex-"));
  const skills = join(dir, "skills");
  await mkdir(join(skills, "demo"), { recursive: true });
  await writeFile(join(skills, "demo", "SKILL.md"), "---\nname: demo\ndescription: Demo skill\n---\nBody.\n");
  const cacheFile = join(dir, "index.json");
  const warm = new SkillIndex({ dirs: () => [skills], cacheFile });
  await warm.ensure();
  await warm.settle();
  return { skills, cacheFile };
}

describe("skill index cache", () => {
  it("ignores a cache missing the fields the scan consults", async () => {
    const { skills, cacheFile } = await warmCache();
    const cached = JSON.parse(await readFile(cacheFile, "utf8")) as Record<string, unknown>;
    delete cached["dirs"];
    delete cached["indexedAt"];
    await writeFile(cacheFile, JSON.stringify(cached));
    const index = new SkillIndex({ dirs: () => [skills], cacheFile });
    const status = await index.ensure();
    assert.equal(status.state, "scanning", "a partial cache never serves; a fresh scan starts");
    await index.settle();
  });

  it("reuses a complete cache without rescanning", async () => {
    const { skills, cacheFile } = await warmCache();
    const index = new SkillIndex({ dirs: () => [skills], cacheFile });
    const status = await index.ensure();
    assert.equal(status.state, "ready");
    assert.equal(status.complete, true);
  });
});
