import path from "node:path";
import { expect, test } from "vitest";
import { repos } from "../server/db.ts";
import { writeTemplate } from "../server/scaffold.ts";
import { launch } from "./harness.ts";
import { patient, sh } from "./helpers.ts";

const app = launch();
const google = async (method: string, body?: object) => (await app.call(method, "/api/google", body)).json;
const client = "1-a.apps.googleusercontent.com";

test("the endpoint is online before Google is asked for a client, and only takes one that Google knows", { timeout: patient(60_000) }, async () => {
  const { seen, port } = app.services;
  expect(await google("GET")).toEqual({ google: null });
  expect((await google("POST", { name: "My apps" })).error).toMatch(/Connect Vercel/);
  await app.call("PUT", "/api/connections/vercel", { key: "fake-vercel-key-0123456789" });
  app.services.failNextBuilds(1);
  expect((await google("POST", { name: "My apps" })).error).toMatch(/Build failed/);
  expect([await google("GET"), seen.gone.splice(0)]).toEqual([{ google: null }, ["vercel"]]); // nothing is left behind

  seen.named = false; // until it's deployed
  expect((await google("POST", { name: "My apps" })).google).toEqual({ callback: `http://127.0.0.1:${port}/api/callback`, client: null, tryIt: null, apps: [], without: [] });
  expect(seen.deploys.at(-1).files.map((f: { file: string }) => f.file)).toEqual(["api/[step].mjs"]);
  expect((await google("PUT", { client: "1-a", secret: "right-secret" })).error).toMatch(/ends in \.apps\.googleusercontent\.com/);
  expect((await google("PUT", { client, secret: "wrong-secret" })).error).toMatch(/doesn't know that client ID/);
  expect([seen.env, (await google("GET")).google.client]).toEqual([{}, null]);
  expect((await google("PUT", { client, secret: "right-secret" })).google.client).toBe(client);
  expect(seen.env).toMatchObject({ GOOGLE_CLIENT_ID: client, GOOGLE_CLIENT_SECRET: "right-secret", SIGN_IN_URL: `http://127.0.0.1:${port}` });
});

test("an app gets its part when it ships and gives it up the same way, and the address stays taken until then", { timeout: patient(90_000) }, async () => {
  const { seen, port } = app.services;
  await app.call("PUT", "/api/connections/neon", { key: "fake-neon-key-0123456789" });
  const dir = path.join(app.parent, "shop");
  writeTemplate(dir, { name: "Shop", description: "", slug: "shop", kind: "web", backend: true });
  sh(dir, "init", "-q", "-b", "main"), sh(dir, "add", "-A"), sh(dir, "commit", "-qm", "first");
  const { id } = (await app.call("POST", "/api/repos", { paths: [dir] })).json.repos[0];
  repos.update(id, { template: "fullstack", checkCommand: null }); // the server under test keeps its data in this test's folder
  const ship = async () => expect((await app.runTo({ mode: "ship", repoId: id, prompt: "" })).run.error).toBeNull();
  const given = () => [seen.env.SIGN_IN_ID, seen.env.SIGN_IN_SECRET];

  // Vercel names it only at the first deploy, so that takes two.
  const before = seen.deploys.length;
  seen.named = false;
  await ship();
  expect(seen.deploys.length - before).toBe(2);
  expect(given()).toEqual([expect.stringMatching(new RegExp(`^[\\w-]{43}\\.http://127\\.0\\.0\\.1:${port}$`)), expect.stringMatching(/^[\w-]{43}$/)]);
  expect((await google("GET")).google).toMatchObject({ client, apps: ["shop"], without: [] });
  await ship();
  expect(seen.deploys.length - before).toBe(3);

  expect((await google("DELETE")).google).toMatchObject({ client: null, apps: ["shop"] });
  expect([seen.power.at(-1), seen.gone]).toEqual(["vercel pause", []]);
  expect((await google("DELETE")).error).toMatch(/Ship shop first/);
  await ship();
  expect(given()).toEqual([undefined, undefined]);
  expect([await google("DELETE"), seen.gone]).toEqual([{ google: null }, ["vercel"]]);
});
