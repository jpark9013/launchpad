import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * The visitor's AI sign-ins, encrypted in cookies on their own device that page scripts can't read,
 * and kept nowhere else. Only lib/ai.ts and app/api/ai may use this file: Launchpad won't deploy an
 * app where anything else does. The secret is made for the app's hosting, where it can't be read
 * back, and Launchpad keeps no copy.
 */
export const COOKIE = "ai";
export const CHATGPT = "ai_chatgpt";
export const FREE = "ai_free";
export const DAYS = 30;

function secret() {
  const s = process.env.AI_COOKIE_SECRET ?? (process.env.VERCEL ? "" : "local-development-only");
  if (!s) throw new Error("AI_COOKIE_SECRET is missing. Press Ship in Launchpad to set it.");
  return createHash("sha256").update(s).digest();
}
/** Bind credentials to the app login on a shared browser. Anonymous apps keep their existing cookies. */
export const sessionOf = (jar: Jar) =>
  jar.get("__Secure-better-auth.session_token")?.value ?? jar.get("better-auth.session_token")?.value ?? "";

export function seal(value: string, session = "") {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", secret(), iv);
  if (session) c.setAAD(Buffer.from(session));
  const body = Buffer.concat([c.update(value, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}
export function unseal(sealed: string | undefined, session = ""): string | null {
  if (!sealed) return null;
  try {
    const raw = Buffer.from(sealed, "base64url");
    const d = createDecipheriv("aes-256-gcm", secret(), raw.subarray(0, 12), { authTagLength: 16 });
    if (session) d.setAAD(Buffer.from(session));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
export const cookieOptions = (seconds = DAYS * 86_400) => ({ httpOnly: true, secure: Boolean(process.env.VERCEL), sameSite: "lax" as const, path: "/", maxAge: seconds });

/* ChatGPT's tokens are longer than one cookie may be, so they are spread over a few. */
const PART = 3500;
const PARTS = 4;
interface Jar { get(name: string): { value: string } | undefined }
interface WritableJar extends Jar { set(name: string, value: string, options: ReturnType<typeof cookieOptions>): unknown; delete(name: string): unknown }
export function readLong(jar: Jar, name: string) {
  let all = "";
  for (let i = 0; i < PARTS; i++) {
    const part = jar.get(`${name}.${i}`)?.value;
    if (!part) break;
    all += part;
  }
  return unseal(all, sessionOf(jar));
}
export function writeLong(jar: WritableJar, name: string, value: string | null, session = sessionOf(jar)) {
  const sealed = value === null ? "" : seal(value, session);
  if (sealed.length > PART * PARTS) throw new Error("The sign-in is too long to keep in cookies.");
  for (let i = 0; i < PARTS; i++) {
    const part = sealed.slice(i * PART, (i + 1) * PART);
    if (part) jar.set(`${name}.${i}`, part, cookieOptions());
    else jar.delete(`${name}.${i}`);
  }
}
