import "server-only";
import { cookies, headers } from "next/headers";
import { AiError, askPlan, chatgptOffered, renew, type AiRequest, type Plan } from "@/lib/ai-chatgpt";
import { CHATGPT, COOKIE, cookieOptions, FREE, readLong, seal, sessionOf, unseal, writeLong } from "@/lib/ai-key";

export { AiError, type AiRequest };

/**
 * AI on the visitor's own account. They sign in with ChatGPT, which uses the plan they have, or
 * with OpenRouter, which covers Claude, OpenAI and Gemini and charges for what they use. Someone
 * signed in with both uses ChatGPT, and OpenRouter when ChatGPT can't answer.
 *
 * The owner can switch on a few free uses a day in Launchpad. Those run on a key that OpenRouter
 * itself stops at a fixed amount, and only for visitors who haven't signed in.
 *
 * It works the other way round too: the app gets answers, never the visitor's sign-in, and can only
 * ask while they are using it. So nothing runs on their account from a page load, another site,
 * a schedule or a stored copy.
 *
 * Launchpad puts this file, lib/ai-key.ts, lib/ai-chatgpt.ts and app/api/ai back to their original
 * state before every check and deploy, and won't deploy code that reaches an AI account any other way.
 */
export const MODELS = {
  claude: "~anthropic/claude-sonnet-latest",
  openai: "~openai/gpt-sol-latest",
  gemini: "~google/gemini-flash-latest",
} as const;

/** The most one request may ask for, so a mistake can't empty someone's account. */
const MAX_TOKENS = 16_000;

const key = async () => {
  const jar = await cookies();
  return unseal(jar.get(COOKIE)?.value, sessionOf(jar));
};
const plan = async () => (chatgptOffered() ? (JSON.parse(readLong(await cookies(), CHATGPT) ?? "null") as Plan | null) : null);

/** Only something the visitor just did on this site may spend on an account. */
async function assertAsked() {
  const h = await headers();
  let asked = h.get("sec-fetch-site") === "same-origin" && h.get("sec-fetch-dest") === "empty";
  try {
    // Next.js allows this in server actions and route handlers, and never while drawing a page.
    if (asked) (await cookies()).delete("ai_asked");
  } catch {
    asked = false;
  }
  if (!asked) throw new AiError(403, "AI only runs when someone asks for it on the page. Call it from a server action, or from a route handler that the page fetches.");
}

/* ---------- Free uses ---------- */

/* Two counts, both easy to get around on purpose: a cookie, and addresses this server has seen. What the owner can lose is limited by the key. */
const seen = new Map<string, number>();
let spentUntil = 0;
const today = () => new Date().toISOString().slice(0, 10);
async function freeUses() {
  const daily = Math.floor(Number(process.env.AI_FREE_DAILY)) || 0;
  if (!process.env.AI_FREE_KEY || daily < 1 || Date.now() < spentUntil) return null;
  const h = await headers();
  const day = today();
  const from = `${day} ${h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0] ?? ""}`;
  const mine = JSON.parse(unseal((await cookies()).get(FREE)?.value) ?? "null") as { day: string; used: number } | null;
  const used = mine?.day === day ? mine.used : 0;
  // People at one address may be several, so an address gets more.
  const left = Math.max(0, Math.min(daily - used, daily * 3 - (seen.get(from) ?? 0)));
  return { left, day, used, from };
}

/* ---------- What the app uses ---------- */

export interface AiAccess {
  /** Null where this app can't offer it. */
  chatgpt: boolean | null;
  openrouter: boolean;
  /** Free uses this visitor has left today. Always 0 for someone signed in. */
  free: number;
}
/** What this visitor can use. Pass it to <AiConnect />. */
export async function aiAccess(): Promise<AiAccess> {
  const [p, k] = [await plan(), await key()];
  return { chatgpt: chatgptOffered() ? p !== null : null, openrouter: k !== null, free: p || k ? 0 : ((await freeUses())?.left ?? 0) };
}
/** Whether AI will work for this visitor right now, signed in or on a free use. */
export async function aiReady() {
  const a = await aiAccess();
  return Boolean(a.chatgpt || a.openrouter || a.free);
}
/** Whether this visitor has signed in with an AI account. */
export async function aiConnected() {
  const a = await aiAccess();
  return Boolean(a.chatgpt || a.openrouter);
}

async function askChatgpt(old: Plan, request: AiRequest, signal: AbortSignal) {
  const jar = await cookies();
  let p = old;
  try {
    if (p.expires < Date.now() + 60_000) writeLong(jar, CHATGPT, JSON.stringify((p = await renew(p))));
    return await askPlan(p, request, signal);
  } catch (e) {
    if (e instanceof AiError && e.status === 401) writeLong(jar, CHATGPT, null);
    throw e;
  }
}

const askOpenRouter = (k: string, { messages, model = MODELS.claude, stream, max_tokens = 4000, response_format }: AiRequest, signal: AbortSignal) =>
  fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${k}`, "content-type": "application/json" },
    body: JSON.stringify({ messages, model, stream, max_tokens: Math.min(max_tokens, MAX_TOKENS), response_format }),
    signal,
  });

/** Sends a chat request and returns the raw response, in OpenRouter's format whichever account answers. Only from a server action or a route handler. */
export async function ai(request: AiRequest, signal?: AbortSignal): Promise<Response> {
  const [p, k] = [await plan(), await key()];
  const free = p || k ? null : await freeUses();
  if (!p && !k && !free?.left) throw new AiError(401, free ? "You've used today's free uses. Sign in with your AI account to go on." : "Sign in with your AI account first.");
  await assertAsked();
  const until = AbortSignal.any([AbortSignal.timeout(120_000), ...(signal ? [signal] : [])]);

  if (p) {
    try {
      return await askChatgpt(p, request, until);
    } catch (e) {
      // OpenRouter costs the visitor money, so it steps in only when ChatGPT says no, not when it's briefly away.
      if (!k || !(e instanceof AiError) || e.status === 502) throw e;
    }
  }
  if (k) {
    const r = await askOpenRouter(k, request, until);
    if (r.ok) return r;
    if (r.status === 401) throw new AiError(401, "Your AI sign-in has ended. Sign in again.");
    if (r.status === 402 || r.status === 403) throw new AiError(402, "Your AI account is out of credit or at its limit. Top it up at openrouter.ai, then try again.");
    if (r.status === 429) throw new AiError(429, "Your AI account is being used too quickly. Wait a minute and try again.");
    throw new AiError(502, "The AI service isn't answering right now. Try again in a moment.");
  }

  const { day, used, from } = free!;
  if (seen.size > 10_000) seen.clear();
  seen.set(from, (seen.get(from) ?? 0) + 1);
  // Always the inexpensive model, whichever one the app asks for.
  const r = await askOpenRouter(process.env.AI_FREE_KEY!, { ...request, model: MODELS.gemini }, until);
  if (r.ok) {
    (await cookies()).set(FREE, seal(JSON.stringify({ day, used: used + 1 })), cookieOptions(86_400));
    return r;
  }
  if (r.status === 429 || r.status >= 500) throw new AiError(r.status === 429 ? 429 : 502, "The AI service is busy. Wait a minute and try again.");
  // The key is at its limit, or has been deleted.
  if ([401, 402, 403].includes(r.status)) spentUntil = Date.now() + 10 * 60_000;
  throw new AiError(401, "There are no free uses left right now. Sign in with your AI account to go on.");
}

/** The whole answer as text. */
export async function aiText(request: Omit<AiRequest, "stream">, signal?: AbortSignal): Promise<string> {
  const { choices } = (await (await ai(request, signal)).json()) as { choices?: { message?: { content?: string } }[] };
  const text = choices?.[0]?.message?.content;
  if (!text) throw new AiError(502, "The AI didn't send an answer. Try again.");
  return text;
}
