import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { tell } from "../desktop/running.mjs";
import { sweepHomes } from "./cleanup.ts";
import { analyze } from "./analyze.ts";
import { DATA_DIR, DESKTOP, DIST, HOST, PORT, WEB } from "./config.ts";
import { availableProviders, connect, connections, disconnect, finishSignIn, KEYS } from "./connections.ts";
import { events, parentDir, repos, runs, settings } from "./db.ts";
import { faults, noteFault } from "./faults.ts";
import * as fly from "./deploy/fly.ts";
import * as vercel from "./deploy/vercel.ts";
import { changedSince, diffSince, gh, initRepo, isRepo, parseGithub, remoteOf, trackedAndNew } from "./git.ts";
import { commands, dataOf, findFile, MAX_FILE, saveFile, saveView, sweepFiles } from "./files.ts";
import { FREE_DAILY, FREE_KEY, freeAi, setDaily, startFreeAi, stopFreeAi } from "./freeai.ts";
import { gate, justProved, sessionOf } from "./gate.ts";
import { deleteRooms, makeRooms, rooms } from "./rooms.ts";
import { endpoint, makeEndpoint, setDiscordClient, setGoogleClient, setMail, tryMail, turnOff } from "./endpoint.ts";
import { iconOf } from "./icon.ts";
import { addNewPresets, forEveryApp, MOST_BLOCKS, MOST_TEXT } from "./instructions.ts";
import { isAiKey, ownerAi, WHY } from "./guardrail.ts";
import { OFF, tend } from "./keeper.ts";
import { actions, disableActions, stopWatch } from "./actions.ts";
import { addMcp, connectPlugin, mcpServers, pinAll, removeMcp, setMcp } from "./mcp.ts";
import { logins, stopLogin } from "./mcplogin.ts";
import { addPlugin, addedPlugins, findServers, fromRegistry, iconFor, listing, removePlugin, setPlugin, shelf } from "./market.ts";
import { LIBRARY, pieces } from "./library.ts";
import { notices } from "./notices.ts";
import { modelsFor } from "./models.ts";
import { readPlan, setBudget, usage } from "./limits.ts";
import { addNote, bus, busy as running, cancel, editNote, estimateTokens, rate, goBackLive, going, isWeb, recoverInterrupted, resume, staff, start, stopAll, rollback, shotsDir, stopReviews, undo, useWeaker, warmFor } from "./pipeline.ts";
import { isInside, OS, openEditor, openWith, pickFolder, real } from "./platform.ts";
import { isEnv, prepareSandbox } from "./sandbox.ts";
import { gameUpdates, leaveGame, nextGames, updateGames } from "./refresh.ts";
import { redact, scanFiles } from "./scan.ts";
import { change as changeServices } from "./services.ts";
import { shipAll } from "./shipall.ts";
import { alsoOpen, change, combine, combining, release, releasing, source, readyToRelease, test, testing } from "./source.ts";
import { preview, refresh, refreshAll, refreshNow, web } from "./tracker.ts";
import { cancelSignIn, signIn, signInState } from "./signin.ts";
import { sizeByRules, slugify } from "./triage.ts";
import { KINDS } from "./creation.ts";
import type { Choice, Kind, Repo, Review } from "./types.ts";
import { installOnQuit, settled, update, updateProblem, updates } from "./update.ts";
import { blocked, leaveOut, unfinished } from "./unfinished.ts";
import { hostUsage } from "./usage.ts";
import { vault } from "./vault.ts";

/* ---------- Who may talk to this server ---------- */

const tokenFile = path.join(DATA_DIR, "session-token");
if (!existsSync(tokenFile)) writeFileSync(tokenFile, randomBytes(32).toString("hex"), { mode: 0o600 });
const token = readFileSync(tokenFile, "utf8").trim();
const valid = (t: string | undefined) => t !== undefined && t.length === token.length && timingSafeEqual(Buffer.from(t), Buffer.from(token));

const origin = WEB ?? `http://${HOST}:${PORT}`;
const app = new Hono();
// Fly.io asks this under another name, and only wants to know that there's an answer.
if (WEB) app.get("/health", (c) => c.text("ok"));

app.onError((e, c) => {
  if (!(e instanceof z.ZodError)) noteFault(`${c.req.method} ${c.req.path.replace(/\/[0-9a-f-]{8,}/g, "/:id")}`, e);
  const message = e instanceof z.ZodError ? z.prettifyError(e) : e.message;
  return c.json({ error: redact(message) }, 400);
});

app.use(async (c, next) => {
  // Exact host stops DNS rebinding; origin and custom header stop other sites and other local apps.
  if (c.req.header("host") !== new URL(origin).host) return c.text("Wrong host.", 421);
  const from = c.req.header("origin");
  if ((from || (WEB && c.req.method !== "GET" && c.req.method !== "HEAD")) && from !== origin) return c.text("Wrong origin.", 403);
  if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.header("x-launchpad") !== "1") return c.text("Missing header.", 403);
  c.header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src https: http:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  // Otherwise a window can go on showing an older version's screens after an update. Files in assets are named after their contents.
  if (!c.req.path.startsWith("/assets/")) c.header("Cache-Control", "no-store");

  if (WEB) return online(c, next);
  const key = c.req.query("k");
  if (key !== undefined) {
    if (valid(key)) setCookie(c, "launchpad", token, { httpOnly: true, sameSite: "Strict", path: "/", maxAge: 60 * 60 * 24 * 90 });
    else deleteCookie(c, "launchpad");
    return c.redirect("/");
  }
  if (!valid(getCookie(c, "launchpad"))) {
    return c.text("This window isn't signed in to Launchpad. Open the Launchpad app, or run `npm start` in its folder.", 401);
  }
  await next();
});

/** On the internet: the owner's passkey, then their own AI, before anything can be done. See gate.ts. */
let lastUse = Date.now();
async function online(c: Context, next: () => Promise<void>) {
  const { path: to, method } = c.req;
  if (WEB!.startsWith("https:")) c.header("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  c.header("Cross-Origin-Opener-Policy", "same-origin");
  c.header("X-Robots-Tag", "noindex");
  const session = sessionOf(c);
  if (to === "/api/gate" || to.startsWith("/api/gate/") || STRANGERS.has(to)) return next();
  if (!session) return to.startsWith("/api/") ? c.json({ error: "You've been signed out.", signIn: true }, 401) : c.html(page("gate.html"));
  lastUse = Date.now();
  const does = `${method} ${to}`;
  if (AT_HOME.test(does)) throw new Error("This only works when Launchpad runs on your own computer.");
  if (method !== "GET" && !BEFORE_AI.test(to) && !(await availableProviders()).length) return c.json({ error: "Connect your own AI in Settings first. Nothing here runs without it." }, 403);
  if (PROVE.test(does) && !justProved(session)) return c.json({ error: "Confirm it's you first.", prove: true }, 428);
  return next();
}
const page = (name: string) => readFileSync(path.join(DIST, name), "utf8");
const STRANGERS = new Set(["/gate.js", "/gate.css", "/icon.svg"]);
/** What needs the person at the computer, or names folders on it. */
const AT_HOME = /^\w+ \/api\/(quit|update|update\/check|sandbox|pick-folder|scan|library\/open|repos\/[^/]+\/open)$|^POST \/api\/repos$/;
const BEFORE_AI = /^\/api\/(connections|signin)\//;
/** Can delete a project everywhere, or start a program outside the sandbox. */
const PROVE = /^POST \/api\/(actions\/disable|mcp|plugins\/[^/]+|market\/[^/]+|repos\/[^/]+\/services)$|^PATCH \/api\/mcp\/|^DELETE \/api\/google$/;

const body = async <T>(c: { req: { json: () => Promise<unknown> } }, schema: z.ZodType<T>) => schema.parse(await c.req.json());
const theRepo = (id: string) => {
  const r = repos.get(id);
  if (!r) throw new Error("That repo is no longer tracked.");
  return r;
};

/** Launchpad's own copy is also in use while pull requests are joined in it, which isn't a run. */
const joiningIn = (id: string | null | undefined) => combining() && id === source()?.id;
const busy = (id: string) => running(id) || joiningIn(id);
const notJoining = (id: string | null | undefined) => {
  if (joiningIn(id)) throw new Error("Wait until the pull requests are joined.");
};

if (WEB) app.route("/api/gate", gate);

/* ---------- Overview ---------- */

const seen = (r: Repo) => ({ ...r, busy: busy(r.id), unfinished: unfinished(r).length });
const live = (r: Repo | null) => r && { ...seen(r), status: r.status && { ...r.status, waiting: readyToRelease(r) } };
/** The window's timers stop while it's hidden. Keep notifications and the Dock count in the server. */
if (DESKTOP) {
  let badge = 0;
  const changes = notices();
  setInterval(() => {
    const own = source();
    const all = repos.all().filter((r) => !r.self);
    if (own) all.push(own);
    const projects = all.map((r) => ({ id: r.id, name: r.name, self: r.self, waiting: busy(r.id) || blocked(r) ? 0 : r.self ? readyToRelease(r) : r.status?.waiting ?? 0 }));
    const n = projects.reduce((sum, p) => sum + p.waiting, 0);
    if (n !== badge) tell({ badge: (badge = n) });
    for (const notice of changes(projects, runs.overview())) tell({ notice });
  }, 5000).unref();
}
app.get("/api/state", (c) => {
  const all = repos.all();
  void refreshAll(5 * 60_000, all);
  return c.json({ parent: parentDir(all).replace(homedir(), "~"), repos: all.filter((r) => !r.self).map(seen), runs: runs.overview(), own: live(source()), folders: folders(), folderIcons: folderIcons(), games: gameUpdates(all), fix: faults().find((f) => f.work?.state === "open")?.work!.url ?? null });
});
app.get("/api/connections", async (c) => c.json(await connections()));

/** For the desktop app, when it finds a different version running. */
app.post("/api/quit", (c) => {
  setTimeout(() => leave(), 100);
  return c.json({ ok: true });
});

/** The update was asked for while something was going. It waits, so that nothing is cut off. */
let queued = false;
const idle = () => !going() && !testing() && !releasing() && !combining();
const install = async () => {
  const how = await update();
  if (how === "restart") setTimeout(() => void stopAll().finally(again), 200);
  else if (DESKTOP) setTimeout(() => windowCommand("restart"), 200);
};
setInterval(() => {
  if (!queued || !idle()) return;
  queued = false;
  void install().catch((e: Error) => updateProblem(redact(e.message)));
}, 1000).unref();
app.get("/api/version", (c) => c.json({ ...updates(), queued }));
app.post("/api/update/check", async (c) => {
  updates(true);
  // Long enough to hear whether there is one; a download goes on by itself.
  await Promise.race([settled(), new Promise((r) => setTimeout(r, 4000))]);
  return c.json({ ...updates(), queued });
});
app.post("/api/update", async (c) => {
  queued = !idle();
  if (!queued) await install();
  return c.json({ queued });
});
app.delete("/api/update", (c) => ((queued = false), c.json({ queued })));
/** The same process with the new code, so it stays in the terminal it was started from. */
const again = () => process.execve!(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], { ...process.env, LAUNCHPAD_NO_OPEN: "1" });

const KeyService = z.enum(Object.keys(KEYS) as [keyof typeof KEYS, ...(keyof typeof KEYS)[]]);
const BrowserService = z.enum(["github", "vercel", "neon", "fly", "claude", "chatgpt", "claudeplan", "googleplan"]);
app.put("/api/connections/:service", async (c) => {
  const { key } = await body(c, z.object({ key: z.string().trim().min(10).max(5000) }));
  await connect(KeyService.parse(c.req.param("service")), key);
  return c.json(await connections());
});
app.delete("/api/connections/:service", async (c) => {
  disconnect(z.union([KeyService, BrowserService]).parse(c.req.param("service")));
  return c.json(await connections());
});
app.post("/api/signin/:service", async (c) => c.json(await signIn(BrowserService.parse(c.req.param("service")), finishSignIn, c.req.query("usage") === "1")));
app.get("/api/signin/:service", (c) => c.json(signInState(BrowserService.parse(c.req.param("service")))));
app.delete("/api/signin/:service", (c) => (cancelSignIn(BrowserService.parse(c.req.param("service"))), c.json({ ok: true })));

/* The server that all apps' live rooms share. */
app.get("/api/rooms", (c) => c.json({ rooms: rooms() }));
app.post("/api/rooms", async (c) => (await makeRooms(), c.json({ rooms: rooms() })));
app.delete("/api/rooms", async (c) => (await deleteRooms(), c.json({ rooms: rooms() })));

/* Google sign-in, Discord sign-in and email for every app with accounts, through one endpoint. */
app.get("/api/endpoint", (c) => c.json({ endpoint: endpoint() }));
app.post("/api/endpoint", async (c) => {
  const { name } = await body(c, z.object({ name: z.string().trim().min(1, "Give the endpoint a name.").max(60) }));
  await makeEndpoint(slugify(name));
  return c.json({ endpoint: endpoint() });
});
const Secret = z.string().trim().min(10, "That's too short for a client secret.").max(200);
app.put("/api/endpoint/google", async (c) => {
  const { client, secret } = await body(c, z.object({ client: z.string().trim().regex(/^[\w-]+\.apps\.googleusercontent\.com$/, "A client ID ends in .apps.googleusercontent.com."), secret: Secret }));
  await setGoogleClient(client, secret);
  return c.json({ endpoint: endpoint() });
});
app.put("/api/endpoint/discord", async (c) => {
  const { client, secret } = await body(c, z.object({ client: z.string().trim().regex(/^\d{17,20}$/, "A Discord client ID is a long number."), secret: Secret }));
  await setDiscordClient(client, secret);
  return c.json({ endpoint: endpoint() });
});
app.put("/api/endpoint/mail", async (c) => {
  // Google shows it in four groups of four.
  const { address, password } = await body(c, z.object({ address: z.email("Check the address.").max(200), password: z.string().transform((s) => s.replace(/\s/g, "")).pipe(z.string().regex(/^[a-z]{16}$/i, "An app password has 16 letters.")) }));
  await setMail(address, password);
  return c.json({ endpoint: endpoint() });
});
app.post("/api/endpoint/mail/try", async (c) => (await tryMail(), c.json({ ok: true })));
app.delete("/api/endpoint/:part", async (c) => {
  const part = z.enum(["google", "discord", "mail"]).parse(c.req.param("part"));
  await turnOff(part === "google" ? "client" : part);
  return c.json({ endpoint: endpoint() });
});

app.post("/api/sandbox", async (c) => (await prepareSandbox(), c.json(await connections(true))));

/* ---------- Preferences and model choice ---------- */

const PriorityChoice = z.enum(["auto", "balanced", "quality", "cheap", "fast"]);
const readPrefs = () => ({ priority: settings.get<Choice>("priority", "auto"), cap: settings.get<number | null>("cap", 5), maxAgents: settings.get("maxAgents", 5), parent: parentDir(),
  autoDebug: settings.get("autoDebug", true), instructions: forEveryApp(), review: settings.get<Review>("review", OFF), reviewPaused: settings.get("reviewPaused", false), autoUpdate: settings.get("autoUpdate", true) });
const ReviewChoice = z.object({ every: z.literal([0, 4, 24, 168]), does: z.enum(["suggest", "change"]), paused: z.boolean().optional() });
/** Every request carries these, so there's a limit to all of them together. */
const Blocks = z.array(z.object({ id: z.string().min(1).max(40), title: z.string().trim().max(80), text: z.string().trim().min(1).max(10_000), on: z.boolean(), for: z.enum(["build", "debug", "game"]).optional() })).max(MOST_BLOCKS)
  .refine((l) => l.reduce((n, i) => n + i.text.length, 0) <= MOST_TEXT, "That's more than 20,000 characters in all. Models follow short instructions better, so shorten some or remove a block.");
app.get("/api/prefs", (c) => c.json(readPrefs()));
app.put("/api/prefs", async (c) => {
  const p = await body(c, z.object({ priority: PriorityChoice, cap: z.number().min(0.1).max(500).nullable(), maxAgents: z.int().min(1).max(6), parent: z.string().trim().min(1).max(1000),
    autoDebug: z.boolean(), instructions: Blocks, review: ReviewChoice, reviewPaused: z.boolean(), autoUpdate: z.boolean() }).partial());
  if (p.parent !== undefined) {
    if (WEB) throw new Error("This only works when Launchpad runs on your own computer.");
    const dir = path.resolve(p.parent.replace(/^~(?=[\\/]|$)/, homedir()));
    if (!path.isAbsolute(p.parent.replace(/^~/, homedir())) || !existsSync(dir) || !statSync(dir).isDirectory()) throw new Error("There's no folder at that path.");
    settings.set("parent", dir);
  }
  for (const k of ["maxAgents", "priority", "cap", "autoDebug", "review", "reviewPaused", "autoUpdate"] as const) if (p[k] !== undefined) settings.set(k, p[k]);
  if (p.instructions) settings.set("instructionBlocks", p.instructions);
  if (p.reviewPaused) stopReviews();
  return c.json(readPrefs());
});

/** What went wrong in Launchpad itself, and what's being done about it. */
app.get("/api/self", (c) => c.json({ on: settings.get("selfDebug", true), installed: Boolean(process.env.LAUNCHPAD_INSTALLED), own: source()?.id ?? null, faults: faults().map(({ trace: _, ...f }) => f) }));
app.put("/api/self", async (c) => {
  settings.set("selfDebug", (await body(c, z.object({ on: z.boolean() }))).on);
  return c.json({ ok: true });
});
/** The person's own change to Launchpad. */
const own = () => {
  const repo = source();
  if (!repo) throw new Error("Sign in to GitHub in Settings with the account that owns Launchpad.");
  return repo;
};
app.get("/api/self/change", async (c) => {
  const repo = own();
  return c.json({ change: await change(repo), others: alsoOpen(repo), left: unfinished(repo) });
});
app.post("/api/self/:what{test|release|combine}", async (c) => {
  const repo = own();
  if (busy(repo.id)) throw new Error("Wait for the current run to finish first.");
  const what = c.req.param("what");
  if (what === "combine") return c.json(await combine(repo));
  await (what === "test" ? test : release)(repo);
  return c.json({ ok: true });
});
app.post("/api/self/faults", async (c) => {
  const f = await body(c, z.object({ where: z.string().max(200), message: z.string().max(2000), stack: z.string().max(20_000) }));
  noteFault(f.where, { message: f.message, stack: f.stack }, true);
  return c.json({ ok: true });
});

app.get("/api/actions", async (c) => c.json(await actions()));
app.post("/api/actions/disable", async (c) => {
  const { login, repos } = await body(c, z.object({ login: z.string().min(1), repos: z.array(z.string()) }));
  return c.json(await disableActions(login, repos));
});

/** Extra tools for the models. The page never gets the keys back, only their names. */
const mcpList = () => ({ servers: mcpServers().map((s) => ({ ...s, plain: Object.keys(s.plain), tools: s.tools.map(({ name, reads }) => ({ name, reads })), title: s.title ?? listing(s.name)?.name, icon: s.icon ?? listing(s.name)?.icon, login: s.login && (s.login.over ? "again" : "ok") })), logins: logins(), plugins: addedPlugins().map(({ id, name, on, old }) => ({ id, name, on, old })) });
app.get("/api/mcp", (c) => c.json(mcpList()));
app.post("/api/mcp", async (c) => {
  const { text, key } = await body(c, z.object({ text: z.string().trim().min(3).max(20_000), key: z.string().trim().max(5000).optional() }));
  await addMcp(text, key);
  return c.json(mcpList());
});
app.patch("/api/mcp/:name", async (c) => (setMcp(c.req.param("name"), await body(c, z.object({ on: z.boolean(), careful: z.boolean() }).partial().strict())), c.json(mcpList())));
app.delete("/api/mcp/:name", (c) => (removeMcp(c.req.param("name")), c.json(mcpList())));
/** One from the Marketplace, by name. Signing in goes on in the browser, and the list says when it's done. */
app.post("/api/plugins/:id", async (c) => {
  const { values, from } = await body(c, z.object({ values: z.record(z.string().max(100), z.string().max(5000).regex(/^[^\r\n]*$/, "Leave out the line breaks.")).optional(), from: z.string().max(200).optional() }));
  await connectPlugin(c.req.param("id"), values, from);
  return c.json(mcpList());
});
app.delete("/api/plugins/:id", (c) => (stopLogin(c.req.param("id")), c.json(mcpList())));

/** The Marketplace: its shelf, what the official registry has besides, and plugins, which are skills. */
app.get("/api/market", (c) => c.json(shelf()));
app.get("/api/market/search", async (c) => c.json({ found: await findServers(z.string().trim().min(2).max(80).parse(c.req.query("q"))) }));
app.get("/api/market/server", async (c) => c.json(await fromRegistry(z.string().max(200).parse(c.req.query("name")))));
app.get("/api/market/icon/:of", async (c) => {
  const icon = await iconFor(c.req.param("of"));
  return icon ? c.body(icon.data, 200, { "Content-Type": icon.type, "Cache-Control": "private, max-age=86400" }) : c.notFound();
});
app.post("/api/market/:id", async (c) => (await addPlugin(c.req.param("id")), c.json(mcpList())));
app.patch("/api/market/:id", async (c) => (setPlugin(c.req.param("id"), (await body(c, z.object({ on: z.boolean() }))).on), c.json(mcpList())));
app.delete("/api/market/:id", (c) => (removePlugin(c.req.param("id")), c.json(mcpList())));

const Manual = z.object({ model: z.string(), provider: z.enum(["claude", "openai", "gemini", "chatgpt", "claudeplan", "googleplan"]), effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional() });
const Agents = z.int().min(1).max(6);
const sizes = new Map<string, { tokens: number; at: number }>();
app.post("/api/route", async (c) => {
  const b = await body(c, z.object({ prompt: z.string().max(100_000), repoId: z.string().optional(), thread: Thread.optional(), mode: z.enum(["create", "edit", "ask"]), priority: PriorityChoice.optional(), agents: Agents.optional(), manual: Manual.optional() }));
  const providers = await availableProviders();
  const models = modelsFor(providers).map((m) => ({ id: m.id, provider: m.provider, label: m.label, efforts: Object.keys(m.ability) }));
  if (!providers.length) return c.json({ route: null, models });
  let tokens = 6000;
  if (b.repoId) {
    const repo = theRepo(b.repoId);
    let s = sizes.get(repo.id);
    if (!s || Date.now() - s.at > 300_000) {
      s = { tokens: isRepo(repo.path) ? await estimateTokens(repo.path, await trackedAndNew(repo.path)) : 0, at: Date.now() };
      sizes.set(repo.id, s);
    }
    tokens = s.tokens;
  }
  const size = sizeByRules(b.prompt, tokens, b.mode === "create");
  const { priority, cap } = readPrefs();
  if (providers.includes("chatgpt")) void readPlan();
  try {
    return c.json({ route: staff(b.prompt, b.mode, size, tokens, providers, { choice: b.priority ?? priority, agents: b.agents, manual: b.manual, cap: cap ?? undefined, warm: b.repoId ? warmFor(theRepo(b.repoId), b.thread, b.mode) : undefined }).route, models });
  } catch (e) {
    return c.json({ route: null, models, problem: (e as Error).message }); // every account is at its limit
  }
});

/* ---------- Repos ---------- */

async function track(dir: string): Promise<Repo> {
  const full = real(dir);
  if (!statSync(full).isDirectory()) throw new Error("That isn't a folder.");
  if (full === homedir() || full === path.parse(full).root || isInside(full, real(DATA_DIR))) throw new Error("Pick a single project folder.");
  const known = repos.byPath(full);
  if (known) return known;
  const analysis = await analyze(full);
  const github = isRepo(full) ? await remoteOf(full) : null;
  const repo = repos.insert({
    id: randomUUID().slice(0, 8), name: path.basename(full), path: full, origin: "imported", description: "", createdAt: Date.now(), github, autoShip: false, template: null, access: null,
    vercelProjectId: vercelLink(full), neonProjectId: null, flyApp: null, host: null, liveUrl: null, checkCommand: analysis.checkCommand, neededSecrets: [], analysis, status: null, acceptedFindings: [],
  });
  return refresh(repo.id);
}
const vercelLink = (dir: string) => {
  try {
    const id = JSON.parse(readFileSync(path.join(dir, ".vercel/project.json"), "utf8")).projectId;
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
};

/** Git repos in a folder, up to two levels down. */
app.post("/api/scan", async (c) => {
  const given = (await body(c, z.object({ folder: z.string().trim().min(1) }))).folder.replace(/^~(?=[\\/]|$)/, homedir());
  if (!path.isAbsolute(given) || !existsSync(given)) throw new Error("There's no folder at that path.");
  const root = real(given);
  const found: { path: string; name: string; git: boolean; tracked: boolean }[] = [];
  const visit = (dir: string, depth: number) => {
    if (found.length >= 200) return;
    if (isRepo(dir) || depth === 0) found.push({ path: dir, name: path.basename(dir), git: isRepo(dir), tracked: Boolean(repos.byPath(dir)) });
    if (depth === 2 || isRepo(dir)) return;
    let entries: import("node:fs").Dirent[] = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // a folder macOS won't let us read
    }
    for (const e of entries) if (e.isDirectory() && !e.name.startsWith(".") && !["node_modules", "Library"].includes(e.name)) visit(path.join(dir, e.name), depth + 1);
  };
  visit(root, 0);
  const inner = found.filter((f) => f.path !== root);
  return c.json({ root, found: isRepo(root) || !inner.length ? found : inner });
});
app.post("/api/pick-folder", (c) =>
  pickFolder().then((folder) => c.json({ folder })),
);
app.post("/api/repos", async (c) => {
  const { paths } = await body(c, z.object({ paths: z.array(z.string()).min(1).max(50) }));
  const added: Repo[] = [];
  for (const p of paths) added.push(await track(p));
  return c.json({ repos: added });
});
app.post("/api/clone", async (c) => {
  const { url } = await body(c, z.object({ url: z.string().trim() }));
  const name = parseGithub(url) ?? (/^[\w.-]+\/[\w.-]+$/.test(url) ? url : null);
  if (!name || name.split("/").some((p) => /^\.*$/.test(p) || p.startsWith("-"))) throw new Error("Enter a GitHub address or owner/name.");
  const dir = path.join(parentDir(), name.split("/")[1]);
  if (existsSync(dir)) throw new Error(`${path.basename(dir)} already exists in the parent folder. Import that folder instead.`);
  await gh(["repo", "clone", name, dir]);
  return c.json({ repos: [await track(dir)] });
});

const Thread = z.string().regex(/^[a-f0-9-]{36}$/);
app.get("/api/repos/:id", async (c) => {
  const repo = theRepo(c.req.param("id"));
  return c.json({ repo: seen(repo), left: unfinished(repo), runs: runs.forRepo(repo.id), chats: runs.chats(repo.id), secrets: vault.names(`repo:${repo.id}`) });
});
app.get("/api/repos/:id/chat", (c) => {
  const { thread, offset } = z.object({ thread: Thread.optional(), offset: z.coerce.number().int().nonnegative() }).parse(c.req.query());
  return c.json(runs.inChat(theRepo(c.req.param("id")).id, thread, 50, offset));
});
app.patch("/api/repos/:id", async (c) => {
  const patch = await body(c, z.object({ name: z.string().trim().min(1).max(60), autoShip: z.boolean(), liveUrl: z.string().trim().max(500).nullable(), checkCommand: z.string().trim().max(500).nullable(), access: z.enum(["open", "invite"]), host: z.enum(["vercel", "fly"]).nullable(), review: ReviewChoice.nullable(), instructions: Blocks, folder: z.string().nullable(), icon: z.string().regex(/^[a-z]{1,20}$/).nullable() }).partial().strict());
  if (patch.folder && !folders().includes(patch.folder)) throw new Error("That folder no longer exists.");
  if (patch.liveUrl && !web(patch.liveUrl)) throw new Error("The address must start with https:// or http://");
  if (patch.liveUrl === "") patch.liveUrl = null;
  if (patch.checkCommand === "") patch.checkCommand = null;
  const repo = repos.update(theRepo(c.req.param("id")).id, patch);
  if (patch.review && (patch.review.paused || !patch.review.every)) stopReviews(repo.id);
  return c.json({ repo });
});
const folders = () => settings.get<string[]>("folders", []);
const folderIcons = () => settings.get<Record<string, string>>("folderIcons", {});
const FolderName = z.string().trim().min(1, "Give the folder a name.").max(40);
const unused = (name: string, was?: string) => {
  if (folders().some((f) => f !== was && f.toLowerCase() === name.toLowerCase())) throw new Error("There's already a folder with that name.");
};
const move = (from: string, to: string | null, icon?: string | null) => {
  const icons = new Map(Object.entries(folderIcons()));
  const chosen = icon === undefined ? icons.get(from) : icon;
  icons.delete(from);
  if (to && chosen) icons.set(to, chosen);
  settings.set("folderIcons", Object.fromEntries(icons));
  if (from !== to) repos.all().forEach((r) => r.folder === from && repos.update(r.id, { folder: to }));
};
app.post("/api/folders", async (c) => {
  const { name } = await body(c, z.object({ name: FolderName }));
  unused(name);
  settings.set("folders", [...folders(), name]);
  return c.json({ folders: folders() });
});
app.patch("/api/folders", async (c) => {
  const { name, to = name, icon } = await body(c, z.object({ name: FolderName, to: FolderName.optional(), icon: z.string().regex(/^[a-z]{1,20}$/).nullable().optional() }));
  if (!folders().includes(name)) throw new Error("That folder no longer exists.");
  unused(to, name);
  settings.set("folders", folders().map((f) => (f === name ? to : f)));
  move(name, to, icon);
  return c.json({ folders: folders() });
});
app.delete("/api/folders", async (c) => {
  const { name } = await body(c, z.object({ name: z.string() }));
  settings.set("folders", folders().filter((f) => f !== name));
  move(name, null);
  return c.json({ folders: folders() });
});
app.get("/api/repos/:id/icon", (c) => {
  const icon = iconOf(theRepo(c.req.param("id")).path);
  // Nothing in a picture may run, even opened by itself.
  return icon ? c.body(new Uint8Array(icon.data), 200, { "content-type": icon.type, "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" }) : c.body(null, 204);
});
/** Stops tracking only. The folder, GitHub repo and hosting are left alone. */
app.delete("/api/repos/:id", (c) => {
  const repo = theRepo(c.req.param("id"));
  if (busy(repo.id)) throw new Error("Stop the current run first.");
  repos.remove(repo.id);
  return c.json({ ok: true });
});
app.post("/api/repos/:id/refresh", async (c) => c.json({ repo: await refresh(theRepo(c.req.param("id")).id) }));
app.post("/api/repos/:id/analyze", async (c) => {
  const repo = theRepo(c.req.param("id"));
  const analysis = await analyze(repo.path, repo.form);
  return c.json({ repo: repos.update(repo.id, { analysis, checkCommand: repo.checkCommand ?? analysis.checkCommand }) });
});
app.post("/api/repos/:id/git-init", async (c) => {
  const repo = theRepo(c.req.param("id"));
  if (!isRepo(repo.path)) await initRepo(repo.path);
  return c.json({ repo: await refresh(repo.id) });
});
app.get("/api/repos/:id/findings", async (c) => {
  const repo = theRepo(c.req.param("id"));
  const files = isRepo(repo.path) ? await trackedAndNew(repo.path) : [];
  return c.json({ checked: files.length, findings: scanFiles(repo.path, files).filter((f) => !repo.acceptedFindings.includes(f.fingerprint)), ai: ownerAi(repo.path, files, isWeb(repo)) });
});
app.post("/api/repos/:id/findings/accept", async (c) => {
  const repo = theRepo(c.req.param("id"));
  const { fingerprint } = await body(c, z.object({ fingerprint: z.string() }));
  const f = scanFiles(repo.path, await trackedAndNew(repo.path)).find((f) => f.fingerprint === fingerprint);
  if (f?.kind !== "pattern") throw new Error("That one can't be ignored. Remove the value from the file.");
  repos.update(repo.id, { acceptedFindings: [...repo.acceptedFindings, fingerprint] });
  return c.json({ ok: true });
});

const SecretName = z.string().regex(/^[A-Z][A-Z0-9_]{1,80}$/, "Use capitals, digits and underscores, like API_KEY.");
app.put("/api/repos/:id/secrets/:name", async (c) => {
  const repo = theRepo(c.req.param("id"));
  const { value } = await body(c, z.object({ value: z.string().min(1).max(20_000) }));
  if (isAiKey(c.req.param("name"), value)) throw new Error(`Launchpad doesn't give apps an AI key of yours. ${WHY} Ask for that in the box above.`);
  // Choosing this one would let you decrypt the AI keys of the people who use the app.
  if (repo.template && c.req.param("name") === "AI_COOKIE_SECRET") throw new Error("AI_COOKIE_SECRET protects your visitors' AI accounts, so Launchpad makes it and nobody can choose it.");
  vault.set(`repo:${repo.id}`, SecretName.parse(c.req.param("name")), value);
  return c.json({ secrets: vault.names(`repo:${repo.id}`) });
});
app.delete("/api/repos/:id/secrets/:name", async (c) => {
  const repo = theRepo(c.req.param("id"));
  const name = SecretName.parse(c.req.param("name"));
  if (repo.vercelProjectId && vault.has("provider", KEYS.vercel)) await vercel.removeEnv(repo.vercelProjectId, name);
  if (repo.flyApp && vault.has("provider", KEYS.fly)) await fly.setSecrets(repo.flyApp, { [name]: null });
  vault.delete(`repo:${repo.id}`, name);
  return c.json({ secrets: vault.names(`repo:${repo.id}`) });
});
app.get("/api/library", async (c) => c.json({ pieces: await pieces() }));
app.post("/api/library/open", (c) => (openWith(LIBRARY), c.json({ ok: true })));

/* Free uses of an app's AI, on a key OpenRouter stops at a fixed amount. */
const withAi = (id: string) => {
  const repo = theRepo(id);
  if (!isWeb(repo)) throw new Error("Free uses work only in web apps made with Launchpad.");
  return repo;
};
const Daily = z.number().int().min(1).max(50);
app.get("/api/repos/:id/free-ai", async (c) => c.json(await freeAi(withAi(c.req.param("id")))));
app.post("/api/repos/:id/free-ai", async (c) => {
  const repo = withAi(c.req.param("id"));
  return c.json({ url: await startFreeAi(repo, await body(c, z.object({ daily: Daily, dollars: z.number().int().min(1).max(100) }))) });
});
app.patch("/api/repos/:id/free-ai", async (c) => {
  const repo = withAi(c.req.param("id"));
  setDaily(repo, (await body(c, z.object({ daily: Daily }))).daily);
  return c.json(await freeAi(repo));
});
app.delete("/api/repos/:id/free-ai", async (c) => {
  const repo = withAi(c.req.param("id"));
  if (repo.vercelProjectId && vault.has("provider", KEYS.vercel)) for (const name of [FREE_KEY, FREE_DAILY]) await vercel.removeEnv(repo.vercelProjectId, name);
  stopFreeAi(repo);
  return c.json(await freeAi(repo));
});
const flyApp = (id: string) => {
  const { flyApp } = theRepo(id);
  if (!flyApp) throw new Error("This isn't running on Fly.io.");
  return flyApp;
};
app.get("/api/repos/:id/logs", async (c) => c.json({ logs: redact(await fly.logs(flyApp(c.req.param("id")))).slice(-60_000) }));
app.get("/api/repos/:id/preview", async (c) => c.json(await preview(theRepo(c.req.param("id")).liveUrl, origin)));
/** How to install and use something that isn't hosted. */
app.get("/api/repos/:id/readme", (c) => {
  const file = path.join(theRepo(c.req.param("id")).path, "README.md");
  const s = lstatSync(file, { throwIfNoEntry: false });
  return c.json({ text: s?.isFile() && s.size < 200_000 ? readFileSync(file, "utf8") : "" });
});
/** What went online and when, a page at a time. */
app.get("/api/repos/:id/deploys", (c) => {
  const found = runs.deploys(theRepo(c.req.param("id")).id, z.coerce.number().int().positive().optional().parse(c.req.query("before")), 21);
  return c.json({ runs: found.slice(0, 20), more: found.length > 20 });
});
app.post("/api/repos/:id/back", async (c) => c.json({ run: goBackLive(theRepo(c.req.param("id")).id, (await body(c, z.object({ ref: z.string().optional() }))).ref) }));
/** Pausing keeps everything. Removing deletes it for good, so the caller has to name the repo. */
app.post("/api/repos/:id/services", async (c) => {
  const { action, services, confirm } = await body(c, z.object({ action: z.enum(["pause", "resume", "remove"]), services: z.array(z.enum(["github", "vercel", "neon", "fly"])).min(1), confirm: z.string().optional() }));
  const repo = theRepo(c.req.param("id"));
  if (busy(repo.id)) throw new Error("Wait for the current run to finish first.");
  if (action === "remove" && confirm !== repo.name) throw new Error("Removing needs the repo's name as confirmation.");
  const failed = await changeServices(repo.id, action, services);
  return c.json({ repo: await refreshNow(repo.id), failed: failed.map((f) => ({ ...f, error: redact(f.error) })) });
});
/** Address and QR code for a phone. Invite-only apps get a link that fills in the code. */
app.get("/api/repos/:id/share", async (c) => {
  const repo = theRepo(c.req.param("id"));
  if (!repo.liveUrl) return c.json({ url: null });
  const code = repo.template === "fullstack" && repo.access === "invite" ? vault.get(`repo:${repo.id}`, "INVITE_CODE") : null;
  const url = code ? `${repo.liveUrl}/sign-up#code=${encodeURIComponent(code)}` : repo.liveUrl;
  return c.json({ url, invite: Boolean(code), qr: await (await import("qrcode")).default.toDataURL(url, { margin: 1, width: 360 }) });
});
app.post("/api/repos/:id/open", async (c) => {
  const repo = theRepo(c.req.param("id"));
  const { where } = await body(c, z.object({ where: z.enum(["finder", "editor"]) }));
  where === "finder" ? openWith(repo.path) : openEditor(repo.path);
  return c.json({ ok: true });
});

/* ---------- What goes into a prompt ---------- */

const upload = async (c: Context) => {
  if (Number(c.req.header("content-length") ?? 0) > MAX_FILE) throw new Error("That file is over 25 MB.");
  return Buffer.from(await c.req.arrayBuffer());
};
app.post("/api/files", async (c) => c.json({ file: saveFile(c.req.query("name") ?? "file", await upload(c)) }));
/** A big picture's smaller version, made in the browser. */
app.put("/api/files/:id/view", async (c) => (saveView(c.req.param("id"), await upload(c)), c.json({ ok: true })));
app.get("/api/files/:id", (c) => {
  const f = findFile(c.req.param("id"));
  // Only plain pictures are shown. Anything else could be a page with scripts in it.
  const picture = f.type.startsWith("image/");
  return c.body(new Uint8Array(dataOf(f.id)), 200, { "content-type": picture ? f.type : "application/octet-stream", "content-disposition": `${picture ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`, "cache-control": "private, max-age=86400" });
});
/** For @ and / in the prompt box: the repo's files, and saved commands. */
app.get("/api/repos/:id/mentions", async (c) => {
  const repo = theRepo(c.req.param("id"));
  const files = isRepo(repo.path) ? (await trackedAndNew(repo.path)).filter((f) => !f.split("/").some(isEnv)).slice(0, 20_000) : [];
  return c.json({ files, commands: commands(repo.path) });
});
app.get("/api/commands", (c) => c.json({ files: [], commands: commands() }));

/* ---------- Runs ---------- */

const Files = z.array(z.string()).max(20);
app.post("/api/runs", async (c) => {
  const req = await body(c, z.object({
    mode: z.enum(["create", "edit", "ask", "ship"]), thread: Thread.optional(), repoId: z.string().optional(), prompt: z.string().trim().max(100_000), files: Files.optional(), plan: z.boolean().optional(), follows: z.string().optional(),
    priority: PriorityChoice.optional(), agents: Agents.optional(), manual: Manual.optional(), access: z.enum(["open", "invite"]).optional(), kind: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]]).optional(),
    session: z.enum(["memory", "device", "persistent"]).optional(), passwordOnly: z.boolean().optional(), visitorAi: z.boolean().optional(), from: z.string().regex(/^[a-z-]{1,40}$/).optional(), debug: z.boolean().optional(),
  }));
  if ((req.session || req.passwordOnly || req.visitorAi) && (req.mode !== "create" || (req.kind && req.kind !== "web"))) throw new Error("Session choices apply to new web apps only.");
  if ((req.passwordOnly || req.visitorAi || (req.session && req.access)) && req.session !== "persistent") throw new Error("Choose persistent sessions for account settings.");
  if (req.plan && req.mode !== "ask") throw new Error("A plan is made without changing anything.");
  if (!req.prompt && !req.files?.length && req.mode !== "ship") throw new Error("Write what you want first.");
  notJoining(req.repoId);
  return c.json({ run: start(req) });
});
/** Everything that's ready, at once: exactly the ones the page showed. */
app.post("/api/ship-all", async (c) => c.json(await shipAll((await body(c, z.object({ ids: z.array(z.string()).min(1).max(500) }))).ids)));
/** Games made earlier get what new ones have, two at a time. */
app.post("/api/games", async (c) => (updateGames((await body(c, z.object({ ids: z.array(z.string()).min(1).max(500) }))).ids), c.json({ games: gameUpdates() })));
app.delete("/api/games/:id", (c) => (leaveGame(c.req.param("id")), c.json({ games: gameUpdates() })));
app.get("/api/runs/:id", (c) => c.json({ run: runs.get(c.req.param("id")) ?? null }));
app.post("/api/runs/:id/continue", (c) => (notJoining(runs.get(c.req.param("id"))?.repoId), c.json({ run: resume(c.req.param("id")) })));
/** A weaker model now instead of the one it's waiting for. */
app.post("/api/runs/:id/weaker", (c) => (notJoining(runs.get(c.req.param("id"))?.repoId), c.json({ run: useWeaker(c.req.param("id")) })));
/** How the app looked when it was tried out. */
app.get("/api/runs/:id/shots/:size", (c) => {
  const size = z.enum(["phone", "desktop"]).parse(c.req.param("size"));
  const file = runs.get(c.req.param("id")) && path.join(shotsDir(c.req.param("id")), `${size}.jpg`);
  return file && existsSync(file) ? c.body(new Uint8Array(readFileSync(file)), 200, { "content-type": "image/jpeg", "cache-control": "no-cache" }) : c.json({ error: "There's no picture of that." }, 404);
});
app.post("/api/runs/:id/leave", (c) => c.json({ run: leaveOut(c.req.param("id")) }));
app.post("/api/runs/:id/stop", (c) => (cancel(c.req.param("id")), c.json({ ok: true })));
/** Adding to a run, or changing it, while it works. */
const Text = z.object({ text: z.string().trim().min(1).max(50_000) });
app.post("/api/runs/:id/notes", async (c) => {
  const { text, files } = await body(c, z.object({ text: z.string().trim().max(50_000), files: Files.optional() }));
  if (!text && !files?.length) throw new Error("Write what to add first.");
  return c.json({ run: addNote(c.req.param("id"), text, files) });
});
app.put("/api/runs/:id/notes/:note", async (c) => c.json({ run: editNote(c.req.param("id"), c.req.param("note"), (await body(c, Text)).text) }));
app.delete("/api/runs/:id/notes/:note", (c) => c.json({ run: editNote(c.req.param("id"), c.req.param("note"), null) }));
app.put("/api/runs/:id/prompt", async (c) => c.json({ run: addNote(c.req.param("id"), (await body(c, Text)).text, [], "edit") }));
/** Everything running now, and how much of each AI account is left. */
app.get("/api/running", async (c) => {
  const providers = await availableProviders();
  if (providers.includes("chatgpt")) void readPlan();
  const now = runs.recent(100).filter((r) => r.state === "running");
  return c.json({ runs: now.map((r) => ({ ...r, repoName: r.repoId ? (repos.get(r.repoId)?.name ?? null) : null, step: events.step(r.id) })), usage: usage(providers) });
});
/** The hosting accounts take a few seconds to answer, so they're asked separately and rarely. */
app.get("/api/usage", async (c) => c.json({ hosts: await hostUsage(c.req.query("fresh") === "1") }));
app.put("/api/budgets/:provider", async (c) => {
  const { amount } = await body(c, z.object({ amount: z.number().min(1).max(100_000).nullable() }));
  setBudget(z.enum(["claude", "openai", "gemini"]).parse(c.req.param("provider")), amount);
  return c.json({ usage: usage(await availableProviders()) });
});
app.post("/api/runs/:id/undo", async (c) => (notJoining(runs.get(c.req.param("id"))?.repoId), c.json(await undo(c.req.param("id")))));
app.post("/api/runs/:id/rollback", async (c) => c.json(await rollback(c.req.param("id"))));
app.post("/api/runs/:id/rate", async (c) => {
  rate(c.req.param("id"), (await body(c, z.object({ feedback: z.enum(["good", "bad"]) }))).feedback);
  return c.json({ run: runs.get(c.req.param("id")) });
});
app.get("/api/runs/:id/diff", async (c) => {
  const run = runs.get(c.req.param("id"));
  if (!run?.repoId || !run.snapshot) return c.json({ diff: "" });
  const repo = theRepo(run.repoId);
  const after = run.after ?? (await changedSince(repo.path, run.snapshot, `${run.id}-view`)).now;
  return c.json({ diff: redact(await diffSince(repo.path, run.snapshot, after)) });
});
app.get("/api/runs/:id/events", (c) => {
  const id = c.req.param("id");
  let last = Number(c.req.header("last-event-id") ?? c.req.query("after") ?? 0);
  return streamSSE(c, async (stream) => {
    let wake = () => {};
    const poke = () => wake();
    bus.on(id, poke);
    stream.onAbort(() => (bus.off(id, poke), wake()));
    // The database is the source of truth; the bus only says "look again".
    while (!stream.aborted) {
      const next = new Promise<void>((r) => (wake = r));
      let finished = false;
      for (const e of events.after(id, last)) {
        await stream.writeSSE({ id: String(e.seq), data: JSON.stringify(e) });
        last = e.seq;
        finished ||= e.type === "done";
      }
      if (finished || runs.get(id)?.state !== "running") break;
      await Promise.race([next, new Promise((r) => setTimeout(r, 15_000))]);
      if (!stream.aborted) await stream.writeSSE({ event: "ping", data: "" });
    }
    bus.off(id, poke);
    await stream.writeSSE({ event: "end", data: "" });
  });
});
app.all("/api/*", (c) => c.json({ error: "No such endpoint." }, 404));

/* ---------- Web app ---------- */

const home = (c: Context) => c.html(WEB ? page("index.html").replace("<html ", "<html data-web ") : DESKTOP ? page("index.html").replace("<html ", "<html data-desktop ") : page("index.html"));
app.get("/", home);
app.use("*", serveStatic({ root: path.relative(process.cwd(), DIST) || "." }));
app.get("*", home);

addNewPresets();
void sweepHomes(() => !going());
void recoverInterrupted().finally(nextGames);
void pinAll();
sweepFiles();
// Remember where a source checkout keeps its apps, so the desktop app uses the same folder.
if (!DESKTOP && !process.env.LAUNCHPAD_PARENT && !settings.get("parent", null)) settings.set("parent", parentDir());
const server = serve({ fetch: app.fetch, hostname: WEB?.startsWith("https:") ? "0.0.0.0" : HOST, port: PORT }, () => {
  if (WEB) return console.log(`Launchpad is running at ${WEB}`);
  const url = `${origin}/?k=${token}`;
  if (DESKTOP) return tell({ link: url });
  console.log(`\nLaunchpad is running at ${origin}`);
  console.log("If the page says it isn't signed in, open this link once (it works like a password, so don't share it):");
  console.log(`  ${url}\n`);
  if (!process.env.LAUNCHPAD_NO_OPEN) openWith(url);
});
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is in use. Launchpad may already be running at ${origin}; otherwise start it with LAUNCHPAD_PORT=4322 npm start.` : e);
  process.exit(1);
});
void stopWatch();
let tending = false;
setInterval(() => {
  void refreshAll(5 * 60_000);
  if (tending) return;
  tending = true;
  void tend().finally(() => (tending = false));
}, Number(process.env.LAUNCHPAD_TICK ?? 60_000)).unref();
let leaving = false;
const leave = () => {
  if (leaving) return;
  leaving = true;
  void stopAll().finally(() => process.exit(0));
};
// Online, an unused machine costs money for nothing: ending well stops it, and Fly.io starts it at the next visit.
const quiet = Number(process.env.LAUNCHPAD_IDLE_MINUTES ?? 0) * 60_000;
if (WEB && quiet) setInterval(() => {
  if (Date.now() - lastUse > quiet && !tending && !going()) leave();
}, 30_000).unref();
for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, leave);
/** The window talks over a pipe, never through a page or an app in the preview. */
let restarting = false;
export function windowCommand(command: string) {
  if (leaving || !DESKTOP) return;
  if (command === "disconnect") return leave();
  if (command === "check") {
    updates(true);
    void settled()?.then(() => {
      const { update: u, version } = updates();
      if (u.stage === "none") tell({ message: `Launchpad ${version} is the newest version.` });
      if (u.stage === "problem") tell({ message: u.problem });
    });
    return;
  }
  if (command === "stay") {
    if (restarting) updateProblem("");
    restarting = false;
    return;
  }
  if (command !== "quit" && command !== "restart" && command !== "confirm") return;
  if (command === "restart") restarting = true;
  if (command !== "confirm" && going()) return tell({ working: going() });
  leaving = true;
  void stopAll().then(() => installOnQuit(restarting)).catch((e) => tell({ error: redact(String(e)) })).finally(() => process.exit(0));
}
process.on("uncaughtExceptionMonitor", (e) => noteFault("The server", e, true));
process.on("unhandledRejection", (e) => (noteFault("The server", e, true), console.error("Unhandled:", redact(String((e as Error)?.stack ?? e)))));

