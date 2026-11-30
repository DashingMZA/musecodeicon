import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pickVoice, speechChunks, speechText } from "../src/model/speech.js";

describe("speech", () => {
  it("collapses code blocks to spoken placeholders", () => {
    assert.ok(speechText("See:\n```js\nconst a = 1;\nconst b = 2;\n```").includes("Code block, 2 lines, js."));
  });

  it("strips markdown formatting", () => {
    assert.equal(speechText("# Hi\n\n**bold** and `code` and [link](https://x)"), "Hi\n\nbold and code and link");
  });

  it("strips suggest blocks and quotes", () => {
    assert.equal(speechText("> quoted\n[SUGGEST]\na\n[/SUGGEST]"), "quoted");
  });

  it("picks the preferred female english voice", () => {
    const voices = [
      { name: "Microsoft David", lang: "en-US", voiceURI: "david" },
      { name: "Microsoft Zira", lang: "en-US", voiceURI: "zira" },
      { name: "Google Deutsch", lang: "de-DE", voiceURI: "de" },
    ];
    assert.equal(pickVoice(voices)?.voiceURI, "zira");
    assert.equal(pickVoice(voices, "david")?.voiceURI, "david");
    assert.equal(pickVoice([]), null);
  });

  it("prefers natural online voices on ties", () => {
    const voices = [
      { name: "Microsoft Guy", lang: "en-US", voiceURI: "guy" },
      { name: "Microsoft Aria Online (Natural)", lang: "en-US", voiceURI: "aria" },
    ];
    assert.equal(pickVoice(voices)?.voiceURI, "aria");
  });

  it("prefers neural voices over robotic ones, and major dialects over the rest", () => {
    const voices = [
      { name: "Microsoft Zira", lang: "en-US", voiceURI: "zira" },
      { name: "Microsoft Guy Neural", lang: "en-US", voiceURI: "guy-neural" },
    ];
    assert.equal(pickVoice(voices)?.voiceURI, "guy-neural", "humanness beats the female default");
    const dialects = [
      { name: "Shelley", lang: "en-IE", voiceURI: "ie" },
      { name: "Arthur", lang: "en-GB", voiceURI: "gb" },
    ];
    assert.equal(pickVoice(dialects)?.voiceURI, "gb");
  });

  it("expands shorthand into speakable words", () => {
    assert.equal(speechText("Fix it, e.g. the footer, i.e. now"), "Fix it, for example the footer, that is now");
    assert.equal(speechText("cats vs. dogs & birds"), "cats versus dogs and birds");
    assert.equal(speechText("ping @aria about it"), "ping at aria about it");
  });

  it("chunks replies at sentence boundaries within the cap", () => {
    assert.deepEqual(speechChunks("First. Second! Third?", 10), ["First.", "Second!", "Third?"]);
    assert.deepEqual(speechChunks("First. Second!", 240), ["First. Second!"], "short replies stay one utterance");
    assert.deepEqual(speechChunks("   "), []);
    const runOn = `word `.repeat(100).trim() + ".";
    const chunks = speechChunks(runOn, 60);
    assert.ok(chunks.length > 2, "a run-on hard-splits");
    assert.ok(chunks.every((c) => c.length <= 60));
    assert.equal(chunks.join(" ").replace(/\s+/g, " ").trim(), runOn);
    const pair = speechChunks("Short one. " + "Long second sentence, with a clause; and more.", 40);
    assert.ok(pair.length >= 2);
    assert.ok(pair.every((c) => c.length <= 40));
  });
});
