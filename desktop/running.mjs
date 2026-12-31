// @ts-check
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** @typedef {{ port: number, token: string, link: string, version: string | null, working: number }} Running */

const ask = (/** @type {Pick<Running, "port" | "token">} */ r, /** @type {string} */ url, method = "GET") =>
  fetch(`http://127.0.0.1:${r.port}${url}`, { method, headers: { cookie: `launchpad=${r.token}`, "x-launchpad": "1" }, signal: AbortSignal.timeout(3000) }).catch(() => null);
const json = async (/** @type {Response | null} */ r) => (r?.ok && r.headers.get("content-type")?.includes("json") ? r.json() : null);

/** A Launchpad already running on this data, if there is one. @returns {Promise<Running | null>} */
export async function findRunning(/** @type {string} */ data, /** @type {number} */ port) {
  const file = path.join(data, "session-token");
  if (!existsSync(file)) return null;
  const token = readFileSync(file, "utf8").trim();
  const state = await json(await ask({ port, token }, "/api/state"));
  if (!state) return null;
  // The first versions didn't say which one they were.
  const about = await json(await ask({ port, token }, "/api/version"));
  return { port, token, link: `http://127.0.0.1:${port}/?k=${token}`, version: about?.version ?? null, working: (state.runs ?? []).filter((/** @type {{state: string}} */ r) => r.state === "running").length };
}

/** Ends it, so that this version can open the same data. Only ever one that `findRunning` has just recognised. */
export async function stopRunning(/** @type {Running} */ r) {
  const asked = await ask(r, "/api/quit", "POST");
  if (!asked?.ok && process.platform !== "win32") {
    // Too old to be asked. It has no work of its own to finish: a new start picks up what it left.
    const lsof = ["/usr/sbin/lsof", "/usr/bin/lsof"].find((f) => existsSync(f)) ?? "lsof";
    const pids = await new Promise((/** @type {(v: number[]) => void} */ done) => execFile(lsof, ["-nP", `-iTCP@127.0.0.1:${r.port}`, "-sTCP:LISTEN", "-t"], (_, out) => done(String(out).split("\n").map(Number).filter((n) => n > 1))));
    if (pids.length === 1) process.kill(pids[0], "SIGTERM");
  }
  for (let i = 0; i < 100; i++) {
    if (!(await fetch(`http://127.0.0.1:${r.port}/`, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false))) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error("The Launchpad that is already running didn't stop. Press Ctrl+C in its terminal window, then open this one again.");
}

/** Private pipe to the window. A record separator distinguishes messages from ordinary Node output. */
export function tell(/** @type {{ link?: string, other?: string, version?: string, working?: number, badge?: number, notice?: import("../server/notices.ts").Notice, message?: string, error?: string }} */ message) {
  process.stdout.write(`\x1e${JSON.stringify(message)}\n`);
}
