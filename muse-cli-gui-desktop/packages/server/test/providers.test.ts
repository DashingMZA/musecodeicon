// Router providers: URL safety, the picker gate, the store's backup, and the
// adapter's translation against a fake OpenAI-compatible upstream.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  RouterStore,
  baseUrlProblem,
  inPicker,
  isConfigured,
  isHealthy,
  normalizeProvidersFile,
  pickerColumns,
  toView,
  type RouterProfile,
} from "../src/providers.js";
import { ProviderAdapter, resolveUpstreamModel, toChatMessages, toChatTools } from "../src/providerAdapter.js";
import { ProvidersService } from "../src/providersService.js";

function router(patch: Partial<RouterProfile> = {}): RouterProfile {
  return {
    id: "lmstudio",
    name: "LM Studio",
    kind: "lmstudio",
    baseUrl: "http://127.0.0.1:1234/v1",
    apiKey: null,
    enabled: true,
    models: ["qwen2.5-coder-7b"],
    modelsFetchedAt: Date.now(),
    lastProbe: { ok: true, at: Date.now(), detail: "1 model available.", models: ["qwen2.5-coder-7b"] },
    ...patch,
  };
}

describe("provider base URLs", () => {
  it("allows loopback http", () => {
    assert.equal(baseUrlProblem("http://127.0.0.1:1234/v1"), null);
    assert.equal(baseUrlProblem("http://localhost:1234/v1"), null);
    assert.equal(baseUrlProblem("http://192.168.1.9:8080/v1"), null);
  });

  it("allows https anywhere", () => {
    assert.equal(baseUrlProblem("https://openrouter.ai/api/v1"), null);
  });

  it("refuses plain http off the local network", () => {
    assert.match(String(baseUrlProblem("http://example.com/v1")), /https/);
  });

  it("refuses non-http schemes and query strings", () => {
    assert.match(String(baseUrlProblem("file:///etc/passwd")), /http/);
    assert.match(String(baseUrlProblem("http://127.0.0.1:1/v1?key=abc")), /query/);
    assert.match(String(baseUrlProblem("not a url")), /URL/);
  });

  it("refuses credentials in the URL", () => {
    assert.match(String(baseUrlProblem("https://user:pass@example.com/v1")), /key field/);
  });
});

describe("the picker gate", () => {
  it("shows a configured, enabled, healthy router", () => {
    assert.equal(inPicker(router()), true);
    assert.deepEqual(
      pickerColumns([router()]).map((c) => c.providerId),
      ["lmstudio"],
    );
  });

  it("hides a disabled router", () => {
    assert.equal(inPicker(router({ enabled: false })), false);
    assert.deepEqual(pickerColumns([router({ enabled: false })]), []);
  });

  it("hides a router that was never tested", () => {
    assert.equal(inPicker(router({ lastProbe: null })), false);
    assert.equal(isConfigured(router({ lastProbe: null })), false);
  });

  it("hides a router whose last test failed", () => {
    const failed = router({ lastProbe: { ok: false, at: Date.now(), detail: "Could not reach the endpoint.", models: [] } });
    assert.equal(isHealthy(failed), false);
    assert.equal(inPicker(failed), false);
    assert.deepEqual(pickerColumns([failed]), []);
  });

  it("hides a router with no models", () => {
    assert.equal(inPicker(router({ models: [] })), false);
  });

  it("reports why a router is missing from the view", () => {
    const view = toView(router({ enabled: false }), "lmstudio");
    assert.equal(view.inPicker, false);
    assert.equal(view.configured, true);
    assert.equal(view.healthy, true);
    assert.equal(view.active, true);
  });
});

describe("providers.json", () => {
  it("drops entries it cannot trust", () => {
    const file = normalizeProvidersFile({
      activeId: "gone",
      routers: [
        { id: "Bad Id", baseUrl: "http://127.0.0.1:1/v1" },
        { id: "file", baseUrl: "file:///etc/passwd" },
        { id: "ok", kind: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1", enabled: true, models: ["a"] },
      ],
    });
    assert.deepEqual(
      file.routers.map((r) => r.id),
      ["ok"],
    );
    // An active id naming no usable router falls back to Meta.
    assert.equal(file.activeId, null);
  });

  it("keeps an active id only for an enabled router", () => {
    const enabled = normalizeProvidersFile({
      activeId: "ok",
      routers: [{ id: "ok", kind: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1", enabled: true }],
    });
    assert.equal(enabled.activeId, "ok");
    const disabled = normalizeProvidersFile({
      activeId: "ok",
      routers: [{ id: "ok", kind: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1", enabled: false }],
    });
    assert.equal(disabled.activeId, null);
  });

  it("backs the old file up before overwriting it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "muse-providers-"));
    try {
      const store = new RouterStore(join(dir, "providers.json"));
      const first = normalizeProvidersFile({
        activeId: null,
        routers: [{ id: "lmstudio", kind: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1", enabled: true }],
      });
      await store.save(first);
      const second = { ...first, activeId: null, routers: [] };
      await store.save(second);
      const backup = JSON.parse(await readFile(join(dir, "providers.json.bak"), "utf8")) as { routers: unknown[] };
      assert.equal(backup.routers.length, 1);
      const names = await readdir(dir);
      assert.deepEqual(names.sort(), ["providers.json", "providers.json.bak"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("Responses to Chat Completions translation", () => {
  it("maps instructions, roles and tool results", () => {
    const messages = toChatMessages({
      instructions: "be brief",
      input: [
        { type: "message", role: "developer", content: "dev note" },
        { type: "message", role: "user", content: "hello" },
        { type: "function_call", name: "muse.read_file", arguments: "{\"path\":\"a\"}", call_id: "c1" },
        { type: "function_call_output", call_id: "c1", output: "file body" },
      ],
    });
    assert.deepEqual(
      messages.map((m) => m.role),
      ["system", "system", "user", "assistant", "tool"],
    );
    assert.equal(messages[0]?.content, "be brief");
    assert.equal(messages[4]?.tool_call_id, "c1");
    assert.equal(messages[4]?.content, "file body");
  });

  it("flattens typed content parts", () => {
    const messages = toChatMessages({
      input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "part one" }, { type: "input_text", text: " two" }] }],
    });
    assert.equal(messages[0]?.content, "part one two");
  });

  it("flattens namespaced tools to namespaced function names", () => {
    const tools = toChatTools([
      {
        type: "namespace",
        name: "muse",
        tools: [
          { type: "function", name: "read_file", description: "read", parameters: { type: "object" } },
          { type: "function", name: "search" },
        ],
      },
    ]);
    assert.deepEqual(
      tools.map((t) => t.function.name),
      ["muse.read_file", "muse.search"],
    );
    assert.equal(tools[0]?.function.description, "read");
  });

  it("resolves a router model, and maps a Meta id onto the router's own", () => {
    const target = { providerId: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1", apiKey: null, fallbackModel: "qwen", models: ["qwen", "llama"] };
    assert.equal(resolveUpstreamModel("llama", target), "llama");
    assert.equal(resolveUpstreamModel("muse-spark-1.3", target), "qwen");
    assert.equal(resolveUpstreamModel("muse-spark-1.3-contributor", target), "qwen");
  });
});

/** A fake LM Studio: answers /v1/models and streams one Chat Completions reply. */
async function fakeUpstream(text: string): Promise<{ server: Server; baseUrl: string; seen: Record<string, unknown>[] }> {
  const seen: Record<string, unknown>[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk.toString()));
    req.on("end", () => {
      if ((req.url ?? "").includes("/models")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "qwen2.5-coder-7b" }, { id: "llama-3.2-3b" }] }));
        return;
      }
      seen.push(JSON.parse(body) as Record<string, unknown>);
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const piece of [text.slice(0, 1), text.slice(1)]) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
      }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 7, completion_tokens: 2 } })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as AddressInfo).port;
  return { server, baseUrl: `http://127.0.0.1:${port}/v1`, seen };
}

describe("the adapter", () => {
  it("turns a Muse request into a streamed Chat Completions answer", async () => {
    const upstream = await fakeUpstream("OK");
    const adapter = new ProviderAdapter();
    try {
      const port = await adapter.start();
      adapter.setTarget({
        providerId: "lmstudio",
        baseUrl: upstream.baseUrl,
        apiKey: null,
        fallbackModel: "qwen2.5-coder-7b",
        models: ["qwen2.5-coder-7b"],
      });
      const response = await fetch(`http://127.0.0.1:${port}/responses`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: "muse-spark-1.3",
          instructions: "be brief",
          input: [{ type: "message", role: "user", content: "reply with exactly OK" }],
          stream: true,
          tools: [{ type: "namespace", name: "muse", tools: [{ type: "function", name: "read_file" }] }],
        }),
      });
      assert.equal(response.status, 200);
      const stream = await response.text();
      assert.match(stream, /event: response\.created/);
      assert.match(stream, /"delta":"O"/);
      assert.match(stream, /"delta":"K"/);
      assert.match(stream, /event: response\.completed/);
      assert.match(stream, /"text":"OK"/);

      const sent = upstream.seen[0] as Record<string, unknown>;
      assert.equal(sent["model"], "qwen2.5-coder-7b");
      assert.equal(sent["stream"], true);
      assert.deepEqual(
        (sent["messages"] as { role: string }[]).map((m) => m.role),
        ["system", "user"],
      );
      const tools = sent["tools"] as { function: { name: string } }[];
      assert.equal(tools[0]?.function.name, "muse.read_file");
    } finally {
      await adapter.stop();
      upstream.server.close();
    }
  });

  it("refuses when no router is active instead of forwarding", async () => {
    const adapter = new ProviderAdapter();
    try {
      const port = await adapter.start();
      adapter.setTarget(null);
      const response = await fetch(`http://127.0.0.1:${port}/responses`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "x", input: [] }),
      });
      const stream = await response.text();
      assert.match(stream, /response\.failed/);
      assert.match(stream, /no_router/);
    } finally {
      await adapter.stop();
    }
  });

  it("lists the router's models for Muse's catalog call", async () => {
    const adapter = new ProviderAdapter();
    try {
      const port = await adapter.start();
      adapter.setTarget({ providerId: "lmstudio", baseUrl: "http://127.0.0.1:1/v1", apiKey: null, fallbackModel: "a", models: ["a", "b"] });
      const response = await fetch(`http://127.0.0.1:${port}/muse-code/models`);
      const body = (await response.json()) as { models: { id: string }[] };
      assert.deepEqual(
        body.models.map((m) => m.id),
        ["a", "b"],
      );
    } finally {
      await adapter.stop();
    }
  });
});

describe("the provider service", () => {
  it("refuses to activate a router that was never tested", async () => {
    const service = new ProvidersService({ dataDir: null });
    await service.hydrate();
    // No routers at all: switching to an unknown id is a 404-shaped refusal.
    await assert.rejects(() => service.switchTo("lmstudio"), /No router with that id/);
    // Meta is always available.
    const view = await service.switchTo(null);
    assert.equal(view.activeId, null);
    assert.equal(view.meta, true);
  });

  it("saves a router only after the endpoint answered with models", async () => {
    const dir = await mkdtemp(join(tmpdir(), "muse-providers-"));
    const upstream = await fakeUpstream("OK");
    try {
      const service = new ProvidersService({ dataDir: dir });
      const saved = await service.upsert({
        id: "lmstudio",
        kind: "lmstudio",
        name: "LM Studio",
        baseUrl: upstream.baseUrl,
        enabled: true,
      });
      assert.equal(saved.configured, true);
      assert.deepEqual(saved.models, ["qwen2.5-coder-7b", "llama-3.2-3b"]);
      assert.equal(saved.inPicker, true);
      const view = await service.view();
      assert.deepEqual(
        view.columns.map((c) => c.providerId),
        ["lmstudio"],
      );
      const stored = JSON.parse(await readFile(join(dir, "providers.json"), "utf8")) as { routers: unknown[] };
      assert.equal(stored.routers.length, 1);
    } finally {
      upstream.server.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("removes a router from the picker when it is deleted", async () => {
    const dir = await mkdtemp(join(tmpdir(), "muse-providers-"));
    const upstream = await fakeUpstream("OK");
    try {
      const service = new ProvidersService({ dataDir: dir });
      await service.upsert({ id: "lmstudio", kind: "lmstudio", baseUrl: upstream.baseUrl, enabled: true });
      assert.equal((await service.columns()).length, 1);
      await service.remove("lmstudio");
      assert.deepEqual(await service.columns(), []);
      assert.equal((await service.view()).activeId, null);
    } finally {
      upstream.server.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("records a failed probe and keeps the router out of the picker", async () => {
    const dir = await mkdtemp(join(tmpdir(), "muse-providers-"));
    try {
      await writeFile(join(dir, "providers.json"), JSON.stringify({ schemaVersion: 1, activeId: null, routers: [] }), "utf8");
      const service = new ProvidersService({ dataDir: dir });
      const saved = await service.upsert({
        id: "dead",
        kind: "openai-compatible",
        baseUrl: "http://127.0.0.1:9/v1",
        enabled: true,
      });
      assert.equal(saved.configured, false);
      assert.equal(saved.inPicker, false);
      assert.match(saved.lastProbe?.detail ?? "", /Could not reach|did not answer/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
