import { existsSync } from "node:fs";
import type { Browser, BrowserContext, BrowserContextOptions, Cookie, Page } from "playwright-core";
import type { Fault } from "./types.ts";

/**
 * Uses a live app the way a first-time visitor would: opens its pages, presses what can be
 * pressed and notes what breaks. A browser does it by itself, so it costs no tokens; a model
 * is only needed once something is found.
 */
const PRESSES = 40;
const LONGEST = 60_000;
const DEEP = 3;

/** Things a check has no business pressing on somebody's live app. */
const LEAVE = /\b(delete|remove|erase|clear|reset|discard|destroy|buy|pay|purchase|order|checkout|subscribe|unsubscribe|donate|book|send|post|publish|share|invite|submit|upload|import|download|export|print|log ?out|sign ?out|deactivate|cancel (my|plan|account|subscription))\b/i;
const SORRY = /something went wrong|went wrong|unexpected error|internal (server )?error|application error|could ?n[o']t|could not|cannot|can['’]t|failed|unavailable|try again/i;

interface Control { key: string; label: string; first: boolean }
/** Runs in the page: numbers what can be pressed, so it can be found again. */
function controls(): Control[] {
  const seen = new Map<string, number>();
  const out: Control[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("button, a[href], [role=button], [role=tab], [role=menuitem], summary")) {
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height || getComputedStyle(el).visibility === "hidden" || el.closest("[inert], [aria-hidden=true]") || (el as HTMLButtonElement).disabled || el.ariaDisabled === "true") continue;
    if (el instanceof HTMLAnchorElement && (el.origin !== location.origin || el.hasAttribute("download") || (el.pathname === location.pathname && !el.hash.startsWith("#/")))) continue;
    // Sending a form means making something up to put in it.
    const form = (el as HTMLButtonElement).form;
    if (form && (el as HTMLButtonElement).type === "submit" && form.querySelector("input:not([type=hidden]), textarea, select")) continue;
    const label = (el.ariaLabel || el.innerText || el.title || "").trim().replace(/\s+/g, " ").slice(0, 80);
    if (!label) continue;
    const name = `${el.tagName}:${label}`;
    const nth = seen.get(name) ?? 0;
    seen.set(name, nth + 1);
    if (nth) continue; // ten rows with the same button are one thing to try
    el.dataset.launchpad = name;
    out.push({ key: name, label, first: /\b(sign|log) ?(in|up)\b|continue with|connect|get started|start/i.test(label) });
  }
  return out;
}
interface Covered { label: string; by: string; x: number; y: number }
export interface Layout { /** What sticks out when the page scrolls sideways. */ wide: string | null; covered: Covered[]; /** Rows of buttons that don't line up, each said in a sentence. */ uneven: string[] }
/** Runs in the page: whether it scrolls sideways, and which visible buttons have something lying over them. */
function layout(): Layout {
  const name = (e: Element) => `<${e.tagName.toLowerCase()}${e.id ? ` id="${e.id}"` : ""}${e.getAttribute("class") ? ` class="${e.getAttribute("class")!.slice(0, 120)}"` : ""}>`;
  const root = document.documentElement;
  const was = [scrollX, scrollY];
  const { clientWidth: W, clientHeight: H } = root;
  let wide: string | null = null;
  if (root.scrollWidth > W + 1 && ![root, document.body].some((e) => /hidden|clip/.test(getComputedStyle(e).overflowX))) {
    const out = [...document.body.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right + scrollX > W + 1);
    // The innermost one is the cause; everything around it only grew along.
    wide = `${root.scrollWidth - W}px wider than the screen, because of ${name(out.findLast((e) => !out.some((o) => o !== e && e.contains(o))) ?? document.body)}`;
  }
  const style = (e: Element) => getComputedStyle(e);
  const parents = (e: Element) => {
    const all: Element[] = [];
    for (let p = e.parentElement; p; p = p.parentElement) all.push(p);
    return all;
  };
  /** The part of it that scrolling boxes around it let through. */
  const inSight = (e: Element) => {
    const b = e.getBoundingClientRect();
    const r = { left: Math.max(0, b.left), top: Math.max(0, b.top), right: Math.min(W, b.right), bottom: Math.min(H, b.bottom) };
    for (const p of parents(e)) {
      if (p === document.body || p === root || style(p).overflow === "visible") continue;
      const q = p.getBoundingClientRect();
      Object.assign(r, { left: Math.max(r.left, q.left), top: Math.max(r.top, q.top), right: Math.min(r.right, q.right), bottom: Math.min(r.bottom, q.bottom) });
    }
    return r.right - r.left > 8 && r.bottom - r.top > 8 ? r : null;
  };
  /** A menu, dialog or start screen that is meant to be in front of everything. */
  const inFront = (hit: Element, el: Element) => [hit, ...parents(hit)].some((e) => {
    if (e.contains(el)) return false;
    if (e.matches("dialog, [role=dialog], [aria-modal=true], [role=alert], [role=status], [data-sonner-toaster], nextjs-portal, canvas, video, iframe")) return true;
    const b = e.getBoundingClientRect();
    const s = style(e);
    return b.width * b.height > W * H * 0.85 && (s.backgroundImage !== "none" || (s.backdropFilter !== "none" && s.backdropFilter !== "") || !/^rgba\(.*, 0(\.0\d*)?\)$|transparent|\/ 0(\.0\d*)?\)$/.test(s.backgroundColor));
  });
  const over = (el: HTMLElement) => {
    const r = inSight(el);
    if (!r) return null;
    const at = [[0.5, 0.5], [0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7]].map(([x, y]) => [r.left + (r.right - r.left) * x, r.top + (r.bottom - r.top) * y]);
    let by: Element | null = null;
    for (const [x, y] of at) {
      const hit = document.elementFromPoint(x, y);
      if (!hit || hit === el || el.contains(hit) || inFront(hit, el)) return null;
      by ??= hit;
    }
    return by && { by, x: at[0][0], y: at[0][1] };
  };
  /** What a stranger sees at once and whoever wrote it doesn't: controls side by side of different heights or at different heights, and one left over on a line of its own. */
  const uneven: string[] = [];
  const CONTROL = "button, a[href], [role=button], input:not([type=checkbox], [type=radio], [type=range], [type=hidden], [type=file]), select";
  const labelled = (e: Element) => (e.ariaLabel || (e.matches("select") ? (e as HTMLSelectElement).selectedOptions[0]?.label : (e as HTMLElement).innerText || (e as HTMLInputElement).placeholder) || e.tagName.toLowerCase()).trim().replace(/\s+/g, " ").slice(0, 40);
  const solid = (e: Element) => { const s = style(e); return parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== "none" || !/^rgba\(.*, 0\)$|transparent|\/ 0\)$/.test(s.backgroundColor) || s.backgroundImage !== "none"; };
  const across = (e: Element) => { const s = style(e); return s.display === "contents" || (/flex/.test(s.display) && !/column/.test(s.flexDirection)); };
  const shown = (e: Element) => style(e).visibility !== "hidden" && !/absolute|fixed/.test(style(e).position);
  interface Item { e: Element; box: DOMRect }
  /** Items on the same line, from the top down. */
  const linesOf = (items: Item[]) => {
    const lines: Item[][] = [];
    for (const i of items) {
      const line = lines.find((l) => { const o = l[0].box; return Math.min(o.bottom, i.box.bottom) - Math.max(o.top, i.box.top) > Math.min(o.height, i.box.height) / 2; });
      if (line) line.push(i); else lines.push([i]);
    }
    return lines.sort((a, b) => a[0].box.top - b[0].box.top);
  };
  /** Wrappers counted as part of the row they're in, so they aren't looked at by themselves as well. */
  const counted = new Set<Element>();
  /** What a person takes for the controls of a row, whatever they're wrapped in: a menu in a span, or a few choices that look like one control. */
  const itemsIn = (row: Element, deep = 0): Item[] => [...row.children].flatMap((e): Item[] => {
    const box = e.getBoundingClientRect();
    if (!shown(e)) return [];
    if (e.matches(CONTROL)) return box.width > 8 && box.height > 8 && box.height < 90 && solid(e) ? [{ e, box }] : [];
    const inside = [...e.querySelectorAll(CONTROL)].filter((c) => shown(c) && c.getBoundingClientRect().height > 8);
    if (!inside.length || inside.length > 8 || deep > 2 || box.height >= 90) return [];
    // Words of its own make it more than a wrapper, such as a name above its field.
    const words = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    for (let w = words.nextNode(); w; w = words.nextNode()) if (w.textContent!.trim() && !w.parentElement!.closest(CONTROL)) return [];
    if (solid(e)) return inside.length > 1 && box.height - Math.max(...inside.map((c) => c.getBoundingClientRect().height)) <= 12 ? [{ e, box }] : [];
    if (inside.length > 1 && !across(e)) return [];
    const items = itemsIn(e, deep + 1);
    if (linesOf(items).length > 1) return []; // it has lines of its own
    counted.add(e);
    return items;
  });
  const rows = new Set([...document.querySelectorAll(CONTROL)].flatMap((e) => parents(e).slice(0, 4)).filter((e) => /flex|grid/.test(style(e).display)));
  // The outer ones first, since those say what's really side by side.
  for (const row of [...rows].sort((a, b) => parents(a).length - parents(b).length)) {
    if (uneven.length > 2 || counted.has(row) || !inSight(row)) continue;
    // Things in a column are under each other on purpose, so the rows in it are looked at one by one.
    const column = !across(row) && (/flex/.test(style(row).display) || !/ /.test(style(row).gridTemplateColumns));
    const items = itemsIn(row, column ? 3 : 0);
    if (items.length < 2) continue;
    const said = items.map(({ e }) => `“${labelled(e)}”`).slice(0, 5).join(", ");
    const lines = linesOf(items), last = lines.at(-1)!;
    const off = (of: (b: DOMRect) => number, all = lines) => all.some((l) => Math.max(...l.map((i) => of(i.box))) - Math.min(...l.map((i) => of(i.box))) > 3);
    const alone = lines.length > 1 && last.length === 1 && lines[0].length > 1 && items.length < 7 && last[0].box.width < row.clientWidth * 0.8;
    if (off((b) => b.height)) uneven.push(`${said} stand side by side but aren't equally tall.`);
    else if (off((b) => b.top)) uneven.push(`${said} stand side by side but not on one line.`);
    else if (alone) uneven.push(`${said} don't fit on one line, and the last is left alone below${off((b) => b.height, [items]) ? ", at another height" : ""}. Give them equal columns, or stack them all.`);
  }
  const open = [...document.querySelectorAll("dialog[open], [aria-modal=true]")].find((e) => e.getBoundingClientRect().width);
  const covered: Covered[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("button, a[href], [role=button], [role=tab], [role=menuitem], summary")) {
    const s = style(el);
    const label = (el.ariaLabel || el.innerText || el.title || "").trim().replace(/\s+/g, " ").slice(0, 80);
    if (!label || s.visibility === "hidden" || (el as HTMLButtonElement).disabled || el.ariaDisabled === "true" || el.closest("[inert], [aria-hidden=true]") || (open && !open.contains(el))) continue;
    if ([el, ...parents(el)].reduce((o, e) => o * Number(style(e).opacity), 1) < 0.5 || !over(el)) continue;
    // What only lies under a bar that stays put can be scrolled out from under it.
    if (![el, ...parents(el)].some((e) => style(e).position === "fixed")) el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const found = over(el);
    if (found) covered.push({ label, by: style(el).pointerEvents === "none" ? "nothing, but its pointer-events are none" : name(found.by), x: Math.round(found.x), y: Math.round(found.y) });
  }
  scrollTo({ left: was[0], top: was[1], behavior: "instant" });
  return { wide, covered, uneven };
}
const PROBLEM = {
  wide: (w: string) => `The page scrolls sideways: it's ${w}.`,
  covered: (c: Covered) => `“${c.label}” can be seen but not pressed. Lying over it: ${c.by}.`,
};
/** What's wrong with how the page is laid out right now. A press tells a layer that catches everything from one that closes when touched. */
export async function layoutOf(page: Page, touch: boolean, press = true): Promise<Pick<Fault, "key" | "saw" | "taste">[]> {
  const first = await page.evaluate(layout);
  const found: Pick<Fault, "key" | "saw" | "taste">[] = first.wide ? [{ key: `wide ${new URL(page.url()).pathname}`, saw: PROBLEM.wide(first.wide) }] : [];
  for (const c of first.covered.slice(0, 4)) {
    if (!press) {
      found.push({ key: `covered ${c.label}`, saw: PROBLEM.covered(c) });
      continue;
    }
    let still: Covered | undefined = c;
    for (let i = 0; still && i < 2; i++) {
      await (touch ? page.touchscreen.tap(c.x, c.y) : page.mouse.click(c.x, c.y));
      await page.waitForTimeout(250);
      still = (await page.evaluate(layout)).covered.find((x) => x.label === c.label);
    }
    if (still) found.push({ key: `covered ${c.label}`, saw: PROBLEM.covered(still) });
  }
  for (const u of first.uneven) found.push({ key: `uneven ${u}`, saw: u, taste: true });
  return found;
}

/** Runs in the page: messages that announce a problem. */
const alerts = () => [...document.querySelectorAll<HTMLElement>("[role=alert], [aria-live=assertive], [data-sonner-toast][data-type=error]")].filter((e) => e.offsetParent).map((e) => e.innerText.trim().replace(/\s+/g, " ").slice(0, 300)).filter(Boolean);

/** Without a limit a game shows how fast it really is. A hidden Chrome otherwise draws 60 times a second and never more. */
const UNLIMITED = ["--disable-frame-rate-limit", "--disable-gpu-vsync"];
export async function openBrowser({ unlimited = false } = {}): Promise<Browser | null> {
  const { chromium } = await import("playwright-core");
  const system = ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"].filter((f) => existsSync(f));
  // The browser people already have, in a window nobody sees and with none of their own data.
  for (const how of [{ channel: "chrome" }, { channel: "msedge" }, {}, ...system.map((executablePath) => ({ executablePath }))]) {
    const browser = await chromium.launch({ ...how, headless: true, ...(unlimited && { args: UNLIMITED }) }).catch(() => null);
    if (browser) return browser;
  }
  return null;
}

export const SIZES = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1280, height: 850 } },
} satisfies Record<string, BrowserContextOptions>;

/** A copy running here, with made-up data: everything in it may be pressed, and how it's laid out counts too. */
export interface Local { size: keyof typeof SIZES; cookies: Pick<Cookie, "name" | "value">[]; longest: number; onShot?: (jpeg: Buffer) => void }

/** Whether a page that runs here may ask for this address: its own server and the internet, but nothing else on this computer or network. */
export function reachable(address: string, origin: string) {
  if (/^(data|blob|about):/.test(address)) return true;
  let u: URL;
  try {
    u = new URL(address);
  } catch {
    return false;
  }
  if (u.origin.replace(/^ws/, "http") === origin) return true;
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return !(/^(localhost|0|0\.0\.0\.0|127\..*|10\..*|192\.168\..*|169\.254\..*|172\.(1[6-9]|2\d|3[01])\..*|::|::1|::ffff:.*|f[cd][0-9a-f]{2}:.*|fe80:.*)$/.test(h) || /\.(localhost|local|internal)$/.test(h) || (!h.includes(".") && !h.includes(":")));
}

/** Keeps a page to addresses it may reach. */
export async function fence(context: BrowserContext, origin: string) {
  await context.route("**/*", (route) => (reachable(route.request().url(), origin) ? route.continue() : route.abort("aborted")));
  await context.routeWebSocket((u) => !reachable(u.href, origin), (ws) => void ws.close());
}

/** Null when this computer has no browser to do it with. */
export async function tryOut(url: string, signal?: AbortSignal, local?: Local): Promise<Fault[] | null> {
  const browser = await openBrowser();
  if (!browser) return null;
  const stop = () => void browser.close().catch(() => {});
  signal?.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, LONGEST + 30_000);
  try {
    return await explore(browser, url, local);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
    await browser.close().catch(() => {});
    signal?.throwIfAborted();
  }
}

async function explore(browser: Browser, url: string, local?: Local): Promise<Fault[]> {
  const context = await browser.newContext({ serviceWorkers: "block", ...SIZES[local?.size ?? "desktop"] });
  if (local?.cookies.length) await context.addCookies(local.cookies.map((c) => ({ ...c, url })));
  const touch = local?.size === "phone";
  if (local) await fence(context, new URL(url).origin);
  context.setDefaultTimeout(5000);
  const page = await context.newPage();
  const home = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
  // Whether it answers at all is the health check's business.
  // A host's bot check in the way says nothing about the app.
  if (!home?.headers()["content-type"]?.includes("html") || home.headers()["x-vercel-mitigated"]) return [];
  const { origin } = new URL(page.url());

  const faults = new Map<string, Fault>();
  let doing = "";
  let where = "/";
  let explained = false;
  const waiting = new Set<unknown>();
  const reading = new Set<Promise<void>>();
  const mine = (address: string) => address.startsWith(origin + "/");
  const plain = (s: string) => s.replace(/\?.*$/, "").replace(/[0-9a-f-]{8,}|\d+/gi, "*");
  const now = () => `${touch ? "On a phone: " : ""}${doing ? `Pressed ${doing}` : `Opened ${where}`}`;
  const note = (key: string, saw: string, did = now(), taste = false) => {
    const id = plain(key).slice(0, 200);
    if (!faults.has(id)) faults.set(id, { key: id, did, saw: saw.replace(/\s+/g, " ").slice(0, 500), ...(taste && { taste }) });
  };
  await context.route("**/*", (route) => {
    const r = route.request();
    const leaving = r.isNavigationRequest() && r.frame() === page.mainFrame() && !mine(r.url());
    return leaving || (local ? !reachable(r.url(), origin) : r.method() === "DELETE") ? route.abort("aborted") : route.continue();
  });
  context.on("page", (p) => void (p !== page && p.close().catch(() => {})));
  page.on("dialog", (d) => void d.dismiss().catch(() => {}));
  page.on("pageerror", (e) => note(`error ${e.message}`, `The page threw an error: ${e.message}${e.stack ? ` (${e.stack.split("\n").slice(1, 3).join(" ").trim()})` : ""}`));
  page.on("request", (r) => void (mine(r.url()) && !["eventsource", "websocket", "media", "ping"].includes(r.resourceType()) && waiting.add(r)));
  page.on("requestfailed", (r) => void waiting.delete(r));
  page.on("requestfinished", (r) => void waiting.delete(r));
  page.on("response", (r) => {
    if (!mine(r.url()) || r.url().startsWith(`${origin}/.well-known/`)) return;
    if (r.status() >= 400 && r.status() < 600) explained = true;
    if (r.status() < 500 || r.status() > 599) return;
    const { pathname } = new URL(r.url());
    const what = `${r.request().method()} ${pathname}`;
    const did = now();
    const read = r.text().catch(() => "").then((body) => note(`${r.status()} ${what}`, `${what} answered with error ${r.status()}${body && !/<html/i.test(body) ? `: ${body.slice(0, 300)}` : ""}`, did));
    reading.add(read);
    void read.finally(() => reading.delete(read));
  });
  const settle = async () => {
    await page.waitForTimeout(350);
    for (let quiet = 0, i = 0; quiet < 3 && i < 100; i++) {
      quiet = waiting.size ? 0 : quiet + 1;
      await page.waitForTimeout(120);
    }
    await Promise.all(reading);
  };

  /** Presses still to try: where to begin, and what to press to get there. */
  const queue: { from: string; path: Control[] }[] = [];
  const known = new Set<string>();
  const add = async (from: string, path: Control[]) => {
    if (path.length >= DEEP) return;
    const { pathname, hash } = new URL(page.url());
    const at = plain(pathname + hash);
    const found = (await page.evaluate(controls).catch(() => [])).filter((c) => !(local ? /\b(log|sign) ?out\b/i : LEAVE).test(c.label) && !known.has(`${at} ${c.key}`) && !known.has(`* ${c.key}`));
    for (const c of found) {
      known.add(`${at} ${c.key}`);
      // Menus and footers repeat on every page.
      if (c.key.startsWith("A:") || c.first) known.add(`* ${c.key}`);
      const next = { from, path: [...path, c] };
      if (c.first) queue.unshift(next);
      else queue.push(next);
    }
  };
  const visit = async (address: string) => {
    waiting.clear();
    [doing, where] = ["", new URL(address).pathname];
    await page.goto(address, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await settle();
  };

  const looked = async () => {
    if (local) for (const f of await layoutOf(page, touch).catch(() => [])) note(f.key, f.saw, undefined, f.taste);
  };

  const until = Date.now() + (local?.longest ?? LONGEST);
  await visit(page.url());
  local?.onShot?.(await page.screenshot({ type: "jpeg", quality: 75 }));
  await looked();
  if (local) await visit(page.url());
  await add(page.url(), []);
  for (let i = 0; i < PRESSES && queue.length && Date.now() < until && browser.isConnected(); i++) {
    const { from, path } = queue.shift()!;
    try {
      await visit(from);
      let before: string[] = [];
      for (const c of path) {
        await page.evaluate(controls);
        before = await page.evaluate(alerts);
        explained = false;
        doing = path.slice(0, path.indexOf(c) + 1).map((p) => `“${p.label}”`).join(", then ") + ` on ${new URL(from).pathname}`;
        await page.locator(`[data-launchpad=${JSON.stringify(c.key)}]`).first()[touch ? "tap" : "click"]({ timeout: 3000 });
        await settle();
      }
      // A refusal, such as "sign in first", is the app working, and a server error is already noted.
      if (!explained) for (const text of await page.evaluate(alerts)) if (SORRY.test(text) && !before.includes(text)) note(`message ${text}`, `It said: ${text}`);
      const here = page.url();
      const moved = new URL(here).pathname !== new URL(from).pathname;
      await add(moved ? here : from, moved ? [] : path);
      await looked();
    } catch {
      // It moved, went away or was covered: not something a visitor could press either.
    }
  }
  return [...faults.values()];
}

/** What was found, in one line and in full. */
export const inShort = (f: Fault[]) => `${f[0].did}. ${f[0].saw}${f.length > 1 ? ` And ${f.length - 1} more.` : ""}`;
export const inFull = (f: Fault[]) => f.slice(0, 8).map((x) => `- ${x.did}. ${x.saw}`).join("\n");
