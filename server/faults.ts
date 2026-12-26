import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import { homedir } from "node:os";
import path from "node:path";
import { APP_DIR, DIST, VERSION } from "./config.ts";
import { settings } from "./db.ts";
import { redact } from "./scan.ts";
import type { OwnFault } from "./types.ts";

/** Remembers what goes wrong in Launchpad itself. Free: the same fault again only raises a count. */
const KEEP = 40;
const MONTH = 30 * 86_400_000;

export const faults = () => settings.get<OwnFault[]>("faults", []);
export const setFault = (key: string, patch: Partial<OwnFault>) => settings.set("faults", faults().map((f) => (f.key === key ? { ...f, ...patch } : f)));

/** A mistake in the code. Most errors are plain messages for the person, or a network that's away. */
function isMistake(e: unknown) {
  if (!(e instanceof Error)) return false;
  const code = String((e as NodeJS.ErrnoException).code ?? "");
  if (code.startsWith("ERR_SQLITE")) return true;
  return /^(TypeError|ReferenceError|RangeError)$/.test(e.name) && code !== "ERR_INVALID_URL" && !/fetch failed|terminated|network|aborted/i.test(e.message);
}

/** `certain` is for what nothing caught, which is a mistake whatever it says. */
export function noteFault(where: string, e: unknown, certain = false) {
  try {
    if (!certain && !isMistake(e)) return;
    const { message = String(e), stack = "" } = (e ?? {}) as Partial<Error>;
    const tidy = (s: string) => redact(readable(s).replaceAll(`file://${APP_DIR}`, "").replaceAll(APP_DIR, "").replaceAll(homedir(), "~"));
    const what = tidy(message).slice(0, 500);
    const trace = tidy(stack).slice(0, 4000);
    // The same line can move between versions, and ids differ each time.
    const spot = /\b(?:server|web|desktop)\/[\w./-]+?\.(?:tsx?|mjs)/.exec(trace)?.[0] ?? "";
    const key = createHash("sha256").update(`${what.replace(/[0-9a-f]{6,}|\d+/gi, "#")}|${spot}`).digest("hex").slice(0, 10);
    const all = faults().filter((f) => Date.now() - f.at < MONTH);
    const old = all.find((f) => f.key === key);
    // Back in a newer version: whatever was done about it didn't last.
    const again = old && (old.version === VERSION || !old.work);
    const now: OwnFault = again ? { ...old, times: old.times + 1, at: Date.now(), version: VERSION, certain: old.certain || certain } : { key, where, what, trace, times: 1, since: Date.now(), at: Date.now(), version: VERSION, certain };
    settings.set("faults", [now, ...all.filter((f) => f.key !== key)].slice(0, KEEP));
  } catch (problem) {
    console.error("Couldn't note a fault:", problem); // noting one must never cause one
  }
}

const maps = new Map<string, SourceMap | null>();
/** Turns places in the built page back into the files they were written in. */
const readable = (stack: string) => stack.replace(/https?:\/\/[^/\s)]+\/(assets\/[\w.-]+\.js):(\d+):(\d+)/g, (all, file: string, line: string, column: string) => {
  if (!maps.has(file)) {
    const map = path.join(DIST, `${file}.map`);
    maps.set(file, existsSync(map) ? new SourceMap(JSON.parse(readFileSync(map, "utf8"))) : null);
  }
  const at = maps.get(file)?.findEntry(Number(line) - 1, Number(column) - 1);
  return at && "originalSource" in at && at.originalSource ? `${at.originalSource.replace(/^(\.\.\/)+/, "")}:${at.originalLine + 1}` : all;
});
