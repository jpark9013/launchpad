import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { install, type Installation, type Ready } from "../desktop/update.mjs";
import { APP_DIR, DATA_DIR, WEB } from "./config.ts";
import { settings } from "./db.ts";
import { gh, git, githubAccount, isRepo, parseGithub, remoteOf } from "./git.ts";
import { newer } from "./platform.ts";
import { npmCli } from "./tools.ts";
import type { UpdateState } from "./types.ts";

/** Keeps Launchpad itself up to date: the installed app from its releases, a source checkout from git. */
const run = promisify(execFile);
const HOME = path.join(DATA_DIR, "updates");
/** A look is one small request, and a release made outside this copy has no other way to be noticed. */
const EVERY = 10 * 60_000;
const pkg = JSON.parse(readFileSync(path.join(APP_DIR, "package.json"), "utf8")) as { version: string; repository: { url: string } };
/** Where Launchpad's own code lives. */
export const SOURCE = parseGithub(pkg.repository.url)!;
/** Set by the desktop app. Without it this is a source checkout, or the app's own code being worked on. */
const here = process.env.LAUNCHPAD_INSTALLED ? (JSON.parse(process.env.LAUNCHPAD_INSTALLED) as Installation) : null;
const SUFFIX = { mac: ".dmg", windows: ".exe", appimage: ".AppImage", deb: ".deb" };

/** Different after every start, so an open page knows to load the new screens. */
const BUILD = String(Date.now());

interface Asset { id: number; name: string; size: number; digest: string | null }
interface Release { tag_name: string; html_url: string; draft: boolean; prerelease: boolean; assets: Asset[] }

let state: UpdateState = { stage: "none" };
let checkedAt = 0;
let soon = 0;
/** One was just set going, so it's looked for every minute for a while. */
export const expectRelease = () => void (soon = Date.now() + 45 * 60_000);
let working: Promise<void> | null = null;
let found: { version: string; asset: Asset; tag: string } | null = null;
let ready: Ready | null = null;

const automatic = () => settings.get("autoUpdate", true);
const tried = path.join(HOME, "tried");
/** The version a restart should have brought, if this still isn't it. */
const failedOn = existsSync(tried) ? readFileSync(tried, "utf8").trim() : null;
if (here && failedOn && !newer(failedOn, pkg.version)) {
  try {
    rmSync(HOME, { recursive: true, force: true });
  } catch {
    // Windows may still be finishing with the installer. The next download clears it.
  }
}

/** The state right now. Also starts a look for something newer when the last one is a while ago. */
export function updates(now = false) {
  if (!WEB && !working && (now || Date.now() - checkedAt > (Date.now() < soon ? 60_000 : EVERY))) {
    checkedAt = Date.now();
    working = (here ? look(now) : lookInGit()).catch((e: Error) => void (state = { stage: "problem", problem: e.message })).finally(() => (working = null));
  }
  if (state.stage === "downloading" && found) state = { ...state, percent: Math.min(99, Math.floor((sizeOf(path.join(HOME, found.version, found.asset.name)) / found.asset.size) * 100)) };
  return { version: pkg.version, build: BUILD, automatic: automatic(), checked: working ? null : checkedAt || null, update: state };
}
export const settled = () => working;
const sizeOf = (f: string) => statSync(f, { throwIfNoEntry: false })?.size ?? 0;

async function look(asked: boolean) {
  if (!(await githubAccount())) return void (state = { stage: "problem", problem: "Connect GitHub in Settings to get updates." });
  // Each system's file is added when it's ready, so only a release that has the one for this copy counts.
  const releases = JSON.parse(await gh(["api", `repos/${SOURCE}/releases?per_page=20`])) as Release[];
  const mine = (r: Release) => r.assets.find((a) => a.name.endsWith(SUFFIX[here!.kind]));
  const latest = releases.filter((r) => !r.draft && !r.prerelease && mine(r) && newer(r.tag_name.replace(/^v/, ""), pkg.version)).sort((a, b) => (newer(a.tag_name.slice(1), b.tag_name.slice(1)) ? -1 : 1))[0];
  if (!latest) return void ((found = ready = null), (state = { stage: "none" }));
  const version = latest.tag_name.replace(/^v/, "");
  if (ready?.version === version) return;
  found = { version, asset: mine(latest)!, tag: latest.tag_name };
  const about = { version, url: latest.html_url };
  if (here!.problem) return void (state = { stage: "available", ...about, problem: here!.problem });
  // Not again and again by itself: something here is in its way.
  if (failedOn === version && !asked) return void (state = { stage: "available", ...about, problem: `Version ${version} didn't install last time.` });
  state = { stage: "available", ...about };
  // Someone who asked wants it, whatever happens by itself.
  if (asked || automatic()) await download();
}

async function download() {
  const { version, asset, tag } = found!;
  const about = { version, url: (state as { url: string }).url };
  const dir = path.join(HOME, version);
  const file = path.join(dir, asset.name);
  const sha = /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? "")?.[1];
  if (!sha) throw new Error("GitHub gave no checksum for the update, so I didn't use it.");
  mkdirSync(dir, { recursive: true });
  // Older downloads are hundreds of megabytes each.
  for (const other of readdirSync(HOME)) if (other !== version && other !== "tried") rmSync(path.join(HOME, other), { recursive: true, force: true });
  if (sizeOf(file) !== asset.size || (await digest(file)) !== sha) {
    state = { stage: "downloading", ...about, percent: 0 };
    rmSync(file, { force: true });
    await gh(["release", "download", tag, "--repo", SOURCE, "--pattern", asset.name, "--dir", dir, "--clobber"], 60 * 60_000);
    if ((await digest(file)) !== sha) {
      rmSync(file, { force: true });
      throw new Error("The update didn't download properly. Check again to retry.");
    }
  }
  ready = { version, file: here!.kind === "mac" ? await unpack(file, version) : file };
  if (here!.kind === "appimage") chmodSync(file, 0o755);
  state = { stage: "ready", ...about };
}
async function digest(file: string) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

/** The app out of a disk image, checked to be whole and to be the version it was announced as. */
async function unpack(dmg: string, version: string) {
  const dir = path.dirname(dmg);
  const [mount, app] = [path.join(dir, "image"), path.join(dir, "Launchpad.app")];
  mkdirSync(mount, { recursive: true });
  rmSync(app, { recursive: true, force: true });
  await run("/usr/bin/hdiutil", ["attach", dmg, "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount]);
  try {
    await run("/usr/bin/ditto", [path.join(mount, "Launchpad.app"), app]);
  } finally {
    await run("/usr/bin/hdiutil", ["detach", mount, "-force"]).catch(() => {});
  }
  await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]).catch((e: { stderr?: string; message: string }) => {
    console.error("The update's signature check failed:", e.stderr || e.message);
    throw new Error("The update is damaged, so I didn't use it.");
  });
  const { stdout } = await run("/usr/bin/plutil", ["-extract", "CFBundleShortVersionString", "raw", path.join(app, "Contents/Info.plist")]);
  if (stdout.trim() !== version) throw new Error(`The update says it's ${stdout.trim()} instead of ${version}, so I didn't use it.`);
  return app;
}

/** The button: whatever is left to do, then a restart. The caller closes Launchpad when a source checkout says so. */
export async function update(): Promise<"restart" | "leaving"> {
  await working;
  if (here) {
    if (here.problem) throw new Error(here.problem);
    if (!found) throw new Error("This is the newest version.");
    if (!ready) {
      working = download().catch((e: Error) => void (state = { stage: "problem", problem: e.message })).finally(() => (working = null));
      await working;
    }
    if (!ready) throw new Error((state as { problem?: string }).problem ?? "The update isn't ready.");
    return "leaving";
  }
  await fromGit();
  return "restart";
}
/** The helper waits for the window process, which exits once this server is down. */
export async function installOnQuit(reopen: boolean) {
  if (here?.kind === "mac" && !here.problem && ready && (reopen || automatic())) await install(here, ready, DATA_DIR, reopen, process.ppid);
}

/** The window couldn't install it, or the person chose to go on working. */
export const updateProblem = (problem: string) => void (state = { ...(state as { version: string; url: string }), stage: "ready", problem });

/* ---------- A source checkout ---------- */

/** Commits to bring in, or null when this isn't a plain copy of the main branch. */
async function behind() {
  if (process.env.LAUNCHPAD_DESKTOP || !isRepo(APP_DIR) || (await remoteOf(APP_DIR)) !== SOURCE) return null;
  if ((await git(APP_DIR, ["branch", "--show-current"])).trim() !== "main") return null;
  await git(APP_DIR, ["fetch", "--quiet", "origin", "main"]);
  return Number(await git(APP_DIR, ["rev-list", "--count", "HEAD..origin/main"]));
}
async function lookInGit() {
  const n = await behind().catch(() => null);
  if (!n) return void (state = { stage: "none" });
  const tag = (await git(APP_DIR, ["ls-remote", "--tags", "--refs", "origin", "v*"]).catch(() => "")).match(/v\d+\.\d+\.\d+$/gm)?.map((t) => t.slice(1)).sort((a, b) => (newer(a, b) ? 1 : -1)).at(-1);
  state = { stage: "available", version: tag ?? "", url: `https://github.com/${SOURCE}/releases` };
}
async function fromGit() {
  if (!(await behind())) throw new Error("There's nothing newer, or this folder isn't on the main branch.");
  if ((await git(APP_DIR, ["status", "--porcelain", "--untracked-files=no"])).trim()) throw new Error("Launchpad's own folder has changes that aren't committed, so I left it alone.");
  const before = (await git(APP_DIR, ["rev-parse", "HEAD"])).trim();
  await git(APP_DIR, ["merge", "--ff-only", "origin/main"]).catch(() => {
    throw new Error("Launchpad's own folder has commits that aren't on GitHub, so I left it alone.");
  });
  const [node, npm] = npmCli();
  const npmRun = (...args: string[]) => run(node, [npm, ...args], { cwd: APP_DIR, timeout: 600_000, maxBuffer: 32e6 });
  try {
    await npmRun("ci", "--no-audit", "--no-fund");
    await npmRun("run", "build");
  } catch (e) {
    await git(APP_DIR, ["reset", "--keep", before]);
    await npmRun("ci", "--no-audit", "--no-fund").then(() => npmRun("run", "build")).catch(() => {});
    throw new Error(`The new version didn't build, so I went back: ${String((e as { stderr?: string }).stderr || (e as Error).message).trim().slice(-300)}`);
  }
}
