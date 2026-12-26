import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { DATA_DIR } from "./config.ts";
import { repos, settings } from "./db.ts";
import { author, gh, git, githubAccount, pushTo } from "./git.ts";
import type { Repo } from "./types.ts";

/**
 * Looks at live apps while this computer is off: a private repo with a workflow that GitHub runs
 * on a schedule. It holds the apps' names and addresses and nothing else, no keys, so it can find
 * a problem and tell the person, and Launchpad fixes it once it's open.
 */
interface Cloud { on: boolean; repo: string; sent: string; seen: number[]; at?: number; problem?: string }
const NAME = "launchpad-watch";
const ABOUT = "Looks at your live apps while Launchpad is closed";
const get = () => settings.get<Cloud | null>("cloud", null);
const set = (p: Partial<Cloud>) => settings.set("cloud", { ...get(), ...p });

const watched = () => repos.all().filter((r) => r.liveUrl && !r.paused?.length && (r.flyApp || r.vercelProjectId)).map((r) => ({ id: r.id, name: r.name, url: r.liveUrl! })).sort((a, b) => a.id.localeCompare(b.id));

/** Everything the repo holds. */
export function cloudFiles(apps = watched()): Record<string, string> {
  const here = import.meta.dirname;
  const read = (f: string) => readFileSync(path.join(here, f), "utf8");
  const { version, resolved, integrity } = JSON.parse(read("watch/browser.json")) as Record<string, string>;
  const root = { name: NAME, private: true, dependencies: { "playwright-core": version } };
  return {
    ".github/workflows/watch.yml": read("watch/watch.yml"),
    "watch.mjs": read("watch/watch.mjs"),
    "tryout.mjs": stripTypeScriptTypes(read("tryout.ts")),
    "apps.json": `${JSON.stringify(apps, null, 2)}\n`,
    "package.json": `${JSON.stringify(root, null, 2)}\n`,
    "package-lock.json": `${JSON.stringify({ name: NAME, lockfileVersion: 3, requires: true, packages: { "": root, "node_modules/playwright-core": { version, resolved, integrity } } }, null, 2)}\n`,
    "README.md": `# ${ABOUT}\n\nLaunchpad made this and keeps it up to date. Turn it off under Settings in Launchpad. Problems show up as issues here, and GitHub tells you about them.\n`,
  };
}

/** Sends the files if they differ from what's there. */
async function send(repo: string) {
  const files = cloudFiles();
  const hash = createHash("sha256").update(JSON.stringify(files)).digest("hex");
  if (get()?.sent === hash) return;
  const dir = mkdtempSync(path.join(DATA_DIR, "watch-"));
  try {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), text);
    }
    await git(dir, ["init", "-q", "-b", "main"]);
    await git(dir, ["add", "-A"]);
    await git(dir, ["commit", "-qm", "Update what's watched"], await author(dir));
    // Launchpad is the only one that writes here, so its version always wins.
    await pushTo(dir, repo, "main");
    set({ sent: hash });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function turnOnCloud() {
  const login = await githubAccount();
  if (!login) throw new Error("Sign in to GitHub in Settings first.");
  if (!watched().length) throw new Error("There's no live app to watch yet.");
  const repo = `${login}/${NAME}`;
  const about = await gh(["api", `repos/${repo}`, "-q", ".description"]).then((s) => s.trim(), () => null);
  if (about !== null && about !== ABOUT) throw new Error(`You already have a repo called ${NAME} that Launchpad didn't make, so I left it alone. Rename it and try again.`);
  if (about === null) {
    await gh(["repo", "create", repo, "--private", "--description", ABOUT]);
    set({ sent: "" });
  }
  set({ repo, seen: get()?.seen ?? [], sent: get()?.sent ?? "", problem: undefined });
  await send(repo).catch((e: Error) => {
    throw new Error(/workflow/.test(e.message) ? "GitHub wants an extra permission before Launchpad can add a schedule. Sign in to GitHub again in Settings, then turn this on." : e.message);
  });
  await gh(["workflow", "enable", "watch.yml", "--repo", repo]).catch(() => {}); // new ones already are
  set({ on: true });
  // The first look right away, which also shows that it works. GitHub needs a moment to notice a new workflow.
  for (let i = 0; i < 5; i++) {
    if (await gh(["workflow", "run", "watch.yml", "--repo", repo]).then(() => true, () => false)) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return cloud();
}

/** Stops the schedule. The repo stays, with its history. */
export async function turnOffCloud() {
  const now = get();
  if (now?.on) await gh(["workflow", "disable", "watch.yml", "--repo", now.repo]);
  set({ on: false });
  return cloud();
}

export function cloud() {
  const now = get();
  return { on: Boolean(now?.on), url: now?.repo ? `https://github.com/${now.repo}` : null, problem: (now?.on && now.problem) || null, apps: watched().length };
}

/** Keeps the list in step and picks up what was found. Gives back the apps to look at straight away. */
export async function askCloud(every = 5 * 60_000): Promise<Repo[]> {
  const now = get();
  if (!now?.on || Date.now() - (now.at ?? 0) < every) return [];
  set({ at: Date.now() });
  try {
    await send(now.repo);
    const issues = JSON.parse(await gh(["api", `repos/${now.repo}/issues?state=open&labels=launchpad&per_page=100`])) as { number: number; body: string | null }[];
    const fresh = issues.filter((i) => !now.seen.includes(i.number));
    set({ seen: issues.map((i) => i.number), problem: undefined });
    const ids = new Set(fresh.map((i) => /<!-- launchpad (\S+) /.exec(i.body ?? "")?.[1]));
    return repos.all().filter((r) => ids.has(r.id));
  } catch (e) {
    set({ problem: `Couldn't reach it on GitHub: ${(e as Error).message.slice(0, 200)}` });
    return [];
  }
}
