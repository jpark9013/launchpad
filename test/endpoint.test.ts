import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createServer } from "node:tls";
import { afterAll, expect, test } from "vitest";
import { kitFor } from "../server/creation.ts";
import { repos } from "../server/db.ts";
import { writeTemplate } from "../server/scaffold.ts";
import { launch } from "./harness.ts";
import { patient, sh, tmp } from "./helpers.ts";

/** Takes mail as Gmail does, from one address with one password. */
const letters: { to: string; text: string }[] = [], signedIn: string[] = [];
const made = tmp();
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-keyout", path.join(made, "k"), "-out", path.join(made, "c")], { stdio: "ignore" });
const gmail = createServer({ key: readFileSync(path.join(made, "k")), cert: readFileSync(path.join(made, "c")) }, (s) => {
  let to = "", text: string | null = null, had = "";
  const say = (line: string) => s.write(`${line}\r\n`);
  say("220 here");
  s.on("error", () => {}).on("data", (d) => {
    had += d;
    for (let i = had.indexOf("\r\n"); i >= 0; i = had.indexOf("\r\n")) {
      const line = had.slice(0, i);
      had = had.slice(i + 2);
      if (text !== null) line === "." ? (letters.push({ to, text }), (text = null), say("250 ok")) : (text += `${line}\r\n`);
      else if (line.startsWith("EHLO")) say("250-here\r\n250-SIZE 1000\r\n250 AUTH PLAIN");
      else if (line.startsWith("AUTH")) { const [, user, pass] = Buffer.from(line.split(" ")[2], "base64").toString().split("\0"); signedIn.push(user); say(pass === "abcdabcdabcdabcd" ? "235 in" : "535-5.7.8 no\r\n535 5.7.8 not accepted"); }
      else if (line.startsWith("RCPT")) (to = line.slice(9, -1), say(to.startsWith("full") ? "550 5.4.5 Daily user sending limit exceeded." : "250 ok"));
      else if (line === "DATA") (text = "", say("354 go on"));
      else if (line !== "QUIT") say("250 ok");
    }
  });
});
await new Promise<void>((r) => gmail.listen(0, "127.0.0.1", r));
const smtp = (gmail.address() as { port: number }).port;
process.env.MAIL_SERVER = JSON.stringify({ host: "127.0.0.1", port: smtp, rejectUnauthorized: false });
afterAll(() => void gmail.close());

const app = launch({ LAUNCHPAD_SMTP_PORT: String(smtp) });
const endpoint = async (method: string, part = "", body?: object) => (await app.call(method, `/api/endpoint${part}`, body)).json;
const client = "1-a.apps.googleusercontent.com", number = "123456789012345678";
const off = { on: null, apps: [], without: [] };

test("the endpoint is online before Google is asked for a client, and only takes one that Google knows", { timeout: patient(60_000) }, async () => {
  const { seen, port } = app.services;
  expect(await endpoint("GET")).toEqual({ endpoint: null });
  expect((await endpoint("PUT", "/google", { client, secret: "right-secret" })).error).toMatch(/Set up the endpoint first/);
  expect((await endpoint("POST", "", { name: "My apps" })).error).toMatch(/Connect Vercel/);
  await app.call("PUT", "/api/connections/vercel", { key: "fake-vercel-key-0123456789" });
  app.services.failNextBuilds(1);
  expect((await endpoint("POST", "", { name: "My apps" })).error).toMatch(/Build failed/);
  expect([await endpoint("GET"), seen.gone.splice(0)]).toEqual([{ endpoint: null }, ["vercel"]]); // nothing is left behind

  seen.named = false; // until it's deployed
  expect((await endpoint("POST", "", { name: "My apps" })).endpoint).toEqual({ callback: `http://127.0.0.1:${port}/api/callback`, google: { ...off, tryIt: null }, discord: { ...off, tryIt: null }, mail: off });
  expect(seen.deploys.at(-1).files.map((f: { file: string }) => f.file).sort()).toEqual(["api/[step].mjs", "api/mail.mjs"]);
  expect((await endpoint("PUT", "/google", { client: "1-a", secret: "right-secret" })).error).toMatch(/ends in \.apps\.googleusercontent\.com/);
  expect((await endpoint("PUT", "/google", { client, secret: "wrong-secret" })).error).toMatch(/doesn't know that client ID/);
  expect([seen.env, (await endpoint("GET")).endpoint.google.on]).toEqual([{}, null]);
  expect((await endpoint("PUT", "/google", { client, secret: "right-secret" })).endpoint.google.on).toBe(client);
  expect(seen.env).toMatchObject({ GOOGLE_CLIENT_ID: client, GOOGLE_CLIENT_SECRET: "right-secret", SIGN_IN_URL: `http://127.0.0.1:${port}` });
});

test("Discord and email are checked with Discord and Gmail before anything goes online", { timeout: patient(60_000) }, async () => {
  const { seen } = app.services, before = seen.deploys.length;
  expect((await endpoint("PUT", "/discord", { client: number, secret: "wrong-secret" })).error).toMatch(/Discord doesn't know/);
  expect((await endpoint("PUT", "/mail", { address: "me@gmail.com", password: "my usual password" })).error).toMatch(/16 letters/);
  expect((await endpoint("PUT", "/mail", { address: "me@gmail.com", password: "wxyz wxyz wxyz wxyz" })).error).toMatch(/has to be an app password/);
  expect([seen.deploys.length, seen.env.MAIL_USER, signedIn]).toEqual([before, undefined, ["me@gmail.com"]]);
  expect((await endpoint("PUT", "/discord", { client: number, secret: "right-secret" })).endpoint.discord).toMatchObject({ on: number, tryIt: expect.stringContaining("%2Fcallback%2Fdiscord") });
  expect((await endpoint("PUT", "/mail", { address: "me@gmail.com", password: "abcd abcd abcd abcd" })).endpoint.mail.on).toBe("me@gmail.com");
  expect(await endpoint("POST", "/mail/try")).toEqual({ ok: true });
  expect(letters.at(-1)).toMatchObject({ to: "me@gmail.com", text: expect.stringMatching(/^From: "Launchpad" <me@gmail\.com>\r\n[\s\S]*Subject: Your apps can send email now\r\n/) });
});

test("an app gets its part when it ships and gives it up the same way, and the address stays taken until then", { timeout: patient(90_000) }, async () => {
  const { seen, port } = app.services;
  await app.call("PUT", "/api/connections/neon", { key: "fake-neon-key-0123456789" });
  const dir = path.join(app.parent, "shop");
  writeTemplate(dir, { name: "Shop", description: "", slug: "shop", kind: "web", backend: true }, { kit: kitFor("Create a shared grocery list", { from: "groceries" }) });
  sh(dir, "init", "-q", "-b", "main"), sh(dir, "add", "-A"), sh(dir, "commit", "-qm", "first");
  const { id } = (await app.call("POST", "/api/repos", { paths: [dir] })).json.repos[0];
  repos.update(id, { template: "fullstack", checkCommand: null }); // the server under test keeps its data in this test's folder
  const ship = async () => expect((await app.runTo({ mode: "ship", repoId: id, prompt: "" })).run.error).toBeNull();
  const given = () => [seen.env.SIGN_IN_ID, seen.env.SIGN_IN_SECRET, seen.env.SIGN_IN_WITH, seen.env.MAIL_ID === seen.env.SIGN_IN_ID];

  // Vercel names it only at the first deploy, so that takes two.
  const before = seen.deploys.length;
  seen.named = false;
  await ship();
  expect(seen.deploys.length - before).toBe(2);
  expect(given()).toEqual([expect.stringMatching(new RegExp(`^[\\w-]{43}\\.http://127\\.0\\.0\\.1:${port}$`)), expect.stringMatching(/^[\w-]{43}$/), "google,discord", true]);
  expect((await endpoint("GET")).endpoint).toMatchObject({ google: { on: client, apps: ["shop"], without: [] }, mail: { on: "me@gmail.com", apps: ["shop"] } });
  await sendsMail(seen.env, port);
  // What its photos, notifications and reminders need is made once.
  const keys = () => [seen.env.PUSH_PUBLIC_KEY, seen.env.PUSH_PRIVATE_KEY, seen.env.CRON_SECRET], first = keys();
  expect(first).toEqual([expect.stringMatching(/^[\w-]{87}$/), expect.stringMatching(/^[\w-]{43}$/), expect.stringMatching(/^[0-9a-f]{64}$/)]);
  await ship();
  expect(seen.deploys.length - before).toBe(3);
  expect([keys(), seen.stores]).toEqual([first, [{ name: "shop-files", access: "private", projectId: "prj_1" }]]);

  // One part goes and the others stay on. The last one only pauses the endpoint, because the shop still trusts its address.
  expect((await endpoint("DELETE", "/mail")).endpoint).toMatchObject({ google: { on: client }, mail: { on: null, apps: ["shop"] } });
  expect([seen.env.MAIL_USER, seen.env.MAIL_PASS, seen.power.filter((x) => x === "vercel pause")]).toEqual([undefined, undefined, []]);
  await endpoint("DELETE", "/discord");
  expect((await endpoint("DELETE", "/google")).endpoint).toMatchObject({ google: { on: null, apps: ["shop"] } });
  expect([seen.power.at(-1), seen.gone]).toEqual(["vercel pause", []]);
  expect((await endpoint("DELETE", "/google")).error).toMatch(/Ship shop first/);
  await ship();
  expect([seen.env.SIGN_IN_ID, seen.env.SIGN_IN_WITH, seen.env.MAIL_ID, seen.env.MAIL_SECRET]).toEqual([undefined, undefined, undefined, undefined]);
  expect([await endpoint("DELETE", "/google"), seen.gone]).toEqual([{ endpoint: null }, ["vercel"]]);
});

/** What an app may send with what it was given, and what it may not. */
async function sendsMail(env: Record<string, string>, port: number) {
  const home = `http://127.0.0.1:${port}`;
  const send = (what: object, id = env.MAIL_ID, secret = env.MAIL_SECRET) => fetch(`${env.MAIL_URL}/api/mail`, { method: "POST", headers: { "x-app": id, authorization: `Bearer ${secret}` }, body: JSON.stringify({ to: "ann@example.com", kind: "invite", app: "Shop", link: `${home}/join#abc`, ...what }) });
  const had = letters.length;
  expect((await send({ who: "Zoë\r\nBcc: all@example.com", what: "Visit evil.example/now http://evil.example <b>" })).status).toBe(200);
  const { to, text } = letters.at(-1)!, [head, body] = [text.slice(0, text.indexOf("\r\n\r\n")), text.slice(text.indexOf("\r\n\r\n"))];
  const parts = [...body.matchAll(/base64\r\n\r\n([\w+/=\r\n]+)/g)].map((m) => Buffer.from(m[1], "base64").toString());
  expect([to, letters.length]).toEqual(["ann@example.com", had + 1]);
  expect(head).not.toMatch(/^Bcc/m);
  expect(head).not.toMatch(/[^ -~\r\n]/);
  expect(parts[0]).toContain(`Join: ${home}/join#abc`);
  expect(parts.join()).not.toMatch(/evil\.example/);
  expect(parts[1]).not.toContain("<b>");
  // Another site, another kind, more than one address, another app's id, a wrong secret. Then Gmail's limit.
  const refused = await Promise.all([send({ link: "https://evil.example" }), send({ link: `${home}.evil.example/` }), send({ kind: "toString" }), send({ to: "a@example.com, b@example.com" }), send({}, env.MAIL_ID.replace(String(port), "1")), send({}, env.MAIL_ID, "x")]);
  expect(refused.map((r) => r.status)).toEqual([400, 400, 400, 400, 401, 401]);
  expect([letters.length, (await send({ to: "full@example.com" })).status]).toEqual([had + 1, 429]);
}
