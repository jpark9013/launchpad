import { spawn } from "node:child_process";
import { mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DATA_DIR, PORT } from "./config.ts";
import { repos } from "./db.ts";

/**
 * Everything a model runs, and every build of code a model wrote, goes through here.
 * macOS Seatbelt: writes only inside the repo, no reads of the home folder or other
 * repos, no .git changes, no Keychain, no Docker or ssh-agent sockets, no route back to Launchpad.
 *
 * Seatbelt lets the later rule win only between rules naming the same operation, so each
 * exception must repeat its deny's exact operation (file-read-data, not file-read*).
 */
const quote = (s: string) => JSON.stringify(s);

function profile(repo: string, home: string, readEnv: boolean) {
  const others = repos.all().map((r) => r.path).filter((p) => p !== repo && !repo.startsWith(p + "/"));
  const node = path.dirname(path.dirname(realpathSync(process.execPath)));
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

/** A private HOME per repo: package caches and tool state never mix between repos. */
export function sandboxHome(repoId: string) {
  const dir = path.join(DATA_DIR, "homes", repoId);
  mkdirSync(path.join(dir, "tmp"), { recursive: true, mode: 0o700 });
  return realpathSync(dir);
}

export function cleanEnv(home: string): Record<string, string> {
  return {
    PATH: [path.dirname(process.execPath), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
    HOME: home,
    TMPDIR: path.join(home, "tmp"),
    LANG: "en_US.UTF-8",
    CI: "1",
    NO_COLOR: "1",
    NEXT_TELEMETRY_DISABLED: "1",
    npm_config_cache: path.join(home, ".npm"),
    npm_config_update_notifier: "false",
    npm_config_fund: "false",
    npm_config_audit: "false",
  };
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
  return collect(
    spawn("/usr/bin/sandbox-exec", ["-p", profile(repo, home, o.readEnv ?? false), "/bin/bash", "-c", o.command], {
      cwd: repo,
      env: { ...cleanEnv(home), ...o.env },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    }),
    o,
  );
}

function collect(child: ReturnType<typeof spawn>, o: { timeoutMs?: number; signal?: AbortSignal; onOutput?: (s: string) => void }) {
  return new Promise<CommandResult>((resolve, reject) => {
    const cap = 400_000;
    let output = "";
    let timedOut = false;
    const kill = () => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // group already gone
      }
    };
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
