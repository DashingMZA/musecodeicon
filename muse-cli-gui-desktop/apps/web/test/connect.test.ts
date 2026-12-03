import { describe, it } from "node:test";
import assert from "node:assert/strict";

function browser(): void {
  const globals = globalThis as Record<string, unknown>;
  globals["window"] = {
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { search: "", pathname: "/", hash: "" },
    history: { replaceState: () => {} },
  };
}

describe("connect address", () => {
  it("trims a typed origin to scheme plus host", async () => {
    browser();
    const { asOrigin } = await import("../src/Connect.js");
    assert.equal(asOrigin("https://box.example:3127"), "https://box.example:3127");
    assert.equal(asOrigin("  https://box.example:3127/ "), "https://box.example:3127");
    assert.equal(asOrigin("https://box.example:3127/some/path?q=1"), "https://box.example:3127");
    assert.equal(asOrigin("http://127.0.0.1:3127"), "http://127.0.0.1:3127");
  });

  it("treats an empty address as the serving origin and rejects non-URLs", async () => {
    browser();
    const { asOrigin } = await import("../src/Connect.js");
    assert.equal(asOrigin(""), "");
    assert.equal(asOrigin("   "), "");
    assert.equal(asOrigin("box.example:3127"), null);
    assert.equal(asOrigin("not a url"), null);
  });
});
