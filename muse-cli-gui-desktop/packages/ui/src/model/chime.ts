import type { NotifyEvent } from "./notify.js";

/** Which sound plays: a turn done, a turn failed, or a thread asking for the user. */
export type ChimeKind = "done" | "failed" | "ask";

/** The sound each announcement deserves. A finished goal lands; a stuck one asks. */
export function chimeFor(event: NotifyEvent): ChimeKind {
  switch (event.kind) {
    case "finished":
      return event.failed ? "failed" : "done";
    case "goal":
      return event.status === "complete" ? "done" : "ask";
    default:
      return "ask";
  }
}

/** One note: sine frequency, length, and the silence after it. */
export interface ChimeNote {
  freq: number;
  ms: number;
  gap: number;
}

const CHIMES: Record<ChimeKind, ChimeNote[]> = {
  /** Up a fourth: finished. */
  done: [
    { freq: 660, ms: 120, gap: 90 },
    { freq: 880, ms: 180, gap: 0 },
  ],
  /** Down a minor third: failed. */
  failed: [
    { freq: 392, ms: 140, gap: 90 },
    { freq: 311, ms: 220, gap: 0 },
  ],
  /** Twice, then higher: something needs you. */
  ask: [
    { freq: 880, ms: 100, gap: 80 },
    { freq: 880, ms: 100, gap: 80 },
    { freq: 1175, ms: 180, gap: 0 },
  ],
};

/** The notes the shell plays for a chime. */
export function chimeNotes(kind: ChimeKind): ChimeNote[] {
  return CHIMES[kind];
}
