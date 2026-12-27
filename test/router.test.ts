import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { allFull, limitNotes, pressure, recordSpending, setBudget, setWindows } from "../server/limits.ts";
import { MODELS, priceOf, findModel } from "../server/models.ts";
import { choose, difficultyOf, escalate, rank, recordOutcome, secondOpinion, type Task } from "../server/router.ts";
import { sizeByRules, toTask } from "../server/triage.ts";
import type { Provider, Run, Stage } from "../server/types.ts";
import type { LiveRepo } from "../web/api.ts";
import { change, chatKey, read, remember, sentBefore } from "../web/drafts.ts";
import { addedTo, lineOf, outcomeOf, passedOf, stepsOf, stripRun } from "../web/steps.ts";

const all: Provider[] = ["claude", "openai", "gemini"];
const ability = (c: { model: string; provider: Provider; effort: string }) => findModel(c.provider, c.model).ability[c.effort as "high"]!;
const easy: Task = { difficulty: difficultyOf(1), output: 800, context: 5000 };
const hard: Task = { difficulty: difficultyOf(5), output: 22_000, context: 90_000 };

test("easy work goes to a cheap model, hard work to a strong one", () => {
  const e = choose(easy, all, "balanced").chosen;
  const h = choose(hard, all, "balanced").chosen;
  expect(e.cost).toBeLessThan(0.1);
  expect(ability(h)).toBeGreaterThan(ability(e) + 5);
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
  for (let i = 0; i < 2000; i++) recordOutcome(first.model, first.effort, easy.difficulty, true);
  expect(choose(easy, all, "balanced").chosen.model).toBe(first.model);
});

test("escalation only goes up, and ends when nothing stronger is left", () => {
  const start = choose(easy, all, "cheap").chosen;
  const up = escalate(easy, start, new Set(), all, "cheap")!;
  expect(ability(up.route.chosen)).toBeGreaterThan(ability(start));
  const top = rank(hard, all, "quality", { top: true }).reduce((a, b) => (ability(a) > ability(b) ? a : b));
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

test("unsent messages are kept per box, dropped when sent, and survive bad data and a full storage", () => {
  const kept = new Map<string, string>();
  let full = false;
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { if (full) throw new Error("full"); kept.set(k, v); } });
  const KEY = "launchpad-drafts";
  const stored = () => JSON.parse(kept.get(KEY)!).map(([k]: [string]) => k);
  const type = (key: string, text: string) => change(key, (d) => ({ ...d, text }));
  const file = { id: "0123456789ab", name: "a.png", type: "image/png", size: 1 };
  try {
    type(chatKey("one"), "Make it blue");
    change(chatKey("one"), (d) => ({ ...d, picks: { doing: "plan" } }));
    change(chatKey("two"), (d) => ({ ...d, files: [file] })); // an upload that finished after leaving
    expect(read(chatKey("one"))).toEqual({ text: "Make it blue", files: [], picks: { doing: "plan" } });
    expect(read(chatKey("two")).files).toEqual([file]);
    expect(read(chatKey("one"))).toBe(read(chatKey("one"))); // the same object, or React would never stop drawing
    expect(read("new").text).toBe("");

    // Sent, or emptied by hand.
    type(chatKey("one"), "");
    expect(stored()).toEqual([chatKey("two")]);

    // Another window's change is seen, and what makes no sense is left out.
    kept.set(KEY, JSON.stringify([["new", { text: "A game", files: [file, { id: 1 }, null], picks: { kind: "web", access: 2 } }], ["x"], ["y", null], 7]));
    expect(read("new")).toEqual({ text: "A game", files: [file], picks: { kind: "web" } });
    expect(read("y").text).toBe("");
    for (const bad of ["{", "null", "{}", "7"]) (kept.set(KEY, bad), expect(read("new").text).toBe(""));

    for (let i = 0; i < 60; i++) type(`run:${i}`, `${i}`);
    type("run:10", "still being written");
    type("run:60", "60");
    expect(stored()).toHaveLength(50);
    expect([read("run:9").text, read("run:10").text, read("run:11").text, read("run:12").text]).toEqual(["", "still being written", "", "12"]);

    full = true;
    type("new", "No room");
    remember("No room");
    expect(read("new").text).toBe("No room");
    full = false;
    type("new", "Room again");
    expect(stored().at(-1)).toBe("new");
    remember("first"), remember("second"), remember("first");
    expect(sentBefore()).toEqual(["first", "second"]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a folder's + lists every app, ticks its own and says which folder others are in", async () => {
  vi.stubGlobal("document", { documentElement: { dataset: {} } }); // read as web/api.ts loads
  const { FolderApps } = await import("../web/AppList.tsx");
  vi.unstubAllGlobals();
  const repos = [["Delve", "Games"], ["Exchange", "Simulators"], ["Loose", null], ["Orphan", "Removed"]].map(([name, folder]) => ({ id: name, name, folder }) as LiveRepo);
  const html = renderToStaticMarkup(createElement(FolderApps, { name: "Games", repos, folders: ["Games", "Simulators"], move: () => {} }));
  const [, delve, exchange, loose, orphan] = html.split("<label");
  expect(delve).toContain("checked");
  for (const other of [exchange, loose, orphan]) expect(other).not.toContain("checked");
  expect(exchange).toContain("in Simulators");
  expect(orphan).not.toContain("in Removed");
});

const EDIT: Stage[] = ["plan", "build", "check"];
const SHIP: Stage[] = ["commit", "hosting", "deploy", "live"];
const made = (id: string, mode: Run["mode"], state: Run["state"], over: Partial<Run> = {}) => ({ id, mode, state, stages: mode === "ask" ? ["plan", "build"] : mode === "ship" ? SHIP : EDIT, stage: null, changed: [], needs: [], ...over }) as unknown as Run;

test("the strip over an app shows a question only while it's being answered", () => {
  const ship = made("ship", "ship", "succeeded", { stage: "live" });
  const ask = made("ask", "ask", "running", { stage: "build" });
  const answered = { ...ask, state: "succeeded" as const };
  const edit = made("edit", "edit", "succeeded", { stage: "check" });
  expect(stripRun([ask, ship])).toBe(ask);
  expect(stripRun([ask, ship], ask)).toBe(ask);
  for (const shown of [stripRun([answered, ship]), stripRun([answered, ship], answered), stripRun([ask, ship], ask, answered), stripRun([edit, ship])]) expect(shown).toBe(ship);
  expect(stripRun([ask, edit, ship], edit)).toBe(edit); // the one being looked at
  expect(stripRun([answered])).toBeUndefined();

  const steps = (run: Run) => stepsOf(run, passedOf(run)).map((s) => `${s.name} ${s.state}`);
  expect(steps(ask)).toEqual(["Size it up done", "Answer now"]);
  expect(steps({ ...ask, plan: true })).toEqual(["Size it up done", "Write the plan now"]);
  expect(lineOf(ask) || outcomeOf(ask).said).toBe("Working");
});

test("what was added to a run stays with it when it ends", () => {
  const note = (id: string, kind: "add" | "edit", read = true) => ({ id, kind, text: id, at: 0, read });
  const run = made("run", "edit", "running", { notes: [note("one", "add"), note("reworded", "edit"), note("two", "add", false)] });
  expect(addedTo(run)).toEqual([]); // its own view shows them
  for (const state of ["succeeded", "failed", "cancelled"] as const) expect(addedTo({ ...run, state }).map((n) => n.id)).toEqual(["one", "two"]);
  expect(addedTo(made("old", "edit", "succeeded"))).toEqual([]);
});

test("Flow shows an icon inside each step circle while keeping state colours", async () => {
  const { Flow } = await import("../web/Flow.tsx");
  const run = made("flow", "edit", "running", { stages: ["plan", "build", "check", "commit", "live"], stage: "check", passed: ["plan", "build", "check"], services: ["github", "vercel"] });
  const html = renderToStaticMarkup(createElement(Flow, { run }));
  expect(html).toContain("border-ok text-ok"); // done
  expect(html).toContain("border-go bg-go text-go-ink pulsing"); // now
  expect(html).toContain("border-line text-soft"); // todo
  // One icon SVG per step circle, without the curved-edge vector-effect marker that screens.test.ts checks.
  const icons = html.match(/<span aria-hidden="true" class="grid size-7[^"]*"><svg/g) ?? [];
  expect(icons).toHaveLength(5);
  expect(renderToStaticMarkup(createElement(Flow, { run: { ...run, state: "failed" } }))).toContain("border-bad bg-bad text-panel");
});
