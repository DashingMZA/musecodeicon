import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractTitle, fetchLinkTitle, isFetchableUrl, isPrivateIp } from "../src/linkTitle.js";

describe("link titles", () => {
  it("accepts only credentialless http(s) urls", () => {
    assert.equal(isFetchableUrl("https://example.com/a"), true);
    assert.equal(isFetchableUrl("http://example.com"), true);
    assert.equal(isFetchableUrl("ftp://example.com/x"), false);
    assert.equal(isFetchableUrl("https://user:pass@example.com/"), false);
    assert.equal(isFetchableUrl("not a url"), false);
    assert.equal(isFetchableUrl(""), false);
  });

  it("calls loopback, private and reserved ranges private", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "0.0.0.0", "169.254.169.254", "224.0.0.1"]) {
      assert.equal(isPrivateIp(ip), true, ip);
    }
    for (const ip of ["8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "192.167.1.1"]) {
      assert.equal(isPrivateIp(ip), false, ip);
    }
    for (const ip of ["::1", "::", "fc00::1", "fd00::1", "fe80::1", "fe90::1", "ff02::1", "::ffff:10.0.0.1"]) {
      assert.equal(isPrivateIp(ip), true, ip);
    }
    for (const ip of ["2001:4860:4860::8888", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
      assert.equal(isPrivateIp(ip), false, ip);
    }
    assert.equal(isPrivateIp("not-an-ip"), true);
  });

  it("reads the first title, entities decoded, capped", () => {
    assert.equal(extractTitle("<html><head><title>Fish &amp; Chips</title></head>"), "Fish & Chips");
    assert.equal(extractTitle("<title>A</title><title>B</title>"), "A");
    assert.equal(extractTitle("<title>  It&#8217;s  ok  </title>"), "It’s ok");
    assert.equal(extractTitle("<p>no title here</p>"), null);
    assert.equal(extractTitle("<title>   </title>"), null);
    const long = extractTitle(`<title>${"x".repeat(300)}</title>`)!;
    assert.ok(long.endsWith("…"));
    assert.ok(long.length <= 200);
  });

  it("fetches through redirects and refuses the rest", async () => {
    const page = (title: string, status = 200, headers: Record<string, string> = {}) => ({
      status,
      ok: status >= 200 && status < 300,
      headers: new Headers({ "content-type": "text/html", ...headers }),
      body: new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(`<title>${title}</title>`));
          c.close();
        },
      }),
    });
    const okFetch = (async () => page("Hello")) as unknown as typeof fetch;
    assert.equal(await fetchLinkTitle("https://example.com/", okFetch, async () => true), "Hello");
    const redirectFetch = (async (url: string) =>
      String(url).includes("go") ? page("There", 302, { location: "https://example.com/here" }) : page("Here")) as unknown as typeof fetch;
    assert.equal(await fetchLinkTitle("https://example.com/go", redirectFetch, async () => true), "Here");
    assert.equal(await fetchLinkTitle("https://example.com/", okFetch, async () => false), null, "private hosts never fetch");
    const trapFetch = (async () => {
      throw new Error("must not fetch");
    }) as unknown as typeof fetch;
    assert.equal(await fetchLinkTitle("https://example.com/", trapFetch, async () => false), null);
    const pdfFetch = (async () =>
      page("x", 200, { "content-type": "application/pdf" })) as unknown as typeof fetch;
    assert.equal(await fetchLinkTitle("https://example.com/f.pdf", pdfFetch, async () => true), null, "non-html refused");
    const downFetch = (async () => {
      throw new TypeError("boom");
    }) as unknown as typeof fetch;
    assert.equal(await fetchLinkTitle("https://example.com/", downFetch, async () => true), null);
  });
});
