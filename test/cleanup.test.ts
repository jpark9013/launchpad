import { existsSync, mkdirSync, readdirSync, symlinkSync, utimesSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { cleanHomes } from "../server/cleanup.ts";
import { DATA_DIR } from "../server/config.ts";
import { put, tmp } from "./helpers.ts";

const homes = path.join(DATA_DIR, "homes");
const has = (s: string) => existsSync(path.join(homes, s));
const idle = () => true;

test.skipIf(process.platform !== "darwin")("temporary files go only after work ends and the most recent npm caches fit within one budget", async () => {
  put(homes, { "old/.npm/a": "a".repeat(100_000), "new/.npm/b": "b".repeat(100_000), "old/tmp/stale": "x", "old/keep": "settings", "plan/tmp/stale": "x" });
  utimesSync(path.join(homes, "old/.npm"), new Date(100), new Date(100));
  await cleanHomes(() => false, 160);
  expect(has("old/tmp/stale")).toBe(true);
  expect(has("old/.npm/a")).toBe(true);
  const cleaning = cleanHomes(idle, 160);
  put(homes, { "new/tmp/next": "fresh" });
  await cleaning;
  expect(has("old/tmp")).toBe(false);
  expect(has("plan/tmp")).toBe(false);
  expect(has("old/keep")).toBe(true);
  expect(has("old/.npm")).toBe(false);
  expect(has("new/.npm/b")).toBe(true);
  expect(has("new/tmp/next")).toBe(true);
  let calls = 0;
  await cleanHomes(() => !calls++, 0);
  expect(has("new/.npm")).toBe(true); // another run began while du was measuring
  await cleanHomes(idle, 0);
  expect(has("new/.npm")).toBe(false);
});

test.skipIf(process.platform !== "darwin")("cleanup never follows a sandbox's symlinks or touches other state", async () => {
  const outside = tmp();
  put(outside, { "tmp/keep": "yes", ".npm/keep": "yes" });
  mkdirSync(path.join(homes, "links"), { recursive: true });
  for (const name of ["links/tmp", "links/.npm", "linked-home"]) symlinkSync(outside, path.join(homes, name));
  await cleanHomes(idle, 0);
  for (const name of ["tmp", ".npm"]) expect(readdirSync(path.join(outside, name))).toEqual(["keep"]);
});
