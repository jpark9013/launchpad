import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { credentials } from "../templates/google-sign-in/api/[step].mjs";
import { APP_DIR, endpoints } from "./config.ts";
import { repos, settings } from "./db.ts";
import { ApiError, sleep } from "./deploy/http.ts";
import * as vercel from "./deploy/vercel.ts";
import type { GoogleSignIn, Repo } from "./types.ts";
import { vault } from "./vault.ts";

/**
 * "Continue with Google" in every app with accounts. Google has no way to make an OAuth client by
 * program, so the owner makes one by hand, once, for a small endpoint on their own Vercel
 * (templates/google-sign-in), and all the apps sign people in through that.
 */
interface Endpoint { project: string; url: string; client: string | null }
const endpoint = () => settings.get<Endpoint | null>("googleSignIn", null);
/** The apps' credentials are worked out from this at each Ship. Google's own secret isn't kept here, only on Vercel. */
const KEY = "Google sign-in key";
const credentialsFor = (origin: string) => credentials(origin, vault.get("provider", KEY)!);

/** A whole sign-in with no app behind it. */
const tryIt = (url: string) => `${url}/api/authorize?${new URLSearchParams({ client_id: credentialsFor(url).id, redirect_uri: `${url}/api/auth/callback/google` })}`;

const withAccounts = () => repos.all().filter((r) => r.template === "fullstack");
/** The apps online with the button. */
const having = () => withAccounts().filter((r) => r.vercelProjectId && vault.has(`repo:${r.id}`, "SIGN_IN_ID")).map((r) => r.name);

/** Whether an app's code has it. Apps made before it came with the template don't. */
export function usesGoogle(repo: Pick<Repo, "path">) {
  const file = path.join(repo.path, "lib/auth.ts");
  return existsSync(file) && readFileSync(file, "utf8").includes("SIGN_IN_URL");
}

export function googleSignIn(): GoogleSignIn | null {
  const e = endpoint();
  return e && {
    callback: `${e.url}/api/callback`,
    client: e.client,
    tryIt: e.client && tryIt(e.url),
    apps: having(),
    without: withAccounts().filter((r) => !usesGoogle(r)).map((r) => r.name),
  };
}

/** Whether an app gets the button at its next Ship. */
export const getsGoogle = (repo: Repo) => !repo.passwordOnly && Boolean(endpoint()?.client) && usesGoogle(repo);

/** What an app is given at Ship. It goes with the app's address, so it changes when that does. Null means take it away. */
export function signInVars(repo: Repo, origin: string | null): Record<string, string | null> {
  const mine = origin && getsGoogle(repo) ? credentialsFor(origin) : null;
  return { SIGN_IN_URL: mine && endpoint()!.url, SIGN_IN_ID: mine && mine.id, SIGN_IN_SECRET: mine && mine.secret };
}

let working = false;
/** One change at a time, also from a second window. */
async function alone(work: (signal: AbortSignal) => Promise<void>) {
  if (working) throw new Error("The endpoint is still being changed. Give it a minute.");
  working = true;
  const signal = AbortSignal.timeout(5 * 60_000);
  try {
    await work(signal);
  } catch (e) {
    throw signal.aborted ? new Error("Vercel is taking unusually long. Try again in a few minutes.") : e;
  } finally {
    working = false;
  }
}

async function deploy(project: string, signal: AbortSignal) {
  const d = await vercel.upload(project, "sign-in", path.join(APP_DIR, "templates/google-sign-in"), ["api/[step].mjs"], null, null, signal);
  const r = await vercel.waitUntilLive((d.id ?? d.uid)!, () => {}, signal);
  if (!r.ok) throw new Error(`Vercel couldn't put the endpoint online: ${r.log.trim().slice(-300)}`);
  return r.aliases;
}

/** Google wants the address before it gives out a client, and Vercel may give out the address only with the first deploy. So that comes first. */
export const makeEndpoint = (name: string) => alone(async (signal) => {
  if (endpoint()) return;
  const { id } = await vercel.createProject(name, { framework: null });
  try {
    const aliases = await deploy(id, signal);
    const domain = (await vercel.productionDomain(id)) ?? aliases.sort((a, b) => a.length - b.length)[0];
    if (!domain) throw new Error("Vercel didn't give the endpoint an address. Try again in a minute.");
    settings.set("googleSignIn", { project: id, url: `${endpoints.liveScheme}://${domain}`, client: null });
  } catch (e) {
    await vercel.deleteProject(id).catch(() => {}); // nothing uses it yet
    throw e;
  }
});

/** Puts a Google client to use for every app at once, the first or another one. */
export const setGoogleClient = (client: string, secret: string) => alone(async (signal) => {
  const e = endpoint();
  if (!e) throw new Error("Set up the endpoint first.");
  // Google looks at the client before the code, so a made-up code shows whether the client is right.
  const answer = await fetch(`${endpoints.google}/token`, { method: "POST", signal, body: new URLSearchParams({ grant_type: "authorization_code", code: "none", client_id: client, client_secret: secret, redirect_uri: `${e.url}/api/callback` }) })
    .then((r) => r.json() as Promise<{ error?: string }>).catch(() => Promise.reject(new Error("Google didn't answer. Try again in a minute.")));
  if (answer.error === "invalid_client") throw new Error("Google doesn't know that client ID with that secret. Check that you copied all of both.");

  const key = vault.get("provider", KEY) ?? randomBytes(32).toString("hex");
  vault.set("provider", KEY, key);
  await vercel.setEnv(e.project, { GOOGLE_CLIENT_ID: client, GOOGLE_CLIENT_SECRET: secret, SIGN_IN_KEY: key, SIGN_IN_URL: e.url });
  await vercel.power(e.project, true).catch(() => {}); // it's paused if this was turned off
  await deploy(e.project, signal);
  // The address can take a moment to follow the build. It's done once the endpoint sends people to Google with this client.
  const leads = () => fetch(tryIt(e.url), { redirect: "manual", signal }).then((r) => r.headers.get("location")?.includes(client), () => false);
  for (let i = 0; !(await leads()); i++) {
    if (i === 20) throw new Error(`${e.url} is online but doesn't send people to Google. Look at its page on Vercel, then save again.`);
    await sleep(2000, signal);
  }
  settings.set("googleSignIn", { ...e, client });
});

/**
 * Turns it off, and once it's off, deletes it. Vercel gives the address of a deleted project to whoever
 * asks for it next, and they could sign in as anyone in an app that still trusts it. So that waits.
 */
export const stopGoogle = () => alone(async () => {
  const e = endpoint();
  if (!e) return;
  const left = e.client ? [] : having();
  if (left.length) throw new Error(`Ship ${left.join(", ")} first. Until then ${left.length > 1 ? "they still send" : "it still sends"} people to that address.`);
  const gone = await (e.client ? vercel.power(e.project, false) : vercel.deleteProject(e.project)).then(() => !e.client, (x) => {
    if (x instanceof ApiError && x.status === 404) return true; // already deleted there
    throw x;
  });
  if (gone) vault.delete("provider", KEY);
  settings.set("googleSignIn", gone ? null : { ...e, client: null });
});
