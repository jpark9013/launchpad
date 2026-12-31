import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { endpoints } from "../config.ts";
import { settings } from "../db.ts";
import type { Deployment } from "../types.ts";
import { vercelToken } from "../signin.ts";
import { api, ApiError, sleep } from "./http.ts";

async function call<T>(route: string, init?: Parameters<typeof api>[3], given?: string) {
  const token = given ?? (await vercelToken());
  if (!token) throw new Error("Connect Vercel in the Marketplace to put apps online.");
  const url = new URL(endpoints.vercel + route);
  const team = settings.get<string | null>("vercelTeam", null);
  if (team) url.searchParams.set("teamId", team);
  return api<T>("Vercel", url.href, token, init);
}

export async function vercelAccount(token?: string) {
  const r = await call<{ user: { username: string; email: string; defaultTeamId?: string | null } }>("/v2/user", {}, token);
  settings.set("vercelTeam", r.user.defaultTeamId ?? null);
  return r.user.username ?? r.user.email;
}

export interface Project {
  id: string;
  name: string;
  lastAliasRequest?: { jobStatus: string; toDeploymentId: string } | null;
  link?: { type: string; org?: string; repo?: string; productionBranch?: string } | null;
}

export async function createProject(slug: string, o: { framework: string | null; rootDirectory?: string | null }): Promise<Project> {
  for (let i = 1; ; i++) {
    try {
      return await call<Project>("/v11/projects", {
        method: "POST",
        body: {
          name: i === 1 ? slug : `${slug}-${i}`,
          ...(o.framework ? { framework: o.framework } : {}),
          ...(o.rootDirectory ? { rootDirectory: o.rootDirectory } : {}),
          // The production address is public; per-build addresses need a Vercel login.
          ssoProtection: { deploymentType: "prod_deployment_urls_and_all_previews" },
        },
      });
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 409) || i > 8) throw e;
    }
  }
}

export const getProject = (id: string) => call<Project>(`/v9/projects/${encodeURIComponent(id)}`);

/** The deployment a domain leads to at this moment. */
export const serving = (domain: string) => call<RawDeployment>(`/v13/deployments/${encodeURIComponent(domain)}`);

/**
 * Puts an earlier build online again, in seconds and without building. Vercel's own "rollback" isn't
 * used, because after one of those new deploys no longer go live.
 */
export async function promote(id: string, deployment: string, signal: AbortSignal) {
  const project = `/projects/${encodeURIComponent(id)}`;
  await call(`/v10${project}/promote/${encodeURIComponent(deployment)}`, { method: "POST", body: {}, signal });
  for (let i = 0; i < 60; i++) {
    const { lastAliasRequest: job } = await call<Project>(`/v9${project}?rollbackInfo=true`, { signal });
    if (!job || (job.toDeploymentId === deployment && ["succeeded", "skipped"].includes(job.jobStatus))) return;
    if (job.toDeploymentId === deployment && job.jobStatus === "failed") throw new Error("Vercel couldn't switch to that version. Try it from the project's page on Vercel.");
    await sleep(endpoints.liveScheme === "http" ? 50 : 3000, signal);
  }
  throw new Error("Vercel is taking unusually long to switch versions. Check the project's page there.");
}

/** While paused, visitors get Vercel's "paused" page. */
export const power = (id: string, on: boolean) => call(`/v1/projects/${encodeURIComponent(id)}/${on ? "unpause" : "pause"}`, { method: "POST" });
export const deleteProject = (id: string) => call(`/v9/projects/${encodeURIComponent(id)}`, { method: "DELETE" });

/** A private store for files, which only this project can read and which Vercel tells it about by itself. */
export async function createStore(name: string, projectId: string) {
  const { store } = await call<{ store: { id: string } | null }>("/storage/stores/blob", { method: "POST", body: { name: name.slice(0, 70), access: "private", projectId } });
  if (!store) throw new Error("Vercel didn't make the store.");
  return store.id;
}
export const deleteStore = (id: string) => call(`/storage/stores/blob/${encodeURIComponent(id)}`, { method: "DELETE" });

export async function findProjectFor(github: string): Promise<Project | null> {
  const r = await call<{ projects: Project[] }>(`/v9/projects?limit=5&repoUrl=${encodeURIComponent(`https://github.com/${github}`)}`);
  return r.projects.find((p) => `${p.link?.org}/${p.link?.repo}`.toLowerCase() === github.toLowerCase()) ?? null;
}

export async function productionDomain(projectId: string): Promise<string | null> {
  const r = await call<{ domains: { name: string; verified: boolean; redirect?: string | null; gitBranch?: string | null }[] }>(`/v9/projects/${projectId}/domains?limit=50`);
  const live = r.domains.filter((d) => d.verified && !d.redirect && !d.gitBranch);
  return (live.find((d) => !d.name.endsWith(".vercel.app")) ?? live[0])?.name ?? null;
}

/** Production only: preview builds never receive live credentials. */
export async function setEnv(projectId: string, values: Record<string, string>) {
  const body = Object.entries(values).map(([key, value]) => ({ key, value, type: "sensitive", target: ["production"] }));
  if (!body.length) return;
  const r = await call<{ failed?: { error: { message: string } }[] }>(`/v10/projects/${projectId}/env?upsert=true`, { method: "POST", body });
  if (r.failed?.length) throw new Error(`Vercel didn't accept a variable: ${r.failed[0].error.message}`);
}

export const hasEnv = async (projectId: string, key: string) =>
  (await call<{ envs: { key: string; target?: string | string[] }[] }>(`/v10/projects/${projectId}/env`)).envs.some((e) => e.key === key && (!e.target || e.target.includes("production")));

export const removeEnv = async (projectId: string, key: string) => {
  const { envs } = await call<{ envs: { id: string; key: string }[] }>(`/v10/projects/${projectId}/env`);
  for (const e of envs) if (e.key === key) await call(`/v9/projects/${projectId}/env/${e.id}`, { method: "DELETE" });
};

interface RawDeployment {
  id?: string;
  uid?: string;
  url: string | null;
  alias?: string[];
  readyState?: string;
  state?: string;
  target?: string | null;
  created?: number;
  createdAt?: number;
  inspectorUrl?: string | null;
  errorMessage?: string | null;
  meta?: Record<string, string>;
}

export async function upload(projectId: string, name: string, root: string, files: string[], framework: string | null, commit: string | null, signal: AbortSignal) {
  const refs: { file: string; sha: string; size: number }[] = [];
  const queue = files.filter((f) => {
    const s = lstatSync(path.join(root, f), { throwIfNoEntry: false });
    return s?.isFile();
  });
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let f = queue.pop(); f !== undefined; f = queue.pop()) {
        const raw = readFileSync(path.join(root, f));
        const sha = createHash("sha1").update(raw).digest("hex");
        await call("/v2/files", { method: "POST", raw, headers: { "content-type": "application/octet-stream", "x-vercel-digest": sha }, signal });
        refs.push({ file: f, sha, size: raw.length });
      }
    }),
  );
  return call<RawDeployment>("/v13/deployments?forceNew=1&skipAutoDetectionConfirmation=1", {
    method: "POST",
    body: { name, project: projectId, target: "production", files: refs, projectSettings: { framework }, meta: commit ? { launchpadCommit: commit } : {} },
    signal,
  });
}

export async function waitUntilLive(id: string, onLog: (line: string) => void, signal: AbortSignal): Promise<{ ok: boolean; log: string; aliases: string[] }> {
  let seen = 0;
  let log = "";
  const readLog = async () => {
    const lines = await call<{ created: number; type: string; text?: string; payload?: { text?: string } }[]>(`/v3/deployments/${id}/events?builds=1&limit=-1`, { signal }).catch(() => []);
    if (!Array.isArray(lines)) return;
    for (const l of lines.slice(seen)) {
      const text = l.text ?? l.payload?.text;
      if (text) (log += `${text}\n`), onLog(text);
    }
    seen = Math.max(seen, lines.length);
  };
  const deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    const d = await call<RawDeployment>(`/v13/deployments/${id}`, { signal });
    await readLog();
    if (d.readyState === "READY") return { ok: true, log, aliases: d.alias ?? [] };
    if (d.readyState === "ERROR" || d.readyState === "CANCELED" || d.readyState === "BLOCKED") return { ok: false, log: `${log}\n${d.errorMessage ?? d.readyState}`, aliases: [] };
    await sleep(2500, signal);
  }
  throw new Error("Vercel took more than 15 minutes, so I stopped waiting. Check the build on Vercel.");
}

const STATE: Record<string, Deployment["state"]> = { READY: "ready", ERROR: "error", BLOCKED: "error", CANCELED: "canceled" };

export async function listDeployments(projectId: string): Promise<Deployment[]> {
  const r = await call<{ deployments: RawDeployment[] }>(`/v6/deployments?projectId=${projectId}&limit=15`);
  return r.deployments.map((d) => ({
    id: d.uid ?? d.id!,
    source: "vercel",
    state: STATE[d.readyState ?? d.state ?? ""] ?? "building",
    environment: d.target ?? "preview",
    url: d.url ? `https://${d.url}` : null,
    inspect: d.inspectorUrl ?? null,
    commit: d.meta?.githubCommitSha?.slice(0, 7) ?? d.meta?.launchpadCommit?.slice(0, 7) ?? null,
    createdAt: d.created ?? d.createdAt ?? 0,
  }));
}
