import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * One sign-in with Google or Discord for every app its owner makes with Launchpad, which puts this on
 * the owner's Vercel. Google and Discord know only this address. To the apps it's an ordinary OAuth
 * provider with /api/authorize, /api/token and /api/user.
 *
 * It keeps nothing. What has to last from one step to the next travels sealed in the address, and an
 * app's credentials are worked out from the app's own address, so there's no list of apps either.
 */
const env = process.env;
/** Where better-auth, which the apps use, takes the answer. The last word says who to sign in with. */
const BACK = /^\/api\/auth\/callback\/(google|discord)$/;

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

/** Asks for the person's details with the code they came back with. Both sides are https and know this address, and only this server has the secret. */
const ask = (url, o) => fetch(url, { ...o, signal: AbortSignal.timeout(10_000) }).then((r) => r.json()).catch((e) => ({ error: e.name }));
const WITH = {
  __proto__: null,
  google: {
    page: "https://accounts.google.com/o/oauth2/v2/auth",
    query: (nonce) => ({ client_id: env.GOOGLE_CLIENT_ID, scope: "openid email profile", prompt: "select_account", nonce }),
    async who(form, nonce) {
      const answer = await ask("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ ...form, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET }) });
      // It comes straight from Google, so it needs no signature check. The nonce shows it answers this sign-in and wasn't taken from another.
      const who = answer.id_token && JSON.parse(Buffer.from(answer.id_token.split(".")[1], "base64url"));
      if (who?.nonce !== nonce) return { error: answer.error ?? "the answer was for another sign-in" };
      return { id: who.sub, email: who.email, email_verified: who.email_verified, name: who.name, picture: who.picture };
    },
  },
  discord: {
    page: "https://discord.com/oauth2/authorize",
    query: () => ({ client_id: env.DISCORD_CLIENT_ID, scope: "identify email" }),
    async who(form) {
      const answer = await ask("https://discord.com/api/v10/oauth2/token", { method: "POST", body: new URLSearchParams({ ...form, client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET }) });
      const who = answer.access_token && (await ask("https://discord.com/api/v10/users/@me", { headers: { authorization: `Bearer ${answer.access_token}` } }));
      if (!who?.id) return { error: answer.error ?? who?.message ?? "no answer" };
      // Without an address of their own there's nothing to know them by in the app.
      if (!who.email || !who.verified) return { error: "unverified" };
      return { id: who.id, email: who.email, email_verified: true, name: who.global_name || who.username, picture: who.avatar ? `https://cdn.discordapp.com/avatars/${who.id}/${who.avatar}.png` : undefined };
    },
  },
};

const steps = {
  __proto__: null,

  /** An app sends someone here to sign in. */
  authorize(_, query) {
    const app = appOf(query.get("client_id")), back = query.get("redirect_uri") ?? "";
    const by = app && back.startsWith(app) && BACK.exec(back.slice(app.length))?.[1];
    if (!by) return say("This link isn't from an app that signs people in here. Go back to the app and try again.");
    const { client_id, ...more } = WITH[by].query(randomBytes(16).toString("base64url"));
    if (!client_id) return say("That way of signing in is off. Go back to the app and use another.");
    const state = seal("state", { app, back, by, nonce: more.nonce, state: query.get("state") ?? "", challenge: query.get("code_challenge") }, 600);
    return go(WITH[by].page, { client_id, redirect_uri: `${env.SIGN_IN_URL}/api/callback`, response_type: "code", ...more, state });
  },

  /** They come back here from Google or Discord. They go on to the app with a code that only its server can use. */
  async callback(_, query) {
    const was = open("state", query.get("state"));
    if (!was) return say("That took too long, so you weren't signed in. Go back to the app and try again.");
    const back = (answer) => go(was.back, { ...answer, state: was.state });
    const code = query.get("code");
    if (!code) return back({ error: "access_denied" });
    const { error, ...who } = await WITH[was.by].who({ grant_type: "authorization_code", code, redirect_uri: `${env.SIGN_IN_URL}/api/callback` }, was.nonce);
    if (error) {
      console.error("Sign-in failed:", was.by, error);
      return back({ error: error === "unverified" ? "email_not_verified" : "server_error" });
    }
    // The "Try it" link in Launchpad's Marketplace, which has no app behind it.
    if (was.app === env.SIGN_IN_URL) return say(`Signing in with ${was.by === "google" ? "Google" : "Discord"} works. You can close this tab.`, 200);
    return back({ code: seal("code", { app: was.app, challenge: was.challenge, who }, 60) });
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
