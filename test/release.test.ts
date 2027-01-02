import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { nextVersion, notes, wellFormed } from "../scripts/release.mjs";
import { repos, runs } from "../server/db.ts";
import { addNote, carriesOn, going, recoverInterrupted, resume, start, stopAll } from "../server/pipeline.ts";
import { active, titleOf } from "../server/run/common.ts";
import { Job } from "../server/run/job.ts";
import { shipAll } from "../server/shipall.ts";
import { ABOUT, combine, isTested, mendable, others, progressOf, releasing, stopTesting, testing, testPushed } from "../server/source.ts";
import { blocked, leaveOut, unfinished } from "../server/unfinished.ts";
import { newer } from "../server/platform.ts";
import type { Repo, Run, Stage } from "../server/types.ts";
import { lineOf, outcomeOf, passedOf, servicesOf, stageName, stepsOf, triesToShip } from "../web/steps.ts";
import { gitRepo, put, repo, sh, tmp } from "./helpers.ts";

/** Every run waits here first, and then ends without asking a model or the network for anything. */
const door = vi.hoisted(() => ({ open: () => {}, shut: Promise.resolve() }));
/** Stands in for GitHub's tool. The test that needs it writes the file, and until then every question fails. */
const GH = vi.hoisted(() => (process.env.LAUNCHPAD_GH = `${process.env.LAUNCHPAD_DATA}/gh.mjs`));
vi.mock("../server/sandbox.ts", async (real) => ({ ...(await real<object>()), sandboxProblem: () => door.shut.then(() => "Not in this test.") }));

test("a request that names a new major version is committed as one, and nothing else is", () => {
  const next = (prompt: string, auto = false) => nextVersion("v1.9.0", [titleOf(prompt, auto)]);
  expect(next("support browser extensions, roll this out and call it 2.0.0")).toBe("2.0.0");
  expect(next("New look.\n\nRelease this as v2.0")).toBe("2.0.0");
  for (const p of ["Add a dark mode toggle", "Use three.js 2.0.0 in games", "Show version 2.0.1 in the footer", "Show version 1.2.0.0 somewhere"]) expect(next(p), p).toBe("1.10.0");
  expect(next("The menu doesn't open")).toBe("1.9.1");
  expect(next("call it 2.0.0", true)).toBe("1.9.1");
});

test("versions follow the commit messages", () => {
  expect(nextVersion(null, ["feat: first"])).toBe("1.0.0");
  expect(nextVersion("v1.2.3", ["fix: a", "docs: b"])).toBe("1.2.4");
  expect(nextVersion("v1.2.3", ["fix: a", "feat(web): b"])).toBe("1.3.0");
  expect(nextVersion("v1.2.3", ["feat!: new data format"])).toBe("2.0.0");
  expect(nextVersion("v1.2.3", ["fix: a\n\nBREAKING CHANGE: b"])).toBe("2.0.0");
  expect(nextVersion("v1.2.3", ["docs: a", "Fix the thing"])).toBeNull();
  expect(notes(["feat: teams of agents\n\nmore", "fix: crash", "ci: x"])).toMatch(/### New\n- Teams of agents\n\n### Fixed\n- Crash\n/);
});
test("commit messages need a type", () => {
  for (const ok of ["feat: x", "fix(web): x", "feat!: x", "Merge branch 'a'", 'Revert "feat: x"']) expect(wellFormed(ok)).toBe(true);
  for (const bad of ["added stuff", "feat:x", "feature: x", ""]) expect(wellFormed(bad)).toBe(false);
});
test("an update is offered only when it's really newer", () => {
  expect(newer("1.10.0", "1.9.9")).toBe(true);
  expect(newer("1.0.0", "1.0.0")).toBe(false);
  expect(newer("0.9.0", "1.0.0")).toBe(false);
  expect(newer("", "1.0.0")).toBe(false);
});

test("edits explain local checks and how to release the next feature", () => {
  expect(nextVersion("v1.5.9", ["feat: local checks"])).toBe("1.6.0");
  for (const text of ["npm run quick", ".githooks", "server/pipeline.ts", "Release it", "scripts/publish.mjs", "scripts/release.mjs"]) expect(ABOUT).toContain(text);
});

const SHIP: Stage[] = ["commit", "hosting", "deploy", "live"];
const EDIT: Stage[] = ["plan", "build", "check", ...SHIP];
const made = (over: Partial<Run>): Run => ({
  id: "x", repoId: "r1", mode: "edit", prompt: "", state: "running", stage: null, stages: EDIT, route: null, startedAt: 1000, finishedAt: null, cost: 0, tokensIn: 0, tokensOut: 0,
  summary: null, error: null, snapshot: null, after: null, changed: [], undone: false, needs: [], feedback: null, url: null, ...over,
});
/** A run at a stage, having gone through everything before it. */
const at = (stage: Stage, state: Run["state"], over: Partial<Run> = {}) => made({ stage, state, passed: (over.stages ?? EDIT).slice(0, (over.stages ?? EDIT).indexOf(stage) + 1), services: ["github", "neon", "vercel"], ...over });
const look = (run: Run) => stepsOf(run, passedOf(run)).map((s) => `${s.name} ${s.state}`);
const built = ["Plan done", "Build done", "Check done"];

test("GitHub leads to every service, and each says how far it is", () => {
  expect(look(at("commit", "running"))).toEqual([...built, "GitHub now", "Neon todo", "Vercel todo"]);
  expect(look(at("hosting", "running"))).toEqual([...built, "GitHub done", "Neon now", "Vercel now"]);
  for (const s of ["deploy", "live"] as const) expect(look(at(s, "running"))).toEqual([...built, "GitHub done", "Neon done", "Vercel now"]);
  expect(look(at("live", "succeeded"))).toEqual([...built, "GitHub done", "Neon done", "Vercel done"]);
  expect(stepsOf(at("live", "succeeded"), new Set()).map((s) => Boolean(s.fans))).toEqual([false, false, false, false, true, true]);
  expect(look(at("live", "succeeded", { services: ["github", "fly"] })).slice(3)).toEqual(["GitHub done", "Fly.io done"]);
  // The app isn't there yet while it's planned, so neither is where it goes.
  expect(look(at("plan", "running", { mode: "create", stages: ["plan", "scaffold", ...EDIT.slice(1)], services: undefined }))).toEqual(["Plan now", "Build todo", "Check todo", "GitHub todo", "Deploy todo"]);
  const team: Stage[] = ["plan", "scaffold", "split", "team", ...EDIT.slice(1)];
  for (const s of ["scaffold", "split", "team", "build"] as const) expect(look(at(s, "running", { stages: team })).slice(0, 3)).toEqual(["Plan done", "Build now", "Check todo"]);
  expect(stageName(made({}), "commit")).toBe("GitHub");
  expect(stageName(at("live", "running"), "deploy")).toBe("Vercel");
});

test("a deploy that fails, stops or has nowhere to go yet doesn't look finished", () => {
  expect(look(at("deploy", "failed"))).toEqual([...built, "GitHub done", "Neon done", "Vercel failed"]);
  expect(lineOf(at("deploy", "failed"))).toBe("Failed at: uploading and building");
  expect(look(at("hosting", "failed")).slice(4)).toEqual(["Neon stopped", "Vercel failed"]);
  expect(look(at("live", "cancelled")).slice(4)).toEqual(["Neon done", "Vercel stopped"]);
  const pushed = at("commit", "succeeded", { needs: ["vercel"] });
  expect(look(pushed)).toEqual([...built, "GitHub done", "Neon stopped", "Vercel stopped"]);
  expect(outcomeOf(pushed)).toEqual({ tone: "idle", said: "Not online yet", to: "Vercel and Neon" });
  expect(look(at("commit", "succeeded", { services: ["github"] }))).toEqual([...built, "GitHub done"]);
  expect(outcomeOf(at("commit", "succeeded", { services: ["github"] })).said).toBe("Pushed to GitHub");
  expect(look(at("live", "succeeded", { needs: ["github"] }))[3]).toBe("GitHub stopped");
  // Going back to fix it: what comes after is to do again.
  expect(look(at("build", "running", { passed: EDIT }))).toEqual(["Plan done", "Build now", "Check todo", "GitHub todo", "Neon todo", "Vercel todo"]);
  const ship = { mode: "ship" as const, stages: SHIP };
  expect(look(at("deploy", "running", ship))).toEqual(["GitHub done", "Neon done", "Vercel now"]);
  expect(look(at("build", "running", { ...ship, passed: ["commit", "hosting", "deploy", "build"] }))).toEqual(["Build now", "GitHub todo", "Neon todo", "Vercel todo"]);
  expect(look(at("deploy", "running", { ...ship, passed: [...SHIP, "build", "check"] }))).toEqual(["Build done", "Check done", "GitHub done", "Neon done", "Vercel now"]);
});

test("going back, pull requests, questions and old runs keep to what they did", () => {
  const back = at("live", "succeeded", { mode: "ship", stages: ["deploy", "live"], services: ["fly"] });
  expect(look(back)).toEqual(["Fly.io done"]);
  expect(outcomeOf(back)).toEqual({ tone: "ok", said: "Put back online", to: "Fly.io" });
  const pull = at("commit", "succeeded", { stages: ["plan", "build", "check", "commit"], services: undefined });
  expect(look(pull)).toEqual([...built, "Pull request done"]);
  expect(triesToShip(pull)).toBe(false);
  const ask = at("build", "running", { mode: "ask", stages: ["plan", "split", "team", "build"], services: undefined });
  expect(look(ask)).toEqual(["Size it up done", "Divide done", "Team done", "Answer now"]);
  // From before `passed` and `services`: what the app has now fills in, if that's known.
  const old = made({ stage: "live", state: "succeeded" });
  expect(look(old)).toEqual([...built, "GitHub done", "Deploy done"]);
  expect(servicesOf(old, { vercelProjectId: "p", neonProjectId: "n" })).toEqual(["github", "neon", "vercel"]);
  expect(servicesOf(made({ stages: ["deploy", "live"] }), { flyApp: "f", vercelProjectId: null, neonProjectId: null })).toEqual(["fly"]);
  expect(look(made({ stage: "deploy", state: "failed" })).at(-1)).toBe("Deploy failed");
});

test("the deploy history has what tried to go online, newest first, a page at a time", () => {
  for (const id of ["d1", "d2"]) repos.insert(repo(`/nowhere/${id}`, { id }));
  const add = (id: string, startedAt: number, over: Partial<Run>) => runs.insert(made({ id, repoId: "d1", startedAt, state: "succeeded", ...over }));
  add("old", 1, { stage: "live" });
  add("old-unfinished", 2, { stage: "check", state: "failed" });
  add("ship", 3, { mode: "ship", stages: ["check", ...SHIP], stage: "check", passed: ["check"], state: "failed" });
  add("mending", 4, { stage: "build", passed: [...EDIT], state: "failed" });
  add("nothing-changed", 5, { stage: "check", passed: ["plan", "build", "check"] });
  add("pull", 6, { stages: ["plan", "build", "check", "commit"], stage: "commit", passed: ["plan", "build", "check", "commit"] });
  add("ask", 7, { mode: "ask", stages: ["plan", "build"], stage: "build", passed: ["plan", "build"] });
  add("back", 8, { mode: "ship", stages: ["deploy", "live"], stage: "live", passed: ["deploy", "live"] });
  add("elsewhere", 9, { repoId: "d2", stage: "live" });
  const ids = (before?: number, limit?: number) => runs.deploys("d1", before, limit).map((r) => r.id);
  expect(ids()).toEqual(["back", "mending", "ship", "old"]);
  expect(ids(undefined, 2)).toEqual(["back", "mending"]);
  expect(ids(4)).toEqual(["ship", "old"]);
  // The strip on the page picks by the same rule.
  expect(runs.forRepo("d1").filter(triesToShip).map((r) => r.id)).toEqual(ids());
});

test("any number of apps can be worked on at once, and closing Launchpad only pauses them", async () => {
  door.shut = new Promise((r) => (door.open = r));
  const ids = Array.from({ length: 7 }, (_, i) => repos.insert(repo(gitRepo({ "a.txt": "1" }), { id: `many${i}` })).id);
  const before = ids.map((repoId) => start({ mode: "ask", repoId, prompt: `Look at ${repoId}`, agents: 1 }));
  expect(going()).toBe(7);
  expect(() => start({ mode: "ask", repoId: ids[0], prompt: "Another" })).toThrow(/already has a run/);
  const stopped = stopAll();
  door.open();
  await stopped;
  expect(going()).toBe(0);
  for (const r of before) expect(runs.get(r.id)).toMatchObject({ state: "running", closed: true, error: null });

  door.shut = new Promise((r) => (door.open = r));
  await recoverInterrupted(); // what the next start does
  expect(going()).toBe(7);
  for (const r of before) {
    const was = runs.get(r.id)!;
    expect(was).toMatchObject({ state: "cancelled", error: expect.stringMatching(/carried on/) });
    expect(runs.get(was.next!)).toMatchObject({ state: "running", resumes: r.id, prompt: r.prompt, asked: { agents: 1 } });
  }
  door.open();
  await vi.waitFor(() => expect(going()).toBe(0));
});

test("what carries on by itself after a restart", () => {
  const cut = (over: Partial<Run>) => carriesOn(made(over));
  expect(cut({})).toBe(true);
  expect(cut({ mode: "ship", stages: SHIP })).toBe(true);
  expect(cut({ mode: "ship", stages: ["deploy", "live"] })).toBe(false); // going back a version
  expect(cut({ auto: "review" })).toBe(false);
  // Carried on once and crashed again, against closed again by the person.
  expect(cut({ resumes: "y" })).toBe(false);
  expect(cut({ resumes: "y", closed: true })).toBe(true);
});

test("how far a release is can be told from its log alone, and a failure says why", () => {
  const log = "== Getting a clean copy\nadded 400 packages\n== Testing 1.7.0\n";
  expect(progressOf("", true)).toEqual({ step: "Starting", version: null, done: false, problem: null });
  expect(progressOf(log, true)).toEqual({ step: "Testing 1.7.0", version: "1.7.0", done: false, problem: null });
  const { problem, step, done } = progressOf(`${log} FAIL  test/screens.test.ts > every screen opens\n${"fine\n".repeat(200)}`, false);
  expect([step, done]).toEqual([null, false]);
  expect(problem).toMatch(/stopped at "Testing 1\.7\.0"[\s\S]*every screen opens/); // however much came after it
  expect(progressOf(`${log}== Publishing 1.7.0\n== Published 1.7.0\n`, false)).toEqual({ step: null, version: "1.7.0", done: true, problem: null });
  expect(progressOf("== Merged. Nothing in it needs a new version.\n", false)).toMatchObject({ done: true, version: null, problem: null });
  expect(progressOf(`${log}== Tested 1.7.0\n`, false)).toEqual({ step: null, version: "1.7.0", done: false, problem: null });
});

test("release is enabled only when this commit passed tests with the current main", () => {
  const ok = { step: null, problem: null };
  const build = { head: "h1", main: "m1" };
  expect(isTested("OPEN", "h1", "m1", build, { head: "h1", only: "test" }, ok)).toBe(true);
  expect(isTested("OPEN", "h1", "m2", build, { head: "h1", only: "test" }, ok)).toBe(false);
  expect(isTested("OPEN", "h2", "m1", build, { head: "h2", only: "test" }, ok)).toBe(false);
  expect(isTested("OPEN", "h1", "m1", null, { head: "h1", only: "test" }, ok)).toBe(false);
  expect(isTested("MERGED", "h1", "m1", build, { head: "h1", only: "test" }, ok)).toBe(false);
  expect(isTested("OPEN", "h1", "m1", build, { head: "h1", only: "test" }, { step: "Testing 1.9.0", problem: null })).toBe(false);
  expect(isTested("OPEN", "h1", "m1", build, { head: "h1", only: "test" }, { step: null, problem: "failed" })).toBe(false);
  expect(isTested("OPEN", "h1", "m1", build, { head: "h1", only: "release" }, { step: null, problem: "failed" })).toBe(true);
});

test.skipIf(process.platform !== "darwin")("a pushed change is tested by itself, and more work stops that", async () => {
  const own = repo(gitRepo({ "scripts/publish.mjs": 'console.log("== Testing 1.7.0"); setInterval(() => {}, 1000);' }));
  await testPushed(own, "https://github.com/x/pull/1");
  expect([testing(), releasing()]).toEqual([true, false]);
  await expect(testPushed(own, "https://github.com/x/pull/1")).rejects.toThrow(/already being tested/);
  await stopTesting();
  expect(testing()).toBe(false);
});

test("only what a change to the code could fix goes to a model, and what's in the pull request isn't unfinished", () => {
  const stopped = (log: string) => progressOf(log, false).problem!;
  expect(mendable(stopped("== Testing 1.7.0\n FAIL  a test\n"))).toBe(true);
  expect(mendable(stopped("== Testing\n FAIL  a test\n"))).toBe(true);
  expect(mendable(stopped("== Trying the built app\nNo window\n"))).toBe(true);
  expect(mendable(stopped("== Getting a clean copy\nThis change and main on GitHub both changed the same lines in a.ts.\n"))).toBe(true);
  expect(mendable(stopped("== Getting what's new on main\nBuilding needs about 4 GB of free disk space.\n"))).toBe(false);
  expect(mendable(stopped("== Getting a clean copy\nnpm error network\n"))).toBe(false);

  const own = repos.insert(repo("/nowhere/own", { id: "own-left", self: true }));
  runs.insert(made({ id: "left-in", repoId: own.id, thread: "a", state: "failed", pull: "https://github.com/x/pull/1" }));
  runs.insert(made({ id: "left-out", repoId: own.id, thread: "b", state: "failed" }));
  expect(unfinished(own).map((r) => r.id)).toEqual(["left-out"]);
});

test.skipIf(process.platform !== "darwin")("a change is done once the full tests pass: what fails is fixed and tested again, twice at most", { timeout: 60_000 }, async () => {
  const url = "https://github.com/x/pull/1";
  const publish = `import { existsSync, readFileSync } from "node:fs";
if (existsSync("offline")) { console.log("== Getting what's new on main"); console.error("no network"); process.exit(1); }
console.log("== Testing 1.7.0");
if (existsSync("slow")) setInterval(() => {}, 1000);
else if (existsSync("bad")) { console.error(" FAIL  test/x.test.ts > it adds up"); process.exit(1); }
else console.log("== Tested 1.7.0");`;
  /** The real thing, apart from the model. */
  class Trial extends Job {
    logs: string[] = [];
    fix = (_: string) => {};
    protected override async mend(own: Repo, _host: string, _problem: string, log: string) {
      this.mended++;
      this.logs.push(log);
      this.fix(own.path);
      sh(own.path, "add", "-A");
      sh(own.path, "commit", "-qm", "test: x", "--allow-empty");
      runs.update(this.id, { summary: "Added it up right." });
    }
    go = (own: Repo) => this.tryOwn(own, url);
  }
  const begin = (id: string, files: Record<string, string>) => {
    const own = repos.insert(repo(gitRepo({ "scripts/publish.mjs": publish, ...files }), { id, self: true }));
    runs.insert(made({ id, repoId: id, stages: ["plan", "build", "check", "commit", "test"], stage: "commit", passed: ["plan", "build", "check", "commit"], summary: "Added a sum." }));
    const abort = new AbortController();
    return { own, abort, job: new Trial(id, { mode: "edit", repoId: id, prompt: "Add a sum" }, abort.signal) };
  };

  const once = begin("full-once", { bad: "x" });
  once.job.fix = (dir) => void sh(dir, "rm", "-q", "bad");
  await once.job.go(once.own);
  expect(once.job.logs).toEqual([expect.stringContaining("it adds up")]);
  expect(runs.get("full-once")).toMatchObject({ stage: "test", summary: "Added a sum.\n\nTo get the full tests to pass: Added it up right." });
  const passed = { ...runs.get("full-once")!, state: "succeeded" as const, pull: url };
  expect(look(passed)).toEqual([...built, "Pull request done", "Full tests done"]);
  expect(outcomeOf(passed).said).toBe("Tested and built, ready to release");

  const never = begin("full-never", { bad: "x" });
  await expect(never.job.go(never.own)).rejects.toThrow(/stopped at "Testing 1\.7\.0"[\s\S]*it adds up/);
  expect(never.job.logs).toHaveLength(2);

  const offline = begin("full-offline", { offline: "x" });
  await expect(offline.job.go(offline.own)).rejects.toThrow(/no network/);
  expect(offline.job.logs).toEqual([]);

  // Something added meanwhile, or Stop, ends the tests. Closing Launchpad doesn't.
  const slow = begin("full-slow", { slow: "x" });
  active.set("full-slow", { abort: slow.abort, repoId: "full-slow" });
  const during = slow.job.go(slow.own);
  await vi.waitFor(() => expect(testing()).toBe(true));
  addNote("full-slow", "And a product");
  await during;
  active.delete("full-slow");
  expect(testing()).toBe(false);
  runs.update("full-slow", { notes: [] });
  const again = slow.job.go(slow.own);
  await vi.waitFor(() => expect(testing()).toBe(true));
  slow.abort.abort(new Error("Stopped."));
  await expect(again).rejects.toThrow("Stopped.");
  expect(testing()).toBe(false);
});

test.skipIf(process.platform !== "darwin")("releasing only merges and publishes what was built, and nothing that wasn't", () => {
  const dir = tmp();
  const log = path.join(dir, "log");
  put(dir, {
    "bin/gh": `#!/bin/sh
echo "$*" >> "${log}"
case "$*" in
  *headRefOid*) echo '{"state":"OPEN","url":"https://github.com/x/pull/1","headRefOid":"abc","baseRefName":"main"}' ;;
  *commits/main*) echo m1 ;;
  *mergeCommit*) echo def ;;
esac
`,
    "built/build.json": JSON.stringify({ head: "old", version: "1.7.0" }), "built/Launchpad-1.7.0.dmg": "x", "built/notes.md": "n",
  });
  execFileSync("chmod", ["+x", path.join(dir, "bin/gh")]);
  const go = () => execFileSync(process.execPath, ["scripts/publish.mjs", "1", "abc", "release", path.join(dir, "built")], { encoding: "utf8", stdio: "pipe", env: { ...process.env, PATH: `${path.join(dir, "bin")}:${process.env.PATH}` } });
  expect(go).toThrow(/hasn't been tested and built/);
  expect(readFileSync(log, "utf8")).not.toContain("pr merge");
  put(dir, { "built/build.json": JSON.stringify({ head: "abc", main: "m0", version: "1.7.0" }) });
  expect(go).toThrow(/main changed on GitHub/);
  expect(readFileSync(log, "utf8")).not.toContain("pr merge");
  put(dir, { "built/build.json": JSON.stringify({ head: "abc", main: "m1", version: "1.7.0" }) });
  expect([...go().matchAll(/^== (.+)$/gm)].map((m) => m[1])).toEqual(["Merging", "Publishing 1.7.0", "Published 1.7.0"]);
  expect(readFileSync(log, "utf8")).toMatch(/pr merge \S+ --merge --match-head-commit abc\n[\s\S]*release create v1\.7\.0 \S+Launchpad-1\.7\.0\.dmg .*--target def/);
  expect(existsSync(path.join(dir, "built"))).toBe(false);
});

test.skipIf(process.platform !== "darwin")("a change is tested together with what main gained meanwhile, and a clash is left where it can be fixed", { timeout: 60_000 }, () => {
  const file = (f: string) => readFileSync(path.resolve(import.meta.dirname, "..", f), "utf8");
  const remote = gitRepo({ "package.json": file("package.json"), "scripts/publish.mjs": file("scripts/publish.mjs"), "scripts/release.mjs": file("scripts/release.mjs"), "a.txt": "1\n" });
  const own = tmp();
  const dir = tmp();
  const commit = (at: string, files: Record<string, string>) => (put(at, files), sh(at, "add", "-A"), sh(at, "commit", "-qm", "docs: x"), sh(at, "rev-parse", "HEAD").trim());
  sh(own, "clone", "-q", "--depth", "1", `file://${remote}`, "."); // as Launchpad makes it
  sh(own, "checkout", "-q", "-b", "change");
  const head = commit(own, { "mine.txt": "x" });
  const main = commit(remote, { "theirs.txt": "x" });
  // npm notes what's in the copy it's asked to test.
  const go = (sha: string) => {
    put(dir, {
      "bin/gh": `#!/bin/sh\ncase "$*" in\n  *headRefOid*) echo '{"state":"OPEN","url":"u","headRefOid":"${sha}","baseRefName":"main"}' ;;\n  "release view"*) echo v1.0.0 ;;\n  *compare*) echo '[["1","docs: x"]]' ;;\nesac\n`,
      "bin/npm": `#!/bin/sh\nls > "${dir}/seen"\n`, "bin/npx": "#!/bin/sh\n",
    });
    execFileSync("chmod", ["+x", ...["gh", "npm", "npx"].map((f) => path.join(dir, "bin", f))]);
    return execFileSync(process.execPath, ["scripts/publish.mjs", "1", sha, "test", path.join(dir, "built")], {
      cwd: own, encoding: "utf8", stdio: "pipe", env: { ...process.env, PATH: `${path.join(dir, "bin")}:${process.env.PATH}`, GIT_ALLOW_PROTOCOL: "file", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.file://${remote}.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/jpark9013/launchpad.git" },
    });
  };
  expect(go(head)).toMatch(/== Tested\n$/);
  expect(readFileSync(path.join(dir, "seen"), "utf8")).toMatch(/mine\.txt[\s\S]*theirs\.txt/);
  expect(JSON.parse(readFileSync(path.join(dir, "built/build.json"), "utf8"))).toEqual({ head, main, version: null });
  expect([sh(own, "rev-parse", "HEAD").trim(), sh(own, "status", "--porcelain")]).toEqual([head, ""]);

  const clash = commit(own, { "a.txt": "mine\n" });
  const theirs = commit(remote, { "a.txt": "theirs\n" });
  expect(() => go(clash)).toThrow(/both changed the same lines in a\.txt\. Both versions are now in those files/);
  expect(existsSync(path.join(dir, "built/build.json"))).toBe(false);
  expect(readFileSync(path.join(own, "a.txt"), "utf8")).toMatch(/<{7}[\s\S]*mine[\s\S]*theirs[\s\S]*>{7}/);
  // The commit the next request makes has main in it, so then it passes.
  const fixed = commit(own, { "a.txt": "both\n" });
  expect(sh(own, "merge-base", fixed, theirs).trim()).toBe(theirs);
  expect(go(fixed)).toMatch(/== Tested\n$/);
});

test("everything ready is shipped side by side, and what can't go says why without holding up the rest", async () => {
  door.shut = new Promise((r) => (door.open = r));
  const add = (id: string, over: Partial<Repo> = {}) => repos.insert(repo(gitRepo({ "a.txt": "1" }), { id, name: id, ...over })).id;
  const fine = [add("one"), add("two"), add("three")];
  start({ mode: "ask", repoId: add("working"), prompt: "Look", agents: 1 });
  add("resting", { paused: ["vercel"] });
  add("plain", { path: tmp() });
  add("Launchpad", { self: true });
  const { started, failed } = await shipAll(["working", ...fine, "resting", "one", "plain", "Launchpad", "gone"]);
  expect(started).toEqual(fine);
  expect(going()).toBe(4);
  for (const id of fine) expect(runs.forRepo(id)).toMatchObject([{ mode: "ship", state: "running" }]);
  expect(Object.fromEntries(failed.map((f) => [f.name, f.error]))).toEqual({
    working: expect.stringMatching(/already has a run/), resting: expect.stringMatching(/is paused/), plain: expect.stringMatching(/isn't a git repo/),
    Launchpad: expect.stringMatching(/Sign in to GitHub/), "An app": expect.stringMatching(/no longer tracked/),
  });
  door.open();
  await vi.waitFor(() => expect(going()).toBe(0));
});

test("nothing ships while an app is paused or a request in it waits to be continued", async () => {
  door.shut = Promise.resolve();
  const own = repos.insert(repo(gitRepo({ "a.txt": "1" }), { id: "half", name: "half" }));
  const ship = () => start({ mode: "ship", repoId: own.id, prompt: "" });
  const done = () => vi.waitFor(() => expect(going()).toBe(0));
  let at = Date.now() - 10_000;
  const add = (id: string, over: Partial<Run>) => runs.insert(made({ id, repoId: own.id, startedAt: at++, ...over })).id;
  add("fine", { state: "succeeded", stage: "check" });
  expect(blocked(own)).toBeNull();

  // Stopped while building: pressing Ship, Ship all and a request in another chat all leave it here.
  const half = add("half-done", { state: "cancelled", stage: "build", prompt: "A spiral map" });
  add("question", { state: "succeeded", stage: "build", mode: "ask" });
  add("looked-over", { state: "succeeded", stage: "check", auto: "review" });
  expect(unfinished(own)).toMatchObject([{ id: half, prompt: "A spiral map", state: "cancelled" }]);
  expect(ship).toThrow(/A request in half isn't finished/);
  expect((await shipAll([own.id])).failed).toMatchObject([{ error: expect.stringMatching(/isn't finished/) }]);
  // A question asked since then is no reason not to go on with it.
  expect(resume(half)).toMatchObject({ mode: "edit", resumes: half });
  await done();
  const again = runs.forRepo(own.id, 1)[0];
  expect(unfinished(own).map((r) => r.id)).toEqual([again.id]); // the newest in the chat counts, once

  leaveOut(again.id);
  expect(blocked(own)).toBeNull();
  // With the work done and only the deploy failed, shipping again is what helps.
  add("deploy-failed", { state: "failed", stage: "deploy", startedAt: Date.now() + 1000 });
  expect(blocked(own)).toBeNull();
  // A new app that broke off counts too, until something after it is online.
  add("new-app", { mode: "create", state: "failed", stage: "build", thread: "b", startedAt: Date.now() + 2000 });
  expect(blocked(own)).toMatch(/isn't finished/);
  add("online", { mode: "ship", state: "succeeded", stage: "live", startedAt: Date.now() + 3000 });
  expect(blocked(own)).toBeNull();
  expect(blocked({ ...own, paused: ["vercel"] })).toMatch(/is paused/);
  ship();
  await done();
});

test("other pull requests are joined into one that has all their commits, and what clashes or isn't one's own stays out", { timeout: 60_000 }, async () => {
  const remote = gitRepo({ "app.js": "old\n", ".gitignore": "node_modules\n", "scripts/publish.mjs": 'console.log("== Testing"); setInterval(() => {}, 1000);' });
  const file = path.join(path.dirname(GH), "pulls.json");
  put(path.dirname(GH), { "gh.mjs": `import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const a = process.argv.slice(2), what = a.slice(0, 2).join(" "), made = ${JSON.stringify(`${file}.made`)};
if (what === "api user") console.log("tester");
else if (what === "pr list") console.log(readFileSync(${JSON.stringify(file)}, "utf8"));
else if (what === "pr create") { writeFileSync(made, JSON.stringify(a), { flag: "wx" }); console.log("https://github.com/x/pull/9"); }
else if (what === "pr view" && existsSync(made)) console.log(JSON.stringify({ state: "OPEN", url: "https://github.com/x/pull/9", title: "t", headRefOid: execFileSync("git", ["-C", ${JSON.stringify(remote)}, "rev-parse", a[2]], { encoding: "utf8" }).trim() }));
else { console.error("no pull requests found"); process.exit(1); }
` });
  const pull = (number: number, title: string, files: Record<string, string>, over = {}) => {
    sh(remote, "checkout", "-q", "-b", `b${number}`, "main");
    put(remote, files);
    sh(remote, "add", "-A");
    sh(remote, "commit", "-qm", title);
    const headRefOid = sh(remote, "rev-parse", "HEAD").trim();
    sh(remote, "checkout", "-q", "main");
    return { number, title, url: `https://github.com/x/pull/${number}`, headRefName: `b${number}`, headRefOid, isCrossRepository: false, author: { login: "tester" }, ...over };
  };
  const [a, b] = [pull(1, "fix: header", { "a.txt": "a" }), pull(2, "feat: footer", { "b.txt": "b" })];
  const clash = pull(3, "fix: old line", { "app.js": "theirs\n" });
  const flow = pull(4, "ci: more", { ".github/workflows/x.yml": "x" });
  const strangers = [pull(5, "feat: gift", { "c.txt": "c" }, { author: { login: "stranger" } }), pull(6, "feat: fork", { "d.txt": "d" }, { isCrossRepository: true })];
  put(remote, { "later.txt": "main went on" });
  sh(remote, "add", "-A");
  sh(remote, "commit", "-qm", "docs: later");

  const dir = tmp();
  sh(dir, "clone", "-q", "--depth", "1", "-b", "main", `file://${remote}`, "."); // as Launchpad makes it
  sh(dir, "checkout", "-q", "-b", "launchpad/now");
  put(dir, { "app.js": "mine\n", "node_modules/x": "" });
  sh(dir, "commit", "-qam", "feat: mine");
  const own = repo(dir, { self: true });
  const say = (list: object[]) => put(path.dirname(file), { "pulls.json": JSON.stringify(list) });
  say([...strangers, flow, clash, b, a]);
  expect((await others(own)).map((p) => p.number)).toEqual([1, 2, 3, 4]);

  put(dir, { "app.js": "half-done\n" });
  await expect(combine(own)).rejects.toThrow(/aren't in a pull request yet/);
  put(dir, { "app.js": "mine\n" });

  const head = () => sh(dir, "rev-parse", "HEAD").trim();
  const skipped = [{ title: clash.title, why: expect.stringMatching(/same lines as the rest in app\.js/) }, { title: flow.title, why: expect.stringMatching(/\.github\/workflows\/x\.yml/) }];
  expect(await combine(own)).toEqual({ joined: [a.title, b.title], skipped });
  expect(sh(dir, "rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ").slice(1)).toEqual([expect.any(String), b.headRefOid]);
  for (const p of [a, b]) sh(dir, "merge-base", "--is-ancestor", p.headRefOid, "HEAD"); // throws if it isn't
  expect([sh(dir, "status", "--porcelain"), existsSync(path.join(dir, ".git/MERGE_HEAD")), readFileSync(path.join(dir, "app.js"), "utf8")]).toEqual(["", false, "mine\n"]);
  expect(sh(remote, "rev-parse", "launchpad/now").trim()).toBe(head());
  const args = JSON.parse(readFileSync(`${file}.made`, "utf8")) as string[];
  expect(args[args.indexOf("--title") + 1]).toBe("feat: header, footer");

  // They stay open until the release, so they aren't offered again. The next one joins the same pull request.
  const now = { ...a, number: 9, title: "feat: header, footer", headRefName: "launchpad/now", headRefOid: head() };
  const more = pull(7, "fix: more", { "e.txt": "e" });
  say([now, more, flow, clash, b, a]);
  expect((await others(own)).map((p) => p.number)).toEqual([3, 4, 7]);
  expect(await combine(own)).toEqual({ joined: [more.title], skipped });
  expect(sh(remote, "rev-parse", "launchpad/now").trim()).toBe(head());

  // With nothing to join, the folder and the pull request stay as they are.
  const was = head();
  say([now, flow]);
  expect(await combine(own)).toEqual({ joined: [], skipped: [skipped[1]] });
  expect(head()).toBe(was);
  if (process.platform === "darwin") expect(testing()).toBe(true); // it was being tested, so it is again
  await stopTesting();
});

test("polling keeps large prompts and run details on the individual run endpoint", () => {
  const prompt = "long ".repeat(10000);
  runs.insert(made({ id: "poll", repoId: null, state: "succeeded", prompt, startedAt: Date.now() + 5000 }));
  const row = runs.overview().find((r) => r.id === "poll");
  expect(row).toEqual({ id: "poll", repoId: null, mode: "edit", state: "succeeded", finishedAt: null, message: prompt.slice(0, 160) });
  expect(runs.get("poll")?.prompt).toEqual(prompt);
});
