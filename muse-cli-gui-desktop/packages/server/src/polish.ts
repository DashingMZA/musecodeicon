/** The three rewrites a draft can ask for. */
export const POLISH_MODES = ["tighten", "expand", "tone"] as const;

export type PolishMode = (typeof POLISH_MODES)[number];

/** True for exactly the three modes; anything else is a 400. */
export function isPolishMode(value: unknown): value is PolishMode {
  return value === "tighten" || value === "expand" || value === "tone";
}

/** How much draft a polish request may carry. */
export const POLISH_MAX_CHARS = 4_000;

const TRUNCATED = "\n[Content truncated]\n";

/** Keep the head and tail when a draft is too long to send whole. */
export function limitPolishText(text: string, budget: number = POLISH_MAX_CHARS): string {
  if (text.length <= budget) return text;
  if (budget <= TRUNCATED.length) return "";
  const available = budget - TRUNCATED.length;
  const head = Math.ceil(available / 2);
  const tail = available - head;
  return `${text.slice(0, head)}${TRUNCATED}${tail > 0 ? text.slice(-tail) : ""}`;
}

const POLISH_HEAD = `Rewrite the user's draft prompt below. Reply with ONLY the rewritten text: no quotes, no JSON, no labels, no explanations, no trailing commentary.
Keep code blocks, file paths, @mentions, commands and technical terms byte-identical; never invent details the draft does not state.`;

const MODE_LINES: Record<PolishMode, string> = {
  tighten: "Say the same thing in fewer words: cut filler and repetition, keep every request.",
  expand: "Expand into a clear, detailed request: spell out the goal, the context and the steps.",
  tone: "Fix grammar, spelling and tone into plain professional English; keep the meaning exactly.",
};

/**
 * The one-shot polish prompt. It always leads with the fixed instruction so the
 * raw draft never sits first in argv, where a leading dash would read as a flag.
 */
export function buildPolishPrompt(draft: string, mode: PolishMode): string {
  return `${POLISH_HEAD}\n\n${MODE_LINES[mode]}\n\nDraft:\n${limitPolishText(draft.trim())}`;
}

/**
 * A model answer back into draft text: drop `Rewritten:`-style labels and
 * surrounding quotes. Empty after cleaning means the call said nothing usable.
 */
export function sanitizePolish(raw: string): string | null {
  const text = raw
    .trim()
    .replace(/^(rewritten(\s+(draft|text|prompt))?|polished(\s+(draft|text))?|here is .*?:)\s*:?\s*/i, "")
    .trim()
    .replace(/^['"`]+|['"`]+$/g, "")
    .trim();
  return text ? text : null;
}
