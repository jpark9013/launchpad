import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { expect, test } from "vitest";
import type { Repo } from "../server/types.ts";
import { cloudFiles } from "../server/watcher.ts";
import { launch } from "./harness.ts";
import { gitRepo, patient, tmp } from "./helpers.ts";

const app = launch({ LAUNCHPAD_TICK: "400" });
const { call, remotes, runTo } = app;

test("what GitHub runs opens one issue per problem, and closes it when the app works again", { timeout: patient(120_000) }, async () => {
  let state: "fine" | "broken" | "down" = "broken";
  const issues: { number: number; state: string; body: string; title: string; assignees: string[] }[] = [];
  const server = createServer(async (q, s) => {
    let raw = "";
    for await (const c of q) raw += c;
    const json = (v: unknown, code = 200) => s.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(v));
    if (q.url!.startsWith("/repos/me/launchpad-watch")) {
      if (q.headers.authorization !== "Bearer job-token") return json({}, 401);
      const number = Number(/issues\/(\d+)$/.exec(q.url!)?.[1]);
      if (q.method === "GET") return json(issues.filter((i) => i.state === "open"));
      if (q.method === "PATCH") return json(Object.assign(issues[number - 1], JSON.parse(raw)));
      if (q.url!.endsWith("/comments")) return json({}, 201);
      issues.push({ number: issues.length + 1, state: "open", ...JSON.parse(raw) });
      return json({}, 201);
    }
    if (state === "down") return json({}, 503);
    if (q.url === "/login") return json({ error: "no" }, state === "broken" ? 502 : 200);
    s.writeHead(200, { "content-type": "text/html" }).end(`<title>x</title><button onclick="fetch('/login',{method:'POST'})">Sign in</button>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const dir = tmp();
  for (const [name, text] of Object.entries(cloudFiles([{ id: "a1", name: "Shop", url: base }]))) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  symlinkSync(path.resolve("node_modules"), path.join(dir, "node_modules"), "junction");
  const look = (full: boolean) => new Promise<void>((done, failed) => execFile(process.execPath, ["watch.mjs"], { cwd: dir, env: { ...process.env, GITHUB_API_URL: base, GITHUB_REPOSITORY: "me/launchpad-watch", GITHUB_REPOSITORY_OWNER: "me", GITHUB_TOKEN: "job-token", FULL: String(full), PAUSE: "50" } }, (e, _, err) => (e ? failed(new Error(err)) : done())));
  const open = () => issues.filter((i) => i.state === "open").map((i) => i.title);

  await look(true);
  await look(true);
  expect(open()).toEqual(["Something in Shop doesn't work"]);
  expect(issues[0].body).toMatch(/Sign in[\s\S]*error 502/);
  expect(issues[0].assignees).toEqual(["me"]);
  state = "down";
  await look(false);
  expect(open()).toEqual(["Something in Shop doesn't work", "Shop is down"]);
  state = "fine";
  await look(false);
  expect(open()).toEqual(["Something in Shop doesn't work"]); // only the browser can tell
  await look(true);
  expect(open()).toEqual([]);
  // Off the list, nothing is left to fix.
  state = "down";
  await look(false);
  writeFileSync(path.join(dir, "apps.json"), "[]");
  await look(false);
  expect(open()).toEqual([]);
  server.close();
});

test("the browser it installs is the one Launchpad uses, and its schedule gives it nothing but issues", () => {
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8")).packages["node_modules/playwright-core"];
  const { version, resolved, integrity } = lock;
  expect(JSON.parse(readFileSync("server/watch/browser.json", "utf8"))).toEqual({ version, resolved, integrity });
  const files = cloudFiles([]);
  expect(files["package.json"]).toContain(`"playwright-core": "${version}"`);
  const flow = files[".github/workflows/watch.yml"];
  expect(/permissions:\n([\s\S]*?)concurrency/.exec(flow)![1].trim().split(/\n\s*/)).toEqual(["contents: read", "issues: write"]);
  for (const [, ref] of flow.matchAll(/uses: \S+@(\S+)/g)) expect(ref).toMatch(/^[0-9a-f]{40}$/);
});

test("turning it on makes a private repo without keys, and what it finds is looked at at once", { timeout: patient(90_000) }, async () => {
  expect((await call("PUT", "/api/cloud", { on: true })).json.error).toMatch(/no live app/);
  const key = "FlyV1 fm2_" + "x".repeat(60);
  await call("PUT", "/api/connections/fly", { key });
  const dir = gitRepo({ "package.json": JSON.stringify({ scripts: { start: "node index.js" }, dependencies: { express: "5" } }), "index.js": "// one\n" });
  const { id } = (await call("POST", "/api/repos", { paths: [dir] })).json.repos[0];
  expect((await runTo({ mode: "ship", repoId: id, prompt: "" })).run.error).toBeNull();
  expect((await call("PUT", "/api/cloud", { on: true })).json).toMatchObject({ on: true, url: "https://github.com/tester/launchpad-watch", apps: 1 });
  expect(readFileSync(path.join(remotes, "created"), "utf8")).toMatch(/tester\/launchpad-watch --private/);
  const there = (file: string) => execFileSync("git", ["show", `main:${file}`], { cwd: path.join(remotes, "tester/launchpad-watch.git"), encoding: "utf8" });
  expect(JSON.parse(there("apps.json"))).toEqual([{ id, name: path.basename(dir), url: `http://127.0.0.1:${app.services.port}` }]);
  for (const f of Object.keys(cloudFiles([]))) expect(there(f)).not.toMatch(new RegExp(`fm2_|${app.token}`));
  expect(readFileSync(path.join(remotes, "changed"), "utf8")).toContain("workflow run watch.yml --repo tester/launchpad-watch");

  const tried = async () => ((await call("GET", `/api/repos/${id}`)).json.repo as Repo).tried!.at;
  const until = async (ok: () => Promise<boolean>) => { for (let i = 0; i < 150; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error("It never happened."); };
  const before = await tried();
  writeFileSync(path.join(remotes, "issues"), JSON.stringify([{ number: 1, body: `Broken\n\n<!-- launchpad ${id} broken -->` }]));
  await until(async () => (await tried()) > before);

  await call("PATCH", `/api/repos/${id}`, { name: "Renamed" });
  await until(async () => JSON.parse(there("apps.json"))[0].name === "Renamed");
  expect((await call("PUT", "/api/cloud", { on: false })).json.on).toBe(false);
  expect(readFileSync(path.join(remotes, "changed"), "utf8")).toContain("workflow disable watch.yml");
  expect(existsSync(path.join(remotes, "tester/launchpad-watch.git"))).toBe(true);
});
