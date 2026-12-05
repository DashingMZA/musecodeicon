// Router providers: named OpenAI-compatible endpoints (LM Studio, OpenRouter,
// any /v1 server) that a thread can be routed through instead of Meta.
//
// Two rules shape this module:
//
// 1. Meta stays the default and is never disabled. Nothing here writes the
//    user's Meta login or `provider` in ~/.config/muse/settings.json; a router
//    only takes effect through the `--base-url` the app passes at spawn, so
//    removing a router restores Meta with no restore step at all.
// 2. A router is "visible" only when it is both configured (saved settings that
//    passed Test) and active (the enabled toggle on AND the last health check
//    passing). Everything else is filtered out before it reaches the picker.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export type RouterKind = "lmstudio" | "openrouter" | "openai-compatible";

export interface RouterProbe {
  ok: boolean;
  at: number;
  /** Why the last probe failed, or a short success note. Never contains a key. */
  detail: string;
  /** Model ids the endpoint reported, in its own order. */
  models: string[];
}

export interface RouterProfile {
  id: string;
  name: string;
  kind: RouterKind;
  /** Origin plus `/v1`, e.g. http://127.0.0.1:1234/v1. Never carries a key. */
  baseUrl: string;
  /** Bearer token. Kept in providers.json (user-owned data), never logged. */
  apiKey: string | null;
  enabled: boolean;
  /** Cached model ids for the picker; refreshed by Refresh. */
  models: string[];
  modelsFetchedAt: number | null;
  /** The last Test/health result; null until a router has been tested. */
  lastProbe: RouterProbe | null;
}

export interface ProvidersFile {
  schemaVersion: 1;
  /** The router threads are routed through; null means Meta. */
  activeId: string | null;
  routers: RouterProfile[];
}

/** One router column in the model picker. Only routers that pass both gates exist here. */
export interface PickerColumn {
  providerId: string;
  name: string;
  kind: RouterKind;
  models: string[];
}

/** What Settings shows: every saved router, plus why it is or is not in the picker. */
export interface RouterView extends RouterProfile {
  configured: boolean;
  healthy: boolean;
  active: boolean;
  /** False when the router is configured and enabled but its last probe failed. */
  inPicker: boolean;
}

export interface ProvidersView {
  /** Always first: Meta is never removable. */
  meta: true;
  activeId: string | null;
  routers: RouterView[];
  /** Provider columns for the model picker, Meta first. */
  columns: PickerColumn[];
}

const EMPTY: ProvidersFile = { schemaVersion: 1, activeId: null, routers: [] };

const KINDS: readonly RouterKind[] = ["lmstudio", "openrouter", "openai-compatible"];

/** Every id the picker and the routes accept: lowercase letters, digits, dash, underscore. */
export function isRouterId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value);
}

export function isRouterKind(value: unknown): value is RouterKind {
  return typeof value === "string" && (KINDS as readonly string[]).includes(value);
}

/**
 * A base URL we are willing to fetch. Loopback, private ranges and https only:
 * a router URL is user input that this process will call, so `file:` and
 * link-local metadata addresses are refused rather than requested.
 */
export function baseUrlProblem(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) {
    return "Enter the endpoint URL, like http://127.0.0.1:1234/v1";
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return "That is not a full URL. Include http:// or https://.";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "Use http:// or https://.";
  }
  if (url.username || url.password) {
    return "Put credentials in the key field, not the URL.";
  }
  if (url.search || url.hash) {
    return "Drop the query string and fragment from the endpoint URL.";
  }
  const host = url.hostname.toLowerCase();
  const loopback = host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  if (url.protocol === "http:") {
    const isPrivate =
      loopback ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^127\./.test(host);
    if (!isPrivate) {
      return "Plain http is only allowed for loopback or private-network addresses; use https.";
    }
  }
  if (host === "169.254.169.254" || host === "metadata.google.internal") {
    return "That address is a cloud metadata endpoint, not a model server.";
  }
  return null;
}

/** The folder `muse` keeps settings.json in, honouring XDG_CONFIG_HOME. */
export function museConfigDir(home = homedir(), env: NodeJS.ProcessEnv = process.env): string {
  const xdg = env["XDG_CONFIG_HOME"];
  return join(xdg && xdg.trim() ? xdg : join(home, ".config"), "muse");
}

/** Reads the `provider` and `model` Muse resolved from settings.json. Absent file reads as nulls. */
export async function readMuseDefaults(
  configDir = museConfigDir(),
): Promise<{ provider: string | null; model: string | null }> {
  try {
    const parsed = JSON.parse(await readFile(join(configDir, "settings.json"), "utf8")) as Record<string, unknown>;
    return {
      provider: typeof parsed["provider"] === "string" ? parsed["provider"] : null,
      model: typeof parsed["model"] === "string" ? parsed["model"] : null,
    };
  } catch {
    return { provider: null, model: null };
  }
}

/** Writes a file through a temporary sibling so a reader never sees half a file. */
async function writeAtomic(path: string, text: string): Promise<void> {
  const temp = `${path}.tmp-${process.pid}`;
  await writeFile(temp, text, "utf8");
  await rename(temp, path);
}

/** Keeps one `.bak` of the previous contents before any write. */
async function backup(path: string): Promise<void> {
  if (!existsSync(path)) {
    return;
  }
  await copyFile(path, `${path}.bak`);
}

/**
 * providers.json: the router list, its cached models and the active choice.
 * Every write backs the old file up and lands atomically, so a crash mid-write
 * leaves either the old file or the new one, never a truncated list.
 */
export class RouterStore {
  constructor(private readonly filePath: string) {}

  get path(): string {
    return this.filePath;
  }

  async load(): Promise<ProvidersFile> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(this.filePath, "utf8"));
    } catch {
      return { ...EMPTY, routers: [] };
    }
    return normalizeProvidersFile(parsed);
  }

  async save(file: ProvidersFile): Promise<void> {
    await mkdir(join(this.filePath, ".."), { recursive: true });
    await backup(this.filePath);
    await writeAtomic(this.filePath, `${JSON.stringify(file, null, 2)}\n`);
  }
}

/**
 * Turns whatever was on disk into a file this module can trust: unknown kinds
 * and unusable URLs are dropped, and an active id that names no enabled router
 * falls back to Meta rather than routing to something half-configured.
 */
export function normalizeProvidersFile(raw: unknown): ProvidersFile {
  const record = (raw ?? {}) as Record<string, unknown>;
  const list = Array.isArray(record["routers"]) ? record["routers"] : [];
  const seen = new Set<string>();
  const routers: RouterProfile[] = [];
  for (const entry of list) {
    const item = (entry ?? {}) as Record<string, unknown>;
    const id = item["id"];
    if (!isRouterId(id) || seen.has(id)) {
      continue;
    }
    const kind = isRouterKind(item["kind"]) ? item["kind"] : "openai-compatible";
    const baseUrl = typeof item["baseUrl"] === "string" ? item["baseUrl"].trim() : "";
    if (baseUrlProblem(baseUrl)) {
      continue;
    }
    seen.add(id);
    const probe = asProbe(item["lastProbe"]);
    routers.push({
      id,
      name: typeof item["name"] === "string" && item["name"].trim() ? item["name"].trim().slice(0, 80) : id,
      kind,
      baseUrl,
      apiKey: typeof item["apiKey"] === "string" && item["apiKey"] ? item["apiKey"] : null,
      enabled: item["enabled"] === true,
      models: asModelList(item["models"]),
      modelsFetchedAt: typeof item["modelsFetchedAt"] === "number" ? item["modelsFetchedAt"] : null,
      lastProbe: probe,
    });
  }
  const activeId = isRouterId(record["activeId"]) && routers.some((r) => r.id === record["activeId"] && r.enabled)
    ? (record["activeId"] as string)
    : null;
  return { schemaVersion: 1, activeId, routers };
}

function asModelList(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const names = raw.filter((m): m is string => typeof m === "string" && m.trim().length > 0 && m.length <= 200);
  return [...new Set(names)].slice(0, 500);
}

function asProbe(raw: unknown): RouterProbe | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const item = raw as Record<string, unknown>;
  if (typeof item["ok"] !== "boolean" || typeof item["at"] !== "number") {
    return null;
  }
  return {
    ok: item["ok"],
    at: item["at"],
    detail: typeof item["detail"] === "string" ? item["detail"].slice(0, 300) : "",
    models: asModelList(item["models"]),
  };
}

/** Configured means the saved profile is usable on its own, before any test. */
export function isConfigured(router: RouterProfile): boolean {
  return baseUrlProblem(router.baseUrl) === null && router.models.length > 0 && router.lastProbe !== null;
}

/** Healthy means the last probe passed; a router that never ran one is not healthy. */
export function isHealthy(router: RouterProfile): boolean {
  return router.lastProbe?.ok === true;
}

/** The picker gate: configured, enabled and healthy — all three, no placeholders. */
export function inPicker(router: RouterProfile): boolean {
  return isConfigured(router) && router.enabled && isHealthy(router);
}

export function toView(router: RouterProfile, activeId: string | null): RouterView {
  return {
    ...router,
    configured: isConfigured(router),
    healthy: isHealthy(router),
    active: activeId === router.id,
    inPicker: inPicker(router),
  };
}

export function pickerColumns(routers: RouterProfile[]): PickerColumn[] {
  return routers
    .filter(inPicker)
    .map((router) => ({ providerId: router.id, name: router.name, kind: router.kind, models: router.models }));
}

/**
 * Asks an OpenAI-compatible endpoint for its models. Two shapes are in the
 * wild: OpenAI's `{ data: [{ id }] }` and the raw array some local servers
 * return. A key is sent only when one is configured.
 */
export async function fetchRouterModels(
  router: Pick<RouterProfile, "baseUrl" | "apiKey">,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 6000,
): Promise<{ ok: boolean; detail: string; models: string[] }> {
  const problem = baseUrlProblem(router.baseUrl);
  if (problem) {
    return { ok: false, detail: problem, models: [] };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { accept: "application/json" };
    if (router.apiKey) {
      headers["authorization"] = `Bearer ${router.apiKey}`;
    }
    const response = await fetchImpl(`${router.baseUrl.replace(/\/+$/, "")}/models`, {
      headers,
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, detail: `The endpoint answered ${response.status}.`, models: [] };
    }
    const body: unknown = await response.json();
    const models = modelsFromBody(body);
    if (models.length === 0) {
      return { ok: false, detail: "Connected, but it listed no models. Load a model first.", models: [] };
    }
    return { ok: true, detail: `${models.length} model${models.length === 1 ? "" : "s"} available.`, models };
  } catch (error) {
    const name = (error as { name?: string }).name;
    return {
      ok: false,
      detail: name === "AbortError" ? "The endpoint did not answer in time." : "Could not reach the endpoint.",
      models: [],
    };
  } finally {
    clearTimeout(timer);
  }
}

function modelsFromBody(body: unknown): string[] {
  if (Array.isArray(body)) {
    return asModelList(body.map((entry) => (entry as Record<string, unknown>)?.["id"] ?? entry));
  }
  const record = (body ?? {}) as Record<string, unknown>;
  const data = record["data"];
  if (Array.isArray(data)) {
    return asModelList(data.map((entry) => (entry as Record<string, unknown>)?.["id"]));
  }
  const models = record["models"];
  if (Array.isArray(models)) {
    return asModelList(models.map((entry) => (entry as Record<string, unknown>)?.["id"] ?? entry));
  }
  return [];
}

/** The LM Studio CLI, when it is installed. Only used for start/status/load. */
export function lmStudioCli(home = homedir(), platform = process.platform): string | null {
  const suffix = platform === "win32" ? "lms.exe" : "lms";
  const candidates =
    platform === "win32"
      ? [join(home, ".lmstudio", "bin", suffix), join(home, "AppData", "Local", "LM-Studio", suffix)]
      : [join(home, ".lmstudio", "bin", suffix), "/usr/local/bin/lms", "/opt/homebrew/bin/lms"];
  return candidates.find((path) => existsSync(path)) ?? null;
}

export interface LmStudioStatus {
  available: boolean;
  /** `lms server status` said the server is up. */
  running: boolean;
  detail: string;
}

function run(cli: string, args: string[], timeoutMs = 15000): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    const child = spawn(cli, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.stderr?.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout: out });
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ code: 1, stdout: "" });
    });
  });
}

export async function lmStudioStatus(cli: string | null = lmStudioCli()): Promise<LmStudioStatus> {
  if (!cli) {
    return { available: false, running: false, detail: "The LM Studio CLI (lms) was not found." };
  }
  const status = await run(cli, ["server", "status"]);
  const running = status.code === 0;
  return {
    available: true,
    running,
    detail: running ? "LM Studio's server is running." : "LM Studio's server is stopped.",
  };
}

/** Starts LM Studio's local server. Idempotent: an already-running server is left alone. */
export async function lmStudioStart(cli: string | null = lmStudioCli()): Promise<LmStudioStatus> {
  if (!cli) {
    return { available: false, running: false, detail: "The LM Studio CLI (lms) was not found." };
  }
  const current = await lmStudioStatus(cli);
  if (current.running) {
    return current;
  }
  const started = await run(cli, ["server", "start"], 45000);
  const after = await lmStudioStatus(cli);
  return {
    available: true,
    running: after.running,
    detail: after.running ? "Started LM Studio's server." : after.detail || `lms exited ${started.code}.`,
  };
}

/** Loads a model into LM Studio so a first turn does not wait on a cold load. */
export async function lmStudioLoad(cli: string | null, model: string): Promise<{ ok: boolean; detail: string }> {
  if (!cli) {
    return { ok: false, detail: "The LM Studio CLI (lms) was not found." };
  }
  if (!model.trim()) {
    return { ok: false, detail: "Name the model to load." };
  }
  const result = await run(cli, ["load", model], 180000);
  return { ok: result.code === 0, detail: result.code === 0 ? `Loaded ${model}.` : `lms load exited ${result.code}.` };
}

/**
 * The exact `--base-url` the app hands `muse serve`, or null for Meta.
 * A loopback adapter front is used so the router's own URL and key never have
 * to be understood by the CLI.
 */
export function serveBaseUrl(active: RouterProfile | null, adapterPort: number): string | null {
  return active ? `http://127.0.0.1:${adapterPort}` : null;
}

export const PROVIDER_NAMES: Record<RouterKind, string> = {
  lmstudio: "LM Studio",
  openrouter: "OpenRouter",
  "openai-compatible": "OpenAI-compatible",
};

/** The API-key page a user needs for a hosted router; null for a local one. */
export function keyHint(kind: RouterKind): string | null {
  if (kind === "openrouter") {
    return "Create a key at openrouter.ai/keys";
  }
  if (kind === "openai-compatible") {
    return "Paste the key your endpoint expects, or leave it empty.";
  }
  return null;
}
