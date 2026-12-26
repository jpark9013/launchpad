import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import type { Repo, Run } from "../server/types.ts";
import { launch } from "./harness.ts";
import { gitRepo, patient, sh } from "./helpers.ts";

const app = launch({ LAUNCHPAD_TICK: "400" });
const { base, call, remotes, runTo } = app;
const image = (n: number) => `registry.fly.io/app:${n}`;
const asked = () => app.services.seen.requests.filter((r) => /messages/.test(r.path) && r.body.stream);
const page = async (id: string) => (await call("GET", `/api/repos/${id}`)).json as { repo: Repo; runs: Run[] };
const deploys = () => readFileSync(path.join(remotes, "fly-deploys"), "utf8").trim().split("\n").map((l) => (JSON.parse(l) as { args: string[] }).args);
const back = async (id: string, ref?: string) => {
  const { run, error } = (await call("POST", `/api/repos/${id}/back`, { ref })).json;
  expect(error).toBeUndefined();
  await (await fetch(`${base}/api/runs/${run.id}/events`, { headers: { cookie: `launchpad=${app.token}` } })).text();
  return (await call("GET", `/api/runs/${run.id}`)).json.run as Run;
};
/** What visitors get depends on the image that's online. */
const site = (answer: (image: string) => Record<string, [number, string]>) => {
  app.services.seen.site = new Proxy({}, { get: (_, p: string) => answer(app.services.seen.fly.image() ?? "")[p] }) as Record<string, [number, string]>;
};
const button = (...names: string[]) => `<!doctype html><title>x</title>${names.map((n) => `<button onclick="fetch('/api/${n}',{method:'POST'})">${n}</button>`).join("")}`;
const commit = (dir: string, text: string) => (writeFileSync(path.join(dir, "index.js"), text), sh(dir, "commit", "-qam", text));

let id = "";
let dir = "";

test("one click puts the version before back online without building, code included, and another goes forward", { timeout: patient(90_000) }, async () => {
  await call("PUT", "/api/connections/claude", { key: "fake-claude-key-0123456789" });
  await call("PUT", "/api/connections/fly", { key: "FlyV1 fm2_" + "x".repeat(60) });
  dir = gitRepo({ "package.json": JSON.stringify({ scripts: { start: "node index.js" }, dependencies: { express: "5" } }), "index.js": "// one\n" });
  id = (await call("POST", "/api/repos", { paths: [dir] })).json.repos[0].id;
  expect((await call("POST", `/api/repos/${id}/back`, {})).json.error).toMatch(/no earlier version/);
  await runTo({ mode: "ship", repoId: id, prompt: "" });
  commit(dir, "// two\n");
  await runTo({ mode: "ship", repoId: id, prompt: "" });
  expect((await page(id)).repo.lives!.map((l) => l.ref)).toEqual([image(2), image(1)]);

  const run = await back(id);
  expect(run).toMatchObject({ state: "succeeded", error: null });
  expect(run.summary).toMatch(/back online.*folder matches it.*Data the app saved isn't changed/);
  expect(deploys().at(-1)).toEqual(expect.arrayContaining(["--image", image(1)]));
  expect(readFileSync(path.join(dir, "index.js"), "utf8").trim()).toBe("// one"); // git on Windows writes its own line endings
  const { repo } = await page(id);
  expect(repo.lives!.map((l) => l.ref)).toEqual([image(1), image(2)]);
  expect(repo.shipped).toBe(sh(dir, "rev-parse", "HEAD").trim());

  // Work in progress is left alone.
  writeFileSync(path.join(dir, "index.js"), "// mine\n");
  expect((await back(id, image(2))).summary).toMatch(/left the folder alone because it has changes/);
  expect(readFileSync(path.join(dir, "index.js"), "utf8")).toBe("// mine\n");
  expect((await page(id)).repo.lives![0].ref).toBe(image(2));
  sh(dir, "checkout", "-q", ".");
  expect(asked()).toEqual([]);
});

test("a ship that takes the app down is replaced by the version that worked, and the work stays", { timeout: patient(90_000) }, async () => {
  site((i) => ({ "/": i === image(2) ? [200, "<p>fine</p>"] : [500, "down"] }));
  app.script = () => ({ text: "Nothing in this repo causes it." });
  commit(dir, "// broken\n");
  const { run, events } = await runTo({ mode: "ship", repoId: id, prompt: "" });
  expect(run.error).toMatch(/500/);
  expect(run.summary).toMatch(/back online.*folder still has the newer work/);
  expect(events.some((e) => e.type === "notice" && /Visitors can't use it now/.test(e.data.text))).toBe(true);
  expect(app.services.seen.fly.image()).toBe(image(2));
  expect(readFileSync(path.join(dir, "index.js"), "utf8")).toBe("// broken\n");
  expect((await page(id)).repo.lives![0].ref).toBe(image(2));
});

test("an unattended fix that breaks something else is taken back, code included, and isn't tried again", { timeout: patient(120_000) }, async () => {
  site(() => ({ "/": [200, "<p>fine</p>"] }));
  await runTo({ mode: "ship", repoId: id, prompt: "" });
  const good = app.services.seen.fly.image()!;
  await call("POST", `/api/repos/${id}/refresh`);
  let step = 0;
  app.script = () => (step++ % 2 ? { text: "Fixed." } : { calls: [{ name: "write_file", input: { path: "fix.js", content: `// ${step}\n` } }] });
  site((i) => ({ "/": [200, i === good ? button("login") : button("login", "save")], "/api/login": [i === good ? 502 : 200, "{}"], "/api/save": [500, "{}"] }));
  let run: Run | undefined;
  for (let i = 0; i < 300 && !run; i++) {
    run = (await page(id)).runs.find((r) => r.auto === "debug" && r.state !== "running");
    await new Promise((r) => setTimeout(r, 200));
  }
  expect(run!.summary).toMatch(/back online.*folder matches it/);
  expect(app.services.seen.fly.image()).toBe(good);
  expect(sh(dir, "ls-files")).not.toContain("fix.js");
  const before = step;
  const { at, faults } = (await page(id)).repo.tried!;
  expect(faults).toHaveLength(1);
  for (let i = 0; i < 100 && (await page(id)).repo.tried!.at <= at + 1500; i++) await new Promise((r) => setTimeout(r, 200));
  expect(step).toBe(before);
  expect((await page(id)).runs.filter((r) => r.auto === "debug")).toHaveLength(1);
});

test("on Vercel an earlier build is promoted, one from before Launchpad kept a list too", { timeout: patient(60_000) }, async () => {
  app.services.seen.site = {};
  await call("PUT", "/api/connections/vercel", { key: "fake-vercel-key-0123456789" });
  const web = gitRepo({ "index.html": "one" });
  const repo = (await call("POST", "/api/repos", { paths: [web] })).json.repos[0];
  await call("PATCH", `/api/repos/${repo.id}`, { host: "vercel" });
  expect((await runTo({ mode: "ship", repoId: repo.id, prompt: "" })).run.error).toBeNull();
  writeFileSync(path.join(web, "index.html"), "two");
  sh(web, "commit", "-qam", "two");
  // Somebody deployed without Launchpad meanwhile: that's what's online, so that's what is kept.
  app.services.seen.deploys.push({ meta: { githubCommitSha: "f".repeat(40) } });
  app.services.seen.online = "dpl_2";
  expect((await runTo({ mode: "ship", repoId: repo.id, prompt: "" })).run.error).toBeNull();
  expect((await page(repo.id)).repo.lives!.map((l) => l.ref)).toEqual(["dpl_3", "dpl_2", "dpl_1"]);
  expect((await back(repo.id)).summary).toMatch(/left the folder alone because I don't know which code/);
  expect((await back(repo.id, "dpl_1")).error).toBeNull();
  expect(app.services.seen.promoted).toEqual(["dpl_2", "dpl_1"]);
  expect(readFileSync(path.join(web, "index.html"), "utf8")).toBe("one");
  expect((await call("POST", `/api/repos/${repo.id}/back`, { ref: "dpl_99" })).json.error).toMatch(/no earlier version/);
});
