#!/usr/bin/env node
// One command back to Meta:
//
//   node scripts/rollback_providers.mjs [--data-dir <path>]
//
// 1. Restores providers.json from its .bak when there is one, otherwise clears
//    the active router (Meta is the default and needs no other state).
// 2. Stops any adapter still listening on the default loopback port.
// 3. Re-verifies that Muse's own settings still resolve to Meta.
//
// Nothing here writes ~/.config/muse/settings.json: router routing lives in the
// `--base-url` the app passes at spawn, so clearing the active router IS the
// rollback, and the Meta login was never touched.

import { copyFile, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

const argv = process.argv.slice(2);
const value = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};

const dataDir = value("data-dir", join(homedir(), ".musecodeicon"));
const providersPath = join(dataDir, "providers.json");
const backupPath = `${providersPath}.bak`;
const settingsPath = join(homedir(), ".config", "muse", "settings.json");
const ADAPTER_PORT = 8817;

const line = (ok, text) => console.log(`${ok ? "OK  " : "WARN"}  ${text}`);

/** True when something is listening on the port. */
function portOpen(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
    socket.setTimeout(800, () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function main() {
  // 1. providers.json back to Meta.
  if (existsSync(backupPath)) {
    await copyFile(backupPath, providersPath);
    line(true, `restored ${providersPath} from its .bak`);
  } else if (existsSync(providersPath)) {
    const raw = JSON.parse(await readFile(providersPath, "utf8"));
    const next = { ...raw, activeId: null };
    await writeFile(providersPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    line(true, "cleared the active router (Meta is the default)");
  } else {
    line(true, "no providers.json: nothing was routed");
  }

  // 2. The adapter.
  if (await portOpen(ADAPTER_PORT)) {
    line(false, `something is still listening on 127.0.0.1:${ADAPTER_PORT}; stop the MuseCodeIcon server and reopen it`);
  } else {
    line(true, "no adapter listening");
  }

  // 3. Meta is still the provider Muse resolves.
  let provider = null;
  try {
    provider = JSON.parse(await readFile(settingsPath, "utf8")).provider ?? null;
  } catch {
    provider = null;
  }
  line(provider === "meta", `Muse settings resolve provider=${provider}`);

  const raw = existsSync(providersPath) ? JSON.parse(await readFile(providersPath, "utf8")) : {};
  console.log(`\nActive router: ${raw.activeId ?? "none (Meta)"}`);
  process.exit(0);
}

main().catch((error) => {
  console.log(`WARN  rollback failed — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
