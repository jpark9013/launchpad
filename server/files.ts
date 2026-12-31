import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import type { Part } from "@google/genai";
import type OpenAI from "openai";
import { confine } from "./agent/tools.ts";
import { DATA_DIR } from "./config.ts";
import { runs } from "./db.ts";
import { isEnv } from "./sandbox.ts";
import { redact } from "./scan.ts";
import type { Attached } from "./types.ts";

/**
 * Pictures and files the person adds to a prompt. The originals stay in Launchpad's folder.
 * While a run goes, copies sit in the repo under a folder git ignores, so every model can open
 * them and use them in the app. Pictures and PDFs are also shown to the model directly.
 */
const STORE = path.join(DATA_DIR, "attachments");
/** Where the copies go, inside the repo. */
export const DROP = ".launchpad-files";
export const MAX_FILE = 25 * 1024 * 1024;
const INLINE = 40_000;

const PICTURES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
const MAGIC: [string, RegExp][] = [["image/png", /^\x89PNG/], ["image/jpeg", /^\xff\xd8\xff/], ["image/gif", /^GIF8/], ["image/webp", /^RIFF[\s\S]{4}WEBP/], ["application/pdf", /^%PDF-/]];
/** From the contents, since a wrong name would make a model refuse the whole request. */
const typeOf = (data: Buffer) => MAGIC.find(([, m]) => m.test(data.subarray(0, 16).toString("latin1")))?.[0] ?? (data.subarray(0, 8000).includes(0) ? "application/octet-stream" : "text/plain");

const folder = (id: string) => {
  if (!/^[0-9a-f]{12}$/.test(id)) throw new Error("That attachment doesn't exist.");
  return path.join(STORE, id);
};
const VIEW = "view";
const META = "about.json";

export function saveFile(given: string, data: Buffer): Attached {
  const name = path.basename(given.replaceAll("\\", "/")).replace(/[^\p{L}\p{N}._ ()-]/gu, "_").replace(/^\.+(?=.)/, "").slice(-100).replace(/[. ]+$/, "") || "file";
  if (isEnv(path.basename(given.replaceAll("\\", "/")))) throw new Error("That's a secrets file, so I didn't take it. Add its values on the repo's Secrets tab instead.");
  if (!data.length) throw new Error(`${name} is empty.`);
  if (data.length > MAX_FILE) throw new Error(`${name} is over 25 MB.`);
  const file: Attached = { id: randomUUID().replaceAll("-", "").slice(0, 12), name, type: typeOf(data), size: data.length };
  mkdirSync(folder(file.id), { recursive: true, mode: 0o700 });
  writeFileSync(path.join(folder(file.id), "data"), data);
  writeFileSync(path.join(folder(file.id), META), JSON.stringify(file));
  return file;
}
/** A smaller version of a large picture, for the model to look at. */
export function saveView(id: string, data: Buffer) {
  findFile(id);
  if (!typeOf(data).startsWith("image/")) throw new Error("That isn't a picture.");
  writeFileSync(path.join(folder(id), VIEW), data);
}
export function findFile(id: string): Attached {
  try {
    return JSON.parse(readFileSync(path.join(folder(id), META), "utf8")) as Attached;
  } catch {
    throw new Error("That attachment no longer exists. Add it again.");
  }
}
export const findFiles = (ids: string[] = []) => [...new Set(ids)].map(findFile);
export const dataOf = (id: string) => readFileSync(path.join(folder(id), "data"));

/** Attachments no run refers to: added to a prompt that was never sent. */
export function sweepFiles() {
  if (!existsSync(STORE)) return;
  const used = new Set(runs.recent(100_000).flatMap((r) => [...(r.files ?? []), ...(r.notes ?? []).flatMap((n) => n.files ?? [])].map((f) => f.id)));
  for (const id of readdirSync(STORE)) if (!used.has(id) && statSync(path.join(STORE, id)).mtimeMs < Date.now() - 86_400_000) rmSync(path.join(STORE, id), { recursive: true, force: true });
}

/* ---------- In the repo ---------- */

/** Two attachments can share a name, so a repeated one gets its id in front. */
const placed = (f: Attached, all: Attached[]) => (all.find((x) => x.name === f.name)!.id === f.id ? f.name : `${f.id}-${f.name}`);

export function placeFiles(repo: string, files: Attached[]) {
  if (!files.length) return;
  const dir = dropIn(repo);
  for (const f of files) {
    const to = path.join(dir, placed(f, files));
    if (existsSync(to)) continue;
    // Known secrets are blanked out of text, as they are everywhere else a model reads.
    const data = dataOf(f.id);
    write(to, f.type === "text/plain" ? redact(data.toString("utf8")) : data);
  }
}
function write(to: string, data: string | Buffer) {
  rmSync(`${to}.part`, { recursive: true, force: true });
  writeFileSync(`${to}.part`, data, { flag: "wx" });
  renameSync(`${to}.part`, to);
}
/** The folder for what a model may read during a run, ignored by git. */
export function dropIn(repo: string): string {
  const dir = path.join(repo, DROP);
  // Code a model wrote can reach this folder, so never write through a link it may have left there.
  if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() === false) rmSync(dir, { force: true });
  mkdirSync(dir, { recursive: true });
  write(path.join(dir, ".gitignore"), "*\n");
  return dir;
}
export const clearFiles = (repo: string) => rmSync(path.join(repo, DROP), { recursive: true, force: true });

/* ---------- To the model ---------- */

export interface Media { type: string; data: string; name: string; file: string }
export interface Message { text: string; media: Media[] }

/** Words about each attachment, with short text files written out. */
export function describe(files: Attached[], all = files, copies = true): string {
  if (!files.length) return "";
  let room = INLINE;
  const lines = files.map((f) => {
    const where = copies ? `${DROP}/${placed(f, all)}` : f.name;
    if (f.type === "text/plain" && f.size <= room) {
      room -= f.size;
      return `<file path="${where}">\n${redact(dataOf(f.id).toString("utf8"))}\n</file>`;
    }
    const kind = f.type.startsWith("image/") ? "a picture" : f.type === "application/pdf" ? "a PDF" : f.type === "text/plain" ? "text, too long to repeat here" : "a file";
    return `<file path="${where}">${kind}, ${Math.max(1, Math.round(f.size / 1024))} KB</file>`;
  });
  return `<attached>\n${lines.join("\n")}\n</attached>${copies ? `\nThe person attached ${files.length > 1 ? "these" : "this"}. ${DROP} is emptied when you finish, so copy anything the app should keep to its proper place, and never refer to that folder from code.` : ""}`;
}

const LARGEST_PICTURE = 4_500_000;
/** Pictures and PDFs in the form models take. Whatever is too big stays reachable as a file. */
export function mediaOf(files: Attached[]): Media[] {
  let room = 20_000_000;
  return files.flatMap((f) => {
    const picture = f.type.startsWith("image/");
    if (!picture && f.type !== "application/pdf") return [];
    const view = path.join(folder(f.id), VIEW);
    const file = existsSync(view) ? view : path.join(folder(f.id), "data");
    return toMedia(file, f.name, picture, () => room, (n) => (room -= n));
  });
}
function toMedia(file: string, name: string, picture: boolean, room: () => number, take: (n: number) => void): Media[] {
  const size = statSync(file).size;
  if (size > room() || (picture && size > LARGEST_PICTURE)) return [];
  take(size);
  const data = readFileSync(file);
  return [{ type: typeOf(data), data: data.toString("base64"), name, file }];
}

/** Pictures in the repo that a prompt points at with @, so the model sees them and not just their names. */
export function mentioned(root: string, prompt: string): Media[] {
  let room = 10_000_000;
  // Earlier requests are quoted above this one, and what they pointed at isn't wanted again.
  const paths = [...prompt.slice(Math.max(0, prompt.lastIndexOf("<request>"))).matchAll(/(?:^|\s)@(?:"([^"]+)"|(\S+))/g)].map((m) => (m[1] ?? m[2]).replace(/[.,;:!?)]+$/, ""));
  return [...new Set(paths)].slice(0, 10).flatMap((p) => {
    const type = PICTURES[path.extname(p).slice(1).toLowerCase()];
    if (!type) return [];
    try {
      const [m] = toMedia(confine(root, p), p, true, () => room, (n) => (room -= n));
      return m?.type.startsWith("image/") ? [m] : [];
    } catch {
      return []; // not a file in this repo
    }
  });
}

export const forClaude = (m: Message): Anthropic.Beta.Messages.BetaContentBlockParam[] => [
  ...m.media.map((f): Anthropic.Beta.Messages.BetaContentBlockParam => f.type === "application/pdf"
    ? { type: "document", title: f.name, source: { type: "base64", media_type: "application/pdf", data: f.data } }
    : { type: "image", source: { type: "base64", media_type: f.type as "image/png", data: f.data } }),
  { type: "text", text: m.text },
];
export const forOpenAI = (m: Message): OpenAI.Responses.ResponseInputMessageContentList => [
  ...m.media.map((f): OpenAI.Responses.ResponseInputContent => f.type === "application/pdf"
    ? { type: "input_file", filename: f.name, file_data: `data:application/pdf;base64,${f.data}` }
    : { type: "input_image", detail: "auto", image_url: `data:${f.type};base64,${f.data}` }),
  { type: "input_text", text: m.text },
];
/** Pictures a tool gives back, such as a screenshot. */
export type Picture = Pick<Media, "type" | "data">;
export const forGemini = (m: Message): Part[] => [...m.media.map((f) => ({ inlineData: { mimeType: f.type, data: f.data } })), { text: m.text }];

/* ---------- Commands ---------- */

export interface Command { name: string; about: string; from: "repo" | "you" }
const commandDirs = (repo?: string): [string, Command["from"]][] => [
  ...(repo ? [".claude/commands", ".cursor/commands"].map((d): [string, "repo"] => [path.join(repo, d), "repo"]) : []),
  ...(process.env.LAUNCHPAD_NO_OPEN ? [] : [".claude/commands", ".cursor/commands"].map((d): [string, "you"] => [path.join(homedir(), d), "you"])),
];
/** Saved prompts from Claude Code and Cursor: Markdown files, one per command. */
function readCommands(repo?: string) {
  const found = new Map<string, Command & { text: string }>();
  for (const [dir, from] of commandDirs(repo)) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      const name = f.replaceAll("\\", "/").replace(/\.md$/, "").replaceAll("/", ":");
      const file = path.join(dir, f);
      if (!f.endsWith(".md") || !/^[\w:.-]+$/.test(name) || found.has(name) || statSync(file).size > 100_000) continue;
      const raw = readFileSync(file, "utf8");
      const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(raw);
      const text = raw.slice(front?.[0].length ?? 0).trim();
      const about = /^description:\s*(.+)$/m.exec(front?.[1] ?? "")?.[1].replace(/^["']|["']$/g, "") ?? text.split("\n")[0].replace(/^#+\s*/, "");
      if (text) found.set(name, { name, from, about: about.slice(0, 120), text });
    }
  }
  return found;
}
export const commands = (repo?: string): Command[] => [...readCommands(repo).values()].map(({ text: _, ...c }) => c);
/** "/name the rest" becomes that saved prompt with the rest filled in. Anything else is left alone. */
export function expand(prompt: string, repo?: string): string {
  const [, name, rest = ""] = /^\/([\w:.-]+)(?:\s+([\s\S]*))?$/.exec(prompt.trim()) ?? [];
  const c = name ? readCommands(repo).get(name) : undefined;
  if (!c) return prompt;
  const words = rest.trim().split(/\s+/);
  const filled = c.text.replaceAll("$ARGUMENTS", () => rest.trim()).replace(/\$([1-9])/g, (_, n) => words[n - 1] ?? "");
  return filled === c.text && rest.trim() ? `${c.text}\n\n${rest.trim()}` : filled;
}
