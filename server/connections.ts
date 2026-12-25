import { codexStatus } from "./agent/codex.ts";
import { settings } from "./db.ts";
import { neonAccount } from "./deploy/neon.ts";
import { vercelAccount } from "./deploy/vercel.ts";
import { claudeClient } from "./agent/claude.ts";
import { openaiClient } from "./agent/openai.ts";
import { geminiClient } from "./agent/gemini.ts";
import { githubAccount } from "./git.ts";
import type { Connections, Provider } from "./types.ts";
import { vault } from "./vault.ts";

export const KEYS = {
  claude: "Claude API key",
  openai: "OpenAI API key",
  gemini: "Gemini API key",
  vercel: "Vercel token",
  neon: "Neon API key",
} as const;

let codex = { signedIn: false, at: 0 };
export async function chatgptSignedIn(fresh = false) {
  if (fresh || Date.now() - codex.at > 60_000) codex = { signedIn: await codexStatus(), at: Date.now() };
  return codex.signedIn;
}

export async function connections(): Promise<Connections> {
  const [github, signedIn] = await Promise.all([githubAccount(), chatgptSignedIn()]);
  const accounts = settings.get<Record<string, string>>("accounts", {});
  const has = (k: keyof typeof KEYS) => vault.has("provider", KEYS[k]);
  return {
    github: { ok: Boolean(github), account: github },
    claude: has("claude"),
    openai: has("openai"),
    gemini: has("gemini"),
    chatgpt: { installed: true, signedIn, enabled: settings.get("chatgpt", false) },
    vercel: { ok: has("vercel"), account: accounts.vercel ?? null },
    neon: { ok: has("neon"), account: accounts.neon ?? null },
  };
}

export async function availableProviders(): Promise<Provider[]> {
  const out = (["claude", "openai", "gemini"] as const).filter((k) => vault.has("provider", KEYS[k])) as Provider[];
  if (settings.get("chatgpt", false) && (await chatgptSignedIn())) out.push("chatgpt");
  return out;
}

/** Saves a key only after the service accepts it. */
export async function connect(service: keyof typeof KEYS, key: string) {
  const name = KEYS[service];
  const previous = vault.get("provider", name);
  try {
    if (service === "vercel" || service === "neon") {
      const account = await (service === "vercel" ? vercelAccount : neonAccount)(key);
      settings.set("accounts", { ...settings.get("accounts", {}), [service]: account });
      vault.set("provider", name, key);
      return;
    }
    vault.set("provider", name, key);
    if (service === "claude") await claudeClient().models.list({ limit: 1 });
    else if (service === "openai") await openaiClient().models.list();
    else await geminiClient().models.list({ config: { pageSize: 1 } });
  } catch (e) {
    if (previous) vault.set("provider", name, previous);
    else vault.delete("provider", name);
    const status = (e as { status?: number }).status;
    throw new Error(status === 401 || status === 403 || status === 400 ? "That key was refused. Check that you copied all of it." : `Couldn't check the key: ${(e as Error).message.slice(0, 200)}`);
  }
}
