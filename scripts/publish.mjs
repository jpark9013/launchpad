// @ts-check
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { nextVersion, notes } from "./release.mjs";

/**
 * Tests a pull request, builds it, merges it and publishes the version, all on this Mac:
 *   node scripts/publish.mjs <number or address> [commit]
 * It works in a copy of exactly that commit, and nothing is merged or published unless every step passed.
 */
const root = path.resolve(import.meta.dirname, "..");
const [, , pull, expected] = process.argv;
if (!pull) throw new Error("Which pull request? node scripts/publish.mjs <number or address>");
if (process.platform !== "darwin") throw new Error("The Mac app can only be built on a Mac.");
const source = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).repository.url.replace(/^.*github\.com\/|\.git$/g, "");
const out = (/** @type {string} */ f, /** @type {string[]} */ ...a) => execFileSync(f, a, { cwd: root, encoding: "utf8", maxBuffer: 64e6 }).trim();
/** Launchpad reads these lines to say how far it is. */
const step = (/** @type {string} */ s) => console.log(`\n== ${s}`);

const pr = JSON.parse(out("gh", "pr", "view", pull, "--repo", source, "--json", "state,url,headRefOid,baseRefName"));
const sha = pr.headRefOid;
if (pr.state !== "OPEN" || pr.baseRefName !== "main") throw new Error("That pull request isn't open, or isn't for main.");
if (expected && expected !== sha) throw new Error("The pull request changed meanwhile. Look at it again first.");
// Then what's tested here is exactly what main will be.
if (out("gh", "api", `repos/${source}/compare/main...${sha}`, "-q", ".behind_by") !== "0") throw new Error("main has changes this doesn't have. Bring them in first.");
const last = out("gh", "release", "view", "--repo", source, "--json", "tagName", "-q", ".tagName");
const messages = JSON.parse(out("gh", "api", `repos/${source}/compare/${last}...${sha}`, "-q", "[.commits[] | select(.parents | length < 2) | .commit.message]")).reverse();
const version = nextVersion(last, messages);
const free = statfsSync(tmpdir());
if (free.bavail * free.bsize < 4e9) throw new Error("Building needs about 4 GB of free disk space.");

const dir = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), "launchpad-publish-"))), "launchpad");
const env = { ...process.env, CI: "" };
const run = (/** @type {string} */ f, /** @type {string[]} */ ...a) => void execFileSync(f, a, { cwd: dir, stdio: "inherit", env });
try {
  step("Getting a clean copy");
  out("git", "worktree", "add", "--detach", dir, sha);
  run("npm", "ci", "--ignore-scripts", "--prefer-offline", "--no-audit", "--no-fund");
  step(version ? `Testing ${version}` : "Testing");
  run("npm", "run", "--silent", "typecheck");
  run("npx", "vitest", "run");
  if (version) {
    step(`Building ${version}`);
    run(process.execPath, "scripts/desktop.mjs", version);
    step("Trying the built app");
    run(process.execPath, "scripts/smoke.mjs");
    run(process.execPath, "scripts/smoke-update.mjs");
  }
  step("Merging");
  out("gh", "pr", "merge", pr.url, "--merge", "--match-head-commit", sha);
  if (version) {
    step(`Publishing ${version}`);
    const target = out("gh", "pr", "view", pr.url, "--json", "mergeCommit", "-q", ".mergeCommit.oid");
    writeFileSync(path.join(dir, "notes.md"), notes(messages));
    const dmg = /** @type {string} */ (readdirSync(path.join(dir, "release")).find((f) => f.endsWith(".dmg")));
    out("gh", "release", "create", `v${version}`, path.join(dir, "release", dmg), "--repo", source, "--target", target, "--title", `Launchpad ${version}`, "--notes-file", path.join(dir, "notes.md"));
  }
  step(version ? `Published ${version}` : "Merged. Nothing in it needs a new version.");
} finally {
  rmSync(path.dirname(dir), { recursive: true, force: true });
  out("git", "worktree", "prune");
}
