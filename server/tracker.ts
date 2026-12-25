import { existsSync } from "node:fs";
import { repos } from "./db.ts";
import { findProjectFor, listDeployments, productionDomain } from "./deploy/vercel.ts";
import { gh, git, isRepo, remoteOf } from "./git.ts";
import type { Deployment, Repo, RepoStatus } from "./types.ts";
import { vault } from "./vault.ts";

async function gitStatus(dir: string) {
  const out = await git(dir, ["status", "--porcelain=v2", "--branch"]);
  const branch = /^# branch\.head (.+)$/m.exec(out)?.[1] ?? null;
  const ab = /^# branch\.ab \+(\d+) -(\d+)$/m.exec(out);
  const last = await git(dir, ["log", "-1", "--format=%h%x00%s%x00%ct"]).then((s) => s.trim().split("\0"), () => null);
  return {
    branch: branch === "(detached)" ? null : branch,
    dirty: out.split("\n").filter((l) => l && !l.startsWith("#")).length,
    ahead: Number(ab?.[1] ?? 0),
    behind: Number(ab?.[2] ?? 0),
    lastCommit: last ? { hash: last[0], subject: last[1], at: Number(last[2]) * 1000 } : null,
  };
}

/** Whatever GitHub knows: Pages, Vercel, Netlify, Render and others all report deployments there. */
async function githubDeployments(repo: string): Promise<Deployment[]> {
  const [owner, name] = repo.split("/");
  const query = `query($o:String!,$n:String!){repository(owner:$o,name:$n){deployments(last:12,orderBy:{field:CREATED_AT,direction:ASC}){nodes{databaseId environment createdAt commitOid latestStatus{state environmentUrl logUrl}}}}}`;
  const r = JSON.parse(await gh(["api", "graphql", "-f", `query=${query}`, "-f", `o=${owner}`, "-f", `n=${name}`]));
  const map: Record<string, Deployment["state"]> = { SUCCESS: "ready", INACTIVE: "ready", ERROR: "error", FAILURE: "error" };
  return r.data.repository.deployments.nodes
    .map((d: { databaseId: number; environment: string; createdAt: string; commitOid: string; latestStatus: { state: string; environmentUrl: string | null; logUrl: string | null } | null }) => ({
      id: String(d.databaseId),
      source: "github" as const,
      state: map[d.latestStatus?.state ?? ""] ?? "building",
      environment: d.environment,
      url: web(d.latestStatus?.environmentUrl),
      inspect: web(d.latestStatus?.logUrl),
      commit: d.commitOid?.slice(0, 7) ?? null,
      createdAt: Date.parse(d.createdAt),
    }))
    .reverse();
}

/** These become links in the page, so only plain web addresses get through. */
export const web = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? u : null);

export async function checkHealth(url: string): Promise<RepoStatus["health"]> {
  const at = Date.now();
  try {
    const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "launchpad-health" } });
    await r.body?.cancel();
    return { ok: r.ok, status: r.status, ms: Date.now() - at, at };
  } catch {
    return { ok: false, status: 0, ms: Date.now() - at, at };
  }
}

const inFlight = new Map<string, Promise<Repo>>();

export function refresh(id: string): Promise<Repo> {
  const running = inFlight.get(id);
  if (running) return running;
  const p = work(id).finally(() => inFlight.delete(id));
  inFlight.set(id, p);
  return p;
}

async function work(id: string): Promise<Repo> {
  const repo = repos.get(id);
  if (!repo) throw new Error("That repo is no longer tracked.");
  const blank: RepoStatus = { checkedAt: Date.now(), exists: existsSync(repo.path), isGit: false, branch: null, dirty: 0, ahead: 0, behind: 0, lastCommit: null, health: null, deployments: [], problem: null };
  if (!blank.exists) return repos.update(id, { status: { ...blank, problem: "The folder has moved or been deleted." } });
  if (!isRepo(repo.path)) return repos.update(id, { status: blank });

  const problems: string[] = [];
  const attempt = <T>(what: string, p: Promise<T>, fallback: T) => p.catch((e: Error) => (problems.push(`${what}: ${e.message.split("\n")[0].slice(0, 160)}`), fallback));

  const local = await gitStatus(repo.path);
  const github = await remoteOf(repo.path);
  let { vercelProjectId, liveUrl } = repo;
  let deployments: Deployment[] = [];
  if (vault.has("provider", "Vercel token")) {
    if (!vercelProjectId && github) vercelProjectId = (await attempt("Vercel", findProjectFor(github), null))?.id ?? null;
    if (vercelProjectId) {
      deployments = await attempt("Vercel", listDeployments(vercelProjectId), []);
      if (!liveUrl && deployments.some((d) => d.environment === "production" && d.state === "ready")) {
        const domain = await attempt("Vercel", productionDomain(vercelProjectId), null);
        if (domain) liveUrl = `https://${domain}`;
      }
    }
  }
  if (!deployments.length && github) {
    deployments = await attempt("GitHub", githubDeployments(github), []);
    if (!liveUrl) {
      const home = await gh(["api", `repos/${github}`, "-q", ".homepage // \"\""]).then((s) => web(s.trim()), () => null);
      liveUrl = home ?? deployments.find((d) => d.state === "ready" && d.url && /prod|pages/i.test(d.environment))?.url ?? null;
    }
  }
  const health = liveUrl ? await checkHealth(liveUrl) : null;
  return repos.update(id, { github, vercelProjectId, liveUrl, status: { ...blank, isGit: true, ...local, health, deployments, problem: problems[0] ?? null } });
}

export async function refreshAll(maxAgeMs: number) {
  const stale = repos.all().filter((r) => Date.now() - (r.status?.checkedAt ?? 0) > maxAgeMs);
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let r = stale.pop(); r; r = stale.pop()) await refresh(r.id).catch((e) => console.warn(`Refresh of ${r!.name} failed:`, e.message));
  }));
}
