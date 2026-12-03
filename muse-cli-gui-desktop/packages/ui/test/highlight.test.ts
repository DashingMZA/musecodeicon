import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { highlightCode } from "../src/components/ui/Markdown.js";

describe("code highlighting", () => {
  it("escapes markup inside code so highlighted blocks cannot script the page", () => {
    const html = highlightCode('<script>alert(1)</script>', "js");
    assert.ok(html !== null);
    assert.ok(!html.includes("<script>"), html);
    assert.ok(html.includes("&lt;"), html);
    assert.ok(html.includes("&gt;"), html);
  });

  it("leaves plain text to React when there is nothing to highlight", () => {
    assert.equal(highlightCode("", "js"), null);
    assert.equal(highlightCode("const a = 1;", null), null);
    assert.equal(highlightCode("x".repeat(2001), "js"), null);
  });
});
