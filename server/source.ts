import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config.ts";
import { repos } from "./db.ts";
import { freshCopy, gh, git, githubAccount, isRepo } from "./git.ts";
import { killTree, OS } from "./platform.ts";
import { runSandboxed } from "./sandbox.ts";
import { redact } from "./scan.ts";
import type { OwnChange, Repo } from "./types.ts";
import { expectRelease, SOURCE } from "./update.ts";

/**
 * Launchpad's own source, for changing it from inside it. The running copy is never touched: work
 * happens in a separate folder and becomes a pull request. The local publisher tests and merges
 * it, then publishes a version that arrives like any other update.
 */
const HOME = `${DATA_DIR}-source`;

export const ownRepo = (dir: string): Repo => repos.byPath(dir) ?? repos.insert({
  id: randomUUID().slice(0, 8), name: "Launchpad", path: dir, origin: "imported", self: true, description: "", createdAt: Date.now(), github: SOURCE, autoShip: false, template: null, access: null,
  vercelProjectId: null, neonProjectId: null, flyApp: null, host: null, liveUrl: null, checkCommand: "npm run quick", neededSecrets: [], analysis: null, status: null, acceptedFindings: [], review: { every: 0, does: "suggest" },
});

/** Only for whoever GitHub lets change Launchpad's repo. */
export async function mayEdit() {
  if (!(await githubAccount())) return false;
  return (await gh(["api", `repos/${SOURCE}`, "-q", ".permissions.push"]).catch(() => "")).trim() === "true";
}
let known: { at: number; may: boolean } | null = null;
let asking = false;
/** Its repo if this person may edit it, from the last answer GitHub gave, so that nothing waits for the network. */
export function source(): Repo | null {
  if (!asking && Date.now() - (known?.at ?? 0) > (known?.may ? 600_000 : 15_000)) {
    asking = true;
    void mayEdit().then((may) => (known = { at: Date.now(), may }), () => {}).finally(() => (asking = false));
  }
  return known?.may ? ownRepo(HOME) : null;
}

export const ABOUT = `This repo is the source of Launchpad, the program you're running in, and the person asking owns it. You're in a separate copy. Leave .github and the version number alone.

Add or adjust a test. Use test/router.test.ts, test/release.test.ts or test/repo.test.ts when possible. Launchpad runs npm run quick (typecheck and those tests) locally before opening or updating a pull request. The full suite needs a browser, ports and other tools outside this sandbox.

For a direct checkout, .githooks checks commits and runs the build and full suite before push. Launchpad itself skips repo hooks for safety. server/pipeline.ts runs checks in the sandbox for every app (npm run check for templates, the configured command for imports). server/keeper.ts and server/tracker.ts watch live apps while Launchpad runs. Settings > Local checks can disable GitHub Actions for owned repos (server/actions.ts).

Release it in Edit Launchpad starts scripts/publish.mjs on the person's Mac. It tests a clean copy, builds and smoke-tests the app and updater, then merges and publishes on GitHub. scripts/release.mjs derives the version from commits (feat for minor, fix or perf for patch). A merge alone doesn't publish. No GitHub Actions minutes are needed. Leave merging and publishing to that button.`;

export async function installPackages(repo: Repo, signal?: AbortSignal) {
  const r = await runSandboxed({ repoId: repo.id, repoPath: repo.path, command: "npm ci --ignore-scripts --prefer-offline --no-audit --no-fund", signal, timeoutMs: 600_000 });
  signal?.throwIfAborted();
  if (r.code !== 0) throw new Error(`Launchpad's packages didn't install: ${r.output.slice(-500)}`);
}

/** Starts from the newest source, unless there's unfinished work here or a pull request that's still open. */
export async function ready(repo: Repo, signal: AbortSignal) {
  if (isRepo(repo.path)) {
    const dirty = (await git(repo.path, ["status", "--porcelain"])).trim();
    const mine = Number(await git(repo.path, ["rev-list", "--count", "origin/main..HEAD"]));
    if (dirty || (mine && !/merged|closed/.test((await change(repo))?.state ?? ""))) {
      if (!existsSync(path.join(repo.path, "node_modules"))) await installPackages(repo, signal);
      return;
    }
  }
  await freshCopy(repo.path, SOURCE, `launchpad/${Date.now().toString(36)}`);
  await installPackages(repo, signal);
}

/** A release being made on this computer. */
let making: { head: string; step: string; problem?: string; done?: boolean; version?: string } | null = null;

/** The pull request for what's in the folder, and how far its release is. */
export async function change(repo: Repo): Promise<OwnChange | null> {
  if (!isRepo(repo.path)) return null;
  const branch = (await git(repo.path, ["branch", "--show-current"])).trim();
  const found = await gh(["pr", "view", branch, "--repo", SOURCE, "--json", "state,url,title,headRefOid"]).catch((e: Error) => {
    if (/no pull requests found/i.test(e.message)) return null;
    throw e;
  });
  if (!found) return null;
  const p = JSON.parse(found) as { state: string; url: string; title: string; headRefOid: string };
  const now = making?.head === p.headRefOid ? making : null;
  return { state: p.state.toLowerCase() as OwnChange["state"], url: p.url, title: p.title, head: p.headRefOid, step: now && !now.problem && !now.done ? now.step : null, problem: now?.problem ?? null, version: now?.version ?? null, done: Boolean(now?.done) };
}

let seen = { at: 0, ready: 0 };
/** 1 when a change to Launchpad waits to be released. Asks GitHub at most once a minute, in the background. */
export function readyToRelease(repo: Repo) {
  if (Date.now() - seen.at > 60_000) {
    seen = { ...seen, at: Date.now() };
    void change(repo).then((c) => (seen.ready = c?.state === "open" && !c.step ? 1 : 0), () => {});
  }
  return seen.ready;
}

/**
 * Tests, builds, merges and publishes the change on this Mac, with the change's own scripts/publish.mjs.
 * That runs outside the sandbox, which building and starting an app needs, so only ever after the person's click.
 */
export async function release(repo: Repo) {
  if (OS !== "mac") throw new Error("The Mac app is built on a Mac, so release this from Launchpad there.");
  if (making && !making.problem && !making.done) throw new Error("A release is already being made.");
  const c = await change(repo);
  if (c?.state !== "open") throw new Error("There's no open pull request to merge.");
  const now: NonNullable<typeof making> = (making = { head: c.head, step: "Starting" });
  seen.ready = 0;
  // Nothing of this running copy's own: the tests start Launchpads of their own.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("LAUNCHPAD_")));
  const child = spawn(process.execPath, ["scripts/publish.mjs", c.url, c.head], { cwd: repo.path, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  process.once("exit", () => killTree(child));
  let out = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (d) => {
    out = (out + d).slice(-20_000);
    now.step = [...out.matchAll(/^== (.+)$/gm)].at(-1)?.[1] ?? now.step;
    now.version = /^== (?:Testing|Building|Publishing|Published) (\d+\.\d+\.\d+)$/m.exec(out)?.[1] ?? now.version;
  });
  child.on("error", (e) => (now.problem = e.message));
  child.on("close", (code) => {
    if (code === 0) {
      now.done = true;
      if (now.version) expectRelease();
      return;
    }
    now.problem ??= `It stopped at "${now.step}", and what wasn't finished is as it was. ${redact(out).replace(/\x1b\[[0-9;]*m/g, "").trim().slice(-1500)}`;
  });
}
