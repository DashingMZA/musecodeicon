import { chimeNotes, type ChimeKind } from "../model/chime.js";

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    const Ctor = w.AudioContext ?? w.webkitAudioContext ?? null;
    if (!Ctor) {
      return null;
    }
    ctx ??= new Ctor();
    return ctx;
  } catch {
    return null;
  }
}

/**
 * Plays a short sine chime. Silent when this shell has no audio, and never throws: a chime
 * never breaks a turn. Browsers hold the context suspended until the first real press, so the
 * first chime also resumes it — a turn that finishes before the user ever clicks stays quiet.
 */
export function playChime(kind: ChimeKind): void {
  try {
    const ac = audio();
    if (!ac) {
      return;
    }
    if (ac.state === "suspended") {
      void ac.resume().catch(() => {});
    }
    let at = ac.currentTime + 0.02;
    for (const note of chimeNotes(kind)) {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = "sine";
      osc.frequency.value = note.freq;
      const dur = note.ms / 1000;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(at);
      osc.stop(at + dur + 0.02);
      at += dur + note.gap / 1000;
    }
  } catch {
    /* a chime never breaks a turn */
  }
}
