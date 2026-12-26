import { findModel, priceOf, type Model } from "../models.ts";
import { recordSpending } from "../limits.ts";
import { describe, mediaOf, mentioned, type Message } from "../files.ts";
import { redact } from "../scan.ts";
import type { Attached, Candidate, Repo } from "../types.ts";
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
}
export interface Arrival { text: string; files: Attached[] }

/** A prompt with its attachments. The first one in a conversation brings all of them. */
export function opening(o: SessionOptions, prompt: string, first: boolean): Message {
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
  send(prompt: string): Promise<string>;
}

export class AgentError extends Error {}
export const MAX_TURNS = 150;

export function openSession(route: Candidate, o: Omit<SessionOptions, "model" | "effort" | "onUsage"> & { onSpend: (s: { cost: number; input: number; output: number }) => void }): Session {
  const model = findModel(route.provider, route.model);
  const options: SessionOptions = {
    ...o,
    model,
    effort: route.effort,
    onText: (t) => o.onText(redact(t)),
    onThinking: (t) => o.onThinking(redact(t)),
    onUsage(u) {
      const cost = onPlan(route.provider) ? 0 : priceOf(model, u) + (u.extraCost ?? 0);
      recordSpending(route.provider, cost, u.input + u.output);
      o.onSpend({ cost, input: u.input, output: u.output });
    },
  };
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
}
