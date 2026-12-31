import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DATA_DIR } from "../config.ts";
import type { Media, Message } from "../files.ts";
import { basics } from "../mcp.ts";
import { MODELS } from "../models.ts";
import { real } from "../platform.ts";
import { installed, tool } from "../tools.ts";
import { failed, ProgramSession, runProgram } from "./desk.ts";
import type { Door } from "./door.ts";
import { AgentError } from "./index.ts";

/**
 * Gemini on the person's own Google account, through Google's own Antigravity program, unmodified
 * and signed in by them on Google's page. Google allows running it like this, but not using its
 * sign-in in any other way, so Launchpad never reads or stores that.
 */
export const googleEnv = (): Record<string, string> => ({ ...basics(), AGY_CLI_DISABLE_AUTO_UPDATE: "1" });

const query = (args: string[], ms: number) => new Promise<{ ok: boolean; out: string }>((resolve) => {
  const program = installed("antigravity");
  if (!program) return resolve({ ok: false, out: "" });
  const [file, ...first] = program;
  execFile(file, [...first, ...args], { env: googleEnv(), cwd: home(), timeout: ms, windowsHide: true }, (e, out) => resolve({ ok: !e, out }));
});
export const googleStatus = async () => (await query(["login", "--status"], 20_000)).ok;

/** Which models an account gets depends on its plan. Null when the answer can't be read. */
export async function googleMissing(): Promise<string[] | null> {
  const { ok, out } = await query(["models"], 30_000);
  const ours = MODELS.filter((m) => m.provider === "googleplan");
  const there = ours.filter((m) => out.includes(m.id) || out.includes(m.label.replace(/ \(.*/, "")));
  return ok && there.length ? ours.filter((m) => !there.includes(m)).map((m) => m.id) : null;
}

const home = (name = "google") => {
  const dir = path.join(DATA_DIR, "plans", name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return real(dir);
};

/** Tool servers the person set up for this program themselves. They aren't for Launchpad's models. */
function others(): string[] {
  try {
    return Object.keys((JSON.parse(readFileSync(path.join(homedir(), ".gemini/config/mcp_config.json"), "utf8")) as { mcpServers?: object }).mcpServers ?? {}).filter((n) => n !== "launchpad");
  } catch {
    return [];
  }
}
/**
 * Its own tools can't be hidden, so every one that reads, writes, runs or fetches is refused.
 * read_file has to be named: without that it opens files anywhere, whatever the other settings say.
 */
export const sealed = (cwd: string, servers = others()) => ({
  allowNonWorkspaceAccess: false, toolPermission: "request-review", trustedWorkspaces: [cwd],
  permissions: { allow: ["mcp(launchpad/*)"], deny: ["read_file(*)", "write_file(*)", "command(*)", "unsandboxed(*)", "read_url(*)", "execute_url(*)", "download_url(*)", ...servers.map((n) => `mcp(${n}/*)`)] },
});

interface Event {
  event: "init" | "step_update" | "result";
  conversation_id?: string;
  step_update?: { conversation_id?: string; step_type?: string; text_delta?: string; thinking_delta?: string };
  result?: { status?: string; response?: string; error?: string; structured_output?: unknown; usage?: { input_tokens?: number; output_tokens?: number; thinking_tokens?: number; cache_read_tokens?: number } };
}

async function ask(args: string[], text: string, o: { cwd: string; signal?: AbortSignal; onEvent?: (e: Event) => void }) {
  let end: Event["result"];
  const { code, stderr } = await runProgram<Event>(await tool("antigravity"), ["--input-format", "stream-json", "--output-format", "stream-json", "--no-server", "--disable-slash-commands", "--settings", JSON.stringify(sealed(o.cwd)), ...args], {
    cwd: o.cwd, env: googleEnv(), signal: o.signal, input: `${JSON.stringify({ event: "user", message: { role: "user", content: text } })}\n`,
    onEvent(e) {
      if (e.event === "result") end = e.result;
      o.onEvent?.(e);
    },
  });
  if (end?.status === "SUCCESS" && code === 0) return end;
  const said = end?.error || stderr;
  if (/sign in|not signed in|not authenticated/i.test(said)) throw new AgentError("Your Google sign-in has ended. Sign in again in Settings.");
  throw failed("Gemini", said);
}

export class GooglePlanSession extends ProgramSession {
  protected readonly direct = false;
  /** It counts from the start of the conversation, so what was counted before is taken off. */
  private counted = { input: 0, cached: 0, output: 0 };
  private folder = `google-${randomBytes(6).toString("hex")}`;

  protected async turn(message: Message, door: Door) {
    const { o } = this;
    const cwd = home(this.folder);
    try {
      mkdirSync(path.join(cwd, ".agents"), { recursive: true });
      // Its name for a tool may have at most 64 characters, and "mcp_launchpad_" is part of it.
      const tools = Object.fromEntries(door.tools.filter((t) => t.length <= 50).map((t) => [t, { eager: true }]));
      writeFileSync(path.join(cwd, ".agents/mcp_config.json"), JSON.stringify({ mcpServers: { launchpad: { serverUrl: door.url, headers: { Authorization: `Bearer ${door.token}` }, timeoutSeconds: -1, tools } } }), { mode: 0o600 });
      const note = "Work only with the tools named mcp_launchpad_…. They work in the repo, with paths relative to its root. Your built-in tools for files, commands, web pages, helpers, schedules and workflows are refused here. Don't write artifacts. The folder you were started in is empty and has nothing to do with the request.";
      let main = this.thread;
      const end = await ask(["--model", o.model.id, "--effort", o.effort, ...(this.thread ? ["--conversation", this.thread] : [])], this.thread ? message.text : `${o.system}\n\n${note}\n\n${message.text}`, {
        cwd, signal: o.signal,
        onEvent(e) {
          if (e.event === "init") main ??= e.conversation_id ?? null;
          const u = e.step_update;
          // A helper it started talks in a conversation of its own.
          if (u?.step_type !== "agent_response" || (u.conversation_id && main && u.conversation_id !== main)) return;
          if (u.text_delta) o.onText(u.text_delta);
          if (u.thinking_delta) o.onThinking(u.thinking_delta);
        },
      });
      this.thread = main;
      const u = end.usage ?? {};
      const cached = u.cache_read_tokens ?? 0;
      const total = { input: (u.input_tokens ?? 0) + cached, cached, output: (u.output_tokens ?? 0) + (u.thinking_tokens ?? 0) };
      o.onUsage({ input: total.input - this.counted.input, cached: total.cached - this.counted.cached, output: total.output - this.counted.output });
      this.counted = total;
      return end.response?.trim() ?? "";
    } finally {
      rmSync(cwd, { recursive: true, force: true }); // it holds the secret for this turn
    }
  }
}

/** A one-off structured answer. It can't be shown pictures this way, so then another model is asked. */
export async function googlePlanJson(model: string, prompt: string, schema: object, media: Media[] = [], signal?: AbortSignal) {
  if (media.length) throw new Error("it can't look at attachments here");
  const cwd = home(`google-${randomBytes(6).toString("hex")}`);
  try {
    const end = await ask(["--model", model, "--effort", "medium", "--json-schema", JSON.stringify(schema)], `Answer this with the finish tool and use no other tool.\n\n${prompt}`, { cwd, signal });
    return end.structured_output === undefined ? (end.response ?? "") : JSON.stringify(end.structured_output);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
