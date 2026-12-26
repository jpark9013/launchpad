import { existsSync } from "node:fs";
import type { Browser, Page } from "playwright-core";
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
/** Runs in the page: messages that announce a problem. */
const alerts = () => [...document.querySelectorAll<HTMLElement>("[role=alert], [aria-live=assertive], [data-sonner-toast][data-type=error]")].filter((e) => e.offsetParent).map((e) => e.innerText.trim().replace(/\s+/g, " ").slice(0, 300)).filter(Boolean);

export async function openBrowser(): Promise<Browser | null> {
  const { chromium } = await import("playwright-core");
  const system = ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium"].filter((f) => existsSync(f));
  // The browser people already have, in a window nobody sees and with none of their own data.
  for (const how of [{ channel: "chrome" }, { channel: "msedge" }, {}, ...system.map((executablePath) => ({ executablePath }))]) {
    const browser = await chromium.launch({ ...how, headless: true }).catch(() => null);
    if (browser) return browser;
  }
  return null;
}

/** Null when this computer has no browser to do it with. */
export async function tryOut(url: string, signal?: AbortSignal): Promise<Fault[] | null> {
  const browser = await openBrowser();
  if (!browser) return null;
  const stop = () => void browser.close().catch(() => {});
  signal?.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, LONGEST + 30_000);
  try {
    return await explore(browser, url);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
    await browser.close().catch(() => {});
    signal?.throwIfAborted();
  }
}

async function explore(browser: Browser, url: string): Promise<Fault[]> {
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1280, height: 850 } });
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
  const now = () => (doing ? `Pressed ${doing}` : `Opened ${where}`);
  const note = (key: string, saw: string, did = now()) => {
    const id = plain(key).slice(0, 200);
    if (!faults.has(id)) faults.set(id, { key: id, did, saw: saw.replace(/\s+/g, " ").slice(0, 500) });
  };
  await context.route("**/*", (route) => {
    const r = route.request();
    const leaving = r.isNavigationRequest() && r.frame() === page.mainFrame() && !mine(r.url());
    return leaving || r.method() === "DELETE" ? route.abort("aborted") : route.continue();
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
    const found = (await page.evaluate(controls).catch(() => [])).filter((c) => !LEAVE.test(c.label) && !known.has(`${at} ${c.key}`) && !known.has(`* ${c.key}`));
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

  const until = Date.now() + LONGEST;
  await visit(page.url());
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
        await page.locator(`[data-launchpad=${JSON.stringify(c.key)}]`).first().click({ timeout: 3000 });
        await settle();
      }
      // A refusal, such as "sign in first", is the app working, and a server error is already noted.
      if (!explained) for (const text of await page.evaluate(alerts)) if (SORRY.test(text) && !before.includes(text)) note(`message ${text}`, `It said: ${text}`);
      const here = page.url();
      const moved = new URL(here).pathname !== new URL(from).pathname;
      await add(moved ? here : from, moved ? [] : path);
    } catch {
      // It moved, went away or was covered: not something a visitor could press either.
    }
  }
  return [...faults.values()];
}

/** What was found, in one line and in full. */
export const inShort = (f: Fault[]) => `${f[0].did}. ${f[0].saw}${f.length > 1 ? ` And ${f.length - 1} more.` : ""}`;
export const inFull = (f: Fault[]) => f.slice(0, 8).map((x) => `- ${x.did}. ${x.saw}`).join("\n");
