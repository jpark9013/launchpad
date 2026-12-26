import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { repos, settings } from "../server/db.ts";
import { gitRepo, put, repo, sh, tmp } from "./helpers.ts";

const dir = tmp();
const log = path.join(dir, "calls");
put(dir, { "gh.mjs": `import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args[1] === "user") console.log("jpark9013");
else {
  appendFileSync(${JSON.stringify(log)}, args.join(" ") + "\\n");
  if (args[3]?.includes("/blocked/")) process.exit(1);
}` });
vi.stubEnv("LAUNCHPAD_GH", path.join(dir, "gh.mjs"));
const { actions, disableActions, push, stopWatch } = await import("../server/actions.ts");
const calls = () => readFileSync(log, "utf8").trim().split("\n");

test("an existing schedule stops once, even without opening Settings", async () => {
  await stopWatch();
  expect(existsSync(log)).toBe(false);
  settings.set("cloud", { on: true, repo: "jpark9013/launchpad-watch" });
  await stopWatch();
  await stopWatch();
  expect(calls()).toEqual(["workflow disable watch.yml --repo jpark9013/launchpad-watch"]);
  expect((await actions()).watch).toBeNull();
});

test("Actions stops only for owned apps, including Launchpad, and failure blocks a push", async () => {
  const login = "jpark9013";
  for (const [id, github] of ["org/other", "jpark9013/game", "jpark9013/blocked", "jpark9013/game"].entries()) {
    repos.insert(repo(tmp(), { id: String(id), github }));
  }
  const names = (await actions()).repos;
  expect(names).toEqual(["jpark9013/blocked", "jpark9013/game", "jpark9013/launchpad"]);
  await expect(disableActions(login, ["org/other"])).rejects.toThrow(/changed/);
  expect(await disableActions(login, names)).toEqual({ failed: ["jpark9013/blocked"] });
  expect(calls().slice(-3)).toEqual(names.map((name) => `api --method PUT repos/${name}/actions/permissions -F enabled=false`));
  expect((await actions()).pending).toEqual(["jpark9013/blocked"]);
  repos.insert(repo(tmp(), { id: "new", github: "jpark9013/new" }));
  expect((await actions()).pending).toEqual(["jpark9013/blocked", "jpark9013/new"]);
  const root = gitRepo({ "index.html": "hello" });
  sh(root, "remote", "add", "origin", "https://github.com/jpark9013/blocked.git");
  await expect(push(repo(root))).rejects.toThrow(/Couldn't disable GitHub Actions/);
  expect(calls().at(-1)).toContain("/blocked/actions/permissions");
});
