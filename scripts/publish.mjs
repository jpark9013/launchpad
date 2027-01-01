// @ts-check
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { nextVersion, notes } from "./release.mjs";

/**
 * Tests a pull request, builds it, merges it and publishes the version, all on this Mac:
 *   node scripts/publish.mjs <number or address> [commit]
 * It works in a copy of that commit merged with main as GitHub has it, which is what main will be after the release.
 * Nothing is merged or published unless every step passed and main is still the same.
 * Launchpad does it in two parts, with the build kept in a folder between them:
 *   node scripts/publish.mjs <number or address> <commit> test|release <folder>
 */
const root = path.resolve(import.meta.dirname, "..");
const [, , pull, expected, only, kept] = process.argv;
if (!pull) throw new Error("Which pull request? node scripts/publish.mjs <number or address>");
if (process.platform !== "darwin") throw new Error("The Mac app can only be built on a Mac.");
const source = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).repository.url.replace(/^.*github\.com\/|\.git$/g, "");
const out = (/** @type {string} */ f, /** @type {string[]} */ ...a) => execFileSync(f, a, { cwd: root, encoding: "utf8", maxBuffer: 64e6 }).trim();
/** Launchpad reads these lines to say how far it is. */
const step = (/** @type {string} */ s) => console.log(`\n== ${s}`);

const pr = JSON.parse(out("gh", "pr", "view", pull, "--repo", source, "--json", "state,url,headRefOid,baseRefName"));
// Right after a push GitHub may still name the commit before it, and testing doesn't depend on that.
const sha = only === "test" ? expected : pr.headRefOid;
if (pr.state !== "OPEN" || pr.baseRefName !== "main") throw new Error("That pull request isn't open, or isn't for main.");
if (expected && expected !== sha) throw new Error("The pull request changed meanwhile. Look at it again first.");

/** Git without the hooks or signing of whoever's Mac this is. */
const git = (/** @type {string[]} */ ...a) => out("git", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=Launchpad", "-c", "user.email=launchpad@localhost", ...a);

/** Merges main into the clean copy. If both changed the same lines, that's left in the source folder too, where the next request can sort it out. */
function bringIn(/** @type {string} */ dir, /** @type {string} */ main) {
  try {
    git("-C", dir, "merge", "-q", "--no-edit", main);
  } catch (e) {
    const files = git("-C", dir, "diff", "--name-only", "--diff-filter=U").split("\n").join(", ");
    if (!files) throw e;
    let where = "";
    if (git("rev-parse", "HEAD") === sha && !git("status", "--porcelain")) {
      try {
        git("merge", "-q", "--no-commit", main);
      } catch {
        where = ` Both versions are now in those files in ${root}, between <<<<<<< and >>>>>>> marks. Ask for a fix, and the two get put together there.`;
      }
    }
    throw new Error(`This change and main on GitHub both changed the same lines in ${files}.${where}`);
  }
}

/** Tests that commit together with main and builds its version into a folder, with what the release needs to know. */
function test(/** @type {string} */ folder) {
  rmSync(folder, { recursive: true, force: true });
  step("Getting what's new on main");
  git("-c", "credential.https://github.com.helper=", "-c", "credential.https://github.com.helper=!gh auth git-credential", "fetch", "-q", `https://github.com/${source}.git`, "+refs/heads/main:refs/launchpad/main");
  const main = git("rev-parse", "refs/launchpad/main");
  const last = out("gh", "release", "view", "--repo", source, "--json", "tagName", "-q", ".tagName");
  // What main has that was never published goes out with this, so it counts too.
  const commits = [main, sha].flatMap((c) => JSON.parse(out("gh", "api", `repos/${source}/compare/${last}...${c}`, "-q", "[.commits[] | select(.parents | length < 2) | [.sha, .commit.message]]")));
  const messages = [...new Map(commits).values()].reverse();
  const version = nextVersion(last, messages);
  const free = statfsSync(tmpdir());
  if (free.bavail * free.bsize < 4e9) throw new Error("Building needs about 4 GB of free disk space.");

  const dir = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), "launchpad-publish-"))), "launchpad");
  const env = { ...process.env, CI: "" };
  const run = (/** @type {string} */ f, /** @type {string[]} */ ...a) => void execFileSync(f, a, { cwd: dir, stdio: "inherit", env });
  try {
    step("Getting a clean copy");
    out("git", "worktree", "add", "--detach", dir, sha);
    bringIn(dir, main);
    run("npm", "ci", "--ignore-scripts", "--prefer-offline", "--no-audit", "--no-fund");
    step(version ? `Testing ${version}` : "Testing");
    run("npm", "run", "--silent", "typecheck");
    // Only what fails is written out, since a model may have to read it. Once more for a test that only failed for its timing.
    run("npx", "vitest", "run", "--silent=passed-only", "--reporter=dot", "--retry=1");
    mkdirSync(folder, { recursive: true });
    if (version) {
      step(`Building ${version}`);
      run(process.execPath, "scripts/desktop.mjs", version);
      step("Trying the built app");
      run(process.execPath, "scripts/smoke.mjs");
      run(process.execPath, "scripts/smoke-update.mjs");
      const dmg = /** @type {string} */ (readdirSync(path.join(dir, "release")).find((f) => f.endsWith(".dmg")));
      copyFileSync(path.join(dir, "release", dmg), path.join(folder, dmg));
      writeFileSync(path.join(folder, "notes.md"), notes(messages));
    }
    // Last, so a folder that has it is complete.
    writeFileSync(path.join(folder, "build.json"), JSON.stringify({ head: sha, main, version }));
    step(version ? `Tested ${version}` : "Tested");
  } finally {
    rmSync(path.dirname(dir), { recursive: true, force: true });
    out("git", "worktree", "prune");
  }
}

/** Merges what was tested and publishes what was built from it. Only GitHub changes. */
function release(/** @type {string} */ folder) {
  const { head, main, version } = JSON.parse(readFileSync(path.join(folder, "build.json"), "utf8"));
  if (head !== sha) throw new Error("That commit hasn't been tested and built yet.");
  if (main !== out("gh", "api", `repos/${source}/commits/main`, "-q", ".sha")) throw new Error("main changed on GitHub after this was tested. Test it again first.");
  step("Merging");
  out("gh", "pr", "merge", pr.url, "--merge", "--match-head-commit", sha);
  if (version) {
    step(`Publishing ${version}`);
    const target = out("gh", "pr", "view", pr.url, "--json", "mergeCommit", "-q", ".mergeCommit.oid");
    const dmg = /** @type {string} */ (readdirSync(folder).find((f) => f.endsWith(".dmg")));
    out("gh", "release", "create", `v${version}`, path.join(folder, dmg), "--repo", source, "--target", target, "--title", `Launchpad ${version}`, "--notes-file", path.join(folder, "notes.md"));
  }
  rmSync(folder, { recursive: true, force: true });
  step(version ? `Published ${version}` : "Merged. Nothing in it needs a new version.");
}

if (only === "test") {
  // Launchpad stops this when the change gets more work. That ends the command it's on, and then it still cleans up.
  process.on("SIGTERM", () => {});
  test(kept);
} else if (only === "release") release(kept);
else {
  const folder = mkdtempSync(path.join(tmpdir(), "launchpad-build-"));
  try {
    test(folder);
    release(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
