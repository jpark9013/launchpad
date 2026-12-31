import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { claudeEnv, claudeStatus } from "./agent/claudeplan.ts";
import { codexLogin, codexStatus, prepareCodex } from "./agent/codex.ts";
import { googleEnv, googleStatus } from "./agent/googleplan.ts";
import { DATA_DIR, WEB } from "./config.ts";
import { settings } from "./db.ts";
import { flyctl, flyEnv, LOGIN_DIR } from "./deploy/fly.ts";
import { killTree, openWith, OS } from "./platform.ts";
import { claudeProfile } from "./profile.ts";
import { redact } from "./scan.ts";
import { installed, tool, type ToolName } from "./tools.ts";
import type { PlanProvider, SignIn } from "./types.ts";
import { vault } from "./vault.ts";

/**
 * Browser sign-in, always on the service's own page and through its own tool, so Launchpad
 * never sees a password. OpenAI's and Google's APIs aren't here: neither lets another app sign
 * in for API use, so those take a key. A plan at either, or at Anthropic, is used through that
 * company's own program (see agent/desk.ts), which is allowed.
 */
export type SignInService = "github" | "vercel" | "neon" | "claude" | PlanProvider | "fly";
const run = promisify(execFile);
/** These end at an address on the computer they run on. */
const AT_HOME: SignInService[] = ["neon", "claude", "claudeplan", "googleplan"];
const live = new Map<SignInService, { state: SignIn; child?: ChildProcess }>();

export const signInState = (s: SignInService): SignIn => live.get(s)?.state ?? { state: "idle" };

export function cancelSignIn(s: SignInService) {
  const l = live.get(s);
  if (l?.child) killTree(l.child);
  live.delete(s);
}

/** The session the person already has with a tool, if any: then one click is enough. */
export async function existingSession(s: SignInService): Promise<string | null> {
  if (s === "chatgpt") return (await codexStatus()) ? "your ChatGPT account" : null;
  if (s === "claudeplan") return (await claudeStatus()) ? "your Claude account" : null;
  if (s === "googleplan") return (await googleStatus()) ? "your Google account" : null;
  if (s === "vercel") {
    const a = readVercel();
    return a && installed("vercel") ? (a.cachedUser?.username ?? "your Vercel account") : null;
  }
  if (s === "claude") {
    const profile = claudeProfile();
    return profile ? "your Claude Console account" : null;
  }
  return null;
}

export async function signIn(s: SignInService, finish: (s: SignInService) => Promise<void>, usage = false): Promise<SignIn> {
  if (WEB && AT_HOME.includes(s)) throw new Error("This sign-in only works on your own computer. Use a key here.");
  // Trying again after a failure means the saved session was no good, so start a new one.
  const retry = signInState(s).state === "failed";
  cancelSignIn(s);
  const entry: { state: SignIn; child?: ChildProcess } = { state: { state: "preparing" } };
  live.set(s, entry);
  const current = () => live.get(s) === entry;
  const settle = (state: SignIn) => void (current() && (entry.state = state));
  void (async () => {
    try {
      if (retry || !(await existingSession(s))) await browser(s, entry, settle, usage, retry);
      if (!current()) return;
      await finish(s);
      settle({ state: "done" });
    } catch (e) {
      settle({ state: "failed", error: redact((e as Error).message) });
    }
  })();
  return entry.state;
}

const COMMANDS: Record<Exclude<SignInService, "chatgpt">, { tool: ToolName; args: string[]; env?: Record<string, string>; only?: () => Record<string, string> }> = {
  github: { tool: "gh", args: ["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web", "--skip-ssh-key"] },
  vercel: { tool: "vercel", args: ["login"] },
  // A key made for Launchpad alone, so it can be revoked in Neon without touching anything else.
  neon: { tool: "neon", args: ["profile", "create", "launchpad", "--mint", "--no-analytics", "--config-dir", path.join(DATA_DIR, "neon-login")] },
  // Signs in to a folder of Launchpad's own; finishSignIn trades that for a narrower token.
  fly: { tool: "flyctl", args: ["auth", "login"] },
  // A profile of its own: the default one is also read by Claude Code and other tools.
  claude: { tool: "ant", args: ["auth", "login", "--profile", "launchpad"], env: { ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "" } },
  // The sign-ins themselves stay with these two programs.
  claudeplan: { tool: "claude", args: ["auth", "login", "--claudeai"], only: claudeEnv },
  googleplan: { tool: "antigravity", args: ["login"], only: googleEnv },
};

/** Adds to the sign-in that's already there what reading the bill takes. */
const GITHUB_USAGE: (typeof COMMANDS)["github"] = { tool: "gh", args: ["auth", "refresh", "--hostname", "github.com", "--scopes", "user"] };

async function browser(s: SignInService, entry: { child?: ChildProcess; state: SignIn }, settle: (s: SignIn) => void, usage = false, retry = false) {
  if (s === "chatgpt") {
    await prepareCodex();
    if (live.get(s) !== entry || (!retry && await codexStatus())) return;
    settle({ state: "waiting" });
    codexLogin(WEB ? (out) => {
      const found = parseSignIn("chatgpt", out);
      if (found) settle({ state: "waiting", ...found });
    } : undefined);
    for (let i = 0; i < 300; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      if (live.get(s) !== entry) return;
      if (await codexStatus()) return;
    }
    throw new Error("The sign-in wasn't finished in time. Try again.");
  }
  const c = usage && s === "github" ? GITHUB_USAGE : COMMANDS[s];
  const [file, ...first] = await (s === "fly" ? flyctl() : tool(c.tool));
  if (live.get(s) !== entry) return;
  // Only now that the program is here can it say whether the person is signed in to it already.
  if (c.only && !retry && (await existingSession(s))) return;
  const env: NodeJS.ProcessEnv = s === "fly" ? flyEnv(LOGIN_DIR) : (c.only?.() ?? { ...process.env, ...c.env });
  if (c.env) for (const k of Object.keys(c.env)) if (!c.env[k]) delete env[k];
  // stdin stays open and silent: `ant` gives up when it closes.
  const child = spawn(file, [...first, ...c.args], { env, detached: OS !== "windows", stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  entry.child = child;
  settle({ state: "waiting" });
  let out = "";
  let opened = false;
  const read = (d: Buffer) => {
    out = (out + d).slice(-20_000);
    const found = parseSignIn(s, out);
    if (!found) return;
    settle({ state: "waiting", ...found });
    // These two print an address but, without a terminal, leave opening it to us.
    if (!opened && (s === "github" || s === "vercel")) openWith(found.url);
    opened = true;
  };
  child.stdout.on("data", read);
  child.stderr.on("data", read);
  const timer = setTimeout(() => killTree(child), 10 * 60_000);
  const code = await new Promise<number | null>((resolve, reject) => (child.on("error", reject), child.on("exit", resolve))).finally(() => clearTimeout(timer));
  entry.child = undefined;
  if (code !== 0 && live.get(s) === entry) throw new Error(code === null ? "The sign-in wasn't finished in time. Try again." : `The sign-in didn't finish: ${out.trim().split("\n").slice(-3).join(" ").slice(-300)}`);
}

/** The address and any code to type, from a tool's output. Only the service's own site counts. */
export function parseSignIn(s: SignInService, out: string): { url: string; code?: string } | null {
  const site = { github: /https:\/\/github\.com\/login\/device\S*/, vercel: /https:\/\/vercel\.com\/\S+/, neon: /https:\/\/oauth2\.neon\.tech\/\S+(?=\s)/, claude: /https:\/\/platform\.claude\.com\/\S+(?=\s)/, claudeplan: /https:\/\/(?:claude\.ai|claude\.com|platform\.claude\.com)\/\S+(?=\s)/, googleplan: /https:\/\/accounts\.google\.com\/\S+(?=\s)/, fly: /https:\/\/fly\.io\/app\/auth\/\S+(?=\s)/, chatgpt: /https:\/\/auth\.openai\.com\/[\w/.-]+/ }[s];
  out = out.replace(/\x1b\[[0-9;]*m/g, "");
  const url = site.exec(out)?.[0];
  if (!url) return null;
  const code = s === "github" ? /\b[0-9A-F]{4}-[0-9A-F]{4}\b/.exec(out)?.[0] : s === "vercel" ? /user_code=([A-Z0-9-]+)/.exec(url)?.[1] : s === "chatgpt" ? /\b[A-Z0-9]{4}-[A-Z0-9]{4,5}\b/.exec(out)?.[0] : undefined;
  return { url, code };
}

/* ---------- Picking up what the tools saved ---------- */

export function takeNeonKey(dir = path.join(DATA_DIR, "neon-login")): string {
  for (const f of existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: "utf8" }) : []) {
    if (!f.endsWith(".json")) continue;
    const { api_key } = JSON.parse(readFileSync(path.join(dir, f), "utf8")) as { api_key?: unknown };
    if (typeof api_key !== "string" || !api_key) continue;
    rmSync(dir, { recursive: true, force: true }); // from here on it lives in the vault only
    return api_key;
  }
  throw new Error("Neon signed in but didn't hand over a key. Paste one instead.");
}

/* Vercel: its CLI keeps a short-lived token and renews it, so read it fresh each time. */

interface VercelAuth { token?: string; expiresAt?: number; cachedUser?: { username?: string } }
const vercelFiles = () => {
  if (process.env.LAUNCHPAD_VERCEL_AUTH) return [process.env.LAUNCHPAD_VERCEL_AUTH];
  const roaming = process.env.APPDATA ?? path.join(homedir(), "AppData/Roaming");
  const dirs = {
    mac: [path.join(homedir(), "Library/Application Support/com.vercel.cli")],
    linux: [path.join(process.env.XDG_DATA_HOME ?? path.join(homedir(), ".local/share"), "com.vercel.cli")],
    windows: [path.join(roaming, "com.vercel.cli/Data"), path.join(roaming, "xdg.data/com.vercel.cli"), path.join(roaming, "com.vercel.cli")],
  }[OS];
  return dirs.map((d) => path.join(d, "auth.json"));
};
function readVercel(): VercelAuth | null {
  for (const f of vercelFiles()) {
    try {
      const a = JSON.parse(readFileSync(f, "utf8")) as VercelAuth;
      if (a.token) return a;
    } catch {
      // not this one
    }
  }
  return null;
}
let renewing: Promise<unknown> | undefined;
export async function vercelToken(): Promise<string | null> {
  if (settings.get<string>("vercelVia", "key") !== "browser") return vault.get("provider", "Vercel token");
  let a = readVercel();
  if (a?.expiresAt && a.expiresAt * 1000 < Date.now() + 60_000) {
    const [file, ...first] = await tool("vercel");
    renewing ??= run(file, [...first, "whoami"], { timeout: 60_000 }).catch(() => {}).finally(() => (renewing = undefined));
    await renewing;
    a = readVercel();
    if (!a?.expiresAt || a.expiresAt * 1000 < Date.now()) throw new Error("Your Vercel sign-in has ended. Sign in again in the Marketplace.");
  }
  if (!a?.token) throw new Error("Your Vercel sign-in has ended. Sign in again in the Marketplace.");
  // A copy in the vault is what lets the leak scanner and log filter recognise it.
  if (vault.get("provider", "Vercel token") !== a.token) vault.set("provider", "Vercel token", a.token);
  return a.token;
}
