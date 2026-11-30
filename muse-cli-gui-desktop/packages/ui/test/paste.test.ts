import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectPasteLanguage, fencePaste, isBareUrl, looksLikeCode } from "../src/model/paste.js";

describe("smart paste", () => {
  it("recognizes bare urls", () => {
    assert.equal(isBareUrl("https://example.com/a"), true);
    assert.equal(isBareUrl("  http://x.co  "), true);
    assert.equal(isBareUrl("see https://example.com"), false);
    assert.equal(isBareUrl("https://a.com\nhttps://b.com"), false);
    assert.equal(isBareUrl("not a url"), false);
  });

  it("spots code and leaves prose alone", () => {
    assert.equal(looksLikeCode("const a = 1;\nconst b = 2;"), true);
    assert.equal(looksLikeCode("def f():\n    return 1"), true);
    assert.equal(looksLikeCode("one line with a brace {"), false);
    assert.equal(looksLikeCode("First line.\nSecond line here."), false);
    assert.equal(looksLikeCode("```js\ncode\n```"), false, "already fenced");
    assert.equal(looksLikeCode("https://example.com"), false);
  });

  it("detects common languages", () => {
    assert.equal(detectPasteLanguage("const a = 1;\nfoo => bar"), "ts");
    assert.equal(detectPasteLanguage("const A = () => <View x>"), "tsx");
    assert.equal(detectPasteLanguage("def f():\n    pass"), "py");
    assert.equal(detectPasteLanguage("fn main() {\n}"), "rust");
    assert.equal(detectPasteLanguage("package main\nfunc f() {}"), "go");
    assert.equal(detectPasteLanguage("SELECT * FROM t;"), "sql");
    assert.equal(detectPasteLanguage('{"a": 1}'), "json");
    assert.equal(detectPasteLanguage("key: value\nother: 2"), "yaml");
    assert.equal(detectPasteLanguage("#!/bin/bash\necho hi"), "sh");
    assert.equal(detectPasteLanguage("mystery lines\nhere {"), "");
  });

  it("fences with the detected language", () => {
    assert.equal(fencePaste("const a = 1;\nconst b = 2;"), "```ts\nconst a = 1;\nconst b = 2;\n```");
  });
});
