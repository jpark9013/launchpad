import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { OwnChange, Repo, Run } from "../server/types.ts";
import { launch } from "./harness.ts";
import { gitRepo, patient, publish, sh } from "./helpers.ts";

const app = launch();
const { call, remotes } = app;
const remote = path.join(remotes, "jpark9013/launchpad.git");
const pulls = () => (existsSync(path.join(remotes, "pulls")) ? readFileSync(path.join(remotes, "pulls"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]) : []);
const own = async () => (await call("GET", "/api/state")).json.own as Repo | null;
const until = async <T>(look: () => Promise<T | null | undefined | false>): Promise<T> => {
  for (const end = Date.now() + patient(30_000); Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    const found = await look();
    if (found) return found;
  }
  throw new Error("It never happened.");
};
/** A model that writes one file, then says so. */
const writes = (file: string, content: string, told: string[] = []) => {
  let n = 0;
  app.script = ({ body }) => (told.push(JSON.stringify(body.messages)), n++ ? { text: "Written." } : { calls: [{ name: "write_file", input: { path: file, content } }] });
};

beforeAll(async () => {
  app.plan = { level: 1, size: 1, parts: 1 };
  await call("PUT", "/api/connections/claude", { key: "fake-claude-key-0123456789" });
});

test("a page is never kept from an older version, and its hashed files may be", async () => {
  const get = (p: string) => fetch(app.base + p, { headers: { cookie: `launchpad=${app.token}` } });
  for (const p of ["/", "/index.html", "/api/version"]) expect((await get(p)).headers.get("cache-control"), p).toBe("no-store");
  expect((await get("/assets/x.js")).headers.get("cache-control")).toBeNull();
});

test("only someone GitHub lets change Launchpad can edit it from inside", { timeout: patient(60_000) }, async () => {
  expect(await own()).toBeNull();
  expect((await call("POST", "/api/self/release")).json.error).toMatch(/Sign in to GitHub/);
  const source = gitRepo({
    "package.json": JSON.stringify({ name: "launchpad", version: "0.1.0", scripts: { quick: "node check.js" } }), "package-lock.json": JSON.stringify({ name: "launchpad", version: "0.1.0", lockfileVersion: 3, requires: true, packages: { "": { name: "launchpad", version: "0.1.0" } } }),
    "check.js": "if (require('fs').existsSync('bad.js')) process.exit(1)\n", "app.js": "old\n", "scripts/publish.mjs": publish(remotes), ".gitignore": "node_modules\n",
  });
  mkdirSync(path.join(remotes, "jpark9013"));
  execFileSync("git", ["clone", "-q", "--bare", source, remote]);
  expect(await until(own)).toMatchObject({ name: "Launchpad", self: true });
});

test("a change to Launchpad becomes a pull request, more of it joins that, and it's released from here", { timeout: patient(180_000) }, async () => {
  const repo = (await own())!;
  const told: string[] = [];
  writes("app.js", "new\n", told);
  const { run } = await app.runTo({ mode: "edit", repoId: repo.id, prompt: "Add a dark mode toggle" });
  expect(run).toMatchObject({ state: "succeeded", error: null, changed: ["app.js"], pull: "https://github.com/jpark9013/launchpad/pull/1" });
  expect(told[0]).toContain("the person asking owns it");
  const mac = process.platform === "darwin";
  const now = async () => (await call("GET", "/api/self/change")).json.change as OwnChange;
  // It isn't done before the full tests are, so then it can be released.
  expect(await now()).toMatchObject({ state: "open", step: null, problem: null, tested: mac });
  const [args] = pulls();
  expect(args[args.indexOf("--title") + 1]).toBe("feat: Add a dark mode toggle");
  const branch = args[args.indexOf("--head") + 1];
  expect(sh(remote, "show", `${branch}:app.js`)).toBe("new\n");
  expect(sh(remote, "show", "main:app.js")).toBe("old\n");

  // What the full tests find goes back by itself, and then they run again.
  if (mac) writeFileSync(path.join(remotes, "broken"), "");
  const asked: string[] = [];
  app.script = ({ body }) => {
    const said = JSON.stringify(body.messages);
    const mending = said.includes("one test failed");
    if (mending) rmSync(path.join(remotes, "broken"), { force: true });
    asked.push(mending ? "mend" : "build");
    return asked.filter((a) => a === asked.at(-1)).length > 1 ? { text: mending ? "The test was right." : "Written." } : { calls: [{ name: "write_file", input: mending ? { path: "mended.js", content: "ok\n" } : { path: "more.js", content: "more\n" } }] };
  };
  const { run: more } = await app.runTo({ mode: "edit", repoId: repo.id, prompt: "The toggle doesn't work on phones" });
  expect(more).toMatchObject({ state: "succeeded", error: null, changed: mac ? ["mended.js", "more.js"] : ["more.js"] });
  expect(asked).toEqual(["build", "build", ...(mac ? ["mend", "mend"] : [])]);
  expect(await now()).toMatchObject({ problem: null, tested: mac });
  if (mac) expect(more.summary).toBe("Written.\n\nTo get the full tests to pass: The test was right.");
  expect(pulls()).toHaveLength(1);
  expect(sh(remote, "show", `${branch}:more.js`)).toBe("more\n");

  // Undoing it takes it out of the pull request as well.
  writes("oops.js", "oops\n");
  const { run: oops } = await app.runTo({ mode: "edit", repoId: repo.id, prompt: "Add something silly" });
  expect(sh(remote, "ls-tree", "--name-only", branch)).toContain("oops.js");
  expect((await call("POST", `/api/runs/${oops.id}/undo`)).json.files).toEqual(["oops.js"]);
  expect(sh(remote, "ls-tree", "--name-only", branch)).not.toContain("oops.js");
  expect((await call("POST", `/api/runs/${run.id}/rollback`)).json.error).toMatch(/can't go back this way/);

  if (process.platform !== "darwin") {
    expect(await now()).toMatchObject({ state: "open", step: null, problem: null, tested: false });
    expect((await call("POST", "/api/self/test")).json.error).toMatch(/on a Mac/);
    writeFileSync(path.join(remotes, "merged"), "");
  } else {
    // Undoing starts the tests as well, and it can't be released before they pass.
    writeFileSync(path.join(remotes, "broken"), "");
    expect(await now()).toMatchObject({ step: "Testing", tested: false });
    expect((await call("POST", "/api/self/release")).json.error).toMatch(/already being tested/);
    expect(await until(async () => { const c = await now(); return c.problem && c; })).toMatchObject({ state: "open", step: null, tested: false, problem: expect.stringMatching(/stopped at "Testing"[\s\S]*one test failed/) });
    expect((await call("POST", "/api/self/release")).json.error).toMatch(/hasn't been tested/);
    rmSync(path.join(remotes, "broken"));
    expect((await call("POST", "/api/self/test")).json).toEqual({ ok: true });
    app.script = () => ({ error: 400 });
    expect(await until(async () => { const c = await now(); return c.tested && c; })).toMatchObject({ state: "open", version: "1.6.0", problem: null });
    expect(existsSync(path.join(remotes, "merged"))).toBe(false);
    // Tested, but something asked for in another chat broke off, so there's nothing to release yet.
    const thread = "0b9f6a52-0000-4000-8000-000000000001";
    const { run: broke } = await app.runTo({ mode: "edit", repoId: repo.id, thread, prompt: "Add a sidebar", manual: { provider: "claude", model: "claude-opus-5-6" } });
    const look = async () => (await call("GET", "/api/self/change")).json as { change: OwnChange; left: { id: string; prompt: string }[] };
    expect(broke.state).toBe("failed");
    expect(await look()).toMatchObject({ change: { tested: true }, left: [{ id: broke.id, prompt: "Add a sidebar", state: "failed" }] });
    expect((await call("POST", "/api/self/release")).json.error).toMatch(/isn't finished/);
    expect(existsSync(path.join(remotes, "merged"))).toBe(false);
    await call("POST", `/api/runs/${broke.id}/leave`);
    expect((await look()).left).toEqual([]);
    expect((await call("POST", "/api/self/release")).json).toEqual({ ok: true });
    expect(await until(async () => { const c = await now(); return c.done && c; })).toMatchObject({ state: "merged", version: "1.6.0", problem: null });
    // Exactly the commit that was looked at, and none of the running copy's own settings.
    expect(JSON.parse(readFileSync(path.join(remotes, "published"), "utf8"))).toEqual({ args: ["https://github.com/x/pull/1", sh(remote, "rev-parse", branch).trim(), "release", expect.stringMatching(/release-build$/)], own: [] });
  }

  // What comes next starts from the newest source on a branch of its own.
  writes("next.js", "next\n");
  expect((await app.runTo({ mode: "edit", repoId: repo.id, prompt: "Fix the header" })).run.state).toBe("succeeded");
  const last = pulls().at(-1)!;
  expect(last[last.indexOf("--title") + 1]).toBe("fix: Fix the header");
  expect(last[last.indexOf("--head") + 1]).not.toBe(branch);
  expect(sh(remote, "show", `${last[last.indexOf("--head") + 1]}:app.js`)).toBe("old\n");
  rmSync(path.join(remotes, "merged"));
});

test("a stopped request can be continued: it knows what was done, and undo covers both halves", { timeout: patient(60_000) }, async () => {
  const dir = gitRepo({ "a.txt": "one\n" });
  const repo = (await call("POST", "/api/repos", { paths: [dir] })).json.repos[0] as Repo;
  let n = 0;
  let held = () => {};
  const there = new Promise<void>((r) => (held = r));
  app.script = async () => (n++ ? (held(), await new Promise((r) => setTimeout(r, 3000)), { text: "late" }) : { text: "Started on the first half.", calls: [{ name: "write_file", input: { path: "first.txt", content: "1\n" } }] });
  const { run } = (await call("POST", "/api/runs", { mode: "edit", repoId: repo.id, prompt: "Write both halves", agents: 1 })).json as { run: Run };
  expect((await call("POST", `/api/runs/${run.id}/continue`)).json.error).toMatch(/nothing to continue/);
  await there;
  await call("POST", `/api/runs/${run.id}/stop`);
  const get = async (id: string) => (await call("GET", `/api/runs/${id}`)).json.run as Run;
  expect(await until(async () => { const r = await get(run.id); return r.state !== "running" && r; })).toMatchObject({ state: "cancelled", changed: ["first.txt"] });

  const told: string[] = [];
  writes("second.txt", "2\n", told);
  const next = (await call("POST", `/api/runs/${run.id}/continue`)).json.run as Run;
  expect(next).toMatchObject({ mode: "edit", prompt: "Write both halves", resumes: run.id, asked: { agents: 1 } });
  const done = await until(async () => { const r = await get(next.id); return r.state !== "running" && r; });
  expect(done).toMatchObject({ state: "succeeded", changed: ["first.txt", "second.txt"] });
  expect(told[0]).toMatch(/- first\.txt/);
  expect(told[0]).toContain("Started on the first half.");
  expect((await call("POST", `/api/runs/${run.id}/continue`)).json.error).toMatch(/Something else was asked/);
  await call("POST", `/api/runs/${next.id}/undo`);
  expect([existsSync(path.join(dir, "first.txt")), existsSync(path.join(dir, "second.txt"))]).toEqual([false, false]);
});
