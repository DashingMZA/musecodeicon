import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chimeFor, chimeNotes, type ChimeKind } from "../src/model/chime.js";

describe("chime", () => {
  it("rings done, failed, or ask for each announcement", () => {
    assert.equal(chimeFor({ kind: "finished", sessionId: "s", thread: "t", failed: false }), "done");
    assert.equal(chimeFor({ kind: "finished", sessionId: "s", thread: "t", failed: true }), "failed");
    assert.equal(chimeFor({ kind: "approval", sessionId: "s", thread: "t" }), "ask");
    assert.equal(chimeFor({ kind: "question", sessionId: "s", thread: "t" }), "ask");
    assert.equal(chimeFor({ kind: "goal", sessionId: "s", thread: "t", status: "complete" }), "done");
    assert.equal(chimeFor({ kind: "goal", sessionId: "s", thread: "t", status: "stalled" }), "ask");
  });

  it("scores playable notes for every chime", () => {
    for (const kind of ["done", "failed", "ask"] as const satisfies ChimeKind[]) {
      const notes = chimeNotes(kind);
      assert.ok(notes.length >= 2, kind);
      for (const note of notes) {
        assert.ok(note.freq > 0 && note.freq < 20000, `${kind} freq`);
        assert.ok(note.ms > 0, `${kind} length`);
        assert.ok(note.gap >= 0, `${kind} gap`);
      }
    }
  });
});
