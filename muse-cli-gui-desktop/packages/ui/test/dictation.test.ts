import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { dictationErrorMessage, mergeTranscript } from "../src/model/dictation.js";

describe("dictation", () => {
  it("appends finished utterances with one space", () => {
    assert.equal(mergeTranscript("", "  hello world "), "hello world");
    assert.equal(mergeTranscript("Fix the footer.", "Then the header."), "Fix the footer. Then the header.");
    assert.equal(mergeTranscript("trailing space   ", "next"), "trailing space next");
    assert.equal(mergeTranscript("keep me", "   "), "keep me");
  });

  it("explains errors, and stays quiet for aborts and silence", () => {
    assert.equal(dictationErrorMessage("aborted"), null);
    assert.equal(dictationErrorMessage("no-speech"), null);
    assert.match(dictationErrorMessage("not-allowed") ?? "", /blocked/);
    assert.match(dictationErrorMessage("network") ?? "", /network/);
    assert.match(dictationErrorMessage("audio-capture") ?? "", /microphone/i);
    assert.match(dictationErrorMessage("bogus") ?? "", /unexpected/);
  });
});
