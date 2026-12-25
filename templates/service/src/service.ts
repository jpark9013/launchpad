import { mkdirSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const NAME = "__APP_NAME__";
const DATA_DIR = process.env.DATA_DIR ?? ".data";
mkdirSync(DATA_DIR, { recursive: true });

/* ---------- Storage ---------- */

const db = new DatabaseSync(path.join(DATA_DIR, "app.db"));
db.exec("pragma journal_mode = wal; pragma busy_timeout = 5000; create table if not exists kv (key text primary key, value text not null)");
export const store = {
  /** The database itself, for tables of your own. */
  db,
  get<T>(key: string, fallback: T): T {
    const row = db.prepare("select value from kv where key = ?").get(key) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : fallback;
  },
  set(key: string, value: unknown) {
    db.prepare("insert into kv values (?, ?) on conflict(key) do update set value = excluded.value").run(key, JSON.stringify(value));
  },
};

/* ---------- Settings and logs ---------- */

const missing = new Set<string>();
/** A secret or setting from the environment. When it isn't there, the status page says so. */
export function need(name: string): string | undefined {
  const value = process.env[name];
  value ? missing.delete(name) : missing.add(name);
  return value || undefined;
}
export const log = (...parts: unknown[]) => console.log(new Date().toISOString(), ...parts);

/* ---------- Work ---------- */

interface Job { state: "starting" | "ok" | "failed"; note: string; at: number | null }
const jobs = new Map<string, Job>();
const stopping = new AbortController();
const UNITS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
type Every = `${number}${keyof typeof UNITS}`;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    if (stopping.signal.aborted) return resolve();
    const done = () => (clearTimeout(timer), stopping.signal.removeEventListener("abort", done), resolve());
    const timer = setTimeout(done, ms);
    stopping.signal.addEventListener("abort", done);
  });
const report = (name: string, state: Job["state"], note = "") => void jobs.set(name, { state, note, at: Date.now() });
function failed(name: string, e: unknown) {
  // The details go to the private log. The page is public.
  report(name, "failed", "It failed and will be tried again. The log has the reason.");
  log(`${name} failed:`, e);
}

/** Repeats a job, starting now. The next turn starts this long after the last one ended. */
export function every(name: string, interval: Every, work: (signal: AbortSignal) => Promise<string | void>) {
  const ms = Number(interval.slice(0, -1)) * UNITS[interval.slice(-1) as keyof typeof UNITS];
  if (!(ms >= 1000)) throw new Error(`"${interval}" isn't an interval of a second or more, like "30s" or "5m".`);
  jobs.set(name, { state: "starting", note: "", at: null });
  begin.push(async () => {
    while (!stopping.signal.aborted) {
      try {
        report(name, "ok", (await work(stopping.signal)) ?? "");
      } catch (e) {
        if (!stopping.signal.aborted) failed(name, e);
      }
      await sleep(ms);
    }
  });
}

/** Holds a long-lived connection open, starting it again whenever it ends. */
export function keep(name: string, connect: (signal: AbortSignal, up: (note?: string) => void) => Promise<void>) {
  jobs.set(name, { state: "starting", note: "", at: null });
  begin.push(async () => {
    let wait = 1000;
    while (!stopping.signal.aborted) {
      const began = Date.now();
      try {
        await connect(stopping.signal, (note) => report(name, "ok", note ?? "Connected"));
        if (!stopping.signal.aborted) report(name, "starting", "The connection closed. Connecting again.");
      } catch (e) {
        if (!stopping.signal.aborted) failed(name, e);
      }
      wait = Date.now() - began > 60_000 ? 1000 : Math.min(wait * 2, 300_000);
      await sleep(wait);
    }
  });
}
const begin: (() => Promise<void>)[] = [];

/* ---------- Web ---------- */

type Handler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
const routes = new Map<string, Handler>();
export const route = (path: string, handler: Handler) => void routes.set(path, handler);

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const ago = (at: number | null) => {
  if (!at) return "not yet";
  const s = Math.round((Date.now() - at) / 1000);
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};
const WORDS = { starting: "Starting", ok: "Working", failed: "Failing" };
function statusPage() {
  const list = [...jobs].map(([name, j]) => `<li><b>${escape(name)}</b> <span class="${j.state}">${WORDS[j.state]}</span><br><small>${escape([j.note, ago(j.at)].filter(Boolean).join(", "))}</small></li>`).join("");
  const keys = missing.size ? `<p class="failed">Waiting for ${escape([...missing].join(", "))}. Add ${missing.size > 1 ? "them" : "it"} under Secrets in Launchpad, then press Ship.</p>` : "";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="30"><title>${escape(NAME)}</title>
<style>:root{color-scheme:light dark}body{font:17px/1.5 system-ui,sans-serif;max-width:34rem;margin:0 auto;padding:2rem 1.25rem}h1{font-size:1.5rem}ul{list-style:none;padding:0}li{padding:.75rem 0;border-top:1px solid color-mix(in srgb,currentColor 20%,transparent)}small{opacity:.75}.ok{color:light-dark(#17663a,#7fd6a0)}.failed{color:light-dark(#a32020,#ff9c94)}</style>
<h1>${escape(NAME)}</h1>${keys}<ul>${list}</ul><small>Running for ${ago(Date.now() - process.uptime() * 1000).replace(" ago", "")}</small></html>`;
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://localhost");
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  try {
    const handler = routes.get(pathname);
    if (handler) await handler(req, res);
    else if (pathname === "/health") res.setHeader("content-type", "application/json").end('{"ok":true}');
    else if (pathname === "/") res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" }).end(statusPage());
    else res.writeHead(404).end("Not found");
  } catch (e) {
    log(`${req.method} ${pathname} failed:`, e);
    if (!res.headersSent) res.writeHead(500);
    res.end("Something went wrong");
  }
});

/** Opens the status page and starts every job. Call it once, last. */
export function start() {
  const port = Number(process.env.PORT ?? 8080);
  server.listen(port, () => log(`${NAME} is running on port ${port}`));
  for (const run of begin) void run();
}

async function stop() {
  if (stopping.signal.aborted) return;
  log("Stopping");
  stopping.abort();
  server.close();
  server.closeAllConnections();
  await new Promise((r) => setTimeout(r, 1000)); // let jobs put their work down
  db.close();
  process.exit(0);
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
