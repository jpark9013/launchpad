import { createHash, randomBytes } from "node:crypto";
import { type Callback, callback } from "./callback.ts";
import { endpoints } from "./config.ts";
import { openWith } from "./platform.ts";
import type { FreeAi, Repo } from "./types.ts";
import { vault } from "./vault.ts";

/**
 * The one exception to the AI rule: a few free uses a day, on a key made for that app alone.
 * The owner approves the key on OpenRouter's page, and Launchpad takes it only if OpenRouter
 * itself will stop it at an agreed amount. So the most a stranger can cost them is that amount.
 */
export const FREE_KEY = "AI_FREE_KEY";
export const FREE_DAILY = "AI_FREE_DAILY";
const scope = (r: Pick<Repo, "id">) => `repo:${r.id}` as const;
const asking = new Map<string, Callback>();

interface KeyInfo { limit: number | null; limit_remaining: number | null; limit_reset: string | null; is_management_key?: boolean }
async function look(key: string): Promise<KeyInfo | null> {
  const r = await fetch(`${endpoints.openrouter}/api/v1/key`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) });
  if (r.status === 401) return null;
  if (!r.ok) throw new Error("OpenRouter isn't answering right now. Try again in a moment.");
  return ((await r.json()) as { data: KeyInfo }).data;
}

export async function freeAi(repo: Repo): Promise<FreeAi> {
  const ask = asking.get(repo.id);
  const state = { waiting: Boolean(ask && !ask.error), error: ask?.error ?? null };
  const key = vault.get(scope(repo), FREE_KEY);
  if (!key) return { on: false, ...state };
  const daily = Number(vault.get(scope(repo), FREE_DAILY));
  const info = await look(key).catch(() => undefined);
  return { on: true, daily, ...state, gone: info === null, limit: info?.limit ?? null, left: info?.limit_remaining ?? null, monthly: info?.limit_reset === "monthly" };
}

export function setDaily(repo: Repo, daily: number) {
  if (!vault.has(scope(repo), FREE_KEY)) throw new Error("Free uses are off for this app.");
  vault.set(scope(repo), FREE_DAILY, String(daily));
}

export function stopFreeAi(repo: Repo) {
  asking.get(repo.id)?.stop();
  asking.delete(repo.id);
  vault.delete(scope(repo), FREE_KEY);
  vault.delete(scope(repo), FREE_DAILY);
}

/** Opens OpenRouter's page and waits for its answer. Returns the page's address. */
export async function startFreeAi(repo: Repo, o: { daily: number; dollars: number }): Promise<string> {
  asking.get(repo.id)?.stop();
  const verifier = randomBytes(32).toString("base64url");
  const back = await callback({
    from: "OpenRouter",
    take: async (answer) => {
      await take(repo, o, answer.get("code") ?? "", verifier);
      if (asking.get(repo.id) === back) asking.delete(repo.id);
    },
    done: "Free uses are set up.",
  });
  asking.set(repo.id, back);
  const url = `${endpoints.openrouter}/auth?${new URLSearchParams({
    callback_url: back.url,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state: back.state,
    key_label: `${repo.name.slice(0, 40)} free uses`,
    limit: String(o.dollars),
    expiration: "1-year",
  })}`;
  if (!process.env.LAUNCHPAD_NO_BROWSER) openWith(url);
  return url;
}

async function take(repo: Repo, o: { daily: number; dollars: number }, code: string, verifier: string) {
  const r = await fetch(`${endpoints.openrouter}/api/v1/auth/keys`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
    signal: AbortSignal.timeout(20_000),
  });
  const key = r.ok ? ((await r.json()) as { key?: string }).key : undefined;
  if (!key) throw new Error("OpenRouter didn't give Launchpad a key. Try again.");
  const info = await look(key);
  // The amount on OpenRouter's page can be changed or cleared there, so what counts is what the key says.
  if (!info || info.is_management_key || info.limit === null || info.limit > o.dollars) {
    throw new Error(`The key made on OpenRouter ${info?.limit ? `may spend $${info.limit}` : "has no spending limit"}, so Launchpad didn't keep it. Delete it at openrouter.ai/settings/keys, then try again and leave the limit at $${o.dollars}.`);
  }
  vault.set(scope(repo), FREE_KEY, key);
  vault.set(scope(repo), FREE_DAILY, String(o.daily));
}
