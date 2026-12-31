import { mkdirSync } from "node:fs";
import path from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { z } from "zod";
import { DATA_DIR } from "./config.ts";
import { settings } from "./db.ts";
import type { Picture } from "./files.ts";
import { patterns } from "./patterns.ts";
import { toolPath } from "./platform.ts";
import type { McpServer, McpTool } from "./types.ts";
import { vault } from "./vault.ts";

/**
 * Extra tools for every model, from MCP servers the person adds. Claude, OpenAI and Gemini reach
 * them through the client here; Codex has its own, so it's given the same list as settings.
 * What a server offers is remembered, so nothing starts until a model uses it.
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
    const others = mcpServers().filter((s) => s.name !== name);
    const secrets = Object.keys(values).filter((k) => !isPlain(values[k]));
    // Codex passes these on by name, so two programs can't each have their own.
    const clash = url ? undefined : others.find((s) => !s.url && s.secrets.some((n) => secrets.includes(n) && vault.get("mcp", `${s.name} ${n}`) !== values[n]));
    if (clash) throw new Error(`${clash.name} already uses a different value for ${secrets.find((n) => clash.secrets.includes(n))}. Remove that one first.`);
    const server: McpServer = { name, on: true, ...(url ? { url } : { command: e.command, args: await pin(e.command, e.args) }), plain: Object.fromEntries(Object.entries(values).filter(([k]) => !secrets.includes(k))), secrets, tools: [] };
    const { client, tools } = await dial(server, values).catch((err: Error) => {
      throw new Error(`${name} didn't answer: ${(err as { code?: number }).code === 401 || /\b401\b|unauthorized/i.test(err.message) ? "it wants you to sign in. Launchpad can use it if it also takes a key." : err.message.slice(0, 300)}`);
    });
    await client.close().catch(() => {});
    if (!tools.length) throw new Error(`${name} answered but offers no tools.`);
    removeMcp(name);
    for (const n of secrets) vault.set("mcp", `${name} ${n}`, values[n]);
    save([...others, { ...server, tools }]);
  }
}
export function removeMcp(name: string) {
  const s = mcpServers().find((x) => x.name === name);
  if (!s) return;
  void hangUp(name);
  for (const n of s.secrets) vault.delete("mcp", `${name} ${n}`);
  save(mcpServers().filter((x) => x.name !== name));
}
export const switchMcp = (name: string, on: boolean) => (on || void hangUp(name), save(mcpServers().map((s) => (s.name === name ? { ...s, on } : s))));

/* ---------- Using them ---------- */

async function dial(s: McpServer, secrets: Record<string, string>) {
  const values = { ...s.plain, ...secrets };
  const cwd = path.join(DATA_DIR, "mcp");
  mkdirSync(cwd, { recursive: true, mode: 0o700 });
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const transport = s.url
    ? new (await import("@modelcontextprotocol/sdk/client/streamableHttp.js")).StreamableHTTPClientTransport(new URL(s.url), { requestInit: { headers: values } })
    : new (await import("@modelcontextprotocol/sdk/client/stdio.js")).StdioClientTransport({ command: s.command!, args: s.args, cwd, stderr: "ignore", env: { ...basics(), ...values } });
  const client = new Client({ name: "launchpad", version: "1.0.0" });
  try {
    await client.connect(transport, { timeout: 60_000 }); // the first npx has to download it
    const { tools } = await client.listTools();
    return { client, tools: tools.slice(0, 60).map((t): McpTool => ({ name: t.name, description: (t.description ?? "").slice(0, 1500), schema: t.inputSchema, reads: t.annotations?.readOnlyHint === true })) };
  } catch (e) {
    await client.close().catch(() => {});
    throw e;
  }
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
const offered = (readOnly: boolean) => mcpServers().filter((s) => s.on).flatMap((s) => s.tools.filter((t) => !readOnly || t.reads).map((t) => ({ s, t, name: full(s, t.name) })));

/** While a model may only look, it gets only the tools that say they change nothing. */
export const mcpTools = (readOnly: boolean) => offered(readOnly).map(({ s, t, name }) => ({ name, description: `${t.description} (from ${s.name})`.trim(), parameters: t.schema }));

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

/** The same servers for Codex. Secrets go through its environment, never the command line. */
export function codexMcp(readOnly: boolean): { config: Record<string, unknown>; env: Record<string, string> } {
  const config: Record<string, unknown> = {};
  const env: Record<string, string> = {};
  for (const s of mcpServers().filter((x) => x.on)) {
    const tools = s.tools.filter((t) => !readOnly || t.reads).map((t) => t.name);
    if (!tools.length) continue;
    const secrets = secretsOf(s);
    // Without a person to ask, Codex refuses every call that isn't approved ahead of time.
    const shared = { enabled_tools: tools, default_tools_approval_mode: "approve", startup_timeout_sec: 60, tool_timeout_sec: 120 };
    if (s.url) {
      const names = Object.fromEntries(s.secrets.map((n, i) => [n, `LAUNCHPAD_MCP_${s.name.toUpperCase().replaceAll("-", "_")}_${i}`]));
      for (const n of s.secrets) env[names[n]] = secrets[n];
      config[s.name] = { url: s.url, http_headers: s.plain, env_http_headers: names, ...shared };
    } else {
      Object.assign(env, secrets);
      config[s.name] = { command: s.command, args: s.args, env: { ...basics(), ...s.plain }, env_vars: s.secrets, ...shared };
    }
  }
  return { config, env };
}
