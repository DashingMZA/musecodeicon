import { dictationErrorMessage } from "../model/dictation.js";

interface ResultLike {
  isFinal: boolean;
  0: { transcript: string };
}

interface RecogLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ResultLike> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

interface RecogCtor {
  new (): RecogLike;
}

function getCtor(): RecogCtor | null {
  try {
    const w = window as unknown as { SpeechRecognition?: RecogCtor; webkitSpeechRecognition?: RecogCtor };
    return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
  } catch {
    return null;
  }
}

/** False in shells without the Web Speech API: the mic shows why instead of failing on click. */
export function dictationSupported(): boolean {
  return getCtor() !== null;
}

export interface DictationCallbacks {
  key: string;
  onFinal(text: string): void;
  onInterim(text: string): void;
  onError(message: string): void;
  onEnd(): void;
}

let listening = false;
let activeKey: string | null = null;
let interim = "";
let recog: RecogLike | null = null;
let callbacks: DictationCallbacks | null = null;
let userStopped = false;
let failed = false;
let quietStreak = 0;
let lastStart = 0;
/** Bumped by every start and stop, so a stale recognizer's late events land on nothing. */
let session = 0;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {
      /* a dead listener never stops dictation */
    }
  });
}

export function subscribeDictation(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function dictationState(): { listening: boolean; key: string | null; interim: string } {
  return { listening, key: activeKey, interim };
}

function finish(): void {
  listening = false;
  activeKey = null;
  interim = "";
  recog = null;
  callbacks = null;
  emit();
}

/** Starts listening; false when this shell cannot dictate at all. */
export function startDictation(cb: DictationCallbacks): boolean {
  if (listening) {
    stopDictation();
  }
  const Ctor = getCtor();
  if (!Ctor) {
    return false;
  }
  let rec: RecogLike;
  try {
    rec = new Ctor();
  } catch {
    return false;
  }
  callbacks = cb;
  recog = rec;
  userStopped = false;
  failed = false;
  quietStreak = 0;
  session += 1;
  const id = session;
  const live = () => id === session && callbacks === cb;
  rec.continuous = true;
  rec.interimResults = true;
  try {
    rec.lang = window.navigator?.language || "en-US";
  } catch {
    rec.lang = "en-US";
  }
  rec.onresult = (event) => {
    if (!live()) {
      return;
    }
    quietStreak = 0;
    let partial = "";
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i]!;
      const text = result[0]?.transcript ?? "";
      if (result.isFinal) {
        if (text.trim()) {
          callbacks?.onFinal(text);
        }
      } else {
        partial += text;
      }
    }
    interim = partial.trim().replace(/\s+/g, " ");
    emit();
    callbacks?.onInterim(interim);
  };
  rec.onerror = (event) => {
    if (!live()) {
      return;
    }
    const code = event.error ?? "";
    if (code === "no-speech") {
      quietStreak += 1;
      if (quietStreak >= 3) {
        failed = true;
        callbacks?.onError("Nothing heard after a while — dictation stopped.");
      }
      return;
    }
    if (code !== "aborted") {
      failed = true;
      const message = dictationErrorMessage(code);
      if (message) {
        callbacks?.onError(message);
      }
    }
  };
  rec.onend = () => {
    if (!live()) {
      return;
    }
    if (userStopped || failed || !callbacks) {
      const cb = callbacks;
      finish();
      cb?.onEnd();
      return;
    }
    // Continuous engines still end the session on long silence: resume, unless the engine
    // is ending sessions as fast as they start, which spins without ever hearing anything.
    if (Date.now() - lastStart < 1000) {
      const cb = callbacks;
      finish();
      cb.onError("The speech engine ended the session — try again.");
      cb.onEnd();
      return;
    }
    try {
      lastStart = Date.now();
      rec.start();
    } catch {
      const cb = callbacks;
      finish();
      cb.onEnd();
    }
  };
  try {
    lastStart = Date.now();
    listening = true;
    activeKey = cb.key;
    emit();
    rec.start();
    return true;
  } catch {
    const cb = callbacks;
    finish();
    cb?.onError("The microphone could not start.");
    cb?.onEnd();
    return true;
  }
}

export function stopDictation(): void {
  if (!listening) {
    return;
  }
  session += 1;
  userStopped = true;
  const rec = recog;
  const cb = callbacks;
  finish();
  try {
    rec?.stop();
  } catch {
    /* the session is over either way */
  }
  cb?.onEnd();
}
