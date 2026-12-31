import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
const webAuthn = () => import("@simplewebauthn/server");
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { WEB } from "./config.ts";
import { settings } from "./db.ts";

/**
 * Who may use Launchpad when it's on the internet: its one owner, with a passkey. There's no password to
 * guess, steal or type on a fake page, because a passkey only answers the address it was made for. The first
 * one is added with a setup link that works once. A new link, which takes the owner's Fly.io account to
 * make, is also the way back in after losing every device.
 */
interface Passkey { id: string; key: string; counter: number; transports?: string[]; name: string; at: number; used: number }
/** Only the hash is kept, so a copy of the database can't be used to sign in. */
interface Session { hash: string; passkey: string; at: number; seen: number; proved: number; device: string }

const HOUR = 3_600_000;
const IDLE = 7 * 24 * HOUR, LONGEST = 30 * 24 * HOUR;
/** How long a passkey counts as just used, for what a borrowed screen shouldn't be able to do. */
const FRESH = HOUR / 6;

const site = WEB ? new URL(WEB) : null;
const safe = site?.protocol === "https:";
const COOKIE = safe ? "__Host-launchpad" : "launchpad-web";
const cookie = { httpOnly: true, sameSite: "Strict", path: "/", secure: safe } as const;

const passkeys = () => settings.get<Passkey[]>("passkeys", []);
const sessions = () => settings.get<Session[]>("sessions", []).filter((s) => Date.now() - s.seen < IDLE && Date.now() - s.at < LONGEST);
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

/** Each question is answered once, within five minutes, and only for what it was asked for. */
const asked = new Map<string, { what: string; until: number }>();
function ask<T extends { challenge: string }>(what: string, o: T) {
  for (const [k, v] of asked) if (v.until < Date.now()) asked.delete(k);
  if (asked.size >= 200) asked.delete(asked.keys().next().value!);
  asked.set(o.challenge, { what, until: Date.now() + 5 * 60_000 });
  return o;
}
const answers = (what: string) => (challenge: string) => {
  const a = asked.get(challenge);
  asked.delete(challenge);
  return a?.what === what && a.until > Date.now();
};

/** Guessing is hopeless anyway; this keeps strangers from making the machine work. */
const tries = new Map<string, { n: number; until: number }>();
function tooMany(c: Context) {
  // Fly.io sets this one itself, whatever the visitor sent.
  const who = c.req.header("fly-client-ip") ?? "?";
  for (const [k, v] of tries) if (v.until < Date.now()) tries.delete(k);
  const t = tries.get(who) ?? { n: 0, until: Date.now() + 60_000 };
  tries.set(who, { ...t, n: t.n + 1 });
  // A flood from many addresses must not shut the owner out, so the oldest are forgotten instead.
  if (tries.size > 5000) tries.delete(tries.keys().next().value!);
  return t.n >= 30;
}

const setupCode = process.env.LAUNCHPAD_SETUP ?? "";
delete process.env.LAUNCHPAD_SETUP; // nothing started from here needs it
/** A link works until a passkey has been added with it. */
function opens(code: string) {
  const [a, b] = [hash(code), hash(setupCode)].map((h) => Buffer.from(h));
  return setupCode.length >= 32 && settings.get("setupUsed", "") !== hash(setupCode) && timingSafeEqual(a, b);
}

const deviceOf = (c: Context) => {
  const ua = c.req.header("user-agent") ?? "";
  const on = /iPhone|iPad|Android|Macintosh|Windows|CrOS|Linux/.exec(ua)?.[0] ?? "Unknown device";
  const by = /Edg|Firefox|Chrome|CriOS|Safari/.exec(ua)?.[0] ?? "";
  return [{ Macintosh: "Mac", CrOS: "Chromebook" }[on] ?? on, { Edg: "Edge", CriOS: "Chrome" }[by] ?? by].filter(Boolean).join(", ");
};

export function sessionOf(c: Context): Session | null {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const h = hash(token);
  const all = sessions();
  const s = all.find((x) => x.hash === h);
  if (!s) return null;
  if (Date.now() - s.seen > 5 * 60_000) settings.set("sessions", all.map((x) => (x === s ? { ...x, seen: Date.now() } : x)));
  return s;
}
export const justProved = (s: Session) => Date.now() - s.proved < FRESH;

function enter(c: Context, passkey: string) {
  const token = randomBytes(32).toString("base64url"); // a new one at every sign-in
  const now = Date.now();
  const old = sessionOf(c)?.hash;
  settings.set("sessions", [...sessions().filter((s) => s.hash !== old), { hash: hash(token), passkey, at: now, seen: now, proved: now, device: deviceOf(c) }].slice(-20));
  setCookie(c, COOKIE, token, { ...cookie, maxAge: LONGEST / 1000 });
}

const Answer = z.looseObject({ id: z.string().max(2000), response: z.looseObject({}) });
const rp = () => ({ rpID: site!.hostname, rpName: "Launchpad" });
const LATER = { error: "Too many tries. Wait a minute, then try again." };

export const gate = new Hono();
gate.use(bodyLimit({ maxSize: 64 * 1024 }));
gate.use(async (c, next) => (c.req.method !== "GET" && tooMany(c) ? c.json(LATER, 429) : next()));

/* ---------- Signing in ---------- */

gate.post("/options", async (c) => {
  if (!passkeys().length) throw new Error("This Launchpad has no owner yet. Open the setup link that was shown when it was put online.");
  // Doesn't list the passkeys: a stranger learns nothing, and the device offers the right one itself.
  return c.json(ask("enter", await (await webAuthn()).generateAuthenticationOptions({ rpID: site!.hostname, userVerification: "required" })));
});
gate.post("/enter", async (c) => {
  const response = Answer.parse(await c.req.json()) as unknown as AuthenticationResponseJSON;
  const p = passkeys().find((x) => x.id === response.id);
  const no = () => c.json({ error: "That passkey isn't one of this Launchpad's." }, 403);
  if (!p) return no();
  const r = await (await webAuthn()).verifyAuthenticationResponse({
    response, expectedChallenge: answers("enter"), expectedOrigin: site!.origin, expectedRPID: site!.hostname, requireUserVerification: true,
    credential: { id: p.id, publicKey: new Uint8Array(Buffer.from(p.key, "base64")), counter: p.counter, transports: p.transports as never },
  }).catch(() => null);
  if (!r?.verified) return no();
  settings.set("passkeys", passkeys().map((x) => (x.id === p.id ? { ...x, counter: r.authenticationInfo.newCounter, used: Date.now() } : x)));
  enter(c, p.id);
  return c.json({ ok: true });
});

/* ---------- Adding a passkey: with the setup link, or by the owner who has just used one ---------- */

function mayAdd(c: Context, code: string | undefined) {
  if (code !== undefined) return opens(code);
  const s = sessionOf(c);
  return Boolean(s && justProved(s));
}
gate.post("/add/options", async (c) => {
  const { code } = z.object({ code: z.string().max(200).optional() }).parse(await c.req.json());
  if (!mayAdd(c, code)) return c.json(code === undefined ? { error: "Confirm it's you first.", prove: true } : { error: "This setup link has been used or replaced." }, code === undefined ? 428 : 403);
  return c.json(ask("add", await (await webAuthn()).generateRegistrationOptions({
    ...rp(), userName: "Owner", userDisplayName: "Launchpad owner", userID: new TextEncoder().encode("launchpad-owner"), attestationType: "none",
    excludeCredentials: passkeys().map((p) => ({ id: p.id })), authenticatorSelection: { residentKey: "required", userVerification: "required" },
  })));
});
gate.post("/add", async (c) => {
  const { code, answer } = z.object({ code: z.string().max(200).optional(), answer: Answer }).parse(await c.req.json());
  if (!mayAdd(c, code)) return c.json({ error: "That took too long. Start again." }, 403);
  const r = await (await webAuthn()).verifyRegistrationResponse({ response: answer as unknown as RegistrationResponseJSON, expectedChallenge: answers("add"), expectedOrigin: site!.origin, expectedRPID: site!.hostname, requireUserVerification: true }).catch(() => null);
  if (!r?.verified) return c.json({ error: "The passkey couldn't be checked. Try again." }, 400);
  // Asked again, because two answers may have been on their way at once.
  if (!mayAdd(c, code)) return c.json({ error: "This setup link has been used or replaced." }, 403);
  const k = r.registrationInfo.credential;
  if (code !== undefined) {
    settings.set("setupUsed", hash(setupCode));
    settings.set("sessions", []); // whoever had to start over may have lost a device
  }
  settings.set("passkeys", [...passkeys().filter((p) => p.id !== k.id), { id: k.id, key: Buffer.from(k.publicKey).toString("base64"), counter: k.counter, transports: k.transports, name: deviceOf(c), at: Date.now(), used: Date.now() }]);
  if (code !== undefined) enter(c, k.id);
  return c.json({ ok: true });
});

/* ---------- Looking after them ---------- */

const signedIn = (c: Context) => {
  const s = sessionOf(c);
  if (!s) throw new Error("Sign in first.");
  return s;
};
gate.get("/", (c) => {
  const me = signedIn(c);
  return c.json({
    passkeys: passkeys().map(({ id, name, at, used }) => ({ id, name, at, used, here: id === me.passkey })),
    sessions: sessions().map(({ hash: h, device, at, seen }) => ({ id: h.slice(0, 16), device, at, seen, here: h === me.hash })),
  });
});
gate.post("/leave", (c) => {
  const s = sessionOf(c);
  if (s) settings.set("sessions", sessions().filter((x) => x.hash !== s.hash));
  deleteCookie(c, COOKIE, cookie);
  return c.json({ ok: true });
});
gate.post("/leave-others", (c) => {
  const me = signedIn(c);
  settings.set("sessions", sessions().filter((x) => x.hash === me.hash));
  return c.json({ ok: true });
});
gate.delete("/passkeys/:id", (c) => {
  const me = signedIn(c);
  if (!justProved(me)) return c.json({ error: "Confirm it's you first.", prove: true }, 428);
  const left = passkeys().filter((p) => p.id !== c.req.param("id"));
  if (left.length === passkeys().length) throw new Error("That passkey is already gone.");
  if (!left.length) throw new Error("This is the only passkey. Add another before removing it, or you couldn't sign in.");
  settings.set("passkeys", left);
  settings.set("sessions", sessions().filter((s) => s.passkey !== c.req.param("id"))); // and whoever is signed in with it
  return c.json({ ok: true });
});
gate.onError((e, c) => c.json({ error: e instanceof z.ZodError || e instanceof SyntaxError ? "That request made no sense." : e.message }, 400));
