import { claudeStatus } from "./agent/claudeplan.ts";
import { codexStatus } from "./agent/codex.ts";
import { googleMissing, googleStatus } from "./agent/googleplan.ts";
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
import { setMissing } from "./models.ts";
import { onPlan, PLANS } from "./plans.ts";
import type { Connection, Connections, PlanProvider, Provider, Service } from "./types.ts";
import { vault } from "./vault.ts";

export const KEYS = {
  claude: "Claude API key",
  openai: "OpenAI API key",
  gemini: "Gemini API key",
  vercel: "Vercel token",
  neon: "Neon API key",
  fly: "Fly.io token",
} as const;

const STATUS: Record<PlanProvider, () => Promise<boolean>> = { chatgpt: codexStatus, claudeplan: claudeStatus, googleplan: googleStatus };
const known = new Map<PlanProvider, { at: number; signedIn: Promise<boolean> }>();
/** Asks the plan's own program, at most once a minute. */
export function signedIn(p: PlanProvider, fresh = false) {
  let k = known.get(p);
  if (fresh || !k || Date.now() - k.at > 60_000) known.set(p, (k = { at: Date.now(), signedIn: STATUS[p]() }));
  return k.signedIn;
}
const plans = Object.keys(PLANS) as PlanProvider[];
/** Only the ones the person chose to use here. */
const planOk = async (p: PlanProvider) => settings.get<boolean>(p, false) && (await signedIn(p));

const has = (k: keyof typeof KEYS) => vault.has("provider", KEYS[k]);
const via = (k: "claude" | "vercel") => settings.get<"browser" | "key">(`${k}Via`, "key");
const claudeOk = () => (via("claude") === "browser" ? claudeProfile() !== null : has("claude"));

/** The first look at Windows' sandbox can take over a minute, and nobody should stare at an empty page meanwhile. A run waits for it anyway. */
const CHECKING = { problem: null, fixable: false, checking: true };
const soon = () => Promise.race([sandboxState(), new Promise<typeof CHECKING>((r) => setTimeout(() => r(CHECKING), 1500))]);

export async function connections(patient = false): Promise<Connections> {
  const [github, vercel, claude, sandbox, ...on] = await Promise.all([githubAccount(), existingSession("vercel"), existingSession("claude"), patient ? sandboxState() : soon(), ...plans.map((p) => signedIn(p))]);
  const plan = (p: PlanProvider): Connection => {
    const there = on[plans.indexOf(p)];
    return { ok: settings.get<boolean>(p, false) && there, account: null, via: null, ready: there ? { chatgpt: "your ChatGPT account", claudeplan: "your Claude account", googleplan: "your Google account" }[p] : null };
  };
  const accounts = settings.get<Record<string, string>>("accounts", {});
  const key = (k: keyof typeof KEYS) => ({ ok: has(k), account: accounts[k] ?? null, via: has(k) ? ("key" as const) : null, ready: null });
  return {
    github: { ok: Boolean(github), account: github, via: null, ready: null },
    claude: { ok: claudeOk(), account: null, via: claudeOk() ? via("claude") : null, ready: claude },
    chatgpt: plan("chatgpt"),
    claudeplan: plan("claudeplan"),
    googleplan: plan("googleplan"),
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
  const on = await Promise.all(plans.map(planOk));
  if (on[plans.indexOf("googleplan")]) await readGoogle();
  return [...out, ...plans.filter((_, i) => on[i])];
}
let read = 0;
/** What a Google plan includes changes rarely, and asking takes a moment. */
async function readGoogle(maxAgeMs = 6 * 3_600_000) {
  if (Date.now() - read < maxAgeMs) return;
  read = Date.now();
  setMissing("googleplan", (await googleMissing()) ?? []);
}

const remember = (service: string, account: string) => settings.set("accounts", { ...settings.get("accounts", {}), [service]: account });

const onAPlan = (s: Service): s is PlanProvider => onPlan(s as Provider);

/** Called once the browser part is over: proves the account works, then switches to it. */
export async function finishSignIn(s: SignInService) {
  if (s === "github") {
    if (!(await githubAccount(true))) throw new Error("GitHub didn't confirm the sign-in. Try again.");
  } else if (onAPlan(s)) {
    if (!(await signedIn(s, true))) throw new Error(`${{ chatgpt: "ChatGPT", claudeplan: "Claude", googleplan: "Google" }[s]} didn't confirm the sign-in. Try again.`);
    settings.set(s, true);
    if (s === "googleplan") await readGoogle(0);
  } else if (s === "neon") await connect("neon", takeNeonKey());
  else if (s === "fly") await connect("fly", await mintToken());
  else {
    const before = via(s);
    settings.set(`${s}Via`, "browser");
    try {
      if (s === "claude") await (await claudeClient()).models.list({ limit: 1 });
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
  if (onAPlan(s)) return settings.set(s, false);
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
    if (service === "claude") await (await claudeClient()).models.list({ limit: 1 });
    else if (service === "openai") await (await openaiClient()).models.list();
    else await (await geminiClient()).models.list({ config: { pageSize: 1 } });
  } catch (e) {
    if (service === "claude") settings.set("claudeVia", claudeWas);
    if (previous) vault.set("provider", name, previous);
    else vault.delete("provider", name);
    const status = (e as { status?: number }).status;
    throw new Error(status === 401 || status === 403 || status === 400 ? "That key was refused. Check that you copied all of it." : `Couldn't check the key: ${(e as Error).message.slice(0, 200)}`);
  }
}
