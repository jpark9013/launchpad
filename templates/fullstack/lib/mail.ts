import "server-only";

/**
 * Email, sent by one endpoint that all of the owner's apps share, from the owner's own address.
 * Launchpad sets these three when it's on. There are three kinds, worded by the endpoint: the app
 * fills in the names and where the button leads, which has to be a page of this app.
 */
const { MAIL_URL, MAIL_ID, MAIL_SECRET } = process.env;
const dev = process.env.NODE_ENV === "development";
const home = process.env.BETTER_AUTH_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");

/** Whether there's email at all. Without it, don't show anything that needs it. */
export const canMail = Boolean(MAIL_URL && MAIL_ID && MAIL_SECRET) || dev;

type Message =
  | { kind: "reset"; link: string }
  /** `who` invites them, to `what`. */
  | { kind: "invite"; link: string; who: string; what: string }
  /** `what` is the whole message, one line. Only to someone who turned reminders on, with a way to turn them off on the page it links to. */
  | { kind: "reminder"; link: string; what: string };

/** Sends one email, or throws with a sentence to show. Call limit() from lib/guard.ts first: the owner's address can send 500 a day for all their apps together. */
export async function sendMail(to: string, message: Message) {
  const body = { ...message, to, app: "__APP_NAME__", link: new URL(message.link, home).href };
  if (!MAIL_URL) {
    if (dev) return console.info(`\nEmail to ${to} (${body.kind}): ${body.link}\n`);
    throw new Error("This app can't send email.");
  }
  const r = await fetch(`${MAIL_URL}/api/mail`, { method: "POST", headers: { "content-type": "application/json", "x-app": MAIL_ID!, authorization: `Bearer ${MAIL_SECRET}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(25_000) }).catch(() => null);
  if (r?.ok) return;
  console.error("Couldn't send an email:", r?.status ?? "no answer");
  throw new Error(r?.status === 429 ? "No more email can go out today. Try again tomorrow." : "The email couldn't be sent. Try again in a few minutes.");
}
