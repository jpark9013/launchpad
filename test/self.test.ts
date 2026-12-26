import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { OwnFault, Run } from "../server/types.ts";
import { launch } from "./harness.ts";
import { gitRepo, patient, sh, tmp } from "./helpers.ts";

const target = path.join(tmp(), "Launchpad.AppImage");
writeFileSync(target, "x");
const app = launch({ LAUNCHPAD_TICK: "300", LAUNCHPAD_INSTALLED: JSON.stringify({ kind: "appimage", target, problem: null }) });
const { call, remotes } = app;
const list = async () => (await call("GET", "/api/self")).json.faults as OwnFault[];
const until = async <T>(look: () => Promise<T | undefined | false>): Promise<T> => {
  for (const end = Date.now() + patient(60_000); Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    const found = await look();
    if (found) return found;
  }
  throw new Error("It never happened.");
};
const crash = (message: string) => call("POST", "/api/self/faults", { where: "The page #/settings", message, stack: `TypeError: ${message}\n    at Mcp (${app.base}/assets/index-x.js:1:20)` });
const pulls = () => (existsSync(path.join(remotes, "pulls")) ? readFileSync(path.join(remotes, "pulls"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]) : []);

beforeAll(async () => {
  const source = gitRepo({
    "package.json": JSON.stringify({ name: "launchpad", version: "0.1.0", scripts: { quick: "node check.js" }, dependencies: { x: "file:./x" } }),
    "x/package.json": JSON.stringify({ name: "x", version: "1.0.0" }),
    "package-lock.json": JSON.stringify({ name: "launchpad", version: "0.1.0", lockfileVersion: 3, requires: true, packages: { "": { name: "launchpad", version: "0.1.0", dependencies: { x: "file:./x" } }, "node_modules/x": { resolved: "x", link: true }, x: { version: "1.0.0" } } }),
    "check.js": "if (require('fs').readFileSync('app.js', 'utf8').includes('undefined.x')) process.exit(1)\n", "app.js": "undefined.x\n", ".gitignore": "node_modules\n",
  });
  mkdirSync(path.join(remotes, "jpark9013"));
  execFileSync("git", ["clone", "-q", "--bare", source, path.join(remotes, "jpark9013/launchpad.git")]);
  await call("PUT", "/api/connections/claude", { key: "fake-claude-key-0123456789" });
});

test("what goes wrong is noted once, counted, and only when it's a mistake in Launchpad", async () => {
  await call("PUT", "/api/self", { on: false });
  // A message for the person isn't a fault.
  expect((await call("GET", "/api/repos/nothing")).json.error).toMatch(/no longer tracked/);
  await call("PUT", "/api/self", { on: "yes" });
  expect(await list()).toEqual([]);
  await crash("Cannot read properties of undefined (reading 'x') in run 1234567");
  await crash("Cannot read properties of undefined (reading 'x') in run 7654321");
  expect(await list()).toEqual([expect.objectContaining({ times: 2, where: "The page #/settings", certain: true, version: "0.1.0" })]);
  await new Promise((r) => setTimeout(r, 1000));
  expect(app.services.seen.models).toEqual([]); // switched off, so it only takes notes
});

test("a model gets one try, in a copy of its own, and the fix waits as a pull request", { timeout: patient(120_000) }, async () => {
  const told: string[] = [];
  app.script = ({ body }) => (told.push(JSON.stringify(body.messages)), told.length === 1 ? { calls: [{ name: "write_file", input: { path: "app.js", content: "ok\n" } }] } : { text: "It read a field of something that wasn't there yet." });
  await call("PUT", "/api/self", { on: true });
  const fixed = await until(async () => (await list()).find((f) => f.work?.state === "open"));
  expect(told[0]).toContain("Cannot read properties of undefined");
  const run = (await call("GET", `/api/runs/${fixed.work!.run}`)).json.run as Run;
  expect(run).toMatchObject({ auto: "debug", state: "succeeded", error: null, changed: ["app.js"], pull: "https://github.com/jpark9013/launchpad/pull/1" });
  const [args] = pulls();
  expect(args[args.indexOf("--title") + 1]).toMatch(/^fix: Cannot read/);
  const [remote, branch] = [path.join(remotes, "jpark9013/launchpad.git"), args[args.indexOf("--head") + 1]];
  expect(sh(remote, "show", `${branch}:app.js`)).toBe("ok\n");
  expect(sh(remote, "show", "main:app.js")).toBe("undefined.x\n"); // merging is the person's

  // It isn't one of the person's apps, though its run can be seen.
  const state = (await call("GET", "/api/state")).json;
  expect(state.repos).toEqual([]);
  expect(state.fix).toBe("https://github.com/jpark9013/launchpad/pull/1");
  expect((await call("POST", "/api/runs", { mode: "ship", repoId: run.repoId, prompt: "" })).json.error).toMatch(/pull request/);

  // The same fault again doesn't pay for a second look.
  const spent = app.services.seen.models.length;
  await crash("Cannot read properties of undefined (reading 'x') in run 1111111");
  await new Promise((r) => setTimeout(r, 4000)); // longer than what counts as a day here
  expect(app.services.seen.models).toHaveLength(spent);
  writeFileSync(path.join(remotes, "merged"), "");
  await until(async () => (await list())[0].work?.state === "merged");
  expect((await call("GET", "/api/state")).json.fix).toBeNull();
});

test("a fix that changes what GitHub runs is never sent", { timeout: patient(120_000) }, async () => {
  let n = 0;
  app.script = () => (n++ ? { text: "Done." } : { calls: [{ name: "write_file", input: { path: "app.js", content: "ok\n" } }, { name: "write_file", input: { path: ".github/workflows/x.yml", content: "on: push\n" } }] });
  await crash("Something else is not a function");
  const work = await until(async () => (await list()).find((f) => f.what.startsWith("Something else"))?.work);
  const run = await until(async () => {
    const r = (await call("GET", `/api/runs/${work.run}`)).json.run as Run;
    return r.state !== "running" && r;
  });
  expect(run.error).toMatch(/decides what GitHub runs/);
  expect(pulls()).toHaveLength(1);
});
