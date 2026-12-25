import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import type { Run } from "../server/types.ts";
import { launch } from "./harness.ts";
import { gitRepo, slash } from "./helpers.ts";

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
  expect(run.error).toMatch(/No AI provider is connected/);
});

test("one prompt becomes a checked, private, deployed app with its own database", { timeout: 240_000 }, async () => {
  for (const s of ["claude", "vercel", "neon"]) expect((await call("PUT", `/api/connections/${s}`, { key: `fake-${s}-key-0123456789` })).status).toBe(200);
  app.plan = { name: 'Shared "List"', slug: "shared-list", description: "A list we share.", backend: true, access: "invite", secrets: [{ name: "WEATHER_KEY", why: "forecasts" }], brief: ["Items can be checked off"], level: 3, size: 3, parts: 1 };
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
  expect(stages).toEqual(["plan", "scaffold", "build", "check", "build", "check", "commit", "hosting", "deploy", "live"]);
  const tools = events.flatMap((e) => (e.type === "tool" ? [e.data] : []));
  expect(tools.find((t) => t.detail.includes("auth.json"))!.output).toMatch(/Operation not permitted|Permission denied|No such file/);
  expect(tools.find((t) => t.detail.includes("passwd"))!.ok).toBe(false);

  const dir = path.join(parent, "shared-list");
  expect(readFileSync(path.join(dir, "app/layout.tsx"), "utf8")).toContain('title: "Shared List"');
  expect(readFileSync(path.join(remotes, "created"), "utf8")).toMatch(/tester\/shared-list --private/);
  const pushed = execFileSync("git", ["ls-tree", "-r", "--name-only", "main"], { cwd: path.join(remotes, "tester/shared-list.git"), encoding: "utf8" });
  expect(pushed).toContain("app/page.tsx");
  expect(pushed).not.toMatch(/node_modules|\.data|\.next/);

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

test("a follow-up edit ships itself, survives a failed Vercel build, and can be undone", { timeout: 240_000 }, async () => {
  const repo = (await call("GET", "/api/state")).json.repos[0];
  const dir = repo.path;
  let step = 0;
  app.script = ({ body }) => {
    const sent = JSON.stringify(body.messages);
    step++;
    if (sent.includes("build on Vercel fails")) return step === 3 ? { calls: [{ name: "write_file", input: { path: "public/fix.txt", content: "fix" } }] } : { text: "Fixed the build." };
    return step === 1 ? { calls: [{ name: "write_file", input: { path: "public/note.txt", content: "hello" } }] } : { text: "Added a note." };
  };
  app.services.failNextBuilds(1);
  const { run, events } = await runTo({ mode: "edit", repoId: repo.id, prompt: "add a note" });
  expect(run.error).toBeNull();
  expect(events.some((e) => e.type === "notice" && /Vercel's build failed/.test(e.data.text))).toBe(true);
  expect(execFileSync("git", ["log", "--format=%s", "-3"], { cwd: dir, encoding: "utf8" })).toBe("Fix the Vercel build\nadd a note\nBuild Shared \"List\"\n");
  const diff = (await call("GET", `/api/runs/${run.id}/diff`)).json.diff;
  expect(diff).toContain("+hello");
  const undone = (await call("POST", `/api/runs/${run.id}/undo`)).json;
  expect(undone.files).toContain("public/note.txt");
  expect(existsSync(path.join(dir, "public/note.txt"))).toBe(false);
  await (await fetch(`${base}/api/runs/${undone.run.id}/events`, { headers: { cookie: `launchpad=${app.token}` } })).text();
  expect(execFileSync("git", ["log", "--format=%s", "-1"], { cwd: dir, encoding: "utf8" })).toBe("Undo: add a note\n");
});

test("a provider that fails hands over to another; OpenAI and Gemini tool loops work", { timeout: 60_000 }, async () => {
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

test("asking is read-only, and stop works", { timeout: 60_000 }, async () => {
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
  for (let i = 0; i < 40; i++) {
    if ((await call("GET", `/api/runs/${run.id}`)).json.run.state !== "running") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  expect((await call("GET", `/api/runs/${run.id}`)).json.run.state).toBe("cancelled");
});
