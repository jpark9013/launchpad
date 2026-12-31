import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { DATA_DIR } from "./config.ts";

const HOMES = path.join(DATA_DIR, "homes");
const TRASH = path.join(DATA_DIR, "discarded-cache");
const stat = (file: string) => lstatSync(file, { throwIfNoEntry: false });

/** Sandbox homes can contain links. Never descend through one, and move old folders
 * out of reach before deleting them so a new run can start using the same name. */
export async function cleanHomes(idle: () => boolean, budgetKiB = 512 * 1024) {
  if (!idle() || !stat(HOMES)?.isDirectory()) return;
  mkdirSync(TRASH, { recursive: true, mode: 0o700 });
  if (!stat(TRASH)?.isDirectory()) return;
  const discard = (file: string) => renameSync(file, path.join(TRASH, randomUUID()));
  const caches: { dir: string; at: number }[] = [];
  for (const entry of readdirSync(HOMES, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const home = path.join(HOMES, entry.name);
    const tmp = path.join(home, "tmp");
    if (stat(tmp)) discard(tmp);
    const dir = path.join(home, ".npm");
    const info = stat(dir);
    if (info?.isDirectory()) caches.push({ dir, at: stat(path.join(dir, "_logs"))?.mtimeMs ?? info.mtimeMs });
  }
  try {
    if (!caches.length) return;
    // du counts disk blocks without following symlinks or blocking the server with thousands of stats.
    caches.sort((a, b) => b.at - a.at);
    const { stdout } = await promisify(execFile)("/usr/bin/du", ["-sk", ...caches.map((c) => c.dir)], { timeout: 30_000 });
    const sizes = new Map(stdout.trimEnd().split("\n").map((line) => {
      const tab = line.indexOf("\t");
      return [line.slice(tab + 1), Number(line.slice(0, tab))] as const;
    }));
    if (!idle()) return;
    for (const { dir } of caches) {
      const size = sizes.get(dir);
      if (!size || !stat(path.dirname(dir))?.isDirectory() || !stat(dir)?.isDirectory()) continue;
      if (size > budgetKiB) discard(dir);
      else budgetKiB -= size;
    }
  } finally {
    for (const entry of readdirSync(TRASH)) await rm(path.join(TRASH, entry), { recursive: true, force: true, maxRetries: 2 });
  }
}

let cleaning = false, again = false;
/** A team and its previews use the same temp folder until the last job finishes. */
export async function sweepHomes(idle: () => boolean) {
  if (process.platform !== "darwin" || !idle()) return;
  if (cleaning) { again = true; return; }
  cleaning = true;
  try {
    do {
      again = false;
      await cleanHomes(idle);
    } while (again);
  } catch {
    // A busy or disappearing cache can wait until the next run.
  } finally {
    cleaning = false;
  }
}
