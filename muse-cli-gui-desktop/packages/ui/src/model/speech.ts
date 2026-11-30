import { stripSuggestions } from "./suggestions.js";

export interface VoiceLike {
  name: string;
  lang: string;
  voiceURI: string;
  localService?: boolean;
}

/**
 * A reply rewritten for the ear: suggestion blocks gone, code collapsed to a spoken placeholder,
 * markdown ornaments stripped. Capped so a long reply cannot queue minutes of speech.
 */
export function speechText(markdown: string): string {
  let t = stripSuggestions(String(markdown || ""));
  t = t.replace(/```(\w*)\n([\s\S]*?)```/g, (_m, lang, code) => {
    const n = String(code).split("\n").filter((l) => l.trim()).length;
    return `\nCode block, ${n} line${n === 1 ? "" : "s"}${lang ? ", " + lang : ""}.\n`;
  });
  t = t.replace(/`([^`]+)`/g, "$1");
  t = t.replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1");
  t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");
  t = t.replace(/^#{1,6}\s+/gm, "");
  t = t.replace(/(\*\*|__)(.*?)\1/g, "$2");
  t = t.replace(/(^|\W)\*([^\n*]+)\*/g, "$1$2");
  t = t.replace(/^>\s?/gm, "");
  t = t.replace(/^(\s*[-*+]|\s*\d+[.)])\s+/gm, "");
  t = t.replace(/^(\s*[-*_]){3,}\s*$/gm, "");
  t = t.replace(/[ \t]+/g, " ");
  t = t.replace(/\n{3,}/g, "\n\n");
  // Spoken expansions: engines read the shorthand literally or skip it.
  t = t
    .replace(/\be\.g\./gi, "for example")
    .replace(/\bi\.e\./gi, "that is")
    .replace(/\bvs\./gi, "versus")
    .replace(/&/g, " and ")
    .replace(/(^|\s)@([a-z])/gi, "$1at $2");
  t = t.replace(/[ \t]+/g, " ");
  return t.trim().slice(0, 20000);
}

/**
 * One reply as speakable chunks: sentence boundaries first, then clauses, capped per chunk.
 * Long single utterances stall in some engines and flatten prosody; short ones pause naturally.
 */
export function speechChunks(text: string, maxChars = 240): string[] {
  const clean = speechText(text);
  if (!clean) {
    return [];
  }
  const sentences = clean.match(/[^.!?;\n]+[.!?;]+|\n+|[^.!?;\n]+$/g) ?? [];
  const chunks: string[] = [];
  let current = "";
  const push = () => {
    const t = current.trim();
    if (t) {
      chunks.push(t);
    }
    current = "";
  };
  for (const raw of sentences) {
    const piece = raw.trim();
    if (!piece) {
      continue;
    }
    if ((current + " " + piece).trim().length > maxChars && current.trim()) {
      push();
    }
    // Hard-split a run-on with no sentence break inside the cap, on word edges.
    if (piece.length > maxChars) {
      push();
      let rest = piece;
      while (rest.length > maxChars) {
        let cut = rest.lastIndexOf(" ", maxChars);
        if (cut <= 0) {
          cut = maxChars;
        }
        chunks.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      if (rest) {
        chunks.push(rest);
      }
      continue;
    }
    current = current ? `${current} ${piece}` : piece;
  }
  push();
  return chunks;
}

const FEMALE_HINT = /aria|jenny|zira|samantha|female|hazel|mia\b|nancy|google uk english female|allison|ava|joana|moira|tessa/i;

/** Name fragments of the neural on-device and online voices, which sound the most human. */
const NATURAL_HINT = /online|natural|neural|premium|enhanced|siri|wavenet|eloquence/i;

/**
 * The saved voice when it is still around, else the most human English voice: neural first,
 * then female, then the major dialects. A robotic fallback still beats silence.
 */
export function pickVoice(voices: VoiceLike[], preferredURI?: string): VoiceLike | null {
  if (!voices.length) {
    return null;
  }
  if (preferredURI) {
    const hit = voices.find((v) => v.voiceURI === preferredURI);
    if (hit) {
      return hit;
    }
  }
  let best: VoiceLike | null = null;
  let bestScore = -1;
  for (const v of voices) {
    let s = 0;
    if (/^en([-_]|$)/i.test(v.lang || "")) {
      s += 2;
    }
    if (/^en[-_](us|gb)\b/i.test(v.lang || "")) {
      s += 1;
    }
    if (FEMALE_HINT.test(v.name || "")) {
      s += 3;
    }
    if (NATURAL_HINT.test(v.name || "")) {
      s += 4;
    }
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  return best ?? voices[0];
}
