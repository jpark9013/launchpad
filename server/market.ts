import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { APP_DIR, DATA_DIR } from "./config.ts";
import { settings } from "./db.ts";
import { git } from "./git.ts";
import { type Field, type Plugin, PLUGINS } from "./plugins.ts";

/**
 * The Marketplace. Its shelf is market.json, which scripts/market.mjs writes: plugins, which are folders
 * of skills held to one commit, and MCP servers. What isn't on the shelf is looked up in the official
 * MCP registry when somebody searches.
 */
export interface SkillPlugin { id: string; name: string; about: string; by: string; home: string; cat: string; icon: string | null; repo: string; sha: string; /** Folders in the repo. */ skills: string[]; /** MCP servers it's made to go with. */ with?: string[] }

const pictured = <T extends { icon?: string | null }>(x: T): T => ({ ...x, icon: x.icon ? `/market/${x.icon}` : null });
const read = () => {
  const file = JSON.parse(readFileSync(path.join(APP_DIR, "server/market.json"), "utf8")) as { first: { plugins: string[]; mcps: string[] }; own: Record<string, string | null>; plugins: SkillPlugin[]; mcps: Plugin[] };
  return {
    first: file.first,
    plugins: file.plugins.map(pictured),
    mcps: [...PLUGINS.map((p) => pictured({ ...p, by: p.by ?? new URL(p.url!).hostname.split(".").slice(-2).join("."), icon: file.own[p.id] })), ...file.mcps.map(pictured)],
    services: Object.fromEntries(Object.entries(file.own).filter(([k, v]) => v && k.startsWith("app:")).map(([k, v]) => [k.slice(4), `/market/${v}`])),
  };
};
let file: ReturnType<typeof read> | undefined;
const stock = () => (file ??= read());
const last = (folder: string) => path.posix.basename(folder);

/** What the page lists. */
export const shelf = () => ({ ...stock(), plugins: stock().plugins.map(({ sha: _, skills, ...p }) => ({ ...p, skills: skills.map(last) })) });
export const listing = (id: string) => stock().mcps.find((p) => p.id === id);

/* ---------- Plugins ---------- */

interface Kept { id: string; sha: string; on: boolean }
const kept = () => settings.get<Kept[]>("plugins", []);
const MOST = 25;
const home = (id: string) => path.join(DATA_DIR, "market", id);

/** The ones the person added. `old` when the shelf has a newer version. */
export const addedPlugins = () => kept().flatMap((k) => {
  const p = stock().plugins.find((x) => x.id === k.id);
  return p && existsSync(home(k.id)) ? [{ id: p.id, name: p.name, about: p.about, skills: p.skills.map(last).filter((s) => existsSync(path.join(home(p.id), s))), on: k.on, old: k.sha !== p.sha, dir: home(p.id) }] : [];
});

const adding = new Map<string, Promise<void>>();
/** Fetches only its skills' folders, at the commit on the shelf. Nothing in them is run, here or by git. */
export function addPlugin(id: string): Promise<void> {
  const going = adding.get(id) ?? fetchPlugin(id).finally(() => adding.delete(id));
  adding.set(id, going);
  return going;
}
async function fetchPlugin(id: string) {
  const p = stock().plugins.find((x) => x.id === id);
  if (!p) throw new Error("There's no plugin by that name.");
  if (!kept().some((k) => k.id === id) && kept().length >= MOST) throw new Error(`${MOST} plugins is the most there can be at once. Remove one you don't use.`);
  mkdirSync(path.join(DATA_DIR, "market"), { recursive: true, mode: 0o700 });
  const work = mkdtempSync(path.join(DATA_DIR, "market", ".new-"));
  try {
    const repo = path.join(work, "repo"), ready = path.join(work, "ready");
    mkdirSync(repo);
    try {
      await git(repo, ["init", "-q"]);
      await git(repo, ["remote", "add", "origin", `https://github.com/${p.repo}.git`]);
      await git(repo, ["sparse-checkout", "set", "--no-cone", "--", ...p.skills.map((s) => `/${s}/`)]);
      await git(repo, ["fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", p.sha]);
      await git(repo, ["-c", "core.symlinks=false", "checkout", "-q", p.sha]);
    } catch (e) {
      console.warn(`The plugin ${id} didn't download:`, (e as Error).message);
      throw new Error(`Couldn't download ${p.name} from GitHub. Check your internet connection and try again.`);
    }
    let room = 12_000_000;
    for (const s of p.skills) {
      const from = path.join(repo, s);
      if (!lstatSync(path.join(from, "SKILL.md"), { throwIfNoEntry: false })?.isFile()) continue;
      cpSync(from, path.join(ready, last(s)), { recursive: true, filter: (f) => {
        const at = lstatSync(f);
        return at.isDirectory() || (at.isFile() && at.size < 2_000_000 && (room -= at.size) >= 0);
      } });
    }
    if (!existsSync(ready)) throw new Error(`${p.name} came without any skills, so it wasn't added.`);
    rmSync(home(id), { recursive: true, force: true });
    renameSync(ready, home(id));
    const on = kept().find((k) => k.id === id)?.on ?? true;
    settings.set("plugins", [...kept().filter((k) => k.id !== id), { id, sha: p.sha, on }]);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
export const setPlugin = (id: string, on: boolean) => settings.set("plugins", kept().map((k) => (k.id === id ? { ...k, on } : k)));
export function removePlugin(id: string) {
  if (!kept().some((k) => k.id === id)) return;
  settings.set("plugins", kept().filter((k) => k.id !== id));
  rmSync(home(id), { recursive: true, force: true });
}

/* ---------- The official registry ---------- */

const REGISTRY = "https://registry.modelcontextprotocol.io/v0/servers";
const Given = z.object({ name: z.string().optional(), description: z.string().optional(), isRequired: z.boolean().optional(), isSecret: z.boolean().optional(), value: z.string().optional(), default: z.string().optional(), type: z.string().optional() });
const Listed = z.object({
  name: z.string().regex(/^[\w.-]+\/[\w.-]+$/).max(200), title: z.string().optional(), description: z.string().optional(), websiteUrl: z.string().optional(), repository: z.object({ url: z.string().optional() }).optional(),
  remotes: z.array(z.object({ type: z.string(), url: z.string(), headers: z.array(Given).optional() })).optional(),
  packages: z.array(z.object({ registryType: z.string(), identifier: z.string(), version: z.string().optional(), transport: z.object({ type: z.string() }).optional(), environmentVariables: z.array(Given).optional(), packageArguments: z.array(Given).optional(), runtimeArguments: z.array(Given).optional() })).optional(),
});

/** Who the registry checked it's from: the owner of a web address, or a GitHub account. */
const maker = (name: string) => {
  const parts = name.split("/")[0].split(".");
  return parts[0] === "io" && parts[1] === "github" ? { github: parts.slice(2).join(".") } : { site: parts.slice(0, 2).reverse().join(".") };
};
const clean = (s: string | undefined, most: number) => (s ?? "").replace(/[\s<>]+/g, " ").trim().slice(0, most);
/** A command's words are kept apart by spaces. */
const word = (s: string | undefined) => (s && /^\S{1,200}$/.test(s) ? s : null);

/** What the registry says about a server, as something a button can connect. Null when Launchpad couldn't start it. */
export function asPlugin(said: unknown): Plugin | null {
  const s = Listed.safeParse(said).data;
  if (!s) return null;
  const by = maker(s.name);
  const own = s.name.split("/")[1].toLowerCase().replace(/\b(mcp|server)\b/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 18).replace(/-$/, "") || "tools";
  const base = {
    id: `${own}-${createHash("sha256").update(s.name).digest("hex").slice(0, 4)}`, name: clean(s.title, 60) || s.name.split("/")[1], about: clean(s.description, 300), cat: "", from: s.name,
    by: by.github ?? by.site, icon: `/api/market/icon/${encodeURIComponent(s.name.split("/")[0])}`,
    home: [s.websiteUrl, s.repository?.url].find((u) => /^https:\/\/\S+$/.test(u ?? "")),
  };
  const field = (g: z.infer<typeof Given>, where: Field["where"], put?: string): Field => ({ key: g.name!, name: clean(g.description, 140) || g.name!, where, ...(where !== "arg" && (g.isSecret || /key|token|secret|password/i.test(g.name!)) ? { secret: true } : {}), ...(g.isRequired ? {} : { optional: true }), ...(put ? { put } : {}) });
  const named = (g: z.infer<typeof Given>) => /^[\w-]{1,100}$/.test(g.name ?? "");

  const remote = s.remotes?.find((r) => r.type === "streamable-http" && /^https:\/\/[^{}\s]+$/.test(r.url));
  if (remote) {
    const fields = (remote.headers ?? []).filter(named).filter((h) => h.isRequired || h.isSecret).map((h) => {
      const put = h.value?.replace(/\{[^}]+\}/, "{}");
      return field(h, "header", put && (put.match(/\{[^}]*\}/g)?.length ?? 0) === 1 && put !== "{}" ? put : undefined);
    });
    return { ...base, url: remote.url, how: fields.some((f) => !f.optional) ? "key" : "auto", ...(fields.length ? { fields } : {}) };
  }
  for (const p of s.packages ?? []) {
    const npm = p.registryType === "npm";
    // An exact version, so that new code never arrives unasked.
    if ((!npm && p.registryType !== "pypi") || (p.transport && p.transport.type !== "stdio") || !/^\d[\w.+-]*$/.test(p.version ?? "") || !/^(@[\w.-]+\/)?[\w.-]+$/.test(p.identifier)) continue;
    const fields = (p.environmentVariables ?? []).filter(named).filter((e) => e.isRequired || e.isSecret).map((e) => field(e, "env"));
    const args: (string | null)[] = (p.packageArguments ?? []).flatMap((a, i): (string | null)[] => {
      const flag = a.type === "named" ? [word(a.name)] : [];
      const set = a.value && !/\{/.test(a.value) ? a.value : undefined;
      if (set !== undefined) return [...flag, word(set)];
      if (!a.isRequired) return [];
      const key = `ARG${i}`;
      fields.push({ ...field({ ...a, name: key, description: a.description ?? a.name }, "arg") });
      return [...flag, `{${key}}`];
    });
    if (args.includes(null)) continue;
    return { ...base, command: [npm ? "npx -y" : "uvx", `${p.identifier}@${p.version}`, ...args].join(" "), how: fields.some((f) => !f.optional) ? "key" : "auto", ...(fields.length ? { fields } : {}) };
  }
  return null;
}

async function ask(url: string): Promise<unknown> {
  // It sometimes drops a connection it has just accepted.
  for (let tries = 0; ; tries++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(12_000) });
      if (!r.ok) throw new Error(`it answered ${r.status}`);
      return await r.json();
    } catch (e) {
      if (tries < 2) continue;
      console.warn("The MCP registry didn't answer:", (e as Error).message);
      throw new Error("The MCP registry isn't answering right now. What's on the shelf still works, and you can search again in a minute.");
    }
  }
}
/** Adds to a list that never grows past a size. */
const remember = <K, V>(map: Map<K, V>, key: K, value: V, most: number) => {
  map.delete(key);
  map.set(key, value);
  if (map.size > most) map.delete(map.keys().next().value!);
  return value;
};

const searches = new Map<string, { at: number; found: Plugin[] }>();
/** Servers from the registry that fit some words and aren't on the shelf. */
export async function findServers(words: string): Promise<Plugin[]> {
  const q = words.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !/^(mcp|server|for|the|and|with)$/.test(w)).slice(0, 6);
  if (!q.length) return [];
  const key = q.join(" "), before = searches.get(key);
  if (before && Date.now() - before.at < 10 * 60_000) return before.found;
  // The registry only looks for one piece of a name, so the longest word goes there and the others are checked here.
  const { servers } = z.object({ servers: z.array(z.object({ server: z.unknown() })).nullish() }).parse(await ask(`${REGISTRY}?version=latest&limit=100&search=${encodeURIComponent(q.toSorted((a, b) => b.length - a.length)[0])}`));
  const there = new Set(stock().mcps.map((p) => p.url ?? p.command));
  const all = (servers ?? []).flatMap((s) => asPlugin(s.server) ?? []).filter((p) => !there.has(p.url ?? p.command));
  // From the start of a word: "cider" isn't meant by "decider".
  const fits = (p: Plugin) => q.filter((w) => new RegExp(`(^|[^a-z0-9])${w}`).test(`${p.from} ${p.name} ${p.about}`.toLowerCase())).length;
  // Ones from a web address whose owner was checked come before those of a GitHub account.
  const score = (p: Plugin) => fits(p) * 4 + (/^(io\.github|ai\.smithery)\./.test(p.from!) || p.by === "smithery.ai" ? 0 : 2) + (p.url ? 1 : 0) - (p.how === "key" ? 1 : 0);
  const best = Math.max(1, ...all.map(fits));
  const found = all.filter((p) => fits(p) === best).sort((a, b) => score(b) - score(a)).slice(0, 48);
  return remember(searches, key, { at: Date.now(), found }, 50).found;
}
/** One of them, asked for again by name: what the page sends back isn't taken for it. */
export async function fromRegistry(name: string): Promise<Plugin> {
  const { name: exact } = z.object({ name: Listed.shape.name }).parse({ name });
  const { server } = z.object({ server: z.unknown() }).parse(await ask(`${REGISTRY}/${encodeURIComponent(exact)}/versions/latest`));
  const p = asPlugin(server);
  if (p?.from !== exact) throw new Error("Launchpad can't start that one by itself. Look for the command or address in its instructions, and add it by hand.");
  return p;
}

const icons = new Map<string, { type: string; data: ArrayBuffer } | null>();
/** The picture of whoever made a server in the registry. The page may only show what this server sends, and this asks just two places. */
export async function iconFor(of: string) {
  if (!/^[\w.-]{3,120}$/.test(of)) return null;
  const before = icons.get(of);
  if (before !== undefined) return before;
  const by = maker(`${of}/x`);
  const r = await fetch(by.github ? `https://github.com/${encodeURIComponent(by.github)}.png?size=64` : `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&size=64&url=https://${by.site}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  const type = (r?.headers.get("content-type") ?? "").split(";")[0];
  const data = r?.ok && /^image\/(png|jpeg|webp|gif|x-icon)$/.test(type) && Number(r.headers.get("content-length") ?? 0) < 100_000 ? await r.arrayBuffer().catch(() => null) : null;
  return remember(icons, of, data && data.byteLength < 100_000 ? { type, data } : null, 300);
}
