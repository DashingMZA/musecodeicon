import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildPolishPrompt, isPolishMode, limitPolishText, sanitizePolish } from "../src/polish.js";

describe("polish", () => {
  it("leads with instructions and names the mode", () => {
    for (const mode of ["tighten", "expand", "tone"] as const) {
      const prompt = buildPolishPrompt("  fix it ", mode);
      assert.ok(prompt.startsWith("Rewrite the user's draft"), "instruction first, never the draft");
      assert.ok(prompt.includes("fix it"));
      assert.ok(!prompt.includes("  fix it "), "the draft is trimmed");
    }
    assert.ok(buildPolishPrompt("x", "tighten").includes("fewer words"));
    assert.ok(buildPolishPrompt("x", "expand").includes("detailed request"));
    assert.ok(buildPolishPrompt("x", "tone").includes("grammar"));
  });

  it("accepts only the three modes", () => {
    assert.equal(isPolishMode("tighten"), true);
    assert.equal(isPolishMode("summarize"), false);
    assert.equal(isPolishMode(null), false);
  });

  it("caps long drafts head and tail", () => {
    assert.equal(limitPolishText("short", 100), "short");
    const capped = limitPolishText("a".repeat(100), 40);
    assert.ok(capped.length <= 40);
    assert.ok(capped.includes("[Content truncated]"));
  });

  it("cleans labels and quotes, and rejects empties", () => {
    assert.equal(sanitizePolish('Rewritten draft: "Fix it."'), "Fix it.");
    assert.equal(sanitizePolish("  Just text.  "), "Just text.");
    assert.equal(sanitizePolish("   "), null);
    assert.equal(sanitizePolish('""'), null);
  });
});
