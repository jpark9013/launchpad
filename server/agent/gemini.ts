import type { Content, Part } from "@google/genai";
import { endpoints } from "../config.ts";
import { forGemini } from "../files.ts";
import { vault } from "../vault.ts";
import { AgentError, arrival, MAX_TURNS, opening, type Session, type SessionOptions } from "./index.ts";
import { callTool, toolsFor } from "./tools.ts";

export async function geminiClient() {
  const { GoogleGenAI } = await import("@google/genai");
  const apiKey = vault.get("provider", "Gemini API key");
  if (!apiKey) throw new AgentError("Add a Gemini API key in Settings.");
  return new GoogleGenAI({ apiKey, vertexai: false, httpOptions: { baseUrl: endpoints.gemini, retryOptions: { attempts: 5 } } });
}

export class GeminiSession implements Session {
  private contents: Content[] = [];
  o: SessionOptions;
  constructor(o: SessionOptions) {
    this.o = o;
  }

  async send(prompt: string) {
    const { o } = this;
    const client = await geminiClient();
    const { ThinkingLevel } = await import("@google/genai");
    const LEVEL = { low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH, xhigh: ThinkingLevel.HIGH, max: ThinkingLevel.HIGH };
    this.contents.push({ role: "user", parts: forGemini(opening(o, prompt, !this.contents.length)) });
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const stream = await client.models.generateContentStream({
        model: o.model.id,
        contents: this.contents,
        config: {
          systemInstruction: o.system,
          tools: [{ functionDeclarations: toolsFor(o).map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }],
          thinkingConfig: { thinkingLevel: LEVEL[o.effort], includeThoughts: true },
          maxOutputTokens: o.model.maxOutput,
          abortSignal: o.signal,
        },
      });
      // Parts go back exactly as received: they carry thought signatures the API checks.
      const parts: Part[] = [];
      let finish: string | undefined;
      let blocked: string | undefined;
      let usage = { input: 0, cached: 0, output: 0 };
      for await (const chunk of stream) {
        const c = chunk.candidates?.[0];
        for (const p of c?.content?.parts ?? []) {
          parts.push(p);
          if (p.text) (p.thought ? o.onThinking : o.onText)(p.text);
        }
        finish = c?.finishReason ?? finish;
        blocked = chunk.promptFeedback?.blockReason ?? blocked;
        const u = chunk.usageMetadata;
        if (u) usage = { input: u.promptTokenCount ?? 0, cached: u.cachedContentTokenCount ?? 0, output: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) };
      }
      o.signal.throwIfAborted();
      o.onUsage(usage);
      if (blocked) throw new AgentError(`Gemini declined this request (${blocked}).`);
      if (finish !== "STOP") throw new AgentError(`Gemini stopped early (${finish ?? "connection dropped"}).`);

      this.contents.push({ role: "model", parts });
      const calls = parts.flatMap((p) => p.functionCall ?? []);
      if (!calls.length) {
        const more = arrival(o);
        if (!more) return parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("");
        this.contents.push({ role: "user", parts: forGemini(more) });
        continue;
      }
      const results: Part[] = [];
      for (const c of calls) {
        const r = await callTool(c.name ?? "", c.args, o);
        results.push({ functionResponse: { id: c.id, name: c.name, response: r.ok ? { output: r.text } : { error: r.text }, ...(r.pictures?.length ? { parts: r.pictures.map((p) => ({ inlineData: { mimeType: p.type, data: p.data } })) } : {}) } });
      }
      const more = arrival(o);
      this.contents.push({ role: "user", parts: more ? [...results, ...forGemini(more)] : results });
    }
    throw new AgentError(`Stopped after ${MAX_TURNS} steps without finishing.`);
  }
}
