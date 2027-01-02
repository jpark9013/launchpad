import { appShape, guessKind, isForm, KINDS } from "./creation.ts";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { isAiKey } from "./guardrail.ts";
import { claudeClient } from "./agent/claude.ts";
import { claudePlanJson } from "./agent/claudeplan.ts";
import { codexJson } from "./agent/codex.ts";
import { googlePlanJson } from "./agent/googleplan.ts";
import { geminiClient } from "./agent/gemini.ts";
import { openaiClient } from "./agent/openai.ts";
import { forClaude, forGemini, forOpenAI, type Media } from "./files.ts";
import { pressure, recordSpending } from "./limits.ts";
import { findModel, priceOf, TRIAGE } from "./models.ts";
import { onPlan } from "./plans.ts";
import { difficultyOf, stretch, type Task } from "./router.ts";
import type { Access, Choice, Kind, Mode, Priority, Provider } from "./types.ts";

export async function askJson<T>(schema: z.ZodType<T>, prompt: string, providers: Provider[], signal?: AbortSignal, media: Media[] = []): Promise<{ value: T; cost: number } | null> {
  const message = { text: prompt, media };
  const { $schema: _, ...json } = z.toJSONSchema(schema) as Record<string, unknown>;
  for (const { provider, id } of TRIAGE) {
    if (!providers.includes(provider) || pressure(provider).full) continue;
    const limit = AbortSignal.any([AbortSignal.timeout(onPlan(provider) ? 120_000 : 60_000), ...(signal ? [signal] : [])]);
    const model = findModel(provider, id);
    try {
      let text = "";
      let cost = 0;
      if (provider === "claude") {
        const { jsonSchemaOutputFormat } = await import("@anthropic-ai/sdk/helpers/json-schema");
        const r = await (await claudeClient()).messages.create(
          { model: id, max_tokens: 16_000, messages: [{ role: "user", content: forClaude(message) as Anthropic.ContentBlockParam[] }], output_config: { effort: "medium", format: jsonSchemaOutputFormat(json as never) } },
          { signal: limit },
        );
        if (r.stop_reason !== "end_turn") throw new Error(`stopped: ${r.stop_reason}`);
        text = r.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("");
        cost = priceOf(model, { input: r.usage.input_tokens, cached: 0, output: r.usage.output_tokens });
      } else if (provider === "openai") {
        const r = await (await openaiClient()).responses.create({ model: id, input: [{ role: "user", content: forOpenAI(message) }], store: false, text: { format: { type: "json_schema", name: "answer", schema: json, strict: true } } }, { signal: limit });
        text = r.output_text;
        cost = priceOf(model, { input: r.usage?.input_tokens ?? 0, cached: 0, output: r.usage?.output_tokens ?? 0 });
      } else if (provider === "gemini") {
        const r = await (await geminiClient()).models.generateContent({ model: id, contents: [{ role: "user", parts: forGemini(message) }], config: { responseMimeType: "application/json", responseJsonSchema: json, abortSignal: limit } });
        text = r.text ?? "";
        cost = priceOf(model, { input: r.usageMetadata?.promptTokenCount ?? 0, cached: 0, output: (r.usageMetadata?.candidatesTokenCount ?? 0) + (r.usageMetadata?.thoughtsTokenCount ?? 0) });
      } else {
        text = await { chatgpt: codexJson, claudeplan: claudePlanJson, googleplan: googlePlanJson }[provider](id, prompt, json, media, limit);
      }
      recordSpending(provider, cost, 0);
      return { value: schema.parse(JSON.parse(text)), cost };
    } catch (e) {
      if (signal?.aborted) throw e;
      console.warn(`Planning with ${id} failed, trying the next option: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  return null;
}

/* ---------- Sizing an edit ---------- */

const HARD = /\b(refactor|migrat|rewrite|architect|concurren|race condition|deadlock|real-?time|websocket|payment|stripe|oauth|encrypt|multiplayer|algorithm|optimi[sz]e|performance|memory leak|intermittent|flaky|sync|offline)/gi;
const EASY = /\b(typo|rename|colou?r|copy|text|wording|label|title|padding|margin|spacing|font|icon|comment|readme|bump)\b/gi;
const WIDE = /\b(all|every|entire|whole|across|throughout|everywhere)\b/gi;
const count = (re: RegExp, s: string) => s.match(re)?.length ?? 0;

/** Instant estimate, used while you type and whenever no small model is available. */
export function sizeByRules(prompt: string, repoTokens: number, creating = false): Size {
  const words = prompt.trim().split(/\s+/).length;
  let level = creating ? 2.6 : 2;
  level += Math.min(1.8, count(HARD, prompt) * 0.7) - Math.min(1.2, count(EASY, prompt) * 0.6) + Math.min(0.6, count(WIDE, prompt) * 0.3);
  level += Math.min(1, words / 180) + Math.min(0.8, repoTokens / 400_000);
  if (/\b(still|again|didn'?t work|not working|broken|same (bug|error|issue))\b/i.test(prompt)) level += 0.6;
  const parts = countParts(prompt, creating);
  // Several separate features are more code than the same number of words about one.
  const size = creating ? 3 + Math.min(2, words / 120 + (parts - 1) * 0.35) : 1 + Math.min(3.5, words / 60 + count(WIDE, prompt) * 0.5 + (parts - 1) * 0.6);
  const s = { level: Math.max(1, Math.min(5, level)), size: Math.max(1, Math.min(5, size)) };
  return { ...s, parts: s.size < 2.5 ? 1 : parts };
}

const TOUCH = /\b(change|set|use|swap|replace|move|hide|show|shorten|increase|decrease|reduce|bigger|smaller|larger|wider|narrower|darker|lighter|bold|center|centre|align\w*|left|right|make the|remove|sort|reword)\b/i;
const GROWS = /\b(add|build|create|creating|implement|support|integrat\w+|redesign|new|design|fix|bug|why|how|make (an?|it possible|sure)|so that|allow|let|feature|system|mode)\b/i;
/** A change at one spot, plain from the words alone. Then nobody is paid to size it, and the model is told to go straight there. */
export const smallByWords = (prompt: string) =>
  prompt.trim().split(/\s+/).length <= 40 && !count(HARD, prompt) && !count(WIDE, prompt) && !STAKES.test(prompt) && countParts(prompt, false) === 1 &&
  !/\b(still|again|didn'?t|doesn'?t|isn'?t|not working|broken)\b/i.test(prompt) && (count(EASY, prompt) > 0 || TOUCH.test(prompt)) && !(GROWS.test(prompt) && !/\b(typo|reword|rename|wording|spelling)\b/i.test(prompt));
export const SMALL: Size = { level: 1.5, size: 1, parts: 1 };
/** What a model sized it as counts too. */
export const isSmall = (s: Size) => s.level <= 2 && s.size <= 1;

/** Pieces that look separable: list items, or features joined by commas and "and". */
function countParts(prompt: string, creating: boolean) {
  if (/\b(then|after that|once that|step by step|refactor|bug|race condition)\b/i.test(prompt)) return 1;
  if (!creating && !/\b(add|build|create|make|implement|new|write)\b/i.test(prompt)) return 1;
  const bullets = prompt.match(/^\s*(?:[-*•]|\d+[.)])\s+\S/gm)?.length ?? 0;
  const features = prompt.split(/[,;:\n]|\.\s|\band\b|\bplus\b/i).filter((p) => p.trim().split(/\s+/).length >= 3).length;
  return Math.max(1, Math.min(6, bullets >= 2 ? bullets : features >= 3 ? features : 1));
}

export interface Size {
  level: number;
  size: number;
  /** Pieces that could be built at the same time. */
  parts: number;
}

/* ---------- Auto: what does this request call for? ---------- */

const STAKES = /\b(payments?|stripe|billing|checkout|auth(entication|orization)?|passwords?|security|encrypt\w*|migrat\w+|delete|production|data loss|medical|tax(es)?|legal)\b/i;
/** Reads the priority from the request itself. Plain words from the person win over my guesses. */
export function readPriority(prompt: string, mode: Mode, size: Size): { priority: Priority; why: string } {
  if (/\b(cheap(ly|est)?|low(est)? cost|save money|budget)\b/i.test(prompt) && !/\b(app|track\w*|plan\w*|manage\w*)\b/i.test(prompt)) return { priority: "cheap", why: "you asked to keep the cost down" };
  if (/\b(quick(ly)?|asap|fast as (you|possible)|right now|in a hurry|urgent)\b/i.test(prompt)) return { priority: "fast", why: "you sound in a hurry" };
  if (/\b(best (possible|quality)|production[- ]ready|carefully|thorough(ly)?|perfect|polished|robust)\b/i.test(prompt)) return { priority: "quality", why: "you asked for extra care" };
  if (mode !== "ask" && STAKES.test(prompt)) return { priority: "quality", why: "mistakes here would be costly" };
  if (size.level < 1.75 && size.size < 2.5) return { priority: "fast", why: "it's a small request" };
  if (mode === "ask") return { priority: size.level < 3 ? "fast" : "balanced", why: size.level < 3 ? "it's a question" : "it's a hard question" };
  return { priority: "balanced", why: "nothing in it favours speed, cost or extra care" };
}
export const settle = (choice: Choice, prompt: string, mode: Mode, size: Size): { priority: Priority; why: string | null } =>
  choice === "auto" ? readPriority(prompt, mode, size) : { priority: choice, why: null };

const NOT = /\b(?:don'?t|do not|never|not|without|instead of|why|if)\b[^.\n]{0,40}$/i;
/** Whether the person asks for sign-ups to be opened or closed, which is a setting of Launchpad's and nothing a model can change. Only what's said outright counts. */
export function askedAccess(prompt: string): Access | null {
  const said = (re: RegExp) => [...prompt.matchAll(re)].filter((m) => !NOT.test(prompt.slice(0, m.index))).at(-1);
  const set = said(/\bACCESS_MODE["'`]?\s*(?:=|:|to|as)\s*["'`]?(open|invite)\b/gi) ?? said(/\bACCESS_MODE["'`]?\s+from\s+\S+\s+to\s+["'`]?(open|invite)\b/gi);
  if (set) return set[1].toLowerCase() as Access;
  const open = said(/\b(?:remove|drop|disable|get rid of|turn off|stop (?:asking for|requiring)|no longer (?:need|require))\b[^.\n]{0,30}\b(?:invite|invitation)[ -](?:codes?|requirements?|only)\b/gi)
    ?? said(/\b(?:let|allow)\s+(?:anyone|anybody|everyone|everybody)\b[^.\n]{0,20}\b(?:sign[ -]?up|register|create an? accounts?)\b/gi);
  return open ? "open" : null;
}

const OUTPUT = [0, 800, 3000, 9000, 22_000, 45_000];
export const toTask = (s: { level: number; size: number }, repoTokens: number): Task => ({
  difficulty: difficultyOf(s.level) + stretch(OUTPUT[Math.round(s.size)]),
  output: OUTPUT[Math.round(s.size)],
  context: Math.min(repoTokens, [0, 8000, 20_000, 45_000, 90_000, 150_000][Math.round(s.size)]),
});

const Sizing = z.object({ level: z.int().min(1).max(5), size: z.int().min(1).max(5), parts: z.int().min(1).max(6) });

const SCALE = `level: how hard it is to get right the first time.
1 = a wording, colour or config change. 2 = a small, well-understood feature or fix. 3 = several connected files, or a bug whose cause isn't given. 4 = tricky state, concurrency, auth, data migration or an unfamiliar algorithm. 5 = research-grade or a deep redesign.
size: how much code will be written. 1 = under 50 lines. 2 = up to 200. 3 = up to 700. 4 = up to 2000. 5 = more.
parts: how many pieces different engineers could build at the same time, each in its own files, once they agree on the interfaces. 1 when each step depends on the one before, when it all happens in one or two files, or when the cause of a bug isn't known yet.`;

export async function sizeEdit(prompt: string, files: string[], repoTokens: number, providers: Provider[], signal?: AbortSignal) {
  // Sizing through a plan takes longer than it saves on an edit.
  const quick = providers.filter((p) => !onPlan(p));
  const r = await askJson(Sizing, `Rate this change request to a codebase.\n${SCALE}\n\nFiles:\n${files.slice(0, 200).join("\n")}\n\nRequest:\n${prompt}`, quick, signal);
  return { size: r?.value ?? sizeByRules(prompt, repoTokens), cost: r?.cost ?? 0 };
}

/* ---------- Planning a new app ---------- */

const Plan = z.object({
  name: z.string().describe("Short product name, 1 to 3 words"),
  slug: z.string().describe("Lowercase words joined by hyphens, for the repo and URL"),
  description: z.string().describe("One plain sentence"),
  kind: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]]).describe("service for a program that keeps running by itself with nobody looking at it: a game or chat bot, scraper, price watcher, monitor, scheduled job or queue worker. web when people mainly use it through its screens, even if it also stores data. The rest run in something the person already has: extension in a browser, script in MATLAB, a terminal or an operating system, addon inside another program it extends, engine for a game made in Unreal, Unity, Godot or another named engine"),
  backend: z.boolean().describe("True when data must be saved on a server, shared between devices or people, or tied to an account"),
  access: z.enum(["open", "invite"]).describe("open only when the request clearly wants anyone to be able to sign up; otherwise invite"),
  secrets: z.array(z.object({ name: z.string().describe("ENV_VAR_NAME"), why: z.string() })).describe("Third-party keys the request truly cannot work without. Usually empty. Never list the database, sign-in or AI keys."),
  brief: z.array(z.string()).describe("5 to 10 concrete requirements that fill in what the request leaves open, without adding features it doesn't imply"),
  level: z.int().min(1).max(5),
  size: z.int().min(1).max(5),
  parts: z.int().min(1).max(6),
});
export type Plan = z.infer<typeof Plan>;

export async function planApp(prompt: string, providers: Provider[], signal?: AbortSignal, kind?: Kind, media: Media[] = [], context = ""): Promise<{ plan: Plan; cost: number }> {
  const r = await askJson(
    Plan,
    `Plan an app from this request.${kind ? ` The person has settled that kind is "${kind}".` : ""}
kind web: a Next.js app on Vercel, used mostly from a phone. If backend is true it gets Postgres plus ready-made accounts, with email and password and with Google.
kind service: one always-on Node program on Fly.io with a small disk for SQLite and a public page showing whether it works. backend is false. List the account keys it can't work without, such as a bot token, under secrets.
kind extension: a browser extension for Chrome, Edge and Firefox. kind script: a script or command-line program in the language the request calls for, such as MATLAB, Python, PowerShell or AppleScript. kind addon: a plugin, add-in or mod for another program, such as VS Code, Obsidian, Figma, Blender, Excel or Cider. kind engine: a game in a named game engine. A game without one is kind web. These four are never hosted: backend is false and secrets is empty, and the brief names the program, version and language it's for.
Prefer no backend when the app works from public data or can keep its state in the browser on one device. "View it from my phone" alone does not need a backend.
Prefer free data sources that need no key.
AI features run on each visitor's own AI account, which the web template already handles, so they need no key and no backend. A service can't have people sign in, so anything whose AI people use is kind web.
${SCALE}

Request:
${prompt}
${context}`,
    providers,
    signal,
    media,
  );
  if (r) {
    const settled = kind ?? r.value.kind;
    const secrets = (isForm(settled) ? [] : r.value.secrets).filter((s) => /^[A-Z][A-Z0-9_]{2,60}$/.test(s.name) && !isAiKey(s.name));
    return { plan: { ...r.value, kind: settled, backend: r.value.backend && settled === "web", slug: slugify(r.value.slug || r.value.name), secrets }, cost: r.cost };
  }
  const words = prompt.replace(/[^a-z0-9 ]/gi, " ").split(/\s+/).filter((w) => w.length > 2 && !/^(the|and|for|that|with|want|make|build|create|app|application|website|please|can|you|lets?|let|which|where)$/i.test(w));
  const name = words.slice(0, 3).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(" ") || "New App";
  const s = sizeByRules(prompt, 0, true);
  const guess = kind ?? guessKind(prompt);
  return {
    plan: { kind: guess, name, slug: slugify(name), description: prompt.split("\n")[0].slice(0, 160), backend: appShape(prompt, { kind: guess }).backend, access: "invite", secrets: [], brief: [], level: Math.round(s.level), size: Math.round(s.size), parts: s.parts },
    cost: 0,
  };
}

export { guessKind } from "./creation.ts";

export const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "app";
