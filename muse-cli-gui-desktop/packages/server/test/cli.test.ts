import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";

const run = promisify(execFile);
const here = __dirname;

describe("server CLI", () => {
  it("prints usage for --help without binding a port", async () => {
    const { stdout } = await run(process.execPath, [join(here, "../src/cli.js"), "--help"], { timeout: 30_000 });
    assert.match(stdout, /--port <n>/);
    assert.match(stdout, /--data-dir <dir>/);
    assert.match(stdout, /--runtime <mode>/);
  });
});
