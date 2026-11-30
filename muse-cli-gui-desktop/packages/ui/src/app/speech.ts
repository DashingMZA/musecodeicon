import { pickVoice, speechChunks, type VoiceLike } from "../model/speech.js";

interface SynthLike {
  speak(u: unknown): void;
  cancel(): void;
  getVoices(): VoiceLike[];
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

function getSynth(): SynthLike | null {
  try {
    const w = window as unknown as { speechSynthesis?: SynthLike };
    return w.speechSynthesis ?? null;
  } catch {
    return null;
  }
}

let speaking = false;
let activeKey: string | null = null;
let generation = 0;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      /* a dead listener never stops speech */
    }
  });
}

export function subscribeSpeech(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function speechState(): { speaking: boolean; key: string | null } {
  return { speaking, key: activeKey };
}

export function stopSpeech(): void {
  generation += 1;
  try {
    getSynth()?.cancel();
  } catch {
    /* noop */
  }
  speaking = false;
  activeKey = null;
  emit();
}

export function listVoices(): VoiceLike[] {
  try {
    return getSynth()?.getVoices() ?? [];
  } catch {
    return [];
  }
}

/** Voices arrive late in some browsers; the settings page re-reads them when this fires. */
export function onVoicesChanged(cb: () => void): () => void {
  const synth = getSynth();
  if (!synth?.addEventListener) {
    return () => {};
  }
  synth.addEventListener("voiceschanged", cb);
  return () => {
    try {
      synth.removeEventListener?.("voiceschanged", cb);
    } catch {
      /* noop */
    }
  };
}

interface UtterCtor {
  new (): { text: string; voice: unknown; rate: number; onend: (() => void) | null; onerror: (() => void) | null };
}

/** Reads one reply aloud, chunk by chunk; false when this browser cannot speak or the reply has nothing to say. */
export function speakText(text: string, voiceURI?: string, rate?: number, key?: string): boolean {
  const synth = getSynth();
  let Ctor: UtterCtor | null = null;
  try {
    Ctor = (window as unknown as { SpeechSynthesisUtterance?: UtterCtor }).SpeechSynthesisUtterance ?? null;
  } catch {
    Ctor = null;
  }
  const chunks = speechChunks(text);
  if (!synth || !Ctor || chunks.length === 0) {
    return false;
  }
  const Utter: UtterCtor = Ctor;
  const gen = generation + 1;
  generation = gen;
  const done = () => {
    if (generation === gen && activeKey === (key ?? null)) {
      speaking = false;
      activeKey = null;
      emit();
    }
  };
  try {
    synth.cancel();
    const voices = synth.getVoices() ?? [];
    const v = pickVoice(voices, voiceURI);
    const real = v ? (voices.find((x) => x.voiceURI === v.voiceURI) ?? v) : null;
    const clamped = Math.min(1.5, Math.max(0.6, rate ?? 0.95));
    let index = 0;
    const next = () => {
      if (generation !== gen) {
        return;
      }
      const piece = chunks[index];
      if (piece === undefined) {
        done();
        return;
      }
      index += 1;
      const u = new Utter();
      u.text = piece;
      if (real) {
        u.voice = real as unknown;
      }
      u.rate = clamped;
      u.onend = next;
      u.onerror = next;
      synth.speak(u);
    };
    speaking = true;
    activeKey = key ?? null;
    emit();
    next();
    return true;
  } catch {
    if (generation === gen) {
      speaking = false;
      activeKey = null;
      emit();
    }
    return false;
  }
}
