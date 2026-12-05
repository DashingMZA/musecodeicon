// The loopback provider adapter.
//
// Muse's `meta` provider speaks the OpenAI *Responses* API: it POSTs
// `/responses` with `input[]` message items and reads an SSE stream back
// (see docs/PROTOCOL.md for the captured transcript). Routers speak the OpenAI
// *Chat Completions* API. This adapter sits on 127.0.0.1 and translates one to
// the other, so `muse serve --base-url http://127.0.0.1:<port>` talks to
// LM Studio, OpenRouter or any compatible endpoint.
//
// It binds loopback only, holds the router's key in memory, and never logs a
// request body, a header or a key.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** Just enough of a router to forward to. */
export interface AdapterTarget {
  providerId: string;
  baseUrl: string;
  apiKey: string | null;
  /** Upstream model id used when the request names one we do not know. */
  fallbackModel: string;
  /** Model ids this router advertises, so a known id is passed through as-is. */
  models: string[];
}

export interface AdapterOptions {
  port?: number;
  host?: string;
  /** Called for each translated turn; used by the health check and the tests. */
  onTurn?: (info: { model: string; streaming: boolean; toolCount: number }) => void;
  fetchImpl?: typeof fetch;
}

// ---- Responses <-> Chat Completions translation ---------------------------

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
  name?: string;
}

interface ChatTool {
  type: "function";
  function: { name: string; description?: string; parameters?: unknown };
}

/** Text of a Responses content field: a bare string, or typed parts. */
function contentText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((part) => {
      const item = (part ?? {}) as Record<string, unknown>;
      return typeof item["text"] === "string" ? item["text"] : "";
    })
    .join("");
}

/**
 * Flattens Muse's tools into Chat Completions function tools. Muse sends
 * namespace groups (`{type:"namespace", name:"muse", tools:[…]}`); each inner
 * tool becomes one function, named `<namespace>.<tool>` when a namespace is
 * present so the name the model returns is unambiguous.
 */
export function toChatTools(tools: unknown): ChatTool[] {
  if (!Array.isArray(tools)) {
    return [];
  }
  const out: ChatTool[] = [];
  for (const entry of tools) {
    const tool = (entry ?? {}) as Record<string, unknown>;
    if (tool["type"] === "function" && typeof tool["name"] === "string") {
      out.push({
        type: "function",
        function: {
          name: tool["name"],
          ...(typeof tool["description"] === "string" ? { description: tool["description"] } : {}),
          parameters: tool["parameters"] ?? { type: "object", properties: {} },
        },
      });
      continue;
    }
    if (tool["type"] === "namespace" && Array.isArray(tool["tools"])) {
      const prefix = typeof tool["name"] === "string" && tool["name"] ? `${tool["name"]}.` : "";
      for (const inner of tool["tools"]) {
        const fn = (inner ?? {}) as Record<string, unknown>;
        if (fn["type"] !== "function" || typeof fn["name"] !== "string") {
          continue;
        }
        out.push({
          type: "function",
          function: {
            name: `${prefix}${fn["name"]}`,
            ...(typeof fn["description"] === "string" ? { description: fn["description"] } : {}),
            parameters: fn["parameters"] ?? { type: "object", properties: {} },
          },
        });
      }
    }
  }
  return out;
}

/** Maps a Responses request body onto Chat Completions messages. */
export function toChatMessages(body: Record<string, unknown>): ChatMessage[] {
  const messages: ChatMessage[] = [];
  if (typeof body["instructions"] === "string" && body["instructions"].trim()) {
    messages.push({ role: "system", content: body["instructions"] });
  }
  const input = body["input"];
  const items = Array.isArray(input) ? input : typeof input === "string" ? [{ type: "message", role: "user", content: input }] : [];
  for (const entry of items) {
    const item = (entry ?? {}) as Record<string, unknown>;
    const type = item["type"];
    if (type === "function_call_output") {
      const callId = typeof item["call_id"] === "string" ? item["call_id"] : "";
      messages.push({ role: "tool", tool_call_id: callId, content: contentText(item["output"]) });
      continue;
    }
    if (type === "function_call") {
      const name = typeof item["name"] === "string" ? item["name"] : "";
      const args = typeof item["arguments"] === "string" ? item["arguments"] : JSON.stringify(item["arguments"] ?? {});
      const callId = typeof item["call_id"] === "string" ? item["call_id"] : `call_${messages.length}`;
      messages.push({ role: "assistant", content: null, tool_calls: [{ id: callId, type: "function", function: { name, arguments: args } }] });
      continue;
    }
    const role = item["role"];
    if (role === "system" || role === "developer") {
      messages.push({ role: "system", content: contentText(item["content"]) });
    } else if (role === "assistant") {
      messages.push({ role: "assistant", content: contentText(item["content"]) });
    } else if (role === "user") {
      messages.push({ role: "user", content: contentText(item["content"]) });
    }
  }
  if (messages.length === 0) {
    messages.push({ role: "user", content: "" });
  }
  return messages;
}

/** Upstream model for a request: a known router model, else the router's fallback. */
export function resolveUpstreamModel(requested: unknown, target: AdapterTarget): string {
  const wanted = typeof requested === "string" ? requested : "";
  if (wanted && target.models.includes(wanted)) {
    return wanted;
  }
  // Muse asks for Meta ids (including the `-contributor` variant) on a router
  // route; those are not upstream models, so the router's own pick wins.
  const stripped = wanted.replace(/-contributor$/i, "");
  if (stripped && target.models.includes(stripped)) {
    return stripped;
  }
  return target.fallbackModel || target.models[0] || wanted;
}

// ---- SSE writing ---------------------------------------------------------

interface Emitter {
  seq: number;
  write: (type: string, data: Record<string, unknown>) => void;
}

function emitter(res: ServerResponse): Emitter {
  const state: Emitter = {
    seq: 0,
    write(type, data) {
      res.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: state.seq++, ...data })}\n\n`);
    },
  };
  return state;
}

function messageItem(status: "in_progress" | "completed", text: string, id: string): Record<string, unknown> {
  return {
    id,
    type: "message",
    status,
    role: "assistant",
    content:
      status === "completed"
        ? [{ type: "output_text", text, annotations: [], logprobs: [] }]
        : [],
  };
}

function responseObject(model: string, status: string, output: unknown[], usage: unknown): Record<string, unknown> {
  return {
    id: "resp_adapter",
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status,
    background: false,
    error: null,
    incomplete_details: null,
    instructions: null,
    max_output_tokens: null,
    max_tool_calls: null,
    model,
    output,
    parallel_tool_calls: true,
    previous_response_id: null,
    prompt_cache_key: null,
    reasoning: { effort: null, summary: null },
    safety_identifier: null,
    service_tier: "default",
    store: false,
    temperature: 1,
    text: { format: { type: "text" } },
    tool_choice: "auto",
    tools: [],
    top_logprobs: 0,
    top_p: 1,
    truncation: "disabled",
    usage,
    user: null,
    metadata: {},
  };
}

function usageOf(raw: unknown): Record<string, unknown> {
  const record = (raw ?? {}) as Record<string, unknown>;
  const input = typeof record["prompt_tokens"] === "number" ? record["prompt_tokens"] : 0;
  const output = typeof record["completion_tokens"] === "number" ? record["completion_tokens"] : 0;
  return {
    input_tokens: input,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: output,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: input + output,
  };
}

// ---- The adapter ---------------------------------------------------------

/**
 * One adapter process fronting whichever router is active. `setTarget(null)`
 * puts it back onto the "Meta is active" state, where it refuses instead of
 * forwarding somewhere the user did not choose.
 */
export class ProviderAdapter {
  private server: Server | null = null;
  private target: AdapterTarget | null = null;
  private port = 8817;

  constructor(private readonly options: AdapterOptions = {}) {}

  get listening(): boolean {
    return this.server !== null;
  }

  get activePort(): number {
    return this.port;
  }

  setTarget(target: AdapterTarget | null): void {
    this.target = target;
  }

  /** Starts once; a second call reuses the running listener. */
  async start(): Promise<number> {
    if (this.server) {
      return this.port;
    }
    const server = createServer((req, res) => {
      void this.handle(req, res).catch(() => {
        if (!res.headersSent) {
          res.writeHead(500, { "content-type": "application/json" });
        }
        res.end();
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.options.port ?? 0, this.options.host ?? "127.0.0.1", () => resolve());
    });
    this.server = server;
    this.port = (server.address() as AddressInfo).port;
    return this.port;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) {
      return;
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url ?? "/";
    if (req.method === "GET" && url.startsWith("/muse-code/models")) {
      const models = this.target?.models ?? [];
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ models: models.map((id) => ({ id, display_label: id })) }));
      return;
    }
    if (req.method === "POST" && url.startsWith("/responses")) {
      await this.respond(req, res);
      return;
    }
    if (req.method === "GET" && url.startsWith("/health")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, provider: this.target?.providerId ?? null }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "Not found", type: "not_found" } }));
  }

  private async respond(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJson(req);
    const target = this.target;
    const fetchImpl = this.options.fetchImpl ?? fetch;
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    const out = emitter(res);

    if (!target) {
      out.write("response.failed", {
        response: { ...responseObject("", "failed", [], null), error: { code: "no_router", message: "No router is active." } },
      });
      res.end();
      return;
    }

    const model = resolveUpstreamModel(body["model"], target);
    const tools = toChatTools(body["tools"]);
    const messages = toChatMessages(body);
    const upstreamBody: Record<string, unknown> = { model, messages, stream: true };
    if (tools.length > 0) {
      upstreamBody["tools"] = tools;
      upstreamBody["tool_choice"] = "auto";
    }
    const maxOut = body["max_output_tokens"];
    if (typeof maxOut === "number" && maxOut > 0) {
      upstreamBody["max_tokens"] = Math.min(maxOut, 8192);
    }
    this.options.onTurn?.({ model, streaming: true, toolCount: tools.length });

    let upstream: Response;
    try {
      const headers: Record<string, string> = { "content-type": "application/json", accept: "text/event-stream" };
      if (target.apiKey) {
        headers["authorization"] = `Bearer ${target.apiKey}`;
      }
      upstream = await fetchImpl(`${target.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify(upstreamBody),
      });
    } catch {
      out.write("response.failed", {
        response: { ...responseObject(model, "failed", [], null), error: { code: "upstream_unreachable", message: "The router did not answer." } },
      });
      res.end();
      return;
    }

    if (!upstream.ok || !upstream.body) {
      out.write("response.failed", {
        response: {
          ...responseObject(model, "failed", [], null),
          error: { code: "upstream_error", message: `The router answered ${upstream.status}.` },
        },
      });
      res.end();
      return;
    }

    out.write("response.created", { response: responseObject(model, "in_progress", [], null) });
    out.write("response.in_progress", { response: responseObject(model, "in_progress", [], null) });

    const messageId = `msg_${Date.now()}`;
    let text = "";
    let textOpen = false;
    const calls: { id: string; name: string; args: string; index: number }[] = [];
    const openCall = (call: { id: string; name: string; args: string; index: number }) => {
      out.write("response.output_item.added", {
        output_index: call.index,
        item: { id: call.id, type: "function_call", status: "in_progress", call_id: call.id, name: call.name, arguments: "" },
      });
    };

    const openText = () => {
      if (textOpen) {
        return;
      }
      textOpen = true;
      out.write("response.output_item.added", { output_index: 0, item: messageItem("in_progress", "", messageId) });
      out.write("response.content_part.added", {
        item_id: messageId,
        output_index: 0,
        content_index: 0,
        part: { type: "output_text", text: "", annotations: [], logprobs: [] },
      });
    };

    const contentType = upstream.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      // Some local servers ignore `stream: true`; answer with one whole delta.
      const payload = (await upstream.json()) as Record<string, unknown>;
      const choice = (Array.isArray(payload["choices"]) ? payload["choices"][0] : null) as Record<string, unknown> | null;
      const message = (choice?.["message"] ?? {}) as Record<string, unknown>;
      text = contentText(message["content"]);
      const toolCalls = Array.isArray(message["tool_calls"]) ? message["tool_calls"] : [];
      if (text) {
        openText();
        out.write("response.output_text.delta", { item_id: messageId, output_index: 0, content_index: 0, delta: text, logprobs: [] });
      }
      toolCalls.forEach((entry, index) => {
        const call = (entry ?? {}) as Record<string, unknown>;
        const fn = (call["function"] ?? {}) as Record<string, unknown>;
        const record = {
          id: typeof call["id"] === "string" ? call["id"] : `call_${index}`,
          name: typeof fn["name"] === "string" ? fn["name"] : "tool",
          args: typeof fn["arguments"] === "string" ? fn["arguments"] : "",
          index: textOpen ? index + 1 : index,
        };
        calls.push(record);
        openCall(record);
        out.write("response.function_call_arguments.delta", { item_id: record.id, output_index: record.index, delta: record.args });
      });
      this.finish(out, res, model, messageId, text, calls, payload["usage"]);
      return;
    }

    // Streaming: accumulate text and tool calls as they arrive.
    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let usage: unknown = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      for (;;) {
        const index = buffer.indexOf("\n");
        if (index < 0) {
          break;
        }
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line.startsWith("data:")) {
          continue;
        }
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") {
          continue;
        }
        let event: Record<string, unknown>;
        try {
          event = JSON.parse(data) as Record<string, unknown>;
        } catch {
          continue;
        }
        if (event["usage"]) {
          usage = event["usage"];
        }
        const choice = (Array.isArray(event["choices"]) ? event["choices"][0] : null) as Record<string, unknown> | null;
        const delta = (choice?.["delta"] ?? {}) as Record<string, unknown>;
        const piece = contentText(delta["content"]);
        if (piece) {
          openText();
          text += piece;
          out.write("response.output_text.delta", {
            item_id: messageId,
            output_index: 0,
            content_index: 0,
            delta: piece,
            logprobs: [],
          });
        }
        const deltas = Array.isArray(delta["tool_calls"]) ? delta["tool_calls"] : [];
        for (const entry of deltas) {
          const call = (entry ?? {}) as Record<string, unknown>;
          const upstreamIndex = typeof call["index"] === "number" ? call["index"] : calls.length;
          let record = calls.find((c) => c.index === upstreamIndex + (textOpen ? 1 : 0));
          if (!record) {
            const fn = (call["function"] ?? {}) as Record<string, unknown>;
            record = {
              id: typeof call["id"] === "string" && call["id"] ? call["id"] : `call_${upstreamIndex}`,
              name: typeof fn["name"] === "string" ? fn["name"] : "tool",
              args: "",
              index: upstreamIndex + (textOpen ? 1 : 0),
            };
            calls.push(record);
            openCall(record);
          }
          const fn = (call["function"] ?? {}) as Record<string, unknown>;
          const argsDelta = typeof fn["arguments"] === "string" ? fn["arguments"] : "";
          if (argsDelta) {
            record.args += argsDelta;
            out.write("response.function_call_arguments.delta", { item_id: record.id, output_index: record.index, delta: argsDelta });
          }
        }
      }
    }
    this.finish(out, res, model, messageId, text, calls, usage);
  }

  /** Closes every open item and the response, in the order Muse accepted. */
  private finish(
    out: Emitter,
    res: ServerResponse,
    model: string,
    messageId: string,
    text: string,
    calls: { id: string; name: string; args: string; index: number }[],
    usage: unknown,
  ): void {
    const output: unknown[] = [];
    if (text) {
      out.write("response.output_text.done", { item_id: messageId, output_index: 0, content_index: 0, text, logprobs: [] });
      out.write("response.content_part.done", {
        item_id: messageId,
        output_index: 0,
        content_index: 0,
        part: { type: "output_text", text, annotations: [], logprobs: [] },
      });
      out.write("response.output_item.done", { output_index: 0, item: messageItem("completed", text, messageId) });
      output.push(messageItem("completed", text, messageId));
    }
    for (const call of calls) {
      out.write("response.function_call_arguments.done", { item_id: call.id, output_index: call.index, arguments: call.args });
      const item = {
        id: call.id,
        type: "function_call",
        status: "completed",
        call_id: call.id,
        name: call.name,
        arguments: call.args,
      };
      out.write("response.output_item.done", { output_index: call.index, item });
      output.push(item);
    }
    out.write("response.completed", {
      response: responseObject(model, "completed", output, usageOf(usage)),
    });
    res.end();
  }
}

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk: Buffer) => {
      // Muse sends ~160 KB of instructions and tools; keep the whole request.
      body += chunk.toString();
      if (body.length > 8_000_000) {
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        const parsed = JSON.parse(body) as unknown;
        resolve(parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}
