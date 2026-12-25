import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, cookieOptions, DAYS, seal, unseal } from "@/lib/ai-key";

/** The visitor signs in with their own AI account: connect, callback, disconnect. See lib/ai.ts. */
const PENDING = "ai_pending";
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** Only a page of this site. */
const local = (path: string | null) => (path && /^\/(?![/\\])[^\\\r\n]*$/.test(path) ? path : "/");
const none = () => NextResponse.json({ error: "Not found" }, { status: 404 });
type Context = { params: Promise<{ action: string }> };

export async function GET(req: NextRequest, { params }: Context) {
  const { action } = await params;
  const q = req.nextUrl.searchParams;
  const site = req.headers.get("host") ? `${process.env.VERCEL ? "https" : "http"}://${req.headers.get("host")}` : req.nextUrl.origin;

  if (action === "connect") {
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(16).toString("base64url");
    const to = new URL("https://openrouter.ai/auth");
    to.search = new URLSearchParams({
      callback_url: `${site}/api/ai/callback`,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state,
      key_label: "__APP_NAME__",
      // Starting values. The visitor can change both on OpenRouter's page.
      limit: "5",
      expiration: `${DAYS}-days`,
    }).toString();
    const res = NextResponse.redirect(to, 303);
    res.cookies.set(PENDING, seal(JSON.stringify({ verifier, state, back: local(q.get("back")) })), cookieOptions(600));
    return res;
  }

  if (action === "callback") {
    const pending = JSON.parse(unseal(req.cookies.get(PENDING)?.value) ?? "null") as { verifier: string; state: string; back: string } | null;
    const back = new URL(pending?.back ?? "/", site);
    const code = q.get("code");
    let ok = false;
    const res = () => {
      if (!ok) back.searchParams.set("ai", "failed");
      const r = NextResponse.redirect(back, 303);
      r.cookies.delete(PENDING);
      return r;
    };
    if (!pending || !code || !same(q.get("state") ?? "", pending.state)) return res();
    const r = await fetch("https://openrouter.ai/api/v1/auth/keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, code_verifier: pending.verifier, code_challenge_method: "S256" }),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    const key = r?.ok ? ((await r.json()) as { key?: string }).key : undefined;
    if (!key) return res();
    ok = true;
    const done = res();
    done.cookies.set(COOKIE, seal(key), cookieOptions());
    return done;
  }
  return none();
}

export async function POST(req: NextRequest, { params }: Context) {
  if ((await params).action !== "disconnect") return none();
  // The cookie isn't sent with other sites' posts, so there is nothing for them to end.
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(COOKIE);
  return res;
}
