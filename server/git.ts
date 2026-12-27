import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { scanFiles, scanText, type Finding } from "./scan.ts";
import type { Repo } from "./types.ts";

function exec(file: string, args: string[], o: { cwd?: string; env?: Record<string, string>; timeout?: number } = {}) {
  return new Promise<string>((resolve, reject) => {
    // Looking at a repo mustn't lock it, or a commit the person makes at that moment fails.
    execFile(file, args, { cwd: o.cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GH_PROMPT_DISABLED: "1", ...o.env }, maxBuffer: 64e6, timeout: o.timeout ?? 120_000 }, (e, out, err) =>
      e ? reject(new Error((err || (e.killed ? `${file} took too long.` : `${file} stopped with exit code ${e.code}.`)).trim().slice(0, 1500))) : resolve(out),
    );
  });
}

/** Repo hooks and fsmonitor are off: files in a repo must not run code outside the sandbox. */
export const git = (cwd: string, args: string[], env?: Record<string, string>) =>
  exec("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "commit.gpgsign=false", "-c", "core.quotePath=false", ...args], { cwd, env });

/** LAUNCHPAD_GH lets the tests stand in for GitHub's tool. */
const [GH, ...ghFirst]: [string, ...string[]] = process.env.LAUNCHPAD_GH ? [process.execPath, process.env.LAUNCHPAD_GH] : ["gh"];
export const gh = (args: string[], timeout?: number) => exec(GH, [...ghFirst, ...args], { env: { GH_HOST: "github.com" }, timeout });

export const isRepo = (dir: string) => existsSync(path.join(dir, ".git"));

let account: { login: string; at: number } | undefined;
export async function githubAccount(fresh = false) {
  if (!fresh && account && Date.now() - account.at < 600_000) return account.login;
  try {
    account = { login: (await gh(["api", "user", "-q", ".login"])).trim(), at: Date.now() };
    return account.login;
  } catch {
    return null;
  }
}

export function parseGithub(url: string): string | null {
  return /^(?:(?:git\+)?(?:https?|ssh|git):\/\/)?(?:[^/@\s]+@)?github\.com[:/]([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(url.trim())?.[1] ?? null;
}

/** The address as written in the config, before any url.insteadOf rewriting. */
export const remoteOf = (dir: string) => git(dir, ["config", "--get", "remote.origin.url"]).then(parseGithub, () => null);

const as = (name: string, email: string) => ({ GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email });
/** For snapshots and merges only Launchpad sees. */
const OURSELVES = as("Launchpad", "launchpad@localhost");

/** A computer that has never used git has no author to put on commits. Use GitHub's private address. */
export async function author(dir: string): Promise<Record<string, string>> {
  if (await git(dir, ["config", "user.email"]).then((s) => s.trim() !== "", () => false)) return {};
  const login = await githubAccount();
  const id = login ? (await gh(["api", "user", "-q", ".id"]).catch(() => "")).trim() : "";
  return login && id ? as(login, `${id}+${login}@users.noreply.github.com`) : OURSELVES;
}

export async function initRepo(dir: string) {
  await git(dir, ["init", "-q", "-b", "main"]);
  const ignore = path.join(dir, ".gitignore");
  if (!existsSync(ignore)) {
    writeFileSync(ignore, "node_modules\n.DS_Store\n.env\n.env.*\n!.env.example\n.venv\nvenv\n__pycache__\nbuild\ndist\n.next\n*.log\n");
  }
}

export const trackedAndNew = async (dir: string) =>
  [...new Set((await git(dir, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"])).split("\0").filter(Boolean))];

/** Stores the whole working tree as a commit on a hidden ref, touching neither index nor branch. */
export async function snapshot(dir: string, ref: string) {
  const tmp = mkdtempSync(path.join(tmpdir(), "launchpad-"));
  try {
    const index = (await git(dir, ["rev-parse", "--git-path", "index"])).trim();
    const real = path.resolve(dir, index);
    const env = { GIT_INDEX_FILE: path.join(tmp, "index") };
    if (existsSync(real)) {
      copyFileSync(real, env.GIT_INDEX_FILE);
      // Git trusts a file's size and time only if they're older than the index. A copy looks new, so
      // an edit made in the same instant as the last commit would go unnoticed.
      const at = statSync(real).mtimeMs / 1000 - 1;
      utimesSync(env.GIT_INDEX_FILE, at, at);
    }
    await git(dir, ["add", "-A"], env);
    const tree = (await git(dir, ["write-tree"], env)).trim();
    const head = await git(dir, ["rev-parse", "--verify", "-q", "HEAD"]).then((s) => s.trim(), () => "");
    const commit = (await git(dir, ["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", "Launchpad snapshot"], OURSELVES)).trim();
    await git(dir, ["update-ref", `refs/launchpad/${ref}`, commit]);
    return commit;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export async function changedSince(dir: string, commit: string, ref: string) {
  const now = await snapshot(dir, ref);
  const files = (await git(dir, ["diff", "--name-only", "-z", "--no-renames", commit, now])).split("\0").filter(Boolean);
  return { now, files };
}

export const diffSince = async (dir: string, commit: string, now: string) =>
  (await git(dir, ["diff", "--no-ext-diff", "--no-textconv", "--no-color", commit, now, "--", ".", ":(exclude)*package-lock.json", ":(exclude)*drizzle/meta/*"])).slice(0, 600_000);

/** Puts back the files a run changed. Refuses if any of them were edited again since. */
export async function restore(dir: string, before: string, after: string, ref: string) {
  const files = (await git(dir, ["diff", "--name-only", "-z", "--no-renames", before, after])).split("\0").filter(Boolean);
  const { files: later } = await changedSince(dir, after, ref);
  const clash = files.filter((f) => later.includes(f));
  if (clash.length) throw new Error(`These files changed after that run, so undoing it would lose work: ${clash.slice(0, 5).join(", ")}`);
  await take(dir, before, files);
  return files;
}

/** Makes the whole folder match an earlier snapshot, leaving out what git ignores. */
export async function goTo(dir: string, from: string, to: string) {
  const files = (await git(dir, ["diff", "--name-only", "-z", "--no-renames", from, to])).split("\0").filter(Boolean);
  await take(dir, to, files);
  return files;
}

/** Makes these files in the working tree match a commit, deleting the ones it doesn't have. */
async function take(dir: string, commit: string, files: string[]) {
  const has = new Set((await git(dir, ["ls-tree", "-r", "-z", "--name-only", commit])).split("\0"));
  const back = files.filter((f) => has.has(f));
  for (let i = 0; i < back.length; i += 200) await git(dir, ["restore", `--source=${commit}`, "--worktree", "--", ...back.slice(i, i + 200)]);
  for (const f of files) if (!has.has(f)) rmSync(path.join(dir, f), { force: true });
}

/* ---------- Private copies for a team ---------- */

export async function addCopy(repo: string, dir: string, commit: string) {
  await git(repo, ["worktree", "prune"]);
  await git(repo, ["worktree", "add", "-q", "--detach", dir, commit]);
}
export const removeCopy = (repo: string, dir: string) => git(repo, ["worktree", "remove", "--force", dir]).catch(() => rmSync(dir, { recursive: true, force: true }));
export const isIgnored = (dir: string, file: string) => git(dir, ["check-ignore", "-q", file]).then(() => true, () => false);

/** Merges every copy's work into the working tree. Returns files left with conflict markers. */
export async function mergeCopies(dir: string, base: string, results: string[]): Promise<string[]> {
  let merged = base;
  const conflicts = new Set<string>();
  for (const theirs of results) {
    const { code, out } = await new Promise<{ code: number; out: string }>((resolve) =>
      execFile("git", ["-c", "core.quotePath=false", "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", `--merge-base=${base}`, merged, theirs], { cwd: dir, maxBuffer: 64e6 }, (e, out) => resolve({ code: e ? Number(e.code) || 2 : 0, out })),
    );
    // 0 is clean and 1 is conflicts; anything else is git failing.
    if (code > 1) throw new Error("Couldn't merge the team's work. Launchpad needs git 2.40 or newer.");
    const [tree, ...files] = out.split("\0").filter(Boolean);
    for (const f of files) conflicts.add(f);
    merged = (await git(dir, ["commit-tree", tree, "-p", merged, "-m", "Launchpad team merge"], OURSELVES)).trim();
  }
  await take(dir, merged, (await git(dir, ["diff", "--name-only", "-z", "--no-renames", base, merged])).split("\0").filter(Boolean));
  // npm rebuilds lock files, and half-merged JSON would only stop it.
  const locks = [...conflicts].filter((f) => f.endsWith("package-lock.json"));
  if (locks.length) await take(dir, base, locks);
  return [...conflicts].filter((f) => !locks.includes(f));
}

export class LeakError extends Error {
  findings: Finding[];
  constructor(findings: Finding[]) {
    super(`Stopped before anything left this machine: ${findings.slice(0, 4).map((f) => `${f.what} in ${f.file}${f.line ? `:${f.line}` : ""}`).join("; ")}`);
    this.findings = findings;
  }
}

export function assertNoLeaks(repo: Repo, files: string[]) {
  const findings = scanFiles(repo.path, files).filter((f) => f.kind === "vault" || !repo.acceptedFindings.includes(f.fingerprint));
  if (findings.length) throw new LeakError(findings);
}

export async function commitAll(repo: Repo, message: string) {
  await git(repo.path, ["add", "-A"]);
  const staged = (await git(repo.path, ["diff", "--cached", "--name-only", "-z"])).split("\0").filter(Boolean);
  if (!staged.length) return false;
  try {
    assertNoLeaks(repo, staged);
    const big = staged.find((f) => existsSync(path.join(repo.path, f)) && statSync(path.join(repo.path, f)).size > 50e6);
    if (big) throw new Error(`${big} is over 50 MB. Add it to .gitignore, then try again.`);
  } catch (e) {
    await git(repo.path, ["reset", "-q"]).catch(() => {});
    throw e;
  }
  await git(repo.path, ["commit", "-q", "-m", message], await author(repo.path));
  return true;
}

/** Scans every blob in commits GitHub hasn't seen, so a secret added then deleted is still caught. */
async function assertHistoryClean(repo: Repo) {
  const range = await git(repo.path, ["rev-list", "HEAD", "--not", "--remotes=origin"]);
  const commits = range.split("\n").filter(Boolean);
  if (!commits.length) return;
  for (const c of commits.slice(0, 500)) {
    const patch = await git(repo.path, ["show", "--no-ext-diff", "--no-textconv", "--no-color", "--format=", "--unified=0", c]);
    const hits = scanText(patch);
    if (hits.length) {
      throw new LeakError(hits.map((what) => ({ file: `commit ${c.slice(0, 7)}`, line: 0, what, kind: "vault" as const, fingerprint: c })));
    }
  }
}

const credentials = ["-c", "credential.https://github.com.helper=", "-c", "credential.https://github.com.helper=!gh auth git-credential"];

export async function push(repo: Repo) {
  await assertHistoryClean(repo);
  const branch = (await git(repo.path, ["branch", "--show-current"])).trim();
  if (!branch) throw new Error("This repo isn't on a branch (detached HEAD). Check out a branch first.");
  await git(repo.path, [...credentials, "push", "-u", "origin", branch]);
}

/** A folder only Launchpad works in: main as GitHub has it now, on a new branch. What git ignores stays, such as packages. */
export async function freshCopy(dir: string, github: string, branch: string) {
  if (!isRepo(dir)) {
    mkdirSync(dir, { recursive: true });
    await git(dir, ["init", "-q", "-b", "main"]);
    await git(dir, ["remote", "add", "origin", `https://github.com/${github}.git`]);
  }
  await git(dir, [...credentials, "fetch", "-q", "--depth", "1", "origin", "main"]);
  await git(dir, ["checkout", "-q", "-f", "-B", branch, "FETCH_HEAD"]);
  await git(dir, ["clean", "-fdq"]);
}

/** Goes on from main as GitHub has it now, on a new branch that keeps the commits made here. */
export async function bringIn(dir: string, branch: string) {
  await git(dir, [...credentials, "fetch", "-q", "origin", "main"]);
  await git(dir, ["checkout", "-q", "-b", branch]);
  await git(dir, ["merge", "-q", "--no-edit", "FETCH_HEAD"], await author(dir)).catch(async () => {
    await git(dir, ["merge", "--abort"]).catch(() => {});
    throw new Error("Launchpad changed on GitHub in the same places meanwhile, so this change wasn't sent. It's still in the separate copy.");
  });
}

/** Gets main with all of its history. A copy made in a hurry has only the last commit, and nothing older can be merged into that. */
export async function wholeHistory(dir: string) {
  const shallow = (await git(dir, ["rev-parse", "--is-shallow-repository"])).trim() === "true";
  await git(dir, [...credentials, "fetch", "-q", ...(shallow ? ["--unshallow"] : []), "origin", "main"]);
}

/**
 * Merges a branch on GitHub into the one here, at exactly that commit. It's always a real merge commit: once that
 * is on main, GitHub counts the branch's own pull request as merged too. If it can't be, the folder stays as it was.
 */
export async function joinIn(dir: string, branch: string, head: string, title: string) {
  await git(dir, [...credentials, "fetch", "-q", "origin", `refs/heads/${branch}`]);
  await git(dir, ["cat-file", "-e", `${head}^{commit}`]).catch(() => {
    throw new Error("Its branch changed on GitHub meanwhile. Try again in a minute.");
  });
  const [off] = (await git(dir, ["diff", "--name-only", "-z", "--no-renames", `origin/main...${head}`, "--", ".github"])).split("\0");
  if (off) throw new Error(`It touches ${off}, which decides what GitHub runs.`);
  await git(dir, ["merge", "-q", "--no-ff", "-m", `Merge "${title}"`, head], await author(dir)).catch(async (e) => {
    const files = (await git(dir, ["diff", "--name-only", "-z", "--diff-filter=U"])).split("\0").filter(Boolean);
    await git(dir, ["merge", "--abort"]).catch(() => {});
    throw files.length ? new Error(`It changes the same lines as the rest in ${files.join(", ")}.`) : e;
  });
}

export async function createPrivateRemote(repo: Repo): Promise<string> {
  const owner = await githubAccount();
  if (!owner) throw new Error("GitHub isn't connected. Sign in to it in Settings.");
  let name = path.basename(repo.path).replace(/[^A-Za-z0-9._-]/g, "-");
  for (let i = 2; await gh(["api", `repos/${owner}/${name}`]).then(() => true, () => false); i++) name = `${path.basename(repo.path)}-${i}`;
  await gh(["repo", "create", `${owner}/${name}`, "--private", "--description", repo.description.slice(0, 300)]);
  await git(repo.path, ["remote", "add", "origin", `https://github.com/${owner}/${name}.git`]);
  return `${owner}/${name}`;
}
