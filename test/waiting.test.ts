import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { noteFailure, readReset, refills, setBudget, setWindows } from "../server/limits.ts";
import { choose, recordOutcome, worthWaiting } from "../server/router.ts";
import { runs } from "../server/db.ts";
import { Base } from "../server/run/base.ts";
import { blank } from "../server/run/common.ts";
import { carriesOn } from "../server/pipeline.ts";
import type { Candidate, Provider } from "../server/types.ts";

const hour = 3600_000;
const full = (p: Provider, inMs: number, minutes = 300) => setWindows(p, [{ name: "allowance", used: 100, minutes, resetsAt: Date.now() + inMs }]);
const free = (...all: Provider[]) => all.forEach((p) => setWindows(p, []));
const hard = { difficulty: 56, context: 6000, output: 22_000 };
const easy = { difficulty: 36, context: 2000, output: 800 };

test("a hard build waits for a model that can do it, and an easy one doesn't", () => {
  full("claudeplan", 2 * hour);
  // The only other one is a long way behind, as when three apps in a row went to it at 13%.
  const wait = worthWaiting({ ...hard, difficulty: 60 }, ["claudeplan"], "balanced");
  expect(wait).toMatchObject({ provider: "claudeplan", other: null });
  expect(wait!.until).toBeGreaterThan(Date.now() + hour);
  // Another company's best is about as good, so it takes over at once.
  expect(worthWaiting(hard, ["claudeplan", "openai"], "balanced")).toBeNull();
  expect(worthWaiting(easy, ["claudeplan", "googleplan"], "balanced")).toBeNull();
  // Of two that are out, the one that's back first.
  full("chatgpt", hour);
  expect(worthWaiting(hard, ["claudeplan", "chatgpt"], "balanced")).toMatchObject({ provider: "chatgpt" });
  // Picked by hand means that one, whatever else is free.
  expect(worthWaiting(easy, ["claudeplan", "openai"], "balanced", { manual: { provider: "claudeplan", model: "claude-opus-5-6" } })).toMatchObject({ provider: "claudeplan", other: null });
  free("claudeplan", "chatgpt");
  expect(worthWaiting(hard, ["claudeplan", "chatgpt"], "balanced")).toBeNull();
});

test("a weak replacement for what was at work is refused, and it says how weak", () => {
  full("claudeplan", hour);
  const had = { provider: "claudeplan", model: "claude-opus-5-6", effort: "high", success: 0.75 } as Candidate;
  // Everything else it did lately went wrong, so Auto knows better than its first guess.
  for (let i = 0; i < 40; i++) for (const m of ["gemini-4-carbon", "gemini-4-neon", "gemini-helium"]) for (const e of ["low", "medium", "high"]) recordOutcome(m, e, hard.difficulty, false);
  const wait = worthWaiting(hard, ["claudeplan", "googleplan"], "balanced", { had });
  expect(wait!.other!.provider).toBe("googleplan");
  expect(wait!.other!.success).toBeLessThan(0.2);
  free("claudeplan");
});

test("money that ran out isn't waited for", async () => {
  await noteFailure("openai", new Error("You exceeded your current quota: insufficient_quota, check your billing"));
  expect(refills("openai")).toBeNull();
  expect(worthWaiting(hard, ["openai"], "balanced")).toBeNull();
  expect(() => choose(hard, ["openai"], "balanced")).toThrow(/at its limit/);
  setBudget("gemini", 1);
  expect(refills("gemini")).toBeNull();
  setBudget("gemini", null);
});

test("the time in a refusal is read", async () => {
  const now = new Date(2026, 11, 26, 4, 14);
  const at = (...t: [number, number, number, number, number]) => new Date(...t).getTime();
  expect(readReset("You've hit your 5-hour limit · resets 4:30am (America/New_York)", now)).toBe(at(2026, 11, 26, 4, 30));
  expect(readReset("You've hit your limit · resets 3am", now)).toBe(at(2026, 11, 27, 3, 0));
  expect(readReset("You've hit your weekly limit · resets Jan 3, 12pm", now)).toBe(at(2027, 0, 3, 12, 0));
  expect(readReset("You've hit your usage limit. Try again at 9:15 PM.", now)).toBe(at(2026, 11, 26, 21, 15));
  expect(readReset("Rate limit reached", now)).toBeNull();
  expect(await noteFailure("googleplan", new Error("the file wasn't found"))).toBe(false);
});

/** Just enough of a run to have it wait. */
class Waits extends Base {
  constructor(signal = new AbortController().signal) {
    const run = runs.insert({ ...blank(), id: randomUUID().slice(0, 8), prompt: "x", stages: ["build"] });
    super(run.id, { mode: "edit", prompt: "x" }, signal);
  }
  get now() { return this.run; }
  hold = (task: typeof hard, p: Provider[]) => this.holdOut(task, p);
  queue = <T>(p: Provider, work: () => Promise<T>) => this.inTurn(p, work);
}

test("one team at a time on a plan", { timeout: 20_000 }, async () => {
  const order: string[] = [];
  const work = (name: string) => async () => {
    order.push(`${name} starts`);
    await new Promise((r) => setTimeout(r, 300));
    order.push(`${name} ends`);
  };
  const [a, b, c] = [new Waits(), new Waits(), new Waits()];
  const all = [a.queue("claudeplan", work("a")), b.queue("claudeplan", work("b")), c.queue("chatgpt", work("c"))];
  await vi.waitFor(() => expect(b.now.waiting?.why).toBe("Another app's team is working on your Claude plan"));
  await Promise.all(all);
  expect(order.filter((o) => !o.startsWith("c"))).toEqual(["a starts", "a ends", "b starts", "b ends"]);
  expect(order.indexOf("c starts")).toBeLessThan(2); // another plan has room of its own
  expect(b.now.waiting).toBeNull();
});

test("a wait of days ends the run and says so, and Stop ends any wait", async () => {
  full("claudeplan", 60 * hour, 10_080);
  const weekly = new Waits();
  await expect(weekly.hold(hard, ["claudeplan"])).rejects.toThrow(/Claude plan is at its limit until \w+ \d+\. No other connected model can take this\. Press Continue/);
  expect(weekly.now.waiting).toMatchObject({ until: expect.any(Number) });
  full("claudeplan", hour);
  const stop = new AbortController();
  const waits = new Waits(stop.signal);
  const held = waits.hold(hard, ["claudeplan"]);
  await vi.waitFor(() => expect(waits.now.waiting).toBeTruthy());
  stop.abort(new Error("Stopped."));
  await expect(held).rejects.toThrow("Stopped.");
  free("claudeplan");
  // One that was waiting when Launchpad closed goes on waiting after it opens, however often that happens.
  expect(carriesOn({ mode: "edit", stages: ["build"], resumes: "earlier", waiting: waits.now.waiting })).toBe(true);
  expect(carriesOn({ mode: "edit", stages: ["build"], resumes: "earlier" })).toBe(false);
});
