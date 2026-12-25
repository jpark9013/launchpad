import { execFile, spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { APP_DIR, DATA_DIR } from "../config.ts";
import { repos } from "../db.ts";
import { redact } from "../scan.ts";
import { cleanEnv, sandboxHome } from "../sandbox.ts";
import { AgentError, type Session, type SessionOptions } from "./index.ts";

const CODEX = process.env.LAUNCHPAD_CODEX ?? path.join(APP_DIR, "node_modules/.bin/codex");

export const codexStatus = () =>
  new Promise<boolean>((resolve) => execFile(CODEX, ["login", "status"], { timeout: 15_000 }, (e, out, err) => resolve(!e && /logged in using chatgpt/i.test(out + err))));

let login: ReturnType<typeof spawn> | undefined;
/** Opens OpenAI's own sign-in page in the browser. Launchpad never sees the password or tokens. */
export function codexLogin() {
  login?.kill();
  login = spawn(CODEX, ["login"], { stdio: "ignore" });
  const child = login;
  child.on("error", () => {});
  setTimeout(() => child.kill(), 10 * 60_000).unref();
}

/**
 * Codex's own sandbox lets commands read the whole disk by default. This profile matches ours:
 * the home folder and other repos are unreadable, and the network is off, because with it on
 * commands could reach the Docker socket and escape.
 */
function permissions(repo: { id: string; path: string }, readOnly: boolean) {
  const home = sandboxHome(repo.id);
  const fsRules: Record<string, unknown> = { [homedir()]: "deny", [realpathSync(DATA_DIR)]: "deny", "/Volumes": "deny", "/private/tmp": "deny", "/usr/bin/security": "deny", "/usr/bin/osascript": "deny" };
  for (const r of repos.all()) if (r.path !== repo.path && !repo.path.startsWith(`${r.path}/`)) fsRules[r.path] = "deny";
  fsRules[home] = "write";
  fsRules[":workspace_roots"] = { ".": readOnly ? "read" : "write", "**/.env": "deny", "**/.env.local": "deny", "**/.env.*.local": "deny", "**/.env.production": "deny", "**/.env.development": "deny" };
  const toml = (v: unknown): string => (typeof v === "string" ? JSON.stringify(v) : `{${Object.entries(v as object).map(([k, x]) => `${JSON.stringify(k)}=${toml(x)}`).join(",")}}`);
  const shell = cleanEnv(home);
  return [
    'default_permissions="launchpad"',
    `permissions.launchpad.extends="${readOnly ? ":read-only" : ":workspace"}"`,
    `permissions.launchpad.filesystem=${toml(fsRules)}`,
    "permissions.launchpad.network.enabled=false",
    'approval_policy="never"',
    'shell_environment_policy.inherit="none"',
    `shell_environment_policy.set=${toml(shell)}`,
  ].flatMap((c) => ["-c", c]);
}

interface CodexEvent {
  type: string;
  thread_id?: string;
  message?: string;
  error?: { message: string };
  usage?: { input_tokens: number; cached_input_tokens?: number; output_tokens: number };
  item?: { type: string; text?: string; command?: string; aggregated_output?: string; exit_code?: number | null; status?: string; changes?: { path: string; kind: string }[]; message?: string };
}

export async function runCodex(args: string[], prompt: string, o: { cwd: string; signal?: AbortSignal; onEvent: (e: CodexEvent) => void }) {
  const child = spawn(CODEX, args, {
    cwd: o.cwd,
    env: { PATH: cleanEnv("/")["PATH"], HOME: homedir(), TMPDIR: tmpdir(), ...(process.env.CODEX_HOME ? { CODEX_HOME: process.env.CODEX_HOME } : {}) },
    signal: o.signal,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-4000)));
  const exit = new Promise<number | null>((resolve, reject) => (child.on("error", reject), child.on("close", resolve)));
  exit.catch(() => {}); // awaited below; this only prevents an unhandled rejection in between
  child.stdin.on("error", () => {});
  child.stdin.end(prompt);
  let failure = "";
  for await (const line of createInterface({ input: child.stdout })) {
    let e: CodexEvent;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.type === "turn.failed") failure = e.error?.message ?? "Codex couldn't finish.";
    else if (e.type === "error") failure = e.message ?? "Codex reported an error.";
    else if (e.type === "turn.completed") failure = "";
    o.onEvent(e);
  }
  const code = await exit;
  o.signal?.throwIfAborted();
  if (failure || code !== 0) throw new AgentError(redact(failure || stderr.trim() || `Codex exited with code ${code}.`));
}

/** Codex reports commands as `/bin/zsh -lc '...'`; show the part that matters. */
const unwrap = (c: string) => /^\S*\/(?:zsh|bash|sh) -l?c (['"]?)([\s\S]*)\1$/.exec(c)?.[2] ?? c;

export class CodexSession implements Session {
  private thread: string | null = null;
  private o: SessionOptions;
  constructor(o: SessionOptions) {
    this.o = o;
  }

  async send(prompt: string) {
    const { o } = this;
    const flags = ["--json", "--ignore-user-config", "--ignore-rules", "-m", o.model.id, "--effort", o.effort, "--reasoning-summary", "auto", ...permissions(o.repo, o.readOnly)];
    const args = this.thread ? ["exec", "-C", o.repo.path, ...flags, "resume", this.thread, "-"] : ["exec", "-C", o.repo.path, ...flags, "-"];
    const note = "Your shell has no network access: don't install packages from it. Edit package.json when you need a dependency; Launchpad installs it and runs `npm run check` after your turn, then sends you any failure.";
    let last = "";
    const setThread = (id: string) => (this.thread = id);
    await runCodex(args, this.thread ? prompt : `${o.system}\n\n${note}\n\n${prompt}`, {
      cwd: o.repo.path,
      signal: o.signal,
      onEvent(e) {
        const i = e.item;
        if (e.type === "thread.started" && e.thread_id) setThread(e.thread_id);
        if (e.usage) o.onUsage({ input: e.usage.input_tokens, cached: e.usage.cached_input_tokens ?? 0, output: e.usage.output_tokens });
        if (e.type !== "item.completed" || !i) return;
        if (i.type === "agent_message" && i.text) o.onText(`${(last = i.text)}\n\n`);
        else if (i.type === "reasoning" && i.text) o.onThinking(i.text);
        else if (i.type === "command_execution") o.onTool({ name: "run_command", detail: redact(unwrap(i.command ?? "")).slice(0, 300), ok: i.exit_code === 0, output: redact(i.aggregated_output ?? "").slice(-4000) });
        else if (i.type === "file_change") for (const c of i.changes ?? []) o.onTool({ name: c.kind === "add" ? "write_file" : c.kind === "delete" ? "delete_file" : "edit_file", detail: path.relative(o.repo.path, c.path) || c.path, ok: i.status !== "failed" });
      },
    });
    return last;
  }
}

/** A one-off structured answer with no repo access. */
export function codexJson(model: string, prompt: string, schema: object, signal?: AbortSignal) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "launchpad-plan-")));
  const file = path.join(dir, "schema.json");
  writeFileSync(file, JSON.stringify(schema));
  let text = "";
  const args = ["exec", "-C", dir, "--skip-git-repo-check", "--ephemeral", "--json", "--ignore-user-config", "--ignore-rules", "--sandbox", "read-only", "-m", model, "--effort", "medium", "--output-schema", file, "-"];
  return runCodex(args, prompt, { cwd: dir, signal, onEvent: (e) => void (e.item?.type === "agent_message" && e.item.text && (text = e.item.text)) })
    .then(() => text)
    .finally(() => rmSync(dir, { recursive: true, force: true }));
}
