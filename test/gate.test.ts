import path from "node:path";
import type { Browser, BrowserContext } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";
import { build } from "vite";
import { settings } from "../server/db.ts";
import { openBrowser } from "../server/tryout.ts";
import { launch } from "./harness.ts";
import { patient } from "./helpers.ts";

/** Launchpad on the internet: nobody but the owner gets in, and the owner brings their own AI. */
const DIST = path.resolve("node_modules/.gate");
const CODE = "s".repeat(43);
const app = launch({ LAUNCHPAD_DIST: DIST, LAUNCHPAD_SETUP: CODE }, true);
const at = `http://localhost:${app.port}`;
let browser: Browser | null;
const shot = (name: string) => process.env.SHOTS && path.join(process.env.SHOTS, name);

beforeAll(async () => {
  await build({ configFile: path.resolve("vite.config.ts"), logLevel: "error", build: { outDir: DIST } });
  browser = await openBrowser();
}, 240_000);
afterAll(() => browser?.close(), patient(60_000));

const ask = (method: string, to: string, o: { body?: unknown; headers?: Record<string, string> } = {}) =>
  fetch(at + to, { method, headers: { "x-launchpad": "1", origin: at, "content-type": "application/json", ...o.headers }, body: o.body === undefined ? undefined : JSON.stringify(o.body) });

test("a stranger gets the sign-in page and nothing else", async () => {
  expect(await (await ask("GET", "/")).text()).toMatch(/Sign in with a passkey/);
  expect(await (await ask("GET", "/assets/anything.js")).text()).toMatch(/Sign in with a passkey/);
  for (const to of ["/api/state", "/api/connections", "/api/runs/x/events", "/api/gate/../state", "/api/%73tate"]) expect((await ask("GET", to)).status, to).toBe(401);
  expect((await ask("POST", "/api/runs", { body: { mode: "create", prompt: "x" } })).status).toBe(401);
  expect((await ask("GET", "/api/gate")).status).toBe(400);
  expect((await ask("POST", "/api/gate/leave-others", { body: {} })).status).toBe(400);
  expect((await ask("DELETE", "/api/gate/passkeys/x")).status).toBe(400);
  // The way in that a computer of one's own has doesn't exist here.
  expect((await ask("GET", `/api/state?k=${CODE}`)).status).toBe(401);
  expect((await ask("GET", "/api/state", { headers: { cookie: `launchpad-web=${"a".repeat(43)}` } })).status).toBe(401);
});

test("another site can't ask on someone's behalf", async () => {
  expect((await ask("POST", "/api/gate/options", { body: {}, headers: { origin: "https://evil.example" } })).status).toBe(403);
  expect((await fetch(`${at}/api/gate/options`, { method: "POST", headers: { "x-launchpad": "1" }, body: "{}" })).status).toBe(403); // no origin at all
  expect((await fetch(`http://127.0.0.1:${app.port}/`)).status).toBe(421);
  expect((await fetch(`http://127.0.0.1:${app.port}/health`)).status).toBe(200);
});

test("a wrong setup code opens nothing, and too many tries are turned away", async () => {
  expect((await ask("POST", "/api/gate/add/options", { body: { code: "s".repeat(42) } })).status).toBe(403);
  expect((await ask("POST", "/api/gate/add/options", { body: {} })).status).toBe(428);
  const from = { "fly-client-ip": "203.0.113.9" };
  const all = await Promise.all(Array.from({ length: 40 }, () => ask("POST", "/api/gate/add/options", { body: { code: "guess" }, headers: from })));
  expect(all.filter((r) => r.status === 429).length).toBe(10);
});

test("the owner makes a passkey, signs in with it, and must connect an AI before anything runs", { timeout: patient(90_000) }, async ({ skip }) => {
  if (!browser) return skip("There's no browser here.");
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.setDefaultTimeout(patient(10_000));
  page.on("dialog", (d) => void d.accept());
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  const from = (c: BrowserContext) => (method: string, to: string, body?: unknown) => c.request.fetch(at + to, { method, headers: { "x-launchpad": "1", origin: at }, ...(body === undefined ? {} : { data: body }) });
  const mine = from(context);

  await page.goto(`${at}/#setup=${CODE}`);
  if (shot("")) await page.screenshot({ path: shot("gate-setup.png") as string });
  expect(page.url()).not.toContain(CODE); // not left in the address or history
  await page.getByRole("button", { name: "Make a passkey" }).click();
  await page.getByText("Connect your own AI to begin.").waitFor();
  if (shot("")) await page.screenshot({ path: shot("gate-ai.png") as string });
  const [kept] = (await context.cookies()).filter((c) => c.name === "launchpad-web");
  expect(kept).toMatchObject({ httpOnly: true, sameSite: "Strict" });

  expect((await ask("POST", "/api/gate/add/options", { body: { code: CODE } })).status).toBe(403); // the link worked once
  expect(await (await mine("POST", "/api/runs", { mode: "create", prompt: "A clock" })).json()).toMatchObject({ error: expect.stringMatching(/your own AI/) });
  expect((await mine("PUT", "/api/connections/claude", { key: "fake-claude-key-0123456789" })).status()).toBe(200);
  await page.goto(`${at}/#/new`);
  await page.reload();
  await page.getByRole("heading", { name: "Create a new app" }).waitFor();
  for (const [method, to, body] of [["POST", "/api/scan", { folder: "/" }], ["POST", "/api/repos", { paths: ["/etc"] }], ["POST", "/api/quit", {}], ["PUT", "/api/prefs", { parent: "/etc" }], ["POST", "/api/repos/x/open", { where: "editor" }]] as const) {
    expect(await (await mine(method, to, body)).json(), to).toMatchObject({ error: expect.stringMatching(/your own computer/) });
  }

  await page.goto(`${at}/#/settings/devices`);
  await page.getByRole("button", { name: "Sign out", exact: true }).scrollIntoViewIfNeeded();
  if (shot("")) await page.screenshot({ path: shot("gate-devices.png") as string });
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  const enter = page.getByRole("button", { name: "Sign in with a passkey" });
  await enter.waitFor();
  // Signing out ends it on the server too, not only in this browser.
  expect((await ask("GET", "/api/state", { headers: { cookie: `launchpad-web=${kept.value}` } })).status).toBe(401);

  // Someone else's passkey, for the same address.
  const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  await enter.click();
  await page.getByRole("alert").filter({ hasText: /\S/ }).waitFor(); // no finger or face, no entry
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true });
  await cdp.send("WebAuthn.clearCredentials", { authenticatorId });
  const { privateKey } = await crypto.subtle.exportKey("pkcs8", (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])).privateKey).then((k) => ({ privateKey: Buffer.from(k).toString("base64") }));
  await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { ...credentials[0], privateKey } });
  await enter.click();
  await page.getByText("isn't one of this Launchpad's").waitFor();
  await cdp.send("WebAuthn.clearCredentials", { authenticatorId });
  await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { ...credentials[0], signCount: 50 } });
  await enter.click();
  await page.getByRole("link", { name: "New app" }).waitFor();

  // An answer can't be used twice.
  const caught = page.waitForRequest((r) => r.url().endsWith("/api/gate/enter"));
  await page.goto(`${at}/#/settings/devices`);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await enter.click();
  const answer = (await caught).postDataJSON();
  await page.getByRole("link", { name: "New app" }).waitFor();
  expect((await ask("POST", "/api/gate/enter", { body: answer })).status).toBe(403);
  expect(await (await mine("DELETE", `/api/gate/passkeys/${Buffer.from(credentials[0].credentialId, "base64").toString("base64url")}`)).json()).toMatchObject({ error: expect.stringMatching(/only passkey/) });

  // Later on, what reaches outside the sandbox asks for the passkey again, and then goes on by itself.
  const old = () => settings.set("sessions", settings.get<{ proved: number }[]>("sessions", []).map((s) => ({ ...s, proved: 0 })));
  old();
  expect((await mine("POST", "/api/mcp", { text: "npx -y something" })).status()).toBe(428);
  expect((await mine("POST", "/api/gate/add/options", {})).status()).toBe(428);
  await page.reload();
  const proof = page.waitForResponse((r) => r.url().endsWith("/api/gate/enter"));
  await page.getByRole("button", { name: "Add a passkey" }).click();
  expect((await proof).status()).toBe(200);
  await page.getByText("This device already has a passkey here.").waitFor();
  await context.close();
});
