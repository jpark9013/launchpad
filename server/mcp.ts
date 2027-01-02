import { mkdirSync } from "node:fs";
import path from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { z } from "zod";
import { DATA_DIR, WEB } from "./config.ts";
import { settings } from "./db.ts";
import type { Picture } from "./files.ts";
import { forgetLogin, signedFetch, startLogin, stopLogin } from "./mcplogin.ts";
import { patterns } from "./patterns.ts";
import { fromRegistry, listing } from "./market.ts";
import { toolPath } from "./platform.ts";
import { type ToolName, tool } from "./tools.ts";
import type { McpServer, McpTool } from "./types.ts";
import { vault } from "./vault.ts";

/**
 * Extra tools for every model, from MCP servers the person adds: on the page they're plugins. All
 * of them are reached through the client here. What a server offers is remembered, so nothing
 * starts until a model uses it.
 */
export const mcpServers = () => settings.get<McpServer[]>("mcp", []);
const save = (list: McpServer[]) => settings.set("mcp", list);
const secretsOf = (s: McpServer) => Object.fromEntries(s.secrets.map((n) => [n, vault.get("mcp", `${s.name} ${n}`) ?? ""]));

/* ---------- Adding one ---------- */

const Entry = z.object({ url: z.string().optional(), serverUrl: z.string().optional(), command: z.string().optional(), args: z.array(z.string()).default([]), env: z.record(z.string(), z.string()).default({}), headers: z.record(z.string(), z.string()).default({}) });
type Entry = z.input<typeof Entry>;
const nameOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "tools";

/** Reads what a server's instructions give: its settings as JSON, its address, or the command that starts it. */
export function readMcp(text: string, key = ""): { name: string; entry: Entry }[] {
  const given = text.trim();
  if (given.startsWith("{") || given.startsWith('"')) {
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(given.startsWith("{") ? given : `{${given.replace(/,\s*$/, "")}}`);
    } catch {
      throw new Error("That looks like JSON but isn't complete. Copy the whole block, brackets included.");
    }
    const all = (json.mcpServers ?? json.servers ?? (json.url || json.command ? { [nameOf(String(json.name ?? json.url ?? json.command))]: json } : json)) as Record<string, Entry>;
    return Object.entries(all).map(([name, entry]) => ({ name: nameOf(name), entry }));
  }
  if (/^https?:\/\/\S+$/.test(given)) {
    const name = nameOf(new URL(given).hostname.replace(/^(mcp|api|www)\./, "").replace(/\.[^.]+$/, ""));
    return [{ name, entry: { url: given, headers: key ? { Authorization: `Bearer ${key}` } : {} } }];
  }
  const words = [...given.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  const env: Record<string, string> = {};
  while (/^[A-Z][A-Z0-9_]*=/.test(words[0] ?? "")) {
    const [name, ...rest] = words.shift()!.split("=");
    env[name] = rest.join("=");
  }
  const [command, ...args] = words;
  if (!command || !args.length) throw new Error("Paste the server's address, the command that starts it, or the JSON from its instructions.");
  const about = args.find((a) => !a.startsWith("-") && !["run", "dlx", "exec"].includes(a)) ?? command;
  return [{ name: nameOf(about.replace(/@[\d.]+$|@latest$/, "").replace(/^@([^/]+)\/(mcp)$/, "$1").replace(/^.*[\\/]/, "").replace(/\.\w+$/, "").replace(/\b(mcp|server)\b/g, "")), entry: { command, args, env } }];
}

/** The one Launchpad offers, at the version that was looked at. */
const REVIEWED: Record<string, string> = { "@playwright/mcp": "0.0.88" };
const published = async (name: string, tag: string) => {
  const r = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2f")}/${encodeURIComponent(tag)}`, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
  const { version } = r?.ok ? ((await r.json()) as { version?: string }) : {};
  if (!version) throw new Error(`Couldn't find which version of ${name} that is. Put an exact one after it, like ${name}@1.2.3.`);
  return version;
};
/** Names one exact version of what npx downloads, so that new code never arrives unasked: these programs run outside the sandbox. */
export async function pin(command: string | undefined, args: string[], find = published): Promise<string[]> {
  if (!command || !/^(npx|bunx|pnpx)(\.cmd)?$/.test(path.basename(command))) return args;
  const flag = args.findIndex((a) => /^(-p|--package)$/.test(a));
  const at = flag >= 0 ? flag + 1 : args.findIndex((a) => !a.startsWith("-"));
  const [, name, tag] = /^((?:@[\w.-]+\/)?[\w.-]+)(?:@(.+))?$/.exec(args[at] ?? "") ?? [];
  if (!name || /^\d+\.\d+\.\d+/.test(tag ?? "")) return args;
  return args.with(at, `${name}@${(!tag || tag === "latest") && REVIEWED[name] ? REVIEWED[name] : await find(name, tag ?? "latest")}`);
}
/** For ones added before versions were pinned. */
export async function pinAll() {
  for (const { name } of mcpServers()) {
    const s = mcpServers().find((x) => x.name === name)!;
    try {
      const args = await pin(s.command, s.args ?? []);
      if (args !== s.args && s.command) save(mcpServers().map((x) => (x.name === name ? { ...x, args } : x)));
    } catch (e) {
      console.warn(`${name} isn't pinned to a version yet:`, (e as Error).message);
    }
  }
}

/** Settings such as an address or a folder. Anything else is kept as a secret. */
const isPlain = (v: string) => /^(https?:\/\/[^@?]+|[/~.]\S*|[\w.-]{0,11})$/.test(v);

/** Adds what was pasted. One that wants a sign-in opens its page, and is added once the person has agreed there. */
export async function addMcp(text: string, key?: string) {
  const found = readMcp(text, key);
  if (!found.length) throw new Error("There's no server in that.");
  for (const { name, entry } of found) {
    const e = Entry.parse(entry);
    const url = e.url ?? e.serverUrl;
    if (!url && !e.command) throw new Error(`${name} has neither an address nor a command.`);
    if (url && !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error("The address has to start with https://");
    if ([url ?? "", ...e.args].some((a) => patterns.some(([, re]) => re.test(a)))) throw new Error("There's a key inside that address or command, where other programs could read it. Give it as an environment variable or header instead.");
    const values = url ? e.headers : e.env;
    const blank = Object.entries(values).find(([, v]) => !v || /^<.*>$|^\$\{?\w+|\byour[-_ ]|xxx/i.test(v));
    if (blank) throw new Error(`${blank[0]} is still a placeholder. Put your own key there first.`);
    const secrets = Object.keys(values).filter((k) => !isPlain(values[k]));
    const server: McpServer = { name, on: true, ...(url ? { url } : { command: e.command, args: await pin(e.command, e.args) }), plain: Object.fromEntries(Object.entries(values).filter(([k]) => !secrets.includes(k))), secrets, tools: [] };
    try {
      await admit(server, values);
    } catch (e) {
      if (!url || Object.keys(values).length || !(e instanceof Refused) || WEB) throw e;
      await signIn(server);
    }
  }
}

/** One from the Marketplace: off its shelf by name, or by the name it has in the official registry. */
export async function connectPlugin(id: string, given: Record<string, string> = {}, from?: string) {
  const p = from ? await fromRegistry(from) : listing(id);
  if (!p) throw new Error("There's no MCP server by that name.");
  const fields = (p.fields ?? []).map((f) => ({ ...f, value: given[f.key]?.trim() ?? "" }));
  const missing = fields.find((f) => !f.value && !f.optional);
  if (missing) throw new Error(`Fill in "${missing.name.split(",")[0]}" first.`);
  const filled = fields.filter((f) => f.value);
  const [command, ...args] = p.command?.split(" ").map((a) => filled.reduce((t, f) => (f.where === "arg" ? t.replace(`{${f.key}}`, () => f.value) : t), a)) ?? [];
  const sent = Object.fromEntries(filled.filter((f) => f.where !== "arg").map((f) => [f.key, f.put ? f.put.replace("{}", () => f.value) : f.value]));
  const secrets = filled.filter((f) => f.where !== "arg" && f.secret).map((f) => f.key);
  const server: McpServer = {
    name: p.id, on: true, ...(from ? { title: p.name, icon: p.icon } : {}), ...(p.url ? { url: p.url } : { command, args }),
    plain: { ...p.env, ...Object.fromEntries(Object.entries(sent).filter(([k]) => !secrets.includes(k))) }, secrets, tools: [],
    // What the person allowed before still holds when they sign in again.
    careful: mcpServers().find((s) => s.name === p.id)?.careful ?? (p.how === "auto" ? Boolean(p.command || filled.length) : p.how !== "open" && !p.harmless),
  };
  if (p.how === "login") return signIn(server);
  await admit(server, { ...server.plain, ...sent }).catch((e) => {
    if (p.how !== "auto" || !p.url || filled.length || !(e instanceof Refused) || WEB) throw e;
    return signIn({ ...server, careful: true });
  });
}
const signIn = (server: McpServer) => startLogin(server.name, server.url!, (login) => admit({ ...server, login }, {})).then((page) => (page ? undefined : admit(server, {})));

class Refused extends Error {}
/** Tries it, and only then remembers it, in place of an earlier one by that name. */
async function admit(server: McpServer, values: Record<string, string>) {
  const { name } = server;
  const { client, tools } = await dial(server, values).catch((err: Error) => {
    if ((err as { code?: number }).code === 401 || /\b401\b|unauthorized/i.test(err.message)) throw new Refused(`${name} ${server.secrets.length ? "didn't accept that key." : "wants a sign-in or a key."}`);
    throw new Error(`${name} didn't answer: ${err.message.slice(0, 300)}`);
  });
  await client.close().catch(() => {});
  if (!tools.length) throw new Error(`${name} answered but offers no tools.`);
  void hangUp(name);
  const all = mcpServers();
  const at = all.findIndex((s) => s.name === name);
  for (const n of all[at]?.secrets ?? []) vault.delete("mcp", `${name} ${n}`);
  if (!server.login) forgetLogin(name);
  for (const n of server.secrets) vault.set("mcp", `${name} ${n}`, values[n]);
  save(at < 0 ? [...all, { ...server, tools }] : all.with(at, { ...server, tools }));
}
const change = (name: string, patch: Partial<McpServer>) => save(mcpServers().map((s) => (s.name === name ? { ...s, ...patch } : s)));
export function removeMcp(name: string) {
  stopLogin(name);
  const s = mcpServers().find((x) => x.name === name);
  if (!s) return;
  void hangUp(name);
  for (const n of s.secrets) vault.delete("mcp", `${name} ${n}`);
  forgetLogin(name);
  save(mcpServers().filter((x) => x.name !== name));
}
/** Turns one off and on, or lets models use the tools that change things. */
export function setMcp(name: string, patch: Pick<Partial<McpServer>, "on" | "careful">) {
  if (patch.on === false) void hangUp(name);
  change(name, patch);
}

/* ---------- Using them ---------- */

async function dial(s: McpServer, secrets: Record<string, string>) {
  const values = { ...s.plain, ...secrets };
  let { login } = s;
  const cwd = path.join(DATA_DIR, "mcp");
  mkdirSync(cwd, { recursive: true, mode: 0o700 });
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const [program, ...first] = s.url ? [""] : await starts(s.command!);
  const transport = s.url
    ? new (await import("@modelcontextprotocol/sdk/client/streamableHttp.js")).StreamableHTTPClientTransport(new URL(s.url), { requestInit: { headers: values }, ...(login ? { fetch: signedFetch(s.name, () => login!, (l) => change(s.name, { login: (login = l) })) } : {}) })
    : new (await import("@modelcontextprotocol/sdk/client/stdio.js")).StdioClientTransport({ command: program, args: [...first, ...(s.args ?? [])], cwd, stderr: "ignore", env: { ...basics(), ...values } });
  const client = new Client({ name: "launchpad", version: "1.0.0" });
  try {
    await client.connect(transport, { timeout: s.command && !s.tools.length ? 240_000 : 60_000 }); // the first time it has to be downloaded
    const { tools } = await client.listTools();
    return { client, tools: tools.slice(0, 100).map((t): McpTool => ({ name: t.name, description: (t.description ?? "").slice(0, 1500), schema: t.inputSchema, reads: t.annotations?.readOnlyHint === true })) };
  } catch (e) {
    await client.close().catch(() => {});
    throw e;
  }
}
/** Programs Launchpad brings by itself when this computer doesn't have them: uvx, and ones named launchpad:something. */
async function starts(command: string): Promise<string[]> {
  if (command === "uvx") return [...(await tool("uv")), "tool", "run"];
  return command.startsWith("launchpad:") ? tool(command.slice(10) as ToolName) : [command];
}
/** The few variables a program needs to start. None of Launchpad's own settings are among them. */
export const basics = () => {
  const keep = ["HOME", "USER", "LOGNAME", "LANG", "TMPDIR", "SHELL", "APPDATA", "LOCALAPPDATA", "USERPROFILE", "TEMP", "TMP", "SystemRoot", "PATHEXT", "ComSpec"];
  return { ...Object.fromEntries(keep.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))), PATH: toolPath([path.dirname(process.execPath), process.env.PATH ?? ""].join(path.delimiter)) };
};

const lines = new Map<string, { client: Promise<Client>; idle?: NodeJS.Timeout }>();
async function hangUp(name: string) {
  const line = lines.get(name);
  lines.delete(name);
  clearTimeout(line?.idle);
  await line?.client.then((c) => c.close()).catch(() => {});
}
export const closeMcp = () => Promise.all([...lines.keys()].map(hangUp));

const full = (s: McpServer, tool: string) => `${s.name}__${tool}`.replace(/[^\w-]/g, "_").slice(0, 64);
/** While a model may only look, it gets only the tools that say they change nothing. The same goes for a plugin that may only look. */
const offered = (readOnly: boolean) => mcpServers().filter((s) => s.on).flatMap((s) => s.tools.filter((t) => t.reads || !(readOnly || s.careful)).map((t) => ({ s, t, name: full(s, t.name) })));
const described = ({ s, t, name }: ReturnType<typeof offered>[number]) => ({ name, description: `${t.description} (from ${s.name})`.trim(), parameters: t.schema });

/**
 * Every description sent along is read again at every step of a request, used or not, and some
 * plugins have dozens. So past this many characters a model gets two tools instead: one that finds
 * the right tool and shows how it's used, and one that uses it.
 */
const FEW = 6000;
export const FIND = "find_plugin_tools";
export const USE = "use_plugin_tool";
export function mcpTools(readOnly: boolean) {
  const all = offered(readOnly);
  const tools = all.map(described);
  if (JSON.stringify(tools).length <= FEW) return tools;
  const names = [...Map.groupBy(all, (o) => o.s.name)].map(([s, of]) => `${s}: ${of.map((o) => o.t.name).join(", ").slice(0, 400)}`).join("\n");
  return [
    { name: FIND, description: `Look up tools from the plugins the person connected, by plugin or by what they do. Shows what each takes. Only worth it when the request calls for one.\n${names}`, parameters: { type: "object", properties: { words: { type: "string", description: "A plugin's name, a tool's name, or what you want to do" } }, required: ["words"] } },
    { name: USE, description: `Use a tool that ${FIND} showed.`, parameters: { type: "object", properties: { name: { type: "string" }, input: { type: "object", description: `What the tool takes, as ${FIND} showed it`, additionalProperties: true } }, required: ["name"] } },
  ];
}
/** The few tools that fit best, in full, and the names of others that fit. */
export function findMcp(words: string, readOnly: boolean) {
  const split = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const wanted = split(words);
  const found = offered(readOnly).map((o) => {
    const [parts, about] = [split(o.name), o.t.description.toLowerCase()];
    return { o, score: (words.includes(o.t.name) ? 20 : 0) + wanted.reduce((n, w) => n + (parts.includes(w) ? 3 : w.length < 3 ? 0 : parts.some((p) => p.includes(w)) ? 2 : about.includes(w) ? 1 : 0), 0) };
  }).filter((x) => x.score).sort((a, b) => b.score - a.score).map((x) => x.o);
  if (!found.length) return "No plugin has a tool like that.";
  const rest = found.slice(6).map((o) => o.name);
  return found.slice(0, 6).map((o) => JSON.stringify(described(o))).join("\n") + (rest.length ? `\nAlso: ${rest.join(", ").slice(0, 2000)}` : "");
}

/** What every provider can show a model. */
const PICTURES = new Set(["image/png", "image/jpeg", "image/webp"]);
/** Null when no server has a tool by that name. */
export async function callMcp(name: string, input: unknown, readOnly: boolean, signal: AbortSignal): Promise<{ text: string; ok: boolean; pictures?: Picture[] } | null> {
  const found = offered(readOnly).find((o) => o.name === name);
  if (!found) return null;
  const { s, t } = found;
  const line = lines.get(s.name) ?? { client: dial(s, secretsOf(s)).then((d) => d.client) };
  lines.set(s.name, line);
  clearTimeout(line.idle);
  try {
    const r = await (await line.client).callTool({ name: t.name, arguments: (input ?? {}) as Record<string, unknown> }, undefined, { signal, timeout: 120_000 });
    const parts = (r.content ?? []) as { type: string; text?: string; data?: string; mimeType?: string; resource?: { text?: string } }[];
    const pictures = parts.flatMap((c) => (c.type === "image" && c.data && PICTURES.has(c.mimeType ?? "") ? [{ type: c.mimeType!, data: c.data }] : []));
    return { text: parts.map((c) => c.text ?? c.resource?.text ?? `[${c.type}]`).join("\n") || "Done.", ok: !r.isError, ...(pictures.length ? { pictures } : {}) };
  } catch (e) {
    void hangUp(s.name); // it may have died; the next call starts it again
    throw e;
  } finally {
    clearTimeout(line.idle);
    line.idle = setTimeout(() => void hangUp(s.name), 10 * 60_000).unref();
  }
}
