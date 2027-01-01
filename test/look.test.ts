import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Candidate, Provider, Repo } from "../server/types.ts";
import { fakes, type Script } from "./fakes.ts";
import { gitRepo, patient, repo, tmp } from "./helpers.ts";

// Every provider, each played by a stand-in.
const programs = tmp();
const stand = (name: string) => {
  mkdirSync(path.join(programs, name));
  const file = path.join(programs, name, "program.mjs");
  writeFileSync(file, readFileSync(path.join(import.meta.dirname, "plan-program.mjs")));
  return file;
};
const codex = path.join(programs, "codex.mjs");
writeFileSync(codex, `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
for await (const _ of process.stdin);
const door = args.find((a) => a.startsWith("mcp_servers.launchpad="));
const url = /"url"="([^"]+)"/.exec(door)[1];
const r = await fetch(url, { method: "POST", headers: { authorization: process.env.LAUNCHPAD_DOOR, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "look", arguments: {} } }) });
const refused = await fetch(url, { method: "POST", headers: { authorization: process.env.LAUNCHPAD_DOOR, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "write_file", arguments: { path: "x", content: "x" } } }) });
writeFileSync(${JSON.stringify(path.join(programs, "codex.json"))}, JSON.stringify({ args, seen: await r.text(), refused: await refused.text() }));
console.log(JSON.stringify({ type: "thread.started", thread_id: "t" }));
console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Seen." } }));
console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }));
`);
chmodSync(codex, 0o755);
let script: Script = () => ({ text: "Done." });
const services = await fakes((t) => script(t), () => ({}));
for (const [k, v] of Object.entries({
  LAUNCHPAD_CLAUDE_CLI: stand("claude"), LAUNCHPAD_GOOGLE_CLI: stand("google"), LAUNCHPAD_CODEX: codex,
  LAUNCHPAD_ANTHROPIC_URL: `http://127.0.0.1:${services.port}/anthropic`, LAUNCHPAD_OPENAI_URL: `http://127.0.0.1:${services.port}/openai`, LAUNCHPAD_GEMINI_URL: `http://127.0.0.1:${services.port}/gemini`,
})) vi.stubEnv(k, v);
const { openSession } = await import("../server/agent/index.ts");
const { callTool, toolsFor } = await import("../server/agent/tools.ts");
const { repos } = await import("../server/db.ts");
const { closeApps } = await import("../server/look.ts");
const { reachable, tryOut } = await import("../server/tryout.ts");
const { vault } = await import("../server/vault.ts");
for (const n of ["Claude API key", "OpenAI API key", "Gemini API key"]) vault.set("provider", n, "fake-key-0123456789");

const page = (body: string) => `<!doctype html><title>Try me</title><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;min-height:300px}button{width:120px;height:60px}</style>${body}`;
const PAGES: Record<string, string> = {
  "/": page(`<button onclick="n.textContent=++hits">Add one</button><p id="n">0</p><label>Name <input id="name"></label>
    <script>let hits=0,ticks=0;setInterval(()=>document.title="Try me "+ ++ticks,50);fetch("http://127.0.0.1:1/other").catch(()=>console.error("kept in"))</script>`),
  // A layer that catches every touch, as in a game where it turned the camera.
  "/covered": page(`<button style="position:fixed;bottom:10px;right:10px">Fire</button><div style="position:fixed;inset:80px 0 0 30%"></div><button style="position:fixed;top:0;left:0">Pause</button>`),
  // These are all as they should be: a closing layer, a dialog, and a bar with things scrolling under it.
  "/fine": page(`<button onclick="shade.hidden=false">Menu</button><div id="shade" hidden onclick="this.hidden=true" style="position:fixed;inset:0"></div>
    <div style="height:1500px"></div><button>At the end</button><div style="height:80px"></div><nav style="position:fixed;bottom:0;left:0;right:0;height:60px;background:#fff">Bar</nav>`),
  "/start": page(`<button style="position:fixed;bottom:10px;right:10px">Fire</button><div style="position:fixed;inset:0;background:rgba(0,0,0,.8)"><button>Start</button></div>`),
  // The first row has a button left over, the second one that's shorter than its neighbour, and the third is fine.
  "/uneven": page(`<div style="display:flex;flex-wrap:wrap;gap:8px;width:300px"><button>Easy</button><button>Normal</button><button>Hard</button></div>
    <div style="display:flex;gap:8px;align-items:center"><button>Save</button><button style="height:44px">Cancel</button></div><div style="display:grid;grid-template-columns:1fr 1fr"><button>Left</button><button>Right</button></div>`),
  "/wide": page(`<div class="table" style="width:700px">Wide</div>`),
};
let app: Repo;
beforeAll(() => {
  const dir = gitRepo({
    "package.json": `{"type":"module"}`,
    "src/main.ts": `import { createServer } from "node:http";\nconst pages: Record<string, string> = ${JSON.stringify(PAGES)};\ncreateServer((q, s) => q.url === "/health" ? s.end("ok") : s.setHeader("content-type", "text/html").end(pages[q.url!] ?? "")).listen(Number(process.env.PORT), "127.0.0.1");\n`,
  });
  mkdirSync(path.join(dir, "node_modules"));
  writeFileSync(path.join(dir, "node_modules/.package-lock.json"), "{}");
  app = repos.insert(repo(dir, { id: "look", template: "service", origin: "created" }));
});
afterAll(async () => {
  await closeApps();
  services.close();
});
const ctx = () => ({ repo: app, readOnly: true, signal: new AbortController().signal, onTool() {} });
const see = async (input: object) => {
  const r = await callTool("look", input, ctx());
  expect(r.ok, r.text).toBe(true);
  return r;
};

test("a model can use its app and see it, and the app stands still in between", { timeout: patient(60_000) }, async () => {
  const first = await see({});
  expect(first.pictures).toHaveLength(1);
  expect(Buffer.from(first.pictures![0].data, "base64").subarray(0, 2).toString("hex")).toBe("ffd8"); // a JPEG
  expect(first.text).toMatch(/Phone, 390x844.*“Try me \d+”[\s\S]*Console error: kept in[\s\S]*Add one \| Name/);
  const ticks = async () => Number(/“Try me (\d+)”/.exec((await see({ steps: [] })).text)![1]);
  const before = await ticks();
  await new Promise((r) => setTimeout(r, 3000));
  expect((await ticks()) - before).toBeLessThan(40); // it counts twenty a second
  expect((await see({ steps: [{ do: "tap", on: "Add one" }, { do: "type", on: "Name", text: "Sam" }, { do: "look" }] })).pictures).toHaveLength(2);
  const missing = await see({ steps: [{ do: "tap", on: "Nowhere" }, { do: "tap", on: "Add one" }] });
  expect(missing.text).toContain("Step 1 (tap “Nowhere”) didn't work, so the rest were left out: nothing on the screen is called “Nowhere”");
});

test("only an app's own copy can be looked at, and only its own address", async () => {
  expect(toolsFor(ctx()).map((t) => t.name)).toContain("look");
  expect(toolsFor({ ...ctx(), repo: { ...app, path: tmp() } }).map((t) => t.name)).not.toContain("look"); // an agent's part of a team
  expect(toolsFor({ ...ctx(), repo: { ...app, template: null } }).map((t) => t.name)).not.toContain("look");
  expect((await callTool("look", { path: "https://example.com/" }, ctx())).text).toContain("Only the app's own pages");
  const mine = "http://localhost:4000";
  for (const a of ["http://localhost:4000/x", "ws://localhost:4000/hmr", "https://example.com/a.js", "data:image/png,x"]) expect(reachable(a, mine), a).toBe(true);
  for (const a of ["http://localhost:4715/", "http://127.0.0.1:80/", "http://192.168.1.1/", "http://10.0.0.2/", "http://172.20.0.1/", "http://[::1]:3000/", "http://printer.local/", "http://router/", "http://169.254.169.254/latest", "file:///etc/passwd"]) expect(reachable(a, mine), a).toBe(false);
});

test("what can't be pressed or doesn't fit is found, and what's meant to be in front isn't", { timeout: patient(90_000) }, async () => {
  const server = createServer((q, s) => void s.setHeader("content-type", "text/html").end(PAGES[q.url!] ?? ""));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  const at = (p: string) => tryOut(`http://127.0.0.1:${port}${p}`, undefined, { size: "phone", cookies: [], longest: 8000 }).then((f) => f!.map((x) => `${x.did}. ${x.saw}`));
  const [covered, fine, start, wide, uneven] = await Promise.all(["/covered", "/fine", "/start", "/wide", "/uneven"].map(at));
  server.close();
  expect(covered).toEqual([expect.stringMatching(/^On a phone: Opened \/covered\. “Fire” can be seen but not pressed\. Lying over it: <div/)]);
  expect(fine).toEqual([]);
  expect(start).toEqual([]);
  expect(wide).toEqual([expect.stringMatching(/scrolls sideways: it's 310px wider than the screen, because of <div class="table">/)]);
  expect(uneven).toEqual([expect.stringMatching(/“Easy”, “Normal”, “Hard” don't fit on one line, and the last is left alone/), expect.stringMatching(/“Save”, “Cancel” stand side by side but aren't equally tall/)]);
});

const MODEL: Record<Provider, string> = { claude: "claude-sonnet-5-6", openai: "gpt-6.2-sol", gemini: "gemini-helium", claudeplan: "claude-sonnet-5-6", googleplan: "gemini-helium", chatgpt: "gpt-6.2-sol" };
test.each(Object.keys(MODEL) as Provider[])("%s is shown the picture itself", { timeout: patient(60_000) }, async (provider) => {
  let sent = "";
  let turn = 0;
  script = ({ body }) => (turn++ ? ((sent = JSON.stringify(body)), { text: "Seen." }) : { calls: [{ name: "look", input: {} }] });
  for (const p of ["claude", "google"]) writeFileSync(path.join(programs, p, "plan.json"), JSON.stringify({ text: "Seen.", calls: [["look", {}]] }));
  const tools: string[] = [];
  const session = openSession({ provider, model: MODEL[provider], effort: "high" } as Candidate, { repo: app, system: "S", readOnly: false, signal: new AbortController().signal, onText() {}, onThinking() {}, onTool: (e) => tools.push(`${e.name} ${e.ok}`), onSpend() {} });
  expect((await session.send("Look")).trim()).toBe("Seen.");
  expect(tools).toEqual(["look true"]);
  const jpeg = "/9j/[\\w+/=]{1000}";
  if (provider === "claude") expect(sent).toMatch(new RegExp(`"type":"tool_result".*"media_type":"image/jpeg","data":"${jpeg}`));
  if (provider === "openai") expect(sent).toMatch(new RegExp(`"function_call_output".*"input_image".*"image_url":"data:image/jpeg;base64,${jpeg}`));
  if (provider === "gemini") expect(sent).toMatch(new RegExp(`"functionResponse".*"inlineData":\\{[^}]*"${jpeg}`));
  if (provider === "claudeplan" || provider === "googleplan") expect(readFileSync(path.join(programs, provider === "claudeplan" ? "claude" : "google", "seen.jsonl"), "utf8")).toMatch(new RegExp(`"type":"image","data":"${jpeg}`));
  if (provider === "chatgpt") {
    const { args, seen, refused } = JSON.parse(readFileSync(path.join(programs, "codex.json"), "utf8")) as { args: string[]; seen: string; refused: string };
    expect(seen).toMatch(new RegExp(`"type":"image","data":"${jpeg}`));
    expect(refused).toContain("There is no tool called write_file"); // its own are the ones in the sandbox
    expect(args.join(" ")).not.toMatch(/Bearer \w{20}/);
  }
});
