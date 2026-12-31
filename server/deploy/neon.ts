import { endpoints } from "../config.ts";
import { vault } from "../vault.ts";
import { api, sleep } from "./http.ts";

const call = <T>(path: string, init?: Parameters<typeof api>[3], key = vault.get("provider", "Neon API key")) => {
  if (!key) throw new Error("Connect Neon in the Marketplace to create databases.");
  return api<T>("Neon", endpoints.neon + path, key, init);
};

/** Personal keys must name an organization; organization keys can't list any and don't need to. */
async function orgId(key?: string): Promise<string | undefined> {
  const r = await call<{ organizations: { id: string; name: string }[] }>("/users/me/organizations", {}, key).catch(() => null);
  return r?.organizations?.[0]?.id;
}

export async function neonAccount(key: string) {
  const org = await orgId(key);
  await call(`/projects?limit=1${org ? `&org_id=${encodeURIComponent(org)}` : ""}`, {}, key); // throws when the key is bad
  const me = await call<{ email?: string; login?: string }>("/users/me", {}, key).catch(() => null);
  return me?.email ?? me?.login ?? "connected";
}

/** Every app gets its own project, so no app can hold credentials that reach another's data. */
export async function createDatabase(name: string, signal?: AbortSignal) {
  const org = await orgId();
  const r = await call<{
    project: { id: string };
    connection_uris: { connection_uri: string; connection_parameters: { host: string; pooler_host: string } }[];
    operations?: { id: string; status: string }[];
  }>("/projects", { method: "POST", body: { project: { name, region_id: "aws-us-east-1", ...(org ? { org_id: org } : {}) } }, signal });
  const uri = r.connection_uris[0];
  const direct = uri.connection_uri;
  const pooled = uri.connection_parameters?.pooler_host ? direct.replace(uri.connection_parameters.host, uri.connection_parameters.pooler_host) : direct;
  for (let i = 0; i < 60; i++) {
    const { operations } = await call<{ operations: { status: string }[] }>(`/projects/${r.project.id}/operations?limit=20`, { signal });
    if (!operations.some((o) => ["running", "scheduling", "cancelling"].includes(o.status))) break;
    await sleep(1000, signal);
  }
  return { projectId: r.project.id, pooled, direct };
}

/** Shuts the database's computes and refuses connections. The data stays. */
export async function power(projectId: string, on: boolean) {
  const { endpoints: all } = await call<{ endpoints: { id: string }[] }>(`/projects/${projectId}/endpoints`);
  for (const e of all) await call(`/projects/${projectId}/endpoints/${e.id}`, { method: "PATCH", body: { endpoint: { disabled: !on } } });
}
export const deleteProject = (projectId: string) => call(`/projects/${projectId}`, { method: "DELETE" });

interface Project { id: string; name: string }
interface Metered { compute_time_seconds?: number; data_transfer_bytes?: number; branch_logical_size_limit_bytes?: number; consumption_period_end?: string; owner?: { subscription_type?: string } }
/** What each database has used in this billing period. */
export async function projectUsage(limit = 20) {
  const org = await orgId();
  const { projects } = await call<{ projects: Project[] }>(`/projects?limit=100${org ? `&org_id=${encodeURIComponent(org)}` : ""}`);
  const each = await Promise.all(projects.slice(0, limit).map(async (p) => {
    const [{ project }, { branches }] = await Promise.all([call<{ project: Metered }>(`/projects/${p.id}`), call<{ branches: { logical_size?: number }[] }>(`/projects/${p.id}/branches`)]);
    return {
      name: p.name, compute: (project.compute_time_seconds ?? 0) / 3600, egress: (project.data_transfer_bytes ?? 0) / 1e9, storage: Math.max(0, ...branches.map((b) => b.logical_size ?? 0)) / 1e9,
      storageLimit: project.branch_logical_size_limit_bytes ? project.branch_logical_size_limit_bytes / 1e9 : null, plan: project.owner?.subscription_type ?? null, resets: project.consumption_period_end ? Date.parse(project.consumption_period_end) : null,
    };
  }));
  return { total: projects.length, each };
}
