// Stands in for Claude Code and for Antigravity: the same questions and answers, no account and no network.
// Its folder holds what it should do (plan.json), whether it's signed in, and what it was asked (asked.jsonl).
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const google = process.argv[1].includes("google");
const here = path.dirname(process.argv[1]);
const at = (f) => path.join(here, f);
const args = process.argv.slice(2);
const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const say = (e) => console.log(JSON.stringify(e));
const signedIn = existsSync(at("signed-in"));

if (args[0] === "auth" && args[1] === "status") (say({ loggedIn: signedIn, authMethod: signedIn ? "claude.ai" : "none" }), process.exit(signedIn ? 0 : 1));
if (args[0] === "login" && args[1] === "--status") process.exit(signedIn ? 0 : 1);
if (args[0] === "models") (console.log(existsSync(at("models")) ? readFileSync(at("models"), "utf8") : "gemini-helium-high\ngemini-4-neon-high"), process.exit(0));
if (args.includes("login")) {
  console.log(google ? "visit:\n\n  https://accounts.google.com/o/oauth2/auth?x=1\n" : "visit:\nhttps://claude.ai/oauth/authorize?x=1\n");
  await new Promise((r) => setTimeout(r, 1500));
  writeFileSync(at("signed-in"), "");
  process.exit(0);
}

let input = "";
for await (const d of process.stdin) input += d;
const plan = existsSync(at("plan.json")) ? JSON.parse(readFileSync(at("plan.json"), "utf8")) : {};
const schema = flag("--json-schema");
const door = google
  ? !schema && JSON.parse(readFileSync(".agents/mcp_config.json", "utf8")).mcpServers.launchpad
  : flag("--mcp-config") && JSON.parse(flag("--mcp-config").replace("${LAUNCHPAD_DOOR}", process.env.LAUNCHPAD_DOOR)).mcpServers.launchpad;
appendFileSync(at("asked.jsonl"), `${JSON.stringify({ args, input: JSON.parse(input), env: Object.keys(process.env), door })}\n`);

const turns = flag("--conversation") ? 2 : 1;
let id = 0;
async function mcp(method, params) {
  const r = await fetch(door.url ?? door.serverUrl, { method: "POST", headers: { ...door.headers, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
  const text = await r.text();
  return JSON.parse(text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: ")).slice(6));
}
const thread = flag("--resume") ?? flag("--conversation") ?? "thread-1";
say(google ? { event: "init", conversation_id: thread, init: {} } : { type: "system", subtype: "init", session_id: thread });
// A number is for how many seconds, once.
if (typeof plan.limit === "number") writeFileSync(at("plan.json"), JSON.stringify({ ...plan, limit: undefined }));
if (plan.limit) (say({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour", resetsAt: Math.round(Date.now() / 1000) + (plan.limit === true ? 3600 : plan.limit) } }), say({ type: "result", subtype: "success", is_error: true, result: "You've hit your session limit" }), process.exit(1));

const seen = [];
if (door) {
  await mcp("initialize", { protocolVersion: "2025-06-18" });
  seen.push((await mcp("tools/list")).result.tools.map((t) => t.name));
  for (const [name, input] of plan.calls ?? []) seen.push((await mcp("tools/call", { name, arguments: input })).result);
}
appendFileSync(at("seen.jsonl"), `${JSON.stringify(seen)}\n`);
const text = plan.text ?? "Done.";
const answer = schema ? plan.answer : undefined;
if (google) {
  say({ event: "step_update", step_update: { conversation_id: "a-helper", step_type: "agent_response", text_delta: "not for the person" } });
  say({ event: "step_update", step_update: { conversation_id: thread, step_type: "agent_response", text_delta: text } });
  say({ event: "result", result: { status: "SUCCESS", response: text, structured_output: answer, usage: { input_tokens: 80 * turns, output_tokens: 10 * turns, thinking_tokens: 5 * turns, cache_read_tokens: 20 * turns } } });
} else {
  say({ type: "rate_limit_event", rate_limit_info: { status: "allowed", rateLimitType: "five_hour", utilization: 0.25, resetsAt: Math.round(Date.now() / 1000) + 3600 } });
  say({ type: "assistant", message: { content: [{ type: "thinking", thinking: "" }, { type: "text", text }] } });
  say({ type: "result", subtype: "success", is_error: false, result: text, structured_output: answer, session_id: thread, usage: { input_tokens: 80, cache_read_input_tokens: 20, output_tokens: 10 } });
}
