import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { FindArt, findArt, UseArt, useArt, usesArt } from "../assets.ts";
import { git, trackedAndNew } from "../git.ts";
import type { Picture } from "../files.ts";
import { canLook, detailOf, look, LookAt } from "../look.ts";
import { callMcp, FIND, findMcp, mcpTools, USE } from "../mcp.ts";
import { redact } from "../scan.ts";
import { OS, real } from "../platform.ts";
import { isEnv, runSandboxed } from "../sandbox.ts";
import type { Repo } from "../types.ts";

export interface ToolContext {
  repo: Repo;
  readOnly: boolean;
  signal: AbortSignal;
  onTool: (e: { name: string; detail: string; ok: boolean; output?: string }) => void;
}

const LIMIT = 30_000;
const clip = (s: string) => (s.length <= LIMIT ? s : `${s.slice(0, LIMIT / 2)}\n\n[... ${s.length - LIMIT} characters left out ...]\n\n${s.slice(-LIMIT / 2)}`);

/** Resolves a model-supplied path and refuses anything outside the repo, inside .git, or an .env file. */
export function confine(root: string, given: string): string {
  const base = real(root);
  const target = path.resolve(base, given);
  let existing = target;
  while (!existsSync(existing) && path.dirname(existing) !== existing) existing = path.dirname(existing);
  const resolved = path.join(real(existing), path.relative(existing, target));
  const rel = path.relative(base, resolved);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error("That path is outside this repo.");
  const parts = rel.split(path.sep);
  // Windows reads ".env::$DATA" and ".env." as other spellings of .env.
  if (OS === "windows" && parts.some((p) => /:|[. ]$/.test(p))) throw new Error("That file name isn't allowed.");
  if (parts.some((p) => p.toLowerCase() === ".git")) throw new Error("Launchpad manages .git; you can't read or change it.");
  if (parts.some(isEnv)) throw new Error("Environment files are off limits. Read variable names from .env.example instead.");
  return resolved;
}

interface Tool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  description: string;
  schema: S;
  writes: boolean;
  detail: (input: z.infer<S>) => string;
  run: (input: z.infer<S>, ctx: ToolContext) => Promise<string | Seen>;
  /** Whether it's any use here. Left out, it always is. */
  suits?: (repo: Repo) => boolean;
}
/** An answer that comes with pictures. */
export interface Seen { text: string; pictures: Picture[] }
export interface Answer { text: string; ok: boolean; pictures?: Picture[] }
const tool = <S extends z.ZodObject>(t: Tool<S>) => t as unknown as Tool;

export const TOOLS: Tool[] = [
  tool({
    name: "list_files",
    description: "List the repo's files, leaving out git-ignored ones. Optionally only those under a folder.",
    schema: z.object({ folder: z.string().optional().describe("Folder relative to the repo root") }),
    writes: false,
    detail: (i) => i.folder ?? "",
    async run(i, { repo }) {
      const prefix = i.folder ? path.relative(real(repo.path), confine(repo.path, i.folder)).replaceAll("\\", "/") : "";
      const files = (await trackedAndNew(repo.path)).filter((f) => !prefix || f.startsWith(`${prefix}/`));
      return files.slice(0, 1500).join("\n") + (files.length > 1500 ? `\n[${files.length - 1500} more; narrow it with folder]` : "") || "No files.";
    },
  }),
  tool({
    name: "read_file",
    description: "Read a text file, whole lines from `start_line` on. Says so when there's more. Search first and read only the part you need of a long one.",
    schema: z.object({ path: z.string(), start_line: z.number().int().optional(), lines: z.number().int().min(1).max(2000).optional().describe("How many. Left out, as many as fit") }),
    writes: false,
    detail: (i) => i.path,
    async run(i, { repo }) {
      const file = confine(repo.path, i.path);
      if (statSync(file).size > 5_000_000) throw new Error("That file is over 5 MB. Use run_command to look at part of it.");
      const buffer = readFileSync(file);
      if (buffer.subarray(0, 8000).includes(0)) return "That's a binary file.";
      const lines = buffer.toString("utf8").split("\n");
      const from = Math.max(1, i.start_line ?? 1);
      const part: string[] = [];
      // Ends between two lines and says where, so nothing in the middle goes missing and has to be read again.
      for (let size = 0; part.length < (i.lines ?? 2000) && from - 1 + part.length < lines.length; ) {
        const line = lines[from - 1 + part.length];
        if ((size += line.length + 1) > LIMIT - 200) {
          if (!part.length) part.push(`${line.slice(0, LIMIT - 300)} [this line is ${line.length} characters long]`);
          break;
        }
        part.push(line);
      }
      const to = from - 1 + part.length;
      return to < lines.length ? `${part.join("\n")}\n[That was up to line ${to} of ${lines.length}. Go on with start_line ${to + 1}.]` : part.join("\n");
    },
  }),
  tool({
    name: "search",
    description: "Search file contents with an extended regular expression. Returns path:line:text.",
    schema: z.object({ pattern: z.string(), glob: z.string().optional().describe('Limit to matching paths, e.g. "*.tsx"') }),
    writes: false,
    detail: (i) => i.pattern,
    async run(i, { repo }) {
      const found = await git(repo.path, ["grep", "-nIE", "--untracked", "-e", i.pattern, "--", i.glob ?? ".", ":(exclude,icase)**/.env", ":(exclude,icase)**/.env.*", ":(exclude)*package-lock.json"]).catch((e: Error) =>
        /fatal|error/.test(e.message) ? Promise.reject<string>(e) : "No matches.",
      );
      const lines = found.trimEnd().split("\n");
      return lines.slice(0, 150).map((l) => (l.length > 300 ? `${l.slice(0, 300)}…` : l)).join("\n") + (lines.length > 150 ? `\n[${lines.length - 150} more; narrow it with glob or a longer pattern]` : found.endsWith("\n") ? "\n" : "");
    },
  }),
  tool({
    name: "write_file",
    description: "Create a file or replace all of its contents. For a small change to an existing file, use edit_file.",
    schema: z.object({ path: z.string(), content: z.string() }),
    writes: true,
    detail: (i) => i.path,
    async run(i, { repo }) {
      const file = confine(repo.path, i.path);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, i.content);
      return `Wrote ${i.content.split("\n").length} lines.`;
    },
  }),
  tool({
    name: "edit_file",
    description: "Replace exact text in a file. `old_text` must appear exactly once unless `replace_all` is true.",
    schema: z.object({ path: z.string(), old_text: z.string().min(1), new_text: z.string(), replace_all: z.boolean().optional() }),
    writes: true,
    detail: (i) => i.path,
    async run(i, { repo }) {
      const file = confine(repo.path, i.path);
      const before = readFileSync(file, "utf8");
      const count = before.split(i.old_text).length - 1;
      if (!count) throw new Error("old_text isn't in the file. Read the file again and copy the text exactly.");
      if (count > 1 && !i.replace_all) throw new Error(`old_text appears ${count} times. Include more surrounding text, or set replace_all.`);
      writeFileSync(file, before.split(i.old_text).join(i.new_text));
      return `Replaced ${count}.`;
    },
  }),
  tool({
    name: "run_command",
    description:
      "Run a bash command in the repo root: install packages, delete or move files, run the check. It is sandboxed: it can write only inside the repo and can't change .git or read .env files. Background processes end when the command does.",
    schema: z.object({ command: z.string(), timeout_seconds: z.number().int().max(600).optional().describe("Default 180") }),
    writes: true,
    detail: (i) => i.command,
    async run(i, { repo, signal }) {
      const r = await runSandboxed({ repoId: repo.id, repoPath: repo.path, command: i.command, signal, timeoutMs: (i.timeout_seconds ?? 180) * 1000 });
      return `${r.timedOut ? "Timed out." : `Exit code ${r.code}.`}\n${r.output}`;
    },
  }),
  tool({
    name: "look",
    description:
      "Use the app as a visitor and see it. Starts it by itself with the files as they are now and made-up data, does the steps, and gives back a picture, errors, layout faults and how many frames a second it draws. The page stands still between looks, so you can take your time in a game.",
    schema: LookAt,
    writes: false,
    detail: detailOf,
    run: (i, { repo, signal }) => look(i, repo, signal),
    suits: canLook,
  }),
  tool({
    name: "find_art",
    description: "Find free 3D models and sounds for a game, from a kit of about 1,300 that go together. Shows what the models look like, with their sizes and animations.",
    schema: FindArt,
    writes: false,
    detail: (i) => `${i.kind === "sound" ? "sounds: " : ""}${i.words}`,
    run: (i, { signal }) => findArt(i, signal),
    suits: usesArt,
  }),
  tool({
    name: "use_art",
    description: "Copy models and sounds from the kit into the app's public folder, with everything they need.",
    schema: UseArt,
    writes: true,
    detail: (i) => i.names.join(", "),
    run: (i, { repo, signal }) => useArt(i, repo, signal),
    suits: usesArt,
  }),
];
/** What a program with tools of its own still lacks. */
export const LENT = ["look", "find_art", "use_art"];

const has = (t: Tool, { repo, readOnly }: Pick<ToolContext, "repo" | "readOnly">) => (!readOnly || !t.writes) && (t.suits?.(repo) ?? true);
export const toolsFor = (o: Pick<ToolContext, "repo" | "readOnly">) => [
  ...TOOLS.filter((t) => has(t, o)).map((t) => {
    const { $schema: _, ...parameters } = z.toJSONSchema(t.schema) as Record<string, unknown>;
    return { name: t.name, description: t.description, parameters };
  }),
  ...mcpTools(o.readOnly),
];

export async function callTool(name: string, input: unknown, ctx: ToolContext): Promise<Answer> {
  const t = TOOLS.find((t) => t.name === name && has(t, ctx));
  if (!t) return callOther(name, input, ctx);
  const parsed = t.schema.safeParse(input);
  if (!parsed.success) {
    ctx.onTool({ name, detail: "invalid input", ok: false });
    return { text: `Invalid input: ${z.prettifyError(parsed.error)}`, ok: false };
  }
  const detail = redact(t.detail(parsed.data)).slice(0, 300);
  try {
    ctx.signal.throwIfAborted();
    const r = await t.run(parsed.data, ctx);
    const seen = typeof r === "string" ? { text: r, pictures: undefined } : r;
    const text = clip(redact(seen.text));
    const failed = name === "run_command" && !text.startsWith("Exit code 0.");
    ctx.onTool({ name, detail, ok: !failed, output: name === "run_command" || seen.pictures ? text.slice(-4000) : undefined });
    return { text, ok: true, pictures: seen.pictures };
  } catch (e) {
    ctx.signal.throwIfAborted();
    const text = redact((e as Error).message);
    ctx.onTool({ name, detail, ok: false, output: text });
    return { text, ok: false };
  }
}

/** A tool from a plugin. What it returns is treated like any command's output. */
async function callOther(name: string, input: unknown, ctx: ToolContext): Promise<Answer> {
  const asked = (input ?? {}) as { words?: unknown; name?: unknown; input?: unknown };
  if (name === FIND) {
    const words = String(asked.words ?? "");
    ctx.onTool({ name, detail: redact(words).slice(0, 300), ok: true });
    return { text: clip(redact(findMcp(words, ctx.readOnly))), ok: true };
  }
  if (name === USE) [name, input] = [String(asked.name ?? ""), asked.input];
  const detail = redact(JSON.stringify(input ?? {})).slice(0, 300);
  let r: Awaited<ReturnType<typeof callMcp>>;
  try {
    r = await callMcp(name, input, ctx.readOnly, ctx.signal);
  } catch (e) {
    ctx.signal.throwIfAborted();
    r = { text: (e as Error).message, ok: false };
  }
  if (!r) return { text: `There is no tool called ${name}.`, ok: false };
  const text = clip(redact(r.text));
  ctx.onTool({ name: name.replace("__", ": "), detail, ok: r.ok, output: text.slice(-4000) });
  return { text, ok: r.ok, pictures: r.pictures };
}
