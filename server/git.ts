import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { scanFiles, scanText, type Finding } from "./scan.ts";
import type { Repo } from "./types.ts";

function exec(file: string, args: string[], o: { cwd?: string; env?: Record<string, string>; timeout?: number } = {}) {
  return new Promise<string>((resolve, reject) => {
    execFile(file, args, { cwd: o.cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", ...o.env }, maxBuffer: 64e6, timeout: o.timeout ?? 120_000 }, (e, out, err) =>
      e ? reject(new Error((err || (e.killed ? `${file} took too long.` : `${file} stopped with exit code ${e.code}.`)).trim().slice(0, 1500))) : resolve(out),
    );
  });
}

/** Repo hooks and fsmonitor are off: files in a repo must not run code outside the sandbox. */
export const git = (cwd: string, args: string[], env?: Record<string, string>) =>
  exec("git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "commit.gpgsign=false", "-c", "core.quotePath=false", ...args], { cwd, env });

export const gh = (args: string[]) => exec("gh", args, { env: { GH_HOST: "github.com" } });

export const isRepo = (dir: string) => existsSync(path.join(dir, ".git"));

let account: { login: string; at: number } | undefined;
export async function githubAccount() {
  if (account && Date.now() - account.at < 600_000) return account.login;
  try {
    account = { login: (await gh(["api", "user", "-q", ".login"])).trim(), at: Date.now() };
    return account.login;
  } catch {
    return null;
  }
}

export function parseGithub(url: string): string | null {
  return /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(url.trim())?.[1] ?? null;
}

/** The address as written in the config, before any url.insteadOf rewriting. */
export const remoteOf = (dir: string) => git(dir, ["config", "--get", "remote.origin.url"]).then(parseGithub, () => null);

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
    if (existsSync(real)) copyFileSync(real, env.GIT_INDEX_FILE);
    await git(dir, ["add", "-A"], env);
    const tree = (await git(dir, ["write-tree"], env)).trim();
    const head = await git(dir, ["rev-parse", "--verify", "-q", "HEAD"]).then((s) => s.trim(), () => "");
    const commit = (await git(dir, ["commit-tree", tree, ...(head ? ["-p", head] : []), "-m", "Launchpad snapshot"])).trim();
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
  const had = new Set((await git(dir, ["ls-tree", "-r", "-z", "--name-only", before])).split("\0"));
  const back = files.filter((f) => had.has(f));
  for (let i = 0; i < back.length; i += 200) await git(dir, ["restore", `--source=${before}`, "--worktree", "--", ...back.slice(i, i + 200)]);
  for (const f of files) if (!had.has(f)) rmSync(path.join(dir, f), { force: true });
  return files;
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
  await git(repo.path, ["commit", "-q", "-m", message]);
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

export async function createPrivateRemote(repo: Repo): Promise<string> {
  const owner = await githubAccount();
  if (!owner) throw new Error("GitHub isn't connected. Run `gh auth login` in a terminal.");
  let name = path.basename(repo.path).replace(/[^A-Za-z0-9._-]/g, "-");
  for (let i = 2; await gh(["api", `repos/${owner}/${name}`]).then(() => true, () => false); i++) name = `${path.basename(repo.path)}-${i}`;
  await gh(["repo", "create", `${owner}/${name}`, "--private", "--description", repo.description.slice(0, 300)]);
  await git(repo.path, ["remote", "add", "origin", `https://github.com/${owner}/${name}.git`]);
  return `${owner}/${name}`;
}
