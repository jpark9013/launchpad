import { randomBytes } from "node:crypto";
import { rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import type { Browser, CDPSession, Cookie, Locator, Page } from "playwright-core";
import { z } from "zod";
import { repos } from "./db.ts";
import type { Seen } from "./agent/tools.ts";
import type { Picture } from "./files.ts";
import { isGame } from "./instructions.ts";
import { runSandboxed } from "./sandbox.ts";
import { redact } from "./scan.ts";
import { fence, layoutOf, openBrowser, SIZES } from "./tryout.ts";
import type { Repo } from "./types.ts";

/**
 * Lets a model use the app it's working on: runs it in the sandbox, opens it in a browser nobody
 * sees, taps, types and holds keys as asked, and gives back pictures and whatever went wrong.
 */
type Size = keyof typeof SIZES;
interface Eye { page: Page; cdp: CDPSession; said: string[]; asleep: boolean }
interface App {
  url: string;
  built: boolean;
  /** Its frames aren't held to 60 a second here. */
  game: boolean;
  /** Someone who's signed in already, in an app with accounts. */
  who: { email: string; password: string; cookies: Pick<Cookie, "name" | "value">[] } | null;
  log: () => string;
  over: () => boolean;
  stop: () => Promise<void>;
  browser: Browser | null;
  eyes: Map<string, Eye>;
  idle?: NodeJS.Timeout;
}

const apps = new Map<string, Promise<App>>();
const IDLE = 5 * 60_000;
const quoted = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Apps from Launchpad's own templates, which all start the same way. Agents of a team hold unfinished copies. */
export const canLook = (repo: Repo) => Boolean(repo.template) && repos.get(repo.id)?.path === repo.path && !process.env.LAUNCHPAD_NO_LOOK;

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer().on("error", reject).listen(0, "127.0.0.1", () => {
    const { port } = s.address() as { port: number };
    s.close(() => resolve(port));
  });
});

async function launch(repo: Repo, built: boolean, signal?: AbortSignal): Promise<App> {
  const at = (...p: string[]) => path.join(repo.path, ...p);
  const time = (f: string) => statSync(at(f), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  if (time("package.json") > time("node_modules/.package-lock.json")) {
    const r = await runSandboxed({ repoId: repo.id, repoPath: repo.path, command: "npm install --prefer-offline", signal, timeoutMs: 300_000 });
    if (r.code !== 0) throw new Error(`The packages couldn't be installed:\n${r.output.slice(-3000)}`);
  }
  const service = repo.template === "service";
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const invite = randomBytes(6).toString("hex");
  rmSync(at(".data/look"), { recursive: true, force: true });
  const env = {
    LAUNCHPAD_CHECK: "1",
    ...(service ? { PORT: String(port), DATA_DIR: at(".data/look") } : { PGLITE_DIR: ".data/look", BETTER_AUTH_SECRET: randomBytes(32).toString("hex"), BETTER_AUTH_URL: url, ACCESS_MODE: "invite", INVITE_CODE: invite }),
  };
  const node = quoted(process.execPath);
  const command = service ? `mkdir -p .data/look && exec ${node} src/main.ts` : `exec ${node} node_modules/next/dist/bin/next ${built ? "start" : "dev"} -p ${port} -H 127.0.0.1`;
  const end = new AbortController();
  let log = "";
  let over = false;
  const running = runSandboxed({ repoId: repo.id, repoPath: repo.path, command, env, signal: end.signal, timeoutMs: 6 * 3600_000, onOutput: (s) => (log = (log + s).slice(-20_000)) })
    .catch((e: Error) => void (log += e.message))
    .finally(() => (over = true));
  const app: App = {
    url, built, game: isGame(repo), who: null, log: () => redact(log), over: () => over, browser: null, eyes: new Map(),
    async stop() {
      clearTimeout(app.idle);
      end.abort();
      await Promise.all([app.browser?.close().catch(() => {}), running]);
      rmSync(at(".data/look"), { recursive: true, force: true });
    },
  };
  try {
    const health = service ? "/health" : "/api/health";
    for (let i = 0; ; i++) {
      signal?.throwIfAborted();
      if (over || i > 240) throw new Error(`The app didn't start:\n${app.log().slice(-3000)}`);
      if (await fetch(url + health, { signal: AbortSignal.timeout(20_000) }).then((r) => r.ok, () => false)) break;
      await pause(250);
    }
    if (repo.template === "fullstack") {
      const who = { email: "sam@example.com", password: randomBytes(8).toString("hex") };
      const r = await fetch(`${url}/api/auth/sign-up/email`, { method: "POST", signal: AbortSignal.timeout(30_000), headers: { "content-type": "application/json", origin: url, "x-invite-code": invite }, body: JSON.stringify({ name: "Sam", ...who }) }).catch(() => null);
      if (r?.ok) app.who = { ...who, cookies: r.headers.getSetCookie().map((c) => /^([^=]+)=([^;]*)/.exec(c)!).map(([, name, value]) => ({ name, value })) };
    }
    return app;
  } catch (e) {
    await app.stop();
    throw e;
  }
}

/** The app, running. One that's already up is used again, unless it's the wrong kind or has died. */
export async function openApp(repo: Repo, o: { built?: boolean; signal?: AbortSignal } = {}): Promise<App> {
  const now = await apps.get(repo.path)?.catch(() => null);
  if (now && !now.over() && (o.built === undefined || o.built === now.built)) return rest(repo.path, now), now;
  await closeApp(repo.path);
  const next = launch(repo, o.built ?? false, o.signal);
  apps.set(repo.path, next);
  next.then((app) => rest(repo.path, app), () => apps.get(repo.path) === next && apps.delete(repo.path));
  return next;
}
function rest(at: string, app: App) {
  clearTimeout(app.idle);
  app.idle = setTimeout(() => void closeApp(at), IDLE).unref();
}
export async function closeApp(at: string) {
  const app = apps.get(at);
  apps.delete(at);
  await app?.then((a) => a.stop(), () => {});
}
export const closeApps = () => Promise.all([...apps.keys()].map(closeApp));

/* ---------- Looking ---------- */

const Step = z.object({
  do: z.enum(["tap", "hold", "drag", "type", "key", "scroll", "wait", "look"]).describe("tap: press once. hold: keep pressing for ms. drag: from `on` to `to`. type: put `text` in a field. key: hold down `keys` for ms. scroll: by `to`, or until `on` shows. wait: ms. look: take an extra picture here"),
  on: z.string().optional().describe('What to act on: its visible label ("Start game"), "x,y" in pixels from the top left, or "css=" and a selector'),
  to: z.string().optional().describe('For drag, where it ends: a label or "x,y". For scroll, how far: "x,y"'),
  text: z.string().optional(),
  keys: z.string().optional().describe('Keys held together, such as "w", "Shift+w" or "ArrowUp+Space"'),
  ms: z.number().int().min(0).max(8000).optional(),
});
type Step = z.infer<typeof Step>;
export const LookAt = z.object({
  path: z.string().optional().describe('Page to open afresh, such as "/" or "/settings". Leave out to go on from where the last look ended'),
  size: z.enum(["phone", "desktop"]).optional().describe("phone is 390x844 with touch, the default. desktop is 1280x850 with mouse and keyboard"),
  signed_out: z.boolean().optional().describe("In an app with accounts you're signed in, unless this is true"),
  steps: z.array(Step).max(20).optional(),
});

async function eyeOf(app: App, size: Size, out: boolean): Promise<{ eye: Eye; fresh: boolean }> {
  if (!app.browser?.isConnected()) {
    app.eyes.clear();
    app.browser = await openBrowser({ unlimited: app.game });
    if (!app.browser) throw new Error("This computer has no browser to look with. Check the layout by reading the code instead.");
  }
  const key = `${size} ${out}`;
  const had = app.eyes.get(key);
  if (had && !had.page.isClosed()) return { eye: had, fresh: false };
  const context = await app.browser.newContext({ serviceWorkers: "block", ...SIZES[size] });
  await fence(context, app.url);
  if (app.who && !out) await context.addCookies(app.who.cookies.map((c) => ({ ...c, url: app.url })));
  context.setDefaultTimeout(4000);
  // Next.js puts a badge of its own over the corner while developing.
  await context.addInitScript(() => document.addEventListener("DOMContentLoaded", () => document.head.append(Object.assign(document.createElement("style"), { textContent: "nextjs-portal{display:none!important}" }))));
  if (app.game) await context.addInitScript(paced, 144);
  const page = await context.newPage();
  const eye: Eye = { page, cdp: await context.newCDPSession(page), said: [], asleep: false };
  const say = (s: string) => eye.said.length < 20 && !eye.said.includes(s) && eye.said.push(s.replace(/\s+/g, " ").slice(0, 400));
  context.on("page", (p) => void (p !== page && p.close().catch(() => {})));
  page.on("dialog", (d) => (say(`A ${d.type()} box said: ${d.message()}`), void d.accept().catch(() => {})));
  page.on("pageerror", (e) => say(`Error: ${e.message}${e.stack ? ` (${e.stack.split("\n").slice(1, 3).join(" ").trim()})` : ""}`));
  page.on("console", (m) => void (m.type() === "error" && !/^Failed to load resource/.test(m.text()) && say(`Console error: ${m.text()}`)));
  page.on("response", (r) => void (r.status() >= 400 && !/favicon|\.well-known|__nextjs/.test(r.url()) && say(`${r.request().method()} ${r.url().replace(app.url, "")} answered ${r.status()}`)));
  app.eyes.set(key, eye);
  return { eye, fresh: true };
}

type Target = { x: number; y: number } | Locator;
const isPoint = (t: Target): t is { x: number; y: number } => typeof (t as { x?: number }).x === "number";
const pointIn = (s: string) => {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(s);
  return m && { x: Number(m[1]), y: Number(m[2]) };
};
async function find(page: Page, on = "", field = false): Promise<Target> {
  const point = pointIn(on);
  if (point) return point;
  if (!on.trim()) throw new Error("say what to act on in `on`");
  const fields = [page.getByLabel(on), page.getByPlaceholder(on), page.getByRole("textbox", { name: on })];
  const pressed = (exact: boolean) => (["button", "link", "tab", "menuitem", "checkbox", "radio", "switch", "option"] as const).map((r) => page.getByRole(r, { name: on, exact }));
  const ways = on.startsWith("css=") ? [page.locator(on.slice(4))] : field ? [...fields, page.getByText(on)] : [...pressed(true), ...pressed(false), ...fields, page.getByText(on, { exact: true }), page.getByText(on)];
  for (const w of ways) {
    const seen = w.filter({ visible: true }).first();
    if (await seen.count().catch(() => 0)) return seen;
  }
  throw new Error(`nothing on the screen is called “${on}”`);
}
async function centre(t: Target) {
  if (isPoint(t)) return t;
  await t.scrollIntoViewIfNeeded().catch(() => {});
  const b = await t.boundingBox();
  if (!b) throw new Error("it isn't on the screen");
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

async function act({ page, cdp }: Eye, s: Step, touch: boolean): Promise<void> {
  /** Puts a finger or the mouse button down, moves it through the points and lifts it. */
  const press = async (points: { x: number; y: number }[], ms: number) => {
    const [first, ...rest] = points;
    const step = ms / Math.max(1, rest.length);
    if (touch) await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first] });
    else (await page.mouse.move(first.x, first.y), await page.mouse.down());
    if (!rest.length) await pause(ms);
    for (const p of rest) {
      await (touch ? cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [p] }) : page.mouse.move(p.x, p.y));
      await pause(step);
    }
    await (touch ? cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }) : page.mouse.up());
  };
  switch (s.do) {
    case "tap": {
      const t = await find(page, s.on);
      if (isPoint(t)) return touch ? page.touchscreen.tap(t.x, t.y) : page.mouse.click(t.x, t.y);
      return await (touch ? t.tap({ timeout: 3000 }) : t.click({ timeout: 3000 })).catch((e: Error) => {
        const by = /(<[^\n]+?)\s+(?:from (<[^\n]+?) subtree )?intercepts pointer events/.exec(e.message);
        throw new Error(by ? `“${s.on}” can't be pressed: ${by[2] ?? by[1]} lies over it` : e.message.split("\n")[0]);
      });
    }
    case "hold":
      return press([await centre(await find(page, s.on))], s.ms ?? 1000);
    case "drag": {
      const from = await centre(await find(page, s.on));
      const to = await centre(await find(page, s.to));
      return press(Array.from({ length: 13 }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / 12, y: from.y + ((to.y - from.y) * i) / 12 })), s.ms ?? 400);
    }
    case "type": {
      if (!s.on) return page.keyboard.type(s.text ?? "");
      const t = await find(page, s.on, true);
      if (!isPoint(t)) return t.fill(s.text ?? "");
      await (touch ? page.touchscreen.tap(t.x, t.y) : page.mouse.click(t.x, t.y));
      return page.keyboard.type(s.text ?? "");
    }
    case "key": {
      const keys = (s.keys ?? s.text ?? "").split(/(?<=.)\+/).map((k) => k.trim()).filter(Boolean).map((k) => ({ space: "Space", esc: "Escape", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", ctrl: "Control" })[k.toLowerCase()] ?? k);
      if (!keys.length) throw new Error("say which in `keys`");
      try {
        for (const k of keys) await page.keyboard.down(k);
        await pause(s.ms ?? 80);
      } finally {
        for (const k of keys.toReversed()) await page.keyboard.up(k).catch(() => {});
      }
      return;
    }
    case "scroll": {
      if (s.on) {
        const t = await find(page, s.on);
        return isPoint(t) ? page.mouse.wheel(t.x, t.y) : t.scrollIntoViewIfNeeded();
      }
      const by = pointIn(s.to ?? "") ?? { x: 0, y: 600 };
      return void (await page.evaluate(({ x, y }) => scrollBy(x, y), by));
    }
    case "wait":
      return void (await pause(s.ms ?? 1000));
  }
}

interface Timed { frames: number; /** Milliseconds. */ work: number }
/** Runs in the page before its own code. Without a limit a page asks for frames faster than the graphics card draws them, so they're handed out at most `most` times a second, and what the page does in each is timed. */
export function paced(most: number) {
  const ask = window.requestAnimationFrame.bind(window), gap = 1000 / most;
  const wanted = new Map<number, FrameRequestCallback>();
  const timed: Timed = { frames: 0, work: 0 };
  Object.assign(window, { launchpadFrames: timed });
  let last = 0, count = 0, coming = false;
  const next = (now: number) => {
    const early = last + gap - now;
    if (early > 0.5) return void (early > 3 ? setTimeout(() => ask(next), early - 2) : ask(next));
    last = early < -gap ? now : last + gap;
    coming = false;
    // One that's asked for or cancelled meanwhile behaves as in any browser: later, and not at all.
    const upTo = count, from = performance.now();
    for (const [n, f] of wanted) {
      if (n > upTo) break;
      wanted.delete(n);
      try { f(now); } catch (e) { reportError(e); }
    }
    timed.frames++;
    timed.work += performance.now() - from;
  };
  window.requestAnimationFrame = (f) => {
    wanted.set(++count, f);
    if (!coming) (coming = true, ask(next));
    return count;
  };
  window.cancelAnimationFrame = (n) => void wanted.delete(n);
}
/** What a look says about speed. */
export const speed = (frames: number, work: number | null, game: boolean) => [
  `It draws ${frames} frames a second here${work === null ? "" : `, with ${work.toFixed(1)} ms of its own work in each`}.`,
  frames >= 60 && frames <= 62 ? "This browser may be what stops at 60, and not the app." + (work === null ? "" : " Judge it by the work in each frame: 100 frames a second leave 10 ms for everything.")
    : game && (frames >= 100 ? "That's fast enough for a computer." : "That's too slow: a game should hold 100 or more on a computer. Measure which part takes the time and make that cheaper."),
  "An ordinary phone is several times slower than this computer.",
].filter(Boolean).join(" ");

/** Runs in the page: how often it draws, if it draws by itself, and what can be pressed. */
async function state() {
  let frames: number | null = null, work: number | null = null;
  if ([...document.querySelectorAll("canvas")].some((c) => c.clientWidth * c.clientHeight > 40_000)) {
    frames = 0;
    const timed = (window as { launchpadFrames?: Timed }).launchpadFrames, was = { ...timed };
    const from = performance.now();
    await new Promise<void>((done) => {
      const next = () => (performance.now() - from > 800 ? done() : (frames!++, requestAnimationFrame(next)));
      requestAnimationFrame(next);
    });
    frames = Math.round(frames / 0.8);
    if (timed) work = (timed.work - was.work!) / Math.max(1, timed.frames - was.frames!);
  }
  const names = [...document.querySelectorAll<HTMLElement>("button, a[href], input, textarea, select, [role=button], [role=tab], [role=switch], summary")].flatMap((e) => {
    const b = e.getBoundingClientRect();
    if (!b.width || !b.height || getComputedStyle(e).visibility === "hidden" || e.closest("[inert]")) return [];
    const label = (e.ariaLabel || (e as HTMLInputElement).labels?.[0]?.innerText || e.innerText || (e as HTMLInputElement).placeholder || e.title || "").trim().replace(/\s+/g, " ").slice(0, 50);
    return label ? [label] : [`(${e.tagName.toLowerCase()} with no label at ${Math.round(b.x + b.width / 2)},${Math.round(b.y + b.height / 2)})`];
  });
  return { frames, work, names: [...new Set(names)].slice(0, 40), title: document.title };
}

const shot = async (page: Page): Promise<Picture> => ({ type: "image/jpeg", data: (await page.screenshot({ type: "jpeg", quality: 70, timeout: 15_000 })).toString("base64") });
const saying = (s: Step) => [s.do, s.on && `“${s.on}”`, s.to && `to ${s.to}`, s.keys, s.text && `“${s.text.slice(0, 40)}”`, s.ms !== undefined && `${s.ms} ms`].filter(Boolean).join(" ");
export const detailOf = (i: z.infer<typeof LookAt>) => [i.size ?? "phone", i.path, i.steps?.map(saying).join(", then ")].filter(Boolean).join(": ");

export async function look(i: z.infer<typeof LookAt>, repo: Repo, signal: AbortSignal): Promise<Seen> {
  const app = await openApp(repo, { signal });
  const size = i.size ?? "phone";
  const { eye, fresh } = await eyeOf(app, size, Boolean(i.signed_out));
  const { page, cdp } = eye;
  const stop = () => void app.browser?.close().catch(() => {});
  signal.addEventListener("abort", stop, { once: true });
  const pictures: Picture[] = [];
  const done: string[] = [];
  try {
    // Between looks time stands still for the page, or a game would be lost while the model thinks.
    if (eye.asleep) await cdp.send("Debugger.disable").catch(() => {});
    eye.asleep = false;
    if (i.path !== undefined || fresh) {
      const to = new URL(i.path ?? "/", app.url);
      if (to.origin !== app.url) throw new Error("Only the app's own pages can be opened, by a path such as /settings.");
      await page.goto(to.href, { waitUntil: "load", timeout: 60_000 }).catch((e: Error) => {
        throw new Error(`${to.pathname} didn't open: ${e.message.split("\n")[0]}\n${app.log().slice(-2000)}`);
      });
      await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
      await pause(500);
    }
    for (const [n, s] of (i.steps ?? []).entries()) {
      signal.throwIfAborted();
      if (s.do === "look") {
        if (pictures.length < 4) pictures.push(await shot(page));
        continue;
      }
      try {
        await act(eye, s, size === "phone");
        await pause(s.do === "wait" ? 0 : 250);
      } catch (e) {
        signal.throwIfAborted();
        done.push(`Step ${n + 1} (${saying(s)}) didn't work, so the rest were left out: ${(e as Error).message.split("\n")[0]}.`);
        break;
      }
    }
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    if (i.steps?.length) await pause(300);
    pictures.push(await shot(page));
    const now = await page.evaluate(state).catch(() => null);
    // In the middle of something a press of its own would change what the model is looking at.
    const wrong = await layoutOf(page, size === "phone", !i.steps?.length).catch(() => []);
    const at = new URL(page.url());
    return {
      pictures,
      text: [
        `${size === "phone" ? "Phone, 390x844 with touch" : "Desktop, 1280x850"}, at ${at.pathname}${at.search}${now?.title ? `, titled “${now.title}”` : ""}.${pictures.length > 1 ? ` ${pictures.length} pictures, in the order they were taken.` : ""}`,
        ...done,
        ...wrong.map((w) => w.saw),
        now?.frames != null && speed(now.frames, now.work, app.game),
        eye.said.length > 0 && `Went wrong since the last look:\n${eye.said.splice(0).map((s) => `- ${s}`).join("\n")}`,
        now?.names.length && `Can be used on this page: ${now.names.join(" | ")}`,
        app.who && fresh && !i.signed_out && `Signed in as Sam (${app.who.email}, password ${app.who.password}).`,
      ].filter(Boolean).join("\n"),
    };
  } finally {
    signal.removeEventListener("abort", stop);
    signal.throwIfAborted();
    // As a debugger would. It holds from the next line of the page's own code on.
    eye.asleep = await cdp.send("Debugger.enable").then(() => cdp.send("Debugger.pause")).then(() => true, () => false);
  }
}
