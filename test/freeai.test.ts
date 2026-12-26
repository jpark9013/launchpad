import { afterAll, beforeAll, expect, test } from "vitest";
import { fakes } from "./fakes.ts";
import { repo } from "./helpers.ts";

let services: Awaited<ReturnType<typeof fakes>>;
let free: typeof import("../server/freeai.ts");
let vault: (typeof import("../server/vault.ts"))["vault"];
beforeAll(async () => {
  services = await fakes(() => ({ text: "" }), () => ({}));
  process.env.LAUNCHPAD_OPENROUTER_URL = `http://127.0.0.1:${services.port}/openrouter`;
  process.env.LAUNCHPAD_NO_BROWSER = "1";
  [free, { vault }] = [await import("../server/freeai.ts"), await import("../server/vault.ts")];
});
afterAll(() => services.close());

const app = repo("/free", { id: "free", name: "Shop", template: "base" });
const approve = async (code = "good", state?: string) => {
  const to = new URL(await free.startFreeAi(app, { daily: 3, dollars: 5 }));
  const back = to.searchParams.get("callback_url")!.replace("localhost", "127.0.0.1");
  return { to, answer: await fetch(`${back}?code=${code}&state=${state ?? to.searchParams.get("state")}`) };
};

test("the owner's key is kept only when OpenRouter will stop it at the agreed amount", async () => {
  expect(await free.freeAi(app)).toEqual({ on: false, waiting: false, error: null });
  const { to, answer } = await approve();
  expect(Object.fromEntries(to.searchParams)).toMatchObject({ limit: "5", code_challenge_method: "S256", key_label: "Shop free uses" });
  expect(answer.status).toBe(200);
  expect(vault.names("repo:free")).toEqual(["AI_FREE_DAILY", "AI_FREE_KEY"]);
  services.seen.openrouter.left = 3.5;
  expect(await free.freeAi(app)).toEqual({ on: true, daily: 3, waiting: false, error: null, gone: false, limit: 5, left: 3.5, monthly: false });
  free.stopFreeAi(app);
  expect(vault.names("repo:free")).toEqual([]);

  for (const limit of [null, 500]) {
    services.seen.openrouter.limit = limit;
    expect((await approve()).answer.status).toBe(400);
    expect(vault.names("repo:free")).toEqual([]);
    expect((await free.freeAi(app)).error).toMatch(limit ? /may spend \$500/ : /no spending limit/);
  }
});

test("an answer that isn't OpenRouter's is ignored", async () => {
  services.seen.openrouter.limit = 5;
  expect((await approve("good", "guess")).answer.status).toBe(404);
  expect(await free.freeAi(app)).toMatchObject({ on: false, waiting: true });
  free.stopFreeAi(app);
  expect((await approve("bad")).answer.status).toBe(400);
  expect(vault.names("repo:free")).toEqual([]);
});
