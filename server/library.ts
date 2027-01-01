import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import { promisify } from "node:util";
import { APP_DIR, DATA_DIR } from "./config.ts";
import { repos } from "./db.ts";
import { DROP, dropIn } from "./files.ts";
import { trackedAndNew } from "./git.ts";
import { ownerAi } from "./guardrail.ts";
import { redact, scanFiles } from "./scan.ts";
import type { Piece, Repo } from "./types.ts";

/**
 * Code the apps share. The library is a folder of pieces, each with a piece.json. An app gets its
 * own copy of a piece in common/<name>, so it builds anywhere without a private package or a token.
 *
 * Launchpad keeps the copies in step: before a model changes an app, pieces the app hasn't altered
 * are brought up to date, and the app's own check then runs against them. Afterwards, pieces the
 * model wrote or improved go back to the library. Other apps get those with their next change, never
 * by themselves, so one app's change can't break another that's online.
 */
export const LIBRARY = path.join(DATA_DIR, "library");
const SEED = path.join(APP_DIR, "library");
const PAST = path.join(LIBRARY, "past.json");
/** Which of those came with Launchpad and not from an app. */
const SHIPPED = path.join(LIBRARY, "shipped.json");
const ABOUT = "piece.json";
const NAME = /^[a-z][a-z0-9-]{1,39}$/;
/** Where models find the library while they work. Emptied with the attachments. */
export const SHELF = `${DROP}/library`;
const run = promisify(execFile);

interface About { about: string; exports: string[]; packages: Record<string, string> }

/** Every file under a folder, sorted. Null if there's anything but plain files and folders. */
function listing(dir: string): string[] | null {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (e.isDirectory()) continue;
    if (!e.isFile()) return null;
    out.push(path.relative(dir, path.join(e.parentPath, e.name)).replaceAll("\\", "/"));
  }
  return out.sort();
}
function hashOf(dir: string): string | null {
  const files = listing(dir);
  if (!files) return null;
  const h = createHash("sha256");
  // Git may change line endings on Windows, which isn't a change to the piece.
  for (const f of files) h.update(`${f}\0`).update(readFileSync(path.join(dir, f), "latin1").replaceAll("\r\n", "\n"), "latin1").update("\0");
  return h.digest("hex");
}
function aboutOf(dir: string): About | null {
  try {
    const a = JSON.parse(readFileSync(path.join(dir, ABOUT), "utf8")) as Partial<About>;
    const short = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/[\s<>]+/g, " ").trim().slice(0, max) : "");
    const about = short(a.about, 240);
    return about ? { about, exports: [a.exports ?? []].flat().map((e) => short(e, 120)).filter(Boolean).slice(0, 20), packages: Object.fromEntries(Object.entries(a.packages ?? {}).map(([k, v]) => [short(k, 80), short(v, 40)]).slice(0, 20)) } : null;
  } catch {
    return null;
  }
}

type Hashes = Record<string, string[]>;
const hashesIn = (file: string): Hashes | null => {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Hashes;
  } catch {
    return null;
  }
};
const past = () => hashesIn(PAST) ?? {};
const commit = async (message: string) => {
  const git = (...args: string[]) => run("git", ["-c", "user.name=Launchpad", "-c", "user.email=launchpad@localhost", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], { cwd: LIBRARY });
  if (!existsSync(path.join(LIBRARY, ".git"))) await git("init", "-q");
  await git("add", "-A");
  await git("commit", "-qm", message);
};
/** Swaps a whole folder in, so nobody ever reads half of a piece. */
function replaceDir(from: string, to: string) {
  const part = `${to}.part`;
  rmSync(part, { recursive: true, force: true });
  mkdirSync(path.dirname(to), { recursive: true });
  cpSync(from, part, { recursive: true });
  rmSync(to, { recursive: true, force: true });
  renameSync(part, to);
}
function store(name: string, from: string) {
  const all = past();
  all[name] = [...new Set([...(all[name] ?? []), hashOf(from)!])];
  replaceDir(from, path.join(LIBRARY, name));
  writeFileSync(PAST, `${JSON.stringify(all, null, 1)}\n`);
}

/**
 * The pieces Launchpad comes with, for anyone who doesn't have them yet, and the newer version of
 * one that no app has improved and nobody has changed or deleted. The older one stays in the history.
 */
async function open() {
  mkdirSync(LIBRARY, { recursive: true, mode: 0o700 });
  const known = past(), before = hashesIn(SHIPPED);
  // Until this was written down, a piece that only ever had one version is taken to be Launchpad's.
  const shipped = before ?? Object.fromEntries(Object.entries(known).filter(([, h]) => h.length === 1));
  const added: string[] = [], newer: string[] = [];
  for (const n of existsSync(SEED) ? readdirSync(SEED).filter((n) => NAME.test(n)) : []) {
    const [from, to] = [path.join(SEED, n), path.join(LIBRARY, n)], ours = hashOf(from)!;
    if (shipped[n]?.includes(ours)) continue;
    if (!known[n]) added.push(n);
    else if (!known[n].includes(ours)) {
      const now = existsSync(to) ? hashOf(to) : null;
      if (!now || !known[n].includes(now) || !known[n].every((h) => shipped[n]?.includes(h))) continue;
      newer.push(n);
    }
    if (!known[n]?.includes(ours)) store(n, from);
    shipped[n] = [...(shipped[n] ?? []), ours];
  }
  if (!before || added.length || newer.length) writeFileSync(SHIPPED, `${JSON.stringify(shipped, null, 1)}\n`);
  const what = [added.length && `Add ${added.join(", ")}`, newer.length && `Update ${newer.join(", ")} from Launchpad`].filter(Boolean).join(". ");
  if (what) await commit(what).catch(() => {}); // the history is a convenience
}
const names = () => (existsSync(LIBRARY) ? readdirSync(LIBRARY).filter((n) => NAME.test(n) && existsSync(path.join(LIBRARY, n, ABOUT))).sort() : []);

/** A repo's own copies: folders called common/<name> with a piece.json, wherever its source is. */
async function copies(root: string): Promise<{ name: string; dir: string; at: string }[]> {
  return (await trackedAndNew(root)).flatMap((f) => {
    const m = /^(?:(?:.*\/)?common\/([^/]+))\/piece\.json$/.exec(f);
    const at = path.posix.dirname(f);
    // A link could lead anywhere, so it isn't a piece.
    return m && NAME.test(m[1]) && lstatSync(path.join(root, at), { throwIfNoEntry: false })?.isDirectory() ? [{ name: m[1], at, dir: path.join(root, at) }] : [];
  });
}

export async function pieces(): Promise<Piece[]> {
  await open();
  const apps = await Promise.all(repos.all().filter((r) => !r.self).map(async (r) => ({ name: r.name, has: (await copies(r.path).catch(() => [])).map((c) => c.name) })));
  return names().flatMap((name) => {
    const a = aboutOf(path.join(LIBRARY, name));
    return a ? [{ name, about: a.about, usedBy: apps.filter((x) => x.has.includes(name)).map((x) => x.name) }] : [];
  });
}

/** What the library looked like when a run began, to notice if another run changed a piece meanwhile. */
export type Began = Map<string, string | null>;

/** Puts the library within the model's reach, and brings the app's unaltered copies up to date. */
export async function takeOut(repo: Repo): Promise<{ began: Began; updated: string[] }> {
  await open();
  const began: Began = new Map(names().map((n) => [n, hashOf(path.join(LIBRARY, n))]));
  const updated: string[] = [];
  const old = past();
  for (const c of await copies(repo.path)) {
    const [mine, latest] = [hashOf(c.dir), began.get(c.name)];
    if (!latest || !mine || mine === latest || !old[c.name]?.includes(mine)) continue;
    replaceDir(path.join(LIBRARY, c.name), c.dir);
    updated.push(c.name);
  }
  return { began, updated };
}
/** A copy to read from. The folder is one git ignores; see placeFiles. */
export function shelve(root: string) {
  const to = path.join(dropIn(root), path.basename(SHELF));
  rmSync(to, { recursive: true, force: true });
  for (const n of names()) cpSync(path.join(LIBRARY, n), path.join(to, n), { recursive: true });
}

/** Why a piece can't be shared, or null. */
function problem(repo: Repo, c: { name: string; at: string; dir: string }): string | null {
  const files = listing(c.dir);
  if (!files) return "it contains a link";
  const about = aboutOf(c.dir);
  if (!about) return "its piece.json doesn't say what it does";
  if (files.length > 40 || files.reduce((n, f) => n + lstatSync(path.join(c.dir, f)).size, 0) > 400_000) return "it's too big";
  const full = files.map((f) => `${c.at}/${f}`);
  if (scanFiles(repo.path, full).length) return "it contains something that looks like a secret";
  if (ownerAi(repo.path, full, true).length) return "it reaches an AI account by itself";
  for (const f of files) {
    if (!/\.[cm]?[jt]sx?$/.test(f)) continue;
    const text = readFileSync(path.join(c.dir, f), "utf8");
    for (const [, from] of text.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*["']([^"']+)["']/g)) {
      const inside = from.startsWith(".") ? !path.posix.normalize(path.posix.join(c.name, path.posix.dirname(f), from)).startsWith("..") : !/^[@~#]?\//.test(from);
      if (!inside) return `${f} needs ${from}, which is only in this app`;
      const name = from.split("/").slice(0, from.startsWith("@") ? 2 : 1).join("/");
      if (!from.startsWith(".") && !isBuiltin(from) && !(name in about.packages)) return `${f} needs ${name}, which its piece.json doesn't list`;
    }
  }
  return null;
}

/** Takes in the pieces this run wrote or improved. Copies it didn't touch are left alone, whatever is in them. */
export async function putBack(repo: Repo, changed: string[], began: Began): Promise<{ saved: string[]; refused: string[] }> {
  const saved: string[] = [];
  const refused: string[] = [];
  const old = past();
  for (const c of await copies(repo.path)) {
    if (!changed.some((f) => f.startsWith(`${c.at}/`)) || saved.includes(c.name)) continue;
    const mine = hashOf(c.dir);
    const here = path.join(LIBRARY, c.name);
    const latest = existsSync(here) ? hashOf(here) : null;
    if (mine && (mine === latest || old[c.name]?.includes(mine))) continue;
    const why = latest !== (began.get(c.name) ?? null) ? "another app changed it at the same time" : problem(repo, c);
    if (why) refused.push(`${c.name}, because ${why}`);
    else (store(c.name, c.dir), saved.push(c.name));
  }
  if (saved.length) await commit(`${saved.join(", ")} from ${repo.name}`).catch(() => {});
  return { saved, refused };
}

/** What a model is told about it. */
export function catalogue(): string {
  const list = names().flatMap((n) => {
    const a = aboutOf(path.join(LIBRARY, n));
    const needs = a && Object.entries(a.packages).map(([k, v]) => `${k}@${v}`).join(", ");
    return a ? [`- ${n}: ${a.about}${a.exports.length ? ` Exports ${a.exports.join(", ")}.` : ""}${needs ? ` Needs ${needs}.` : ""}`] : [];
  });
  return `The person's apps share a common library, so the same thing isn't written twice.
Before writing anything general, look for it in the app's own files and here, and use a piece wherever one fits:
${redact(list.join("\n")).slice(0, 12_000) || "- Nothing yet."}
To use a piece, copy its folder from ${SHELF}/<name> into common/<name> beside the app's other source (src/common/<name> where the source is in src), import it from there, and add any package it needs. Never import from ${DROP} itself.
When nothing fits, prefer an established, maintained package to writing the logic by hand, wrapped in a small piece if other apps would use it the same way. Put any new code another app would plausibly need, such as a component, hook, helper or integration, in common/<name> from the start, with a piece.json: {"about": "one sentence on what it does", "exports": ["useThing(id): Thing"], "packages": {"name": "version range"}}, naming every package it imports. It has to stand alone: import only packages, its own files and other pieces by relative path, take what's particular to an app (names, colours, wording, class names) as props or arguments, and hold no secrets. When you improve a piece the app already has, change it in common/<name> and keep what it exports working, because other apps use it. Launchpad carries both back to the library.
Don't move existing code there or reshape the app around the library unless asked, and leave anything particular to this app out of it.`;
}
