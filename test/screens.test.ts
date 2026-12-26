import path from "node:path";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { build } from "vite";
import { repos } from "../server/db.ts";
import { openBrowser } from "../server/tryout.ts";
import { launch } from "./harness.ts";
import { gitRepo, patient } from "./helpers.ts";

/** Launchpad's own screens in a real browser: nothing throws, nothing runs off the side, and what sticks to the top lets nothing show above it. */
const DIST = path.resolve("node_modules/.screens");
const app = launch({ LAUNCHPAD_DIST: DIST });
let browser: Browser | null;
let id = "";
const wrong: string[] = [];

beforeAll(async () => {
  await build({ configFile: path.resolve("vite.config.ts"), logLevel: "error", build: { outDir: DIST } });
  browser = await openBrowser();
  await app.call("PUT", "/api/connections/claude", { key: "fake-claude-key-0123456789" });
  const paths = [gitRepo({ "index.html": "<h1>One</h1>" }), gitRepo({ "index.html": "<h1>Two</h1>" })];
  id = (await app.call("POST", "/api/repos", { paths })).json.repos[0].id;
}, 240_000);
afterAll(() => browser?.close());

async function open(width: number, height = 800): Promise<Page> {
  const context = await browser!.newContext({ viewport: { width, height } });
  await context.addCookies([{ name: "launchpad", value: app.token, url: app.base }]);
  const page = await context.newPage();
  page.on("pageerror", (e) => wrong.push(`${page.url()} at ${width}: ${e.message}`));
  page.on("response", (r) => r.status() >= 400 && wrong.push(`${r.request().method()} ${r.url()} answered ${r.status()}`));
  return page;
}
const settle = (page: Page) => page.waitForTimeout(500);

test("every screen opens at every width", { timeout: patient(120_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  await Promise.all([1280, 1024, 390].map(async (width) => {
    const page = await open(width);
    for (const to of ["/", "/new", "/running", "/import", "/settings", "/chats", `/repo/${id}`]) {
      await page.goto(`${app.base}/#${to}`);
      await settle(page);
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) wrong.push(`${to} is wider than ${width}`);
      if (!(await page.locator("main").innerText()).trim()) wrong.push(`${to} is blank at ${width}`);
    }
    await page.goto(`${app.base}/#/repo/${id}`);
    for (const tab of await page.getByRole("tab").all()) if (await tab.isVisible()) (await tab.click(), await settle(page));
    await page.context().close();
  }));
  expect(wrong).toEqual([]);
});

test("a mistake on the page is noted, with a word about it in Settings", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const page = await open(1280);
  await page.goto(`${app.base}/#/settings`);
  await page.evaluate(() => void setTimeout(() => { throw new TypeError("made up for the test"); }));
  await settle(page);
  await page.reload();
  const row = page.getByRole("list", { name: "Faults" }).getByRole("listitem");
  await row.waitFor();
  expect(await row.innerText()).toMatch(/made up for the test[\s\S]*The page #\/settings[\s\S]*Once/);
  if (process.env.SHOTS) (await row.scrollIntoViewIfNeeded(), await page.screenshot({ path: path.join(process.env.SHOTS, "self.png") }));
  await page.context().close();
  expect(wrong.splice(0)).toEqual([expect.stringMatching(/made up for the test/)]);
});

test("instructions come in blocks, for every app and for one, and are saved while typing", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const page = await open(1280);
  page.on("dialog", (d) => void d.accept());
  const saved = async () => (await app.call("GET", "/api/prefs")).json.instructions as { title: string; text: string; on: boolean }[];
  await page.goto(`${app.base}/#/settings`);
  await page.getByRole("button", { name: /no generic AI look/ }).click();
  await page.getByRole("button", { name: "Add instructions" }).click();
  await page.getByLabel("Name of block 2").fill("Spelling");
  await page.getByLabel("Text of Spelling").fill("Use British spelling.");
  // Nothing is cut off: a block is as tall as its text.
  expect(await page.getByLabel("Text of No generic AI look").evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
  await page.getByLabel("Use No generic AI look").uncheck();
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "blocks.png") });
  await page.goto(`${app.base}/#/repo/${id}`); // straight away: leaving saves it
  await page.getByRole("tab", { name: "Instructions" }).click();
  expect(await saved()).toMatchObject([{ title: "No generic AI look", on: false }, { title: "Spelling", text: "Use British spelling.", on: true }]);
  await page.getByRole("button", { name: "Add instructions" }).click();
  await page.getByLabel("Text of block 1").fill("Prices are in euros.");
  await page.getByText("Saved", { exact: true }).waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "blocks-app.png") });
  expect((await app.call("GET", `/api/repos/${id}`)).json.repo.instructions).toMatchObject([{ title: "", text: "Prices are in euros.", on: true }]);
  await page.goto(`${app.base}/#/settings`);
  await page.getByRole("button", { name: "Remove Spelling" }).click();
  await page.getByText("Saved", { exact: true }).waitFor();
  expect(await saved()).toHaveLength(1);
  await page.context().close();
  expect(wrong).toEqual([]);
});

test("nothing shows above the progress of a run while it scrolls underneath", { timeout: patient(90_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  let finish = () => {};
  const held = new Promise<void>((r) => (finish = r));
  app.script = async ({ n }) => (n === 0 ? { text: Array.from({ length: 80 }, (_, i) => `Line ${i} of what the model says.`).join("\n\n"), calls: [{ name: "read_file", input: { path: "index.html" } }] } : (await held, { text: "Done." }));
  app.plan = { level: 1, size: 1, parts: 1 };
  const { run } = (await app.call("POST", "/api/runs", { mode: "edit", repoId: id, prompt: "Change the heading" })).json;
  try {
    for (const [width, to] of [[1280, `/repo/${id}`], [1280, `/run/${run.id}`], [1280, `/chats/${id}`], [390, `/repo/${id}`]] as const) {
      const page = await open(width);
      await page.goto(`${app.base}/#${to}`);
      await page.getByText("Line 79 of").waitFor();
      const gap = await page.evaluate(async () => {
        const bar = document.querySelector("[aria-label=Progress]")!.closest<HTMLElement>(".sticky")!;
        const inner = bar.closest<HTMLElement>("[data-scroll]");
        const box = inner && inner.scrollHeight > inner.clientHeight + 100 && getComputedStyle(inner).overflowY === "auto" ? inner : document.scrollingElement!;
        box.scrollTop = 600;
        await new Promise((r) => setTimeout(r, 200));
        const top = box === inner ? inner.getBoundingClientRect().top + inner.clientTop : 0;
        return { scrolled: box.scrollTop, gap: Math.round(bar.getBoundingClientRect().top - top) };
      });
      expect(gap, `${to} at ${width}`).toEqual({ scrolled: 600, gap: 0 });
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `gap-${width}-${to.split("/")[1]}.png`) });
      await page.context().close();
    }
  } finally {
    finish();
  }
  expect(wrong).toEqual([]);
});

test("the owner switches free uses on by approving a key, and sees what the apps share", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  repos.update(id, { template: "base" }); // the server under test keeps its data in this test's folder
  const page = await open(390);
  await page.goto(`${app.base}/#/repo/${id}`);
  await page.getByRole("tab", { name: "AI" }).click();
  await page.getByRole("button", { name: "Turn on" }).click();
  const to = new URL((await page.getByRole("link", { name: "Open it again" }).getAttribute("href"))!);
  expect(to.searchParams.get("limit")).toBe("5");
  await fetch(`${to.searchParams.get("callback_url")!.replace("localhost", "127.0.0.1")}?code=good&state=${to.searchParams.get("state")}`);
  await page.getByText("On: 5 a day for each visitor").waitFor();
  await page.getByText("$0 of $5.00 used").waitFor();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "ai.png") });
  await page.getByRole("button", { name: "Turn off" }).click();
  await page.getByRole("button", { name: "Turn on" }).waitFor();
  await page.goto(`${app.base}/#/settings`);
  const library = page.getByText("No app uses it yet");
  await library.waitFor();
  if (process.env.SHOTS) (await library.scrollIntoViewIfNeeded(), await page.screenshot({ path: path.join(process.env.SHOTS, "library.png") }));
  await page.context().close();
  repos.update(id, { template: null });
  expect(wrong).toEqual([]);
});
