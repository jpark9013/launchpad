import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import { z } from "zod";
import type { Candidate } from "../server/types.ts";
import { launch } from "./harness.ts";
import { gitRepo, patient, repo, tmp } from "./helpers.ts";

const dirs = { claudeplan: path.join(tmp(), "claude"), googleplan: path.join(tmp(), "google") };
const stand = (d: string) => {
  mkdirSync(d);
  copyFileSync(path.join(import.meta.dirname, "plan-program.mjs"), path.join(d, "program.mjs"));
  return path.join(d, "program.mjs");
};
const programs = { LAUNCHPAD_CLAUDE_CLI: stand(dirs.claudeplan), LAUNCHPAD_GOOGLE_CLI: stand(dirs.googleplan) };
for (const [k, v] of Object.entries(programs)) vi.stubEnv(k, v);
vi.stubEnv("ANTHROPIC_API_KEY", "sk-not-for-the-program");
const { openSession } = await import("../server/agent/index.ts");
const { googleMissing, sealed } = await import("../server/agent/googleplan.ts");
const { noteFailure, pressure, usage } = await import("../server/limits.ts");
const { modelsFor, setMissing } = await import("../server/models.ts");
const { choose, secondOpinion } = await import("../server/router.ts");
const { parseSignIn } = await import("../server/signin.ts");
const { askJson } = await import("../server/triage.ts");

type P = keyof typeof dirs;
const plans: P[] = ["claudeplan", "googleplan"];
const does = (p: P, plan: object) => writeFileSync(path.join(dirs[p], "plan.json"), JSON.stringify(plan));
const lines = (p: P, f: string) => readFileSync(path.join(dirs[p], f), "utf8").trim().split("\n").map((l) => JSON.parse(l));
beforeEach(() => plans.forEach((p) => ["plan.json", "asked.jsonl", "seen.jsonl", "signed-in"].forEach((f) => rmSync(path.join(dirs[p], f), { force: true }))));

const MODEL = { claudeplan: "claude-opus-5-6", googleplan: "gemini-4-neon" };
function open(p: P, root: string, over: object = {}) {
  const heard = { text: "", tools: [] as string[], cost: -1, input: 0 };
  const session = openSession({ provider: p, model: MODEL[p], effort: "high" } as Candidate, {
    repo: repo(root), system: "SYSTEM", readOnly: false, signal: new AbortController().signal, onThinking() {},
    onText: (t) => (heard.text += t), onTool: (e) => heard.tools.push(`${e.name} ${e.ok}`), onSpend: (s) => ((heard.cost = s.cost), (heard.input = s.input)), ...over,
  });
  return { session, heard };
}

test.each(plans)("%s works in the repo only through Launchpad's tools, and costs nothing", async (p) => {
  const root = gitRepo({ "a.txt": "one", ".env": "SECRET=1" });
  does(p, { text: "Changed it.", calls: [["write_file", { path: "b.txt", content: "two" }], ["read_file", { path: ".env" }], ["read_file", { path: "../../etc/passwd" }]] });
  const { session, heard } = open(p, root);
  expect(await session.send("Do it")).toBe("Changed it.");
  expect(readFileSync(path.join(root, "b.txt"), "utf8")).toBe("two");
  expect(heard).toMatchObject({ cost: 0, input: 100, tools: ["write_file true", "read_file false", "read_file false"] });
  expect(heard.text).not.toContain("not for the person");
  const [asked] = lines(p, "asked.jsonl");
  // The request and the secret for the tools stay off the command line, where other programs could read them.
  expect(asked.args.join(" ")).not.toMatch(/Do it|Bearer \w{20}/);
  expect(JSON.stringify(asked.input)).toContain("Do it");
  expect(asked.env).not.toContain("ANTHROPIC_API_KEY");
  // The same conversation goes on, and the old way in is shut.
  await session.send("More");
  expect(lines(p, "asked.jsonl")[1].args).toContain("thread-1");
  expect(heard.input).toBe(100);
  const r = await fetch(asked.door.url ?? asked.door.serverUrl, { method: "POST", headers: asked.door.headers, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
  expect(r.status).toBe(401);
});

test.each(plans)("%s only gets tools that look when it's a question, and hears what's added meanwhile", async (p) => {
  const root = gitRepo({ "a.txt": "one" });
  does(p, { calls: [["write_file", { path: "b.txt", content: "x" }], ["read_file", { path: "a.txt" }]] });
  let added: { text: string; files: [] } | null = { text: "Also this", files: [] };
  const { session } = open(p, root, { readOnly: true, inbox: () => (lines0(p) ? [added, (added = null)][0] : null) });
  await session.send("What is it?");
  expect(existsSync(path.join(root, "b.txt"))).toBe(false);
  const [[tools, refused, , ]] = lines(p, "seen.jsonl");
  expect(tools).toContain("read_file");
  expect(tools).not.toContain("write_file");
  expect(tools).not.toContain("run_command");
  expect(refused.isError).toBe(true);
  expect(JSON.stringify(lines(p, "seen.jsonl"))).toContain("Also this");
});
/** Whether the program has been started, so that what's added counts as added while it works. */
const lines0 = (p: P) => existsSync(path.join(dirs[p], "asked.jsonl"));

test("the programs are told to refuse everything of their own", async () => {
  await open("claudeplan", gitRepo({ a: "" })).session.send("x");
  const { args } = lines("claudeplan", "asked.jsonl")[0];
  expect(args[args.indexOf("--tools") + 1]).toBe("WebSearch"); // it only searches: no pages, files or commands
  expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__launchpad,WebSearch");
  for (const f of ["--restricted", "--strict-mcp-config", "--disable-slash-commands"]) expect(args).toContain(f);
  const { allow, deny } = sealed("/x", ["mine"]).permissions;
  expect(allow).toEqual(["mcp(launchpad/*)"]);
  for (const what of ["read_file(*)", "write_file(*)", "command(*)", "unsandboxed(*)", "read_url(*)", "execute_url(*)", "download_url(*)", "mcp(mine/*)"]) expect(deny).toContain(what);
  await open("googleplan", gitRepo({ a: "" })).session.send("x");
  // Its folder held the way in to the tools.
  expect(readdirSync(path.join(process.env.LAUNCHPAD_DATA!, "plans")).filter((f) => f.startsWith("google-"))).toEqual([]);
});

test.each(plans)("%s can plan and size work", async (p) => {
  does(p, { answer: { a: 7 } });
  expect(await askJson(z.object({ a: z.number() }), "How many?", [p])).toEqual({ value: { a: 7 }, cost: 0 });
});

test("a plan at its limit is left out until it refills, and Auto prefers plans to paying", async () => {
  const task = { difficulty: 45, context: 5000, output: 3000 };
  expect(choose(task, ["claude", "claudeplan"], "balanced").chosen.provider).toBe("claudeplan");
  expect(choose(task, ["claudeplan"], "balanced").reason).toContain("within your Claude plan");
  expect(secondOpinion({ provider: "claudeplan", model: "claude-opus-5-6" }, ["claudeplan", "googleplan"])!.provider).not.toBe("claude");
  await open("claudeplan", gitRepo({ a: "" })).session.send("x");
  expect(usage(["claudeplan"])[0]).toMatchObject({ label: "Claude plan", spent: null, windows: [{ name: "5-hour allowance", used: 25 }] });
  does("claudeplan", { limit: true });
  const e = await open("claudeplan", gitRepo({ a: "" })).session.send("x").catch((e: Error) => e);
  expect((e as Error).message).toMatch(/hit your session limit/);
  await noteFailure("claudeplan", e as Error);
  expect(pressure("claudeplan").full!.resetsAt).toBeGreaterThan(Date.now() + 3_000_000);
  expect(choose(task, ["claude", "claudeplan"], "balanced").chosen.provider).toBe("claude");
});

test("only the models a Google plan includes are offered", async () => {
  const missing = await googleMissing();
  expect(missing).toEqual(["gemini-4-carbon"]);
  setMissing("googleplan", missing!);
  expect(modelsFor(["googleplan"]).map((m) => m.id)).toEqual(["gemini-4-neon", "gemini-helium"]);
});

test("their sign-in pages are recognised, and no others", () => {
  expect(parseSignIn("claudeplan", "visit:\nhttps://claude.ai/oauth/authorize?x\n")?.url).toBe("https://claude.ai/oauth/authorize?x");
  expect(parseSignIn("googleplan", "  https://accounts.google.com/o/oauth2/auth?x=1\n")?.url).toContain("accounts.google.com");
  expect(parseSignIn("claudeplan", "https://claude.ai.evil.example/x\n")).toBeNull();
  expect(parseSignIn("googleplan", "https://accounts.google.com.evil.example/x\n")).toBeNull();
});

const app = launch(programs);
test.each(plans)("signing in to %s takes one press, and then it can build", { timeout: patient(60_000) }, async (p) => {
  expect((await app.call("GET", "/api/connections")).json[p]).toMatchObject({ ok: false, ready: null });
  await app.call("POST", `/api/signin/${p}`);
  let s: { state: string; url?: string } = { state: "" };
  let url: string | undefined;
  for (let i = 0; i < 100 && s.state !== "done" && s.state !== "failed"; i++) {
    await new Promise((r) => setTimeout(r, 100));
    s = (await app.call("GET", `/api/signin/${p}`)).json;
    url ??= s.url;
  }
  expect(s).toMatchObject({ state: "done" });
  expect(url).toMatch(p === "claudeplan" ? /^https:\/\/claude\.ai\// : /^https:\/\/accounts\.google\.com\//);
  expect((await app.call("GET", "/api/connections")).json[p].ok).toBe(true);
  const root = gitRepo({ "a.txt": "one" });
  const [r] = (await app.call("POST", "/api/repos", { paths: [root] })).json.repos;
  does(p, { text: "Added it.", calls: [["write_file", { path: "b.txt", content: "two" }]] });
  const { run } = await app.runTo({ mode: "edit", repoId: r.id, prompt: "Add b" });
  expect(run).toMatchObject({ state: "succeeded", summary: "Added it.", cost: 0, changed: ["b.txt"], route: { chosen: { provider: p } } });
  expect((await app.call("DELETE", `/api/connections/${p}`)).json[p]).toMatchObject({ ok: false, ready: expect.any(String) });
});
