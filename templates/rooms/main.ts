import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { Hub, LIMITS } from "./hub.ts";
import { read, secretWith } from "./ticket.ts";

/** The live rooms of every app its owner makes with Launchpad. Fly.io starts it when someone joins one and stops it when the last has left. */
const key = process.env.ROOMS_KEY;
if (!key) throw new Error("ROOMS_KEY is missing.");
const secretOf = secretWith(key), hub = new Hub(), MOST = 800;

const http = createServer((q, r) => (q.url === "/health" ? r.end("ok") : r.writeHead(404).end())).listen(Number(process.env.PORT ?? 8080), process.env.HOST ?? "0.0.0.0");
const sockets = new WebSocketServer({ server: http, maxPayload: LIMITS.message * 4, perMessageDeflate: false });
const alive = new WeakSet<object>();

sockets.on("connection", (s) => {
  s.on("error", () => s.terminate());
  if (sockets.clients.size > MOST) return s.close(1013);
  alive.add(s);
  s.on("pong", () => alive.add(s));
  // The first message is the ticket. Whoever has none doesn't stay.
  const late = setTimeout(() => s.terminate(), 5000);
  let seat: ReturnType<Hub["join"]> = null;
  s.on("close", () => (clearTimeout(late), seat?.over()));
  s.once("message", (first) => {
    clearTimeout(late);
    const t = read(String(first), secretOf);
    if (!t) return s.close(4001);
    // Someone whose line can't keep up is dropped, and comes back to how things are now.
    const send = (m: unknown) => { if (s.bufferedAmount > 2_000_000) s.terminate(); else if (s.readyState === 1) s.send(JSON.stringify(m)); };
    seat = hub.join(t, send, (why) => (send({ is: "out", why }), s.close(4000)));
    s.on("message", (m) => seat?.take(String(m)));
  });
});
setInterval(() => { for (const s of sockets.clients) if (alive.delete(s)) s.ping(); else s.terminate(); }, 20_000);
process.on("SIGTERM", () => { http.close(); for (const s of sockets.clients) s.close(1012); setTimeout(() => process.exit(0), 500); });
