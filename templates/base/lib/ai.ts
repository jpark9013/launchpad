import "server-only";
import { cookies, headers } from "next/headers";
import { COOKIE, cookieOptions, unseal } from "@/lib/ai-key";

/**
 * AI on the visitor's own account, never the app owner's. The visitor signs in with OpenRouter,
 * which covers Claude, OpenAI and Gemini, and pays for what they use there.
 *
 * It works the other way round too: the app gets answers, never the visitor's key, and can only
 * ask while they are using it. So nothing runs on their account from a page load, another site,
 * a schedule or a stored copy.
 *
 * Launchpad puts this file, lib/ai-key.ts and app/api/ai back to their original state before
 * every check and deploy, and won't deploy code that reaches an AI account any other way.
 */
export const MODELS = {
  claude: "~anthropic/claude-sonnet-latest",
  openai: "~openai/gpt-sol-latest",
  gemini: "~google/gemini-flash-latest",
} as const;

/** The most one request may ask for, so a mistake can't empty someone's account. */
const MAX_TOKENS = 16_000;

/** Thrown when the visitor has to do something first. `status` suits an HTTP response. */
export class AiError extends Error {
  status: 401 | 402 | 403 | 429 | 502;
  constructor(status: AiError["status"], message: string) {
    super(message);
    this.status = status;
  }
}

const key = async () => unseal((await cookies()).get(COOKIE)?.value);

/** Only something the visitor just did on this site may spend on their account. */
async function assertAsked() {
  const h = await headers();
  let asked = h.get("sec-fetch-site") === "same-origin" && h.get("sec-fetch-dest") === "empty";
  try {
    // Next.js allows this in server actions and route handlers, and never while drawing a page.
    const jar = await cookies();
    if (asked) jar.set(COOKIE, jar.get(COOKIE)!.value, cookieOptions());
  } catch {
    asked = false;
  }
  if (!asked) throw new AiError(403, "AI only runs when someone asks for it on the page. Call it from a server action, or from a route handler that the page fetches.");
}

/** Whether this visitor has signed in with an AI account. Pass it to <AiConnect />. */
export const aiConnected = async () => (await key()) !== null;

export interface AiRequest {
  messages: { role: "system" | "user" | "assistant"; content: string }[];
  /** Any OpenRouter model id. */
  model?: string;
  /** Text arrives as server-sent events, ready to pass straight to the browser. */
  stream?: boolean;
  max_tokens?: number;
  response_format?: { type: "json_schema"; json_schema: { name: string; strict: true; schema: object } };
}

/** Sends a chat request on the visitor's account and returns the raw response. Only from a server action or a route handler. */
export async function ai(request: AiRequest, signal?: AbortSignal): Promise<Response> {
  const k = await key();
  if (!k) throw new AiError(401, "Sign in with your AI account first.");
  await assertAsked();
  const { messages, model = MODELS.claude, stream, max_tokens = 4000, response_format } = request;
  const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${k}`, "content-type": "application/json" },
    body: JSON.stringify({ messages, model, stream, max_tokens: Math.min(max_tokens, MAX_TOKENS), response_format }),
    signal: AbortSignal.any([AbortSignal.timeout(120_000), ...(signal ? [signal] : [])]),
  });
  if (r.ok) return r;
  if (r.status === 401) throw new AiError(401, "Your AI sign-in has ended. Sign in again.");
  if (r.status === 402 || r.status === 403) throw new AiError(402, "Your AI account is out of credit or at its limit. Top it up at openrouter.ai, then try again.");
  if (r.status === 429) throw new AiError(429, "Your AI account is being used too quickly. Wait a minute and try again.");
  throw new AiError(502, "The AI service isn't answering right now. Try again in a moment.");
}

/** The whole answer as text. */
export async function aiText(request: Omit<AiRequest, "stream">, signal?: AbortSignal): Promise<string> {
  const { choices } = (await (await ai(request, signal)).json()) as { choices?: { message?: { content?: string } }[] };
  const text = choices?.[0]?.message?.content;
  if (!text) throw new AiError(502, "The AI didn't send an answer. Try again.");
  return text;
}
