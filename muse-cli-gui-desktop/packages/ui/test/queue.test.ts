import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { queueDropIndex } from "../src/model/queue.js";

describe("queue drop target", () => {
  const ids = ["a", "b", "c"];

  it("moves up when dropped over a row's top half", () => {
    assert.equal(queueDropIndex(ids, "c", "a", false), 0);
    assert.equal(queueDropIndex(ids, "c", "b", false), 1);
  });

  it("moves down when dropped over a row's bottom half", () => {
    assert.equal(queueDropIndex(ids, "a", "b", true), 1);
    assert.equal(queueDropIndex(ids, "a", "c", true), 2);
    assert.equal(queueDropIndex(ids, "b", "c", true), 2);
  });

  it("stays put on a drop that changes nothing", () => {
    assert.equal(queueDropIndex(ids, "a", "b", false), null, "already before b");
    assert.equal(queueDropIndex(ids, "b", "b", false), null, "onto itself");
    assert.equal(queueDropIndex(ids, "b", "b", true), null, "past itself");
  });

  it("lands at the end past the last row", () => {
    assert.equal(queueDropIndex(ids, "a", null, true), 2);
    assert.equal(queueDropIndex(ids, "c", null, true), null, "already last");
  });

  it("ignores unknown rows", () => {
    assert.equal(queueDropIndex(ids, "zzz", "a", false), null);
    assert.equal(queueDropIndex(ids, "a", "zzz", false), null);
  });
});
