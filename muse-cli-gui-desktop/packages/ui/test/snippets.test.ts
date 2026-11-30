import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { countPlaceholders, expandSnippet, snippetContext } from "../src/model/snippets.js";

const CTX = snippetContext(new Date(2026, 4, 9, 8, 7), "/work/app");

describe("snippets", () => {
  it("expands placeholders and returns tab stops in number order", () => {
    const { text, stops } = expandSnippet("Fix ${2:the footer} in ${1:app} $0", CTX);
    assert.equal(text, "Fix the footer in app ");
    assert.deepEqual(
      stops.map((s) => text.slice(s.start, s.end)),
      ["app", "the footer", ""],
    );
  });

  it("mirrors defined placeholders and leaves the rest literal", () => {
    assert.equal(expandSnippet("Say $1 twice: ${1:hi}", CTX).text, "Say hi twice: hi");
    assert.equal(expandSnippet("echo $1 and ${name} and ${2:ok", CTX).text, "echo $1 and ${name} and ${2:ok");
  });

  it("expands the date family and the working directory", () => {
    assert.equal(expandSnippet("Standup ${date} ${time} ${datetime} ${cwd}", CTX).text, "Standup 2026-05-09 08:07 2026-05-09 08:07 /work/app");
  });

  it("keeps plain text untouched with no stops", () => {
    assert.deepEqual(expandSnippet("just words", CTX), { text: "just words", stops: [] });
  });

  it("counts distinct fields without the final caret", () => {
    assert.equal(countPlaceholders("a ${1:x} b ${2} c ${1:y} $0"), 2);
    assert.equal(countPlaceholders("nothing here"), 0);
  });

  it("stamps dates locale-independently", () => {
    assert.deepEqual(snippetContext(new Date(2026, 0, 2, 3, 4), "c"), {
      date: "2026-01-02",
      time: "03:04",
      datetime: "2026-01-02 03:04",
      cwd: "c",
    });
  });
});
