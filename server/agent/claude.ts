import type Anthropic from "@anthropic-ai/sdk";
import { endpoints } from "../config.ts";
import { settings } from "../db.ts";
import { watched } from "../limits.ts";
import { forClaude } from "../files.ts";
import { claudeProfile } from "../profile.ts";
import { vault } from "../vault.ts";
import { AgentError, arrival, MAX_TURNS, opening, type Session, type SessionOptions } from "./index.ts";
import { callTool, toolsFor } from "./tools.ts";

type Beta = Anthropic.Beta.Messages.BetaMessageParam;

export async function claudeClient() {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  if (settings.get<string>("claudeVia", "key") === "browser") {
    const profile = claudeProfile();
    if (!profile) throw new AgentError("Your Claude sign-in has ended. Sign in again in Settings.");
    return new Anthropic({ profile, ...(endpoints.anthropic ? { baseURL: endpoints.anthropic } : {}), maxRetries: 4, fetch: watched("claude") });
  }
  const apiKey = vault.get("provider", "Claude API key");
  if (!apiKey) throw new AgentError("Connect Claude in Settings.");
  return new Anthropic({ apiKey, authToken: null, baseURL: endpoints.anthropic ?? "https://api.anthropic.com", maxRetries: 4, fetch: watched("claude") });
}

export class ClaudeSession implements Session {
  private messages: Beta[] = [];
  o: SessionOptions;
  constructor(o: SessionOptions) {
    this.o = o;
  }

  async send(prompt: string) {
    const { o } = this;
    const client = await claudeClient();
    const { APIError } = await import("@anthropic-ai/sdk");
    this.messages.push({ role: "user", content: forClaude(opening(o, prompt, !this.messages.length)) });
    let unparseable = 0;
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const stream = client.beta.messages.stream(
        {
          model: o.model.id,
          max_tokens: o.model.maxOutput,
          system: o.system,
          messages: this.messages,
          tools: toolsFor(o).map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters as Anthropic.Beta.Messages.BetaTool.InputSchema, eager_input_streaming: true })),
          thinking: { type: "adaptive", display: "summarized" },
          output_config: { effort: o.effort },
          cache_control: { type: "ephemeral" },
          // Haiku has no server-side fallback; the others retry a declined request on a sibling model.
          ...(o.model.id.includes("haiku") ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
        },
        { signal: o.signal },
      );
      stream.on("text", o.onText);
      let message: Anthropic.Beta.Messages.BetaMessage;
      try {
        message = await stream.finalMessage();
        unparseable = 0;
      } catch (e) {
        // A malformed tool input or dropped connection is not an APIError; ask for the turn again.
        if (o.signal.aborted || e instanceof APIError || unparseable++ >= 2) throw e;
        continue;
      }
      for (const b of message.content) if (b.type === "thinking" && b.thinking) o.onThinking(b.thinking);

      const u = message.usage;
      const [read, write] = [u.cache_read_input_tokens ?? 0, u.cache_creation_input_tokens ?? 0];
      this.messages.push({ role: "assistant", content: message.content });
      o.onUsage({ input: u.input_tokens + read + write, cached: read, output: u.output_tokens, extraCost: (write * 0.25 * o.model.price.in) / 1e6 });

      if (message.stop_reason === "pause_turn") continue;
      if (message.stop_reason === "end_turn" || message.stop_reason === "stop_sequence") {
        const more = arrival(o);
        if (more) {
          this.messages.push({ role: "user", content: forClaude(more) });
          continue;
        }
        return message.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      }
      if (message.stop_reason === "refusal") {
        const why = message.stop_details?.type === "refusal" ? message.stop_details.explanation : null;
        throw new AgentError(`Claude declined this request${why ? `: ${why}` : "."}`);
      }
      if (message.stop_reason !== "tool_use") throw new AgentError(`Claude stopped early (${message.stop_reason}).`);

      const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
      for (const b of message.content) {
        if (b.type !== "tool_use") continue;
        const r = await callTool(b.name, b.input, o);
        results.push({ type: "tool_result", tool_use_id: b.id, content: r.pictures?.length ? [{ type: "text", text: r.text }, ...r.pictures.map((p) => ({ type: "image" as const, source: { type: "base64" as const, media_type: p.type as "image/png", data: p.data } }))] : r.text, is_error: !r.ok });
      }
      const more = arrival(o);
      this.messages.push({ role: "user", content: more ? [...results, ...forClaude(more)] : results });
    }
    throw new AgentError(`Stopped after ${MAX_TURNS} steps without finishing.`);
  }
}
