import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { figmaMention, parseFigmaUrl } from "../src/model/figma.js";

describe("figma links", () => {
  it("parses design, file, prototype and board links with their node", () => {
    assert.deepEqual(parseFigmaUrl("https://www.figma.com/design/abc123/Landing?node-id=1-2"), {
      kind: "design",
      key: "abc123",
      nodeId: "1-2",
      url: "https://www.figma.com/design/abc123/Landing?node-id=1-2",
    });
    assert.equal(parseFigmaUrl("https://figma.com/file/xyz/My-File")?.kind, "file");
    assert.equal(parseFigmaUrl("http://www.figma.com/proto/p1k/Flow")?.kind, "proto");
    assert.equal(parseFigmaUrl("https://www.figma.com/board/b2k/Retro")?.kind, "board");
    assert.equal(parseFigmaUrl("https://www.figma.com/design/abc123/Landing")?.nodeId, null);
  });

  it("rejects anything that is not a Figma file link", () => {
    assert.equal(parseFigmaUrl("https://example.com/design/abc/file"), null);
    assert.equal(parseFigmaUrl("https://figma.com/pricing"), null);
    assert.equal(parseFigmaUrl("https://evilfigma.com/design/abc/x"), null);
    assert.equal(parseFigmaUrl("https://www.figma.com.evil.com/design/abc/x"), null);
    assert.equal(parseFigmaUrl("not a url"), null);
    assert.equal(parseFigmaUrl(""), null);
  });

  it("mentions the design titled when metadata arrived, bare when it did not", () => {
    const link = parseFigmaUrl("https://www.figma.com/design/abc123/Landing?node-id=1-2")!;
    assert.equal(
      figmaMention(link, { title: "Landing v2", author: "Ada" }),
      'Figma design "Landing v2" by Ada (node 1-2): https://www.figma.com/design/abc123/Landing?node-id=1-2',
    );
    assert.equal(
      figmaMention(link, { title: null, author: null }),
      "Figma design (node 1-2): https://www.figma.com/design/abc123/Landing?node-id=1-2",
    );
    const board = parseFigmaUrl("https://www.figma.com/board/b2k/Retro")!;
    assert.equal(figmaMention(board, { title: "Retro", author: null }), 'FigJam board "Retro": https://www.figma.com/board/b2k/Retro');
  });
});
