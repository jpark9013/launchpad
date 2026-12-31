import { execFile, spawn } from "node:child_process";
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { DATA_DIR, endpoints } from "../config.ts";
import { settings } from "../db.ts";
import { killTree, OS } from "../platform.ts";
import { tool } from "../tools.ts";
import type { Deployment } from "../types.ts";
import { vault } from "../vault.ts";
import { api, ApiError } from "./http.ts";
import type { Recipe } from "./recipe.ts";

/**
 * Fly.io, for programs that have to keep running. Apps, secrets and machines go through its
 * Machines API; building and rolling out an image goes through its own tool, flyctl.
 */
export const flyToken = () => {
  const token = vault.get("provider", "Fly.io token");
  if (!token) throw new Error("Connect Fly.io in the Marketplace to run always-on programs.");
  return token;
};
/** Fly's newer tokens carry their own scheme as the first word. */
const authorization = (token: string) => (token.startsWith("FlyV1 ") ? token : `Bearer ${token}`);
const call = <T>(route: string, init: Parameters<typeof api>[3] = {}, token = flyToken()) =>
  api<T>("Fly.io", `${endpoints.fly}/v1${route}`, token, { ...init, headers: { authorization: authorization(token), ...init.headers } });

/* ---------- flyctl ---------- */

/** LAUNCHPAD_FLYCTL lets the tests stand in for Fly's tool. */
export const flyctl = async (): Promise<[string, ...string[]]> => (process.env.LAUNCHPAD_FLYCTL ? [process.execPath, process.env.LAUNCHPAD_FLYCTL] : tool("flyctl"));
export const LOGIN_DIR = path.join(DATA_DIR, "fly-login");
/** Its own settings folder, so nothing here touches the person's own flyctl sign-in. */
export function flyEnv(dir = path.join(DATA_DIR, "fly"), token?: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { CI: _, FLY_API_TOKEN: _a, FLY_ACCESS_TOKEN: _b, ...env } = process.env;
  return { ...env, FLY_CONFIG_DIR: dir, FLY_NO_UPDATE_CHECK: "1", NO_COLOR: "1", ...(token ? { FLY_API_TOKEN: token } : {}) };
}
const run = promisify(execFile);
async function ask(args: string[], env: NodeJS.ProcessEnv) {
  const [file, ...first] = await flyctl();
  try {
    return (await run(file, [...first, ...args], { env, timeout: 60_000, maxBuffer: 16e6, windowsHide: true })).stdout;
  } catch (e) {
    const text = String((e as { stderr?: string }).stderr || (e as Error).message).trim();
    throw Object.assign(new Error(`Fly.io: ${text.slice(-300)}`), { status: /\b401\b|unauthori[sz]ed|authenticated/i.test(text) ? 401 : undefined });
  }
}
/** The personal organization if there is one, else the first: its short name, then its full one. */
async function organization(env: NodeJS.ProcessEnv): Promise<[string, string]> {
  const all = Object.entries(JSON.parse(await ask(["orgs", "list", "--json"], env)) as Record<string, string>);
  const one = all.find(([slug]) => slug === "personal") ?? all[0];
  if (!one) throw new Error("That Fly.io account has no organization to put apps in.");
  return one;
}

export async function flyAccount(token: string) {
  const [slug, name] = await organization(flyEnv(undefined, token));
  await call(`/apps?org_slug=${encodeURIComponent(slug)}`, {}, token); // throws when the token can't be used
  settings.set("flyOrg", slug);
  return name;
}

/** After the browser sign-in: a token for one organization, good for a year, instead of the whole account's. */
export async function mintToken() {
  const env = flyEnv(LOGIN_DIR);
  try {
    const [slug] = await organization(env);
    const { token } = JSON.parse(await ask(["tokens", "create", "org", "--org", slug, "--name", "Launchpad", "--expiry", "8760h", "--json"], env)) as { token?: string };
    if (!token) throw new Error("Fly.io signed in but didn't hand over a token. Paste one instead.");
    return token.trim();
  } finally {
    rmSync(LOGIN_DIR, { recursive: true, force: true });
  }
}

/* ---------- Apps ---------- */

export const appExists = (app: string) =>
  call(`/apps/${encodeURIComponent(app)}`).then(() => true, (e) => {
    if (e instanceof ApiError && [401, 403, 404].includes(e.status)) return false;
    throw e;
  });

/** App names are shared by everyone on Fly.io, so a taken one gets a few random characters. */
export async function createApp(slug: string) {
  for (let i = 0; ; i++) {
    const name = i ? `${slug.slice(0, 40)}-${Math.random().toString(36).slice(2, 7)}` : slug;
    try {
      await call("/apps", { method: "POST", body: { name, org_slug: settings.get("flyOrg", "personal") } });
      return name;
    } catch (e) {
      if (i > 5 || !(e instanceof ApiError) || !/taken|already (exists|been)|in use/i.test(e.message)) throw plainly(e as Error);
    }
  }
}

/** They reach the program on the next deploy or start. */
export const setSecrets = async (app: string, values: Record<string, string | null>) => {
  if (Object.keys(values).length) await call(`/apps/${encodeURIComponent(app)}/secrets`, { method: "POST", body: { values } });
};

interface Machine { id: string; state: string; events?: { type: string; request?: { exit_event?: { requested_stop?: boolean; exit_code?: number; oom_killed?: boolean } } }[]; region: string; created_at: string; updated_at: string; config?: { image?: string; guest?: { cpu_kind?: string; cpus?: number; memory_mb?: number } } }
const machines = async (app: string) => (await call<Machine[]>(`/apps/${encodeURIComponent(app)}/machines`)).filter((m) => !["destroyed", "destroying", "replaced"].includes(m.state));

const STATE: Record<string, Deployment["state"]> = { started: "ready", stopped: "canceled", stopping: "canceled", suspended: "canceled", failed: "error" };
/** Stopped by itself, as opposed to by a person or for lack of visitors. */
const crashed = (m: Machine) => {
  const exit = m.state === "stopped" ? m.events?.find((e) => e.type === "exit")?.request?.exit_event : undefined;
  return Boolean(exit && !exit.requested_stop && (exit.exit_code || exit.oom_killed));
};
export const listMachines = async (app: string): Promise<Deployment[]> =>
  (await machines(app)).map((m) => ({
    id: m.id, source: "fly", state: crashed(m) ? "error" : (STATE[m.state] ?? "building"), environment: `Machine in ${m.region}`, url: null,
    inspect: `https://fly.io/apps/${app}/machines/${m.id}`, commit: null, createdAt: Date.parse(m.updated_at ?? m.created_at),
  }));

/** The image it runs right now. */
export const imageOf = async (app: string) => (await machines(app)).find((m) => m.config?.image)?.config!.image ?? null;

export async function power(app: string, on: boolean) {
  for (const m of await machines(app)) {
    const tell = (what: string) => call(`/apps/${encodeURIComponent(app)}/machines/${m.id}/${what}`, { method: "POST", body: {} });
    // Cordoning first: some apps are set up so that a visit starts a stopped machine again.
    if (!on) await tell("cordon").catch(() => {});
    await tell(on ? "start" : "stop");
    if (on) await tell("uncordon").catch(() => {});
  }
}
export async function restart(app: string) {
  for (const m of await machines(app)) await call(`/apps/${encodeURIComponent(app)}/machines/${m.id}/${m.state === "started" ? "restart" : "start"}`, { method: "POST", body: {} });
}
export const deleteApp = (app: string) => call(`/apps/${encodeURIComponent(app)}?force=true`, { method: "DELETE" });

/** Dollars a month while running, from Fly's prices of December 2026 for shared processors. Null for other sizes. */
export async function monthlyCost(app: string): Promise<number | null> {
  let total = 0;
  for (const { config } of await machines(app)) {
    const g = config?.guest;
    if (!g || g.cpu_kind !== "shared" || g.cpus !== 1 || !g.memory_mb) return null;
    total += 2.19 + ((g.memory_mb - 256) / 1024) * 6;
  }
  return total;
}

export const logs = (app: string) => ask(["logs", "--app", app, "--no-tail"], flyEnv(undefined, flyToken()));

/* ---------- Deploying ---------- */

/** A copy holding only the files git tracks, so nothing local can end up in the image. */
export function exportFiles(root: string, files: string[], recipe: Recipe) {
  const dir = mkdtempSync(path.join(DATA_DIR, "deploy-"));
  for (const f of files) {
    if (!lstatSync(path.join(root, f), { throwIfNoEntry: false })?.isFile()) continue;
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    copyFileSync(path.join(root, f), path.join(dir, f));
  }
  for (const [name, text] of Object.entries(recipe.files)) writeFileSync(path.join(dir, name), text);
  return dir;
}

/** With an image, that one goes online again and nothing is built. */
export async function deploy(app: string, dir: string, onLog: (s: string) => void, signal: AbortSignal, image?: string): Promise<{ ok: boolean; log: string }> {
  const [file, ...first] = await flyctl();
  signal.throwIfAborted();
  const child = spawn(file, [...first, "deploy", ".", "--app", app, "--config", "fly.toml", "--remote-only", "--ha=false", "--yes", ...(image ? ["--image", image] : [])], { cwd: dir, env: flyEnv(undefined, flyToken()), detached: OS !== "windows", stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let log = "";
  const take = (d: Buffer) => {
    const s = d.toString();
    log = (log + s).slice(-60_000);
    onLog(s);
  };
  child.stdout.on("data", take);
  child.stderr.on("data", take);
  const stop = () => killTree(child);
  signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, 20 * 60_000);
  const code = await new Promise<number | null>((resolve, reject) => (child.on("error", reject), child.on("close", resolve))).finally(() => (clearTimeout(timer), signal.removeEventListener("abort", stop)));
  signal.throwIfAborted();
  if (code === null) throw new Error("Fly.io took more than 20 minutes, so I stopped waiting. Check the app on Fly.io.");
  if (code !== 0) {
    // Only flyctl's own errors: the app's build output may well mention billing.
    const errors = (log.match(/^Error.*$/gim) ?? []).join("\n");
    const account = plainly(new Error(errors));
    if (account.message !== errors) throw account; // nothing in the code can fix these
  }
  return { ok: code === 0, log };
}

/** Problems with the account rather than the app, in plain words. */
function plainly(e: Error) {
  if (/payment|credit card|billing|trial (has )?(ended|expired)|past due/i.test(e.message)) return new Error("Fly.io needs a payment card before it will run this. Add one at https://fly.io/dashboard/personal/billing, then press Ship. Its free plan covers the first $5 each month.");
  if (/machine(s)? limit|limited to \d+ machines/i.test(e.message)) return new Error("Your Fly.io plan is at its limit of machines. Stop or delete one at https://fly.io/dashboard, then press Ship.");
  if (/\bunauthorized\b|token validation|must be authenticated/i.test(e.message)) return new Error("Fly.io didn't accept the saved sign-in. Connect it again in the Marketplace, then press Ship.");
  return e;
}

/** The app an imported repo already deploys to, if its fly.toml names one. */
export const namedApp = (root: string) => {
  try {
    return /^\s*app\s*=\s*["']([a-z0-9-]+)["']/m.exec(readFileSync(path.join(root, "fly.toml"), "utf8"))?.[1] ?? null;
  } catch {
    return null;
  }
};
