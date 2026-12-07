// Follow-up suggestion chips. The controller asks the model to end every reply
// with a [SUGGEST] block; the transcript parses it into clickable chips and
// strips it from the displayed text. Zero extra model calls. When the model
// omits the block, generic fallback chips fill in.
//
// Each line is a short chip label, a |, then the full follow-up message a click
// sends: the chip shows the label, hovering previews the detail. Plain lines
// without a pipe still work, sending exactly as written.
import { modeFallbackSuggestions, type TaskMode } from "./modes.js";

export interface Suggestion {
  /** Short chip label. */
  label: string;
  /** The full follow-up message a click sends. */
  full: string;
  /** A standing action, not a one-shot: never dims as sent and always stays clickable. */
  standing?: boolean;
}

/** The brainstorm chip's fixed label. */
export const BRAINSTORM_LABEL = "Brainstorm follow-ups";

/**
 * What the brainstorm chip sends. Deliberately generic about the job: the thread itself is the
 * context, so the model grounds the ideas in this conversation when the chip is clicked.
 */
export const BRAINSTORM_FULL =
  "Using this whole conversation as context, what are the most valuable follow-ups for this work? " +
  "Include ideas nobody has raised yet, ranked by value, and don't start on any of them.";

export const SUGGEST_SUFFIX =
  "\n\n[After your reply, end with exactly 3 follow-up suggestions, one per line, " +
  "inside a [SUGGEST]...[/SUGGEST] block. Each line is a short chip label, a |, then the " +
  "full follow-up message to send when clicked — detailed, a concrete next message the user " +
  "could send. Base each one on the user's last message and your reply above: name its files, " +
  "features, or decisions, and prefer a useful next step the user has not asked for yet over " +
  "restating what was just done. Do not add a generic brainstorming line yourself; the app appends " +
  "one. Example line: Fix the footer everywhere | Apply the footer link fix to every remaining page footer and verify each one renders. Do not explain the block.]";

const BLOCK_RE = /\[SUGGEST\]([\s\S]*?)\[\/SUGGEST\]/i;
// A block the model never closed (or one still streaming in): the tag alone on its line.
const UNCLOSED_RE = /^[ \t]*\[SUGGEST\][ \t]*$/im;

const LABEL_MAX = 80;
const FULL_MAX = 500;

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

function toSuggestion(line: string): Suggestion | null {
  const clean = line
    .replace(/^[\s>*-]+/, "")
    .replace(/^\d+[.)]\s*/, "")
    .trim();
  if (clean.length <= 1) {
    return null;
  }
  const pipe = clean.indexOf("|");
  if (pipe < 0) {
    return { label: truncate(clean, LABEL_MAX), full: truncate(clean, FULL_MAX) };
  }
  const full = clean.slice(pipe + 1).trim() || clean.slice(0, pipe).trim();
  const shown = clean.slice(0, pipe).trim() || full;
  if (shown.length <= 1) {
    return null;
  }
  return { label: truncate(shown, LABEL_MAX), full: truncate(full, FULL_MAX) };
}

function blockBody(text: string): string | null {
  const strict = text.match(BLOCK_RE);
  if (strict) {
    return strict[1] as string;
  }
  const open = UNCLOSED_RE.exec(text);
  return open ? text.slice(open.index + open[0].length) : null;
}

export function parseSuggestions(text: string): Suggestion[] {
  const body = blockBody(String(text ?? ""));
  if (body == null) {
    return [];
  }
  const out: Suggestion[] = [];
  for (const line of body.split("\n")) {
    const suggestion = toSuggestion(line);
    if (suggestion) {
      out.push(suggestion);
    }
    if (out.length >= 3) {
      break;
    }
  }
  return withBrainstorm(out);
}

/**
 * The brainstorm chip goes last, always — unless the model already suggested brainstorming,
 * in which case its own line stands and there is no duplicate.
 */
function withBrainstorm(chips: Suggestion[]): Suggestion[] {
  if (chips.some((chip) => /brainstorm/i.test(`${chip.label} ${chip.full}`))) {
    return chips;
  }
  return [...chips, { label: BRAINSTORM_LABEL, full: BRAINSTORM_FULL, standing: true }];
}

function unclosedCut(raw: string): string {
  const open = UNCLOSED_RE.exec(raw);
  if (!open) {
    return raw;
  }
  const body = raw.slice(open.index + open[0].length);
  // Only a block that holds suggestions is cut; a lone mention of the tag is prose.
  const holds = body.split("\n").some((line) => toSuggestion(line) !== null);
  return holds ? raw.slice(0, open.index) : raw;
}

export function stripSuggestions(text: string): string {
  const raw = String(text ?? "");
  const cut = BLOCK_RE.test(raw) ? raw.replace(BLOCK_RE, "") : unclosedCut(raw);
  return cut
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const FALLBACKS = ["Review the diff of these changes", "Run the tests to verify this", "Explain what changed and why"];

const asSuggestion = (line: string): Suggestion => ({ label: line, full: line });

/** First prompts for an empty thread: one tap fills the composer, never sends. */
export const STARTER_PROMPTS = [
  "Explain what this project does",
  "Review my recent changes",
  "Find bugs and dead code",
];

/** Generic chips when a reply carries none; a task mode tunes them to what the thread is doing. */
export function fallbackSuggestions(mode?: TaskMode): Suggestion[] {
  if (mode === "plan" || mode === "research" || mode === "debug") {
    return withBrainstorm(modeFallbackSuggestions(mode).map(asSuggestion));
  }
  return withBrainstorm(FALLBACKS.map(asSuggestion));
}
