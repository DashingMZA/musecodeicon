import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SUGGEST_SUFFIX, fallbackSuggestions, parseSuggestions, stripSuggestions } from "../src/model/suggestions.js";

describe("suggestions", () => {
  it("parses label|full lines", () => {
    const text = "Done.\n[SUGGEST]\nFix everywhere | Apply the fix to every page and verify\nRun tests | Run the full suite\n[/SUGGEST]";
    assert.deepEqual(parseSuggestions(text), [
      { label: "Fix everywhere", full: "Apply the fix to every page and verify" },
      { label: "Run tests", full: "Run the full suite" },
    ]);
  });

  it("sends plain lines as written", () => {
    const text = "Done.\n[SUGGEST]\nReview the diff\nRun the tests\nExplain why\n[/SUGGEST]";
    assert.deepEqual(parseSuggestions(text), [
      { label: "Review the diff", full: "Review the diff" },
      { label: "Run the tests", full: "Run the tests" },
      { label: "Explain why", full: "Explain why" },
    ]);
  });

  it("strips bullets, numbers and caps at three", () => {
    assert.deepEqual(parseSuggestions("[SUGGEST]\n- one\n2. two\n* three\n4) four\n[/SUGGEST]").map((s) => s.label), [
      "one",
      "two",
      "three",
    ]);
  });

  it("reads a lowercase or unclosed block", () => {
    assert.deepEqual(parseSuggestions("Done.\n[suggest]\nDo the thing\n[/suggest]").map((s) => s.label), ["Do the thing"]);
    assert.deepEqual(parseSuggestions("Done.\n[SUGGEST]\nDo the thing").map((s) => s.label), ["Do the thing"]);
  });

  it("ignores a lone mention of the tag", () => {
    assert.deepEqual(parseSuggestions("Use [SUGGEST] blocks for follow-ups."), []);
    assert.equal(stripSuggestions("Use [SUGGEST] blocks for follow-ups."), "Use [SUGGEST] blocks for follow-ups.");
  });

  it("caps labels short and full prompts long", () => {
    const label = "L".repeat(200);
    const full = "F".repeat(600);
    const [only] = parseSuggestions(`[SUGGEST]\n${label} | ${full}\n[/SUGGEST]`);
    assert.equal(only?.label.length, 80);
    assert.equal(only?.full.length, 500);
  });

  it("returns empty without a block", () => {
    assert.deepEqual(parseSuggestions("plain reply"), []);
  });

  it("strip removes the block and collapses gaps", () => {
    assert.equal(stripSuggestions("Done.\n\n[SUGGEST]\na\n[/SUGGEST]\n\nThanks."), "Done.\n\nThanks.");
  });

  it("strip removes lowercase and unclosed blocks", () => {
    assert.equal(stripSuggestions("Done.\n[suggest]\nDo it\n[/suggest]"), "Done.");
    assert.equal(stripSuggestions("Done.\n[SUGGEST]\nDo it"), "Done.");
  });

  it("strip leaves plain text alone", () => {
    assert.equal(stripSuggestions("hello"), "hello");
  });

  it("fallbacks always offer three", () => {
    const chips = fallbackSuggestions();
    assert.equal(chips.length, 3);
    assert.ok(chips.every((chip) => chip.label === chip.full));
  });

  it("tunes fallbacks to the task mode", () => {
    assert.equal(fallbackSuggestions("plan")[0]?.label, "Turn this plan into numbered build steps");
    assert.equal(fallbackSuggestions("research")[0]?.label, "Go deeper on the first finding");
    assert.equal(fallbackSuggestions("debug")[0]?.label, "Run the reproduction again to confirm");
    assert.deepEqual(fallbackSuggestions("build"), fallbackSuggestions());
    assert.deepEqual(fallbackSuggestions("supervised"), fallbackSuggestions());
  });

  it("suffix instructs the model", () => {
    assert.match(SUGGEST_SUFFIX, /\[SUGGEST\]/);
    assert.match(SUGGEST_SUFFIX, /\|/);
  });
});
