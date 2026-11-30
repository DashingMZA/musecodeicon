import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** A pasted URL is only fetched over plain http(s). */
export function isFetchableUrl(text: string): boolean {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return false;
  }
  if (url.username || url.password) {
    return false;
  }
  return true;
}

/** True for loopback, private, link-local, multicast and reserved ranges, v4 and v6. */
export function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number, number, number];
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a >= 224 && a <= 239) ||
      a >= 240
    );
  }
  if (v === 6) {
    const lower = ip.toLowerCase();
    // IPv4-mapped and 6to4 forms carry a v4 address in the tail: judge that instead.
    const tail = lower.includes(".") ? (lower.slice(lower.lastIndexOf(":") + 1) ?? "") : "";
    if (tail && isIP(tail) === 4) {
      return isPrivateIp(tail);
    }
    return (
      lower === "::1" ||
      lower === "::" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      /^fe[89ab]/i.test(lower) ||
      lower.startsWith("ff")
    );
  }
  return true;
}

/**
 * Every address a host resolves to must be public. A name that resolves nowhere,
 * or anywhere private, is refused — the fetch below never touches local networks.
 */
export async function isPublicHost(hostname: string): Promise<boolean> {
  let records: { address: string }[];
  try {
    records = await lookup(hostname, { all: true });
  } catch {
    return false;
  }
  if (records.length === 0) {
    return false;
  }
  return records.every((r) => !isPrivateIp(r.address));
}

/** First <title> in a page, entities decoded, capped for a link label. */
export function extractTitle(html: string, max = 200): string | null {
  const match = /<title[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  if (!match) {
    return null;
  }
  const text = match[1]!
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Math.min(Number(code), 0x10ffff)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Math.min(parseInt(code, 16), 0x10ffff)))
    .replace(/\s+/g, " ")
    .trim();
  if (!text) {
    return null;
  }
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Fetches a page title: public hosts only, few redirects, small body, short fuse. */
export async function fetchLinkTitle(
  raw: string,
  fetchFn: typeof fetch = fetch,
  dnsCheck: (host: string) => Promise<boolean> = isPublicHost,
): Promise<string | null> {
  if (!isFetchableUrl(raw)) {
    return null;
  }
  let current = raw.trim();
  for (let hop = 0; hop <= 3; hop += 1) {
    const url = new URL(current);
    if (!(await dnsCheck(url.hostname))) {
      return null;
    }
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 6_000);
    let res: Response;
    try {
      res = await fetchFn(current, {
        redirect: "manual",
        signal: stop.signal,
        headers: { "user-agent": "MuseCodeIcon-link-preview", accept: "text/html" },
      });
    } catch {
      clearTimeout(timer);
      return null;
    } finally {
      clearTimeout(timer);
    }
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) {
        return null;
      }
      try {
        current = new URL(next, current).toString();
      } catch {
        return null;
      }
      if (!isFetchableUrl(current)) {
        return null;
      }
      continue;
    }
    if (!res.ok) {
      return null;
    }
    const type = res.headers.get("content-type") ?? "";
    if (type && !/(text\/html|application\/xhtml)/i.test(type.split(";")[0] ?? "")) {
      return null;
    }
    let html = "";
    try {
      const reader = res.body?.getReader();
      if (!reader) {
        return null;
      }
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        html += decoder.decode(value, { stream: true });
        if (html.length > 262_144) {
          try {
            await reader.cancel();
          } catch {
            /* best effort */
          }
          break;
        }
        if (/<\/title\s*>/i.test(html)) {
          try {
            await reader.cancel();
          } catch {
            /* best effort */
          }
          break;
        }
      }
      html += decoder.decode();
    } catch {
      return null;
    }
    return extractTitle(html);
  }
  return null;
}
