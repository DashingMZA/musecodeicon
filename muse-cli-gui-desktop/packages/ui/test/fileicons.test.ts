import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fileIconTone, folderTone } from "../src/model/fileicons.js";

describe("fileicons", () => {
  it("colors common languages by convention", () => {
    assert.match(fileIconTone("app.js", true), /text-yellow-600/);
    assert.match(fileIconTone("app.ts", true), /text-blue-600/);
    assert.match(fileIconTone("app.py", true), /text-green-600/);
    assert.match(fileIconTone("main.rs", true), /text-stone-500/);
    assert.match(fileIconTone("main.go", true), /text-teal-600/);
    assert.match(fileIconTone("App.java", true), /text-red-600/);
  });

  it("colors data, docs and web files distinctly", () => {
    assert.match(fileIconTone("data.json", false), /text-amber-600/);
    assert.match(fileIconTone("README.md", false), /text-sky-600/);
    assert.match(fileIconTone("index.html", false), /text-orange-600/);
    assert.match(fileIconTone("app.css", false), /text-cyan-600/);
    assert.match(fileIconTone("app.scss", false), /text-fuchsia-600/);
    assert.match(fileIconTone("run.sh", true), /text-emerald-600/);
  });

  it("colors media by kind", () => {
    assert.match(fileIconTone("shot.png", false), /text-pink-600/);
    assert.match(fileIconTone("clip.mp4", false), /text-rose-600/);
    assert.match(fileIconTone("take.mp3", false), /text-violet-600/);
    assert.match(fileIconTone("doc.pdf", false), /text-red-600/);
  });

  it("colors logs, licenses, markdown and binaries their own tones", () => {
    assert.match(fileIconTone("server.log", false), /text-amber-600/);
    assert.match(fileIconTone("LICENSE", false), /text-lime-600/);
    assert.match(fileIconTone("LICENSE-MIT", false), /text-lime-600/);
    assert.match(fileIconTone("LICENSE.md", false), /text-lime-600/);
    assert.match(fileIconTone("License.txt", false), /text-lime-600/);
    assert.match(fileIconTone("guide.md", false), /text-sky-600/);
    assert.match(fileIconTone("setup.exe", false), /text-red-600/);
    assert.match(fileIconTone("app.dll", false), /text-orange-600/);
    assert.match(fileIconTone("notes.txt", false), /text-teal-600/);
    assert.match(fileIconTone("data.yml", false), /text-red-600/);
  });

  it("prefers exact names, then basenames, then extensions", () => {
    assert.match(fileIconTone("Dockerfile", false), /text-blue-600/);
    assert.match(fileIconTone("Makefile", true), /text-red-600/);
    assert.match(fileIconTone(".gitignore", false), /text-orange-600/);
    assert.match(fileIconTone("docker-compose.yml", false), /text-blue-600/);
    assert.match(fileIconTone("AUTHORS.txt", false), /text-lime-600/);
    assert.match(fileIconTone("UPPER.TS", true), /text-blue-600/);
  });

  it("never leaves a file white: unknowns hash to a stable chromatic tone", () => {
    for (const name of ["weird.zzz", ".envrc", "data.blorp", "archive.tar.zst", "Makefile2", "a"]) {
      for (const code of [true, false]) {
        const tone = fileIconTone(name, code);
        assert.doesNotMatch(tone, /text-subtle/, `${name} is white`);
        assert.match(tone, /text-[a-z]+-600/, `${name} has a light tone`);
        assert.match(tone, /dark:text-[a-z]+-400/, `${name} has a dark tone`);
      }
      assert.equal(fileIconTone(name, true), fileIconTone(name, false), `${name} is stable`);
    }
  });

  it("paints folders purposes by name and everything else a stable color", () => {
    assert.match(folderTone(".git"), /text-orange-600/);
    assert.match(folderTone("API"), /text-sky-600/);
    assert.match(folderTone("server"), /text-violet-600/);
    assert.match(folderTone("scripts"), /text-emerald-600/);
    assert.match(folderTone("config"), /text-slate-500/);
    assert.match(folderTone("docs"), /text-blue-600/);
    assert.match(folderTone("tests"), /text-green-600/);
    assert.match(folderTone("assets"), /text-pink-600/);
    assert.match(folderTone("components"), /text-cyan-600/);
    assert.match(folderTone("dist"), /text-stone-500/);
  });

  it("never leaves a folder white or default gold", () => {
    for (const name of ["src", "bridge-gui", "anything-at-all", "node_modules", ".vscode", "My Folder"]) {
      const tone = folderTone(name);
      assert.doesNotMatch(tone, /text-subtle/, `${name} is white`);
      assert.match(tone, /dark:text-[a-z]+-400/, `${name} has a dark tone`);
      assert.equal(folderTone(name), tone, `${name} is stable`);
    }
  });

  it("spreads neighboring folders across tones", () => {
    const tones = new Set(["bridge-gui", "daemon", "server", "packages", "scripts", "migrate", "notes"].map(folderTone));
    assert.ok(tones.size >= 5, `expected a spread, got ${tones.size} distinct tones`);
  });

  it("ships a dark pair with every tone", () => {
    for (const tone of [fileIconTone("a.ts", true), folderTone("src"), fileIconTone("weird.zzz", false)]) {
      assert.match(tone, /dark:text-\w+-400/);
    }
  });
});
