import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { repos } from "../server/db.ts";
import { iconOf } from "../server/icon.ts";
import { refreshNow } from "../server/tracker.ts";
import { findTemplates, firstPicks, GROUPS, requestFor, TEMPLATES } from "../web/templates.ts";
import { launch } from "./harness.ts";
import { gitRepo } from "./helpers.ts";

const app = launch();
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';

test("an app that's online counts what isn't there yet", async () => {
  const dir = gitRepo({ "a.txt": "1" });
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8" }).trim();
  const { id } = (await app.call("POST", "/api/repos", { paths: [dir] })).json.repos[0];
  const waiting = async () => (await refreshNow(id)).status!.waiting;
  writeFileSync(path.join(dir, "a.txt"), "2");
  expect(await waiting()).toBe(0); // never online, so not behind
  repos.update(id, { shipped: git("rev-parse", "HEAD") });
  expect(await waiting()).toBe(1);
  git("commit", "-qam", "two");
  expect(await waiting()).toBe(1);
  writeFileSync(path.join(dir, "b.txt"), "new");
  expect(await waiting()).toBe(2);
  git("add", "-A");
  git("commit", "-qm", "three");
  repos.update(id, { shipped: git("rev-parse", "HEAD") });
  expect(await waiting()).toBe(0);
});

test("folders are made, renamed and removed, and the apps in them stay", async () => {
  const { id } = (await app.call("POST", "/api/repos", { paths: [gitRepo({ "a.txt": "1" })] })).json.repos[0];
  const at = async () => (await app.call("GET", "/api/state")).json.repos.find((r: { id: string }) => r.id === id).folder;
  expect((await app.call("POST", "/api/folders", { name: " Games " })).json.folders).toEqual(["Games"]);
  expect((await app.call("POST", "/api/folders", { name: "games" })).json.error).toMatch(/already a folder/);
  expect((await app.call("PATCH", `/api/repos/${id}`, { folder: "Nowhere" })).json.error).toMatch(/no longer exists/);
  await app.call("PATCH", `/api/repos/${id}`, { folder: "Games" });
  expect(await at()).toBe("Games");
  const icons = async () => (await app.call("GET", "/api/state")).json.folderIcons;
  await app.call("PATCH", "/api/folders", { name: "Games", icon: "game" });
  expect(await icons()).toEqual({ Games: "game" });
  await app.call("PATCH", "/api/folders", { name: "Games", to: "Play" });
  expect(await icons()).toEqual({ Play: "game" });
  expect(await at()).toBe("Play");
  await app.call("DELETE", "/api/folders", { name: "Play" });
  expect(await icons()).toEqual({});
  expect(await at()).toBeNull();
});

test("an app's own icon is found, and never a file from outside it", () => {
  const dir = gitRepo({ "a.txt": "1" });
  expect(iconOf(dir)).toBeNull();
  mkdirSync(path.join(dir, "public"));
  writeFileSync(path.join(dir, "public/epoch.svg"), SVG);
  writeFileSync(path.join(dir, "index.html"), '<link rel="icon" type="image/svg+xml" href="/epoch.svg">');
  expect(iconOf(dir)).toMatchObject({ type: "image/svg+xml" });
  const secret = path.join(gitRepo({ "key.svg": "secret" }), "key.svg");
  writeFileSync(path.join(dir, "index.html"), `<link rel="icon" href="../${path.basename(path.dirname(secret))}/key.svg">`);
  expect(iconOf(dir)).toBeNull();
  rmSync(path.join(dir, "index.html"));
  if (process.platform === "win32") return;
  symlinkSync(secret, path.join(dir, "public/icon.svg"));
  expect(iconOf(dir)).toBeNull();
});

test("an icon can't run anything, even opened by itself", async () => {
  const { id } = (await app.call("POST", "/api/repos", { paths: [gitRepo({ "public/icon.svg": SVG })] })).json.repos[0];
  const r = await fetch(`${app.base}/api/repos/${id}/icon`, { headers: { cookie: `launchpad=${app.token}` } });
  expect(r.status).toBe(200);
  expect(r.headers.get("content-security-policy")).toMatch(/default-src 'none'.*sandbox/);
});

test("every template and every choice writes a sound request", () => {
  expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
  for (const t of TEMPLATES) {
    const first = firstPicks(t);
    for (const [k, v] of Object.entries({ ...t.picks, ...first })) expect(t.questions[k]?.options[v], `${t.id}: ${k} ${v}`).toBeTruthy();
    for (const [k, q] of Object.entries(t.questions)) for (const v of Object.keys(q.options)) {
      const says = requestFor(t, { ...first, [k]: v });
      expect(says.startsWith(t.says) && says.includes(q.options[v][1])).toBe(true);
    }
  }
  expect(GROUPS.every((g) => findTemplates("", g).length >= 5)).toBe(true);
  expect(findTemplates("infinite 3d", "").map((t) => t.id)).toEqual(expect.arrayContaining(["sandbox", "flight"]));
  // Playing the computer must never cost anybody their AI account.
  const chess = TEMPLATES.find((t) => t.id === "chess")!;
  expect(requestFor(chess, { ...firstPicks(chess), players: "computer" })).toMatch(/never an AI model/);
});

test("Ship stops before committing when the configured local check fails", async () => {
  const dir = gitRepo({ "hello.txt": "one", "package.json": JSON.stringify({ scripts: { check: 'node -e "process.exit(1)"' } }) });
  const { id } = (await app.call("POST", "/api/repos", { paths: [dir] })).json.repos[0];
  await app.call("PATCH", `/api/repos/${id}`, { checkCommand: "npm run check" });
  writeFileSync(path.join(dir, "hello.txt"), "two");
  const { run } = await app.runTo({ mode: "ship", repoId: id, prompt: "" });
  expect(run.error).toMatch(/local check failed/);
  expect(execFileSync("git", ["show", "HEAD:hello.txt"], { cwd: dir, encoding: "utf8" })).toBe("one");
});
