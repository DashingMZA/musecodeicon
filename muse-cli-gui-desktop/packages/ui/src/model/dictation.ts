/** A finished utterance appended to the draft, separated by one space. Dictation appends at the end. */
export function mergeTranscript(draft: string, final: string): string {
  const clean = final.trim().replace(/\s+/g, " ");
  if (!clean) {
    return draft;
  }
  const head = draft.trimEnd();
  if (!head) {
    return clean;
  }
  return `${head} ${clean}`;
}

/**
 * The Web Speech error code as a human sentence, or null when it needs no toast
 * (an abort is the user stopping, and silence restarts on its own).
 */
export function dictationErrorMessage(code: string): string | null {
  switch (code) {
    case "aborted":
    case "no-speech":
      return null;
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access was blocked — allow it for this app and try again.";
    case "network":
      return "The speech service is unreachable — dictation needs a network connection.";
    case "audio-capture":
      return "No microphone found on this device.";
    case "bad-grammar":
    case "language-not-supported":
      return "This language is not supported for dictation.";
    default:
      return "Dictation stopped unexpectedly.";
  }
}
