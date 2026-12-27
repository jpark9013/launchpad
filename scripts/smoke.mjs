// @ts-check
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";

/** Starts the packaged app the way a person would and checks that it really works: node scripts/smoke.mjs [screenshot] */
const root = path.resolve(import.meta.dirname, "..");
const [exe, resources] = /** @type {Record<string, [string, string]>} */ ({
  darwin: ["release/mac-arm64/Launchpad.app/Contents/MacOS/Launchpad", "release/mac-arm64/Launchpad.app/Contents/Resources"],
  win32: ["release/win-unpacked/Launchpad.exe", "release/win-unpacked/resources"],
  linux: ["release/linux-unpacked/launchpad", "release/linux-unpacked/resources"],
})[process.platform].map((f) => path.join(root, f));

const list = (/** @type {string} */ dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.relative(dir, path.join(f.parentPath, f.name))).filter((f) => !/node_modules|\.next|\.data|\.DS_Store/.test(f)).sort();
for (const [part, from] of [["server", "server"], ["templates", "templates"], ["library", "library"], ["skills", "skills"], ["dist", "release/work/dist"]]) assert.deepEqual(list(path.join(resources, "app", part)), list(path.join(root, from)), `${part} was packaged incompletely`);

const data = realpathSync(mkdtempSync(path.join(tmpdir(), "launchpad-smoke-")));
const port = 20_000 + Math.floor(Math.random() * 20_000);
/** @type {Record<string, string>} */
const env = { ...process.env, LAUNCHPAD_DATA: path.join(data, "data"), LAUNCHPAD_USER_DATA: path.join(data, "user"), LAUNCHPAD_PORT: String(port), LAUNCHPAD_NO_CHATGPT: "1" };
// The Mac's Keychain belongs to whoever runs this, and a Linux build machine has none. Windows uses its real one.
if (process.platform !== "win32") env.LAUNCHPAD_MASTER_KEY = "ab".repeat(32);
// As if opened from the Dock: Node must come from inside the app.
if (process.platform !== "win32") env.PATH = "/usr/bin:/bin";
// A real browser would stay open and keep this script waiting for it.
const opened = path.join(data, "opened");
if (process.platform === "linux") {
  mkdirSync(path.join(data, "bin"));
  writeFileSync(path.join(data, "bin/xdg-open"), `#!/bin/sh\necho "$1" >> "${opened}"\n`, { mode: 0o755 });
  env.PATH = `${path.join(data, "bin")}:${env.PATH}`;
}
const app = await _electron.launch({ executablePath: exe, args: process.platform === "linux" ? ["--no-sandbox"] : [], env, timeout: 90_000 });
try {
  const page = await app.firstWindow();
  await page.getByRole("heading", { name: "Create a new app" }).waitFor({ timeout: 60_000 });
  assert.equal(await page.evaluate(() => typeof (/** @type {any} */ (globalThis).require) + typeof (/** @type {any} */ (globalThis).process)), "undefinedundefined", "the page can reach Node");

  const get = (/** @type {string} */ url) => page.evaluate(async (u) => (await fetch(u)).json(), url);
  const { version } = await get("/api/version");
  assert.equal(version, JSON.parse(readFileSync(path.join(resources, "app/package.json"), "utf8")).version);
  let { sandbox, sandboxFixable } = await get("/api/connections");
  if (sandboxFixable && process.env.CI) {
    // What the "Set it up" button does; a build machine approves by itself.
    ({ sandbox } = await page.evaluate(async () => (await fetch("/api/sandbox", { method: "POST", headers: { "x-launchpad": "1" } })).json()));
  }
  assert.equal(sandbox, null, `the sandbox doesn't work here: ${sandbox}`);

  // Saving a secret needs the encryption key, so this proves the key made it from the app to the server.
  const secret = await page.evaluate(async () => {
    const post = (/** @type {string} */ m, /** @type {string} */ u, /** @type {unknown} */ b) => fetch(u, { method: m, headers: { "x-launchpad": "1", "content-type": "application/json" }, body: JSON.stringify(b) });
    return (await post("PUT", "/api/connections/vercel", { key: "not-a-real-token" })).json();
  });
  assert.match(secret.error, /token|refused|Vercel|auth/i);

  const before = page.url();
  await page.evaluate(() => void (location.href = "https://example.com/"));
  await page.waitForTimeout(500);
  assert.equal(page.url(), before, "the window left Launchpad");
  if (process.platform === "linux") assert.equal(readFileSync(opened, "utf8"), "https://example.com/\n", "the link didn't open in the browser");
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
} finally {
  await app.close();
}
await new Promise((r) => setTimeout(r, 1000));
assert.equal(await fetch(`http://127.0.0.1:${port}/`).then(() => "up", () => "down"), "down", "the server outlived the app");
assert.ok(existsSync(path.join(data, "data/launchpad.db")));
console.log(`Launchpad ${process.platform} works.`);
