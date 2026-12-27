import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * One Google sign-in for every app its owner makes with Launchpad, which puts this on the owner's
 * Vercel. Google knows only this address. To the apps it's an ordinary OAuth provider with
 * /api/authorize, /api/token and /api/user.
 *
 * It keeps nothing. What has to last from one step to the next travels sealed in the address, and an
 * app's credentials are worked out from the app's own address, so there's no list of apps either.
 */
const env = process.env;
/** Where better-auth, which the apps use, takes the answer. */
const BACK = "/api/auth/callback/google";

const hmac = (key, text) => createHmac("sha256", key).update(text).digest();
const sha256 = (text) => createHash("sha256").update(text ?? "").digest();
const same = (a, b) => timingSafeEqual(sha256(a), sha256(b));

/** What an app shows here. Launchpad works out the same two and gives them to that app alone. */
export const credentials = (origin, key = env.SIGN_IN_KEY) => ({
  id: `${hmac(key, `id ${origin}`).toString("base64url")}.${origin}`,
  secret: hmac(key, `secret ${origin}`).toString("base64url"),
});
/** The app an id was made for, or null if Launchpad didn't make it. */
function appOf(id) {
  const origin = (id ?? "").slice(44);
  return same(id, credentials(origin).id) ? origin : null;
}

/** Each purpose has its own key, so a value sealed for one step is no use in another. */
function seal(purpose, value, seconds) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", hmac(env.SIGN_IN_KEY, purpose), iv);
  const body = cipher.update(JSON.stringify({ ...value, until: Date.now() + seconds * 1000 }));
  return Buffer.concat([iv, body, cipher.final(), cipher.getAuthTag()]).toString("base64url");
}
function open(purpose, sealed) {
  try {
    const raw = Buffer.from(sealed, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", hmac(env.SIGN_IN_KEY, purpose), raw.subarray(0, 12), { authTagLength: 16 }).setAuthTag(raw.subarray(-16));
    const value = JSON.parse(Buffer.concat([decipher.update(raw.subarray(12, -16)), decipher.final()]));
    return value.until > Date.now() ? value : null;
  } catch {
    return null; // changed on the way, or not ours
  }
}

const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
const say = (text, status = 400) => new Response(text, { status, headers });
const json = (value, status = 200) => Response.json(value, { status, headers });
const go = (to, query) => new Response(null, { status: 302, headers: { ...headers, location: `${to}?${new URLSearchParams(query)}` } });

const steps = {
  __proto__: null,

  /** An app sends someone here to sign in. */
  authorize(_, query) {
    const app = appOf(query.get("client_id"));
    if (!app || query.get("redirect_uri") !== app + BACK) return say("This link isn't from an app that signs people in here. Go back to the app and try again.");
    const nonce = randomBytes(16).toString("base64url");
    const state = seal("state", { app, nonce, state: query.get("state") ?? "", challenge: query.get("code_challenge") }, 600);
    return go("https://accounts.google.com/o/oauth2/v2/auth", { client_id: env.GOOGLE_CLIENT_ID, redirect_uri: `${env.SIGN_IN_URL}/api/callback`, response_type: "code", scope: "openid email profile", prompt: "select_account", state, nonce });
  },

  /** Google sends them back here. They go on to the app with a code that only its server can use. */
  async callback(_, query) {
    const was = open("state", query.get("state"));
    if (!was) return say("That took too long, so you weren't signed in. Go back to the app and try again.");
    const back = (answer) => go(was.app + BACK, { ...answer, state: was.state });
    const code = query.get("code");
    if (!code) return back({ error: "access_denied" });
    const answer = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({ grant_type: "authorization_code", code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: `${env.SIGN_IN_URL}/api/callback` }),
      signal: AbortSignal.timeout(10_000),
    }).then((r) => r.json()).catch((e) => ({ error: e.name }));
    // It comes straight from Google, so it needs no signature check. The nonce shows it answers this sign-in and wasn't taken from another.
    const who = answer.id_token && JSON.parse(Buffer.from(answer.id_token.split(".")[1], "base64url"));
    if (who?.nonce !== was.nonce) {
      console.error("Google sign-in failed:", answer.error ?? "the answer was for another sign-in");
      return back({ error: "server_error" });
    }
    // The "Try it" link in Launchpad's Settings, which has no app behind it.
    if (was.app === env.SIGN_IN_URL) return say("Google sign-in works. You can close this tab.", 200);
    const { sub: id, email, email_verified, name, picture } = who;
    return back({ code: seal("code", { app: was.app, challenge: was.challenge, who: { id, email, email_verified, name, picture } }, 60) });
  },

  /** The app's server trades the code in. */
  async token(request) {
    const form = new URLSearchParams(await request.text());
    const app = appOf(form.get("client_id"));
    if (!app || !same(form.get("client_secret"), credentials(app).secret)) return json({ error: "invalid_client" }, 401);
    const was = open("code", form.get("code"));
    if (was?.app !== app || sha256(form.get("code_verifier")).toString("base64url") !== was.challenge) return json({ error: "invalid_grant" }, 400);
    return json({ token_type: "Bearer", expires_in: 60, access_token: seal("user", { who: was.who }, 60) });
  },

  /** And asks who it is. */
  user(request) {
    const was = open("user", request.headers.get("authorization")?.slice(7));
    return was ? json(was.who) : json({ error: "invalid_token" }, 401);
  },
};

export default {
  fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    const step = steps[pathname.split("/").at(-1)];
    return step ? step(request, searchParams) : say("There's nothing here.", 404);
  },
};
