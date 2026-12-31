import { existsSync } from "node:fs";
import { repos } from "./db.ts";
import * as fly from "./deploy/fly.ts";
import { findProjectFor, listDeployments, productionDomain } from "./deploy/vercel.ts";
import { gh, git, isRepo, remoteOf, trackedAndNew } from "./git.ts";
import { aiParts } from "./guardrail.ts";
import type { Deployment, Preview, Repo, RepoStatus } from "./types.ts";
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

/** Looks at the site the way a browser would, to say whether it can be shown beside its page. */
export async function preview(url: string | null, viewer: string): Promise<Preview> {
  if (!url) return { url, page: false, allowed: false };
  try {
    const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15_000), headers: { accept: "text/html", "user-agent": "launchpad-preview" } });
    await r.body?.cancel();
    return { url, page: r.ok && Boolean(r.headers.get("content-type")?.includes("text/html")), allowed: framable(r.headers, viewer) };
  } catch {
    return { url, page: false, allowed: false };
  }
}
export function framable(h: Headers, viewer: string) {
  // Several policies can arrive joined by commas, and every one of them has to agree.
  const rules = [...(h.get("content-security-policy") ?? "").matchAll(/frame-ancestors\s+([^;,]*)/gi)].map((m) => m[1].trim().toLowerCase().split(/\s+/));
  if (rules.length) return rules.every((r) => r.some((s) => ["*", "http:", viewer, "http://127.0.0.1:*"].includes(s)));
  return !/deny|sameorigin/i.test(h.get("x-frame-options") ?? "");
}

/** Only for what's online somewhere: anything else has nothing to be behind. */
async function unshipped(repo: Repo, { dirty, ahead }: { dirty: number; ahead: number }) {
  if (repo.self || (!repo.shipped && !repo.liveUrl)) return 0;
  const commits = repo.shipped ? Number(await git(repo.path, ["rev-list", "--count", "--first-parent", `${repo.shipped}..HEAD`]).catch(() => ahead)) : ahead;
  return commits + (dirty ? 1 : 0);
}

const inFlight = new Map<string, Promise<Repo>>();

export function refresh(id: string): Promise<Repo> {
  const running = inFlight.get(id);
  if (running) return running;
  const p = work(id).finally(() => inFlight.delete(id));
  inFlight.set(id, p);
  return p;
}

/** A look that starts now, for after something changed: one already under way may have missed it. */
export async function refreshNow(id: string): Promise<Repo> {
  await inFlight.get(id)?.catch(() => {});
  return refresh(id);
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
  if (repo.template === "base" || repo.template === "fullstack") blank.usesAi = aiParts(repo.path, await trackedAndNew(repo.path)).ai;
  const github = await remoteOf(repo.path);
  let { vercelProjectId, liveUrl } = repo;
  let deployments: Deployment[] = [];
  let flyApp = repo.flyApp ?? null;
  if (vault.has("provider", "Fly.io token")) {
    const named = flyApp ? null : fly.namedApp(repo.path);
    if (named && (await attempt("Fly.io", fly.appExists(named), false))) flyApp = named;
    if (flyApp) deployments = await attempt("Fly.io", fly.listMachines(flyApp), []);
  }
  if (!flyApp && vault.has("provider", "Vercel token")) {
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
      const found = home ?? deployments.find((d) => d.state === "ready" && d.url && /prod|pages/i.test(d.environment))?.url ?? null;
      // GitHub also remembers sites that have since been deleted.
      if (found && (await checkHealth(found))?.ok) liveUrl = found;
    }
  }
  // A paused site is meant to be down.
  const paused = repo.paused?.some((s) => s === "vercel" || s === "fly");
  const health = liveUrl && !paused ? await checkHealth(liveUrl) : null;
  // Only what this look found out: a service removed meanwhile must not come back.
  const found = Object.fromEntries(Object.entries({ github, vercelProjectId, flyApp, liveUrl }).filter(([k, v]) => v !== (repo[k as "github"] ?? null)));
  const waiting = await unshipped(repo, local);
  return repos.update(id, { ...found, status: { ...blank, isGit: true, ...local, waiting, health, deployments, problem: problems[0] ?? null } });
}

export async function refreshAll(maxAgeMs: number, all = repos.all()) {
  const before = Date.now() - maxAgeMs;
  const stale = all.filter((r) => (r.status?.checkedAt ?? 0) < before);
  await Promise.all(Array.from({ length: Math.min(4, stale.length) }, async () => {
    for (let r = stale.pop(); r; r = stale.pop()) await refresh(r.id).catch((e) => console.warn(`Refresh of ${r!.name} failed:`, e.message));
  }));
}
