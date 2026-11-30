/**
 * A draft as an ordered batch: prompts split on lines holding exactly `---`.
 * Fenced blocks keep their dashes, empty segments drop out, everything trims.
 */
export function splitBatch(text: string): string[] {
  const parts: string[] = [];
  let current: string[] = [];
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
    }
    if (!fenced && line.trim() === "---") {
      parts.push(current.join("\n"));
      current = [];
      continue;
    }
    current.push(line);
  }
  parts.push(current.join("\n"));
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}
