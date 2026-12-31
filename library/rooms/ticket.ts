import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** What lets one person into one room. The app's server signs it, and the room server, which knows no apps, checks it. */
export interface Ticket {
  /** The app's id at the room server. */
  app: string;
  room: string;
  /** Who it is to the others. It can't be turned back into what the app knows them by. */
  id: string;
  name: string;
  /** The most people in the room. */
  max: number;
  /** Who may change what the room keeps: only the host, or everyone. */
  keeps: "host" | "all";
  /** Until when it opens the door, in milliseconds. Whoever is in stays in. */
  until: number;
}
const hmac = (key: string, text: string) => createHmac("sha256", key).update(text).digest("base64url");
const sha256 = (text: string) => createHash("sha256").update(text).digest();
const same = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));

/** An app's id and secret, worked out from its address, so the room server needs no list of apps. */
export const credentials = (origin: string, key: string) => ({ id: `${hmac(key, `id ${origin}`)}.${origin}`, secret: hmac(key, `secret ${origin}`) });

export function sign(ticket: Ticket, secret: string) {
  const body = Buffer.from(JSON.stringify(ticket)).toString("base64url");
  return `${body}.${hmac(secret, body)}`;
}
/** Null when it's too old, was changed, or comes from an app Launchpad didn't make. `secretOf` finds the secret by the app's id. */
export function read(sealed: unknown, secretOf: (app: string) => string | null): Ticket | null {
  if (typeof sealed !== "string" || sealed.length > 2000) return null;
  try {
    const [body, mark] = sealed.split("."), t = JSON.parse(Buffer.from(body, "base64url").toString()) as Ticket;
    const secret = typeof t.app === "string" ? secretOf(t.app) : null;
    return secret && same(mark ?? "", hmac(secret, body)) && t.until > Date.now() ? t : null;
  } catch {
    return null;
  }
}
/** For the room server, which holds the key. */
export const secretWith = (key: string) => (app: string) => {
  const c = credentials(app.slice(44), key);
  return same(app, c.id) ? c.secret : null;
};
