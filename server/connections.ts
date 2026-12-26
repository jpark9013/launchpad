import { codexStatus } from "./agent/codex.ts";
import { settings } from "./db.ts";
import { flyAccount, mintToken } from "./deploy/fly.ts";
import { neonAccount } from "./deploy/neon.ts";
import { vercelAccount } from "./deploy/vercel.ts";
import { claudeClient } from "./agent/claude.ts";
import { openaiClient } from "./agent/openai.ts";
import { geminiClient } from "./agent/gemini.ts";
import { githubAccount } from "./git.ts";
import { claudeProfile } from "./profile.ts";
import { sandboxState } from "./sandbox.ts";
import { existingSession, takeNeonKey, type SignInService } from "./signin.ts";
import type { Connections, Provider, Service } from "./types.ts";
import { vault } from "./vault.ts";

export const KEYS = {
  claude: "Claude API key",
  openai: "OpenAI API key",
  gemini: "Gemini API key",
  vercel: "Vercel token",
  neon: "Neon API key",
  fly: "Fly.io token",
} as const;

let codex = { signedIn: false, at: 0 };
export async function chatgptSignedIn(fresh = false) {
  if (fresh || Date.now() - codex.at > 60_000) codex = { signedIn: await codexStatus(), at: Date.now() };
  return codex.signedIn;
}

const has = (k: keyof typeof KEYS) => vault.has("provider", KEYS[k]);
const via = (k: "claude" | "vercel") => settings.get<"browser" | "key">(`${k}Via`, "key");
const claudeOk = () => (via("claude") === "browser" ? claudeProfile() !== null : has("claude"));

/** The first look at Windows' sandbox can take over a minute, and nobody should stare at an empty page meanwhile. A run waits for it anyway. */
const CHECKING = { problem: null, fixable: false, checking: true };
const soon = () => Promise.race([sandboxState(), new Promise<typeof CHECKING>((r) => setTimeout(() => r(CHECKING), 1500))]);

export async function connections(patient = false): Promise<Connections> {
  const [github, signedIn, vercel, claude, sandbox] = await Promise.all([githubAccount(), chatgptSignedIn(), existingSession("vercel"), existingSession("claude"), patient ? sandboxState() : soon()]);
  const accounts = settings.get<Record<string, string>>("accounts", {});
  const key = (k: keyof typeof KEYS) => ({ ok: has(k), account: accounts[k] ?? null, via: has(k) ? ("key" as const) : null, ready: null });
  return {
    github: { ok: Boolean(github), account: github, via: null, ready: null },
    claude: { ok: claudeOk(), account: null, via: claudeOk() ? via("claude") : null, ready: claude },
    chatgpt: { ok: settings.get("chatgpt", false) && signedIn, account: null, via: null, ready: signedIn ? "your ChatGPT account" : null },
    openai: key("openai"),
    gemini: key("gemini"),
    vercel: { ...key("vercel"), via: has("vercel") ? via("vercel") : null, ready: vercel },
    neon: key("neon"),
    fly: key("fly"),
    sandbox: sandbox.problem,
    sandboxFixable: sandbox.fixable,
    checking: "checking" in sandbox,
  };
}

export async function availableProviders(): Promise<Provider[]> {
  const out: Provider[] = [...(claudeOk() ? ["claude" as const] : []), ...(["openai", "gemini"] as const).filter(has)];
  if (settings.get("chatgpt", false) && (await chatgptSignedIn())) out.push("chatgpt");
  return out;
}

const remember = (service: string, account: string) => settings.set("accounts", { ...settings.get("accounts", {}), [service]: account });

/** Called once the browser part is over: proves the account works, then switches to it. */
export async function finishSignIn(s: SignInService) {
  if (s === "github") {
    if (!(await githubAccount(true))) throw new Error("GitHub didn't confirm the sign-in. Try again.");
  } else if (s === "chatgpt") {
    if (!(await chatgptSignedIn(true))) throw new Error("ChatGPT didn't confirm the sign-in. Try again.");
    settings.set("chatgpt", true);
  } else if (s === "neon") await connect("neon", takeNeonKey());
  else if (s === "fly") await connect("fly", await mintToken());
  else {
    const before = via(s);
    settings.set(`${s}Via`, "browser");
    try {
      if (s === "claude") await claudeClient().models.list({ limit: 1 });
      else remember("vercel", await vercelAccount());
    } catch (e) {
      settings.set(`${s}Via`, before);
      throw new Error((e as { status?: number }).status === 401 ? "That sign-in has ended. Press Sign in again to start a new one." : (e as Error).message.slice(0, 300));
    }
    if (s === "claude") vault.delete("provider", KEYS.claude);
  }
}

/** Stops using an account here. The service's own tool stays signed in. */
export function disconnect(s: Service) {
  if (s === "github") throw new Error("GitHub is shared with the gh tool. Run gh auth logout to sign out.");
  if (s === "chatgpt") return settings.set("chatgpt", false);
  vault.delete("provider", KEYS[s]);
  if (s === "claude" || s === "vercel") settings.set(`${s}Via`, "key");
}

/** Saves a key only after the service accepts it. */
export async function connect(service: keyof typeof KEYS, key: string) {
  const name = KEYS[service];
  const previous = vault.get("provider", name);
  const claudeWas = via("claude");
  try {
    if (service === "vercel" || service === "neon" || service === "fly") {
      const account = await { vercel: vercelAccount, neon: neonAccount, fly: flyAccount }[service](key);
      remember(service, account);
      vault.set("provider", name, key);
      if (service === "vercel") settings.set("vercelVia", "key");
      return;
    }
    vault.set("provider", name, key);
    if (service === "claude") settings.set("claudeVia", "key");
    if (service === "claude") await claudeClient().models.list({ limit: 1 });
    else if (service === "openai") await openaiClient().models.list();
    else await geminiClient().models.list({ config: { pageSize: 1 } });
  } catch (e) {
    if (service === "claude") settings.set("claudeVia", claudeWas);
    if (previous) vault.set("provider", name, previous);
    else vault.delete("provider", name);
    const status = (e as { status?: number }).status;
    throw new Error(status === 401 || status === 403 || status === 400 ? "That key was refused. Check that you copied all of it." : `Couldn't check the key: ${(e as Error).message.slice(0, 200)}`);
  }
}
