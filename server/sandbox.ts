import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DATA_DIR, PORT } from "./config.ts";
import { repos } from "./db.ts";
import { isInside, killTree, npmTool, OS, toolPath } from "./platform.ts";

/**
 * Everything a model runs, and every build of code a model wrote, goes through here: writes
 * only inside the repo, no reads of the home folder or other repos, no .git changes.
 * macOS uses the Seatbelt profile below. Windows and Linux use the sandbox that ships with
 * Codex (bubblewrap and seccomp on Linux). If it can't start, nothing runs.
 */
const quote = (s: string) => JSON.stringify(s);
const nodeDir = () => {
  const dir = path.dirname(realpathSync(process.execPath));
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
(deny file-read-data (subpath ${quote(homedir())}) (subpath ${quote(realpathSync(DATA_DIR))}) (subpath "/Volumes")${others.map((p) => ` (subpath ${quote(p)})`).join("")})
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
 */
function denyAround(dir: string, keep: string[], rules: Record<string, unknown>) {
  if (!existsSync(dir) || keep.includes(dir)) return;
  if (keep.some((k) => isInside(k, dir))) {
    let names: string[] | undefined;
    try {
      names = readdirSync(dir);
    } catch {
      // can't list it: deny all of it below
    }
    if (names) return names.forEach((n) => denyAround(path.join(dir, n), keep, rules));
  }
  if (!/[*?[\]{}]/.test(dir)) return void (rules[dir] = "deny");
  // Codex would read these characters as a pattern, so match each with a wildcard.
  const glob = dir.replace(/[*?[\]{}]/g, "?");
  rules[glob] = rules[`${glob}/**`] = "deny";
}

/** Places outside the home folder that hold other people's files or a way out of the sandbox. */
const OUTSIDE = {
  mac: ["/Volumes", "/private/tmp", "/usr/bin/security", "/usr/bin/osascript"],
  linux: ["/root", "/media", "/mnt", "/srv", "/tmp", "/var/tmp", "/run/user", "/run/dbus", "/run/docker.sock", "/run/podman", "/run/containerd", "/run/snapd.socket", "/run/snapd-snap.socket"],
  windows: [],
}[OS];

/** The same limits as the Seatbelt profile, as settings for Codex's own sandbox. */
export function codexPermissions(repo: { id: string; path: string }, o: { readOnly: boolean; network: boolean; readEnv?: boolean }) {
  const home = sandboxHome(repo.id);
  const root = realpathSync(repo.path);
  const fsRules: Record<string, unknown> = {};
  const others = repos.all().map((r) => r.path).filter((p) => !isInside(root, p));
  const users = OS === "mac" ? [] : [path.dirname(homedir())].filter((p) => p !== path.parse(p).root);
  for (const dir of [...users, homedir(), realpathSync(DATA_DIR), ...OUTSIDE, ...others]) denyAround(dir, [root, home, nodeDir()], fsRules);
  fsRules[home] = "write";
  const env = Object.fromEntries(["", ".local", ".*.local", ".production", ".development"].map((e) => [`**/.env${e}`, "deny"]));
  fsRules[":workspace_roots"] = { ".": o.readOnly ? "read" : "write", ...(o.readEnv ? {} : env) };
  const toml = (v: unknown): string => (typeof v === "string" ? JSON.stringify(v) : `{${Object.entries(v as object).map(([k, x]) => `${JSON.stringify(k)}=${toml(x)}`).join(",")}}`);
  return [
    'default_permissions="launchpad"',
    `permissions.launchpad.extends="${o.readOnly ? ":read-only" : ":workspace"}"`,
    `permissions.launchpad.filesystem=${toml(fsRules)}`,
    `permissions.launchpad.network.enabled=${o.network}`,
    'approval_policy="never"',
    'shell_environment_policy.inherit="none"',
    `shell_environment_policy.set=${toml(cleanEnv(home))}`,
  ].flatMap((c) => ["-c", c]);
}

/** A private HOME per repo: package caches and tool state never mix between repos. */
export function sandboxHome(repoId: string) {
  const dir = path.join(DATA_DIR, "homes", repoId);
  mkdirSync(path.join(dir, "tmp"), { recursive: true, mode: 0o700 });
  return realpathSync(dir);
}

export function cleanEnv(home: string): Record<string, string> {
  const tmp = path.join(home, "tmp");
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
        }
      : {}),
  };
}

/** Commands are bash everywhere. On Windows that is the one that comes with Git. */
function bash() {
  if (OS !== "windows") return "/bin/bash";
  const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs")];
  return roots.flatMap((r) => (r ? [path.join(r, "Git", "bin", "bash.exe")] : [])).find((f) => existsSync(f)) ?? "bash.exe";
}

export interface CommandResult {
  code: number | null;
  output: string;
  timedOut: boolean;
}

export function runSandboxed(o: {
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
  const repo = realpathSync(o.repoPath);
  const home = sandboxHome(o.repoId);
  let file = "/usr/bin/sandbox-exec";
  let args = ["-p", "", "/bin/bash", "-c", o.command];
  if (SEATBELT) args[1] = profile(repo, home, o.readEnv ?? false);
  else {
    // From a file, because Windows would mangle the quotes in a long argument.
    const script = path.join(home, "tmp", `run-${randomUUID()}.sh`);
    writeFileSync(script, `${o.command}\n`);
    const [codex, ...first] = CODEX;
    file = codex;
    args = [...first, "sandbox", ...codexPermissions({ id: o.repoId, path: repo }, { readOnly: false, network: true, readEnv: o.readEnv }), "-P", "launchpad", "-C", repo, "--", bash(), script];
  }
  const env = { ...cleanEnv(home), ...o.env, ...(SEATBELT ? {} : { CODEX_HOME: sandboxHome("codex") }) };
  return collect(spawn(file, args, { cwd: repo, env, detached: OS !== "windows", stdio: ["ignore", "pipe", "pipe"] }), o);
}

let checked: Promise<string | null> | undefined;
/** Null when the sandbox works here, otherwise what's wrong. Asked once per start. */
export const sandboxProblem = () =>
  (checked ??= (async () => {
    // Everything here rests on git, and a new computer may not have it.
    const git = await new Promise<string>((r) => execFile("git", ["--version"], (_, out) => r(String(out))));
    const [major, minor] = /(\d+)\.(\d+)/.exec(git)?.slice(1).map(Number) ?? [0, 0];
    if (major * 100 + minor < 240) return `Launchpad needs Git 2.40 or newer${major ? `, and this computer has ${major}.${minor}` : ""}. Install it from https://git-scm.com, then open Launchpad again.`;
    const dir = path.join(sandboxHome("probe"), "repo");
    mkdirSync(dir, { recursive: true });
    const secret = path.join(DATA_DIR, "session-token");
    const r = await runSandboxed({ repoId: "probe", repoPath: dir, command: `echo works; cat ${quote(secret.replaceAll("\\", "/"))}`, timeoutMs: 60_000 }).catch((e: Error) => ({ output: e.message }));
    if (/^works\s/.test(r.output) && !/^[0-9a-f]{64}$/m.test(r.output)) return null;
    if (/^works\s/.test(r.output)) return "The sandbox on this computer isn't blocking private files, so Launchpad won't run model-written commands.";
    const hint = OS === "linux" ? " Install bubblewrap (on Ubuntu or Debian: sudo apt install bubblewrap), then restart Launchpad." : OS === "windows" ? " Install Git for Windows from https://git-scm.com, then restart Launchpad." : "";
    return `The sandbox that isolates model-written commands can't start here, so nothing will run.${hint} Details: ${r.output.trim().slice(-300)}`;
  })());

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
