import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { splitBatch } from "../src/model/batch.js";

describe("splitBatch", () => {
  it("splits on dash-only lines, trimmed, empties dropped", () => {
    assert.deepEqual(splitBatch("one\n---\ntwo"), ["one", "two"]);
    assert.deepEqual(splitBatch("  one  \n  ---  \n\n---\ntwo\n"), ["one", "two"]);
    assert.deepEqual(splitBatch("no marker here"), ["no marker here"]);
    assert.deepEqual(splitBatch("---\n---"), []);
    assert.deepEqual(splitBatch(""), []);
  });

  it("keeps dashes inside fenced blocks", () => {
    assert.deepEqual(splitBatch("```\n---\n```\n---\nreal"), ["```\n---\n```", "real"]);
  });

  it("handles windows line endings", () => {
    assert.deepEqual(splitBatch("one\r\n---\r\ntwo"), ["one", "two"]);
  });
});
