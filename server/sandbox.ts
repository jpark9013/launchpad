import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, setPriority } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { APP_DIR, DATA_DIR, PORT } from "./config.ts";
import { repos } from "./db.ts";
import { hasTool, isInside, killTree, npmTool, OS, real, toolPath } from "./platform.ts";

/**
 * Everything a model runs, and every build of code a model wrote, goes through here: writes
 * only inside the repo, no reads of the home folder or other repos, no .git changes.
 * macOS uses the Seatbelt profile below. Windows and Linux use the sandbox that ships with
 * Codex (bubblewrap and seccomp on Linux). If it can't start, nothing runs.
 */
const quote = (s: string) => JSON.stringify(s);
const nodeDir = () => {
  const dir = path.dirname(real(process.execPath));
  return OS === "windows" ? dir : path.dirname(dir);
};

/** LAUNCHPAD_SANDBOX=codex runs the Windows and Linux path on a Mac, for testing it. */
export const SEATBELT = OS === "mac" && process.env.LAUNCHPAD_SANDBOX !== "codex";

/** Codex itself, as a command and its first arguments. */
export const CODEX: [string, ...string[]] = process.env.LAUNCHPAD_CODEX ? [process.env.LAUNCHPAD_CODEX] : npmTool("@openai/codex/bin/codex.js");

/**
 * macOS. Seatbelt lets the later rule win only between rules naming the same operation, so each
 * exception must repeat its deny's exact operation (file-read-data, not file-read*).
 */
function profile(repo: string, home: string, readEnv: boolean) {
  const others = repos.all().map((r) => r.path).filter((p) => !isInside(repo, p));
  const node = nodeDir();
  const git = path.join(repo, ".git");
  return `(version 1)
(allow default)
(deny file-write*)
(deny file-read-data (subpath ${quote(homedir())}) (subpath ${quote(real(DATA_DIR))}) (subpath "/Volumes")${others.map((p) => ` (subpath ${quote(p)})`).join("")})
(allow file-read-data (subpath ${quote(node)}) (subpath ${quote(repo)}) (subpath ${quote(home)}))
(allow file-write* (subpath ${quote(repo)}) (subpath ${quote(home)}) (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper") (regex #"^/dev/fd/"))
(deny file-write* (subpath ${quote(git)}) (literal ${quote(git)}))
${readEnv ? "" : `(deny file-read-data file-write* (require-all (subpath ${quote(repo)}) (regex #"/\\.env($|\\.)") (require-not (regex #"\\.(example|sample|template)$"))))`}
(deny network-outbound (remote unix-socket))
(allow network-outbound (literal "/private/var/run/mDNSResponder") (subpath ${quote(home)}))
(deny network-outbound (remote ip "localhost:${PORT}"))
(deny appleevent-send)
(deny job-creation)
(deny mach-lookup (global-name-regex #"^com\\.apple\\.(SecurityServer|securityd|pasteboard)"))
(deny process-exec (literal "/usr/bin/security") (literal "/usr/bin/osascript") (literal "/usr/bin/open") (literal "/bin/launchctl") (literal "/usr/bin/crontab") (literal "/usr/bin/at"))
`;
}

/**
 * Codex's "deny" on a folder also blocks lstat on it, and Node calls lstat on every parent of
 * a script, so denying the home folder would stop Node running in any repo inside it. Deny
 * everything beside the kept paths instead. That leaves the names in a parent folder visible.
 * `apart` are paths that need a rule of their own: on Windows a rule on a folder loses to the
 * access a repo inside it was given for its own runs.
 */
function denyAround(dir: string, keep: string[], rules: Record<string, unknown>, apart: string[] = []) {
  if (!existsSync(dir) || keep.includes(dir)) return;
  if (OS !== "mac" && lstatSync(dir).isSymbolicLink()) {
    // bubblewrap can't cover a link, and Windows would put the rule on what it points to, which can be
    // a folder above the repo (AppData\Local links to itself). So deny the target, if nothing needs it.
    let target: string;
    try {
      target = real(dir);
    } catch {
      return; // points nowhere
    }
    if (isInside(target, path.dirname(homedir())) || [...SYSTEM, ...keep].some((p) => isInside(p, target) || isInside(target, p))) return;
    return denyAround(target, keep, rules, apart);
  }
  if (keep.some((k) => isInside(k, dir)) || apart.some((k) => k !== dir && isInside(k, dir))) {
    let names: string[] | undefined;
    try {
      names = readdirSync(dir);
    } catch {
      // can't list it: deny all of it below
    }
    if (names) return names.forEach((n) => denyAround(path.join(dir, n), keep, rules, apart));
  }
  if (!/[*?[\]{}]/.test(dir)) return void (rules[dir] = "deny");
  // Codex would read these characters as a pattern, so match each with a wildcard.
  const glob = dir.replace(/[*?[\]{}]/g, "?");
  rules[glob] = rules[`${glob}/**`] = "deny";
}

/** Folders every program needs. They hold no one's private files. */
const SYSTEM = OS === "windows" ? ["SystemRoot", "ProgramData", "ProgramFiles", "ProgramFiles(x86)"].flatMap((k) => process.env[k] ?? []) : ["/usr", "/bin", "/sbin", "/lib", "/lib64", "/etc", "/opt", "/nix", "/snap", "/var/lib", "/proc", "/sys", "/dev"];

/** Places outside the home folder that hold other people's files or a way out of the sandbox. */
const OUTSIDE = {
  mac: ["/Volumes", "/private/tmp", "/usr/bin/security", "/usr/bin/osascript"],
  linux: ["/.fly", "/root", "/media", "/mnt", "/srv", "/tmp", "/var/tmp", "/run/user", "/run/dbus", "/run/docker.sock", "/run/podman", "/run/containerd", "/run/snapd.socket", "/run/snapd-snap.socket"],
  windows: [],
}[OS];

/** On Linux, Codex starts itself again inside the sandbox, so its own program has to stay readable. */
const codexFiles = () => process.env.LAUNCHPAD_CODEX ? path.dirname(process.env.LAUNCHPAD_CODEX) : real(path.join(APP_DIR, "node_modules", "@openai"));

/** Files that hold a person's local secrets. */
export const isEnv = (name: string) => /^\.env($|\.)/i.test(name) && !/\.(example|sample|template)$/i.test(name);

/** By full path, because Codex ignores name patterns on Windows. The patterns below still cover files made later. */
function envFiles(dir: string, depth = 0): string[] {
  let entries: import("node:fs").Dirent[] = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return depth < 8 && !["node_modules", ".git", ".next"].includes(e.name) ? envFiles(full, depth + 1) : [];
    return isEnv(e.name) ? [full] : [];
  });
}

/**
 * Windows has two sandboxes that can hide files. MXC comes with recent builds of Windows 11;
 * the other needs an administrator's approval once. The self-check finds out which works.
 */
let windowsMode: "mxc" | "elevated" = "elevated";

/**
 * Two things Codex leaves out in its administrator-approved mode. A file inside the repo stays
 * readable even when denied, so each .env gets a rule of its own. And Node looks up every folder
 * above a script, so those may be looked at (not listed or read). Its rules also stay on the
 * folders after a run, so one that an earlier run put on a parent of this repo is taken off.
 * Windows can take a minute over a big folder, and the app has to keep answering meanwhile.
 */
const seen = new Map<string, Promise<void>>();
async function windowsAccess(root: string, home: string, env: string[], hide: boolean) {
  if (windowsMode !== "elevated") return;
  const group = "CodexSandboxUsers";
  const set = (...args: string[]) => promisify(execFile)("icacls.exe", args, { windowsHide: true });
  for (const f of env) await (hide ? set(f, "/deny", `${group}:(R)`) : set(f, "/remove:d", group));
  for (const start of [root, path.join(home, "tmp"), nodeDir()]) {
    for (let dir = path.dirname(start); dir !== path.dirname(dir); dir = path.dirname(dir)) {
      if (!isInside(dir, path.dirname(homedir()))) continue;
      // Kept as a promise, so another agent that needs the same folder waits for it too.
      if (!seen.has(dir)) seen.set(dir, set(dir, "/remove:d", group).then(async () => void (await set(dir, "/grant", `${group}:(X,RA)`))));
      await seen.get(dir)!.catch((e) => {
        seen.delete(dir);
        throw e;
      });
    }
  }
}

/** Agents of one team work on copies of the same repo, so to each other they count as one place. */
const teamOf = (root: string) => {
  const teams = path.join(real(DATA_DIR), "teams");
  return isInside(root, teams) && root !== teams ? path.join(teams, path.relative(teams, root).split(path.sep)[0]) : root;
};

/**
 * That Windows sandbox runs everything as the same restricted accounts, with the rules kept on the
 * folders. Two repos at once would undo each other's, so there they take turns. Call the result when done.
 */
const turns = { holder: "", count: 0, waiting: [] as { place: string; go: () => void }[] };
export async function turn(repoPath: string, signal?: AbortSignal): Promise<() => void> {
  if (OS !== "windows" || windowsMode !== "elevated") return () => {};
  const place = teamOf(real(repoPath)).toLowerCase();
  if (turns.count && turns.holder !== place) {
    await new Promise<void>((resolve, reject) => {
      const entry = { place, go: () => (signal?.removeEventListener("abort", stop), resolve()) };
      const stop = () => (turns.waiting.splice(turns.waiting.indexOf(entry), 1), reject(signal!.reason));
      if (signal?.aborted) return reject(signal.reason);
      signal?.addEventListener("abort", stop, { once: true });
      turns.waiting.push(entry);
    });
  } else {
    turns.holder = place;
    turns.count++;
  }
  let over = false;
  return () => {
    if (over) return;
    over = true;
    if (--turns.count || !turns.waiting.length) return;
    turns.holder = turns.waiting[0].place;
    const next = turns.waiting.filter((w) => w.place === turns.holder);
    turns.waiting = turns.waiting.filter((w) => w.place !== turns.holder);
    turns.count = next.length;
    for (const w of next) w.go();
  };
}

/**
 * When that Windows sandbox drops a rule left by another repo's run, it also drops the access given
 * above on the same folder. So after a change of repo it first runs nothing, to get that over with.
 * Runs that start together wait for the same one: beginning while rules still change means being shut out of one's own folder.
 */
const settled = new Map<string, string>();
let settling: Promise<void> | null = null;
export async function settle(repo: { id: string; path: string }, codexHome: string, signal?: AbortSignal) {
  if (OS !== "windows" || windowsMode !== "elevated") return;
  const place = teamOf(real(repo.path));
  while (settled.get(codexHome) !== place) {
    signal?.throwIfAborted();
    if (settling) {
      await settling.catch(() => {}); // stopped half way: the next in line does it over
      continue;
    }
    settling = runNothing(repo, codexHome, signal).then(() => void (seen.clear(), settled.set(codexHome, place))).finally(() => (settling = null));
    await settling;
  }
}

async function runNothing(repo: { id: string; path: string }, codexHome: string, signal?: AbortSignal) {
  const [file, ...first] = CODEX;
  const args = [...first, "sandbox", ...(await codexPermissions(repo, { readOnly: false, network: true })), "-P", "launchpad", "-C", repo.path, "--", "cmd.exe", "/d", "/c", "exit"];
  await new Promise<void>((resolve) => {
    // Rewriting the rules on a big folder can take half a minute, so Stop has to work here too.
    const stop = () => killTree(child);
    const done = () => (signal?.removeEventListener("abort", stop), resolve());
    const child = execFile(file, args, { cwd: repo.path, env: { ...cleanEnv(sandboxHome(repo.id)), CODEX_HOME: codexHome }, timeout: 60_000, windowsHide: true }, done);
    if (signal?.aborted) stop();
    signal?.addEventListener("abort", stop, { once: true });
  });
  signal?.throwIfAborted(); // half done, so not settled
}

export const toml = (v: unknown): string => (v === null || typeof v !== "object" ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(toml).join(",")}]` : `{${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}=${toml(x)}`).join(",")}}`);

/** The same limits as the Seatbelt profile, as settings for Codex's own sandbox. */
export async function codexPermissions(repo: { id: string; path: string }, o: { readOnly: boolean; network: boolean; readEnv?: boolean }) {
  const home = sandboxHome(repo.id);
  const root = real(repo.path);
  const fsRules: Record<string, unknown> = {};
  const others = repos.all().map((r) => r.path).filter((p) => !isInside(root, p));
  const users = OS === "mac" ? [] : [path.dirname(homedir())].filter((p) => p !== path.parse(p).root);
  const keep = [OS === "windows" ? teamOf(root) : root, home, nodeDir(), ...(OS === "linux" ? [codexFiles()] : [])];
  for (const dir of [...users, homedir(), real(DATA_DIR), ...OUTSIDE, ...others]) if (existsSync(dir)) denyAround(OS === "linux" ? real(dir) : dir, keep, fsRules, OS === "windows" ? others : []);
  // Codex opens /tmp for writing unless told otherwise. Commands get a temp folder of their own.
  if (OS === "linux" && !fsRules["/tmp"]) fsRules[":slash_tmp"] = "read";
  fsRules[home] = "write";
  const hidden = envFiles(root);
  if (OS === "windows") await windowsAccess(root, home, hidden, !o.readEnv);
  for (const dir of Object.keys(fsRules)) seen.delete(dir);
  if (!o.readEnv) for (const f of hidden) fsRules[f] = "deny";
  const env = Object.fromEntries(["", ".local", ".*.local", ".production", ".development"].map((e) => [`**/.env${e}`, "deny"]));
  fsRules[":workspace_roots"] = { ".": o.readOnly ? "read" : "write", ...(o.readEnv ? {} : env) };
  return [
    'default_permissions="launchpad"',
    `permissions.launchpad.extends="${o.readOnly ? ":read-only" : ":workspace"}"`,
    `permissions.launchpad.filesystem=${toml(fsRules)}`,
    `permissions.launchpad.network.enabled=${o.network}`,
    'approval_policy="never"',
    ...(OS === "windows" ? [`windows.sandbox="${windowsMode}"`] : []),
    'shell_environment_policy.inherit="none"',
    `shell_environment_policy.set=${toml(cleanEnv(home))}`,
  ].flatMap((c) => ["-c", c]);
}

/** A private HOME per repo: package caches and tool state never mix between repos. */
export function sandboxHome(repoId: string) {
  const dir = path.join(DATA_DIR, "homes", repoId);
  mkdirSync(path.join(dir, "tmp"), { recursive: true, mode: 0o700 });
  if (OS === "windows") writeFileSync(path.join(dir, "tmp", SHIM), shim);
  return real(dir);
}

/**
 * The account Windows runs sandboxed programs under has no profile, so Node can't look it up:
 * os.userInfo() throws, and with it every tool that asks who it is running as (drizzle-kit does).
 */
const SHIM = "userinfo.cjs";
const shim = `const os = require("os"), real = os.userInfo;
os.userInfo = (o) => { try { return real(o); } catch { return { uid: -1, gid: -1, username: "sandbox", homedir: os.homedir(), shell: null }; } };
require("module").syncBuiltinESMExports();
`;

export function cleanEnv(dir: string): Record<string, string> {
  const tmp = path.join(dir, "tmp");
  // Codex on Windows opens only the repo and the temp folder for writing, whatever else is listed.
  const home = OS === "windows" ? tmp : dir;
  return {
    // Git for Windows puts git on the PATH but not always the bash beside it.
    PATH: toolPath([path.dirname(process.execPath), ...(OS === "windows" ? [path.dirname(bash()), process.env.PATH ?? ""] : [])].join(path.delimiter)),
    HOME: home,
    TMPDIR: tmp,
    LANG: "en_US.UTF-8",
    CI: "1",
    NO_COLOR: "1",
    NEXT_TELEMETRY_DISABLED: "1",
    npm_config_cache: path.join(home, ".npm"),
    npm_config_update_notifier: "false",
    npm_config_fund: "false",
    npm_config_audit: "false",
    ...(OS === "windows"
      ? {
          ...Object.fromEntries(["SystemRoot", "SystemDrive", "ComSpec", "PATHEXT", "ProgramData", "ProgramFiles", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))),
          USERPROFILE: home, APPDATA: path.join(home, "AppData", "Roaming"), LOCALAPPDATA: path.join(home, "AppData", "Local"), TEMP: tmp, TMP: tmp,
          ...(existsSync(path.join(tmp, SHIM)) ? { NODE_OPTIONS: `--require ${JSON.stringify(path.join(tmp, SHIM).replaceAll("\\", "/"))}` } : {}),
        }
      : {}),
  };
}

/** Commands are bash everywhere. On Windows that is the one that comes with Git. */
export function bash() {
  if (OS !== "windows") return "/bin/bash";
  const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs")];
  return roots.flatMap((r) => (r ? [path.join(r, "Git", "bin", "bash.exe")] : [])).find((f) => existsSync(f)) ?? "bash.exe";
}

export interface CommandResult {
  code: number | null;
  output: string;
  timedOut: boolean;
}

export async function runSandboxed(o: {
  repoId: string;
  repoPath: string;
  command: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  env?: Record<string, string>;
  /** Builds of the user's own repo may read its .env; a model's commands may not. */
  readEnv?: boolean;
  onOutput?: (chunk: string) => void;
}): Promise<CommandResult> {
  const done = await turn(o.repoPath, o.signal);
  try {
    await settle({ id: o.repoId, path: real(o.repoPath) }, sandboxHome("codex"), o.signal);
    return await runNow(o);
  } finally {
    done();
  }
}

async function runNow(o: Parameters<typeof runSandboxed>[0]) {
  const repo = real(o.repoPath);
  const home = sandboxHome(o.repoId);
  let file = "/usr/bin/sandbox-exec";
  let args = ["-p", "", "/bin/bash", "-c", o.command];
  if (SEATBELT) args[1] = profile(repo, home, o.readEnv ?? false);
  else {
    // From a file, because Windows would mangle the quotes in a long argument.
    const script = path.join(home, "tmp", `run-${randomUUID()}.sh`);
    // Windows can't stop a group of processes at once, so there the shell ends what it left running.
    writeFileSync(script, `${OS === "windows" ? "trap 'code=$?; kill $(jobs -p) 2>/dev/null; exit $code' EXIT\n" : ""}${o.command}\n`);
    const [codex, ...first] = CODEX;
    file = codex;
    args = [...first, "sandbox", ...(await codexPermissions({ id: o.repoId, path: repo }, { readOnly: false, network: true, readEnv: o.readEnv })), "-P", "launchpad", "-C", repo, "--", bash(), script];
  }
  const env = { ...cleanEnv(home), ...o.env, ...(SEATBELT ? {} : { CODEX_HOME: sandboxHome("codex") }) };
  const child = spawn(file, args, { cwd: repo, env, detached: OS !== "windows", stdio: ["ignore", "pipe", "pipe"] });
  // A build or a game's own bots can take every core, so Launchpad and whatever else is open go first. What it starts inherits this.
  try { if (child.pid) setPriority(child.pid, 10); } catch {} // it may have ended already
  return collect(child, o);
}

let checked: Promise<{ problem: string | null; fixable: boolean }> | undefined;
/** Whether the sandbox works here and, if not, what's wrong and whether one click can fix it. Asked once per start. */
export const sandboxState = () => (checked ??= checkSandbox());
export const sandboxProblem = async () => (await sandboxState()).problem;

async function checkSandbox() {
  const stop = (problem: string, fixable = false) => ({ problem, fixable });
  // Everything here rests on git, and a new computer may not have it.
  const git = await new Promise<string>((r) => execFile("git", ["--version"], (_, out) => r(String(out))));
  const [major, minor] = /(\d+)\.(\d+)/.exec(git)?.slice(1).map(Number) ?? [0, 0];
  if (major * 100 + minor < 240) return stop(`It needs Git 2.40 or newer${major ? `, and this computer has ${major}.${minor}` : ""}. Install it from https://git-scm.com, then open Launchpad again.`);

  const dir = path.join(sandboxHome("probe"), "repo");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, ".env"), "PROBE=visible-env");
  writeFileSync(path.join(DATA_DIR, "sandbox-probe"), "visible-data");
  const probe = `echo works; cat .env ${quote(path.join(real(DATA_DIR), "sandbox-probe").replaceAll("\\", "/"))}; true`;
  let output = "";
  for (const mode of OS === "windows" ? (["mxc", "elevated"] as const) : [windowsMode]) {
    windowsMode = mode;
    output = await runSandboxed({ repoId: "probe", repoPath: dir, command: probe, timeoutMs: 90_000 }).then((r) => r.output, (e: Error) => e.message);
    if (/^works\s/m.test(output) && !/visible-(env|data)/.test(output)) return { problem: null, fixable: false };
  }
  if (/visible-(env|data)/.test(output)) return stop("Its sandbox isn't hiding private files, so Launchpad won't run code written by a model.");
  const details = `Details: ${output.trim().slice(-300)}`;
  if (OS === "windows") return stop("Code written by a model runs in a sandbox that can't reach your other files. Windows needs your approval once to set it up: it adds two restricted accounts and a firewall rule.", true);
  if (OS === "linux" && hasTool("apt-get")) return stop(`Code written by a model runs in a sandbox that can't reach your other files. It needs the bubblewrap package${/uid map|namespace/i.test(output) ? " and permission from AppArmor to use it" : ""}. ${details}`, hasTool("pkexec"));
  return stop(`The sandbox for code written by a model can't start.${OS === "linux" ? " Install bubblewrap, then open Launchpad again." : ""} ${details}`);
}

/** Sets the sandbox up. The system asks the person for administrator approval; Launchpad itself never has it. */
export async function prepareSandbox() {
  if (!(await sandboxState()).fixable) return;
  if (OS === "linux") {
    // As text, because root can't read files inside a running AppImage.
    await approved("pkexec", ["/bin/sh", "-c", readFileSync(path.join(import.meta.dirname, "linux-sandbox.sh"), "utf8")]);
  } else {
    const ps = (s: string) => `'${s.replaceAll("'", "''")}'`;
    const user = await new Promise<string>((resolve, reject) => execFile("whoami.exe", (e, out) => (e ? reject(e) : resolve(out.trim()))));
    // Once for commands run here, once for Codex working through a ChatGPT plan.
    const homes = [sandboxHome("codex"), process.env.CODEX_HOME ?? path.join(homedir(), ".codex")];
    for (const h of homes) mkdirSync(h, { recursive: true });
    const setup = homes.map((h) => `& ${[...CODEX, "sandbox", "setup", "--elevated", "--user", user, "--codex-home", h].map(ps).join(" ")}; if ($LASTEXITCODE) { exit $LASTEXITCODE }`).join("\n");
    const encoded = Buffer.from(setup, "utf16le").toString("base64");
    await approved("powershell.exe", ["-NoProfile", "-Command", `try { $p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-EncodedCommand','${encoded}'; exit $p.ExitCode } catch { exit 223 }`]);
  }
  checked = undefined;
  const { problem } = await sandboxState();
  if (problem) throw new Error(problem);
}
const approved = (file: string, args: string[]) =>
  new Promise<void>((resolve, reject) =>
    execFile(file, args, { timeout: 600_000, windowsHide: true }, (e, _, err) => {
      if (!e) return resolve();
      // 126 and 127 are pkexec's "not approved"; 223 is ours, above.
      reject(new Error([126, 127, 223].includes(Number(e.code)) ? "The setup wasn't approved, so nothing changed." : `The setup didn't finish: ${err.trim().slice(-300) || e.message.slice(0, 200)}`));
    }),
  );

function collect(child: ReturnType<typeof spawn>, o: { timeoutMs?: number; signal?: AbortSignal; onOutput?: (s: string) => void }) {
  return new Promise<CommandResult>((resolve, reject) => {
    const cap = 400_000;
    let output = "";
    let timedOut = false;
    const kill = () => killTree(child);
    const timer = setTimeout(() => ((timedOut = true), kill()), o.timeoutMs ?? 300_000);
    if (o.signal?.aborted) kill();
    o.signal?.addEventListener("abort", kill, { once: true });
    const take = (d: Buffer) => {
      const s = d.toString();
      output = output.length + s.length > cap ? (output + s).slice(-cap) : output + s;
      o.onOutput?.(s);
    };
    child.stdout!.on("data", take);
    child.stderr!.on("data", take);
    child.on("error", (e) => (clearTimeout(timer), reject(e)));
    // "exit", not "close": a backgrounded server would hold the pipes open forever.
    child.on("exit", (code) => {
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", kill);
      kill();
      setTimeout(() => resolve({ code, output, timedOut }), 50);
    });
  });
}
