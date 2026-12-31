import { randomUUID } from "node:crypto";
import type OpenAI from "openai";
import { endpoints } from "../config.ts";
import { forOpenAI } from "../files.ts";
import { watched } from "../limits.ts";
import { vault } from "../vault.ts";
import { AgentError, arrival, MAX_TURNS, opening, type Session, type SessionOptions } from "./index.ts";
import { callTool, toolsFor } from "./tools.ts";

export async function openaiClient() {
  const { default: OpenAI } = await import("openai");
  const apiKey = vault.get("provider", "OpenAI API key");
  if (!apiKey) throw new AgentError("Add an OpenAI API key in Settings.");
  return new OpenAI({ apiKey, baseURL: endpoints.openai ?? "https://api.openai.com/v1", maxRetries: 4, fetch: watched("openai") });
}

export class OpenAISession implements Session {
  private input: OpenAI.Responses.ResponseInput = [];
  private cacheKey = randomUUID();
  o: SessionOptions;
  constructor(o: SessionOptions) {
    this.o = o;
  }

  async send(prompt: string) {
    const { o } = this;
    const client = await openaiClient();
    const { toResponseInputItems } = await import("openai/lib/responses/ResponseInputItems");
    this.input.push({ role: "user", content: forOpenAI(opening(o, prompt, !this.input.length)) });
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const stream = await client.responses.create(
        {
          model: o.model.id,
          instructions: o.system,
          input: this.input,
          tools: toolsFor(o).map((t) => ({ type: "function" as const, name: t.name, description: t.description, parameters: t.parameters, strict: false })),
          reasoning: { effort: o.effort as OpenAI.ReasoningEffort, summary: "auto" },
          max_output_tokens: o.model.maxOutput,
          prompt_cache_key: this.cacheKey,
          store: false,
          include: ["reasoning.encrypted_content"],
          stream: true,
        },
        { signal: o.signal },
      );
      let done: OpenAI.Responses.Response | undefined;
      for await (const e of stream) {
        if (e.type === "response.output_text.delta") o.onText(e.delta);
        else if (e.type === "response.reasoning_summary_text.done") o.onThinking(e.text);
        else if (e.type === "response.completed" || e.type === "response.incomplete") done = e.response;
        else if (e.type === "response.failed") throw new AgentError(e.response.error?.message ?? "OpenAI couldn't finish this response.");
        else if (e.type === "error") throw new AgentError(e.message);
      }
      if (!done) throw new AgentError("The connection to OpenAI dropped before the response finished.");
      if (done.usage) o.onUsage({ input: done.usage.input_tokens, cached: done.usage.input_tokens_details?.cached_tokens ?? 0, output: done.usage.output_tokens });
      // A cut-off response may hold half a tool call, so none of it runs.
      if (done.status === "incomplete") throw new AgentError(`OpenAI stopped early (${done.incomplete_details?.reason ?? "unknown reason"}).`);

      // store: false, so reasoning items travel with us and must go back unchanged.
      this.input.push(...toResponseInputItems(done.output));
      const calls = done.output.filter((i) => i.type === "function_call");
      if (!calls.length) {
        const more = arrival(o);
        if (!more) return done.output_text;
        this.input.push({ role: "user", content: forOpenAI(more) });
        continue;
      }
      for (const c of calls) {
        let args: unknown;
        try {
          args = JSON.parse(c.arguments);
        } catch {
          args = undefined;
        }
        const r = await callTool(c.name, args, o);
        this.input.push({ type: "function_call_output", call_id: c.call_id, output: r.pictures?.length ? [{ type: "input_text", text: r.text }, ...r.pictures.map((p) => ({ type: "input_image" as const, detail: "auto" as const, image_url: `data:${p.type};base64,${p.data}` }))] : r.text });
      }
      const more = arrival(o);
      if (more) this.input.push({ role: "user", content: forOpenAI(more) });
    }
    throw new AgentError(`Stopped after ${MAX_TURNS} steps without finishing.`);
  }
}
