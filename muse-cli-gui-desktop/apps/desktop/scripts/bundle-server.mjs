import esbuild from "esbuild";
import { cp, mkdir, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, "..");
const resourcesDir = join(appDir, "src-tauri", "resources");

await rm(resourcesDir, { recursive: true, force: true });
await mkdir(resourcesDir, { recursive: true });
await cp(join(appDir, "..", "web", "dist"), join(resourcesDir, "frontend"), {
  recursive: true,
});
const appPackage = JSON.parse(await readFile(join(appDir, "package.json"), "utf8"));
await esbuild.build({
  entryPoints: [join(appDir, "..", "..", "packages", "server", "src", "cli.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: join(resourcesDir, "server.cjs"),
  logLevel: "info",
  // The version the local server reports (Settings, /api/health, the MSP handshake). An installed app
  // has no package.json above its resources folder, so the desktop app's own version is baked in here
  // rather than read at runtime.
  define: { __MUSECODEICON_VERSION__: JSON.stringify(appPackage.version) },
});
console.log("bundled desktop resources into src-tauri/resources");
