import { expect, test } from "vitest";
import { isAiKey, ownerAi, repair } from "../server/guardrail.ts";
import { framable } from "../server/tracker.ts";
import { systemFor } from "../server/prompts.ts";
import { put, repo, tmp } from "./helpers.ts";

const uses = (files: Record<string, string>) => {
  const dir = tmp();
  put(dir, files);
  return ownerAi(dir, Object.keys(files)).map((u) => `${u.file}:${u.line}`);
};

test.each([
  ["a key from the environment", "a.ts", "const k = process.env.OPENAI_API_KEY"],
  ["Python", "a.py", 'os.environ["ANTHROPIC_API_KEY"]'],
  ["a renamed one", "a.py", 'os.getenv("MY_GEMINI_KEY")'],
  ["a client that finds the key itself", "a.ts", "const c = new Anthropic();"],
  ["the same with empty options", "a.ts", "new OpenAI({})"],
  ["the same in Python", "a.py", "client = genai.Client()"],
  ["an AI SDK provider", "a.ts", 'import { openai } from "@ai-sdk/openai";'],
  ["Vercel's gateway", "a.ts", 'import { generateText } from "ai"; generateText({ model: "anthropic/claude-opus-5.6" })'],
  ["a setting in a config file", "fly.toml", 'HF_TOKEN = "x"'],
])("the AI rule catches %s", (_, file, text) => expect(uses({ [file]: `\n${text}\n` })).toEqual([`${file}:2`]));

test("the AI rule leaves alone visitors' own accounts and everything that isn't AI", () => {
  expect(uses({
    "own.ts": 'import { createOpenAI } from "@ai-sdk/openai"; createOpenAI({ apiKey: visitorKey }); new OpenAI({ apiKey: visitorKey });',
    "other.ts": "process.env.MAIL_API_KEY; process.env.LICHESS_TOKEN; process.env.DETAIL_KEY; process.env.AI_COOKIE_SECRET",
    "README.md": "This never reads OPENAI_API_KEY.",
    "test/x.ts": "process.env.OPENAI_API_KEY",
  })).toEqual([]);
  expect(["OPENAI_API_KEY", "HF_TOKEN", "NEXT_PUBLIC_GEMINI_API_KEY", "AI_GATEWAY_API_KEY", "AI_FREE_KEY"].every((n) => isAiKey(n))).toBe(true);
  expect(["STRIPE_SECRET_KEY", "DATABASE_URL", "AI_COOKIE_SECRET", "GOOGLE_MAPS_KEY"].some((n) => isAiKey(n))).toBe(false);
});

test("in an app made here, a visitor's AI account is reached only through lib/ai.ts", () => {
  const dir = tmp();
  const bad = {
    "a.ts": 'import { unseal } from "@/lib/ai-key";',
    "b.ts": 'const { unseal } = await import("../lib/ai-key.ts");',
    "c.ts": "process.env.AI_COOKIE_SECRET",
    "d.ts": 'fetch("https://openrouter.ai/api/v1/chat/completions", { headers: { authorization: pasted } })',
    "e.ts": 'import { createOpenAI } from "@ai-sdk/openai"; createOpenAI({ apiKey: pasted });',
    "g.ts": 'import { askPlan } from "@/lib/ai-chatgpt";',
    "h.ts": "process.env.AI_FREE_KEY",
    "f.ts": 'import OpenAI from "openai"; new OpenAI({ apiKey: pasted });',
  };
  const fine = { "lib/ai.ts": 'import { unseal } from "@/lib/ai-key";', "lib/ai-key.ts": "process.env.AI_COOKIE_SECRET", "app/page.tsx": 'import { aiConnected } from "@/lib/ai"; const a = "openrouter.ai/settings/keys";' };
  put(dir, { ...bad, ...fine });
  expect(ownerAi(dir, [...Object.keys(bad), ...Object.keys(fine)], true).map((u) => u.file)).toEqual(Object.keys(bad));
});

test("who may show a site in a frame", () => {
  const ok = (h: Record<string, string>) => framable(new Headers(h), "http://127.0.0.1:4321");
  expect(ok({})).toBe(true);
  expect(ok({ "x-frame-options": "SAMEORIGIN" })).toBe(false);
  expect(ok({ "content-security-policy": "default-src 'self'; frame-ancestors 'none'" })).toBe(false);
  // The newer rule wins over the older header.
  expect(ok({ "content-security-policy": "frame-ancestors 'self' http://127.0.0.1:*; object-src 'none'", "x-frame-options": "DENY" })).toBe(true);
});

test("without the template, a model is told to offer ChatGPT and OpenRouter instead of asking for keys", () => {
  const told = (over: object) => systemFor(repo("/x", over), "edit");
  expect(told({})).toMatch(/ChatGPT, which uses the plan.*and OpenRouter.*Don't ask people to find and paste an API key/s);
  expect(told({ template: "base" })).not.toContain("code_challenge");
  expect(repair([{ file: "a.js", line: 1, what: "OPENAI_API_KEY" }], false)).toContain("https://openrouter.ai/auth");
});
