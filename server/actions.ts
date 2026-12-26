import { repos, settings } from "./db.ts";
import { gh, githubAccount, push as pushBranch, remoteOf } from "./git.ts";
import type { Repo } from "./types.ts";
import { SOURCE } from "./update.ts";

const oldWatch = () => settings.get<{ on: boolean; repo: string } | null>("cloud", null);
const reason = (e: Error) => /HTTP \d{3}|took too long|ENOENT/i.exec(e.message)?.[0] ?? "GitHub CLI failed";

/** Retire the old schedule even if Settings is never opened. Keep the repo and its issues. */
let retry = 0;
export async function stopWatch() {
  const old = oldWatch();
  if (!old?.on || Date.now() < retry) return;
  retry = Date.now() + 5 * 60_000;
  try {
    await gh(["workflow", "disable", "watch.yml", "--repo", old.repo]);
    settings.set("cloud", { on: false, repo: old.repo });
  } catch (e) {
    console.warn("Couldn't stop the old GitHub schedule:", reason(e as Error));
  }
}

const owned = (name: string, login: string) => /^[\w-]+\/(?!\.+$)[\w.-]+$/.test(name) && name.split("/")[0].toLowerCase() === login.toLowerCase();
const account = () => settings.get("localChecks", "");
const confirmed = () => new Set(settings.get<string[]>("actionsOff", []));

/** Only personal repos on this computer. Never change an organization or another owner's settings. */
export async function actions() {
  const login = await githubAccount(true);
  const names = new Set([SOURCE, ...repos.all().flatMap((r) => r.github ? [r.github] : [])]);
  const local = login === account();
  const ownedHere = login ? [...names].filter((name) => owned(name, login)).sort() : [];
  const off = confirmed();
  return {
    login, local, repos: ownedHere,
    pending: local ? ownedHere.filter((name) => !off.has(name)) : [],
    watch: oldWatch()?.on ? "The old GitHub schedule may still be running. Sign in to GitHub with its owner account. Launchpad retries every five minutes." : null,
  };
}

async function disable(name: string) {
  try {
    await gh(["api", "--method", "PUT", `repos/${name}/actions/permissions`, "-F", "enabled=false"]);
  } catch (e) {
    const off = confirmed();
    if (off.delete(name)) settings.set("actionsOff", [...off]);
    console.warn("Couldn't disable GitHub Actions:", reason(e as Error));
    throw new Error(`Couldn't disable GitHub Actions for ${name}. Check your GitHub permissions and try again.`);
  }
  const off = confirmed();
  if (!off.has(name)) settings.set("actionsOff", [...off, name]);
}

export async function disableActions(login: string, names: string[]) {
  const now = await actions();
  if (login !== now.login || names.length !== now.repos.length || names.some((name, i) => name !== now.repos[i])) throw new Error("Your GitHub account or apps changed. Reload Settings and try again.");
  settings.set("actionsOff", []);
  settings.set("localChecks", login);
  const failed: string[] = [];
  for (const name of now.repos) await disable(name).catch(() => failed.push(name));
  return { failed };
}

/** Includes a new app's first push, before the new remote has been saved to the app. */
export async function push(repo: Repo) {
  const login = account();
  if (login) {
    const name = await remoteOf(repo.path);
    if (name && owned(name, login)) {
      if (login !== await githubAccount(true)) throw new Error("Sign in to GitHub with the account that owns this app before pushing.");
      await disable(name);
    }
  }
  await pushBranch(repo);
}
