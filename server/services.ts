import { existsSync } from "node:fs";
import { repos } from "./db.ts";
import * as fly from "./deploy/fly.ts";
import { ApiError } from "./deploy/http.ts";
import * as neon from "./deploy/neon.ts";
import * as vercel from "./deploy/vercel.ts";
import { gh, git, isRepo, parseGithub } from "./git.ts";
import type { HostedService, Repo } from "./types.ts";
import { vault } from "./vault.ts";

/** Everything outside this computer that a repo uses, and how to pause or delete each one. */
interface Handle {
  id(r: Repo): string | null | undefined;
  power(id: string, on: boolean): Promise<unknown>;
  remove(id: string, r: Repo): Promise<unknown>;
  /** What to forget here once it's gone. */
  gone(r: Repo): Partial<Repo>;
}

/** An address stays only while something that could be serving it does. */
const address = (r: Repo, left: string | null | undefined) => (left ? r.liveUrl : null);

const HANDLES: Record<HostedService, Handle> = {
  fly: { id: (r) => r.flyApp, power: fly.power, remove: fly.deleteApp, gone: (r) => ({ flyApp: null, lives: [], liveUrl: address(r, r.vercelProjectId) }) },
  vercel: {
    id: (r) => r.vercelProjectId, power: vercel.power,
    async remove(id, r) {
      // Nothing else can read it once the project is gone.
      if (r.blobStoreId) await vercel.deleteStore(r.blobStoreId).catch((e) => { if (!(e instanceof ApiError && e.status === 404)) throw e; });
      await vercel.deleteProject(id);
    },
    gone: (r) => ({ vercelProjectId: null, blobStoreId: null, lives: [], liveUrl: address(r, r.flyApp) }),
  },
  neon: {
    id: (r) => r.neonProjectId, power: neon.power,
    async remove(id, r) {
      await neon.deleteProject(id);
      for (const n of ["DATABASE_URL", "DATABASE_URL_UNPOOLED"]) vault.delete(`repo:${r.id}`, n);
    },
    gone: () => ({ neonProjectId: null }),
  },
  github: {
    id: (r) => r.github,
    power: (id, on) => gh(["repo", on ? "unarchive" : "archive", id, "--yes"]),
    async remove(id, r) {
      if (!existsSync(r.path) || !isRepo(r.path)) throw new Error("GitHub has the only copy of this code, because the folder on this computer is gone. Clone it first.");
      await gh(["repo", "delete", id, "--yes"]).catch((e: Error) => {
        if (/delete_repo|403|admin rights/i.test(e.message)) throw new Error(`Your GitHub sign-in isn't allowed to delete repos. Delete it yourself at the bottom of https://github.com/${id}/settings`);
        throw e;
      });
      // Otherwise the next Ship would push to an address that no longer exists.
      for (const name of (await git(r.path, ["remote"])).split("\n").filter(Boolean)) {
        if (parseGithub((await git(r.path, ["config", "--get", `remote.${name}.url`])).trim())?.toLowerCase() === id.toLowerCase()) await git(r.path, ["remote", "remove", name]);
      }
    },
    gone: () => ({ github: null }),
  },
};
/** Whatever serves visitors goes first, so nothing is left running against a missing database. */
const ORDER: HostedService[] = ["vercel", "fly", "neon", "github"];

/** Does each in turn. One that fails doesn't stop the rest; the answer says which and why. */
export async function change(repoId: string, action: "pause" | "resume" | "remove", which: HostedService[]) {
  const failed: { service: HostedService; error: string }[] = [];
  const order = ORDER.filter((s) => which.includes(s));
  for (const s of action === "resume" ? order.reverse() : order) {
    const repo = repos.get(repoId)!;
    const id = HANDLES[s].id(repo);
    if (!id) continue;
    const others = (repo.paused ?? []).filter((p) => p !== s);
    try {
      if (action === "remove") {
        await HANDLES[s].remove(id, repo).catch((e) => {
          if (!(e instanceof ApiError && e.status === 404)) throw e; // already deleted there
        });
        repos.update(repoId, { ...HANDLES[s].gone(repo), paused: others });
      } else {
        await HANDLES[s].power(id, action === "resume");
        repos.update(repoId, { paused: action === "pause" ? [...others, s] : others });
      }
    } catch (e) {
      failed.push({ service: s, error: (e as Error).message.slice(0, 400) });
    }
  }
  const repo = repos.get(repoId)!;
  // The link on its GitHub page would lead nowhere.
  if (action === "remove" && repo.origin === "created" && repo.github && !repo.liveUrl) await gh(["repo", "edit", repo.github, "--homepage", ""]).catch(() => {});
  return failed;
}
