/** True for exactly one http(s) URL and nothing else. */
export function isBareUrl(text: string): boolean {
  return /^https?:\/\/\S+$/i.test(text.trim());
}

const CODE_KEYWORDS =
  /^\s*(function|const|let|var|if|else|for|while|return|import|export|from|def|class|fn|func|package|public|private|protected|void|int|string|using|SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|#!\/)/;

const CODE_SYMBOLS = /=>|->|::|<\/[a-z][a-z0-9]*>/i;

const CODE_ENDERS = /[{;}]$/;

/**
 * True when pasted text reads as code: several lines with at least two code
 * signals. Conservative on purpose — prose with braces stays prose.
 */
export function looksLikeCode(text: string): boolean {
  const clean = text.trim();
  if (!clean || clean.startsWith("```")) {
    return false;
  }
  const lines = clean.split("\n").filter((line) => line.trim().length > 0);
  if (lines.length < 2) {
    return false;
  }
  let signals = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (CODE_KEYWORDS.test(line) || CODE_SYMBOLS.test(trimmed) || CODE_ENDERS.test(trimmed)) {
      signals += 1;
    }
  }
  return signals >= 2;
}

/** Best-effort fence language for code-looking text; "" when it could be anything. */
export function detectPasteLanguage(text: string): string {
  const clean = text.trim();
  if (/^#!\/[^\n]*\b(bash|sh|zsh|fish)\b/.test(clean)) {
    return "sh";
  }
  if (/^\s*<!DOCTYPE html|^\s*<html[\s>]/i.test(clean)) {
    return "html";
  }
  if (/^\s*#include\b/m.test(clean)) {
    return "cpp";
  }
  if (/\b(SELECT|INSERT INTO|UPDATE|DELETE FROM|CREATE TABLE)\b/i.test(clean)) {
    return "sql";
  }
  if (/\bfn\b.*\(|let mut\b|::</.test(clean)) {
    return "rust";
  }
  if (/^\s*package\s+\w+/m.test(clean) && /\bfunc\b/.test(clean)) {
    return "go";
  }
  if (/^\s*(def\s+\w+|from\s+[\w.]+\s+import|import\s+[\w.]+)/m.test(clean)) {
    return "py";
  }
  if (/\b(const|let)\b|=>|console\./.test(clean)) {
    return /<[A-Z]\w*[\s>]/.test(clean) ? "tsx" : "ts";
  }
  if (/^\s*[{[]/.test(clean)) {
    try {
      JSON.parse(clean);
      return "json";
    } catch {
      /* braces but not JSON */
    }
  }
  if (/^\s*[a-zA-Z0-9_-]+\s*:/m.test(clean) && !/[{}]/.test(clean)) {
    return "yaml";
  }
  return "";
}

/** The paste as a fenced block, with a language when one shows itself. */
export function fencePaste(text: string): string {
  const lang = detectPasteLanguage(text);
  return `\`\`\`${lang}\n${text.trim()}\n\`\`\``;
}
