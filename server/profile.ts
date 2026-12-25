import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { OS } from "./platform.ts";

/** The sign-in saved by `ant auth login`. The SDK reads and renews it by name; we never open it. */
export function claudeProfile(): string | null {
  const dir = process.env.ANTHROPIC_CONFIG_DIR ?? (OS === "windows" ? path.join(process.env.APPDATA ?? "", "Anthropic") : path.join(process.env.XDG_CONFIG_HOME ?? path.join(homedir(), ".config"), "anthropic"));
  return ["launchpad", "default"].find((p) => existsSync(path.join(dir, "configs", `${p}.json`)) && existsSync(path.join(dir, "credentials", `${p}.json`))) ?? null;
}
