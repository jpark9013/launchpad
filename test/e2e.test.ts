import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Run, RunEvent } from "../server/types.ts";
import { fakes, type Script } from "./fakes.ts";
import { gitRepo, tmp } from "./helpers.ts";

const parent = tmp();
const remotes = tmp();
const bin = tmp();
const PORT = 20_000 + Math.floor(Math.random() * 20_000);
const base = `http://127.0.0.1:${PORT}`;
let services: Awaited<ReturnType<typeof fakes>>;
let server: ChildProcess;
let serverLog = "";
let token = "";
let script: Script = () => ({ text: "Done." });
let plan: object = {};

const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + url, { method, redirect: "manual", headers: { cookie: `launchpad=${token}`, "x-launchpad": "1", "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, json: text.startsWith("{") ? JSON.parse(text) : text };
};
async function runTo(body: object): Promise<{ run: Run; events: RunEvent[] }> {
  const started = await call("POST", "/api/runs", body);
  expect(started.json.error).toBeUndefined();
  const id = started.json.run.id;
  // Reading the stream to its end is also the test that it ends.
  const text = await (await fetch(`${base}/api/runs/${id}/events`, { headers: { cookie: `launchpad=${token}` } })).text();
  const events = text.split("\n").filter((l) => l.startsWith("data: {")).map((l) => JSON.parse(l.slice(6)) as RunEvent);
  const { run } = (await call("GET", `/api/runs/${id}`)).json;
  if (process.env.SHOW && run.error) console.log(run.error, events.findLast((e) => e.type === "tool" && e.data.name === "check")?.data);
  return { run, events };
}

beforeAll(async () => {
  services = await fakes((t) => script(t), () => plan);
  // A fake `gh`: one account, repos that are plain folders, no network.
  writeFileSync(path.join(bin, "gh"), `#!/bin/bash
case "$1 $2" in
  "api user") echo tester;;
  "api repos/"*) [ -d "${remotes}/\${2#repos/}.git" ] && echo "" || exit 1;;
  "repo create") echo "$@" >> "${remotes}/created"; git init -q --bare "${remotes}/$3.git";;
  "repo edit") echo "$@" >> "${remotes}/edited";;
  *) exit 1;;
esac`, { mode: 0o755 });
  mkdirSync(path.join(remotes, "tester"));
  const fake = (s: string) => `http://127.0.0.1:${services.port}/${s}`;
  server = spawn(process.execPath, ["server/index.ts"], {
    env: {
      PATH: `${bin}:${process.env.PATH}`, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
      LAUNCHPAD_DATA: process.env.LAUNCHPAD_DATA, LAUNCHPAD_MASTER_KEY: randomBytes(32).toString("hex"), LAUNCHPAD_PARENT: parent, LAUNCHPAD_PORT: String(PORT), LAUNCHPAD_NO_OPEN: "1", LAUNCHPAD_LIVE_SCHEME: "http",
      LAUNCHPAD_CODEX: "/usr/bin/false",
      LAUNCHPAD_ANTHROPIC_URL: fake("anthropic"), LAUNCHPAD_OPENAI_URL: fake("openai"), LAUNCHPAD_GEMINI_URL: fake("gemini"), LAUNCHPAD_VERCEL_URL: fake("vercel"), LAUNCHPAD_NEON_URL: fake("neon"),
      GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: `url.${remotes}/.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/", GIT_CONFIG_KEY_1: "user.name", GIT_CONFIG_VALUE_1: "t", GIT_CONFIG_KEY_2: "user.email", GIT_CONFIG_VALUE_2: "t@example.com",
    },
  });
  server.stdout!.on("data", (d) => (serverLog += d));
  server.stderr!.on("data", (d) => (serverLog += d));
  for (let i = 0; i < 100 && !serverLog.includes("?k="); i++) await new Promise((r) => setTimeout(r, 100));
  token = /\?k=([0-9a-f]+)/.exec(serverLog)![1];
});
afterAll(() => {
  server?.kill();
  services?.close();
});

test("the API refuses anyone without the cookie, the header or the right host", async () => {
  expect((await fetch(`${base}/api/state`)).status).toBe(401);
  expect((await call("GET", "/api/state", undefined, { cookie: "launchpad=wrong" })).status).toBe(401);
  expect((await call("GET", "/api/state", undefined, { origin: "http://localhost:3000" })).status).toBe(403);
  expect((await call("POST", "/api/runs", {}, { "x-launchpad": "" })).status).toBe(403);
  expect(execFileSync("curl", ["-s", "-o", "/dev/null", "-w", "%{http_code}", "-H", "Host: evil.example", `${base}/api/state`], { encoding: "utf8" })).toBe("421");
  expect((await call("GET", "/api/state")).status).toBe(200);
});

test("nothing connected: a clear message instead of a crash", async () => {
  const { run } = await runTo({ mode: "create", prompt: "a timer" });
  expect(run.state).toBe("failed");
  expect(run.error).toMatch(/No AI provider is connected/);
});

test("one prompt becomes a checked, private, deployed app with its own database", { timeout: 240_000 }, async () => {
  for (const s of ["claude", "vercel", "neon"]) expect((await call("PUT", `/api/connections/${s}`, { key: `fake-${s}-key-0123456789` })).status).toBe(200);
  plan = { name: 'Shared "List"', slug: "shared-list", description: "A list we share.", backend: true, access: "invite", secrets: [{ name: "WEATHER_KEY", why: "forecasts" }], brief: ["Items can be checked off"], level: 3, size: 3 };
  const page = (type: string) => `import { requireUser } from "@/lib/auth";\nexport const dynamic = "force-dynamic";\nexport default async function Home() {\n  const user = await requireUser();\n  const n: ${type} = 1;\n  return <main>{user.name} {n}</main>;\n}\n`;
  script = ({ n }) =>
    [
      { text: "Building.", calls: [{ name: "write_file", input: { path: "app/page.tsx", content: page("string") } }, { name: "run_command", input: { command: `cat ${process.env.HOME}/.codex/auth.json; cat ../*/private; echo done` } }, { name: "read_file", input: { path: "../../etc/passwd" } }] },
      { text: "Finished, I think." }, // the type error makes the check fail
      { calls: [{ name: "edit_file", input: { path: "app/page.tsx", old_text: "n: string", new_text: "n: number" } }] },
      { text: "The list works." },
    ][n] ?? { text: "Extra." };
  const { run, events } = await runTo({ mode: "create", prompt: "a shared list" });
  expect(run.error).toBeNull();
  expect(run.state).toBe("succeeded");
  expect(run.summary).toBe("The list works.");
  expect(run.url).toBe(`http://127.0.0.1:${services.port}`);
  expect(run.needs).toEqual(["secrets"]);
  expect(run.cost).toBeGreaterThan(0);

  const stages = events.flatMap((e) => (e.type === "stage" ? [e.data.stage] : []));
  expect(stages).toEqual(["plan", "scaffold", "build", "check", "build", "check", "commit", "hosting", "deploy", "live"]);
  const tools = events.flatMap((e) => (e.type === "tool" ? [e.data] : []));
  expect(tools.find((t) => t.detail.includes("auth.json"))!.output).toMatch(/Operation not permitted/);
  expect(tools.find((t) => t.detail.includes("passwd"))!.ok).toBe(false);

  const dir = path.join(parent, "shared-list");
  expect(readFileSync(path.join(dir, "app/layout.tsx"), "utf8")).toContain('title: "Shared List"');
  expect(readFileSync(path.join(remotes, "created"), "utf8")).toMatch(/tester\/shared-list --private/);
  const pushed = execFileSync("git", ["ls-tree", "-r", "--name-only", "main"], { cwd: path.join(remotes, "tester/shared-list.git"), encoding: "utf8" });
  expect(pushed).toContain("app/page.tsx");
  expect(pushed).not.toMatch(/node_modules|\.data|\.next/);

  const { env } = services.seen;
  expect(Object.keys(env).sort()).toEqual(["ACCESS_MODE", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "DATABASE_URL", "DATABASE_URL_UNPOOLED", "INVITE_CODE"]);
  expect(env.DATABASE_URL).toContain("ep-x-pooler.neon.tech");
  expect(services.seen.envTargets.every(([, type, target]) => type === "sensitive" && target.join() === "production")).toBe(true);
  // No secret reached the uploaded files, the model, or the event log.
  const secrets = [env.DATABASE_URL, env.BETTER_AUTH_SECRET, env.INVITE_CODE, "fake-vercel-key", "fake-neon-key"];
  const modelTraffic = JSON.stringify(services.seen.requests.filter((r) => r.path.startsWith("/anthropic")));
  for (const s of secrets) {
    expect([...services.seen.uploads.values()].some((f) => f.includes(s))).toBe(false);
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
  script = ({ body }) => {
    const sent = JSON.stringify(body.messages);
    step++;
    if (sent.includes("build on Vercel fails")) return step === 3 ? { calls: [{ name: "write_file", input: { path: "public/fix.txt", content: "fix" } }] } : { text: "Fixed the build." };
    return step === 1 ? { calls: [{ name: "write_file", input: { path: "public/note.txt", content: "hello" } }] } : { text: "Added a note." };
  };
  services.failNextBuilds(1);
  const { run, events } = await runTo({ mode: "edit", repoId: repo.id, prompt: "add a note" });
  expect(run.error).toBeNull();
  expect(events.some((e) => e.type === "notice" && /Vercel's build failed/.test(e.data.text))).toBe(true);
  expect(execFileSync("git", ["log", "--format=%s", "-3"], { cwd: dir, encoding: "utf8" })).toBe("Fix the Vercel build\nadd a note\nBuild Shared \"List\"\n");
  const diff = (await call("GET", `/api/runs/${run.id}/diff`)).json.diff;
  expect(diff).toContain("+hello");
  const undone = (await call("POST", `/api/runs/${run.id}/undo`)).json;
  expect(undone.files).toContain("public/note.txt");
  expect(existsSync(path.join(dir, "public/note.txt"))).toBe(false);
  await (await fetch(`${base}/api/runs/${undone.run.id}/events`, { headers: { cookie: `launchpad=${token}` } })).text();
  expect(execFileSync("git", ["log", "--format=%s", "-1"], { cwd: dir, encoding: "utf8" })).toBe("Undo: add a note\n");
});

test("a provider that fails hands over to another; OpenAI and Gemini tool loops work", { timeout: 60_000 }, async () => {
  const dir = gitRepo({ "a.txt": "one\n" });
  const { repos } = (await call("POST", "/api/repos", { paths: [dir] })).json;
  for (const s of ["openai", "gemini"]) expect((await call("PUT", `/api/connections/${s}`, { key: `fake-${s}-key-0123456789` })).json.error).toBeUndefined();
  for (const [provider, model] of [["openai", "gpt-6.2-sol"], ["gemini", "gemini-4-neon"]]) {
    script = ({ body }) => (JSON.stringify(body).includes("Replaced 1") || JSON.stringify(body).includes("isn't in the file") ? { text: `Edited by ${provider}.` } : { calls: [{ name: "edit_file", input: { path: "a.txt", old_text: "one", new_text: `one ${provider}` } }] });
    const { run } = await runTo({ mode: "edit", repoId: repos[0].id, prompt: "edit it", manual: { provider, model } });
    expect(run.error).toBeNull();
    expect(run.summary).toBe(`Edited by ${provider}.`);
    expect(readFileSync(path.join(dir, "a.txt"), "utf8")).toContain(provider);
  }
  // Imported repos wait for the person: nothing is committed.
  expect(execFileSync("git", ["log", "--format=%s"], { cwd: dir, encoding: "utf8" })).toBe("first\n");

  script = ({ provider }) => (provider === "claude" ? { error: 401 } : { text: "Rescued." });
  let run: Run;
  let tries = 0;
  do {
    ({ run } = await runTo({ mode: "edit", repoId: repos[0].id, prompt: "a tricky concurrency refactor of the whole sync algorithm", priority: ["quality", "balanced", "fast", "cheap"][tries] }));
  } while (!services.seen.models.at(-2)?.startsWith("claude") && ++tries < 4);
  expect(run.state).toBe("succeeded");
  expect(run.summary).toBe("Rescued.");
});

test("asking is read-only, and stop works", { timeout: 60_000 }, async () => {
  const repo = (await call("GET", "/api/state")).json.repos.find((r: { origin: string }) => r.origin === "imported");
  script = ({ body }) => (JSON.stringify(body).includes("There is no tool called") ? { text: "It says one." } : { calls: [{ name: "write_file", input: { path: "z.txt", content: "z" } }] });
  const asked = await runTo({ mode: "ask", repoId: repo.id, prompt: "what is a.txt?" });
  expect(asked.run.summary).toBe("It says one.");
  expect(existsSync(path.join(repo.path, "z.txt"))).toBe(false);

  script = () => ({ calls: [{ name: "run_command", input: { command: "sleep 60" } }] });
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
