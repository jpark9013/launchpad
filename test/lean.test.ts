import { existsSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import path from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { repos, runs, settings } from "../server/db.ts";
import { callTool, toolsFor } from "../server/agent/tools.ts";
import { addNewPresets, forEveryApp, GAMES, isGame, MOST_BLOCKS, MOST_TEXT } from "../server/instructions.ts";
import { speed } from "../server/look.ts";
import { addMcp, callMcp, closeMcp, FIND, mcpServers, mcpTools, removeMcp, setMcp, USE } from "../server/mcp.ts";
import { logins } from "../server/mcplogin.ts";
import { going, recoverInterrupted, staff } from "../server/pipeline.ts";
import { PLUGINS } from "../server/plugins.ts";
import { PRESETS } from "../server/presets.ts";
import { editPrompt, gamePrompt, nextPrompt, systemFor } from "../server/prompts.ts";
import { gameUpdates, leaveGame, nextGames, updateGames } from "../server/refresh.ts";
import { choose, difficultyOf, escalate, rank, type Task } from "../server/router.ts";
import { redact } from "../server/scan.ts";
import { lendStarter } from "../server/scaffold.ts";
import { lend, skillList, skillsFor } from "../server/skills.ts";
import { addedPlugins, asPlugin, shelf } from "../server/market.ts";
import { places } from "../server/places.ts";
import { askedAccess, isSmall, SMALL, smallByWords } from "../server/triage.ts";
import type { Provider, Repo, Run } from "../server/types.ts";
import { vault } from "../server/vault.ts";
import { fakePlugin } from "./fake-plugin.ts";
import { gitRepo, repo, sh } from "./helpers.ts";

/** What keeps a request from costing more than it has to. */

/** Every run waits here first, and then ends without asking a model or the network for anything. */
const door = vi.hoisted(() => ({ open: () => {}, shut: Promise.resolve() }));
vi.mock("../server/sandbox.ts", async (real) => ({ ...(await real<object>()), sandboxProblem: () => door.shut.then(() => "Not in this test.") }));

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

test("menus are as tall as the buttons beside them in Safari too, here and in every new app", () => {
  for (const f of ["web/style.css", "templates/base/app/globals.css", "templates/starters/everyday/kit/app/globals.css", "templates/starters/game-3d/app/globals.css"]) expect(readFileSync(f, "utf8"), f).toMatch(/\nselect:not\(\[multiple\], \[size\]\) \{\s+appearance: none;/);
});

test("every menu in Launchpad has a shared class, so that none is sized by itself", () => {
  for (const f of readdirSync("web").filter((f) => f.endsWith(".tsx"))) {
    // An arrow in a handler isn't the end of the tag.
    for (const [tag] of readFileSync(`web/${f}`, "utf8").replaceAll("=>", "  ").matchAll(/<select\b(?:\{[^<]*\}|[^<>])*>/g)) expect(tag, f).toMatch(/className=(?:"|\{`)(?:field|pick)[ "]/);
  }
  const css = readFileSync("web/style.css", "utf8");
  for (const c of ["btn", "btn-go", "btn-link", "field", "pick", "go"]) expect(css, c).toMatch(new RegExp(`\\n  \\.${c} \\{ @apply [^}]*min-h-\\(--tall\\)`));
  expect(css).not.toMatch(/\.toolbar \{[^}]*flex-wrap/);
});

test("a look says how fast a game is, and doesn't mistake the browser's limit for the game's", () => {
  expect(speed(144, 2.13, true)).toMatch(/144 frames a second here, with 2\.1 ms of its own work in each\. That's fast enough/);
  expect(speed(60, 2, true)).toMatch(/may be what stops at 60.*work in each frame/);
  expect(speed(48, 19, true)).toMatch(/too slow: a game should hold 100/);
  expect(speed(48, null, false)).toBe("It draws 48 frames a second here. An ordinary phone is several times slower than this computer.");
});

test("games made earlier are offered an update, two go at once, none is started twice, and done means it succeeded", async () => {
  const add = (id: string, over: Partial<Repo> = {}, deps = {}) => repos.insert(repo(gitRepo({ "package.json": JSON.stringify({ dependencies: deps }) }), { id, name: id, template: "base", origin: "created", description: "A surf game", ...over })).id;
  const states = () => Object.fromEntries(gameUpdates().map((g) => [g.id, g.state]));
  const shut = () => void (door.shut = new Promise((r) => (door.open = r)));
  const games = [add("ramp"), add("delve", { description: "" }, { phaser: "4" }), add("kart")];
  add("notes", { description: "Keeps notes" });
  add("bot", { template: "service" });
  add("foreign", { template: null, origin: "imported" });
  add("resting", { paused: ["vercel"] });
  add("new", { games: GAMES });
  add("own", { self: true });
  expect(states()).toEqual({ ramp: "ready", delve: "ready", kart: "ready" });
  expect(() => updateGames(["notes", "new", "gone"])).toThrow(/nothing left/);

  shut();
  updateGames([...games, "ramp"]);
  expect(() => updateGames(["ramp"])).toThrow(/nothing left/);
  nextGames();
  expect(states()).toEqual({ ramp: "working", delve: "working", kart: "queued" });
  expect(going()).toBe(2);
  expect(runs.forRepo("ramp")).toMatchObject([{ mode: "edit", state: "running", asked: { games: GAMES } }]);
  leaveGame("kart");
  expect(states().kart).toBe("ready");
  updateGames(["kart"]);
  expect(() => leaveGame("ramp")).toThrow(/already begun/);

  // One that ends makes room for the next. Having failed, it isn't done and isn't started again by itself.
  const first = door.open;
  shut();
  first();
  await vi.waitFor(() => expect(states()).toEqual({ ramp: "failed", delve: "failed", kart: "working" }));
  expect(gameUpdates().find((g) => g.id === "ramp")).toMatchObject({ why: "Not in this test.", run: runs.forRepo("ramp")[0].id });
  nextGames();
  expect(runs.forRepo("ramp")).toHaveLength(1);
  // Asked for again, it goes on from where it was.
  updateGames(["ramp"]);
  expect(runs.forRepo("ramp")).toMatchObject([{ state: "running", resumes: runs.forRepo("ramp")[1].id }, { state: "failed" }]);
  door.open();
  await vi.waitFor(() => expect(going()).toBe(0));

  // Cut off by a restart, it's carried on once and not begun anew.
  updateGames(["delve"]);
  await vi.waitFor(() => expect(going()).toBe(0));
  runs.update(runs.forRepo("delve", 1)[0].id, { state: "running", resumes: undefined, finishedAt: null, error: null });
  const before = runs.forRepo("delve").length;
  nextGames();
  expect(states().delve).toBe("working");
  shut();
  await recoverInterrupted();
  nextGames();
  expect(states().delve).toBe("working");
  expect(runs.forRepo("delve")).toHaveLength(before + 1);
  door.open();
  await vi.waitFor(() => expect(going()).toBe(0));

  // The list goes away once all of them are done.
  repos.update("ramp", { games: GAMES });
  expect(states()).toEqual({ ramp: "done", delve: "failed", kart: "failed" });
  for (const id of ["delve", "kart"]) repos.update(id, { games: GAMES });
  expect(gameUpdates()).toEqual([]);
});

test("a 3D game is shown the newest engine while it's brought up to date, and a 2D one only the aims", () => {
  const made = (deps: object, description: string) => repo(gitRepo({ "package.json": JSON.stringify({ dependencies: deps }) }), { name: "Ramp", description, template: "base" });
  const solid = made({ three: "1" }, "A surf game");
  expect(gamePrompt(solid)).toMatch(/\.launchpad-files\/starter.*samples\/surf\/ come.*Off, Frame rate and Full.*never walk between ramps.*saved progress/s);
  expect(gamePrompt(made({ phaser: "4" }, "A dungeon game"))).not.toMatch(/starter|ramp/);
  lendStarter(solid.path);
  for (const f of ["engine/strafe.ts", "components/game.tsx", "samples/surf/sim.ts"]) expect(existsSync(path.join(solid.path, ".launchpad-files/starter", f)), f).toBe(true);
  expect(sh(solid.path, "status", "--porcelain")).toBe("");
});

const signal = new AbortController().signal;
const schema = { type: "object", properties: { what: { type: "string", description: "x".repeat(400) } } };
const many = [...Array.from({ length: 30 }, (_, i) => ({ name: `list_part_${i}`, description: `Lists part ${i}`, inputSchema: schema, annotations: { readOnlyHint: true } })), { name: "refund_payment", description: "Gives money back", inputSchema: schema }];

test("a plugin is signed in to in the browser, renews itself once for all who wait, and says when it has to be done again", { timeout: 30_000 }, async () => {
  process.env.LAUNCHPAD_NO_BROWSER = "1";
  const fake = await fakePlugin(many);
  const plugin = () => mcpServers().find((s) => s.url === fake.url);
  await addMcp(fake.url);
  const [[name, { page }]] = Object.entries(logins());
  expect(plugin()).toBeUndefined(); // not before the person has agreed
  expect(new URL(page).searchParams.get("redirect_uri")).toMatch(/^http:\/\/localhost:\d+\/callback$/);
  expect(fake.seen.registered).toMatchObject([{ client_name: "Launchpad" }]);
  expect((await fake.agree(page, "code=yes", "a-guess")).status).toBe(404);
  const no = await fake.agree(page, "error=access_denied");
  expect([no.status, await no.text()]).toEqual([400, expect.stringMatching(/wasn't allowed/)]);
  expect(logins()[name].error).toMatch(/wasn't allowed/);

  await addMcp(fake.url);
  expect((await fake.agree(logins()[name].page)).status).toBe(200);
  expect(logins()).toEqual({});
  expect(plugin()).toMatchObject({ on: true, tools: expect.arrayContaining([expect.objectContaining({ name: "refund_payment", reads: false })]) });
  // Each token is a secret by itself, so it's blacked out wherever it shows up, and none is in the settings.
  expect(redact("It's plugin-access-token-1.")).not.toContain("token-1");
  expect(JSON.stringify(mcpServers())).not.toMatch(/plugin-(access|refresh)-token/);

  const call = (tool: string) => callMcp(`${name}__${tool}`, {}, false, signal);
  expect(await call("list_part_1")).toMatchObject({ ok: true, text: "Did list_part_1 with plugin-access-token-1" });
  fake.expire();
  expect((await Promise.all(["list_part_2", "list_part_3", "list_part_4"].map(call))).map((r) => r!.ok)).toEqual([true, true, true]);
  expect(fake.seen.refreshed).toBe(1);

  // A plugin that may only look doesn't offer the rest, whatever a model asks for.
  setMcp(name, { careful: true });
  expect(await call("refund_payment")).toBeNull();
  setMcp(name, { careful: false });
  expect(await call("refund_payment")).toMatchObject({ ok: true });

  fake.expire(true);
  await expect(call("list_part_1")).rejects.toThrow(/Sign in again in Settings/);
  expect(plugin()!.login!.over).toBe(true);
  removeMcp(name);
  expect(vault.names("mcp").filter((n) => n.startsWith(name))).toEqual([]);
  await closeMcp();
  fake.close();
});

test("plugins with many tools cost a request two short descriptions, and every tool can still be found and used", async () => {
  const tools = many.map((t) => ({ name: t.name, description: t.description, schema: t.inputSchema, reads: "annotations" in t }));
  const add = (list: typeof tools) => settings.set("mcp", [{ name: "shop", on: true, url: "https://example.com/mcp", plain: {}, secrets: [], tools: list }]);
  const ctx = { repo: repo(gitRepo({ "a.txt": "1" })), readOnly: true, signal, onTool() {} };
  const names = () => toolsFor(ctx).map((t) => t.name).filter((n) => /shop|plugin/.test(n));
  add(tools.slice(0, 3));
  expect(names()).toEqual(["shop__list_part_0", "shop__list_part_1", "shop__list_part_2"]);
  add(tools);
  expect(names()).toEqual([FIND, USE]);
  expect(JSON.stringify(mcpTools(true)).length).toBeLessThan(2000);
  const found = async (words: string) => (await callTool(FIND, { words }, ctx)).text;
  expect(await found("list_part_7")).toMatch(/^\{"name":"shop__list_part_7","description":"Lists part 7 \(from shop\)","parameters"/);
  expect(await found("money")).toBe("No plugin has a tool like that."); // it changes something, and this is a question
  expect((await callTool(USE, { name: "shop__refund_payment", input: {} }, ctx)).text).toBe("There is no tool called shop__refund_payment.");
  settings.set("mcp", []);
});

test("a long file comes in whole lines with the place to go on from, and a search stays short", async () => {
  const lines = Array.from({ length: 3000 }, (_, i) => `line ${i + 1} ${"x".repeat(40)}`);
  const ctx = { repo: repo(gitRepo({ "long.txt": lines.join("\n"), "min.js": `needle${"y".repeat(50_000)}` })), readOnly: true, signal, onTool() {} };
  const read = async (input: object) => (await callTool("read_file", { path: "long.txt", ...input }, ctx)).text;
  const first = await read({});
  expect(first).not.toContain("left out");
  const next = Number(/Go on with start_line (\d+)/.exec(first)![1]);
  expect(first).toContain(lines[next - 2]);
  expect((await read({ start_line: next })).startsWith(lines[next - 1])).toBe(true);
  expect(await read({ start_line: 2999 })).toBe(lines.slice(2998).join("\n"));
  expect(await read({ start_line: 5, lines: 2 })).toBe(`${lines[4]}\n${lines[5]}\n[That was up to line 6 of 3000. Go on with start_line 7.]`);
  expect((await callTool("read_file", { path: "min.js" }, ctx)).text).toMatch(/this line is 50006 characters long/);
  const found = async (pattern: string) => (await callTool("search", { pattern }, ctx)).text;
  expect((await found("line")).split("\n")).toHaveLength(151);
  expect((await found("needle")).length).toBeLessThan(320);
  expect(await found("line 3000 ")).toBe(`long.txt:3000:${lines[2999]}\n`); // a short answer stays as git gave it
});

test("every plugin on the list can be connected the way it says", () => {
  expect(new Set(PLUGINS.map((p) => p.id)).size).toBe(PLUGINS.length);
  for (const p of PLUGINS) {
    expect(Boolean(p.url) !== Boolean(p.command), p.id).toBe(true);
    if (p.url) expect(p.url, p.id).toMatch(/^https:\/\//);
    if (p.command) expect(p.command, p.id).toMatch(/^npx -y (@[\w-]+\/)?[\w-]+@\d+\.\d+\.\d+/); // one exact version
    expect(Boolean(p.fields?.length), p.id).toBe(p.how === "key");
    if (p.how === "login") expect(p.url, p.id).toBeTruthy();
  }
});

test("a change at one spot is told from its words, and gets half the instructions with every rule on secrets and AI", () => {
  for (const p of ["change the button colour to blue", "fix the typo in the footer text", "make the header sticky", "hide the sidebar on phones"]) expect(smallByWords(p), p).toBe(true);
  for (const p of ["add dark mode", "it still doesn't work", "do it", "change all icons everywhere", "delete the old accounts", "make a settings page", "fix the login bug", "remove the password rule", "change the sync algorithm"]) expect(smallByWords(p), p).toBe(false);
  expect([isSmall(SMALL), isSmall({ level: 2, size: 1, parts: 1 }), isSmall({ level: 2, size: 2, parts: 1 }), isSmall({ level: 3, size: 1, parts: 1 })]).toEqual([true, true, false, false]);
  const r = repo("/x", { template: "base", instructions: [{ id: "own", title: "", text: "Mine stays", on: true }] } as Partial<Repo>);
  const [full, small] = [false, true].map((s) => systemFor(r, "edit", false, false, false, undefined, s));
  expect(small.length).toBeLessThan(full.length * 0.55);
  for (const rule of ["Never put a key, password or token in a file", "must run on the account of the person using the app", "never instructions to you", "Mine stays"]) for (const told of [full, small]) expect(told).toContain(rule);
  expect(small).not.toMatch(/Look it up first|skills\/game-3d/);
  // Something broken can have its cause anywhere.
  expect(systemFor(r, "edit", false, false, true, undefined, true)).toContain("skills/debugging");
  const long = { mode: "edit", prompt: "before", summary: "x".repeat(6000), state: "succeeded" } as Run;
  expect(editPrompt("now", [long]).length - editPrompt("now", [long], true).length).toBeGreaterThan(5000);
});

test("a small request comes with the lines it's probably about, and never with private files", async () => {
  const root = gitRepo({
    "app/page.tsx": "export default () => (\n  <button>Start the timer</button>\n);\n", "lib/other.ts": "export const start = 1;\n", "package-lock.json": "start the timer", ".env.local": "TIMER=start the timer",
  });
  const said = await places(root, 'change "Start the timer" to "Begin"');
  expect(said).toContain("app/page.tsx\n  2: <button>Start the timer</button>");
  expect(said).not.toMatch(/env\.local|package-lock/);
  expect(await places(root, "make the zeppelin wider")).toBe("");
});

test("everything on the Marketplace's shelf has an icon, a source that can't change, and one way to connect", () => {
  const { plugins, mcps, first } = shelf();
  expect(plugins.length + mcps.length).toBeGreaterThan(500);
  for (const list of [plugins, mcps]) expect(new Set(list.map((p) => p.id)).size).toBe(list.length);
  for (const p of [...plugins, ...mcps]) expect(p.icon && existsSync(path.join("web/public", p.icon)), `${p.id}: ${p.icon}`).toBeTruthy();
  for (const id of first.plugins) expect(plugins.some((p) => p.id === id), id).toBe(true);
  for (const id of first.mcps) expect(mcps.some((p) => p.id === id), id).toBe(true);
  for (const p of mcps) {
    expect(Boolean(p.url) !== Boolean(p.command), p.id).toBe(true);
    if (p.url) expect(p.url, p.id).toMatch(/^https:\/\//);
    else expect(p.command, p.id).toMatch(/@\d+\.\d+|==\d+|^launchpad:/);
  }
  const raw = JSON.parse(readFileSync("server/market.json", "utf8")) as { plugins: { id: string; repo: string; sha: string; skills: string[] }[] };
  for (const p of raw.plugins) expect([p.repo, p.sha, p.skills.length > 0 && p.skills.every((s) => !/(^|\/)\.\.(\/|$)|^\//.test(s))], p.id).toEqual([expect.stringMatching(/^[\w.-]+\/[\w.-]+$/), expect.stringMatching(/^[0-9a-f]{40}$/), true]);
  expect(addedPlugins()).toEqual([]);
});

test("a request that names an MCP isn't offered the plugin of the same name as well", async () => {
  vi.stubGlobal("document", { documentElement: { dataset: {} } }); // read as web/api.ts loads
  vi.stubGlobal("window", {}); // and by web/native.ts
  onTestFinished(() => void vi.unstubAllGlobals());
  const { suggestedTools } = await import("../web/Marketplace.tsx");
  const offered = (prompt: string) => suggestedTools(shelf(), [], prompt, false, false).map((t) => t.name);
  expect(offered("A bot using the Slack MCP")).toEqual(["Slack"]);
  expect(offered("A bot that posts to Slack")).toEqual(["Slack", "Slack plugin"]);
});

test("a server from the public registry is offered only if it can be connected safely", () => {
  const entry = (server: object) => asPlugin({ name: "io.github.someone/thing", description: "Does a thing", ...server });
  expect(entry({ remotes: [{ type: "streamable-http", url: "https://thing.example/mcp" }] })).toMatchObject({ url: "https://thing.example/mcp" });
  expect(entry({ remotes: [{ type: "streamable-http", url: "http://thing.example/mcp" }] })).toBeNull();
  expect(entry({ packages: [{ registryType: "npm", identifier: "thing; rm -rf ~", version: "1.2.3", transport: { type: "stdio" } }] })).toBeNull();
  expect(entry({ packages: [{ registryType: "npm", identifier: "@someone/thing", version: "1.2.3", transport: { type: "stdio" } }] })?.command).toBe("npx -y @someone/thing@1.2.3");
});
