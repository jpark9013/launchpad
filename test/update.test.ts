import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { install, installation } from "../desktop/update.mjs";
import { launch } from "./harness.ts";
import { tmp } from "./helpers.ts";

const app = launch();

test("each way of installing is recognised, and one that can't be replaced says why", () => {
  expect(installation("/Volumes/Launchpad 1/Launchpad.app/Contents/MacOS/Launchpad", {}, "darwin")).toMatchObject({ kind: "mac", problem: expect.stringMatching(/Applications folder/) });
  expect(installation("/opt/Launchpad/launchpad", {}, "linux")).toMatchObject({ kind: "deb", problem: null });
  const file = path.join(tmp(), "Launchpad.AppImage");
  writeFileSync(file, "x");
  expect(installation("/tmp/.mount/launchpad", { APPIMAGE: file }, "linux")).toEqual({ kind: "appimage", target: file, problem: null });
  expect(installation("/tmp/.mount/launchpad", { APPIMAGE: "/nowhere/x.AppImage" }, "linux").problem).toMatch(/can't change/);
});

test.skipIf(process.platform === "win32")("an update waits for Launchpad to close, then takes its place and leaves nothing behind", async () => {
  const dir = tmp();
  const [target, file] = [path.join(dir, "Launchpad.AppImage"), path.join(dir, "download")];
  writeFileSync(target, "old");
  writeFileSync(file, "new");
  // The helper waits for whoever starts it, so somebody else has to.
  const code = `import { install } from ${JSON.stringify(path.resolve("desktop/update.mjs"))}; await install({ kind: "appimage", target: ${JSON.stringify(target)}, problem: null }, { version: "9.9.9", file: ${JSON.stringify(file)} }, ${JSON.stringify(dir)}, false); setTimeout(() => {}, 1200);`;
  const starter = spawn(process.execPath, ["--input-type=module", "-e", code]);
  await new Promise((r) => setTimeout(r, 700));
  expect(readFileSync(target, "utf8")).toBe("old");
  await new Promise((r) => starter.once("exit", r));
  for (let i = 0; i < 50 && (!existsSync(target) || readFileSync(target, "utf8") !== "new" || existsSync(`${target}.old`)); i++) await new Promise((r) => setTimeout(r, 100));
  expect(readFileSync(target, "utf8")).toBe("new");
  expect(existsSync(`${target}.old`) || existsSync(`${target}.new`)).toBe(false);
  expect(readFileSync(path.join(dir, "updates/tried"), "utf8")).toBe("9.9.9");
  mkdirSync(path.join(dir, "x"));
  await expect(install({ kind: "appimage", target, problem: null }, { version: "9.9.9", file: path.join(dir, "missing") }, dir)).rejects.toThrow(/gone/);
});

test("a source checkout with nothing newer says so and changes nothing", async () => {
  const { json } = await app.call("POST", "/api/update/check");
  expect(json).toMatchObject({ version: expect.any(String), automatic: true });
  if (json.update.stage === "none") expect((await app.call("POST", "/api/update")).json.error).toMatch(/nothing newer|does not appear to be a git repository/); // on main it gets as far as asking the stand-in for GitHub
});
