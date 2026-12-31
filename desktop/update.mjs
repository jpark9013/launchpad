// @ts-check
import { execFile, spawn } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/** @typedef {"mac" | "windows" | "appimage" | "deb"} Kind */
/** @typedef {{ kind: Kind, target: string, problem: string | null }} Installation */
/** @typedef {{ version: string, file: string }} Ready */

/** How this copy was installed, which decides how it can be replaced. @returns {Installation} */
export function installation(exe = process.execPath, env = process.env, platform = process.platform) {
  if (platform === "win32") return { kind: "windows", target: path.dirname(exe), problem: null };
  if (platform === "linux" && !env.APPIMAGE) return { kind: "deb", target: exe, problem: null };
  const target = platform === "darwin" ? path.posix.resolve(exe, "../../..") : /** @type {string} */ (env.APPIMAGE);
  let problem = null;
  if (/^\/Volumes\/|\/AppTranslocation\//.test(target)) problem = "Move Launchpad to your Applications folder first, then open it from there.";
  else {
    try {
      accessSync(path.dirname(target), constants.W_OK);
      accessSync(target, constants.W_OK);
    } catch {
      problem = `Your account can't change ${target}, so it can't be updated from here.`;
    }
  }
  return { kind: platform === "darwin" ? "mac" : "appimage", target, problem };
}

/**
 * Waits for Launchpad to close, then swaps it. The new copy is complete beside the old one
 * before the old one moves, and the old one goes back if that fails.
 * $1 pid, $2 new, $3 installed, $4 what to open afterwards or nothing, the rest arguments for it.
 */
const SWAP = `
i=0; while kill -0 "$1" 2>/dev/null && [ $i -lt 300 ]; do sleep 0.2; i=$((i+1)); done
new="$3.new"; old="$3.old"; from="$2"; to="$3"; then="$4"; shift 4
rm -rf "$new" "$old"
if cp -Rp "$from" "$new" && mv "$to" "$old"; then mv "$new" "$to" || mv "$old" "$to"; fi
[ -e "$to" ] && rm -rf "$new" "$old"
[ -n "$then" ] && exec "$then" "$@"
`;

/**
 * Puts the update in place. Everything but the .deb is replaced once Launchpad has closed, by
 * something that outlives it; the .deb needs the person's password, so that happens first.
 */
export async function install(/** @type {Installation} */ { kind, target }, /** @type {Ready} */ { version, file }, /** @type {string} */ data, reopen = true, waitFor = process.pid) {
  // Read at the next start: still on the old version then means it didn't work.
  mkdirSync(path.join(data, "updates"), { recursive: true });
  writeFileSync(path.join(data, "updates", "tried"), version);
  const detached = /** @type {const} */ ({ detached: true, stdio: "ignore", windowsHide: true, cwd: data });
  if (kind === "windows") return spawn(file, ["--updated", "/S", ...(reopen ? ["--force-run"] : [])], detached).unref();
  if (kind === "deb") {
    await new Promise((done, failed) => execFile("pkexec", ["/bin/sh", "-c", 'dpkg -i "$1" || apt-get install -f -y', "sh", file], (e, _, err) =>
      e ? failed(new Error(e.code === 126 || e.code === 127 ? "The update wasn't approved, so nothing changed." : `The update didn't install: ${err.trim().slice(-300)}`)) : done(undefined)));
    if (reopen) spawn("/bin/sh", ["-c", 'while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; shift; exec "$@"', "sh", String(process.pid), target, ...process.argv.slice(1).filter((a) => a === "--no-sandbox")], detached).unref();
    return;
  }
  // macOS starts apps afresh, without the settings this one was started with.
  const settings = Object.entries(process.env).filter(([k]) => /^LAUNCHPAD_/.test(k) && !["LAUNCHPAD_INSTALLED", "LAUNCHPAD_DESKTOP", "LAUNCHPAD_NO_OPEN"].includes(k)).flatMap(([k, v]) => ["--env", `${k}=${v}`]);
  const open = !reopen ? [""] : kind === "mac" ? ["/usr/bin/open", "-n", ...settings, target] : [target, ...process.argv.slice(1).filter((a) => a === "--no-sandbox")];
  if (!existsSync(file)) throw new Error("The downloaded update is gone. It will be downloaded again.");
  spawn("/bin/sh", ["-c", SWAP, "sh", String(waitFor), file, target, ...open], detached).unref();
}
