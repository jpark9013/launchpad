import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Browser, Page } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { build } from "vite";
import { DATA_DIR } from "../server/config.ts";
import { events, repos, runs } from "../server/db.ts";
import { layoutOf, openBrowser } from "../server/tryout.ts";
import { launch } from "./harness.ts";
import type { Run, Stage } from "../server/types.ts";
import { gitRepo, patient, publish } from "./helpers.ts";

/** Launchpad's own screens in a real browser: nothing throws, nothing runs off the side, and what sticks to the top lets nothing show above it. */
const DIST = path.resolve("node_modules/.screens");
const app = launch({ LAUNCHPAD_DIST: DIST });
let browser: Browser | null;
let id = "";
/** Another repo, for tests that need one with no other requests. */
let quiet = "";
const wrong: string[] = [];

beforeAll(async () => {
  await build({ configFile: path.resolve("vite.config.ts"), logLevel: "error", build: { outDir: DIST } });
  browser = await openBrowser();
  await app.call("PUT", "/api/connections/claude", { key: "fake-claude-key-0123456789" });
  const paths = [gitRepo({ "index.html": "<h1>One</h1>" }), gitRepo({ "index.html": "<h1>Two</h1>" })];
  [id, quiet] = (await app.call("POST", "/api/repos", { paths })).json.repos.map((r: { id: string }) => r.id);
}, 240_000);
afterAll(() => browser?.close(), patient(60_000));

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
    for (const to of ["/", "/new", "/running", "/import", "/settings", "/settings/instructions", "/settings/library", "/settings/limits", "/settings/automation", "/settings/marketplace", "/settings/marketplace/mcp", "/settings/marketplace/mcp/notion", "/settings/marketplace/mcp/airtable", "/marketplace/google", "/marketplace/discord", "/marketplace/mail", "/chats", `/repo/${id}`]) {
      await page.goto(`${app.base}/#${to}`);
      await settle(page);
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) wrong.push(`${to} is wider than ${width}`);
      if (!(await page.locator("main").filter({ hasText: /\S/ }).waitFor({ timeout: patient(8000) }).then(() => true, () => false))) wrong.push(`${to} is blank at ${width}`);
    }
    await page.goto(`${app.base}/#/repo/${id}`);
    expect(await page.getByRole("tablist").evaluate((e) => e.parentElement!.scrollHeight - e.parentElement!.clientHeight)).toBe(0);
    for (const tab of await page.getByRole("tab").all()) if (await tab.isVisible()) (await tab.click(), await settle(page));
    await page.context().close();
  }));
  expect(wrong).toEqual([]);
});

test("a mistake on the page is noted, with a word about it in Settings", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const page = await open(1280);
  await page.goto(`${app.base}/#/settings/about`);
  await page.evaluate(() => void setTimeout(() => { throw new TypeError("made up for the test"); }));
  await settle(page);
  await page.reload();
  const row = page.getByRole("list", { name: "Faults" }).getByRole("listitem");
  await row.waitFor();
  expect(await row.innerText()).toMatch(/made up for the test[\s\S]*The page #\/settings\/about[\s\S]*Once/);
  if (process.env.SHOTS) (await row.scrollIntoViewIfNeeded(), await page.screenshot({ path: path.join(process.env.SHOTS, "self.png") }));
  await page.context().close();
  expect(wrong.splice(0)).toEqual([expect.stringMatching(/made up for the test/)]);
});

test("instructions come in blocks, for every app and for one, and are saved while typing", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const page = await open(1280);
  page.on("dialog", (d) => void d.accept());
  const saved = async () => (await app.call("GET", "/api/prefs")).json.instructions as { title: string; text: string; on: boolean; for?: string }[];
  expect((await saved()).map((i) => i.title)).toContain("Debugging"); // set from the start
  await app.call("PUT", "/api/prefs", { instructions: [] });
  await page.goto(`${app.base}/#/settings/instructions`);
  await page.getByText("Add a preset").click();
  await page.getByRole("button", { name: 'Add "No generic AI look"' }).click();
  await page.getByRole("button", { name: "Add instructions" }).click();
  await page.getByLabel("Name of block 2").fill("Spelling");
  await page.getByLabel("Text of Spelling").fill("Use British spelling.");
  await page.getByLabel("Who follows Spelling").selectOption("debug");
  expect(await page.getByLabel("Text of No generic AI look").count()).toBe(0);
  await page.getByRole("button", { name: /No generic AI look/ }).click();
  expect(await page.getByLabel("Text of No generic AI look").inputValue()).toContain("Frontends");
  await page.getByLabel("Use No generic AI look").uncheck();
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "blocks.png") });
  await page.goto(`${app.base}/#/repo/${id}`); // straight away: leaving saves it
  await page.getByRole("tab", { name: "Instructions" }).click();
  expect(await saved()).toMatchObject([{ title: "No generic AI look", on: false }, { title: "Spelling", text: "Use British spelling.", on: true, for: "debug" }]);
  await page.getByRole("button", { name: "Add instructions" }).click();
  await page.getByLabel("Text of block 1").fill("Prices are in euros.");
  await page.getByText("Saved", { exact: true }).waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "blocks-app.png") });
  expect((await app.call("GET", `/api/repos/${id}`)).json.repo.instructions).toMatchObject([{ title: "", text: "Prices are in euros.", on: true }]);
  await page.goto(`${app.base}/#/settings/instructions`);
  await page.getByRole("button", { name: /Spelling/ }).click();
  await page.getByRole("button", { name: "Remove Spelling" }).click();
  await page.getByText("Saved", { exact: true }).waitFor();
  expect(await saved()).toHaveLength(1);
  await page.context().close();
  expect(wrong).toEqual([]);
});

test("a run's bar and the progress above it stay in place while the work scrolls underneath", { timeout: patient(90_000) }, async ({ skip }) => {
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
        const bar = document.querySelector<HTMLElement>("[data-scroll] [aria-label='Run details']")!;
        const stops = [...document.querySelectorAll("button")].filter((b) => b.textContent!.trim() === "Stop").map((b) => Boolean(b.closest("[aria-label=Deployment]")));
        const inner = bar.closest<HTMLElement>("[data-scroll]");
        const progress = document.querySelector("[aria-label=Deployment] [aria-label=Progress]")!;
        const box = inner && inner.scrollHeight > inner.clientHeight + 100 && getComputedStyle(inner).overflowY === "auto" ? inner : document.scrollingElement!;
        const target = box === inner ? 600 : Math.max(600, Math.round(bar.getBoundingClientRect().top + box.scrollTop) + 200);
        box.scrollTop = target;
        await new Promise((r) => setTimeout(r, 200));
        const top = box === inner ? inner.getBoundingClientRect().top + inner.clientTop : 0;
        const at = progress.getBoundingClientRect();
        // On a narrow screen the whole page scrolls, and the progress with it.
        return { stops, scrolled: Math.abs(box.scrollTop - target) <= 1, gap: Math.round(bar.getBoundingClientRect().top - top), outside: !progress.closest("[data-scroll]"), seen: box !== inner || (at.top >= 0 && at.bottom <= top) };
      });
      expect(gap, `${to} at ${width}`).toEqual({ stops: [true], scrolled: true, gap: 0, outside: true, seen: true });
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `gap-${width}-${to.split("/")[1]}.png`) });
      await page.context().close();
    }
  } finally {
    finish();
  }
  expect(wrong).toEqual([]);
});

test("a chat has tabs, and the model can be picked by hand and stays picked", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const page = await open(1280);
  await page.goto(`${app.base}/#/repo/${id}`);
  const how = page.getByLabel("How to choose the model and agents");
  await page.getByRole("button", { name: "Build", exact: true }).locator("svg").waitFor({ state: "attached" });
  await how.locator("option", { hasText: "Claude Opus 5.6" }).waitFor({ state: "attached" });
  expect(await how.locator("optgroup").evaluateAll((g) => g.map((x) => (x as HTMLOptGroupElement).label))).toEqual(["Launchpad picks the model", "Pick it yourself"]);
  expect(await page.getByLabel("How hard it thinks").count()).toBe(0);
  await how.selectOption({ label: "Claude Opus 5.6" });
  // How hard it thinks is beside the number of agents, under what it will use.
  await page.getByText("one agent, Claude Opus 5.6").click();
  await page.getByLabel("Agents", { exact: true }).waitFor();
  await page.getByLabel("How hard it thinks").selectOption("low");
  await page.getByText(/Claude Opus 5\.6, low effort/).waitFor();
  // Wide enough to read what's picked, also beside the preview.
  expect((await how.boundingBox())!.width).toBeGreaterThan(120);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "model.png") });
  // A second chat in the same app, with the same model, and back again.
  await page.getByRole("button", { name: "New chat", exact: true }).first().click();
  const tabs = page.getByRole("group", { name: "Chats in this app" }).getByRole("button", { pressed: true });
  expect(await tabs.innerText()).toContain("New chat");
  expect(await how.inputValue()).toBe("claude|claude-opus-5-6");
  await page.reload();
  await page.getByText(/Claude Opus 5\.6, low effort/).waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "tabs.png") });
  await how.selectOption("auto");
  await page.getByText(/^Will likely use/).waitFor();
  // Leaving an app's page used to take all of Launchpad down with it.
  await page.goto(`${app.base}/#/settings/instructions`);
  await page.getByText("Instructions for every app").first().waitFor();
  const phone = await open(390);
  await phone.goto(`${app.base}/#/repo/${id}`);
  await phone.getByLabel("How to choose the model and agents").selectOption({ label: "Claude Sonnet 5.6" });
  await phone.getByText("one agent, Claude Sonnet 5.6").waitFor();
  expect(await phone.getByLabel("How hard it thinks").count()).toBe(0);
  expect((await phone.getByLabel("How to choose the model and agents").boundingBox())!.width).toBeGreaterThan(80);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SHOTS) await phone.screenshot({ path: path.join(process.env.SHOTS, "model-phone.png") });
  await Promise.all([page.context().close(), phone.context().close()]);
  expect(wrong).toEqual([]);
});

test("everything under a prompt box stays on one row and equally tall, at every width and text size", { timeout: patient(120_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const page = await open(1280);
  for (const [to, model] of [[`/repo/${quiet}`, "auto"], [`/repo/${quiet}`, "claude|claude-opus-5-6"], ["/new", "auto"]]) {
    await page.goto(`${app.base}/#${to}`);
    const how = page.getByLabel("How to choose the model and agents");
    await how.locator("option", { hasText: "Claude Opus 5.6" }).waitFor({ state: "attached" });
    await how.selectOption(model);
    for (const width of [390, 490, 530, 700, 800, 1024, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      for (const size of ["small", "normal", "large", "huge"]) {
        await page.evaluate((s) => (document.documentElement.dataset.size = s), size);
        const row = await page.locator(".toolbar").evaluate((bar) => {
          const all = [...bar.children].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 1), round = (n: number) => Math.round(n);
          const box = bar.getBoundingClientRect(), name = bar.querySelector("select")!;
          return { tall: new Set(all.map((b) => round(b.height))).size, lines: new Set(all.map((b) => round(b.top + b.height / 2))).size, inside: all.every((b) => b.left >= box.left && b.right <= box.right + 0.5), menu: name.clientWidth, unit: parseFloat(getComputedStyle(document.documentElement).fontSize) };
        });
        // Wide enough to read "Auto" next to its arrow. Soft, so that one run names every size that's wrong and they're fixed together.
        expect.soft(row, `${to} with ${model} at ${width}, ${size}`).toMatchObject({ tall: 1, lines: 1, inside: true });
        expect.soft(row.menu / row.unit, `${to} with ${model} at ${width}, ${size}`).toBeGreaterThan(4.4);
      }
    }
    for (const name of to === "/new" ? [] : ["Build", "Plan", "Ask"]) expect(await page.getByRole("button", { name, exact: true }).count()).toBe(1);
    await how.selectOption("auto");
  }
  await page.context().close();
  expect(wrong).toEqual([]);
});

test("controls that don't line up are noticed inside groups and wrappers too, and things stacked on purpose aren't", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const page = await browser.newPage({ viewport: { width: 560, height: 700 } });
  const b = "height:36px;background:#ddd;border:0", part = "height:32px;border:0;background:none";
  const group = `<div role="group" aria-label="What to do" style="display:flex;background:#eee;padding:2px"><button style="${part};background:#fff">Build</button><button style="${part}">Plan</button><button style="${part}">Ask</button></div>`;
  const row = (inside: string, more = "") => `<div style="display:flex;gap:6px;align-items:center;${more}">${inside}</div>`, button = (name: string) => `<button style="${b}">${name}</button>`;
  const said = async (html: string) => (await page.setContent(html), (await layoutOf(page, false, false)).map((f) => f.saw).join(" "));
  // The prompt box as it was: the menu by itself on a second line, and shorter.
  expect(await said(row(`${group}<div style="order:9;width:100%;display:flex"><select style="height:24px"><option>Auto</option></select></div><button style="${b};margin-left:auto">Send</button>`, "flex-wrap:wrap;width:490px"))).toMatch(/“What to do”, “Auto”, “Send” don't fit on one line, and the last is left alone below, at another height/);
  expect(await said(row(`${group}<span><select style="height:24px"><option>Auto</option></select></span>${button("Send")}`))).toMatch(/“What to do”, “Auto”, “Send” stand side by side but aren't equally tall/);
  for (const fine of [
    row(`${group}<select style="${b}"><option>Auto</option></select>${button("Send")}`),
    `<div style="display:flex;flex-direction:column;gap:8px">${row(button("One") + button("Two"))}${row(button("Save"))}</div>`,
    `<div style="display:grid;gap:8px;width:300px">${button("One")}${button("Two")}${button("Three")}</div>`,
    row(`<input aria-label="Folder" style="height:36px;width:100%">${button("Choose")}${button("Save")}`, "flex-wrap:wrap;width:350px"),
    row(`<p style="flex:1 1 260px">Words about it</p><span style="display:flex;gap:8px">${button("Pause")}${button("Remove")}</span>`, "flex-wrap:wrap;width:300px"),
  ]) expect(await said(fine)).toBe("");
  await page.close();
});

test("the owner switches free uses on by approving a key", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const other = repos.all().find((r) => r.id !== id)!; // the server under test keeps its data in this test's folder
  mkdirSync(path.join(other.path, "app"));
  writeFileSync(path.join(other.path, "app/ask.ts"), 'import { aiText } from "@/lib/ai";\nexport const ask = (prompt: string) => aiText({ prompt });\n');
  repos.update(other.id, { template: "base" });
  await app.call("POST", `/api/repos/${other.id}/refresh`);
  const page = await open(390);
  await page.goto(`${app.base}/#/repo/${other.id}`);
  await page.getByRole("tab", { name: "AI", exact: true }).click();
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
  await page.context().close();
  repos.update(other.id, { template: null });
  expect(wrong).toEqual([]);
});

test("Settings puts signing in first and keeps keys folded away", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const page = await open(1280);
  await page.goto(`${app.base}/#/settings/accounts`);
  for (const name of ["Sign in with ChatGPT", "Sign in to Claude", "Sign in to Google"]) await page.getByRole("button", { name }).waitFor();
  const metered = page.getByText("Gemini API", { exact: true });
  expect(await metered.isVisible()).toBe(false);
  await page.getByText("In use: Claude API").click(); // connected with a key in this test
  await metered.waitFor();
  await page.getByRole("button", { name: "Replace key" }).waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "settings-open.png") });
  await page.context().close();
  expect(wrong).toEqual([]);
});

test("a click under the menu looks for an update there and then, and says when it looked", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const page = await open(1280);
  await page.goto(app.base);
  const asked = page.waitForResponse((r) => r.url().endsWith("/api/update/check"));
  await page.getByRole("button", { name: "Check for updates" }).click();
  expect((await asked).status()).toBe(200);
  await page.getByText(/^None as of \d/).waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "check.png") });
  await page.context().close();
  expect(wrong).toEqual([]);
});

test("non-AI apps skip AI settings and the owner sees what the apps share", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  repos.update(id, { template: "base" }); // the server under test keeps its data in this test's folder
  const page = await open(390);
  await page.goto(`${app.base}/#/repo/${id}`);
  await page.getByRole("tab", { name: "Options" }).waitFor();
  expect(await page.getByRole("tab", { name: "Services" }).count()).toBe(0);
  expect(await page.getByRole("tab", { name: "AI", exact: true }).count()).toBe(0);
  await page.goto(`${app.base}/#/settings/library`);
  await page.locator("#common-library summary").first().click();
  const library = page.getByText("No app uses it yet").first();
  await library.waitFor();
  if (process.env.SHOTS) (await library.scrollIntoViewIfNeeded(), await page.screenshot({ path: path.join(process.env.SHOTS, "library.png") }));
  await page.context().close();
  repos.update(id, { template: null });
  expect(wrong).toEqual([]);
});

test("Launchpad can be edited from inside it, and a stopped request has a Continue button", { timeout: patient(90_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const source = gitRepo({ "package.json": JSON.stringify({ name: "launchpad", version: "0.1.0", scripts: { quick: "node -v" } }), "package-lock.json": JSON.stringify({ name: "launchpad", version: "0.1.0", lockfileVersion: 3, requires: true, packages: { "": { name: "launchpad", version: "0.1.0" } } }), "scripts/publish.mjs": publish(app.remotes), ".gitignore": "node_modules\n" });
  mkdirSync(path.join(app.remotes, "jpark9013"));
  execFileSync("git", ["clone", "-q", "--bare", source, path.join(app.remotes, "jpark9013/launchpad.git")]);
  const page = await open(1280);
  await page.goto(app.base);
  await page.getByRole("link", { name: "Edit Launchpad" }).click({ timeout: 30_000 });

  let n = 0;
  app.script = async () => (n++ ? (await new Promise((r) => setTimeout(r, 2000)), { text: "late" }) : { text: "Looking at the header.", calls: [{ name: "write_file", input: { path: "a.js", content: "1\n" } }] });
  await page.getByLabel("Describe the change or question").fill("Make the header taller");
  await page.getByRole("button", { name: "Make the change" }).click();
  await page.getByText("Looking at the header.").waitFor();
  await page.getByRole("button", { name: "Stop" }).click();
  const more = page.getByRole("button", { name: "Continue" });
  await more.waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "continue.png") });
  app.script = () => ({ text: "The header is taller now." });
  await more.click();
  await page.getByText("The header is taller now.").first().waitFor();
  await page.getByText(process.platform === "darwin" ? "Launchpad 1.6.0 is tested and built." : "Not tested yet").waitFor({ timeout: 30_000 });
  page.on("dialog", (d) => void d.accept());
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "own.png") });
  if (process.platform === "darwin") {
    // Something asked for in another chat broke off: there's no button to release with until that's settled.
    await page.getByRole("button", { name: "Release it" }).waitFor();
    const self = repos.all().find((r) => r.self)!;
    const broke = runs.insert({ ...kept("build", "failed"), id: randomUUID().slice(0, 12), repoId: self.id, thread: randomUUID(), prompt: "Add a sidebar", error: "Claude is at its limit.", stages: ["plan", "build", "check", "commit"], services: undefined });
    await page.getByText("This request isn't finished").waitFor();
    expect(await page.getByRole("button", { name: "Release it" }).count()).toBe(0);
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "own-unfinished.png") });
    await page.getByRole("button", { name: "Leave it out" }).click();
    await page.getByRole("button", { name: "Release it" }).waitFor();
    runs.update(broke.id, { thread: undefined, startedAt: 0 });
    await page.getByRole("button", { name: "Release it" }).click();
    await page.getByText("Merging").waitFor();
    await page.getByText("Released.").waitFor();
  }
  const phone = await open(390);
  await phone.goto(page.url());
  await phone.getByText("The header is taller now.").first().waitFor();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SHOTS) await phone.screenshot({ path: path.join(process.env.SHOTS, "own-phone.png") });
  await Promise.all([page.context().close(), phone.context().close()]);
  expect(wrong).toEqual([]);
});

test("apps have an icon, a folder and a count of what's ready to ship, and a template writes the request", { timeout: patient(90_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const shot = async (page: Page, name: string) => process.env.SHOTS && (await settle(page), await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }));
  const before = repos.get(id)!;
  repos.update(id, { name: "Tower Control", shipped: "HEAD~0", status: { ...before.status!, waiting: 3 } });
  const page = await open(1280);
  page.setDefaultTimeout(patient(8000));
  page.on("dialog", (d) => void d.accept());
  await page.goto(app.base);
  const nav = page.getByRole("navigation", { name: "Repos" });
  await nav.getByRole("button", { name: "New folder" }).click();
  await page.getByLabel("Folder name").fill("Games");
  await page.keyboard.press("Enter");
  const folder = nav.getByRole("region", { name: "Games" });
  await folder.getByText("Empty. Press + or drag an app here.").waitFor();
  await folder.getByRole("button", { name: "Change icon for Games" }).click();
  await folder.getByRole("radio", { name: "map", exact: true }).click();
  await folder.getByRole("radiogroup").waitFor({ state: "hidden" });
  await nav.getByRole("link", { name: /Tower Control/ }).dragTo(folder);
  await folder.getByRole("link", { name: /Tower Control/ }).waitFor();
  expect(repos.get(id)!.folder).toBe("Games");
  await folder.getByRole("button", { name: "Add apps to Games" }).click();
  await folder.getByRole("checkbox", { name: /Tower Control/ }).click();
  await expect.poll(() => repos.get(id)!.folder).toBeNull();
  await folder.getByRole("checkbox", { name: /Tower Control/, checked: false }).click();
  await expect.poll(() => repos.get(id)!.folder).toBe("Games");
  await shot(page, "folder-apps");
  await folder.getByRole("button", { name: "Add apps to Games" }).click();
  await folder.getByLabel("3 changes ready to ship").waitFor();
  await shot(page, "folders");
  await folder.getByRole("button", { name: /^Games/ }).click();
  expect(await folder.getByRole("link").count()).toBe(0);
  await folder.getByRole("button", { name: /^Games/ }).getByLabel("3 changes ready to ship").waitFor(); // the sum, while closed
  await page.goto(`${app.base}/#/repo/${id}`);
  await page.getByRole("tab", { name: "Options" }).click();
  await page.getByRole("radio", { name: "map", exact: true }).click();
  await expect.poll(() => repos.get(id)!.icon).toBe("map");
  await page.getByRole("combobox", { name: /^Folder/ }).selectOption("");
  await expect.poll(() => repos.get(id)!.folder).toBeNull();
  await shot(page, "options");

  await page.goto(`${app.base}/#/new`);
  await shot(page, "templates");
  await page.getByLabel("Search templates").fill("infinite 3d");
  await page.getByRole("button", { name: /Block sandbox/ }).click();
  await page.getByLabel("Players").selectOption("computer");
  await shot(page, "choices");
  await page.getByRole("button", { name: "Use this template" }).click();
  const box = page.getByLabel("Describe the app");
  expect(await box.inputValue()).toMatch(/sandbox survival game[\s\S]*three\.js[\s\S]*never an AI model[\s\S]*seed in chunks/);
  expect(await page.getByLabel("What to build").inputValue()).toBe("web");
  await shot(page, "written");
  for (const width of [1024, 390]) {
    const small = await open(width);
    await small.goto(`${app.base}/#/new`);
    await shot(small, `templates-${width}`);
    await small.getByRole("button", { name: /Block sandbox/ }).click();
    await settle(small);
    expect(await small.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await shot(small, `choices-${width}`);
    await small.context().close();
  }
  await page.context().close();
  expect(wrong).toEqual([]);
});

const ALL: Stage[] = ["plan", "scaffold", "split", "team", "build", "check", "commit", "hosting", "deploy", "live"];
/** Puts a run in the history as if it had been worked on. The server under test keeps its data in this test's folder. */
const kept = (stage: Stage, state: Run["state"], over: Partial<Run> = {}) => {
  const stages = over.stages ?? ALL;
  return runs.insert({ id: randomUUID().slice(0, 12), repoId: id, mode: "edit", prompt: "Make a game", state, stage, stages, passed: stages.slice(0, stages.indexOf(stage) + 1), services: ["github", "neon", "vercel"], route: null, startedAt: Date.now() - 300_000, finishedAt: state === "running" ? null : Date.now(), cost: 0, tokensIn: 0, tokensOut: 0, summary: null, error: null, snapshot: null, after: null, changed: [], undone: false, needs: [], feedback: null, url: null, ...over });
};

test("the top of an app's page says how its last deploy went, and the Deploy tab lists them all", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const [first, second] = ["a".repeat(40), "b".repeat(40)];
  const stages: Stage[] = ["commit", "hosting", "deploy", "live"];
  const before = Date.now() - 3 * 3_600_000;
  kept("live", "succeeded", { prompt: "First version", commit: first, startedAt: before, finishedAt: before + 60_000 });
  kept("live", "succeeded", { mode: "ship", prompt: "", stages, commit: second });
  repos.update(id, { lives: [second, first].map((commit, i) => ({ ref: `dpl_${2 - i}`, host: "vercel" as const, commit, at: Date.now() - i * 1000 })) });
  const page = await open(1280);
  page.setDefaultTimeout(patient(8000));
  await page.goto(`${app.base}/#/repo/${id}`);
  const strip = page.getByRole("region", { name: "Deployment", exact: true });
  const row = strip.getByRole("button", { name: /Deployed just now to Vercel and Neon.*bbbbbbb/ });
  await row.waitFor();
  expect(await strip.getByRole("list", { name: "Progress" }).count()).toBe(0);
  await row.click();
  expect(await strip.getByRole("list", { name: "Progress" }).getByRole("listitem").count()).toBe(3);

  await page.getByRole("tab", { name: "Deploy", exact: true }).click();
  const list = page.getByRole("list", { name: "Deploys", exact: true });
  await list.getByText("Shipped the current version").waitFor();
  expect(await list.getByText("Online now").count()).toBe(1);
  expect(await list.getByRole("button", { name: "Put back online" }).count()).toBe(1);
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, "deploys.png") });

  kept("deploy", "failed", { mode: "ship", prompt: "", stages, startedAt: Date.now(), error: "Vercel couldn't build or start it" });
  await page.reload();
  await strip.getByText("Failed at: uploading and building").waitFor();
  await strip.getByText("Vercel couldn't build or start it").waitFor();
  await strip.getByRole("button", { name: "Debug" }).waitFor();
  const narrow = await open(390);
  await narrow.goto(`${app.base}/#/repo/${id}`);
  await narrow.getByRole("tab", { name: "Deploy", exact: true }).click();
  await narrow.getByRole("list", { name: "Deploys", exact: true }).waitFor();
  expect(await narrow.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await Promise.all([page.context().close(), narrow.context().close()]);
  repos.update(id, { lives: [] });
  expect(wrong).toEqual([]);
});

test("the steps of a run are joined by arrows, spread out to each service and fit at every width", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const show = async (stage: Stage, state: "running" | "failed" | "succeeded", name: string) => {
    const run = kept(stage, state);
    for (const s of run.passed!) events.add(run.id, "stage", { stage: s });
    await Promise.all([1280, 390].map(async (width) => {
      const page = await open(width);
      if (state === "running") await page.emulateMedia({ colorScheme: "dark" });
      await page.goto(`${app.base}/#/run/${run.id}`);
      const strip = page.getByRole("region", { name: "Deployment", exact: true });
      const steps = strip.getByRole("list", { name: "Progress" }).getByRole("listitem");
      await steps.first().waitFor();
      expect((await steps.allInnerTexts()).map((t) => t.split(",")[0].trim())).toEqual(["Plan", "Build", "Check", "GitHub", "Neon", "Vercel"]);
      const boxes = await steps.evaluateAll((l) => l.map((e) => {
        const { top, bottom, left } = e.getBoundingClientRect();
        return { top: Math.round(top), bottom, left: Math.round(left), over: (e.lastElementChild as HTMLElement).offsetWidth - e.clientWidth, curves: e.querySelectorAll("svg path[vector-effect]").length };
      }));
      // One row up to GitHub, then a column of services with an arrow to each. No name runs into the next.
      const [path4, [neon, vercel]] = [boxes.slice(0, 4), boxes.slice(4)];
      expect(new Set(path4.map((b) => b.top)).size).toBe(1);
      expect(neon.left).toBe(vercel.left);
      expect(neon.left).toBeGreaterThan(path4[3].left);
      expect(neon.top).toBeLessThan(path4[3].top);
      expect(vercel.top).toBeGreaterThan(path4[3].top);
      expect(vercel.top).toBeGreaterThanOrEqual(neon.bottom);
      expect(boxes.map((b) => b.curves)).toEqual([0, 0, 0, 0, 1, 1]);
      expect(Math.max(...boxes.map((b) => b.over))).toBeLessThanOrEqual(0);
      expect(await steps.last().innerText()).toMatch({ running: /Vercel[\s\S]*in progress/, failed: /Vercel[\s\S]*failed/, succeeded: /Vercel[\s\S]*done/ }[state]);
      if (state === "running") await strip.getByText("Getting the hosting ready…").waitFor();
      if (state === "failed") await strip.getByText("Failed at: uploading and building").waitFor();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `flow-${name}-${width}.png`) });
      await page.context().close();
    }));
    if (state === "running") runs.update(run.id, { state: "cancelled" });
  };
  await Promise.all([show("live", "succeeded", "done"), show("deploy", "failed", "failed"), show("hosting", "running", "now")]);
  expect(wrong).toEqual([]);
});

test("a run shows what trying it out found and how it looked, and what it waits for", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const stages: Stage[] = ["plan", "scaffold", "build", "check", "try", "commit", "hosting", "deploy", "live"];
  const trial = { broken: ["On a phone, the button \"Fire\" can't be pressed: \"Look around\" covers it."], taste: ["The first level is over in ten seconds.", "There's no way to turn the sound off."], score: 6, by: "GPT-6 Sol" };
  const held = kept("try", "failed", { repoId: quiet, mode: "create", stages, trial, error: "Trying it out found something broken, so it isn't online yet." });
  const fine = kept("live", "succeeded", { repoId: quiet, mode: "create", stages, trial: { ...trial, broken: [], score: 8 } });
  for (const run of [held, fine]) {
    const dir = path.join(DATA_DIR, "shots", run.id);
    mkdirSync(dir, { recursive: true });
    const page = await browser.newPage();
    for (const [name, width, height] of [["phone", 390, 844], ["desktop", 1280, 800]] as const) {
      await page.setViewportSize({ width, height });
      await page.setContent("<body style='background:#246;color:#fff;font:60px sans-serif'>Blind Corner");
      await page.screenshot({ path: path.join(dir, `${name}.jpg`), type: "jpeg" });
    }
    await page.close();
  }
  const see = (run: Run, name: string, check: (page: Page) => Promise<void>) => {
    for (const s of run.passed!) events.add(run.id, "stage", { stage: s });
    return Promise.all([1280, 390].map(async (width) => {
      const page = await open(width);
      page.setDefaultTimeout(patient(8000));
      await page.goto(`${app.base}/#/run/${run.id}`);
      await check(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `tried-${name}-${width}.png`), fullPage: true });
      await page.context().close();
    }));
  };
  const tried = (page: Page) => page.getByRole("region", { name: "Tried out" });
  await Promise.all([see(held, "held", async (page) => {
    await page.getByRole("list", { name: "Progress" }).getByText("Try it").waitFor();
    await tried(page).getByText(/"Fire" can't be pressed/).waitFor();
    expect(await tried(page).innerText()).toMatch(/found something broken[\s\S]*GPT-6 Sol used it and gives it 6 out of 10[\s\S]*Still broken[\s\S]*Could be better/);
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>("[aria-label='Tried out'] img")].map((i) => i.naturalWidth).join() === "390,1280");
    await page.getByRole("button", { name: "Ship anyway" }).waitFor();
    await page.getByRole("button", { name: "Continue" }).waitFor();
  }), see(fine, "fine", async (page) => {
    await tried(page).getByText("It was tried out and works").waitFor();
    expect(await page.getByRole("button", { name: "Ship anyway" }).count()).toBe(0);
  })]);

  // Something still running takes over the app's page, so these come one at a time.
  const pause = kept("build", "running", { repoId: quiet, mode: "create", stages, waiting: { why: "Claude is at its limit until 8:40 PM", until: Date.now() + 3_600_000, weaker: { label: "Gemini 3 Flash", success: 0.31 } } });
  await see(pause, "waiting", async (page) => {
    await page.getByText(/^Claude is at its limit until 8:40 PM\. It carries on by itself then\. Gemini 3 Flash could go on now, and is about 31% likely/).waitFor();
    await page.getByRole("button", { name: "Use a weaker model now" }).waitFor();
  });
  runs.update(pause.id, { state: "cancelled", waiting: null });
  const queued = kept("build", "running", { repoId: quiet, mode: "create", stages, waiting: { why: "Another team is using Claude", until: null, weaker: null } });
  await see(queued, "queued", (page) => page.getByText("Another team is using Claude. It starts by itself after that.").waitFor());
  runs.update(queued.id, { state: "cancelled", waiting: null });
  expect(wrong).toEqual([]);
});

test("creation reviews relevant integrations before starting, including from Enter, and preserves choices across setup", { timeout: patient(60_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const page = await open(390);
  let sent: Record<string, unknown> | undefined;
  await page.route("**/api/runs", async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ json: { run: { id: "new-test" } } });
  });
  await page.goto(`${app.base}/#/new`);
  const box = page.getByLabel("Describe the app");
  const dialog = page.getByRole("dialog");
  await box.fill("A project notebook");
  await page.getByLabel("Session", { exact: true }).selectOption("persistent");
  await page.getByLabel("Who can create an account").selectOption("open");
  await page.getByLabel("Include personal AI settings").check();
  await box.press("Enter");
  await dialog.getByText("Google sign-in", { exact: true }).waitFor();
  expect(await dialog.innerText()).toMatch(/GitHub[\s\S]*Set up[\s\S]*Vercel[\s\S]*Neon[\s\S]*Not set up[\s\S]*Playwright/);
  expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  expect(sent).toBeUndefined();
  await dialog.getByRole("link", { name: /Neon/ }).click();
  await page.getByRole("heading", { name: "Neon" }).waitFor();
  await page.getByRole("link", { name: "Back to new app" }).click();
  expect(await box.inputValue()).toBe("A project notebook");
  await page.getByLabel("Sign-in methods").selectOption("password");
  await page.getByRole("button", { name: "Build and launch" }).click();
  await dialog.getByText("Neon", { exact: true }).waitFor();
  expect(await dialog.innerText()).not.toContain("Google sign-in");
  await dialog.getByRole("button", { name: "Keep editing" }).click();
  await box.fill("A bot using the Slack MCP");
  await page.getByLabel("What to build").selectOption("service");
  await page.getByRole("button", { name: "Build and launch" }).click();
  await dialog.getByText("Slack", { exact: true }).waitFor();
  expect(await dialog.getByRole("link", { name: /Slack/ }).innerText()).toContain("Not set up");
  await dialog.getByText("Fly.io", { exact: true }).waitFor();
  expect(await dialog.innerText()).not.toMatch(/Vercel|Neon/);
  await page.keyboard.press("Escape");
  await box.fill("A project notebook");
  await page.getByLabel("What to build").selectOption("web");
  await page.getByRole("button", { name: "Build and launch" }).click();
  await dialog.getByRole("button", { name: "Start build" }).click();
  await page.waitForURL("**/#/run/new-test");
  expect(sent).toMatchObject({ prompt: "A project notebook", kind: "web", mode: "create", session: "persistent", access: "open", passwordOnly: true, visitorAi: true });
  expect(sent).not.toHaveProperty("from");
  // The template is named while its opening words stay, whatever is added after them.
  await page.goto(`${app.base}/#/new`);
  await page.getByLabel("Search templates").fill("infinite 3d");
  await page.getByRole("button", { name: /Block sandbox/ }).click();
  await page.getByRole("button", { name: "Use this template" }).click();
  await box.press("End");
  await box.pressSequentially(" Add snow.");
  await page.getByRole("button", { name: "Build and launch" }).click();
  await dialog.getByRole("button", { name: "Start build" }).click();
  await page.waitForURL("**/#/run/new-test");
  expect(sent).toMatchObject({ from: "sandbox", prompt: expect.stringContaining("Add snow.") });
  await page.context().close();
});
