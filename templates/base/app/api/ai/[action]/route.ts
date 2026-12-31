import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { chatgptOffered, redeem, revoke, signInUrl, type Plan } from "@/lib/ai-chatgpt";
import { CHATGPT, COOKIE, cookieOptions, DAYS, readLong, seal, sessionOf, unseal, writeLong } from "@/lib/ai-key";

/** The visitor signs in with their own AI account: connect, callback, chatgpt (its callback), disconnect. See lib/ai.ts. */
const PENDING = "ai_pending";
const same = (a: string, b: string) => Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** Only a page of this site. */
const local = (path: string | null) => (path && /^\/(?![/\\])[^\\\r\n]*$/.test(path) ? path : "/");
const none = () => NextResponse.json({ error: "Not found" }, { status: 404 });
type Context = { params: Promise<{ action: string }> };
interface Pending { with: "chatgpt" | "openrouter"; verifier: string; state: string; nonce: string; back: string }

export async function GET(req: NextRequest, { params }: Context) {
  const { action } = await params;
  const q = req.nextUrl.searchParams;
  const session = sessionOf(req.cookies);
  const site = req.headers.get("host") ? `${process.env.VERCEL ? "https" : "http"}://${req.headers.get("host")}` : req.nextUrl.origin;

  if (action === "connect") {
    const chatgpt = q.get("with") === "chatgpt";
    if (chatgpt && !chatgptOffered()) return none();
    const random = () => randomBytes(32).toString("base64url");
    const pending: Pending = { with: chatgpt ? "chatgpt" : "openrouter", verifier: random(), state: random(), nonce: random(), back: local(q.get("back")) };
    const challenge = createHash("sha256").update(pending.verifier).digest("base64url");
    const to = chatgpt
      ? signInUrl({ redirect: `${site}/api/ai/chatgpt`, state: pending.state, nonce: pending.nonce, challenge })
      : `https://openrouter.ai/auth?${new URLSearchParams({
          callback_url: `${site}/api/ai/callback`,
          code_challenge: challenge,
          code_challenge_method: "S256",
          state: pending.state,
          key_label: "__APP_NAME__",
          // Starting values. The visitor can change both on OpenRouter's page.
          limit: "5",
          expiration: `${DAYS}-days`,
        })}`;
    const res = NextResponse.redirect(to, 303);
    res.cookies.set(PENDING, seal(JSON.stringify(pending), session), cookieOptions(600));
    return res;
  }

  if (action === "callback" || action === "chatgpt") {
    const pending = JSON.parse(unseal(req.cookies.get(PENDING)?.value, session) ?? "null") as Pending | null;
    const back = new URL(pending?.back ?? "/", site);
    const code = q.get("code");
    const finish = (save?: (res: NextResponse) => void) => {
      if (!save) back.searchParams.set("ai", "failed");
      const res = NextResponse.redirect(back, 303);
      res.cookies.delete(PENDING);
      save?.(res);
      return res;
    };
    if (!pending || !code || pending.with !== (action === "chatgpt" ? "chatgpt" : "openrouter") || !same(q.get("state") ?? "", pending.state)) return finish();
    if (pending.with === "chatgpt") {
      const plan = await redeem({ code, verifier: pending.verifier, redirect: `${site}/api/ai/chatgpt`, nonce: pending.nonce });
      return finish(plan ? (res) => writeLong(res.cookies, CHATGPT, JSON.stringify(plan), session) : undefined);
    }
    const r = await fetch("https://openrouter.ai/api/v1/auth/keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, code_verifier: pending.verifier, code_challenge_method: "S256" }),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    const key = r?.ok ? ((await r.json()) as { key?: string }).key : undefined;
    return finish(key ? (res) => res.cookies.set(COOKIE, seal(key, session), cookieOptions()) : undefined);
  }
  return none();
}

/** Signs out of both, or of the one named with ?with=. */
export async function POST(req: NextRequest, { params }: Context) {
  if ((await params).action !== "disconnect") return none();
  const only = req.nextUrl.searchParams.get("with");
  // The cookies aren't sent with other sites' posts, so there is nothing for them to end.
  const res = NextResponse.json({ ok: true });
  if (only !== "chatgpt") res.cookies.delete(COOKIE);
  if (only !== "openrouter") {
    const plan = JSON.parse(readLong(req.cookies, CHATGPT) ?? "null") as Plan | null;
    if (plan) await revoke(plan);
    writeLong(res.cookies, CHATGPT, null);
  }
  return res;
}
