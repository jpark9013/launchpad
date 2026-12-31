import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { credentials } from "../templates/endpoint/api/[step].mjs";
import { deliver } from "../templates/endpoint/api/mail.mjs";
import { APP_DIR, endpoints } from "./config.ts";
import { repos, settings } from "./db.ts";
import { ApiError, sleep } from "./deploy/http.ts";
import * as vercel from "./deploy/vercel.ts";
import type { Endpoint, Repo } from "./types.ts";
import { vault } from "./vault.ts";

/**
 * "Continue with Google", "Continue with Discord" and email in every app with accounts. None of these
 * can be set up by program for each app, so the owner sets each up by hand, once, for a small endpoint
 * on their own Vercel (templates/endpoint), and all the apps go through that. Each part can be on
 * without the others.
 */
interface Kept { project: string; url: string; /** Google's client ID. */ client: string | null; discord?: string | null; /** The Gmail address. */ mail?: string | null }
export type Part = "client" | "discord" | "mail";
const VARS: Record<Part, [string, string]> = { client: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"], discord: ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET"], mail: ["MAIL_USER", "MAIL_PASS"] };
const PARTS = Object.keys(VARS) as Part[];
/** Under this name since it was only for Google. */
const kept = () => settings.get<Kept | null>("googleSignIn", null);
/** The apps' credentials are worked out from this at each Ship. The secrets themselves aren't kept here, only on Vercel. */
const KEY = "Google sign-in key";
const key = () => {
  if (!vault.has("provider", KEY)) vault.set("provider", KEY, randomBytes(32).toString("hex"));
  return vault.get("provider", KEY)!;
};
const credentialsFor = (origin: string) => credentials(origin, key());

/** A whole sign-in with no app behind it. */
const tryIt = (url: string, by: "google" | "discord") => `${url}/api/authorize?${new URLSearchParams({ client_id: credentialsFor(url).id, redirect_uri: `${url}/api/auth/callback/${by}` })}`;

const withAccounts = () => repos.all().filter((r) => r.template === "fullstack");
const says = (repo: Pick<Repo, "path">, file: string, word: string) => {
  const at = path.join(repo.path, file);
  return existsSync(at) && readFileSync(at, "utf8").includes(word);
};
/** Whether an app's code has a part. Apps made before it came with the template don't. */
const IN_CODE: Record<Part, (repo: Pick<Repo, "path">) => boolean> = {
  client: (r) => says(r, "lib/auth.ts", "SIGN_IN_URL"),
  discord: (r) => says(r, "lib/auth.ts", "SIGN_IN_WITH"),
  mail: (r) => says(r, "lib/mail.ts", "MAIL_URL"),
};
export const usesGoogle = IN_CODE.client, usesMail = IN_CODE.mail;

/** What an app online was given at its last Ship. Before Discord there was only one way it could be. */
const WAYS = { client: "google", discord: "discord" } as const;
function given(repo: Repo, part: Part) {
  const scope = `repo:${repo.id}` as const;
  if (!repo.vercelProjectId) return false;
  return part === "mail" ? vault.has(scope, "MAIL_ID") : vault.has(scope, "SIGN_IN_ID") && (vault.get(scope, "SIGN_IN_WITH") ?? "google").split(",").includes(WAYS[part]);
}
const having = (part: Part) => withAccounts().filter((r) => given(r, part)).map((r) => r.name);

export function endpoint(): Endpoint | null {
  const e = kept();
  if (!e) return null;
  const part = (p: Part) => ({ on: e[p] ?? null, apps: having(p), without: withAccounts().filter((r) => !IN_CODE[p](r)).map((r) => r.name) });
  return {
    callback: `${e.url}/api/callback`,
    google: { ...part("client"), tryIt: e.client && tryIt(e.url, "google") },
    discord: { ...part("discord"), tryIt: e.discord ? tryIt(e.url, "discord") : null },
    mail: part("mail"),
  };
}

const gets = (repo: Repo, part: Part) => Boolean(kept()?.[part]) && IN_CODE[part](repo) && (part === "mail" || !repo.passwordOnly);
/** Whether an app gets anything from here at its next Ship. */
export const getsEndpoint = (repo: Repo) => PARTS.some((p) => gets(repo, p));

/** What an app is given at Ship. It goes with the app's address, so it changes when that does. Null means take it away. */
export function endpointVars(repo: Repo, origin: string | null): Record<string, string | null> {
  const ways = origin ? (["client", "discord"] as const).filter((p) => gets(repo, p)) : [], mail = origin && gets(repo, "mail");
  const mine = (ways.length || mail) && credentialsFor(origin!), url = kept()?.url ?? null;
  const signIn = ways.length ? mine : null, post = mail ? mine : null;
  return {
    SIGN_IN_URL: signIn && url, SIGN_IN_ID: signIn && signIn.id, SIGN_IN_SECRET: signIn && signIn.secret,
    // An app that doesn't know this one has only Google.
    SIGN_IN_WITH: signIn && IN_CODE.discord(repo) ? ways.map((p) => WAYS[p]).join() : null,
    MAIL_URL: post && url, MAIL_ID: post && post.id, MAIL_SECRET: post && post.secret,
  } as Record<string, string | null>;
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
  const d = await vercel.upload(project, "sign-in", path.join(APP_DIR, "templates/endpoint"), ["api/[step].mjs", "api/mail.mjs"], null, null, signal);
  const r = await vercel.waitUntilLive((d.id ?? d.uid)!, () => {}, signal);
  if (!r.ok) throw new Error(`Vercel couldn't put the endpoint online: ${r.log.trim().slice(-300)}`);
  return r.aliases;
}

/** Google wants the address before it gives out a client, and Vercel may give out the address only with the first deploy. So that comes first. */
export const makeEndpoint = (name: string) => alone(async (signal) => {
  if (kept()) return;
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

/** Turns a part on for every app at once, or changes what it uses. It's done once the address, which can take a moment to follow the build, answers with it. */
async function turnOn(part: Part, values: [string, string], works: (url: string, signal: AbortSignal) => Promise<boolean>, signal: AbortSignal) {
  const e = kept()!;
  await vercel.setEnv(e.project, { [VARS[part][0]]: values[0], [VARS[part][1]]: values[1], SIGN_IN_KEY: key(), SIGN_IN_URL: e.url });
  await vercel.power(e.project, true).catch(() => {}); // it's paused if everything was turned off
  await deploy(e.project, signal);
  for (let i = 0; !(await works(e.url, signal).catch(() => false)); i++) {
    if (i === 20) throw new Error(`${e.url} is online but doesn't do this yet. Look at its page on Vercel, then save again.`);
    await sleep(2000, signal);
  }
  settings.set("googleSignIn", { ...e, [part]: values[0] });
}
const leadsTo = (by: "google" | "discord", client: string) => (url: string, signal: AbortSignal) => fetch(tryIt(url, by), { redirect: "manual", signal }).then((r) => Boolean(r.headers.get("location")?.includes(client)));
const ready = () => { const e = kept(); if (!e) throw new Error("Set up the endpoint first."); return e; };
const silent = (who: string) => () => Promise.reject(new Error(`${who} didn't answer. Try again in a minute.`));

export const setGoogleClient = (client: string, secret: string) => alone(async (signal) => {
  // Google looks at the client before the code, so a made-up code shows whether the client is right.
  const answer = await fetch(`${endpoints.google}/token`, { method: "POST", signal, body: new URLSearchParams({ grant_type: "authorization_code", code: "none", client_id: client, client_secret: secret, redirect_uri: `${ready().url}/api/callback` }) })
    .then((r) => r.json() as Promise<{ error?: string }>).catch(silent("Google"));
  if (answer.error === "invalid_client") throw new Error("Google doesn't know that client ID with that secret. Check that you copied all of both.");
  await turnOn("client", [client, secret], leadsTo("google", client), signal);
});

export const setDiscordClient = (client: string, secret: string) => alone(async (signal) => {
  ready();
  const r = await fetch(`${endpoints.discord}/oauth2/token`, { method: "POST", signal, body: new URLSearchParams({ grant_type: "client_credentials", scope: "identify", client_id: client, client_secret: secret }) }).catch(silent("Discord"));
  if (r.status === 400 || r.status === 401) throw new Error("Discord doesn't know that client ID with that secret. Check that you copied all of both.");
  await turnOn("discord", [client, secret], leadsTo("discord", client), signal);
});

/** Gmail is asked first, from here, so a wrong password shows before anything is put online. */
export const setMail = (address: string, password: string) => alone(async (signal) => {
  ready();
  await deliver({ user: address, pass: password }, endpoints.smtp).catch((e: Error & { code?: number }) => {
    throw new Error(e.code === 535 || e.code === 534 ? "Gmail didn't accept that address with that app password. Your usual password doesn't work here: it has to be an app password, made while signed in to this address." : `Couldn't reach Gmail: ${e.message}`);
  });
  await turnOn("mail", [address, password], (url, s) => fetch(`${url}/api/mail`, { signal: s }).then((r) => r.ok), signal);
});

/** One to the owner, all the way through the endpoint, as an app would send it. */
export async function tryMail() {
  const e = kept();
  if (!e?.mail) throw new Error("Email is off.");
  const { id, secret } = credentialsFor(e.url);
  const r = await fetch(`${e.url}/api/mail`, { method: "POST", headers: { "x-app": id, authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify({ to: e.mail, kind: "reminder", app: "Launchpad", what: "Your apps can send email now", link: `${e.url}/api/mail` }), signal: AbortSignal.timeout(30_000) }).catch(silent("The endpoint"));
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "The email couldn't be sent.");
}

/**
 * Turns a part off. The endpoint stays while another part is on, and is paused when none is. Once
 * it's paused, doing this again deletes it. Vercel gives the address of a deleted project to whoever
 * asks for it next, and they could sign in as anyone in an app that still trusts it. So that waits.
 */
export const turnOff = (part: Part) => alone(async (signal) => {
  const e = kept();
  if (!e) return;
  if (e[part]) {
    const others = PARTS.some((p) => p !== part && e[p]);
    const there = await (others ? Promise.resolve() : vercel.power(e.project, false)).then(() => true, missing);
    if (there) {
      // Or it would be back on with the next part that's turned on.
      for (const name of VARS[part]) await vercel.removeEnv(e.project, name);
      if (others) await deploy(e.project, signal);
      settings.set("googleSignIn", { ...e, [part]: null });
      return;
    }
  } else {
    if (PARTS.some((p) => e[p])) return;
    const left = [...new Set(PARTS.flatMap(having))];
    if (left.length) throw new Error(`Ship ${left.join(", ")} first. Until then ${left.length > 1 ? "they still trust" : "it still trusts"} that address.`);
    await vercel.deleteProject(e.project).catch(missing);
  }
  vault.delete("provider", KEY);
  settings.set("googleSignIn", null);
});
/** Already deleted there. */
const missing = (x: unknown) => { if (x instanceof ApiError && x.status === 404) return false; throw x; };
