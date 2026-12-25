import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";

/**
 * AI on the visitor's own account, never the app owner's. The visitor signs in with OpenRouter,
 * which covers Claude, OpenAI and Gemini, and pays for what they use there. Their key is kept
 * encrypted in a cookie that page scripts can't read, and nowhere else.
 *
 * Launchpad puts this file and app/api/ai back to their original state before every check, and
 * won't deploy code that reads an AI key of the owner's.
 */
export const MODELS = {
  claude: "~anthropic/claude-sonnet-latest",
  openai: "~openai/gpt-sol-latest",
  gemini: "~google/gemini-flash-latest",
} as const;

export const COOKIE = "ai";
const DAYS = 90;

/** Thrown when the visitor has to do something first. `status` suits an HTTP response. */
export class AiError extends Error {
  status: 401 | 402 | 429 | 502;
  constructor(status: AiError["status"], message: string) {
    super(message);
    this.status = status;
  }
}

function secret() {
  const s = process.env.AI_COOKIE_SECRET ?? (process.env.VERCEL ? "" : "local-development-only");
  if (!s) throw new Error("AI_COOKIE_SECRET is missing. Press Ship in Launchpad to set it.");
  return createHash("sha256").update(s).digest();
}
export function seal(value: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", secret(), iv);
  const body = Buffer.concat([c.update(value, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}
export function unseal(sealed: string | undefined): string | null {
  if (!sealed) return null;
  try {
    const raw = Buffer.from(sealed, "base64url");
    const d = createDecipheriv("aes-256-gcm", secret(), raw.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
export const cookieOptions = (seconds = DAYS * 86_400) => ({ httpOnly: true, secure: Boolean(process.env.VERCEL), sameSite: "lax" as const, path: "/", maxAge: seconds });

const key = async () => unseal((await cookies()).get(COOKIE)?.value);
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

/** Sends a chat request on the visitor's account and returns the raw response. */
export async function ai(request: AiRequest, signal?: AbortSignal): Promise<Response> {
  const k = await key();
  if (!k) throw new AiError(401, "Sign in with your AI account first.");
  const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${k}`, "content-type": "application/json" },
    body: JSON.stringify({ model: MODELS.claude, max_tokens: 4000, ...request }),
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
