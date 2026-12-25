import { execFile, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { killTree, OS, real } from "../platform.ts";
import { redact } from "../scan.ts";
import { cleanEnv, CODEX, codexPermissions, sandboxHome, settle, turn } from "../sandbox.ts";
import { AgentError, type Session, type SessionOptions } from "./index.ts";

const [codex, ...codexArgs] = CODEX;
export const codexStatus = () =>
  // The tests turn this off so they can never use up the person's own plan.
  process.env.LAUNCHPAD_NO_CHATGPT ? Promise.resolve(false) : new Promise<boolean>((resolve) => execFile(codex, [...codexArgs, "login", "status"], { timeout: 15_000 }, (e, out, err) => resolve(!e && /logged in using chatgpt/i.test(out + err))));

let login: ReturnType<typeof spawn> | undefined;
/** Opens OpenAI's own sign-in page in the browser. Launchpad never sees the password or tokens. */
export function codexLogin() {
  login?.kill();
  login = spawn(codex, [...codexArgs, "login"], { stdio: "ignore" });
  const child = login;
  child.on("error", () => {});
  setTimeout(() => child.kill(), 10 * 60_000).unref();
}

/** Codex lets commands write to its temp folder, so it must not be the one every app shares. */
export const codexTmp = (repoId: string) => path.join(sandboxHome(repoId), "tmp");

interface CodexEvent {
  type: string;
  thread_id?: string;
  message?: string;
  error?: { message: string };
  usage?: { input_tokens: number; cached_input_tokens?: number; output_tokens: number };
  item?: { type: string; text?: string; command?: string; aggregated_output?: string; exit_code?: number | null; status?: string; changes?: { path: string; kind: string }[]; message?: string };
}

export async function runCodex(args: string[], prompt: string, o: { repoId: string; cwd: string; signal?: AbortSignal; onEvent: (e: CodexEvent) => void }) {
  const child = spawn(codex, [...codexArgs, ...args], {
    cwd: o.cwd,
    env: { ...cleanEnv(homedir()), TMPDIR: codexTmp(o.repoId), TEMP: codexTmp(o.repoId), TMP: codexTmp(o.repoId), ...(process.env.CODEX_HOME ? { CODEX_HOME: process.env.CODEX_HOME } : {}) },
    detached: OS !== "windows",
    stdio: ["pipe", "pipe", "pipe"],
  });
  // Codex is a wrapper around a native binary, so stopping it means stopping the whole group.
  const stop = () => killTree(child);
  if (o.signal?.aborted) stop();
  o.signal?.addEventListener("abort", stop, { once: true });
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
  const code = await exit.finally(() => o.signal?.removeEventListener("abort", stop));
  o.signal?.throwIfAborted();
  if (failure || code !== 0) throw new AgentError(redact(failure || stderr.trim() || `Codex exited with code ${code}.`));
}

/** Codex reports commands as `/bin/zsh -lc '...'` with shell quoting; show the script itself. */
export function unwrap(c: string) {
  const script = /^\S*\/(?:zsh|bash|sh) -l?c ([\s\S]*)$/.exec(c)?.[1];
  return script?.replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"|\\(.)/g, (_, single, double, bare) => single ?? double?.replace(/\\(["\\$`])/g, "$1") ?? bare) ?? c;
}

export class CodexSession implements Session {
  private thread: string | null = null;
  private o: SessionOptions;
  constructor(o: SessionOptions) {
    this.o = o;
  }

  async send(prompt: string) {
    const { o } = this;
    const done = await turn(o.repo.path, o.signal);
    try {
      await settle(o.repo, process.env.CODEX_HOME ?? path.join(homedir(), ".codex"));
      return await this.sendNow(prompt);
    } finally {
      done();
    }
  }

  private async sendNow(prompt: string) {
    const { o } = this;
    const flags = ["--json", "--ignore-user-config", "--ignore-rules", "-m", o.model.id, "--effort", o.effort, "--reasoning-summary", "auto", ...codexPermissions(o.repo, { readOnly: o.readOnly, network: false })];
    const args = this.thread ? ["exec", "-C", o.repo.path, ...flags, "resume", this.thread, "-"] : ["exec", "-C", o.repo.path, ...flags, "-"];
    const note = "Your shell has no network access and can't open a port, so installs, production builds and `npm run check` fail in it. Don't run them, whatever is said above; use the type checker and any unit tests. Edit package.json when you need a dependency. After your turn Launchpad installs, runs the full check and sends you any failure.";
    let last = "";
    const setThread = (id: string) => (this.thread = id);
    await runCodex(args, this.thread ? prompt : `${o.system}\n\n${note}\n\n${prompt}`, {
      repoId: o.repo.id,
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
export async function codexJson(model: string, prompt: string, schema: object, signal?: AbortSignal) {
  const dir = real(mkdtempSync(path.join(tmpdir(), "launchpad-plan-")));
  const file = path.join(dir, "schema.json");
  writeFileSync(file, JSON.stringify(schema));
  let text = "";
  const done = await turn(dir, signal);
  const args = ["exec", "-C", dir, "--skip-git-repo-check", "--ephemeral", "--json", "--ignore-user-config", "--ignore-rules", ...codexPermissions({ id: "plan", path: dir }, { readOnly: true, network: false }), "-m", model, "--effort", "medium", "--output-schema", file, "-"];
  return runCodex(args, prompt, { repoId: "plan", cwd: dir, signal, onEvent: (e) => void (e.item?.type === "agent_message" && e.item.text && (text = e.item.text)) })
    .then(() => text)
    .finally(() => (done(), rmSync(dir, { recursive: true, force: true })));
}
