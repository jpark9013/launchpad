import { findModel, priceOf, type Model } from "../models.ts";
import { recordSpending } from "../limits.ts";
import { describe, mediaOf, mentioned, type Message } from "../files.ts";
import { redact } from "../scan.ts";
import type { Attached, Candidate, Provider, Repo } from "../types.ts";
import type { ToolContext } from "./tools.ts";
import { onPlan } from "../plans.ts";
import { ClaudeSession } from "./claude.ts";
import { ClaudePlanSession } from "./claudeplan.ts";
import { CodexSession } from "./codex.ts";
import { GeminiSession } from "./gemini.ts";
import { GooglePlanSession } from "./googleplan.ts";
import { OpenAISession } from "./openai.ts";

export interface Usage {
  /** All prompt tokens, cached ones included. */
  input: number;
  cached: number;
  output: number;
  /** Set when the provider's own rates differ from the plain formula, e.g. cache writes. */
  extraCost?: number;
  /** How much the conversation holds after the last step, when the program says so. Left out, it's worked out. */
  holds?: number;
}

export interface SessionOptions {
  model: Model;
  effort: Candidate["effort"];
  system: string;
  repo: Repo;
  readOnly: boolean;
  signal: AbortSignal;
  onText: (text: string) => void;
  onThinking: (text: string) => void;
  onTool: ToolContext["onTool"];
  onUsage: (usage: Usage) => void;
  /** Whether the person has added something, and taking it. Sessions look between steps. */
  waiting?: () => boolean;
  inbox?: () => Arrival | null;
  /** Every attachment the model should have seen by now, and whether the repo holds copies. */
  files?: () => Attached[];
  /** Set until the first message of a request has gone out, which is the one that brings the attachments. */
  starts?: boolean;
}
export interface Arrival { text: string; files: Attached[] }

/** A prompt with its attachments. The first one of a request brings all of them. */
export function opening(o: SessionOptions, prompt: string, fresh: boolean): Message {
  const first = fresh || Boolean(o.starts);
  o.starts = false;
  const files = first ? (o.files?.() ?? []) : [];
  const message = { text: [prompt, describe(files)].filter(Boolean).join("\n\n"), media: [...mediaOf(files), ...(first ? mentioned(o.repo.path, prompt) : [])] };
  const more = arrival(o);
  return more ? { text: `${message.text}\n\n${more.text}`, media: [...message.media, ...more.media] } : message;
}
/** Whatever the person has added since the last look. */
export function arrival(o: SessionOptions): Message | null {
  const more = o.inbox?.();
  if (!more) return null;
  return { text: [more.text, describe(more.files, o.files?.())].filter(Boolean).join("\n\n"), media: [...mediaOf(more.files), ...mentioned(o.repo.path, more.text)] };
}

/** One conversation with one model. Later sends keep everything it has seen. */
export interface Session {
  /** Replaced when another request goes on with the conversation. */
  o: SessionOptions;
  send(prompt: string): Promise<string>;
}

export class AgentError extends Error {}
export const MAX_TURNS = 150;

type Opening = Omit<SessionOptions, "model" | "effort" | "onUsage" | "starts"> & { onSpend: (s: { cost: number; input: number; cached: number; output: number }) => void };
/** Tokens each conversation holds, which every further step reads again. */
const held = new WeakMap<Session, number>();
export const holds = (s: Session) => held.get(s) ?? 0;

function optionsFor(route: Candidate, o: Opening, session: () => Session): SessionOptions {
  const model = findModel(route.provider, route.model);
  let steps = 0;
  return {
    ...o,
    model,
    effort: route.effort,
    starts: true,
    onText: (t) => o.onText(redact(t)),
    onThinking: (t) => o.onThinking(redact(t)),
    onTool: (e) => (steps++, o.onTool(e)),
    onUsage(u) {
      const cost = onPlan(route.provider) ? 0 : priceOf(model, u) + (u.extraCost ?? 0);
      // A program gives one sum for all its steps. The conversation grew evenly, more or less, from what it held to what it holds.
      const before = holds(session());
      held.set(session(), u.holds ?? (onPlan(route.provider) ? Math.max(before, (2 * u.input) / (steps + 1) - before) : u.input + u.output));
      steps = 0;
      recordSpending(route.provider, cost, u.input + u.output);
      o.onSpend({ cost, input: u.input, cached: u.cached, output: u.output });
    },
  };
}

export function openSession(route: Candidate, o: Opening): Session {
  const options = optionsFor(route, o, () => session);
  const session: Session = (() => {
    switch (route.provider) {
      case "claude":
        return new ClaudeSession(options);
      case "openai":
        return new OpenAISession(options);
      case "gemini":
        return new GeminiSession(options);
      case "chatgpt":
        return new CodexSession(options);
      case "claudeplan":
        return new ClaudePlanSession(options);
      case "googleplan":
        return new GooglePlanSession(options);
    }
  })();
  return session;
}

/* ---------- Going on with a conversation in the next request ---------- */

/**
 * A new conversation reads the repo again, and that's most of what a small change costs. So the
 * last one in each chat is kept while its provider still has it cached. Going on is only worth it
 * with the same model, effort and instructions, since a change to any of them empties the cache,
 * and only while it's short, since each step reads all of it.
 */
export interface Kept { session: Session; route: Candidate; readOnly: boolean; /** Its instructions, without what changes by itself. */ told: string; /** The files as it left them. */ after: string; at: number }
const kept = new Map<string, Kept>();
const MINUTES: Record<Provider, number> = { claudeplan: 55, claude: 5, openai: 10, gemini: 10, chatgpt: 15, googleplan: 15 };
const LONGEST = 120_000;

export function keep(chat: string, k: Omit<Kept, "at">) {
  kept.delete(chat);
  if (holds(k.session) > LONGEST) return;
  const entry = { ...k, at: Date.now() };
  kept.set(chat, entry);
  // Don't retain the conversation in the timer closure after eviction.
  expire(chat, entry.at, MINUTES[k.route.provider]);
  // Each holds a whole conversation in memory.
  while (kept.size > 12) kept.delete(kept.keys().next().value!);
}
function expire(chat: string, at: number, minutes: number) {
  setTimeout(() => {
    if (kept.get(chat)?.at === at) kept.delete(chat);
  }, minutes * 60_000).unref();
}
/** The conversation a request in this chat could go on with. */
export function keptFor(chat: string, readOnly: boolean, told: string): Kept | null {
  const k = kept.get(chat);
  if (k && Date.now() - k.at > MINUTES[k.route.provider] * 60_000) kept.delete(chat);
  return k && kept.has(chat) && k.readOnly === readOnly && k.told === told ? k : null;
}
export const forget = (chat: string) => void kept.delete(chat);
/** The same conversation, heard by the run that asks now. The instructions stay word for word, or the cache is lost. */
export function goOn(k: Kept, o: Opening): Session {
  k.session.o = optionsFor(k.route, { ...o, system: k.session.o.system }, () => k.session);
  return k.session;
}
