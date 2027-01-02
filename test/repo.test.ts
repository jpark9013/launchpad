import { appShape, guessKind, needsPlaytest, setupBrief } from "../server/creation.ts";
import { settings } from "../server/db.ts";
import { AI_BUTTON, AI_FILES, aiParts } from "../server/guardrail.ts";
import { restoreGate, writeTemplate } from "../server/scaffold.ts";
import { forEveryApp, inWords } from "../server/instructions.ts";
import { PRESETS } from "../server/presets.ts";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { analyze } from "../server/analyze.ts";
import { bringIn, changedSince, parseGithub, restore, snapshot, trackedAndNew } from "../server/git.ts";
import { nearestRegion, recipe, tooBig } from "../server/deploy/recipe.ts";
import { endpointVars } from "../server/endpoint.ts";
import { editPrompt, systemFor } from "../server/prompts.ts";
import { scanFiles } from "../server/scan.ts";
import { planApp, slugify } from "../server/triage.ts";
import type { Instruction, Run } from "../server/types.ts";
import { vault } from "../server/vault.ts";
import endpoint from "../templates/endpoint/api/[step].mjs";
import { PerfMeter, readingOf } from "../library/perf-meter/index.ts";
import { chatWidth, kept, split, USUAL } from "../web/split.ts";
import { gitRepo, put, repo, sh, tmp } from "./helpers.ts";

test("undo restores edited, deleted and new files, and leaves the user's own changes and index alone", async () => {
  const r = gitRepo({ "a.txt": "a1", "b.txt": "b1", "mine.txt": "m1" });
  put(r, { "mine.txt": "m2 uncommitted", "staged.txt": "s" });
  sh(r, "add", "staged.txt");
  const status = sh(r, "status", "--porcelain");
  const before = await snapshot(r, "t");
  expect(sh(r, "status", "--porcelain")).toBe(status);
  put(r, { "a.txt": "a2", "new file.txt": "n" });
  sh(r, "rm", "-q", "--cached", "b.txt");
  (await import("node:fs")).rmSync(path.join(r, "b.txt"));
  const { now, files } = await changedSince(r, before, "t2");
  expect(files.sort()).toEqual(["a.txt", "b.txt", "new file.txt"]);
  await restore(r, before, now, "t3");
  expect(readFileSync(path.join(r, "a.txt"), "utf8")).toBe("a1");
  expect(readFileSync(path.join(r, "b.txt"), "utf8")).toBe("b1");
  expect(existsSync(path.join(r, "new file.txt"))).toBe(false);
  expect(readFileSync(path.join(r, "mine.txt"), "utf8")).toBe("m2 uncommitted");
});
test("an edit of the same size and time as the committed file is still noticed", async () => {
  const r = gitRepo({ "a.txt": "1" });
  // Both within one tick of the clock, which the file system can't tell apart.
  const tick = new Date(Math.floor(Date.now() / 1000) * 1000);
  const same = (f: string) => utimesSync(path.join(r, f), tick, tick);
  sh(r, "config", "core.trustctime", "false");
  same("a.txt");
  sh(r, "add", "a.txt");
  const before = await snapshot(r, "t");
  put(r, { "a.txt": "2" });
  same("a.txt");
  same(".git/index");
  expect((await changedSince(r, before, "t2")).files).toEqual(["a.txt"]);
});
test("undo refuses when a file was edited again afterwards", async () => {
  const r = gitRepo({ "a.txt": "1" });
  const before = await snapshot(r, "t");
  put(r, { "a.txt": "2" });
  const { now } = await changedSince(r, before, "t2");
  put(r, { "a.txt": "3 by hand" });
  await expect(restore(r, before, now, "t3")).rejects.toThrow(/lose work/);
  expect(readFileSync(path.join(r, "a.txt"), "utf8")).toBe("3 by hand");
});

const pkg = (deps: object, scripts = {}) => JSON.stringify({ dependencies: deps, scripts });
test.each([
  ["static page", { "index.html": "" }, "vercel", true],
  ["Vite", { "package.json": pkg({ vite: "1", react: "1" }, { build: "vite build" }) }, "vercel", true],
  ["Next with MongoDB", { "package.json": pkg({ next: "1", mongoose: "1" }) }, "vercel", true],
  ["Next with Prisma", { "package.json": pkg({ next: "1", "@prisma/client": "1" }) }, "vercel-neon", true],
  ["Next with Supabase", { "package.json": pkg({ next: "1", "@supabase/supabase-js": "1" }) }, "vercel-supabase", true],
  ["site in a subfolder", { "web/package.json": pkg({ vite: "1" }), "README.md": "" }, "vercel", true],
  ["Express", { "package.json": pkg({ express: "1" }, { start: "node ." }) }, "fly", true],
  ["Express that doesn't say how it starts", { "package.json": pkg({ express: "1" }) }, "fly", false],
  ["a repo already on Fly.io", { "package.json": pkg({ next: "1" }), "fly.toml": 'app = "x"\n' }, "fly", true],
  ["a scraper that loops", { "requirements.txt": "beautifulsoup4\n", "main.py": "while True:\n  pass\n" }, "fly", true],
  ["a scraper that runs once", { "requirements.txt": "beautifulsoup4\n", "main.py": "print(1)\n" }, "none", false],
  ["Vite plus an Express server", { "client/package.json": pkg({ vite: "1" }), "server/package.json": pkg({ express: "1" }) }, "container", false],
  ["Vite plus FastAPI", { "frontend/package.json": pkg({ vite: "1" }), "backend/requirements.txt": "fastapi==0.1\n" }, "container", false],
  ["Vite plus FastAPI in pyproject", { "ui/package.json": pkg({ vite: "1" }), "pyproject.toml": '[project.optional-dependencies]\nweb = ["fastapi>=0.1", "uvicorn[standard]"]\n' }, "container", false],
  ["browser extension", { "package.json": pkg({ eslint: "1" }), "extension/manifest.json": '{"manifest_version": 3}' }, "none", false],
  ["Discord bot", { "requirements.txt": "discord.py==2.3\n", "bot.py": "" }, "fly", true],
  ["FastAPI", { "requirements.txt": "fastapi>=0.1\nuvicorn[standard]\n", "app/main.py": "app = FastAPI()\n" }, "fly", true],
  ["Streamlit", { "requirements.txt": "streamlit\npandas\n" }, "streamlit", false],
  ["C++", { "main.cpp": "", "CMakeLists.txt": "" }, "none", false],
])("recommends a host for %s", async (_, files, target, automatic) => {
  const a = await analyze(gitRepo(files as Record<string, string>));
  expect([a.target, a.automatic]).toEqual([target, automatic]);
});
test("folders without git are read too", async () => {
  const r = tmp();
  put(r, { "frontend/package.json": pkg({ vite: "1" }), "node_modules/x/package.json": pkg({ express: "1" }) });
  expect((await analyze(r)).target).toBe("vercel");
});
test("names", () => {
  expect(slugify("  Café & Crème!! ")).toBe("cafe-creme");
  expect(slugify("🎉")).toBe("app");
  expect(parseGithub("git@github.com:a/b.git")).toBe("a/b");
  expect(parseGithub("https://github.com/a/b")).toBe("a/b");
  expect(parseGithub("https://gitlab.com/a/b")).toBeNull();
  expect(parseGithub("https://notgithub.com/a/b")).toBeNull();
});

test("Fly.io files are written only where the repo has none, and say how it starts", () => {
  const of = (files: Record<string, string>, server = false) => recipe(gitRepo(files), Object.keys(files), { server });
  expect(of({ "fly.toml": 'app = "x"\n[http_service]\n', Dockerfile: "" })).toEqual({ files: {}, web: true });
  const bot = of({ "requirements.txt": "discord.py", "bot.py": "" })!;
  expect(bot.web).toBe(false);
  expect(bot.files.Dockerfile).toMatch(/CMD python bot\.py/);
  expect(bot.files["fly.toml"]).not.toContain("http_service");
  const flask = of({ "requirements.txt": "flask", "src/web.py": "server = Flask(__name__)\n" })!;
  expect(flask.files.Dockerfile).toContain("gunicorn --bind 0.0.0.0:8080 src.web:server");
  const own = of({ Dockerfile: "FROM x\nEXPOSE 3000\n" })!;
  expect(Object.keys(own.files)).toEqual(["fly.toml"]);
  expect(own.files["fly.toml"]).toContain("internal_port = 3000");
  expect(of({ "package.json": "{}" })).toBeNull();
});
test("a generated program can't ask for an expensive machine", () => {
  const template = readFileSync("templates/service/fly.toml", "utf8");
  expect(tooBig(template)).toBeNull();
  expect(tooBig(template.replace("256mb", "1gb"))).toBeNull();
  for (const [a, b] of [["256mb", "8gb"], ["256mb", "4096"], ['cpu_kind = "shared"', 'cpu_kind = "performance"'], ["cpus = 1", 'size = "performance-2x"'], ["cpus = 1", "cpus = 8"], ["1gb", "500gb"], ["min_machines_running = 1", "min_machines_running = 5"]]) expect(tooBig(template.replace(a, b)), b).not.toBeNull();
  expect([480, 300, 0, -60, -330, -540, -600].map(nearestRegion)).toEqual(["sjc", "iad", "lhr", "fra", "sin", "nrt", "sin"]);
});
test("instructions start with a set of their own, and ones written before blocks existed become the first block", () => {
  expect(forEveryApp()).toEqual(PRESETS);
  expect(inWords(PRESETS)).not.toContain("## Debugging");
  expect(inWords(PRESETS, "debug")).toMatch(/## Games and simulations[\s\S]*## Debugging/);
  expect(inWords(PRESETS, "build", false)).not.toMatch(/## Games/);
  expect(inWords(PRESETS, "build", false)).toContain("## Look it up first");
  expect(inWords([{ id: "a", title: "", text: "New work only", on: true, for: "build" }], "debug")).toBe("");
  settings.set("instructions", "Use British spelling.\n");
  expect(forEveryApp()).toEqual([{ id: "first", title: "General", text: "Use British spelling.", on: true }]);
  settings.set("instructionBlocks", []);
  expect(forEveryApp()).toEqual([]); // removed means removed
});

test("a block can be for building or debugging only, for every app and for one", () => {
  const block = (text: string, work?: Instruction["for"]): Instruction => ({ id: text, title: "", text, on: true, for: work });
  settings.set("instructionBlocks", [block("every both"), block("every build", "build"), block("every debug", "debug")]);
  onTestFinished(() => settings.set("instructionBlocks", []));
  const r = repo("/x", { instructions: [block("own both"), block("own build", "build"), block("own debug", "debug")] });
  const told = (debugging?: boolean) => systemFor(r, "edit", false, false, debugging).match(/\b(every|own) (both|build|debug)$/gm);
  expect(told()).toEqual(["every both", "every build", "own both", "own build"]);
  expect(told(true)).toEqual(["every both", "every debug", "own both", "own debug"]);
});
test("later models hear of everything the person asked, also what was added on the way or stopped", () => {
  const run = (prompt: string, over: Partial<Run> = {}) => ({ prompt, mode: "edit", state: "succeeded", summary: `did ${prompt}`, error: null, ...over }) as Run;
  const note = (kind: "add" | "edit", text: string) => ({ id: text, kind, text, at: 0, read: true });
  const newest = [
    run("stopped one", { state: "cancelled", summary: null }), run("failed one", { state: "failed", summary: null, error: "no model left" }),
    ...Array.from({ length: 6 }, () => [run("ship it", { mode: "ship" }), run("look it over", { mode: "ask", auto: "review" })]).flat(),
    run("a menu", { summary: "m".repeat(9000), notes: [note("add", `make it blue ${"x".repeat(500)}`), note("edit", "reworded")] }), run("a title"), run("too long ago"),
  ];
  const said = editPrompt("next", newest);
  expect(said.match(/(?<=- Asked: )(a \w+|\w+ \w+)/g)).toEqual(["a title", "a menu", "look it", "failed one", "stopped one"]);
  expect(said).toMatch(/Asked: a menu Added while it ran: make it blue x{387}\n/);
  expect(said).not.toMatch(/reworded|ship it/);
  expect(said).toContain("Asked: failed one\n  Outcome: no model left\n- Asked: stopped one\n  Outcome: stopped before it finished\n");
  expect(editPrompt("next", newest.slice(-3))).toContain("m".repeat(8000)); // the last answer, in full
});

test("a game gets no AI sign-in, and only an AI feature brings in the managed files", () => {
  const dir = path.join(tmp(), "game");
  const game = { name: "Tower Control", template: "base" as const };
  writeTemplate(dir, { ...game, description: "A local game", slug: "game", kind: "web", backend: false });
  const managed = [...AI_FILES, AI_BUTTON];
  const installed = () => managed.filter((f) => existsSync(path.join(dir, f)));
  expect(installed()).toEqual([]);
  const files = [...managed, "app/page.tsx", "lib/answer.ts", "scripts/check.mjs", "ai.test.ts"];
  put(dir, { "app/page.tsx": '/* import { ai } from "@/lib/ai"; */ export const ai = "opponent";', "ai.test.ts": 'import { ai } from "@/lib/ai";' });
  restoreGate(dir, game, files);
  expect(installed()).toEqual([]);
  put(dir, { "app/page.tsx": 'import { aiAccess, aiText } from "@/lib/ai"; import { AiConnect } from "@/components/ai-connect";' });
  expect(restoreGate(dir, game, files)).toMatch(/Remove the AI sign-in/);
  expect(installed()).toEqual([]);
  put(dir, { "app/page.tsx": 'import { aiText as ask } from "@/lib/ai"; export const answer = (q) => ask(q);' });
  restoreGate(dir, game, files);
  expect(installed()).toEqual(AI_FILES);
  put(dir, { "app/page.tsx": 'import { AiConnect } from "@/components/ai-connect";', "lib/answer.ts": 'export { aiText } from "./ai";' });
  expect(aiParts(dir, files)).toMatchObject({ ai: true, button: true });
  restoreGate(dir, game, files);
  expect(installed()).toEqual(managed);
  put(dir, { "app/page.tsx": "export default function Game() {}", "lib/answer.ts": "" });
  restoreGate(dir, game, files);
  expect(installed()).toEqual([]);
  // One from an earlier version of Launchpad goes too, and never holds up a release.
  put(dir, { "lib/ai.ts": 'fetch("https://openrouter.ai/api/v1/chat/completions")', [AI_BUTTON]: '<a href="/api/ai/connect?with=openrouter">' });
  expect(restoreGate(dir, game, files)).toBeUndefined();
  expect(installed()).toEqual([]);
  const custom = "// Local opponent, no ChatGPT needed\nexport const bestMove = () => 1;";
  put(dir, { "lib/ai.ts": custom });
  expect(restoreGate(dir, game, files)).toMatch(/Move custom code out of lib\/ai\.ts/);
  expect(readFileSync(path.join(dir, "lib/ai.ts"), "utf8")).toBe(custom);
  put(dir, { "lib/ai.ts": 'fetch("https://openrouter.ai/api/v1/chat/completions")', [AI_BUTTON]: "// custom component" });
  restoreGate(dir, game, files);
  expect(readFileSync(path.join(dir, AI_BUTTON), "utf8")).toBe("// custom component");
});

test("every app signs people in with Google through one endpoint, and none can pass for another", async () => {
  const dir = path.join(tmp(), "shop");
  writeTemplate(dir, { name: "Shop", description: "", slug: "shop", kind: "web", backend: true });
  const vars = (origin: string, at = dir) => endpointVars(repo(at), origin) as Record<string, string>;
  const none = { SIGN_IN_URL: null, SIGN_IN_ID: null, SIGN_IN_SECRET: null, SIGN_IN_WITH: null, MAIL_URL: null, MAIL_ID: null, MAIL_SECRET: null };
  expect(vars("https://shop.example")).toEqual(none); // not set up in Settings
  const env = { SIGN_IN_URL: "https://apps.example", SIGN_IN_KEY: "k".repeat(64), GOOGLE_CLIENT_ID: "google-id", GOOGLE_CLIENT_SECRET: "google-secret" };
  Object.assign(process.env, env);
  settings.set("googleSignIn", { project: "p", url: env.SIGN_IN_URL, client: env.GOOGLE_CLIENT_ID });
  vault.set("provider", "Google sign-in key", env.SIGN_IN_KEY);
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => {
    for (const name of Object.keys(env)) delete process.env[name];
    settings.set("googleSignIn", null);
    vault.delete("provider", "Google sign-in key");
    vi.restoreAllMocks(), vi.unstubAllGlobals(), vi.useRealTimers();
  });
  // An app made before the template had it gets nothing, and whoever edits it hears how to add it.
  const old = tmp();
  expect(vars("https://shop.example", old)).toEqual(none);
  expect([old, dir].map((d) => systemFor(repo(d, { template: "fullstack" }), "edit").includes("SIGN_IN_ID"))).toEqual([true, false]);
  expect(endpointVars(repo(dir, { passwordOnly: true }), "https://shop.example")).toEqual(none);
  const [shop, other] = ["https://shop.example", "https://other.example"].map((o) => vars(o));

  let nonce = "", state = "";
  vi.stubGlobal("fetch", async () => Response.json({ id_token: `h.${Buffer.from(JSON.stringify({ sub: "7", email: "ann@example.com", email_verified: true, name: "Ann", nonce })).toString("base64url")}.s` }));
  const step = async (name: string, query: Record<string, string>, form?: Record<string, string>): Promise<Response> => endpoint.fetch(new Request(`${env.SIGN_IN_URL}/api/${name}?${new URLSearchParams(query)}`, form && { method: "POST", body: new URLSearchParams(form) }));
  const start = (id: string, site: string) => step("authorize", { client_id: id, redirect_uri: `${site}/api/auth/callback/google`, state: "mine", code_challenge: createHash("sha256").update("verifier").digest("base64url") });
  const trade = (app: typeof shop, code: string, verifier = "verifier") => step("token", {}, { client_id: app.SIGN_IN_ID, client_secret: app.SIGN_IN_SECRET, code, code_verifier: verifier });
  const signIn = async (answerTo?: string) => {
    const google = new URL((await start(shop.SIGN_IN_ID, "https://shop.example")).headers.get("location")!);
    expect([google.origin, google.searchParams.get("redirect_uri")]).toEqual(["https://accounts.google.com", "https://apps.example/api/callback"]);
    [nonce, state] = [answerTo ?? google.searchParams.get("nonce")!, google.searchParams.get("state")!];
    return new URL((await step("callback", { state, code: "x" })).headers.get("location")!);
  };

  const back = await signIn();
  expect(back.href).toMatch(/^https:\/\/shop\.example\/api\/auth\/callback\/google\?code=[\w-]+&state=mine$/);
  const code = back.searchParams.get("code")!;
  const { access_token } = await (await trade(shop, code)).json();
  const who: Response = await endpoint.fetch(new Request("https://apps.example/api/user", { headers: { authorization: `Bearer ${access_token}` } }));
  expect(await who.json()).toEqual({ id: "7", email: "ann@example.com", email_verified: true, name: "Ann" });

  // Another app's address, a made-up app, then a code with another app, its secret, another browser, changed, or meant for another step.
  const refused = await Promise.all([start(shop.SIGN_IN_ID, "https://other.example"), start(`${"A".repeat(43)}.https://evil.example`, "https://evil.example"), trade(other, code), trade({ ...shop, SIGN_IN_SECRET: other.SIGN_IN_SECRET }, code), trade(shop, code, "guess"), trade(shop, [...code].reverse().join("")), trade(shop, state)]);
  expect(refused.map((r) => r.status)).toEqual([400, 400, 400, 401, 400, 400, 400]);
  expect((await signIn("someone else's sign-in")).search).toBe("?error=server_error&state=mine");
  expect(logged.mock.calls).toEqual([["Sign-in failed:", "google", "the answer was for another sign-in"]]);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61_000 });
  expect((await trade(shop, code)).status).toBe(400); // too late
});

test("the line between chat and app leaves room for both, whatever was kept", () => {
  for (const bad of [null, "", "wide", "NaN", "-1", "0", "1", "42", "Infinity"]) expect(kept(bad)).toBe(USUAL);
  expect(kept("0.6")).toBe(0.6);
  expect(split(0.5, 100)).toEqual({ share: 0.5, min: 0.2, max: 0.78 });
  expect(split(0, 100).share).toBe(0.2);
  expect(split(1, 100).share).toBe(0.78);
  // A smaller window moves the line, and going back to the big one finds it where it was.
  expect(split(0.7, 50).share).toBeCloseTo(0.56);
  // Too narrow for both: it stays put, and the chat keeps 20rem, or its model menu gets too narrow to read. 35.7 is a 1024px window with huge text.
  for (const room of [40, 35.7]) {
    const { share, min, max } = split(0.9, room);
    expect(share * room).toBeCloseTo(20);
    expect([min, max]).toEqual([share, share]);
  }
  // Not measured yet.
  for (const room of [0, NaN]) expect(split(0.9, room)).toEqual({ share: 20 / 42, min: 20 / 42, max: 20 / 42 });
  // What's drawn holds to the same limits by itself, from the share that was kept.
  expect(chatWidth(0.5)).toBe("clamp(20rem, 50%, max(20rem, 100% - 22rem))");
});

test("work done while its pull request was merged goes on from the new main", async () => {
  const remote = gitRepo({ "a.txt": "1" });
  const r = tmp();
  sh(r, "clone", "-q", remote, ".");
  sh(r, "config", "user.name", "t"), sh(r, "config", "user.email", "t@example.com");
  sh(r, "checkout", "-q", "-b", "one");
  const commit = (file: string) => (put(r, { [file]: "x" }), sh(r, "add", "-A"), sh(r, "commit", "-qm", file));
  commit("released.txt");
  sh(r, "push", "-q", "origin", "one");
  sh(remote, "merge", "-q", "--no-ff", "-m", "Merge", "one");
  commit("later.txt");
  await bringIn(r, "two");
  expect(sh(r, "branch", "--show-current").trim()).toBe("two");
  // It has all of main, and holds only what's new.
  expect(sh(r, "rev-list", "--count", "HEAD..origin/main").trim()).toBe("0");
  expect(sh(r, "diff", "--name-only", "origin/main", "HEAD").trim()).toBe("later.txt");
});

test("nothing in Launchpad's own source stops an edit to it from being sent", async () => {
  const root = path.resolve(import.meta.dirname, "..");
  expect(scanFiles(root, await trackedAndNew(root)).map((f) => `${f.file}:${f.line} ${f.what}`)).toEqual([]);
});

test("a performance reading tells the average from the stutter, and what the work alone would allow", () => {
  const read = readingOf([...Array<number>(99).fill(8), 40], Array<number>(100).fill(2.5));
  expect(read).toMatchObject({ low: 25, work: 2.5, could: 400 });
  expect(read.fps).toBeCloseTo(1000 / 8.32, 5);
  expect(readingOf([], [])).toEqual({ fps: 0, low: 0, work: 0, could: 0 });
});
test("the performance meter keeps only so many frames, leaves out time away, and does nothing while it's off", () => {
  const meter = new PerfMeter(4);
  const frame = (at: number, work: number) => { meter.begin(at); meter.begin(at + 1); meter.end(at + work); };
  (frame(0, 5), frame(10, 5));
  expect(meter.read()).toEqual({ fps: 0, low: 0, work: 0, could: 0 });
  meter.on = true;
  for (let i = 0; i < 4; i++) frame(i * 50, 20);
  for (let i = 1; i < 6; i++) frame(150 + i * 10, 2);
  expect(meter.read()).toMatchObject({ fps: 100, work: 2, could: 500 });
  // A pause isn't a slow frame.
  (frame(9000, 2), frame(9010, 2));
  expect(meter.read().low).toBe(100);
  expect(meter.read(15).fps).toBe(100);
  meter.end(9999);
  expect(meter.read().work).toBe(2);
  meter.on = false;
  (frame(9020, 900), (meter.on = true));
  expect(meter.read().fps).toBe(0);
});
test("the debugging preset asks for the cause and checks security", () => {
  const debug = PRESETS.find((p) => p.id === "debugging")!;
  expect(debug.for).toBe("debug");
  expect(debug.text).toMatch(/cybersecurity|secret leaks/i);
  expect(debug.text).toMatch(/npm audit/);
});

test("requests for things that aren't hosted are told apart, and each starts from a guide and a check", () => {
  const kinds: Record<string, string[]> = {
    extension: ["A browser extension that hides comments", "make a chrome extension to save tabs"], script: ["a matlab script that plots my data", "Make a command-line tool that renames files"],
    addon: ["I want to add an extension to Cider", "a VS Code extension for my notes", "a Blender add-on that aligns objects"], engine: ["a 3D game in Unreal Engine", "Make a platformer in Godot"],
    web: ["a 3D racing game", "a website for my Chrome extension business", "a shared notebook"], service: ["a discord bot", "watch prices every hour"],
  };
  for (const [kind, list] of Object.entries(kinds)) for (const p of list) expect(guessKind(p), p).toBe(kind);
  expect(appShape("x", { kind: "script" }, { kind: "web", backend: true })).toEqual({ kind: "script", backend: false });
  for (const kind of ["extension", "script", "addon", "engine"] as const) {
    const dir = path.join(tmp(), kind);
    writeTemplate(dir, { kind, name: "Thing", description: "It helps.", slug: "thing", backend: false }, {});
    expect(readFileSync(path.join(dir, "AGENTS.md"), "utf8")).toMatch(/^# Thing\n[\s\S]*\n## This (is|extends) /);
    expect([existsSync(path.join(dir, "guides")), existsSync(path.join(dir, ".gitignore"))]).toEqual([false, true]);
    const check = () => spawnSync(process.execPath, ["scripts/check.mjs"], { cwd: dir, encoding: "utf8" });
    expect(check().stderr).toMatch(/placeholder[\s\S]*nothing here yet/);
    writeFileSync(path.join(dir, "README.md"), "# Thing\n\n## Install\n\n1. Open it.\n\n## Use\n\nPress it.\n");
    writeFileSync(path.join(dir, "main.js"), "const a = ;\n");
    expect(check().stderr).toContain("main.js");
    writeFileSync(path.join(dir, "main.js"), "export const a = 1;\n");
    writeFileSync(path.join(dir, "scripts/check.mjs"), "process.exit(0)");
    expect(restoreGate(dir, { form: kind, template: null, name: "Thing" }, [])).toBeUndefined();
    expect(check().stdout).toContain("CHECK PASSED");
  }
});

test("creation settings override a conflicting prediction and choose a working scaffold", () => {
  expect(appShape("A shared calendar", { session: "memory" }, { kind: "web", backend: true })).toEqual({ kind: "web", backend: false });
  expect(appShape("A discord bot", { session: "persistent" }, { kind: "service", backend: false })).toEqual({ kind: "web", backend: true });
  expect(appShape("A shared notebook", {})).toEqual({ kind: "web", backend: true });
  expect(appShape("A bot for my team", {})).toEqual({ kind: "service", backend: false });
  expect(setupBrief({ session: "device" })).toMatch(/device only/);
  expect(setupBrief({ session: "memory" })).toMatch(/reload starts fresh/);
  const plan = { kind: "web" as const, name: "Things", description: "", slug: "things", backend: true };
  for (const visitorAi of [true, false]) {
    const dir = path.join(tmp(), "things");
    writeTemplate(dir, plan, { session: "persistent", visitorAi });
    expect(existsSync(path.join(dir, "app/api/workspace/route.ts"))).toBe(true);
    expect(existsSync(path.join(dir, "drizzle/0001_workspace.sql"))).toBe(true);
    expect(existsSync(path.join(dir, "app/assistant/page.tsx"))).toBe(visitorAi);
    for (const f of [...AI_FILES, AI_BUTTON]) expect(existsSync(path.join(dir, f))).toBe(visitorAi);
  }
  expect(needsPlaytest("3D ramp game with hard maps")).toBe(true);
  expect(needsPlaytest("a calm game with no way to lose")).toBe(false);
  expect(needsPlaytest("a hard maths test")).toBe(false);
  const dir = path.join(tmp(), "game");
  writeTemplate(dir, { ...plan, backend: false }, { playtest: true });
  expect(existsSync(path.join(dir, "common/difficulty/index.ts"))).toBe(true);
  expect(restoreGate(dir, { template: "base", name: "Ramp", playtest: true }, [])).toContain("test/difficulty.mjs");
});

test("planning a local timer does not read app requirements out of the global rules", async () => {
  const { plan } = await planApp("A timer", [], undefined, undefined, [], "Use sign-in for shared apps. Run a bot every hour if needed.");
  expect(plan).toMatchObject({ kind: "web", backend: false });
});
