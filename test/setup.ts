import { randomBytes } from "node:crypto";
import { mkdtempSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

// Each test file gets its own data folder and key; the real ~/.launchpad and Keychain are never touched.
process.env.LAUNCHPAD_DATA = realpathSync(mkdtempSync(path.join(tmpdir(), "launchpad-test-")));
process.env.LAUNCHPAD_MASTER_KEY = randomBytes(32).toString("hex");
if (process.env.LAUNCHPAD_DATA.startsWith(path.join(homedir(), ".launchpad"))) throw new Error("refusing to run against real data");
