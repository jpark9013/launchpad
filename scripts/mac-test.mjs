// @ts-check
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export const root = path.resolve(import.meta.dirname, "..");
export const release = path.join(root, "release");
export const packaged = path.join(release, "mac-arm64/Launchpad.app");
export const resources = path.join(packaged, "Contents/Resources");
export const manifest = (/** @type {string} */ bundle) => path.join(bundle, "Contents/Resources/app/package.json");
export const version = JSON.parse(readFileSync(manifest(packaged), "utf8")).version;
export const executable = (/** @type {string} */ bundle) => path.join(bundle, "Contents/MacOS/Launchpad");

/** No real data, Keychain item, browser storage, pasteboard, outside sign-in or GitHub release. */
export function fixture() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "launchpad-smoke-")));
  const data = path.join(dir, "data"), gh = path.join(dir, "gh.mjs");
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const origin = `http://127.0.0.1:${port}`;
  const env = {
    HOME: dir, PATH: "/usr/bin:/bin", TMPDIR: tmpdir(), LAUNCHPAD_MASTER_KEY: randomBytes(32).toString("hex"),
    LAUNCHPAD_DATA: data, LAUNCHPAD_USER_DATA: path.join(dir, "profile"), LAUNCHPAD_PORT: String(port), LAUNCHPAD_NO_CHATGPT: "1",
    LAUNCHPAD_PARENT: path.join(dir, "apps"), LAUNCHPAD_VERCEL_AUTH: path.join(dir, "none"), LAUNCHPAD_GH: gh,
  };
  mkdirSync(env.LAUNCHPAD_PARENT);
  writeFileSync(gh, "process.exit(1);");
  const token = path.join(data, "session-token");
  const call = async (/** @type {string} */ url, method = "GET", /** @type {unknown} */ body = undefined) => {
    const cookie = `launchpad=${readFileSync(token, "utf8").trim()}`;
    const r = await fetch(origin + url, { method, signal: AbortSignal.timeout(8000), headers: { cookie, "x-launchpad": "1", "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`);
    return r.json();
  };
  const start = (/** @type {string} */ bundle, extra = {}) => {
    const child = spawn(executable(bundle), [], { stdio: ["ignore", "ignore", "inherit"], env: { ...env, ...extra } });
    child.on("error", console.error);
    return child;
  };
  /** @param {() => Promise<boolean> | boolean} check */
  async function until(check, message = "Launchpad didn't start", seconds = 60) {
    const end = Date.now() + seconds * 1000;
    let last = "";
    do {
      try { if (await check()) return; } catch (e) { last = String(e); }
      await sleep(200);
    } while (Date.now() < end);
    throw new Error(`${message}. ${last}`);
  }
  // A fake key saved by one version must be recognised by the leak scanner in the next.
  const project = path.join(env.LAUNCHPAD_PARENT, "sample");
  const secret = randomBytes(18).toString("hex");
  async function save() {
    mkdirSync(project);
    execFileSync("/usr/bin/git", ["init", "-q", project]);
    const { repos: [repo] } = await call("/api/repos", "POST", { paths: [project] });
    await call(`/api/repos/${repo.id}/secrets/TEST_VALUE`, "PUT", { value: secret });
    writeFileSync(path.join(project, "sample.txt"), secret);
    return repo.id;
  }
  async function checkKey(/** @type {string} */ id) {
    const { findings } = await call(`/api/repos/${id}/findings`);
    assert.ok(findings.some((/** @type {{kind: string, file: string}} */ f) => f.kind === "vault" && f.file === "sample.txt"), "the saved test key couldn't be read");
  }
  async function close(/** @type {import("node:child_process").ChildProcess} */ child) {
    if (existsSync(token)) await call("/api/quit", "POST").catch(() => {});
    await until(() => child.exitCode !== null || child.signalCode !== null, "the window didn't exit", 10).catch(() => child.kill());
    await until(() => fetch(origin).then(() => false, () => true), "the server outlived the window", 10);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
  return { dir, data, gh, env, origin, call, until, start, save, checkKey, close };
}
