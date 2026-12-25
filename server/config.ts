import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const APP_DIR = path.resolve(import.meta.dirname, "..");
/** New repos are created here, next to Launchpad itself. */
export const PARENT_DIR = path.resolve(process.env.LAUNCHPAD_PARENT ?? path.dirname(APP_DIR));
export const DATA_DIR = path.resolve(process.env.LAUNCHPAD_DATA ?? path.join(homedir(), ".launchpad"));
export const PORT = Number(process.env.LAUNCHPAD_PORT ?? 4321);
export const HOST = "127.0.0.1";

mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

/** Overridable so the integration tests can stand in for the real services. */
export const endpoints = {
  anthropic: process.env.LAUNCHPAD_ANTHROPIC_URL,
  openai: process.env.LAUNCHPAD_OPENAI_URL,
  gemini: process.env.LAUNCHPAD_GEMINI_URL,
  vercel: process.env.LAUNCHPAD_VERCEL_URL ?? "https://api.vercel.com",
  liveScheme: process.env.LAUNCHPAD_LIVE_SCHEME ?? "https",
  neon: process.env.LAUNCHPAD_NEON_URL ?? "https://console.neon.tech/api/v2",
};
