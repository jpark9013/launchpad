/**
 * Posts to a Discord channel. Someone who runs the channel makes the address under Edit Channel,
 * Integrations, Webhooks. Whoever has it can post there, so keep it on the server and never show it again.
 */
const HOOK = /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/(\d{15,22})\/([\w-]{50,100})$/;
export const isDiscordHook = (address: unknown): address is string => typeof address === "string" && HOOK.test(address.trim());
export interface Post { text?: string; title?: string; /** Where the title leads. */ url?: string; /** "#d9480f" */ color?: string; /** A public picture. */ image?: string; /** Who it's from, instead of the name the webhook has. */ as?: string }
const cut = (s: string | undefined, n: number) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** "gone" means the channel or the webhook was deleted: forget the address. "later" means Discord is busy or away. Never sends to any other host. */
export async function postToDiscord(address: string, { text, title, url, color, image, as }: Post): Promise<"sent" | "gone" | "later"> {
  const [, id, token] = HOOK.exec(address.trim()) ?? [];
  if (!id) return "gone";
  const rich = title || image;
  const body = JSON.stringify({
    ...(rich ? { embeds: [{ title: cut(title, 256), description: cut(text, 4000), url, ...(color && { color: parseInt(color.replace("#", ""), 16) }), ...(image && { image: { url: image } }) }] } : { content: cut(text, 2000) || "…" }),
    ...(as && { username: cut(as.replace(/discord|clyde/gi, "").trim(), 80) || undefined }),
    // What people wrote can't ping the whole server.
    allowed_mentions: { parse: [] },
  });
  for (let i = 0; i < 2; i++) {
    const r = await fetch(`https://discord.com/api/v10/webhooks/${id}/${token}`, { method: "POST", redirect: "error", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (r?.ok) return "sent";
    if (r?.status === 401 || r?.status === 404) return "gone";
    const wait = r?.status === 429 ? Number(r.headers.get("retry-after")) : NaN;
    if (!(wait <= 3)) break;
    await new Promise((x) => setTimeout(x, wait * 1000 + 100));
  }
  return "later";
}
