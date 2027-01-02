// @ts-check
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { PLUGINS } from "../server/plugins.ts";
import { CATEGORIES, EACH, FIRST, LETTERS, MARKETS, KINDS, NOT, PICKS, PLACED, LOGOS, SAID, SERVICES, SHELF, SINGLE } from "./market-picks.mjs";

/**
 * Builds the Marketplace's shelf: server/market.json and the icons in web/public/market.
 *   node scripts/market.mjs
 * Plugins come from public directories and repos, each held to one commit. MCP servers come from those plugins, the
 * official registry and the picks below. Each hosted one is asked how it signs people in, and left out if Launchpad
 * couldn't. Everything else in the registry is searched live (server/market.ts). Takes a few minutes, and keeps what
 * it has fetched in node_modules/.cache/market, so running it again is quick.
 */
const root = path.resolve(import.meta.dirname, "..");
const cache = path.join(root, "node_modules/.cache/market");
const icons = path.join(root, "web/public/market");
mkdirSync(cache, { recursive: true });
const run = promisify(execFile);

/* ---------- Fetching ---------- */

const once = new Map();
const hash = (/** @type {string} */ s) => createHash("sha1").update(s).digest("hex").slice(0, 16);
/** From the cache, or made and put there. */
async function kept(/** @type {string} */ what, /** @type {() => Promise<any>} */ make) {
  const file = path.join(cache, `${hash(what)}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const made = await make();
  if (made !== undefined) writeFileSync(file, JSON.stringify(made));
  return made;
}
const get = async (/** @type {string} */ url, /** @type {RequestInit} */ init = {}) => {
  for (let i = 0; ; i++) {
    try {
      return await fetch(url, { signal: AbortSignal.timeout(25_000), ...init });
    } catch (e) {
      if (i >= 2) throw e;
    }
  }
};
const json = (/** @type {string} */ url) => kept(url, async () => { const r = await get(url); return r.ok ? r.json() : null; });
async function inTurns(/** @type {any[]} */ list, /** @type {number} */ n, /** @type {(x: any) => Promise<void>} */ work) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) await work(list[i++]); }));
}

const git = (/** @type {string} */ dir, /** @type {string[]} */ ...args) => run("git", ["--git-dir", dir, ...args], { maxBuffer: 64e6, timeout: 180_000 }).then((r) => r.stdout);
const headOf = (/** @type {string} */ repo) => kept(`head ${repo}`, async () => (await run("git", ["ls-remote", `https://github.com/${repo}.git`, "HEAD"])).stdout.split("\t")[0]);
/** The list of files in a repo at one commit. What's in them is fetched when it's read. */
function files(/** @type {string} */ repo, /** @type {string} */ sha) {
  const key = `${repo} ${sha}`;
  if (!once.has(key)) once.set(key, (async () => {
    const dir = path.join(cache, "git", hash(key));
    if (!existsSync(path.join(dir, "fetched"))) {
      rmSync(dir, { recursive: true, force: true });
      await run("git", ["init", "-q", "--bare", dir]);
      await git(dir, "remote", "add", "origin", `https://github.com/${repo}.git`);
      await git(dir, "fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", sha);
      writeFileSync(path.join(dir, "fetched"), "");
    }
    return { dir, all: (await git(dir, "ls-tree", "-r", "--name-only", sha)).split("\n") };
  })());
  return once.get(key);
}

/* ---------- Words ---------- */

const KNOWN = { api: "API", aws: "AWS", ai: "AI", ui: "UI", ux: "UX", mcp: "MCP", sql: "SQL", php: "PHP", css: "CSS", seo: "SEO", crm: "CRM", cli: "CLI", sdk: "SDK", ios: "iOS", macos: "macOS", pdf: "PDF", docx: "Word documents", xlsx: "Excel workbooks", pptx: "PowerPoint slides", cds: "CDS", sap: "SAP", ml: "ML", llm: "LLM", qa: "QA", hr: "HR", ci: "CI", cd: "CD", gh: "GitHub", github: "GitHub", gitlab: "GitLab", postgresql: "PostgreSQL", mysql: "MySQL", mongodb: "MongoDB", posthog: "PostHog", hubspot: "HubSpot", paypal: "PayPal", openai: "OpenAI", nvidia: "NVIDIA", amd: "AMD", ui5: "UI5", javascript: "JavaScript", typescript: "TypeScript", jvm: "JVM", dotnet: ".NET", figma: "Figma", workos: "WorkOS", clickhouse: "ClickHouse", clickup: "ClickUp", coderabbit: "CodeRabbit", circleci: "CircleCI", planetscale: "PlanetScale", cockroachdb: "CockroachDB", duckdb: "DuckDB", matlab: "MATLAB", tdd: "TDD", saas: "SaaS", and: "and", for: "for", with: "with", to: "to", of: "of", on: "on", in: "in", the: "the" };
const titled = (/** @type {string} */ slug) => {
  const words = slug.replace(/-(mcp-server|mcp|plugin|skills?|ai-toolkit|agent-skills|for-claude-code|for-claude-platform)$/g, "").split(/[-_ ]+/).map((w) => /** @type {Record<string, string>} */ (KNOWN)[w.toLowerCase()] ?? w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
/** One or two whole sentences that fit a card, in plain characters. */
function brief(/** @type {string | undefined} */ text, most = 150) {
  const s = (text ?? "").replace(/[`*_#<>]/g, "").replace(/^use (this skill )?when(ever)? (the user |you )?((asks?|wants?|needs?) )?(to )?/i, "").replace(/[;.]?\s*\b(use|trigger) (this |it )?(skill )?when\b.*$/is, "").replace(/ (directly )?(from|in|into|inside|within|for|with|to) (Claude( Code| Cowork)?|Codex)\b/g, "").replace(/^Official \w+( Code)? plugin for/, "For").replace(/\bClaude( Code| Cowork)?\b(?! (API|Platform|Cowork))(?!\.)/g, "Launchpad").replace(/\s+[—–-]\s+/g, ", ").replace(/\s*·\s*/g, ", ").replace(/\s+/g, " ").trim();
  const sentence = /^.{30,}?[.!?](?=\s|$)/.exec(s)?.[0] ?? s;
  return (sentence.length <= most ? sentence : `${sentence.slice(0, most).replace(/[\s,;:]+\S*$/, "")}…`).replace(/^./, (c) => c.toUpperCase());
}
const slug = (/** @type {string} */ s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "");
const WHO = /** @type {Record<string, string>} */ ({ openai: "OpenAI", anthropics: "Anthropic", arjun988: "Arjun", "gamedev-skills": "gamedev-skills", obsidianmd: "Obsidian", googleworkspace: "Google", timescale: "Timescale" });
/** Where the directory files it, when that says enough. */
const placed = (/** @type {string} */ id, /** @type {string | undefined} */ kind) => /** @type {Record<string, string>} */ (LETTERS)[PLACED.find(([, ids]) => ids.split(" ").includes(id))?.[0] ?? /** @type {Record<string, string>} */ (KINDS)[(kind ?? "").toLowerCase()]];
const categoryOf = (/** @type {string} */ name, /** @type {string} */ text) => (CATEGORIES.find(([c, re]) => c !== "Coding" && re.test(name)) ?? CATEGORIES.find(([, re]) => re.test(`${name} ${text}`)))?.[0] ?? "Coding";

/* ---------- Icons ---------- */

const PICTURE = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/x-icon": "ico", "image/vnd.microsoft.icon": "ico" };
const siteOf = (/** @type {string} */ url) => {
  try {
    return new URL(url).hostname.replace(/^(www|mcp|api|app|apps|docs|dev|developers?|builder)\./, "");
  } catch {
    return "";
  }
};
const SHARED_HOSTS = /(^|\.)(github\.(com|io)|githubusercontent\.com|npmjs\.com|pypi\.org|vercel\.app|netlify\.app|fly\.dev|workers\.dev|googleapis\.com|amazonaws\.com|api\.aws)$/;
const favicon = (/** @type {string} */ site) => `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&size=64&url=https://${site}`;
const made = new Map();
/** Where the picture can't be told from the address. */
const OURS = /** @type {Record<string, string>} */ ({ github: "github.com", playwright: "playwright.dev", firebase: "firebase.google.com" });
const sited = (/** @type {string} */ site) => first([[site, favicon(site)]]);
/** Downloads the first of these that there is, and gives back its file's name. */
async function icon(/** @type {string[]} */ sites, /** @type {string | undefined} */ owner) {
  const tries = [...new Set(sites.map(siteOf).filter((s) => s && !SHARED_HOSTS.test(s)))].flatMap((s) => {
    const parent = s.split(".").slice(-2).join(".");
    return [s, ...(parent !== s && parent.length > 6 ? [parent] : [])];
  }).map((s) => [s, favicon(s)]);
  const logo = /** @type {Record<string, string>} */ (LOGOS)[owner ?? ""];
  if (logo) tries.push([logo, favicon(logo)]);
  if (owner) tries.push([`by-${owner.toLowerCase()}`, `https://github.com/${owner}.png?size=64`]);
  return first(tries);
}
async function first(/** @type {string[][]} */ tries) {
  for (const [key, url] of tries) {
    if (!made.has(key)) made.set(key, kept(`icon ${key}`, async () => {
      const r = await get(url).catch(() => null);
      const type = /** @type {Record<string, string>} */ (PICTURE)[(r?.headers.get("content-type") ?? "").split(";")[0]];
      const data = r?.ok && type ? Buffer.from(await r.arrayBuffer()) : null;
      return data && data.length > 100 && data.length < 60_000 ? { file: `${key}.${type}`, data: data.toString("base64") } : null;
    }));
    const found = await made.get(key);
    if (found) return writeFileSync(path.join(icons, found.file), Buffer.from(found.data, "base64")), found.file;
  }
  return null;
}

/* ---------- Plugins ---------- */

const list = /** @type {any[]} */ ([]);
for (const [repo, file] of MARKETS) {
  const sha = await headOf(repo);
  const { plugins } = await json(`https://raw.githubusercontent.com/${repo}/${sha}/${file}`);
  for (const p of plugins) {
    const from = typeof p.source === "string" ? { source: "local", path: p.source } : p.source;
    const local = !from.url && from.path;
    if (!local && !/^https:\/\/github\.com\//.test(from.url ?? "") && !from.repo) continue;
    const place = local ? repo : from.repo ?? from.url.replace(/^https:\/\/github\.com\/|\.git$/g, "");
    list.push({ name: p.name, about: p.description, by: p.author?.name, home: p.homepage, given: p.skills, category: p.category, repo: place, sha: local ? sha : from.sha ?? await headOf(place), dir: (from.path ?? "").replace(/^\.\/?/, "").replace(/\/$/, ""), servers: p.mcpServers });
  }
}
for (const [repo, [title, about]] of Object.entries(SINGLE)) list.push({ name: title, title, about, repo, sha: await headOf(repo), dir: "" });
for (const [repo, dir] of EACH) {
  const sha = await headOf(repo);
  const { all } = await files(repo, sha);
  for (const f of all) if (f.startsWith(`${dir}/`) && /^[^/]+\/SKILL\.md$/.test(f.slice(dir.length + 1))) list.push({ name: f.slice(dir.length + 1).split("/")[0], repo, sha, dir, only: path.posix.dirname(f) });
}

const ASIDE = /(^|\/)(deprecated|fixtures?|registry|tests?|examples?|internal|templates?|node_modules|\.github|\.cursor|\.gemini|\.opencode|evals?)(\/|$)/;
const plugins = /** @type {any[]} */ ([]);
const brought = /** @type {any[]} */ ([]);
await inTurns(list.filter((p) => !NOT.test(p.name)), 10, async (p) => {
  try {
    const { dir, all } = await files(p.repo, p.sha);
    const pre = p.dir ? `${p.dir}/` : "";
    const mine = all.filter((/** @type {string} */ f) => f.startsWith(pre)).map((/** @type {string} */ f) => f.slice(pre.length));
    const show = (/** @type {string} */ f) => kept(`file ${p.repo} ${p.sha} ${f}`, () => git(dir, "show", `${p.sha}:${f}`).catch(() => null));
    const read = async (/** @type {string} */ f) => { try { return mine.includes(f) ? JSON.parse(await show(pre + f)) : null; } catch { return null; } };
    const about = p.only ? null : (await read(".codex-plugin/plugin.json")) ?? (await read(".claude-plugin/plugin.json"));
    let skills = p.only ? [p.only] : mine.filter((/** @type {string} */ f) => f.endsWith("/SKILL.md") && !ASIDE.test(f)).map((/** @type {string} */ f) => path.posix.dirname(f));
    if (!p.only) {
      const named = [p.given ?? about?.skills ?? []].flat().filter((s) => typeof s === "string").map((s) => s.replace(/^\.\/?/, "").replace(/\/$/, "")).filter(Boolean);
      const within = (/** @type {string[]} */ roots) => skills.filter((/** @type {string} */ s) => roots.some((r) => s === r || s.startsWith(`${r}/`)));
      skills = within(named).length ? within(named) : within(["skills"]).length ? within(["skills"]) : skills;
      // The same skill is often there once for each editor.
      skills = [...new Map(skills.map((/** @type {string} */ s) => [path.posix.basename(s), s])).values()].filter((s) => /^[a-z0-9][a-z0-9-]{0,63}$/i.test(path.posix.basename(s))).map((s) => pre + s);
    }
    if (!skills.length && !p.servers && !mine.includes(".mcp.json") && !about?.mcpServers) return;
    const front = p.only ? /^---\r?\n([\s\S]*?)\r?\n---/.exec((await show(`${p.only}/SKILL.md`)) ?? "")?.[1] ?? "" : "";
    const said = p.about ?? about?.interface?.shortDescription ?? about?.description ?? /^description:\s*(?:[>|][+-]?\s*)?(.+)$/m.exec(front)?.[1]?.replace(/^["']|["']$/g, "");
    const title = (p.title ?? about?.interface?.displayName ?? titled(p.name)).replace(/^\d+ /, "");
    const home = p.home ?? about?.interface?.websiteURL ?? about?.homepage ?? `https://github.com/${p.repo}`;
    const raw = about?.mcpServers ?? p.servers;
    const servers = (await read(".mcp.json")) ?? (typeof raw === "string" ? await read(raw.replace(/^\.\//, "")) : raw);
    const entry = { id: slug(p.name), name: title, about: brief(said), by: p.by ?? about?.author?.name ?? WHO[p.repo.split("/")[0]] ?? p.repo.split("/")[0], home, cat: placed(slug(p.name), p.category) ?? categoryOf(title, said ?? ""), repo: p.repo, sha: p.sha, skills: skills.slice(0, 60), from: p.repo };
    for (const [n, s] of Object.entries(servers?.mcpServers ?? servers ?? {})) if (s && typeof s === "object" && (s.url || s.command)) brought.push({ n, s, p: entry });
    if (skills.length && entry.about) plugins.push(entry);
  } catch (e) {
    console.warn(`Left out ${p.name}: ${String(/** @type {Error} */ (e).message).slice(0, 160)}`);
  }
});
/** The first directory that has one wins, in the order above. */
const rankOf = (/** @type {any} */ x) => { const i = list.findIndex((p) => p.repo === x.repo && slug(p.name) === x.id); return i < 0 ? 1e6 : i; };
const unique = [...new Map(plugins.sort((a, b) => rankOf(b) - rankOf(a)).map((p) => [p.id, p])).values()].filter((p, _, all) => !all.some((q) => q !== p && q.name.toLowerCase() === p.name.toLowerCase() && rankOf(q) < rankOf(p)));

/* ---------- MCP servers ---------- */

const JSONRPC = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "launchpad", version: "1.0.0" } } });
/** How a hosted server lets people in: "open", "login" if Launchpad can introduce itself there, or null if it can't. */
const asked = (/** @type {string} */ url) => kept(`asks ${url}`, async () => {
  const head = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  const r = await get(url, { method: "POST", headers: head, body: JSONRPC }).catch(() => null);
  if (!r) return null;
  void r.body?.cancel().catch(() => {});
  if (!r.ok && r.status !== 401 && r.status !== 403) return null;
  const at = new URL(url);
  const named = /resource_metadata="?([^",\s]+)/.exec(r.headers.get("www-authenticate") ?? "")?.[1];
  const about = async (/** @type {(string | undefined)[]} */ places) => {
    for (const u of places) {
      const a = u && /^https:/.test(u) ? await get(u).catch(() => null) : null;
      const j = a?.ok ? await a.json().catch(() => null) : null;
      if (j) return j;
    }
    return null;
  };
  const tail = at.pathname === "/" ? "" : at.pathname;
  const resource = await about([named, `${at.origin}/.well-known/oauth-protected-resource${tail}`, `${at.origin}/.well-known/oauth-protected-resource`]);
  if (r.ok && !resource) return "open";
  const issuer = new URL(resource?.authorization_servers?.[0] ?? at.origin), sub = issuer.pathname === "/" ? "" : issuer.pathname.replace(/\/$/, "");
  const server = await about([`${issuer.origin}/.well-known/oauth-authorization-server${sub}`, `${issuer.origin}/.well-known/openid-configuration${sub}`, `${issuer.origin}${sub}/.well-known/openid-configuration`]);
  return server?.registration_endpoint ? "login" : null;
});
const latest = async (/** @type {{npm?: string, pypi?: string}} */ w) => (w.npm ? (await json(`https://registry.npmjs.org/${w.npm.replace("/", "%2f")}/latest`))?.version : (await json(`https://pypi.org/pypi/${w.pypi}/json`))?.info?.version);
const repoOwner = (/** @type {string | undefined} */ url) => /github\.com[/:]([\w.-]+)\//.exec(url ?? "")?.[1];

const servers = /** @type {any[]} */ ([]);
const taken = new Set(PLUGINS.map((p) => p.id));
const reached = (/** @type {any} */ e) => e.url?.replace(/^https:\/\/|[/?].*$/g, "") ?? e.command.split(" ").filter((/** @type {string} */ a) => !/^(npx|uvx|-y)$/.test(a)).join(" ");
const hosts = new Set(PLUGINS.map(reached));
const add = (/** @type {any} */ e) => {
  if (taken.has(e.id) || hosts.has(reached(e))) return;
  taken.add(e.id);
  hosts.add(reached(e));
  servers.push(e);
};
for (const [id, name, about, cat, w] of PICKS) {
  const version = w.tool ? "" : await latest(w);
  if (!w.tool && !version) { console.warn(`Left out ${id}: it isn't in its registry`); continue; }
  const pack = `${w.npm ?? w.pypi}@${version}`, rest = w.args ?? [];
  const command = w.tool ? [`launchpad:${w.tool}-mcp-server`, ...rest] : w.npm ? ["npx", "-y", pack, ...rest] : ["uvx", ...(rest.includes("{package}") ? rest.map((a) => (a === "{package}" ? pack.replace("@", "==") : a)) : [pack, ...rest])];
  const fields = (w.fields ?? []).map((f) => ({ where: "env", ...f }));
  const by = w.by ? w.by : repoOwner(w.npm ? (await json(`https://registry.npmjs.org/${w.npm.replace("/", "%2f")}/latest`))?.repository?.url : Object.values((await json(`https://pypi.org/pypi/${w.pypi}/json`))?.info?.project_urls ?? {}).find((u) => /github\.com/.test(String(u)))) ?? (w.npm ?? w.pypi);
  add({ id, name, about, by, home: w.home, cat, how: fields.length ? "key" : "open", command: command.join(" "), ...(w.env ? { env: w.env } : {}), ...(fields.length ? { fields } : {}), ...(w.note ? { note: w.note } : {}), sites: [w.home], owner: by });
}
/** What was typed in by hand for one server, over what its source says. */
const worded = (/** @type {string} */ key) => {
  const [, id, name, letter, about, need, note] = SHELF.find((r) => r[0] === key) ?? [];
  if (!id) return null;
  const fields = (need ?? "").split(",").filter(Boolean).map((f) => { const [k, label] = f.split("="); return { key: k, name: label, where: k === "Authorization" ? "header" : "env", ...(/PASSWORD|SECRET|Authorization/.test(k) ? { secret: true } : {}) }; });
  return { id, name, about, cat: /** @type {Record<string, string>} */ (LETTERS)[letter], ...(fields.length ? { fields } : {}), ...(note ? { note } : {}) };
};
await inTurns(brought, 12, async (b) => {
  const { n, s, p } = b;
  const text = JSON.stringify(s);
  if (/PLUGIN_ROOT|PLUGIN_DATA|git\+|\/mnt\//.test(text)) return;
  const fields = /** @type {any[]} */ ([]);
  const env = /** @type {Record<string, string>} */ ({});
  for (const [where, values] of /** @type {const} */ ([["header", s.headers], ["env", s.env]])) for (const [k, v] of Object.entries(values ?? {})) {
    const hole = /\$\{(?:user_config\.)?(\w+)(?::-([^}]*))?\}/.exec(String(v));
    if (!hole) { if (where === "env") env[k] = String(v); continue; }
    if (hole[2] !== undefined) { if (where === "env" && hole[2]) env[k] = hole[2]; continue; }
    fields.push({ key: k, name: titled((where === "header" ? hole[1] : k).toLowerCase().replaceAll("_", "-")), where, secret: /KEY|TOKEN|SECRET|PASS|AUTH|DSN|URI/i.test(k + hole[1]), ...(where === "header" ? { put: String(v).replace(hole[0], "{}") } : {}) });
  }
  const words = worded(n);
  if (!words) return;
  const wants = words.fields?.map((f) => ({ ...f, ...(fields.find((g) => g.key === f.key)?.put ? { put: fields.find((g) => g.key === f.key).put } : {}) })) ?? [];
  const base = { ...words, by: p.by, home: p.home, sites: [s.url, p.home].filter(Boolean), owner: p.repo.split("/")[0], ...(wants.length ? { fields: wants } : {}) };
  if (s.url) {
    if (/\$\{/.test(s.url)) return;
    const how = wants.length ? "key" : await asked(s.url);
    const site = siteOf(s.url).split(".").slice(-2).join(".");
    if (how) b.made = { ...base, ...(wants.length ? {} : { by: site }), how, url: s.url.replace(/\?(client|src|utm_source|toolsets)=[^&]*$/, "") };
    return;
  }
  if (!["npx", "uvx"].includes(s.command) || /\$\{|\$\//.test(JSON.stringify(s.args ?? []))) return;
  const args = (s.args ?? []).filter((/** @type {string} */ a) => a !== "-y" && a !== "--yes");
  const at = args.findIndex((/** @type {string} */ a, /** @type {number} */ i) => !a.startsWith("-") && !/^(--python|--with)$/.test(args[i - 1] ?? ""));
  const [, pack, tag] = /^((?:@[\w.-]+\/)?[\w.-]+?)(?:(?:@|==)(.+))?$/.exec(args[at] ?? "") ?? [];
  if (!pack) return;
  const version = tag && /^\d/.test(tag) ? tag : await latest(s.command === "npx" ? { npm: pack } : { pypi: pack });
  if (!version) return;
  args[at] = `${pack}${args[at - 1] === "--from" ? "==" : "@"}${version}`;
  b.made = { ...base, how: wants.length ? "key" : "open", command: [s.command, ...(s.command === "npx" ? ["-y"] : []), ...args].join(" "), ...(Object.keys(env).length ? { env } : {}) };
});
for (const b of brought) if (b.made) add(b.made);
for (const [name] of SHELF.filter((r) => r[0].includes("/"))) {
  const s = (await json(`https://registry.modelcontextprotocol.io/v0/servers/${encodeURIComponent(name)}/versions/latest`))?.server;
  const url = s?.remotes?.find((/** @type {any} */ r) => r.type === "streamable-http")?.url;
  const how = url && !/\{/.test(url) && (await asked(url));
  if (!how) { console.warn(`Left out ${name}: Launchpad can't sign in there`); continue; }
  const site = name.split("/")[0].split(".").slice(0, 2).reverse().join(".");
  add({ ...worded(name), by: site, home: `https://${site}`, how, url, sites: [`https://${site}`, `https://${site.split(".")[0]}.com`] });
}

for (const [kind, all] of /** @type {const} */ ([["plugins", unique], ["mcps", [...PLUGINS, ...servers]]])) for (const id of FIRST[kind]) if (!all.some((x) => x.id === id)) throw new Error(`${id} is listed first but isn't on the shelf.`);
/** Which servers go with a plugin. */
const at = new Map([...PLUGINS, ...servers].map((x) => [reached(x), x.id]));
for (const b of brought) {
  const id = b.s.url ? at.get(reached({ url: b.s.url })) : b.made && at.get(reached(b.made));
  const p = id && unique.find((u) => u.id === b.p.id);
  if (p && !(p.with ??= []).includes(id) && p.with.length < 8) p.with.push(id);
}

/* ---------- Writing it down ---------- */

rmSync(icons, { recursive: true, force: true });
mkdirSync(icons, { recursive: true });
await inTurns(unique, 12, async (p) => {
  const [, site, words] = SAID.find(([id]) => id === p.id) ?? [];
  if (words) p.about = words;
  p.icon = await icon([site ? `https://${site}` : "", p.home], p.repo.split("/")[0]);
});
await inTurns(servers, 12, async (s) => { s.icon = OURS[s.id] ? await sited(OURS[s.id]) : await icon(s.sites, s.owner && /^[\w-]+$/.test(s.owner) ? s.owner : undefined); });
const own = /** @type {Record<string, string | null>} */ ({});
/** The ones in server/plugins.ts, and what Launchpad itself sets up. */
for (const p of PLUGINS) own[p.id] = OURS[p.id] ? await sited(OURS[p.id]) : await icon([p.url ?? "", p.fields?.[0].page ?? "", `https://${p.id}.com`].filter(Boolean), undefined);
for (const [id, home] of Object.entries(SERVICES)) own[`app:${id}`] = await icon([home], undefined);

const byName = (/** @type {any} */ a, /** @type {any} */ b) => a.name.localeCompare(b.name);
const tidy = (/** @type {any} */ x) => Object.fromEntries(Object.entries(x).filter(([k]) => !["from", "sites", "owner"].includes(k)));
const shelf = { made: new Date().toISOString().slice(0, 10), first: FIRST, own, plugins: unique.map(tidy).sort(byName), mcps: servers.map(tidy).sort(byName) };
// One entry to a line, so that a refresh shows what changed.
const lines = (/** @type {any[]} */ l) => `[\n${l.map((x) => `    ${JSON.stringify(x)}`).join(",\n")}\n  ]`;
writeFileSync(path.join(root, "server/market.json"), `{\n  "made": ${JSON.stringify(shelf.made)},\n  "first": ${JSON.stringify(FIRST)},\n  "own": ${JSON.stringify(own)},\n  "plugins": ${lines(shelf.plugins)},\n  "mcps": ${lines(shelf.mcps)}\n}\n`);
const size = readdirSync(icons).reduce((n, f) => n + readFileSync(path.join(icons, f)).length, 0);
const without = [...shelf.plugins, ...shelf.mcps].filter((x) => !x.icon).map((x) => x.id);
console.log(`${shelf.plugins.length} plugins, ${shelf.mcps.length} MCP servers besides the ${PLUGINS.length} in server/plugins.ts, ${readdirSync(icons).length} icons (${Math.round(size / 1000)} kB)${without.length ? `. No icon: ${without.join(", ")}` : ""}`);
