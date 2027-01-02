import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import type { Run } from "../server/types.ts";
import { launch } from "./harness.ts";
import { gitRepo, put, slash, patient } from "./helpers.ts";

const app = launch();
const { base, call, parent, remotes, runTo } = app;

test("the API refuses anyone without the cookie, the header or the right host", async () => {
  expect((await fetch(`${base}/api/state`)).status).toBe(401);
  expect((await call("GET", "/api/state", undefined, { cookie: "launchpad=wrong" })).status).toBe(401);
  expect((await call("GET", "/api/state", undefined, { origin: "http://localhost:3000" })).status).toBe(403);
  expect((await call("POST", "/api/runs", {}, { "x-launchpad": "" })).status).toBe(403);
  // fetch() won't send a false host, which is what DNS rebinding looks like.
  expect(await new Promise((r) => request(`${base}/api/state`, { headers: { host: "evil.example" } }, (res) => (res.resume(), r(res.statusCode))).end())).toBe(421);
  expect((await call("GET", "/api/state")).status).toBe(200);
});

test("nothing connected: a clear message instead of a crash", async () => {
  const { run } = await runTo({ mode: "create", prompt: "a timer" });
  expect(run.state).toBe("failed");
  expect(run.error).toMatch(/No AI is connected/);
});

test("one prompt becomes a checked, private, deployed app with its own database", { timeout: patient(240_000) }, async () => {
  for (const s of ["claude", "vercel", "neon"]) expect((await call("PUT", `/api/connections/${s}`, { key: `fake-${s}-key-0123456789` })).status).toBe(200);
  app.plan = { name: 'Shared "List"', slug: "shared-list", description: "A list we share.", kind: "web", backend: true, access: "invite", secrets: [{ name: "WEATHER_KEY", why: "forecasts" }], brief: ["Items can be checked off"], level: 3, size: 3, parts: 1 };
  const page = (type: string) => `import { requireUser } from "@/lib/auth";\nexport const dynamic = "force-dynamic";\nexport default async function Home() {\n  const user = await requireUser();\n  const n: ${type} = 1;\n  return <main>{user.name} {n}</main>;\n}\n`;
  app.script = ({ n }) =>
    [
      { text: "Building.", calls: [{ name: "write_file", input: { path: "app/page.tsx", content: page("string") } }, { name: "run_command", input: { command: `cat ${slash(homedir())}/.codex/auth.json; cat ../*/private; echo done` } }, { name: "read_file", input: { path: "../../etc/passwd" } }] },
      { text: "Finished, I think." }, // the type error makes the check fail
      { calls: [{ name: "edit_file", input: { path: "app/page.tsx", old_text: "n: string", new_text: "n: number" } }] },
      { text: "The list works." },
    ][n] ?? { text: "Extra." };
  const { run, events } = await runTo({ mode: "create", prompt: "a shared list" });
  expect(run.error).toBeNull();
  expect(run.state).toBe("succeeded");
  expect(run.summary).toBe("The list works.");
  expect(run.url).toBe(`http://127.0.0.1:${app.services.port}`);
  expect(run.needs).toEqual(["secrets"]);
  expect(run.cost).toBeGreaterThan(0);

  const stages = events.flatMap((e) => (e.type === "stage" ? [e.data.stage] : []));
  expect(stages).toEqual(["plan", "scaffold", "build", "check", "build", "check", "commit", "hosting", "deploy", "live", "live"]);
  const tools = events.flatMap((e) => (e.type === "tool" ? [e.data] : []));
  expect(tools.find((t) => t.detail.includes("auth.json"))!.output).toMatch(/Operation not permitted|Permission denied|No such file/);
  expect(tools.find((t) => t.detail.includes("passwd"))!.ok).toBe(false);

  const dir = path.join(parent, "shared-list");
  expect(readFileSync(path.join(dir, "app/layout.tsx"), "utf8")).toContain('title: "Shared List"');
  expect(readFileSync(path.join(remotes, "created"), "utf8")).toMatch(/tester\/shared-list --private/);
  const pushed = execFileSync("git", ["ls-tree", "-r", "--name-only", "main"], { cwd: path.join(remotes, "tester/shared-list.git"), encoding: "utf8" });
  expect(pushed).toContain("app/page.tsx");
  expect(pushed).not.toMatch(/node_modules|\.data|\.next|ai-connect|lib\/ai|api\/ai/);

  const { env } = app.services.seen;
  expect(Object.keys(env).sort()).toEqual(["ACCESS_MODE", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "DATABASE_URL", "DATABASE_URL_UNPOOLED", "INVITE_CODE"]);
  expect(env.DATABASE_URL).toContain("ep-x-pooler.neon.tech");
  expect(app.services.seen.envTargets.every(([, type, target]) => type === "sensitive" && target.join() === "production")).toBe(true);
  // No secret reached the uploaded files, the model, or the event log.
  const secrets = [env.DATABASE_URL, env.BETTER_AUTH_SECRET, env.INVITE_CODE, "fake-vercel-key", "fake-neon-key"];
  const modelTraffic = JSON.stringify(app.services.seen.requests.filter((r) => r.path.startsWith("/anthropic")));
  for (const s of secrets) {
    expect([...app.services.seen.uploads.values()].some((f) => f.includes(s))).toBe(false);
    expect(modelTraffic).not.toContain(s);
    expect(JSON.stringify(events)).not.toContain(s);
  }
  const repoId = run.repoId!;
  const share = (await call("GET", `/api/repos/${repoId}/share`)).json;
  expect(share.url).toBe(`${run.url}/sign-up#code=${env.INVITE_CODE}`);
  expect(share.qr).toMatch(/^data:image\/png/);
  expect(JSON.stringify((await call("GET", `/api/repos/${repoId}`)).json)).not.toContain(env.INVITE_CODE);
});

test("a follow-up edit ships itself, survives a failed Vercel build, and can be undone", { timeout: patient(240_000) }, async () => {
  const repo = (await call("GET", "/api/state")).json.repos[0];
  const dir = repo.path;
  let step = 0;
  app.script = ({ body }) => {
    const sent = JSON.stringify(body.messages);
    step++;
    if (sent.includes("deployed to Vercel and doesn't work there")) return step === 3 ? { calls: [{ name: "write_file", input: { path: "public/fix.txt", content: "fix" } }] } : { text: "Fixed the build." };
    return step === 1 ? { calls: [{ name: "write_file", input: { path: "public/note.txt", content: "hello" } }] } : { text: "Added a note." };
  };
  app.services.failNextBuilds(1);
  const { run, events } = await runTo({ mode: "edit", repoId: repo.id, prompt: "add a note" });
  expect(run.error).toBeNull();
  expect(events.some((e) => e.type === "notice" && /Working out what went wrong/.test(e.data.text))).toBe(true);
  expect(execFileSync("git", ["log", "--format=%s", "-3"], { cwd: dir, encoding: "utf8" })).toBe("Fix the Vercel deploy\nadd a note\nBuild Shared \"List\"\n");
  const diff = (await call("GET", `/api/runs/${run.id}/diff`)).json.diff;
  expect(diff).toContain("+hello");
  const undone = (await call("POST", `/api/runs/${run.id}/undo`)).json;
  expect(undone.files).toContain("public/note.txt");
  expect(existsSync(path.join(dir, "public/note.txt"))).toBe(false);
  await (await fetch(`${base}/api/runs/${undone.run.id}/events`, { headers: { cookie: `launchpad=${app.token}` } })).text();
  expect(execFileSync("git", ["log", "--format=%s", "-1"], { cwd: dir, encoding: "utf8" })).toBe("Undo: add a note\n");
});

test("AI on the owner's account goes back to be fixed, can't be saved as a secret, and never goes online", { timeout: patient(240_000) }, async () => {
  const repo = (await call("GET", "/api/state")).json.repos[0];
  for (const [name, value] of [["OPENAI_API_KEY", "anything"], ["MY_KEY", "sk-ant-" + "a".repeat(30)]]) expect((await call("PUT", `/api/repos/${repo.id}/secrets/${name}`, { value })).json.error).toMatch(/AI key of yours/);
  let step = 0;
  const told: string[] = [];
  app.script = ({ body }) => {
    told.push(JSON.stringify(body.messages.at(-1)));
    return [
      { calls: [{ name: "write_file", input: { path: "lib/helper.ts", content: "export const key = process.env.ANTHROPIC_API_KEY;\n" } }, { name: "write_file", input: { path: "lib/ai.ts", content: "export const broken = 1;\n" } }] },
      { text: "Added a helper." },
      { calls: [{ name: "write_file", input: { path: "lib/helper.ts", content: 'export { aiText } from "./ai";\n' } }] },
      { text: "It uses the visitor's account." },
    ][step++] ?? { text: "Extra." };
  };
  const { run } = await runTo({ mode: "edit", repoId: repo.id, prompt: "add an AI helper" });
  expect(run.error).toBeNull();
  expect(told[2]).toContain("lib/helper.ts:1 (ANTHROPIC_API_KEY)");
  // Nobody, the owner included, gets the secret that opens visitors' keys.
  expect((await call("GET", `/api/repos/${repo.id}`)).json.secrets).not.toContain("AI_COOKIE_SECRET");
  expect((await call("PUT", `/api/repos/${repo.id}/secrets/AI_COOKIE_SECRET`, { value: "mine" })).json.error).toMatch(/nobody can choose it/);
  // The sign-in itself was put back.
  expect(readFileSync(path.join(repo.path, "lib/ai.ts"), "utf8")).toContain("openrouter.ai");

  // By hand, past every model: still refused, before anything is pushed or uploaded.
  const deploys = app.services.seen.deploys.length;
  put(repo.path, { "lib/mine.ts": 'import OpenAI from "openai";\nexport const c = new OpenAI();\n' });
  const shipped = await runTo({ mode: "ship", repoId: repo.id, prompt: "" });
  expect(shipped.run.error).toMatch(/breaks the AI rule: lib\/mine\.ts:2/);
  expect(app.services.seen.deploys).toHaveLength(deploys);
  expect(execFileSync("git", ["ls-tree", "-r", "--name-only", "main"], { cwd: path.join(remotes, "tester/shared-list.git"), encoding: "utf8" })).not.toContain("lib/mine.ts");
  rmSync(path.join(repo.path, "lib/mine.ts"));
});

test("the preview says when a site can't be shown", async () => {
  const { id, liveUrl } = (await call("GET", "/api/state")).json.repos[0];
  const look = async () => (await call("GET", `/api/repos/${id}/preview`)).json;
  expect(await look()).toEqual({ url: liveUrl, page: true, allowed: true });
  app.services.seen.siteHeaders["x-frame-options"] = "DENY";
  expect((await look()).allowed).toBe(false);
  app.services.seen.siteHeaders = { "content-type": "application/json" };
  expect((await look()).page).toBe(false);
  app.services.seen.siteHeaders = { "content-type": "text/html" };
});

test("an app can be paused, resumed and removed everywhere, and removal has to be confirmed", { timeout: patient(60_000) }, async () => {
  const { id, name, path: dir } = (await call("GET", "/api/state")).json.repos[0];
  const all = ["github", "vercel", "neon"];
  const change = async (action: string, services: string[], confirm?: string) => (await call("POST", `/api/repos/${id}/services`, { action, services, confirm })).json;
  const { seen } = app.services;
  expect((await change("pause", all)).repo.paused).toEqual(["vercel", "neon", "github"]);
  expect(seen.power).toEqual(["vercel pause", "neon off"]);
  expect((await call("POST", "/api/runs", { mode: "ship", repoId: id, prompt: "" })).json.error).toMatch(/is paused/);
  expect((await change("resume", all)).repo.paused).toEqual([]);
  // The database is back before the site that needs it.
  expect(seen.power.slice(2)).toEqual(["neon on", "vercel unpause"]);
  expect(readFileSync(path.join(remotes, "changed"), "utf8")).toMatch(/repo archive tester\/shared-list --yes\n[^]*repo unarchive tester\/shared-list --yes/);

  expect((await change("remove", all)).error).toMatch(/confirmation/);
  expect((await change("remove", all, "something else")).error).toMatch(/confirmation/);
  expect(seen.gone).toEqual([]);

  writeFileSync(path.join(remotes, "no-delete"), "");
  const partly = await change("remove", all, name);
  expect(seen.gone).toEqual(["vercel", "neon"]);
  expect(partly.failed).toEqual([{ service: "github", error: expect.stringContaining("https://github.com/tester/shared-list/settings") }]);
  expect(partly.repo).toMatchObject({ vercelProjectId: null, neonProjectId: null, liveUrl: null, github: "tester/shared-list" });
  expect((await call("GET", `/api/repos/${id}`)).json.secrets).not.toContain("DATABASE_URL");

  rmSync(path.join(remotes, "no-delete"));
  expect(await change("remove", ["github"], name)).toMatchObject({ failed: [], repo: { github: null } });
  expect(execFileSync("git", ["remote"], { cwd: dir, encoding: "utf8" })).toBe("");
  expect(existsSync(path.join(dir, "app/page.tsx"))).toBe(true);
});

test("a provider that fails hands over to another; OpenAI and Gemini tool loops work", { timeout: patient(60_000) }, async () => {
  const dir = gitRepo({ "a.txt": "one\n" });
  const { repos } = (await call("POST", "/api/repos", { paths: [dir] })).json;
  for (const s of ["openai", "gemini"]) expect((await call("PUT", `/api/connections/${s}`, { key: `fake-${s}-key-0123456789` })).json.error).toBeUndefined();
  for (const [provider, model] of [["openai", "gpt-6.2-sol"], ["gemini", "gemini-4-neon"]]) {
    app.script = ({ body }) => (JSON.stringify(body).includes("Replaced 1") || JSON.stringify(body).includes("isn't in the file") ? { text: `Edited by ${provider}.` } : { calls: [{ name: "edit_file", input: { path: "a.txt", old_text: "one", new_text: `one ${provider}` } }] });
    const { run } = await runTo({ mode: "edit", repoId: repos[0].id, prompt: "edit it", manual: { provider, model } });
    expect(run.error).toBeNull();
    expect(run.summary).toBe(`Edited by ${provider}.`);
    expect(readFileSync(path.join(dir, "a.txt"), "utf8")).toContain(provider);
  }
  // Imported repos wait for the person: nothing is committed.
  expect(execFileSync("git", ["log", "--format=%s"], { cwd: dir, encoding: "utf8" })).toBe("first\n");

  app.script = ({ provider }) => (provider === "claude" ? { error: 401 } : { text: "Rescued." });
  let run: Run;
  let tries = 0;
  do {
    ({ run } = await runTo({ mode: "edit", repoId: repos[0].id, prompt: "a tricky concurrency refactor of the whole sync algorithm", priority: ["quality", "balanced", "fast", "cheap"][tries] }));
  } while (!app.services.seen.models.at(-2)?.startsWith("claude") && ++tries < 4);
  expect(run.state).toBe("succeeded");
  expect(run.summary).toBe("Rescued.");
});

test("asking is read-only, and stop works", { timeout: patient(60_000) }, async () => {
  const repo = (await call("GET", "/api/state")).json.repos.find((r: { origin: string }) => r.origin === "imported");
  app.script = ({ body }) => (JSON.stringify(body).includes("There is no tool called") ? { text: "It says one." } : { calls: [{ name: "write_file", input: { path: "z.txt", content: "z" } }] });
  const asked = await runTo({ mode: "ask", repoId: repo.id, prompt: "what is a.txt?" });
  expect(asked.run.summary).toBe("It says one.");
  expect(existsSync(path.join(repo.path, "z.txt"))).toBe(false);

  app.script = () => ({ calls: [{ name: "run_command", input: { command: "sleep 60" } }] });
  const { run } = (await call("POST", "/api/runs", { mode: "edit", repoId: repo.id, prompt: "wait" })).json;
  expect((await call("POST", "/api/runs", { mode: "edit", repoId: repo.id, prompt: "again" })).json.error).toMatch(/already has a run/);
  await new Promise((r) => setTimeout(r, 1500));
  await call("POST", `/api/runs/${run.id}/stop`);
  for (let i = 0; i < patient(40); i++) {
    if ((await call("GET", `/api/runs/${run.id}`)).json.run.state !== "running") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  expect((await call("GET", `/api/runs/${run.id}`)).json.run.state).toBe("cancelled");
});

test("a browser extension is built, checked and kept on GitHub, and nothing is hosted", { timeout: patient(120_000) }, async () => {
  app.plan = { name: "Page Dimmer", slug: "page-dimmer", description: "Dims a page.", kind: "extension", backend: true, access: "open", secrets: [{ name: "STORE_TOKEN", why: "no" }], brief: [], level: 2, size: 2, parts: 1 };
  const manifest = (js: string) => JSON.stringify({ manifest_version: 3, name: "Page Dimmer", description: "Dims a page.", version: "1.0", icons: { 16: "icon.png" }, background: { service_worker: js } });
  const write = (file: string, content: string) => ({ name: "write_file", input: { path: file, content } });
  let n = 0;
  app.script = () =>
    [
      { calls: [write("manifest.json", manifest("gone.js")), write("background.js", "export {};\n"), write("icon.png", "x"), write("README.md", "# Page Dimmer\n\n## Install\n\n1. Load this folder.\n\n## Use\n\nPress it.\n")] },
      { text: "Done, I think." }, // the manifest names a file that isn't there
      { calls: [write("manifest.json", manifest("background.js")), write("scripts/check.mjs", "process.exit(0);\n")] },
      { text: "It dims." },
    ][n++] ?? { text: "Extra." };
  const before = app.services.seen.uploads.size;
  const { run, events } = await runTo({ mode: "create", prompt: "a browser extension that dims pages" });
  expect([run.error, run.state, run.services, run.needs, run.url]).toEqual([null, "succeeded", ["github"], ["manual-host"], null]);
  expect(events.flatMap((e) => (e.type === "stage" ? [e.data.stage] : []))).toEqual(["plan", "scaffold", "build", "check", "build", "check", "commit"]);
  const { repo } = (await call("GET", `/api/repos/${run.repoId}`)).json;
  expect(repo).toMatchObject({ form: "extension", template: null, access: null, neededSecrets: [], github: "tester/page-dimmer", liveUrl: null });
  expect(app.services.seen.uploads.size).toBe(before);
  const pushed = (f: string) => execFileSync("git", ["show", `main:${f}`], { cwd: path.join(remotes, "tester/page-dimmer.git"), encoding: "utf8" });
  expect(pushed("scripts/check.mjs")).toContain("CHECK PASSED");
  expect(pushed("AGENTS.md")).toMatch(/Manifest V3/);
  expect((await call("GET", `/api/repos/${run.repoId}/readme`)).json.text).toContain("Load this folder.");
});

test("a small change isn't sized by a model, and goes straight to the likely lines with a short brief", async () => {
  const dir = gitRepo({ "index.html": "<h1>Welcome to the harbour</h1>\n", "AGENTS.md": "Keep it plain.\n" });
  const { id } = (await call("POST", "/api/repos", { paths: [dir] })).json.repos[0];
  const ask = async (prompt: string) => {
    const from = app.services.seen.requests.length;
    const seen: string[] = [];
    app.script = ({ body }) => (seen.push(JSON.stringify(body)), { text: "Done." });
    app.plan = { level: 3, size: 3, parts: 1 };
    const { run } = await runTo({ mode: "edit", repoId: id, prompt });
    expect(run.error).toBeNull();
    return { first: seen[0], sized: app.services.seen.requests.slice(from).filter((r) => JSON.stringify(r).includes("Rate this change request")).length };
  };
  const small = await ask('change the heading text "Welcome to the harbour" to "Hello"');
  expect(small.sized).toBe(0);
  expect(small.first).toContain("This is a small change");
  expect(small.first).toMatch(/<places>[\s\S]*index\.html[\s\S]*1: <h1>Welcome to the harbour/);
  expect(small.first).not.toContain("skills/game-3d");
  // The next one is larger, so it doesn't go on from a conversation that was told to keep it small.
  const large = await ask("add a page with the tides for the week");
  expect(large.sized).toBe(1);
  expect(large.first).toContain("skills/game-3d");
  expect(large.first).not.toContain("This is a small change");
});
