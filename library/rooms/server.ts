import { createHmac, randomBytes } from "node:crypto";
import { Hub, LIMITS } from "./hub.ts";
import { read, sign } from "./ticket.ts";

/**
 * Lets people into live rooms. Online they meet on the person's own room server, which all their apps
 * share. While working locally there's none, so the app passes the messages on itself (localRooms).
 */
const { ROOMS_URL, ROOMS_ID, ROOMS_SECRET, VERCEL } = process.env;
/** False online when the room server isn't set up. Say so, rather than show a room nobody can enter. */
export const canMeet = Boolean(ROOMS_URL && ROOMS_ID && ROOMS_SECRET) || !VERCEL;

/** What stands in for the room server. One for the whole process, also after a file changes. */
const here = ((globalThis as { __rooms?: { hub: Hub; secret: string; lines: Map<string, { take: (text: string) => void }> } }).__rooms ??= { hub: new Hub(), secret: randomBytes(32).toString("hex"), lines: new Map() });
const APP = "local";

/** Give this to the browser, whose joinRoom() asks for it, only once the app has decided that this person may enter this room. */
export function pass(o: {
  /** The room's code, or the id of the group or game it belongs to. */
  room: string;
  /** What only this person or device knows itself by: the account's id, or a long random value the device keeps. It isn't shown to others. */
  person: string;
  name: string;
  /** The most people at once, up to 32. */
  max?: number;
  /** Who may change what the room keeps. Only the host, unless it's something everyone draws or writes in together. */
  keeps?: "host" | "all";
}) {
  const online = Boolean(ROOMS_URL && ROOMS_ID && ROOMS_SECRET), secret = online ? ROOMS_SECRET! : here.secret;
  const id = createHmac("sha256", secret).update(`person ${o.person}`).digest("base64url").slice(0, 12);
  return {
    url: online ? ROOMS_URL! : null,
    ticket: sign({ app: online ? ROOMS_ID! : APP, room: o.room.slice(0, 100), id, name: o.name.trim().slice(0, 40) || "Guest", max: Math.min(o.max ?? 8, LIMITS.people), keeps: o.keeps ?? "host", until: Date.now() + 60_000 }, secret),
  };
}
/** A code to read out: no letters or digits that look or sound alike. */
export const roomCode = (length = 5) => Array.from(randomBytes(length), (b) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[b % 31]).join("");

/** `export const { GET, POST } = localRooms;` in app/api/rooms/route.ts. Online there's nothing there. */
export const localRooms = {
  GET(request: Request) {
    const t = VERCEL ? null : read(new URL(request.url).searchParams.get("ticket"), () => here.secret);
    if (!t) return new Response(null, { status: 404 });
    const line = randomBytes(16).toString("hex"), text = new TextEncoder();
    let end = () => {};
    return new Response(new ReadableStream({
      start(c) {
        let open = true;
        const put = (s: string) => { if (open) try { c.enqueue(text.encode(s)); } catch { end(); } };
        const tell = (m: unknown) => put(`data: ${JSON.stringify(m)}\n\n`);
        const beat = setInterval(() => put(": still here\n\n"), 15_000);
        let seat: ReturnType<Hub["join"]> = null;
        end = () => { if (!open) return; ((open = false), clearInterval(beat), here.lines.delete(line), seat?.over()); try { c.close(); } catch { /* closed from the other side */ } };
        tell({ is: "line", line });
        seat = here.hub.join(t, tell, (why) => (tell({ is: "out", why }), end()));
        if (seat) here.lines.set(line, seat);
        request.signal.addEventListener("abort", end, { once: true });
      },
      cancel: () => end(),
    }), { headers: { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" } });
  },
  async POST(request: Request) {
    const { line, all } = (await request.json().catch(() => ({}))) as { line?: string; all?: string[] }, seat = here.lines.get(line ?? "");
    if (VERCEL || !seat || !Array.isArray(all)) return new Response(null, { status: 404 });
    for (const m of all) if (typeof m === "string") seat.take(m);
    return new Response(null, { status: 204 });
  },
};
