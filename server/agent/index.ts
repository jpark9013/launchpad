import { findModel, priceOf, type Model } from "../models.ts";
import { redact } from "../scan.ts";
import type { Candidate, Repo } from "../types.ts";
import type { ToolContext } from "./tools.ts";
import { ClaudeSession } from "./claude.ts";
import { CodexSession } from "./codex.ts";
import { GeminiSession } from "./gemini.ts";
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
}

/** One conversation with one model. Later sends keep everything it has seen. */
export interface Session {
  send(prompt: string): Promise<string>;
}

export class AgentError extends Error {}
export const MAX_TURNS = 150;

export function openSession(route: Candidate, o: Omit<SessionOptions, "model" | "effort" | "onUsage"> & { cap: number | null; onSpend: (s: { cost: number; input: number; output: number }) => void }): Session {
  const model = findModel(route.provider, route.model);
  let spent = 0;
  const options: SessionOptions = {
    ...o,
    model,
    effort: route.effort,
    onText: (t) => o.onText(redact(t)),
    onThinking: (t) => o.onThinking(redact(t)),
    onUsage(u) {
      const cost = route.provider === "chatgpt" ? 0 : priceOf(model, u) + (u.extraCost ?? 0);
      spent += cost;
      o.onSpend({ cost, input: u.input, output: u.output });
      if (o.cap && spent > o.cap) throw new AgentError(`This run reached your $${o.cap.toFixed(2)} spending limit. The work so far is kept.`);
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
  }
}
