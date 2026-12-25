// Points git at .githooks after `npm install`. Skipped in CI and outside a checkout.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
if (!process.env.CI && existsSync(".git")) execFileSync("git", ["config", "core.hooksPath", ".githooks"]);
