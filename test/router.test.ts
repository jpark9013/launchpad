import { expect, test } from "vitest";
import { allFull, limitNotes, pressure, recordSpending, setBudget, setWindows } from "../server/limits.ts";
import { MODELS, priceOf, findModel } from "../server/models.ts";
import { choose, difficultyOf, escalate, rank, recordOutcome, secondOpinion, type Task } from "../server/router.ts";
import { sizeByRules, toTask } from "../server/triage.ts";
import type { Provider } from "../server/types.ts";

const all: Provider[] = ["claude", "openai", "gemini"];
const ability = (c: { model: string; provider: Provider; effort: string }) => findModel(c.provider, c.model).ability[c.effort as "high"]!;
const easy: Task = { difficulty: difficultyOf(1), output: 800, context: 5000 };
const hard: Task = { difficulty: difficultyOf(5), output: 22_000, context: 90_000 };

test("easy work goes to a cheap model, hard work to a strong one", () => {
  const e = choose(easy, all, "balanced").chosen;
  const h = choose(hard, all, "balanced").chosen;
  expect(e.cost).toBeLessThan(0.1);
  expect(ability(h)).toBeGreaterThan(ability(e) + 8);
});

test("each preset moves the choice the way its name says", () => {
  const mid: Task = { difficulty: difficultyOf(4), output: 9000, context: 45_000 };
  const pick = (p: "balanced" | "quality" | "cheap" | "fast") => choose(mid, all, p).chosen;
  expect(pick("quality").success).toBeGreaterThanOrEqual(pick("balanced").success);
  expect(pick("cheap").cost).toBeLessThanOrEqual(pick("balanced").cost);
  expect(pick("fast").minutes).toBeLessThanOrEqual(pick("balanced").minutes);
});

test("the winner has the lowest total cost to finish among reliable options", () => {
  const r = rank(hard, all, "balanced");
  expect(r[0].score).toBe(Math.min(...r.map((c) => c.score)));
});

test("poor results on real work push a model down; good ones bring it back", () => {
  const first = choose(easy, all, "balanced").chosen;
  for (let i = 0; i < 20; i++) recordOutcome(first.model, first.effort, easy.difficulty, false);
  const second = choose(easy, all, "balanced").chosen;
  expect(`${second.model}:${second.effort}`).not.toBe(`${first.model}:${first.effort}`);
  for (let i = 0; i < 400; i++) recordOutcome(first.model, first.effort, easy.difficulty, true);
  expect(choose(easy, all, "balanced").chosen.model).toBe(first.model);
});

test("escalation only goes up, and ends when nothing stronger is left", () => {
  const start = choose(easy, all, "cheap").chosen;
  const up = escalate(easy, start, new Set(), all, "cheap")!;
  expect(ability(up.route.chosen)).toBeGreaterThan(ability(start));
  const top = rank(hard, all, "quality").reduce((a, b) => (ability(a) > ability(b) ? a : b));
  expect(escalate(hard, top, new Set(), all, "quality")).toBeNull();
});

test("spending cap and provider limits are respected", () => {
  expect(rank(hard, all, "quality", { cap: 1 }).every((c) => c.cost <= 1)).toBe(true);
  expect(rank(hard, ["gemini"], "balanced").every((c) => c.provider === "gemini")).toBe(true);
  expect(() => choose(easy, [], "balanced")).toThrow(/No AI is connected/);
});

test("prices: cache discount and long-context tier", () => {
  const astra = MODELS.find((m) => m.id === "gpt-6.3-astra" && m.provider === "openai")!;
  expect(priceOf(astra, { input: 100_000, cached: 90_000, output: 1000 })).toBeCloseTo(0.08 + 0.036 + 0.04);
  expect(priceOf(astra, { input: 300_000, cached: 0, output: 1000 })).toBeCloseTo(4.8 + 0.06);
});

test("rules rank a typo below a concurrency bug", () => {
  expect(sizeByRules("fix the typo in the footer text", 5000).level).toBeLessThan(sizeByRules("users see stale data: find the race condition in the websocket sync and refactor it", 200_000).level);
  expect(toTask({ level: 5, size: 5 }, 1000).context).toBe(1000);
});

test("an account that's running out costs more to pick, and one that's out isn't picked", () => {
  const both: Provider[] = ["claude", "chatgpt"];
  const pick = () => choose(easy, both, "balanced").chosen.provider;
  const week = (used: number, daysLeft: number) => setWindows("chatgpt", [{ name: "weekly allowance", used, minutes: 10_080, resetsAt: Date.now() + daysLeft * 86_400_000 }]);
  week(20, 5);
  const relaxed = pressure("chatgpt").factor;
  expect(limitNotes(both)).toBe("");
  // The same amount used, with longer to go, is scarcer. Nearly refilled, it's hardly scarce at all.
  week(85, 5);
  const early = pressure("chatgpt").factor;
  week(85, 0.2);
  const late = pressure("chatgpt").factor;
  expect(early).toBeGreaterThan(4 * relaxed);
  expect(late).toBeLessThan(1);
  week(85, 5);
  expect(limitNotes(both)).toMatch(/used 85% of its weekly allowance/);
  week(100, 5);
  expect(pick()).toBe("claude");
  expect(allFull(both)).toBeNull();
  // A monthly budget works the same way for accounts billed per use.
  recordSpending("claude", 10, 1000);
  setBudget("claude", 10);
  expect(pressure("claude").full).toMatchObject({ name: "monthly budget" });
  expect(allFull(both)).toMatch(/Claude API is at its monthly budget until .* ChatGPT plan is at its limit/);
  // Picking by hand still works.
  expect(choose(easy, both, "balanced", { manual: { provider: "claude", model: "claude-sonnet-5-6" } }).chosen.provider).toBe("claude");
  setBudget("claude", null);
  setWindows("chatgpt", []);
});

test("a review goes to a model that didn't build it: on a plan first, never at the highest effort", () => {
  const astra = { provider: "chatgpt" as const, model: "gpt-6.3-astra" };
  expect(secondOpinion(astra, ["claude", "chatgpt"])).toEqual({ provider: "chatgpt", model: "gpt-6.2-sol", effort: "medium" });
  expect(secondOpinion({ provider: "claude", model: "claude-opus-5-6" }, ["claude", "openai"])).toEqual({ provider: "openai", model: "gpt-6.2-sol", effort: "medium" });
  expect(secondOpinion({ provider: "claude", model: "claude-opus-5-6" }, ["claude"])).toEqual({ provider: "claude", model: "claude-sonnet-5-6", effort: "medium" });
  expect(secondOpinion(undefined, [])).toBeNull();
});
