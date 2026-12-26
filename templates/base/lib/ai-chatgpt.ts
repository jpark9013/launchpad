import "server-only";
import { createHash } from "node:crypto";

/**
 * Sign in with ChatGPT, for visitors who want to use their own ChatGPT plan. OpenAI has to approve
 * each public website first, so this stays off until CHATGPT_CLIENT_ID is set. Only lib/ai.ts and
 * app/api/ai may use this file. https://developers.openai.com/siwc
 */
const ISSUER = "https://auth.openai.com";
const AUTH = `${ISSUER}/api/accounts`;
const API = "https://api.openai.com/v1";
const USE_PLAN = "chatgpt.tokens.use.direct";
/** No name or email: the app has no use for them. */
const SCOPE = `openid offline_access resource.invoke ${USE_PLAN}`;

export interface Plan { access: string; refresh: string; expires: number }

/** Thrown when the visitor has to do something first. `status` suits an HTTP response. */
export class AiError extends Error {
  status: 401 | 402 | 403 | 429 | 502;
  constructor(status: AiError["status"], message: string) {
    super(message);
    this.status = status;
  }
}

export interface AiRequest {
  messages: { role: "system" | "user" | "assistant"; content: string }[];
  /** Any OpenRouter model id. On a ChatGPT plan, the closest model that plan has is used instead. */
  model?: string;
  /** Text arrives as server-sent events, ready to pass straight to the browser. */
  stream?: boolean;
  max_tokens?: number;
  response_format?: { type: "json_schema"; json_schema: { name: string; strict: true; schema: object } };
}

const AWAY = "ChatGPT isn't answering right now. Try again in a moment.";
const ENDED = "Your ChatGPT sign-in has ended. Sign in again.";
const id = () => process.env.CHATGPT_CLIENT_ID ?? "";
export const chatgptOffered = () => Boolean(id());

export const signInUrl = (o: { redirect: string; state: string; nonce: string; challenge: string }) =>
  `${AUTH}/authorize?${new URLSearchParams({
    client_id: id(), response_type: "code", redirect_uri: o.redirect, scope: SCOPE, resource: API,
    state: o.state, nonce: o.nonce, code_challenge: o.challenge, code_challenge_method: "S256",
  })}`;

function post(path: "token" | "revoke", fields: Record<string, string>) {
  const secret = process.env.CHATGPT_CLIENT_SECRET;
  const basic = secret && `Basic ${Buffer.from(`${encodeURIComponent(id())}:${encodeURIComponent(secret)}`).toString("base64")}`;
  return fetch(`${AUTH}/oauth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...(basic ? { authorization: basic } : {}) },
    body: new URLSearchParams({ client_id: id(), ...fields }),
    signal: AbortSignal.timeout(20_000),
  });
}

interface Tokens { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; id_token?: string }
const plan = (t: Tokens, refresh = ""): Plan | null =>
  t.access_token && (t.refresh_token || refresh) ? { access: t.access_token, refresh: t.refresh_token ?? refresh, expires: Date.now() + (t.expires_in ?? 3600) * 1000 } : null;

/** The token comes straight from OpenAI over TLS, so its claims are checked and its signature needn't be. */
function meantForUs(token: string | undefined, nonce: string) {
  try {
    const c = JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString("utf8")) as { iss?: string; aud?: string | string[]; exp?: number; nonce?: string; sub?: string };
    return c.iss === ISSUER && [c.aud].flat().includes(id()) && (c.exp ?? 0) * 1000 > Date.now() && c.nonce === nonce && Boolean(c.sub);
  } catch {
    return false;
  }
}

/** Null when the sign-in can't be used, for example because the visitor didn't allow use of their plan. */
export async function redeem(o: { code: string; verifier: string; redirect: string; nonce: string }): Promise<Plan | null> {
  const r = await post("token", { grant_type: "authorization_code", code: o.code, code_verifier: o.verifier, redirect_uri: o.redirect, resource: API }).catch(() => null);
  if (!r?.ok) return null;
  const t = (await r.json()) as Tokens;
  return meantForUs(t.id_token, o.nonce) && t.scope?.split(" ").includes(USE_PLAN) ? plan(t) : null;
}

/* Each refresh token works once. Requests that arrive together share one renewal. */
const renewals = new Map<string, Promise<Plan>>();
export function renew(old: Plan): Promise<Plan> {
  const key = createHash("sha256").update(old.refresh).digest("hex");
  const known = renewals.get(key);
  if (known) return known;
  const fresh = (async () => {
    const r = await post("token", { grant_type: "refresh_token", refresh_token: old.refresh, resource: API }).catch(() => null);
    if (!r || r.status >= 500 || r.status === 429) throw new AiError(502, AWAY);
    const next = r.ok ? plan((await r.json()) as Tokens, old.refresh) : null;
    if (!next) throw new AiError(401, ENDED);
    return next;
  })();
  renewals.set(key, fresh);
  const forget = () => void renewals.delete(key);
  fresh.then(() => setTimeout(forget, 60_000).unref(), forget);
  return fresh;
}

export const revoke = (p: Plan) => post("revoke", { token: p.refresh, token_type_hint: "refresh_token" }).then((r) => r.ok, () => false);

function refused(status: number, code = ""): AiError {
  if (code === "subscription_sharing_usage_limit_exceeded" || status === 429) return new AiError(429, "Your ChatGPT plan is at its limit for now. See Usage in ChatGPT's settings, or try again later.");
  if (status === 401) return new AiError(401, ENDED);
  if (status === 403) return new AiError(403, "Your ChatGPT account can't be used here. Sign in with OpenRouter instead.");
  return new AiError(502, AWAY);
}
const codeOf = async (r: Response) => ((await r.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;

/** The plan's first model, or its first small one when the app asked for a quick model. */
async function pick(p: Plan, quick: boolean, signal: AbortSignal) {
  const r = await fetch(`${API}/models`, { headers: { authorization: `Bearer ${p.access}` }, signal });
  if (!r.ok) throw refused(r.status, await codeOf(r));
  const { models = [] } = (await r.json()) as { models?: { slug: string; visibility?: string }[] };
  const shown = models.filter((m) => m.visibility === "list").map((m) => m.slug);
  const model = (quick && shown.find((m) => /mini|nano/.test(m))) || shown[0];
  if (!model) throw refused(403);
  return model;
}

interface Event { type?: string; delta?: string; code?: string; response?: { error?: { code?: string } } }
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<Event> {
  let text = "";
  const decoder = new TextDecoder();
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    text = (text + decoder.decode(chunk, { stream: true })).replaceAll("\r\n", "\n");
    for (let end = text.indexOf("\n\n"); end >= 0; end = text.indexOf("\n\n")) {
      const data = text.slice(0, end).split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
      text = text.slice(end + 2);
      if (data && data !== "[DONE]") yield JSON.parse(data) as Event;
    }
  }
}
/** Only the words. Throws unless OpenAI says the answer is complete. */
async function* words(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  for await (const e of events(body)) {
    if (e.type === "response.output_text.delta" && e.delta) yield e.delta;
    if (e.type === "response.completed") return;
    if (e.type === "response.failed" || e.type === "response.incomplete" || e.type === "error") throw refused(502, e.response?.error?.code ?? e.code);
  }
  throw refused(502);
}

/** Asks on the visitor's plan, and answers in the same shape as OpenRouter. */
export async function askPlan(p: Plan, request: AiRequest, signal: AbortSignal): Promise<Response> {
  const { messages, model = "", stream, response_format } = request;
  const schema = response_format?.json_schema;
  const r = await fetch(`${API}/responses`, {
    method: "POST",
    headers: { authorization: `Bearer ${p.access}`, "content-type": "application/json" },
    // OpenAI requires store and stream to be these, and takes no limit on length or system messages here.
    body: JSON.stringify({
      model: await pick(p, /flash|mini|nano|haiku/.test(model), signal),
      instructions: messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n") || undefined,
      input: messages.filter((m) => m.role !== "system"),
      text: schema && { format: { type: "json_schema", ...schema } },
      store: false,
      stream: true,
    }),
    signal,
  });
  if (!r.ok || !r.body) throw refused(r.status, await codeOf(r));
  const answer = words(r.body);
  if (!stream) {
    let content = "";
    for await (const w of answer) content += w;
    return Response.json({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] });
  }
  // Wait for the first words, so a plan at its limit is an error and not an empty answer.
  let next = await answer.next();
  const line = (o: unknown) => new TextEncoder().encode(`data: ${typeof o === "string" ? o : JSON.stringify(o)}\n\n`);
  return new Response(new ReadableStream<Uint8Array>({
    async pull(c) {
      try {
        if (next.done) return c.enqueue(line({ choices: [{ delta: {}, finish_reason: "stop" }] })), c.enqueue(line("[DONE]")), c.close();
        c.enqueue(line({ choices: [{ delta: { content: next.value } }] }));
        next = await answer.next();
      } catch (e) {
        c.enqueue(line({ error: { message: e instanceof AiError ? e.message : AWAY }, choices: [{ delta: {}, finish_reason: "error" }] }));
        c.close();
      }
    },
    cancel: () => void answer.return(undefined),
  }), { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
}
