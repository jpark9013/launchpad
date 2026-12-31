import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const APP_DIR = path.resolve(import.meta.dirname, "..");
export const DIST = path.resolve(process.env.LAUNCHPAD_DIST ?? path.join(APP_DIR, "dist"));
export const VERSION = (JSON.parse(readFileSync(path.join(APP_DIR, "package.json"), "utf8")) as { version: string }).version;
export const DESKTOP = process.env.LAUNCHPAD_DESKTOP === "1";
export const DEFAULT_PARENT = DESKTOP ? path.join(homedir(), "Launchpad Apps") : path.dirname(APP_DIR);
export const DATA_DIR = path.resolve(process.env.LAUNCHPAD_DATA ?? path.join(homedir(), ".launchpad"));
export const PORT = Number(process.env.LAUNCHPAD_PORT ?? 4321);
/** The address it's reached at when it runs on the internet for its owner, like https://name.fly.dev. Otherwise it's only for this computer. */
export const WEB = process.env.LAUNCHPAD_WEB || null;
if (WEB && (new URL(WEB).origin !== WEB || !/^(https:\/\/|http:\/\/localhost:)/.test(WEB))) throw new Error("LAUNCHPAD_WEB must be an https address with nothing after the name.");
export const HOST = "127.0.0.1";

mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

/** Overridable so the integration tests can stand in for the real services. */
export const endpoints = {
  anthropic: process.env.LAUNCHPAD_ANTHROPIC_URL,
  openai: process.env.LAUNCHPAD_OPENAI_URL,
  gemini: process.env.LAUNCHPAD_GEMINI_URL,
  vercel: process.env.LAUNCHPAD_VERCEL_URL ?? "https://api.vercel.com",
  fly: process.env.LAUNCHPAD_FLY_URL ?? "https://api.machines.dev",
  flyHost: (app: string) => process.env.LAUNCHPAD_FLY_HOST ?? `${app}.fly.dev`,
  liveScheme: process.env.LAUNCHPAD_LIVE_SCHEME ?? "https",
  openrouter: process.env.LAUNCHPAD_OPENROUTER_URL ?? "https://openrouter.ai",
  neon: process.env.LAUNCHPAD_NEON_URL ?? "https://console.neon.tech/api/v2",
  discord: process.env.LAUNCHPAD_DISCORD_URL ?? "https://discord.com/api/v10",
  /** Gmail, unless a test has a mail server of its own. */
  smtp: process.env.LAUNCHPAD_SMTP_PORT ? { host: "127.0.0.1", port: Number(process.env.LAUNCHPAD_SMTP_PORT), rejectUnauthorized: false } : {},
  google: process.env.LAUNCHPAD_GOOGLE_URL ?? "https://oauth2.googleapis.com",
};
