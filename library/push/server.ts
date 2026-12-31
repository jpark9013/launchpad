import "server-only";
import { sendNotification } from "web-push";

/** Launchpad makes these two for the app at Ship. The public one goes to the browser. */
const { PUSH_PUBLIC_KEY = "", PUSH_PRIVATE_KEY = "" } = process.env;
export const publicKey = PUSH_PUBLIC_KEY;
export const canPush = Boolean(PUSH_PUBLIC_KEY && PUSH_PRIVATE_KEY);

export interface Device { endpoint: string; p256dh: string; auth: string }
/** `url` is the page it opens, `tag` makes a later one take the place of an earlier one. */
export interface Message { title: string; body: string; url: string; tag?: string }

/** The companies that deliver these. An address anywhere else would make this server call whatever somebody likes. */
const HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
export function isDevice(d: Device) {
  try {
    const { protocol, hostname, port } = new URL(d.endpoint);
    return d.endpoint.length < 1000 && protocol === "https:" && !port && HOSTS.test(hostname) && /^[\w-]{87}=?$/.test(d.p256dh) && /^[\w-]{22}(==)?$/.test(d.auth);
  } catch {
    return false;
  }
}

/** Sends to every device at once, and gives back the addresses that no longer lead to one, for the app to forget. */
export async function push(devices: Device[], message: Message) {
  const gone: string[] = [];
  if (!canPush) return gone;
  // Who's sending, for the push services. They take only https, which leaves out localhost.
  const { BETTER_AUTH_URL: home = "" } = process.env;
  const options = { vapidDetails: { subject: home.startsWith("https:") ? home : "https://example.com", publicKey: PUSH_PUBLIC_KEY, privateKey: PUSH_PRIVATE_KEY }, TTL: 86_400, timeout: 10_000 };
  await Promise.all(devices.filter(isDevice).map(async (d) => {
    try {
      await sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, JSON.stringify({ ...message, title: message.title.slice(0, 100), body: message.body.slice(0, 300) }), options);
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) gone.push(d.endpoint);
      else console.error("Couldn't notify:", status ?? (e as Error).message);
    }
  }));
  return gone;
}
