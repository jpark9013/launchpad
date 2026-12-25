import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { analyze } from "../server/analyze.ts";
import { changedSince, parseGithub, restore, snapshot } from "../server/git.ts";
import { slugify } from "../server/triage.ts";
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
  ["Next with Prisma", { "package.json": pkg({ next: "1", "@prisma/client": "1" }) }, "vercel-neon", true],
  ["Next with Supabase", { "package.json": pkg({ next: "1", "@supabase/supabase-js": "1" }) }, "vercel-supabase", true],
  ["site in a subfolder", { "web/package.json": pkg({ vite: "1" }), "README.md": "" }, "vercel", true],
  ["Express", { "package.json": pkg({ express: "1" }) }, "container", false],
  ["Vite plus an Express server", { "client/package.json": pkg({ vite: "1" }), "server/package.json": pkg({ express: "1" }) }, "container", false],
  ["Vite plus FastAPI", { "frontend/package.json": pkg({ vite: "1" }), "backend/requirements.txt": "fastapi==0.1\n" }, "container", false],
  ["Vite plus FastAPI in pyproject", { "ui/package.json": pkg({ vite: "1" }), "pyproject.toml": '[project.optional-dependencies]\nweb = ["fastapi>=0.1", "uvicorn[standard]"]\n' }, "container", false],
  ["browser extension", { "package.json": pkg({ eslint: "1" }), "extension/manifest.json": '{"manifest_version": 3}' }, "none", false],
  ["Discord bot", { "requirements.txt": "discord.py==2.3\n" }, "container", false],
  ["FastAPI", { "requirements.txt": "fastapi>=0.1\nuvicorn[standard]\n" }, "container", false],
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
});
