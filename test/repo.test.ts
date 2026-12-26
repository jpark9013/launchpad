import { settings } from "../server/db.ts";
import { AI_BUTTON, AI_FILES, aiParts } from "../server/guardrail.ts";
import { restoreGate, writeTemplate } from "../server/scaffold.ts";
import { forEveryApp } from "../server/instructions.ts";
import { existsSync, readFileSync, utimesSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { analyze } from "../server/analyze.ts";
import { bringIn, changedSince, parseGithub, restore, snapshot, trackedAndNew } from "../server/git.ts";
import { nearestRegion, recipe, tooBig } from "../server/deploy/recipe.ts";
import { scanFiles } from "../server/scan.ts";
import { slugify } from "../server/triage.ts";
import { kept, split, USUAL } from "../web/split.ts";
import { gitRepo, put, sh, tmp } from "./helpers.ts";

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
test("instructions written as one text before blocks existed become the first block", () => {
  expect(forEveryApp()).toEqual([]);
  settings.set("instructions", "Use British spelling.\n");
  expect(forEveryApp()).toEqual([{ id: "first", title: "General", text: "Use British spelling.", on: true }]);
  settings.set("instructionBlocks", []);
  expect(forEveryApp()).toEqual([]); // removed means removed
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

test("the line between chat and app leaves room for both, whatever was kept", () => {
  for (const bad of [null, "", "wide", "NaN", "-1", "0", "1", "42", "Infinity"]) expect(kept(bad)).toBe(USUAL);
  expect(kept("0.6")).toBe(0.6);
  expect(split(0.5, 100)).toEqual({ share: 0.5, min: 0.2, max: 0.78 });
  expect(split(0, 100).share).toBe(0.2);
  expect(split(1, 100).share).toBe(0.78);
  // A smaller window moves the line, and going back to the big one finds it where it was.
  expect(split(0.7, 50).share).toBeCloseTo(0.56);
  // Too narrow for both, or not measured yet: it stays put.
  for (const room of [40, 0, NaN]) expect(split(0.9, room)).toEqual({ share: 20 / 42, min: 20 / 42, max: 20 / 42 });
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
  // The publisher refuses a pull request that's behind main, and this one holds only what's new.
  expect(sh(r, "rev-list", "--count", "HEAD..origin/main").trim()).toBe("0");
  expect(sh(r, "diff", "--name-only", "origin/main", "HEAD").trim()).toBe("later.txt");
});

test("nothing in Launchpad's own source stops an edit to it from being sent", async () => {
  const root = path.resolve(import.meta.dirname, "..");
  expect(scanFiles(root, await trackedAndNew(root)).map((f) => `${f.file}:${f.line} ${f.what}`)).toEqual([]);
});
