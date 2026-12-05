// Ties the router store, the loopback adapter and LM Studio's CLI together.
// The server owns one of these; every provider route and the spawn path read
// it, so the picker, Settings and the running sessions cannot disagree.

import { join } from "node:path";
import { ProviderAdapter, type AdapterTarget } from "./providerAdapter.js";
import {
  RouterStore,
  baseUrlProblem,
  fetchRouterModels,
  isHealthy,
  isRouterId,
  isRouterKind,
  keyHint,
  lmStudioCli,
  lmStudioLoad,
  lmStudioStart,
  lmStudioStatus,
  normalizeProvidersFile,
  pickerColumns,
  readMuseDefaults,
  toView,
  type ProvidersFile,
  type ProvidersView,
  type RouterKind,
  type RouterProfile,
  type RouterView,
} from "./providers.js";

export interface UpsertRouterInput {
  id?: unknown;
  name?: unknown;
  kind?: unknown;
  baseUrl?: unknown;
  apiKey?: unknown;
  enabled?: unknown;
}

export interface ProvidersServiceOptions {
  /** Where providers.json lives; null keeps it in memory (tests, `:memory:`). */
  dataDir: string | null;
  fetchImpl?: typeof fetch;
}

export class ProviderError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export class ProvidersService {
  private file: ProvidersFile = normalizeProvidersFile({});
  private loaded = false;
  private readonly adapter: ProviderAdapter;
  private readonly store: RouterStore | null;

  constructor(private readonly options: ProvidersServiceOptions) {
    this.store = options.dataDir ? new RouterStore(join(options.dataDir, "providers.json")) : null;
    this.adapter = new ProviderAdapter({ fetchImpl: options.fetchImpl });
  }

  /** Loads providers.json and re-arms the adapter for the saved active router. */
  async hydrate(): Promise<void> {
    if (this.loaded) {
      return;
    }
    this.loaded = true;
    this.file = this.store ? await this.store.load() : normalizeProvidersFile({});
    await this.applyActive();
  }

  private get fetchImpl(): typeof fetch {
    return this.options.fetchImpl ?? fetch;
  }

  private async save(): Promise<void> {
    if (this.store) {
      await this.store.save(this.file);
    }
  }

  private router(id: string): RouterProfile {
    const found = this.file.routers.find((r) => r.id === id);
    if (!found) {
      throw new ProviderError(404, "No router with that id.");
    }
    return found;
  }

  private activeRouter(): RouterProfile | null {
    if (!this.file.activeId) {
      return null;
    }
    return this.file.routers.find((r) => r.id === this.file.activeId) ?? null;
  }

  /** Points the adapter at the active router, or at nothing for Meta. */
  private async applyActive(): Promise<void> {
    const active = this.activeRouter();
    if (!active || !active.enabled) {
      this.adapter.setTarget(null);
      return;
    }
    if (!isHealthy(active)) {
      this.adapter.setTarget(null);
      return;
    }
    await this.adapter.start();
    this.adapter.setTarget(this.adapterTarget(active));
  }

  private adapterTarget(router: RouterProfile): AdapterTarget {
    return {
      providerId: router.id,
      baseUrl: router.baseUrl,
      apiKey: router.apiKey,
      fallbackModel: router.models[0] ?? "",
      models: router.models,
    };
  }

  /** The `--base-url` the app should pass to `muse serve`; null means plain Meta. */
  async serveBaseUrl(): Promise<string | null> {
    await this.hydrate();
    const active = this.activeRouter();
    if (!active || !active.enabled || !isHealthy(active)) {
      return null;
    }
    const port = await this.adapter.start();
    this.adapter.setTarget(this.adapterTarget(active));
    return `http://127.0.0.1:${port}`;
  }

  async view(): Promise<ProvidersView> {
    await this.hydrate();
    return {
      meta: true,
      activeId: this.file.activeId,
      routers: this.file.routers.map((router) => toView(router, this.file.activeId)),
      columns: pickerColumns(this.file.routers),
    };
  }

  /** Meta's own defaults, so the picker can label the Meta column honestly. */
  async metaDefaults(): Promise<{ provider: string | null; model: string | null }> {
    return await readMuseDefaults();
  }

  async upsert(input: UpsertRouterInput): Promise<RouterView> {
    await this.hydrate();
    const kind = input.kind;
    if (!isRouterKind(kind)) {
      throw new ProviderError(400, "Pick a router type.");
    }
    const baseUrl = typeof input.baseUrl === "string" ? input.baseUrl.trim().replace(/\/+$/, "") : "";
    const problem = baseUrlProblem(baseUrl);
    if (problem) {
      throw new ProviderError(400, problem);
    }
    const id = typeof input.id === "string" && input.id ? input.id : suggestId(kind, this.file.routers);
    if (!isRouterId(id)) {
      throw new ProviderError(400, "Use lowercase letters, digits, - and _ for the id.");
    }
    const name = typeof input.name === "string" && input.name.trim() ? input.name.trim().slice(0, 80) : defaultName(kind as RouterKind);
    const apiKey = typeof input.apiKey === "string" && input.apiKey.trim() ? input.apiKey.trim() : null;
    const enabled = input.enabled === true;

    const existing = this.file.routers.find((r) => r.id === id);
    const router: RouterProfile = existing ?? {
      id,
      name,
      kind: kind as RouterKind,
      baseUrl,
      apiKey,
      enabled,
      models: [],
      modelsFetchedAt: null,
      lastProbe: null,
    };
    router.name = name;
    router.kind = kind as RouterKind;
    router.baseUrl = baseUrl;
    router.apiKey = apiKey;
    router.enabled = enabled;

    // Testing here is what makes "configured" mean something: a saved router
    // has already answered once with its model list.
    const probe = await fetchRouterModels(router, this.fetchImpl);
    router.lastProbe = { ok: probe.ok, at: Date.now(), detail: probe.detail, models: probe.models };
    if (probe.ok) {
      router.models = probe.models;
      router.modelsFetchedAt = Date.now();
    }

    if (!existing) {
      this.file.routers.push(router);
    }
    if (this.file.activeId === id && (!router.enabled || !probe.ok)) {
      this.file.activeId = null;
    }
    await this.save();
    await this.applyActive();
    return toView(router, this.file.activeId);
  }

  async remove(id: string): Promise<void> {
    await this.hydrate();
    const before = this.file.routers.length;
    this.file.routers = this.file.routers.filter((r) => r.id !== id);
    if (this.file.routers.length === before) {
      throw new ProviderError(404, "No router with that id.");
    }
    if (this.file.activeId === id) {
      this.file.activeId = null;
    }
    await this.save();
    await this.applyActive();
  }

  /** Probes one router and records the result; this is the Settings Test button. */
  async test(id: string): Promise<RouterView> {
    await this.hydrate();
    const router = this.router(id);
    const probe = await fetchRouterModels(router, this.fetchImpl);
    router.lastProbe = { ok: probe.ok, at: Date.now(), detail: probe.detail, models: probe.models };
    if (probe.ok) {
      router.models = probe.models;
      router.modelsFetchedAt = Date.now();
    }
    if (!probe.ok && this.file.activeId === id) {
      this.file.activeId = null;
    }
    await this.save();
    await this.applyActive();
    return toView(router, this.file.activeId);
  }

  async refreshModels(id: string): Promise<RouterView> {
    return await this.test(id);
  }

  /**
   * Makes a router the active one, or `null` for Meta. Only a router that
   * passes the picker gate can be activated, so the picker never shows a column
   * the adapter cannot serve.
   */
  async switchTo(id: string | null): Promise<ProvidersView> {
    await this.hydrate();
    if (id === null) {
      this.file.activeId = null;
      await this.save();
      await this.applyActive();
      return await this.view();
    }
    const router = this.router(id);
    if (!router.enabled) {
      throw new ProviderError(400, "Enable the router before switching to it.");
    }
    if (!isHealthy(router)) {
      throw new ProviderError(400, "That router's last test failed. Test it again first.");
    }
    if (router.models.length === 0) {
      throw new ProviderError(400, "That router listed no models. Refresh its models first.");
    }
    this.file.activeId = id;
    await this.save();
    await this.applyActive();
    return await this.view();
  }

  /** Health for the Settings card: the adapter, and LM Studio when it is installed. */
  async status(): Promise<{
    adapter: { listening: boolean; port: number | null; providerId: string | null };
    lmStudio: { available: boolean; running: boolean; detail: string };
    activeId: string | null;
  }> {
    await this.hydrate();
    const active = this.activeRouter();
    return {
      adapter: {
        listening: this.adapter.listening,
        port: this.adapter.listening ? this.adapter.activePort : null,
        providerId: active?.id ?? null,
      },
      lmStudio: await lmStudioStatus(lmStudioCli()),
      activeId: this.file.activeId,
    };
  }

  /** Cold-start path: start LM Studio's server, load a model, then re-test. */
  async startLmStudio(model?: string | null, id?: string | null): Promise<{ ok: boolean; detail: string; router?: RouterView }> {
    await this.hydrate();
    const cli = lmStudioCli();
    const started = await lmStudioStart(cli);
    if (!started.running) {
      return { ok: false, detail: started.detail };
    }
    const wanted = model ?? this.file.routers.find((r) => r.id === id)?.models[0] ?? "";
    if (wanted) {
      const loaded = await lmStudioLoad(cli, wanted);
      if (!loaded.ok) {
        return { ok: false, detail: loaded.detail };
      }
    }
    const router = id ? this.router(id) : this.file.routers.find((r) => r.kind === "lmstudio");
    if (!router) {
      return { ok: true, detail: "LM Studio is serving." };
    }
    return { ok: true, detail: started.detail, router: await this.test(router.id) };
  }

  async stopAdapter(): Promise<void> {
    await this.adapter.stop();
  }

  /** What the UI needs to build the picker without asking again. */
  async columns(): Promise<ProvidersView["columns"]> {
    await this.hydrate();
    return pickerColumns(this.file.routers);
  }

  /** The key-page hint for a router type, for the Settings card. */
  hint(kind: RouterKind): string | null {
    return keyHint(kind);
  }
}

function defaultName(kind: RouterKind): string {
  if (kind === "lmstudio") {
    return "LM Studio";
  }
  if (kind === "openrouter") {
    return "OpenRouter";
  }
  return "Local endpoint";
}

function suggestId(kind: RouterKind, routers: RouterProfile[]): string {
  const base = kind;
  if (!routers.some((r) => r.id === base)) {
    return base;
  }
  for (let n = 2; n < 100; n += 1) {
    const candidate = `${base}-${n}`;
    if (!routers.some((r) => r.id === candidate)) {
      return candidate;
    }
  }
  return `${base}-${Date.now()}`;
}
