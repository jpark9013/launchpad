import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Picture } from "../files.ts";
import { redact } from "../scan.ts";
import type { SessionOptions } from "./index.ts";
import { type Answer, callTool, toolsFor } from "./tools.ts";

/** Launchpad's tools for a program that isn't Launchpad: over MCP on this computer only, with a secret made for each turn. */
export type Block = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string } | { type: "resource"; resource: { uri: string; mimeType: string; blob: string } };
export interface Tool { name: string; description: string; parameters: Record<string, unknown> }
export interface Seat { tools: Tool[]; call: (name: string, input: unknown) => Promise<{ content: Block[]; isError: boolean }> }

export const seats = new Map<string, Seat>();

export const shown = (m: Picture & { name?: string }): Block => (m.type.startsWith("image/") ? { type: "image", data: m.data, mimeType: m.type } : { type: "resource", resource: { uri: `file:///${encodeURIComponent(m.name ?? "file")}`, mimeType: m.type, blob: m.data } });

async function answer(q: IncomingMessage, s: ServerResponse) {
  const seat = seats.get(/^Bearer (\w+)$/.exec(q.headers.authorization ?? "")?.[1] ?? "");
  // A web page can't know the secret, and has no business here either way.
  if (!seat || q.headers.origin) return void s.writeHead(401).end();
  if (q.method !== "POST") return void s.writeHead(405).end();
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of q) {
    if ((size += c.length) > 50e6) return void s.writeHead(413).end();
    parts.push(c);
  }
  let m: { id?: number | string; method?: string; params?: { name?: string; arguments?: unknown; protocolVersion?: string } };
  try {
    m = JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    return void s.writeHead(400).end();
  }
  if (m.id === undefined) return void s.writeHead(202).end();
  const reply = (r: object) => JSON.stringify({ jsonrpc: "2.0", id: m.id, ...r });
  const json = (r: object) => void s.writeHead(200, { "content-type": "application/json" }).end(reply(r));
  if (m.method === "initialize") return json({ result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "launchpad", version: "1.0.0" } } });
  if (m.method === "ping") return json({ result: {} });
  if (m.method === "tools/list") return json({ result: { tools: seat.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.parameters })) } });
  if (m.method !== "tools/call") return json({ error: { code: -32601, message: "Launchpad only offers tools." } });
  // An install can take minutes, and a connection that says nothing for that long gets dropped.
  s.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
  const beat = setInterval(() => s.write(": working\n\n"), 10_000);
  try {
    const result = await seat.call(m.params?.name ?? "", m.params?.arguments);
    s.write(`event: message\ndata: ${reply({ result })}\n\n`);
  } catch (e) {
    s.write(`event: message\ndata: ${reply({ error: { code: -32000, message: redact((e as Error).message) } })}\n\n`);
  } finally {
    clearInterval(beat);
    s.end();
  }
}

let listening: Promise<number> | undefined;
export const listen = () => (listening ??= new Promise<number>((resolve, reject) => {
  const server = createServer((q, s) => void answer(q, s).catch(() => s.destroy()));
  server.on("error", (e) => ((listening = undefined), reject(e)));
  server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
  server.unref();
}));

/** What a program needs to reach the tools. */
export interface Door { url: string; token: string; tools: string[] }

export const answered = (r: Answer): Awaited<ReturnType<Seat["call"]>> => ({ content: [{ type: "text", text: r.text }, ...(r.pictures ?? []).map(shown)], isError: !r.ok });
/** For a program that keeps its own tools and only lacks a few of Launchpad's. Call `leave` when its turn is over. */
export async function lendTools(names: string[], o: SessionOptions): Promise<(Door & { leave: () => void }) | null> {
  const tools = toolsFor(o).filter((t) => names.includes(t.name));
  if (!tools.length) return null;
  const token = randomBytes(32).toString("hex");
  seats.set(token, { tools, call: async (name, input) => (names.includes(name) ? answered(await callTool(name, input, o)) : { content: [{ type: "text", text: `There is no tool called ${name}.` }], isError: true }) });
  return { url: `http://127.0.0.1:${await listen()}/mcp`, token, tools: tools.map((t) => t.name), leave: () => void seats.delete(token) };
}
