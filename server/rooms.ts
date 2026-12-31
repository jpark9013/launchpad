import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { credentials } from "../library/rooms/ticket.ts";
import { APP_DIR, endpoints } from "./config.ts";
import { repos, settings } from "./db.ts";
import * as fly from "./deploy/fly.ts";
import { ApiError, sleep } from "./deploy/http.ts";
import { nearestRegion } from "./deploy/recipe.ts";
import type { Repo, Rooms } from "./types.ts";
import { vault } from "./vault.ts";

/** One small server on the owner's Fly.io (templates/rooms) for the live rooms of all their apps. It stops when nobody is in one. */
interface Kept { app: string; url: string; /** What was put online, to notice when Launchpad brings a newer one. */ made: string }
const kept = () => settings.get<Kept | null>("rooms", null);
const KEY = "Live rooms key";
const OWN = ["main.ts", "package.json", "package-lock.json", "Dockerfile"], SHARED = ["hub.ts", "ticket.ts"];

/** What goes online: the relay is the same one that apps use locally. */
export const roomFiles = () => {
  const text = (...p: string[]) => readFileSync(path.join(APP_DIR, ...p), "utf8");
  return { "fly.toml": text("templates/rooms/fly.toml").replaceAll("__REGION__", nearestRegion()), ...Object.fromEntries(SHARED.map((f) => [f, text("library/rooms", f)])), ...Object.fromEntries(OWN.map((f) => [f, text("templates/rooms", f)])) };
};
const madeOf = () => { const { "fly.toml": _, ...files } = roomFiles(); return createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 16); };

export const usesRooms = (repo: Pick<Repo, "path">) => existsSync(path.join(repo.path, "common/rooms/server.ts"));
export function rooms(): Rooms {
  const e = kept(), apps = repos.all().filter((r) => r.vercelProjectId && usesRooms(r)), has = (r: Repo) => vault.has(`repo:${r.id}`, "ROOMS_ID");
  return { on: e?.app ?? null, old: Boolean(e && e.made !== madeOf()), apps: apps.filter(has).map((r) => r.name), without: apps.filter((r) => !has(r)).map((r) => r.name) };
}
/** What an app is given at Ship. Null means take it away. */
export function roomVars(repo: Repo): Record<string, string | null> {
  const e = usesRooms(repo) ? kept() : null, key = e && vault.get("provider", KEY), mine = key ? credentials(repo.id, key) : null;
  return { ROOMS_URL: mine && e!.url, ROOMS_ID: mine && mine.id, ROOMS_SECRET: mine && mine.secret };
}

let working = false;
/** Sets it up, or brings it up to date. Rooms that are open then are interrupted for a few seconds. */
export async function makeRooms() {
  if (working) throw new Error("The room server is still being changed. Give it a minute.");
  working = true;
  const signal = AbortSignal.timeout(10 * 60_000), before = kept();
  let app = before?.app;
  try {
    fly.flyToken();
    if (!vault.has("provider", KEY)) vault.set("provider", KEY, randomBytes(32).toString("hex"));
    app ??= await fly.createApp("live-rooms");
    await fly.setSecrets(app, { ROOMS_KEY: vault.get("provider", KEY)! });
    const dir = fly.exportFiles("", [], { files: roomFiles(), web: true });
    try {
      const r = await fly.deploy(app, dir, () => {}, signal);
      if (!r.ok) throw new Error(`Fly.io couldn't put the room server online: ${r.log.trim().slice(-300)}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const host = endpoints.flyHost(app), http = endpoints.liveScheme;
    for (let i = 0; !(await fetch(`${http}://${host}/health`, { signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false)); i++) {
      if (i === 40) throw new Error("The room server is online but doesn't answer yet. Try again in a few minutes.");
      await sleep(3000, signal);
    }
    settings.set("rooms", { app, url: `${http === "https" ? "wss" : "ws"}://${host}`, made: madeOf() });
  } catch (e) {
    if (!before && app) await fly.deleteApp(app).catch(() => {}); // nothing uses it yet
    throw signal.aborted ? new Error("Fly.io is taking unusually long. Try again in a few minutes.") : e;
  } finally {
    working = false;
  }
}
export async function deleteRooms() {
  const e = kept();
  if (!e) return;
  if (working) throw new Error("The room server is still being changed. Give it a minute.");
  await fly.deleteApp(e.app).catch((x) => { if (!(x instanceof ApiError && x.status === 404)) throw x; });
  vault.delete("provider", KEY);
  settings.set("rooms", null);
}
