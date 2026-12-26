import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { endpoints, HOST } from "./config.ts";
import { openWith } from "./platform.ts";
import { redact } from "./scan.ts";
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
const WAIT = 10 * 60_000;
const asking = new Map<string, { error?: string; stop: () => void }>();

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

/** Opens OpenRouter's page and waits for its answer on a port of its own, so nothing has to be copied. Returns the page's address. */
export async function startFreeAi(repo: Repo, o: { daily: number; dollars: number }): Promise<string> {
  asking.get(repo.id)?.stop();
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(32).toString("base64url");
  const server = createServer((q, s) => {
    const url = new URL(q.url ?? "/", "http://localhost");
    const say = (status: number, text: string) => s.writeHead(status, { "content-type": "text/plain; charset=utf-8", connection: "close" }).end(text);
    if (url.pathname !== "/callback" || url.searchParams.get("state") !== state) return void say(404, "Not found.");
    entry.stop();
    take(repo, o, url.searchParams.get("code") ?? "", verifier).then(
      () => (asking.get(repo.id) === entry && asking.delete(repo.id), say(200, "Free uses are set up. You can close this tab and go back to Launchpad.")),
      (e: Error) => ((entry.error = redact(e.message)), say(400, entry.error)),
    );
  });
  await new Promise<void>((ok, bad) => server.once("error", bad).listen(0, HOST, ok));
  const timer = setTimeout(() => ((entry.error = "OpenRouter's page wasn't finished in time. Try again."), entry.stop()), WAIT);
  timer.unref();
  const entry: { error?: string; stop: () => void } = { stop: () => (clearTimeout(timer), void server.close()) };
  asking.set(repo.id, entry);
  const url = `${endpoints.openrouter}/auth?${new URLSearchParams({
    callback_url: `http://localhost:${(server.address() as { port: number }).port}/callback`,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state,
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
