import { existsSync, readFileSync, symlinkSync } from "node:fs";
import path from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { settings } from "../server/db.ts";
import { addNewPresets, forEveryApp, isGame, MOST_BLOCKS, MOST_TEXT } from "../server/instructions.ts";
import { staff } from "../server/pipeline.ts";
import { PRESETS } from "../server/presets.ts";
import { nextPrompt, systemFor } from "../server/prompts.ts";
import { choose, difficultyOf, escalate, rank, type Task } from "../server/router.ts";
import { lend, skillList, skillsFor } from "../server/skills.ts";
import { askedAccess } from "../server/triage.ts";
import type { Provider, Repo } from "../server/types.ts";
import { gitRepo, repo, sh } from "./helpers.ts";

/** What keeps a request from costing more than it has to. */

const plans: Provider[] = ["claudeplan", "chatgpt", "googleplan"];
const easy: Task = { difficulty: difficultyOf(1), output: 800, context: 5000 };
const hard: Task = { difficulty: difficultyOf(5), output: 22_000, context: 90_000 };

test("the highest effort is left for those who ask for it, and for work that has failed", () => {
  const max = (l: { effort: string }[]) => l.some((c) => c.effort === "max");
  for (const p of ["balanced", "quality", "cheap", "fast"] as const) for (const t of [easy, hard]) expect(max(rank(t, plans, p))).toBe(false);
  expect(max(rank(hard, plans, "quality", { top: true }))).toBe(true);
  const opus = { provider: "claudeplan" as const, model: "claude-opus-5-6" };
  expect(choose(hard, plans, "balanced", { manual: opus }).chosen.effort).not.toBe("max");
  expect(choose(hard, plans, "balanced", { manual: { ...opus, effort: "max" } }).chosen.effort).toBe("max");
  const high = rank(hard, ["claudeplan"], "balanced").find((c) => c.model === opus.model && c.effort === "high")!;
  expect(escalate(hard, high, new Set(), ["claudeplan"], "balanced")!.route.chosen.effort).toBe("max");
  // Words about risk ask for care, not for the highest effort. Choosing "Best result" does.
  const ranked = (choice: "auto" | "quality") => staff("Migrate the passwords", "edit", { level: 5, size: 5, parts: 1 }, 90_000, ["claudeplan"], { choice, agents: 1 }).route.ranked;
  expect([max(ranked("auto")), max(ranked("quality"))]).toEqual([false, true]);
});

test("when nothing is likely enough, the last few points aren't bought at any price", () => {
  const r = rank({ difficulty: 70, output: 45_000, context: 150_000 }, ["claude", "openai", "gemini"], "quality");
  const best = Math.max(...r.map((c) => c.success));
  expect(best).toBeLessThan(0.6);
  const near = r.filter((c) => c.success >= best * 0.85);
  expect(near).toContain(r[0]);
  expect(r[0].score).toBe(Math.min(...near.map((c) => c.score)));
});

test("a model that still knows the repo costs less to go on with, until its conversation gets long", () => {
  const task: Task = { difficulty: difficultyOf(3), output: 3000, context: 45_000 };
  const [best, second] = rank(task, ["claudeplan"], "balanced");
  const cost = (tokens?: number) => rank(task, ["claudeplan"], "balanced", tokens ? { warm: { provider: "claudeplan", model: second.model, effort: second.effort, tokens } } : {}).find((c) => c.model === second.model && c.effort === second.effort)!.cost;
  expect(cost(40_000)).toBeLessThan(cost() * 0.75);
  expect(cost(120_000)).toBeGreaterThan(cost(40_000));
  const { chosen, reason } = choose(task, ["claudeplan"], "balanced", { warm: { provider: "claudeplan", model: best.model, effort: best.effort, tokens: 40_000 } });
  expect(chosen).toMatchObject({ model: best.model, effort: best.effort });
  expect(reason).toMatch(/still knows this repo/);
});

test("a request that goes on with a conversation says only what's new", () => {
  const p = nextPrompt("Make it blue", [], ["app/page.tsx"]);
  expect(p).toContain("<request>\nMake it blue\n</request>");
  expect(p).toContain("- app/page.tsx");
  expect(nextPrompt("Again", [], [])).not.toMatch(/changed after|in the meantime/);
});

test("skills are listed by one line each and lent for a run; a repo's own win, and odd ones are passed over", () => {
  const skill = (about: string) => `---\nname: x\ndescription: ${about}\n---\nDo it well.`;
  const root = gitRepo({
    ".claude/skills/house-style/SKILL.md": skill('"Our <b>style</b>."'), ".agents/skills/debugging/SKILL.md": skill(">\n  How we find\n  causes."), ".claude/skills/empty/SKILL.md": "No front matter", ".claude/skills/bad name/SKILL.md": skill("No"),
  });
  if (process.platform !== "win32") symlinkSync("/etc", path.join(root, ".claude/skills/linked"));
  const r = repo(root);
  const of = (n: string) => skillsFor(r).find((s) => s.name === n);
  expect(of("house-style")).toMatchObject({ about: "Our b style /b .", file: ".claude/skills/house-style/SKILL.md" });
  expect(of("debugging")).toMatchObject({ about: "How we find causes.", file: ".agents/skills/debugging/SKILL.md" });
  for (const n of ["empty", "bad name", "linked"]) expect(of(n)).toBeUndefined();
  for (const n of ["game-3d", "game-2d", "accounts", "realtime", "service", "data-ui", "ai-feature", "fast-and-light", "look-it-up", "game-levels"]) expect(of(n), n).toBeDefined();
  // Their text isn't in the prompt, which is the point.
  const told = systemFor(r, "edit");
  expect(told).toContain(".launchpad-files/skills/game-3d/SKILL.md");
  expect(told).not.toContain("InstancedMesh");
  expect(skillList(r).length).toBeLessThan(4000);
  lend(r);
  expect(readFileSync(path.join(root, ".launchpad-files/skills/game-3d/SKILL.md"), "utf8")).toContain("rapier3d-compat");
  expect(existsSync(path.join(root, ".launchpad-files/skills/house-style"))).toBe(false); // it's in the repo already
  expect(sh(root, "status", "--porcelain")).not.toContain("launchpad-files");
});

test("presets leave room for the person's own, and rules for games only go to games", () => {
  expect(PRESETS.length).toBeLessThan(MOST_BLOCKS);
  expect(PRESETS.reduce((n, p) => n + p.text.length, 0)).toBeLessThan(MOST_TEXT / 2);
  const plain = gitRepo({ "package.json": JSON.stringify({ dependencies: { next: "1" } }) });
  expect(isGame(repo(plain, { name: "Budget", description: "Tracks subscriptions" }))).toBe(false);
  expect(isGame(repo(plain, { name: "Tower Control", description: "An airport simulator" }))).toBe(true);
  // Speed, maps and opponents are asked of every game, whatever the person has in their own instructions.
  const made = (description: string) => systemFor(repo(plain, { name: "Ridge", description, template: "base" } as Partial<Repo>), "edit");
  expect(made("A surf game")).toMatch(/100 frames a second.*last level is extreme.*same controls/s);
  expect(made("Tracks subscriptions")).not.toContain("game-levels skill");
  for (const d of ["A surf game", "Tracks subscriptions"]) expect(made(d)).toContain("one height for every button");
  const phaser = repo(gitRepo({ "package.json": JSON.stringify({ dependencies: { phaser: "4" } }) }), { name: "Delve" });
  expect(isGame(phaser)).toBe(true);
  settings.set("instructionBlocks", PRESETS);
  onTestFinished(() => settings.set("instructionBlocks", []));
  expect(systemFor(repo(plain, { name: "Budget" }), "edit")).not.toContain("## Games");
  expect(systemFor(phaser, "edit")).toContain("## Games: high frame rate");
});

test("presets from a newer version join the person's own list once, and what they remove stays away", () => {
  onTestFinished(() => (settings.set("instructionBlocks", []), settings.set("presetsSeen", null)));
  const after = (list: object[], seen: string[] | null) => (settings.set("instructionBlocks", list), settings.set("presetsSeen", seen), addNewPresets(), forEveryApp().map((i) => i.id));
  const mine = { id: "first", title: "Frontend Anti Slop", text: `${PRESETS.find((p) => p.id === "look")!.text.split("\n")[0]}\n- Mine`, on: true };
  const all = after([mine], null);
  expect(all[0]).toBe("first");
  expect(all).not.toContain("look"); // it's there under another name
  for (const id of ["research", "smooth", "games", "engine", "light", "shared", "debugging"]) expect(all).toContain(id);
  expect(after([mine], settings.get("presetsSeen", null))).toEqual(["first"]);
  // A list made from the first presets keeps what was taken out of it, and an empty one stays empty.
  const kept = after([PRESETS.find((p) => p.id === "light")!], null);
  expect(kept).toContain("research");
  expect(kept).not.toContain("games");
  expect(after([], null)).toEqual([]);
  // Whatever doesn't fit is left out, instead of making a list that can't be saved.
  expect(after([{ ...mine, text: "x".repeat(MOST_TEXT - 100) }], null)).toEqual(["first"]);
});

test("a request to open sign-ups changes the setting, and only when it's said outright", () => {
  for (const p of ["Enable Launchpad's shared Google sign-in for this app using its server-side configuration, and set ACCESS_MODE=open to remove the invite requirement", "remove the invite code", "Please get rid of the annoying invitation code", "change ACCESS_MODE from invite to open", "let anyone sign up"]) expect(askedAccess(p), p).toBe("open");
  expect(askedAccess("Set ACCESS_MODE to invite")).toBe("invite");
  for (const p of ["Don't set ACCESS_MODE=open", "do not remove the invite code", "Remove the invite button from the header", "Make the invite code easier to copy", "why did you let anyone sign up", "Remove the old chart"]) expect(askedAccess(p), p).toBeNull();
});
