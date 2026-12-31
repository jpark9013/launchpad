import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { request } from "./stubs/next-headers.ts";

/** The web template's lib/ai.ts, with Next.js, OpenAI and OpenRouter faked. */
type Json = Record<string, any>;
const at = (f: string): string => `../templates/base/lib/${f}.ts`;
let shared: typeof request;
let ai: Json, keys: Json, chatgpt: Json;
let calls: { url: string; auth: string; body: any }[] = [];
let answers: Record<string, () => Response> = {};

const sse = (...events: object[]) => new Response(events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
const say = (text: string) => Response.json({ choices: [{ message: { content: text } }] });
const said = (text: string) => sse({ type: "response.output_text.delta", delta: text.slice(0, 2) }, { type: "response.output_text.delta", delta: text.slice(2) }, { type: "response.completed" });
const spent = () => Response.json({ error: { code: "subscription_sharing_usage_limit_exceeded" } }, { status: 429 });
const ask = { messages: [{ role: "system", content: "Be brief." }, { role: "user", content: "Hi" }], model: "~google/gemini-flash-latest" };

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv("CHATGPT_CLIENT_ID", "oaiapp_1").stubEnv("CHATGPT_CLIENT_SECRET", "shh").stubEnv("AI_FREE_KEY", "").stubEnv("AI_FREE_DAILY", "2");
  [ai, keys, chatgpt] = [await import(at("ai")), await import(at("ai-key")), await import(at("ai-chatgpt"))];
  shared = (await import("./stubs/next-headers.ts")).request;
  shared.headers = new Headers({ "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty", "x-real-ip": "1.1.1.1" });
  calls = [];
  answers = {
    "/v1/models": () => Response.json({ models: [{ slug: "hidden", visibility: "hide" }, { slug: "gpt-big", visibility: "list" }, { slug: "gpt-mini", visibility: "list" }] }),
    "/v1/responses": () => said("From ChatGPT"),
    "/api/v1/chat/completions": () => say("From OpenRouter"),
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body && Object.fromEntries(init.body as URLSearchParams);
    calls.push({ url: String(url), auth: new Headers(init.headers).get("authorization") ?? "", body });
    return answers[new URL(url).pathname]();
  });
});
afterEach(() => (vi.unstubAllGlobals(), vi.unstubAllEnvs()));

const jar = () => ({ get: (n: string) => (shared.jar.has(n) ? { value: shared.jar.get(n)! } : undefined), set: (n: string, v: string) => shared.jar.set(n, v), delete: (n: string) => shared.jar.delete(n) });
const withChatgpt = (over: Json = {}) => keys.writeLong(jar(), "ai_chatgpt", JSON.stringify({ access: "a".repeat(5000), refresh: "r1", expires: Date.now() + 3.6e6, ...over }));
const withOpenRouter = () => shared.jar.set("ai", keys.seal("sk-or-visitor"));
const to = (part: string) => calls.filter((c) => c.url.includes(part));

test("someone signed in with both uses ChatGPT, in the form OpenAI wants", async () => {
  withChatgpt();
  withOpenRouter();
  expect(await ai.aiAccess()).toEqual({ chatgpt: true, openrouter: true, free: 0 });
  expect(await ai.aiText({ ...ask, response_format: { type: "json_schema", json_schema: { name: "x", strict: true, schema: {} } } })).toBe("From ChatGPT");
  expect(to("openrouter")).toEqual([]);
  expect(to("/responses")[0].body).toEqual({ model: "gpt-mini", instructions: "Be brief.", input: [{ role: "user", content: "Hi" }], store: false, stream: true, text: { format: { type: "json_schema", name: "x", strict: true, schema: {} } } });
});

test("OpenRouter steps in when the ChatGPT plan is at its limit, but not when ChatGPT is only away", async () => {
  withChatgpt();
  withOpenRouter();
  answers["/v1/responses"] = spent;
  expect(await ai.aiText(ask)).toBe("From OpenRouter");
  // The limit can also arrive once the answer has started.
  answers["/v1/responses"] = () => sse({ type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded" } } });
  expect(await (await ai.ai({ ...ask, stream: true })).text()).toContain("From OpenRouter");
  const before = to("openrouter").length;
  answers["/v1/responses"] = () => new Response("", { status: 503 });
  await expect(ai.aiText(ask)).rejects.toMatchObject({ status: 502 });
  expect(to("openrouter")).toHaveLength(before);
  shared.jar.delete("ai");
  answers["/v1/responses"] = spent;
  await expect(ai.aiText(ask)).rejects.toMatchObject({ status: 429, message: expect.stringContaining("ChatGPT plan") });
});

test("a stream from ChatGPT reads like one from OpenRouter, and an answer cut short is an error", async () => {
  withChatgpt();
  const lines = async () => (await (await ai.ai({ ...ask, stream: true })).text()).split("\n\n").filter(Boolean).map((l: string) => l.slice(6));
  const got = await lines();
  expect(got.at(-1)).toBe("[DONE]");
  expect(got.slice(0, -1).map((l: string) => JSON.parse(l).choices[0].delta.content ?? "").join("")).toBe("From ChatGPT");
  answers["/v1/responses"] = () => sse({ type: "response.output_text.delta", delta: "Half" });
  expect(JSON.parse((await lines()).at(-1)!)).toMatchObject({ error: {}, choices: [{ finish_reason: "error" }] });
  await expect(ai.aiText(ask)).rejects.toMatchObject({ status: 502 });
});

test("an old ChatGPT sign-in is renewed once, and forgotten when OpenAI has ended it", async () => {
  withChatgpt({ expires: 0 });
  answers["/api/accounts/oauth/token"] = () => Response.json({ access_token: "a2", refresh_token: "r2", expires_in: 3600 });
  const before = new Map(shared.jar);
  await ai.aiText(ask);
  expect(JSON.parse(keys.readLong(jar(), "ai_chatgpt"))).toMatchObject({ access: "a2", refresh: "r2" });
  expect(to("/token")[0]).toMatchObject({ auth: `Basic ${Buffer.from("oaiapp_1:shh").toString("base64")}`, body: { grant_type: "refresh_token", refresh_token: "r1", client_id: "oaiapp_1" } });
  shared.jar = before; // a second tab, still holding the old one
  await ai.aiText(ask);
  expect(to("/token")).toHaveLength(1);

  withChatgpt({ expires: 0, refresh: "dead" });
  answers["/api/accounts/oauth/token"] = () => Response.json({ error: "invalid_grant" }, { status: 400 });
  await expect(ai.aiText(ask)).rejects.toMatchObject({ status: 401 });
  expect((await ai.aiAccess()).chatgpt).toBe(false);
});

test("a ChatGPT sign-in counts only if it's meant for this app and allows use of the plan", async () => {
  const claims = (over: Json = {}) => `x.${Buffer.from(JSON.stringify({ iss: "https://auth.openai.com", aud: "oaiapp_1", sub: "u", exp: Date.now() / 1000 + 60, nonce: "n", ...over })).toString("base64url")}.x`;
  const redeem = (id_token: string, scope = "openid chatgpt.tokens.use.direct") => {
    answers["/api/accounts/oauth/token"] = () => Response.json({ access_token: "a", refresh_token: "r", scope, id_token });
    return chatgpt.redeem({ code: "c", verifier: "v", redirect: "https://x/api/ai/chatgpt", nonce: "n" });
  };
  expect(await redeem(claims())).toMatchObject({ access: "a", refresh: "r" });
  expect(await redeem(claims({ nonce: "other" }))).toBeNull();
  expect(await redeem(claims({ aud: "oaiapp_2" }))).toBeNull();
  expect(await redeem(claims(), "openid")).toBeNull();
  vi.stubEnv("CHATGPT_CLIENT_ID", "");
  withChatgpt();
  expect((await ai.aiAccess()).chatgpt).toBeNull();
});

test("free uses are off until the owner switches them on, counted, cheap, and never spent on someone signed in", async () => {
  expect(await ai.aiReady()).toBe(false);
  await expect(ai.aiText(ask)).rejects.toMatchObject({ status: 401 });
  vi.stubEnv("AI_FREE_KEY", "sk-or-owner");
  expect(await ai.aiAccess()).toMatchObject({ free: 2 });
  await ai.aiText({ ...ask, model: "~anthropic/claude-opus-latest" });
  expect(calls.at(-1)).toMatchObject({ auth: "Bearer sk-or-owner", body: { model: "~google/gemini-flash-latest" } });
  await ai.aiText(ask);
  await expect(ai.aiText(ask)).rejects.toMatchObject({ status: 401, message: expect.stringContaining("today's free uses") });
  // Clearing cookies helps for a while; the address is counted too.
  let more = 0;
  for (let i = 0; i < 10; i++) (shared.jar.clear(), await ai.aiText(ask).then(() => more++, () => {}));
  expect(more).toBe(4);
  withOpenRouter();
  await ai.aiText(ask);
  expect(calls.at(-1)!.auth).toBe("Bearer sk-or-visitor");
});

test("free uses end when the owner's amount is spent", async () => {
  vi.stubEnv("AI_FREE_KEY", "sk-or-owner");
  answers["/api/v1/chat/completions"] = () => new Response("", { status: 402 });
  await expect(ai.aiText(ask)).rejects.toMatchObject({ status: 401 });
  expect((await ai.aiAccess()).free).toBe(0);
});

test.each(["chatgpt", "openrouter", "free"])("AI on %s refuses other sites and page loads", async (which) => {
  if (which === "chatgpt") withChatgpt();
  if (which === "openrouter") withOpenRouter();
  if (which === "free") vi.stubEnv("AI_FREE_KEY", "sk-or-owner");
  shared.drawing = true;
  await expect(ai.aiText(ask)).rejects.toMatchObject({ status: 403 });
  shared.drawing = false;
  shared.headers.set("sec-fetch-site", "cross-site");
  await expect(ai.aiText(ask)).rejects.toMatchObject({ status: 403 });
  expect(calls).toEqual([]);
});

test("AI connections belong to the current app login, including on shared devices", async () => {
  const cookie = "__Secure-better-auth.session_token";
  shared.jar.set(cookie, "first-session");
  shared.jar.set("ai", keys.seal("sk-or-visitor", keys.sessionOf(jar())));
  withChatgpt();
  expect(await ai.aiAccess()).toMatchObject({ chatgpt: true, openrouter: true });
  shared.jar.set(cookie, "second-session");
  expect(await ai.aiAccess()).toMatchObject({ chatgpt: false, openrouter: false });
  shared.jar.delete(cookie);
  expect(await ai.aiAccess()).toMatchObject({ chatgpt: false, openrouter: false });
  expect(calls).toHaveLength(0);
});
