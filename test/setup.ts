import { randomBytes } from "node:crypto";
import { afterAll } from "vitest";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

// In a hook, git points every git command at the repo being pushed. The tests' own would then change that one.
for (const k of Object.keys(process.env)) if (/^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|PREFIX|NAMESPACE|CONFIG)/.test(k)) delete process.env[k];

// Each test file gets its own data folder and key; the real ~/.launchpad and Keychain are never touched.
const testDir = realpathSync.native(mkdtempSync(path.join(tmpdir(), "launchpad-test-")));
process.env.LAUNCHPAD_DATA = mkdtempSync(path.join(testDir, "data-"));
process.env.LAUNCHPAD_PORT = String(20_000 + Math.floor(Math.random() * 20_000));
process.env.LAUNCHPAD_MASTER_KEY = randomBytes(32).toString("hex");
if (process.env.LAUNCHPAD_DATA.startsWith(path.join(homedir(), ".launchpad"))) throw new Error("refusing to run against real data");

// Registered before the suite's hooks, so servers have stopped when their fixtures go away.
afterAll(async () => {
  const { db } = await import("../server/db.ts");
  if (db.isOpen) db.close();
  rmSync(testDir, { recursive: true, force: true, maxRetries: 3 });
});
