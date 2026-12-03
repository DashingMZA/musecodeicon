import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { externalHref } from "../src/app/links.js";

describe("external links", () => {
  const origin = "http://127.0.0.1:3127";

  it("passes outside web and mail links through, and keeps the app's own links inside", () => {
    assert.equal(externalHref("https://example.com/a", origin), "https://example.com/a");
    assert.equal(externalHref("mailto:a@b.c", origin), "mailto:a@b.c");
    assert.equal(externalHref("/api/files/read?cwd=x", origin), null);
    assert.equal(externalHref("http://127.0.0.1:3127/about", origin), null);
    assert.equal(externalHref("#section", origin), null);
  });

  it("never hands scriptable or unparsable targets to the opener", () => {
    assert.equal(externalHref("javascript:alert(1)", origin), null);
    assert.equal(externalHref("data:text/html,<script>alert(1)</script>", origin), null);
    assert.equal(externalHref("file:///etc/passwd", origin), null);
    assert.equal(externalHref("https://", origin), null);
  });
});
