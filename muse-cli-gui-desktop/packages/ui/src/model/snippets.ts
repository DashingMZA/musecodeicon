/** One tab stop in expanded text: the selected span, or the caret when start meets end. */
export interface SnippetStop {
  start: number;
  end: number;
}

/** What `${date}`, `${time}`, `${datetime}` and `${cwd}` expand to. */
export interface SnippetContext {
  date: string;
  time: string;
  datetime: string;
  cwd: string;
}

/** Locale-independent stamps for snippets: local time, fixed shape. */
export function snippetContext(now: Date, cwd: string): SnippetContext {
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return { date, time, datetime: `${date} ${time}`, cwd };
}

const DEFAULTS = /\$\{(\d+):([^}]*)\}/g;
const TOKENS = /\$(\d+)|\$\{(\d+)(?::([^}]*))?\}|\$\{(date|time|datetime|cwd)\}/g;

/**
 * Expands `${1:label}` placeholders, `$1` mirrors of defined placeholders and the
 * `${date}` family. Bare `$1` with no `${1:…}` stays literal, so shell and regex
 * keep their dollars; unknown `${name}` and unclosed tokens stay literal too.
 * Stops come back in tab order: placeholders by number, then the `$0` caret.
 */
export function expandSnippet(text: string, context: SnippetContext): { text: string; stops: SnippetStop[] } {
  const values = new Map<number, string>();
  for (const match of text.matchAll(DEFAULTS)) {
    const n = Number(match[1]);
    if (!values.has(n)) {
      values.set(n, match[2] ?? "");
    }
  }
  const builtins: Record<string, string> = { date: context.date, time: context.time, datetime: context.datetime, cwd: context.cwd };
  let out = "";
  const stops: { n: number; order: number; start: number; end: number }[] = [];
  let last = 0;
  let order = 0;
  for (const match of text.matchAll(TOKENS)) {
    const at = match.index ?? 0;
    out += text.slice(last, at);
    last = at + match[0].length;
    const bare = match[1];
    const braced = match[2];
    const builtin = match[4];
    if (builtin) {
      out += builtins[builtin] ?? match[0];
    } else if (braced !== undefined) {
      const n = Number(braced);
      const value = match[3] ?? values.get(n) ?? "";
      if (match[3] !== undefined && !values.has(n)) {
        values.set(n, match[3]);
      }
      const start = out.length;
      out += value;
      stops.push({ n, order: order++, start, end: out.length });
    } else if (bare !== undefined) {
      const n = Number(bare);
      if (n === 0 || !values.has(n)) {
        if (n === 0) {
          stops.push({ n, order: order++, start: out.length, end: out.length });
        } else {
          out += match[0];
        }
      } else {
        out += values.get(n);
      }
    }
  }
  out += text.slice(last);
  stops.sort((a, b) => (a.n === 0 ? Infinity : a.n) - (b.n === 0 ? Infinity : b.n) || a.order - b.order);
  return { text: out, stops: stops.map(({ start, end }) => ({ start, end })) };
}

/** Distinct placeholder numbers, for the picker's field count. `$0` is a caret, not a field. */
export function countPlaceholders(text: string): number {
  const seen = new Set<number>();
  for (const match of text.matchAll(/\$\{(\d+)(?::[^}]*)?\}/g)) {
    const n = Number(match[1]);
    if (n !== 0) {
      seen.add(n);
    }
  }
  return seen.size;
}
