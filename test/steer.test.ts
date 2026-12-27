import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { Attached, Provider, Repo, Run } from "../server/types.ts";
import { launch } from "./harness.ts";
import { gitRepo, patient, put, tmp } from "./helpers.ts";

const app = launch();
const { call } = app;
let repo: Repo;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function attach(name: string, data: Buffer | string): Promise<{ status: number; file: Attached; error?: string }> {
  const r = await fetch(`${app.base}/api/files?name=${encodeURIComponent(name)}`, { method: "POST", headers: { cookie: `launchpad=${app.token}`, "x-launchpad": "1" }, body: new Uint8Array(Buffer.from(data as string)) });
  return { status: r.status, ...((await r.json()) as { file: Attached; error?: string }) };
}
/** Everything a request says to the model, in any provider's shape. */
const said = (body: any) => JSON.stringify(body.messages ?? body.input ?? body.contents);
const run = async (id: string): Promise<Run> => (await call("GET", `/api/runs/${id}`)).json.run;
async function finished(id: string) {
  for (;;) {
    const r = await run(id);
    if (r.state !== "running") return r;
    await new Promise((d) => setTimeout(d, 50));
  }
}
/** Holds the model at a step until the test lets go. */
function gate() {
  let open = () => {};
  let reached = () => {};
  const opened = new Promise<void>((r) => (open = r));
  const there = new Promise<void>((r) => (reached = r));
  return { open, there, hold: () => (reached(), opened) };
}

beforeAll(async () => {
  for (const [s, key] of [["claude", "fake-claude-key-0123456789"], ["openai", "fake-openai-key-0123456789"], ["gemini", "fake-gemini-key-0123456789"]]) await call("PUT", `/api/connections/${s}`, { key });
  app.plan = { level: 2, size: 2, parts: 1 };
  const dir = gitRepo({ "a.txt": "one\n", ".claude/commands/tidy.md": "---\ndescription: Tidy a file\n---\nTidy up $ARGUMENTS and nothing else." });
  writeFileSync(path.join(dir, "logo.png"), PNG);
  repo = (await call("POST", "/api/repos", { paths: [dir] })).json.repos[0];
});

const MODELS: [Provider, string][] = [["claude", "claude-sonnet-5-6"], ["openai", "gpt-6.2-sol"], ["gemini", "gemini-4-neon"]];
test.each(MODELS)("%s sees attachments, and additions made while it works", { timeout: patient(60_000) }, async (provider, model) => {
  const picture = (await attach("mock up.png", PNG)).file;
  const notes = (await attach("notes.txt", "The header is teal.")).file;
  const later = (await attach("later.txt", "Later file text.")).file;
  const step = gate();
  const sent: string[] = [];
  app.script = async ({ body }) => {
    sent.push(said(body));
    if (sent.length === 1) {
      await step.hold();
      return { calls: [{ name: "run_command", input: { command: "cat .launchpad-files/notes.txt; git status --porcelain" } }] };
    }
    return { text: "All set." };
  };
  const { json } = await call("POST", "/api/runs", { mode: "edit", repoId: repo.id, prompt: "match the mock-up, like @logo.png", files: [picture.id, notes.id], manual: { provider, model } });
  const id = json.run.id;
  await step.there;
  // Shown directly, twice: the attachment and the picture the prompt points at.
  expect(sent[0].split(PNG.toString("base64")).length - 1).toBe(2);
  expect(sent[0]).toMatch(/\.launchpad-files\/mock up\.png/);
  expect(sent[0]).toMatch(/The header is teal/);

  expect((await call("POST", `/api/runs/${id}/notes`, { text: "" })).json.error).toMatch(/Write what to add/);
  const first = (await call("POST", `/api/runs/${id}/notes`, { text: "make it blue" })).json.run.notes[0];
  await call("PUT", `/api/runs/${id}/notes/${first.id}`, { text: "make it green", files: [] });
  const second = (await call("POST", `/api/runs/${id}/notes`, { text: "never mind this" })).json.run.notes[1];
  await call("DELETE", `/api/runs/${id}/notes/${second.id}`);
  await call("POST", `/api/runs/${id}/notes`, { text: "", files: [later.id] });
  await call("PUT", `/api/runs/${id}/prompt`, { text: "match the mock-up closely" });
  const live = (await call("GET", "/api/running")).json;
  expect(live.runs).toMatchObject([{ id, repoName: repo.name, prompt: "match the mock-up closely" }]);
  expect(live.usage.map((u: any) => u.provider)).toEqual(["claude", "openai", "gemini"]);
  step.open();

  const done = await finished(id);
  expect(done).toMatchObject({ state: "succeeded", summary: "All set.", changed: [], error: null });
  expect(done.notes!.every((n) => n.read)).toBe(true);
  // The copies are there for the model, and git doesn't see them.
  expect(sent[1]).toMatch(/Exit code 0\.\\nThe header is teal\.(?![^"]*launchpad-files)/);
  expect(sent[1]).toMatch(/make it green/);
  expect(sent[1]).toMatch(/It now reads as follows[\s\S]*match the mock-up closely/);
  expect(sent[1]).toMatch(/Later file text/);
  expect(sent[1]).not.toMatch(/make it blue|never mind this/);
  expect(existsSync(path.join(repo.path, ".launchpad-files"))).toBe(false);
  expect((await call("PUT", `/api/runs/${id}/notes/${first.id}`, { text: "too late" })).json.error).toMatch(/has finished/);
});

test("something added as the model finishes still gets done", { timeout: patient(60_000) }, async () => {
  let turns = 0;
  app.script = async ({ body }) => {
    if (turns++ === 0) {
      const { runs } = (await call("GET", "/api/running")).json;
      await call("POST", `/api/runs/${runs[0].id}/notes`, { text: "one more thing" });
      return { text: "First answer." };
    }
    expect(said(body)).toMatch(/one more thing/);
    return { text: "Both done." };
  };
  const { json } = await call("POST", "/api/runs", { mode: "ask", repoId: repo.id, prompt: "how?", manual: { provider: "claude", model: "claude-sonnet-5-6" } });
  expect((await finished(json.run.id)).summary).toBe("Both done.");
});

test("a plan changes nothing, can be revised, and is handed to the run that carries it out", { timeout: patient(60_000) }, async () => {
  const seen: any[] = [];
  app.script = ({ body }) => (seen.push(body), { text: seen.length === 1 ? "1. Edit a.txt" : seen.length === 2 ? "1. Edit a.txt twice" : "Done." });
  const go = async (body: object) => finished((await call("POST", "/api/runs", { repoId: repo.id, manual: { provider: "claude", model: "claude-sonnet-5-6" }, ...body })).json.run.id);
  const plan = await go({ mode: "ask", plan: true, prompt: "double the line" });
  expect(plan).toMatchObject({ plan: true, summary: "1. Edit a.txt" });
  expect(seen[0].tools.map((t: any) => t.name)).not.toContain("write_file");
  const revised = await go({ mode: "ask", plan: true, prompt: "do it twice", follows: plan.id });
  expect(said(seen[1])).toMatch(/do it twice[\s\S]*double the line[\s\S]*1\. Edit a\.txt/);
  await go({ mode: "edit", prompt: "double the line", follows: revised.id });
  expect(said(seen[2])).toMatch(/approved this plan[\s\S]*Edit a\.txt twice/);
  expect((await call("POST", "/api/runs", { mode: "edit", repoId: repo.id, prompt: "x", follows: "nope" })).json.error).toMatch(/plan isn't there/);
});

test("saved commands are offered and filled in, and secrets files are not", { timeout: patient(60_000) }, async () => {
  put(repo.path, { ".env": "A=1", ".env.example": "A=" });
  const { json } = await call("GET", `/api/repos/${repo.id}/mentions`);
  expect(json.commands).toEqual([{ name: "tidy", about: "Tidy a file", from: "repo" }]);
  expect(json.files).toContain("a.txt");
  expect(json.files).toContain(".env.example");
  expect(json.files).not.toContain(".env");
  let sent = "";
  app.script = ({ body }) => ((sent = said(body)), { text: "Done." });
  const r = await finished((await call("POST", "/api/runs", { mode: "ask", repoId: repo.id, prompt: "/tidy a.txt" })).json.run.id);
  expect(r.prompt).toBe("/tidy a.txt");
  expect(sent).toMatch(/Tidy up a\.txt and nothing else/);
});

test("attachments are checked, and never written through a link or shown as a page", { timeout: patient(60_000) }, async () => {
  expect((await attach(".env", "A=1")).error).toMatch(/Secrets tab/);
  expect((await attach("x/.env.local", "A=1")).error).toMatch(/Secrets tab/);
  expect((await attach("empty.txt", "")).error).toMatch(/empty/);
  expect((await attach("../../up.txt", "x")).file.name).toBe("up.txt");
  // Named like a picture, but it's a page.
  const page = (await attach("evil.png", "<script>alert(1)</script>")).file;
  const r = await fetch(`${app.base}/api/files/${page.id}`, { headers: { cookie: `launchpad=${app.token}` } });
  expect(r.headers.get("content-type")).toBe("application/octet-stream");
  expect(r.headers.get("content-disposition")).toMatch(/^attachment/);
  expect((await call("GET", "/api/files/..%2f..%2fsession-token")).status).toBe(400);

  const outside = tmp();
  if (process.platform !== "win32") symlinkSync(outside, path.join(repo.path, ".launchpad-files"));
  else mkdirSync(path.join(repo.path, ".launchpad-files"));
  app.script = () => ({ text: "Done." });
  await finished((await call("POST", "/api/runs", { mode: "ask", repoId: repo.id, prompt: "", files: [page.id] })).json.run.id);
  expect(existsSync(path.join(outside, "evil.png"))).toBe(false);
  expect(existsSync(outside)).toBe(true);
  expect(readFileSync(path.join(repo.path, "a.txt"), "utf8")).toBe("one\n");
});

test("after an account turns a request away, Auto leaves it out and says so", { timeout: patient(60_000) }, async () => {
  const route = async () => (await call("POST", "/api/route", { prompt: "add a settings page with a form", repoId: repo.id, mode: "edit", priority: "balanced" })).json;
  const before = (await route()).route.chosen.provider as Provider;
  const { usage } = (await call("PUT", `/api/budgets/${before}`, { amount: 40 })).json;
  expect(usage.find((u: any) => u.provider === before)).toMatchObject({ budget: 40, full: false });
  app.script = ({ provider }) => (provider === before ? { error: 429 } : { text: "Done." });
  const r = await finished((await call("POST", "/api/runs", { mode: "ask", repoId: repo.id, prompt: "add a settings page with a form, or not?", priority: "balanced" })).json.run.id);
  expect(r).toMatchObject({ state: "succeeded", summary: "Done." });
  const after = (await route()).route;
  expect(after.chosen.provider).not.toBe(before);
  expect(after.reason).toMatch(/at its limit until .*left it out/);
});

test("each hosting account shows what's used of what's allowed", { timeout: patient(60_000) }, async () => {
  await call("PUT", "/api/connections/vercel", { key: "fake-vercel-token-0123456789" });
  await call("PUT", "/api/connections/neon", { key: "fake-neon-key-0123456789" });
  const of = async () => Object.fromEntries((await call("GET", "/api/usage?fresh=1")).json.hosts.map((h: any) => [h.service, h]));
  const first = await of();
  expect(first.vercel).toMatchObject({ plan: "hobby", items: [{ name: "Fast Data Transfer", used: 95, limit: 100, unit: "GB" }] });
  expect(first.neon.plan).toBe("free");
  expect(first.neon.items).toContainEqual({ name: "shop: compute", used: 50, limit: 100, unit: "CU-hours" });
  expect(first.neon.items).toContainEqual({ name: "shop: storage", used: 0.9, limit: 1, unit: "GB" });
  expect(first.github).toMatchObject({ allow: true, items: [] });
  expect(first.fly).toBeUndefined();
  writeFileSync(path.join(app.remotes, "billing"), "");
  expect((await of()).github.items).toContainEqual({ name: "Actions credit", used: 6, limit: 12, unit: "$" });
});

test("the next request in a chat goes on with the same conversation, and one in another chat starts afresh", { timeout: patient(60_000) }, async () => {
  const dir = gitRepo({ "a.txt": "one\n" });
  const repo = (await call("POST", "/api/repos", { paths: [dir] })).json.repos[0] as { id: string };
  const manual = { provider: "claude", model: "claude-sonnet-5-6", effort: "medium" };
  const heard: { system: string; messages: { role: string; content: unknown }[] }[] = [];
  const ask = async (prompt: string, file: string, over: object = {}) => {
    let n = 0;
    app.script = ({ body }) => (heard.push(structuredClone(body)), n++ ? { text: `Did ${file}.` } : { calls: [{ name: "write_file", input: { path: file, content: prompt } }] });
    const { run } = await app.runTo({ mode: "edit", repoId: repo.id, prompt, manual, agents: 1, ...over });
    expect(run).toMatchObject({ state: "succeeded", error: null, changed: [file] });
    expect(run.tokensCached).toBeGreaterThan(0);
    return heard.splice(0);
  };
  const [first] = await ask("Write the first", "first.txt");
  expect(first.messages).toHaveLength(1);
  writeFileSync(path.join(dir, "by-hand.txt"), "x\n"); // what it can't know about
  const [second] = await ask("Write the second", "second.txt");
  // All that was said before is still there word for word, or the cache would be lost, and only what's new is added.
  expect(second.system).toEqual(first.system);
  expect(second.messages[0]).toEqual(first.messages[0]);
  expect(second.messages).toHaveLength(5);
  const added = JSON.stringify(second.messages.at(-1));
  expect(added).toContain("Write the second");
  expect(added).toContain("- by-hand.txt");
  expect(added).not.toContain("first.txt");
  expect((await ask("Elsewhere", "third.txt", { thread: "0b9f6a52-0000-4000-8000-000000000002" }))[0].messages).toHaveLength(1);
  // A different effort would empty the cache, so there's nothing to gain from going on.
  expect((await ask("Harder", "fourth.txt", { manual: { ...manual, effort: "high" } }))[0].messages).toHaveLength(1);
});
