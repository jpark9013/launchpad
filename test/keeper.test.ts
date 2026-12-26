import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, expect, test } from "vitest";
import type { Repo, Run } from "../server/types.ts";
import { launch } from "./harness.ts";
import { gitRepo, patient, sh } from "./helpers.ts";

const app = launch({ LAUNCHPAD_TICK: "400" });
const { call, remotes, runTo } = app;
const BUTTON = `<!doctype html><title>x</title><button onclick="fetch('/api/login',{method:'POST'})">Sign in</button>`;
const broken = () => (app.services.seen.site = { "/": [200, BUTTON], "/api/login": [502, '{"error":"Could not start sign-in."}'] });
const works = () => (app.services.seen.site = { "/": [200, BUTTON], "/api/login": [200, "{}"] });
const asked = () => app.services.seen.requests.filter((r) => /messages|responses/.test(r.path) && r.body.stream && !r.body.output_config?.format);
const page = async (id: string) => (await call("GET", `/api/repos/${id}`)).json as { repo: Repo; runs: Run[] };
const until = async <T>(look: () => Promise<T | undefined | false | null>, seconds = 45): Promise<T> => {
  for (let i = 0; i < seconds * 5; i++) {
    const v = await look();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("It never happened.");
};
const own = (id: string, not: string[] = []) => until(async () => (await page(id)).runs.find((r) => r.auto === "debug" && !not.includes(r.id) && r.state !== "running"));
const fix = (n: string) => ({ calls: [{ name: "write_file", input: { path: `fix-${n}.js`, content: "// fixed\n" } }] });

let id = "";
let dir = "";
const prefs = (p: object) => call("PUT", "/api/prefs", p).then((r) => expect(r.status).toBe(200));
beforeEach(() => void (app.services.seen.requests.length = 0));

test("a deploy that succeeds with a broken sign-in is found in a browser, fixed and shipped again", { timeout: patient(120_000) }, async () => {
  await call("PUT", "/api/connections/claude", { key: "fake-claude-key-0123456789" });
  await call("PUT", "/api/connections/fly", { key: "FlyV1 fm2_" + "x".repeat(60) });
  dir = gitRepo({ "package.json": JSON.stringify({ scripts: { start: "node index.js" }, dependencies: { express: "5" } }), "index.js": "// server\n" });
  id = (await call("POST", "/api/repos", { paths: [dir] })).json.repos[0].id;
  broken();
  let step = 0;
  app.script = () => (step++ ? (works(), { text: "The image had no certificates." }) : fix("one"));
  const { run, events } = await runTo({ mode: "ship", repoId: id, prompt: "" });
  expect(run.error).toBeNull();
  expect(run.summary).toBe("The image had no certificates.");
  const told = JSON.stringify(asked()[0].body.messages);
  expect(told).toMatch(/Pressed “Sign in”.*answered with error 502.*Could not start sign-in/);
  expect(told).toContain("ca-certificates"); // it sees the setup Launchpad wrote
  expect(events.filter((e) => e.type === "stage" && e.data.stage === "deploy")).toHaveLength(2);
  expect((await page(id)).repo.tried!.faults).toEqual([]);
  expect((await page(id)).repo.shipped).toBe(sh(dir, "rev-parse", "HEAD").trim());
});

test("something that breaks later is noticed by itself, and only gets one attempt", { timeout: patient(120_000) }, async () => {
  let step = 0;
  app.script = () => ({ text: `Nothing in this repo causes it. ${step++}` });
  broken();
  const run = await own(id);
  expect(run.prompt).toMatch(/doesn't work/);
  expect(run.error).toMatch(/502[\s\S]*Nothing in this repo causes it/);
  const before = step;
  const { at } = (await page(id)).repo.tried!;
  await until(async () => (await page(id)).repo.tried!.at > at + 2000);
  expect(step).toBe(before);
  expect((await page(id)).runs.filter((r) => r.auto === "debug")).toHaveLength(1);
});

test("with auto-debug off it's shown and nothing else happens", { timeout: patient(60_000) }, async () => {
  works();
  await until(async () => !(await page(id)).repo.tried!.faults.length);
  await prefs({ autoDebug: false });
  broken();
  await until(async () => (await page(id)).repo.tried!.faults.length);
  await new Promise((r) => setTimeout(r, 1500));
  expect((await page(id)).runs.filter((r) => r.auto === "debug")).toHaveLength(1);
  writeFileSync(path.join(remotes, "fly-fail"), "");
  expect((await runTo({ mode: "ship", repoId: id, prompt: "" })).run.error).toMatch(/couldn't build or start it/);
  expect(asked()).toEqual([]);
  works();
  await prefs({ autoDebug: true });
  await until(async () => !(await page(id)).repo.tried!.faults.length);
});

test("a crashed program is restarted without a model", { timeout: patient(60_000) }, async () => {
  await runTo({ mode: "ship", repoId: id, prompt: "" });
  await call("POST", `/api/repos/${id}/refresh`);
  await until(async () => (await page(id)).repo.up);
  const { fly } = app.services.seen;
  fly.state = "stopped";
  fly.events = [{ type: "exit", request: { exit_event: { requested_stop: false, exit_code: 1 } } }];
  await call("POST", `/api/repos/${id}/refresh`);
  const old = (await page(id)).runs.filter((r) => r.auto === "debug").map((r) => r.id);
  const run = await own(id, old);
  fly.events = [];
  expect(run.error).toBeNull();
  expect(run.summary).toMatch(/restarting it was enough/);
  expect(fly.state).toBe("started");
  expect(asked()).toEqual([]);
});

test("a failed deploy goes to a cheap model, then a stronger one that hears what the first said", { timeout: patient(90_000) }, async () => {
  writeFileSync(path.join(remotes, "fly-fail"), "2");
  let step = 0;
  app.script = () => [fix("two"), { text: "I think it was the port." }, fix("three"), { text: "It was the module." }][step++] ?? { text: "Extra." };
  const { run } = await runTo({ mode: "ship", repoId: id, prompt: "" });
  expect(run.error).toBeNull();
  const [first, , second] = asked();
  expect(`${first.body.model}${JSON.stringify(first.body.output_config)}`).not.toBe(`${second.body.model}${JSON.stringify(second.body.output_config)}`);
  expect(JSON.stringify(second.body.messages)).toContain("I think it was the port.");
  expect(existsSync(path.join(dir, "fix-three.js"))).toBe(true);
});

test("a missing secret is said plainly and costs nothing", { timeout: patient(60_000) }, async () => {
  writeFileSync(path.join(dir, ".env.example"), "STRIPE_KEY=\n");
  writeFileSync(path.join(dir, "index.js"), "process.env.STRIPE_KEY;\n");
  await call("POST", `/api/repos/${id}/analyze`);
  writeFileSync(path.join(remotes, "fly-says"), "\nError: STRIPE_KEY is not set");
  writeFileSync(path.join(remotes, "fly-fail"), "");
  const { run } = await runTo({ mode: "ship", repoId: id, prompt: "" });
  expect(run.error).toMatch(/STRIPE_KEY.*under Secrets.*No model was used/s);
  expect(asked()).toEqual([]);
});

test("the reviewer is another model, suggests, and can be paused", { timeout: patient(90_000) }, async () => {
  await call("PUT", "/api/connections/openai", { key: "fake-openai-key-0123456789" });
  app.script = () => ({ text: "Done." });
  const built = (await runTo({ mode: "edit", repoId: id, prompt: "tidy up", manual: { provider: "claude", model: "claude-sonnet-5-6", effort: "low" } })).run;
  expect(built.route!.chosen.provider).toBe("claude");
  app.script = () => ({ text: "1. Check the input length in index.js." });
  await call("PATCH", `/api/repos/${id}`, { review: { every: 24, does: "suggest" } });
  const review = await until(async () => (await page(id)).runs.find((r) => r.auto === "review" && r.state !== "running"));
  expect(review.route!.chosen.model).not.toBe("claude-sonnet-5-6");
  expect(review).toMatchObject({ state: "succeeded", plan: true, changed: [] });
  expect((await call("PATCH", `/api/repos/${id}`, { review: { every: 4, does: "suggest", paused: true } })).status).toBe(200);
  const count = (await page(id)).runs.length;
  await new Promise((r) => setTimeout(r, 1500));
  expect((await page(id)).runs).toHaveLength(count);
});

test("a review only looks at what changed, wraps up within its budget, and its own changes don't start another", { timeout: patient(120_000) }, async () => {
  const reviews = async () => (await page(id)).runs.filter((r) => r.auto === "review");
  const before = (await reviews()).length;
  const review = (paused: boolean) => call("PATCH", `/api/repos/${id}`, { review: { every: 4, does: "change", paused } });
  sh(dir, "add", "-A"); sh(dir, "commit", "-qm", "tidy", "--allow-empty");
  writeFileSync(path.join(dir, "fresh.js"), "// one\n// two\n// three\n");
  sh(dir, "add", "-A"); sh(dir, "commit", "-qm", "fresh");
  app.services.seen.requests.length = 0;
  // It would go on reading for ever.
  app.script = ({ body }) => {
    const sent = JSON.stringify(body.input ?? body.messages);
    if (sent.includes("approved this plan")) return sent.includes("Wrote ") ? { text: "Done." } : { calls: [{ name: "write_file", input: { path: "better.js", content: "// a\n// b\n// c\n// d\n" } }] };
    return sent.includes("enough reading") ? { text: "1. fresh.js does nothing." } : { calls: [{ name: "read_file", input: { path: "fresh.js" } }] };
  };
  expect((await review(false)).status).toBe(200);
  const done = await until(async () => { const all = await reviews(); return all.length === before + 2 && all.every((r) => r.state !== "running") && all; });
  const [change, look] = done;
  expect(look).toMatchObject({ state: "succeeded", plan: true, prompt: "Look over what changed since the last review", summary: "1. fresh.js does nothing." });
  expect(look.cost).toBeLessThan(0.5);
  expect(look.route!.chosen.effort).toBe("medium");
  expect(JSON.stringify(asked()[0].body)).toContain("+// two");
  expect(change).toMatchObject({ state: "succeeded", follows: look.id, changed: ["better.js"] });
  sh(dir, "add", "-A"); sh(dir, "commit", "-qm", "better");
  await new Promise((r) => setTimeout(r, 2500));
  expect(await reviews()).toHaveLength(before + 2);
  await review(true);
});

test("standing instructions and an MCP server's tools reach the model, and work can be rolled back", { timeout: patient(90_000) }, async () => {
  const block = (title: string, text: string, on = true) => ({ id: title, title, text, on });
  await prefs({ instructions: [block("Style", "Never use purple gradients."), block("Later", "Support dark mode.", false)] });
  expect((await call("PATCH", `/api/repos/${id}`, { instructions: [block("Words", "Call customers members.")] })).status).toBe(200);
  expect((await call("PUT", "/api/prefs", { instructions: [block("a", "x".repeat(9999)), block("b", "x".repeat(9999)), block("c", "xxx")] })).json.error).toMatch(/20,000/);
  const added = (await call("POST", "/api/mcp", { text: JSON.stringify({ mcpServers: { notes: { command: process.execPath, args: [path.resolve("test/mcp-notes.mjs")], env: { NOTES_KEY: "note-secret-123456" } } } }) })).json;
  expect(added.error).toBeUndefined();
  expect(JSON.stringify((await call("GET", "/api/mcp")).json)).not.toContain("note-secret");
  let step = 0;
  app.script = () => [{ calls: [{ name: "notes__write_note", input: { text: "hello from the app" } }, { name: "notes__read_note", input: {} }, { name: "write_file", input: { path: "a.txt", content: "a" } }] }, { text: "Noted." }][step++] ?? { text: "Extra." };
  const manual = { provider: "claude", model: "claude-sonnet-5-6", effort: "low" };
  const { run } = await runTo({ mode: "edit", repoId: id, prompt: "note it", manual });
  expect(run.error).toBeNull();
  const [first, second] = asked();
  const system = JSON.stringify(first.body.system);
  expect(system).toMatch(/for=\\"every app\\">\\n## Style\\nNever use purple gradients\..*for=\\"this app\\">\\n## Words\\nCall customers members\./);
  expect(system).not.toContain("Support dark mode.");
  expect(JSON.stringify(second.body.messages)).toMatch(/hello from the app \(key given.*launchpad's own: hidden/);

  step = 0;
  app.script = () => [{ calls: [{ name: "write_file", input: { path: "a.txt", content: "b" } }] }, { text: "Changed." }][step++] ?? { text: "Extra." };
  await runTo({ mode: "edit", repoId: id, prompt: "change it", manual });
  expect(readFileSync(path.join(dir, "a.txt"), "utf8")).toBe("b");
  expect((await call("POST", `/api/runs/${run.id}/rollback`)).json.error).toBeUndefined();
  expect(readFileSync(path.join(dir, "a.txt"), "utf8")).toBe("a");

  // A question can't use a tool that changes something.
  app.services.seen.requests.length = 0;
  app.script = () => ({ text: "An answer." });
  await runTo({ mode: "ask", repoId: id, prompt: "what is it?", manual });
  const tools = asked()[0].body.tools.map((t: { name: string }) => t.name);
  expect(tools).toContain("notes__read_note");
  expect(tools).not.toContain("notes__write_note");
});
