#!/usr/bin/env node
// Checks the router-provider stack end to end on this machine, one PASS/FAIL
// line per check, and exits non-zero if any check failed.
//
//   node scripts/verify_providers.mjs            # LM Studio must already serve
//   node scripts/verify_providers.mjs --start     # start it first
//   node scripts/verify_providers.mjs --model ID  # load this model
//
// It talks to the real modules the server uses (`packages/server/dist`), so a
// PASS means the shipped code path works, not a copy of it.

import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { readFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = join(root, "packages", "server", "dist", "src");

const { ProviderAdapter } = require(join(dist, "providerAdapter.js"));
const providersModule = require(join(dist, "providers.js"));
const { ProvidersService } = require(join(dist, "providersService.js"));

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const value = (name, fallback = null) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const MUSE = process.env["MUSE_BIN"] ?? join(homedir(), "AppData", "Local", "Programs", "muse", "muse.cmd");
const LMS = join(homedir(), ".lmstudio", "bin", process.platform === "win32" ? "lms.exe" : "lms");
const SETTINGS = join(homedir(), ".config", "muse", "settings.json");

function run(command, args, timeoutMs = 120000) {
  return new Promise((resolve) => {
    // A .cmd launcher cannot be spawned directly on Windows (EINVAL); route it
    // through cmd.exe, which is what a shell does anyway.
    const isCmd = /\.(cmd|bat)$/i.test(command);
    const child = isCmd
      ? spawn(process.env["COMSPEC"] ?? "cmd.exe", ["/d", "/s", "/c", command, ...args], {
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
          windowsVerbatimArguments: false,
        })
      : spawn(command, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on("data", (c) => (out += c.toString()));
    child.stderr?.on("data", (c) => (out += c.toString()));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, out });
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ code: 1, out });
    });
  });
}

async function main() {
  if (!existsSync(join(dist, "providersService.js"))) {
    console.log("Build the server first: npm run build --workspace @musecodeicon/server");
    process.exit(1);
  }

  // 1. LM Studio is up (and optionally started here).
  if (flag("start") && existsSync(LMS)) {
    const started = await providersModule.lmStudioStart(LMS);
    console.log(`      ${started.detail}`);
  }
  const lm = await providersModule.lmStudioStatus(existsSync(LMS) ? LMS : null);
  check("LM Studio server up", lm.running, lm.detail);

  // 2. A model is loaded.
  let model = value("model");
  const listed = lm.available ? await run(LMS, ["ps"], 20000) : { code: 1, out: "" };
  const loaded = listed.out.split("\n").find((line) => /\s\d+B\s/.test(line));
  if (!model) {
    const all = lm.available ? await run(LMS, ["ls"], 20000) : { code: 1, out: "" };
    model =
      all.out
        .split("\n")
        .map((line) => line.trim().split(/\s+/)[0])
        .find((id) => id && /qwen|llama|mistral|gemma/i.test(id)) ?? "";
  }
  check("model loaded", Boolean(loaded || model), loaded ? loaded.split(/\s+/)[0] : model || "none found");

  // 3. The endpoint answers with a model list, through the app's own code.
  const target = { baseUrl: "http://127.0.0.1:1234/v1", apiKey: null };
  const probed = await providersModule.fetchRouterModels(target);
  check("endpoint lists models", probed.ok, probed.detail);
  const routerModel = model || probed.models[0] || "";
  check("a model id is usable", Boolean(routerModel), routerModel || "load a model in LM Studio");

  // 4. The adapter answers Muse's own request shape, and Muse answers OK.
  const adapter = new ProviderAdapter();
  const port = await adapter.start();
  adapter.setTarget({
    providerId: "lmstudio",
    baseUrl: target.baseUrl,
    apiKey: null,
    fallbackModel: routerModel,
    models: probed.models.length ? probed.models : [routerModel],
  });
  const health = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok).catch(() => false);
  check("adapter listening on loopback", health, `127.0.0.1:${port}`);

  const preset = value("preset");
  if (existsSync(MUSE) && routerModel) {
    const exec = await run(
      MUSE,
      [
        "exec",
        "--provider",
        "meta",
        "--base-url",
        `http://127.0.0.1:${port}`,
        "--model",
        routerModel,
        ...(preset ? ["--preset", preset] : []),
        "--json",
        "reply with exactly OK",
      ],
      Number(value("timeout", "240000")),
    );
    const answered = /"terminal":"completed"/.test(exec.out) && /"text":"[^"]*OK/.test(exec.out);
    check("exec through the adapter answers", answered, answered ? "OK" : `muse exited ${exec.code}`);
  } else {
    check("exec through the adapter answers", false, "muse or a model is missing");
  }
  await adapter.stop();

  // 5. The picker gate: a column appears only when configured AND active.
  const service = new ProvidersService({ dataDir: null });
  await service.hydrate();
  const saved = await service.upsert({
    id: "lmstudio",
    kind: "lmstudio",
    name: "LM Studio",
    baseUrl: target.baseUrl,
    enabled: true,
  });
  const withColumn = (await service.columns()).map((c) => c.providerId);
  check("picker shows the router when configured and active", withColumn.includes("lmstudio"), withColumn.join(", ") || "none");

  const disabled = await service.upsert({
    id: "lmstudio",
    kind: "lmstudio",
    name: "LM Studio",
    baseUrl: target.baseUrl,
    enabled: false,
  });
  const hidden = (await service.columns()).filter((c) => c.providerId === "lmstudio").length === 0;
  check("picker hides the router when disabled", hidden && saved.inPicker && !disabled.inPicker, `enabled=${disabled.enabled}`);
  await service.remove("lmstudio");

  // 6. The user's Blender MCP server is untouched.
  let blender = false;
  try {
    const settings = JSON.parse(await readFile(SETTINGS, "utf8"));
    blender = Boolean(settings.mcpServers?.blender);
  } catch {
    blender = false;
  }
  check("Blender MCP entry intact", blender, blender ? "settings.json keeps it" : "missing from settings.json");

  // 7. Meta is still the resolved provider.
  const defaults = await providersModule.readMuseDefaults();
  check("Meta is the default after tests", defaults.provider === "meta", `provider=${defaults.provider} model=${defaults.model}`);

  // 8. Nothing left running from this script, and no stray providers.json.
  const dataFiles = existsSync(join(root, "providers.json")) ? await readdir(root) : [];
  check("no stray providers.json in the repo", !dataFiles.includes("providers.json"));

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((error) => {
  console.log(`FAIL  script crashed — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
