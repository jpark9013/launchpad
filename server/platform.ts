import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { APP_DIR, DATA_DIR, WEB } from "./config.ts";

/** Everything that differs between macOS, Windows and Linux, apart from the sandbox. */
export const OS = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "mac" : "linux";

/** Command-line tools Launchpad fetched itself because the computer didn't have them. See tools.ts. */
export const TOOLS_DIR = path.join(DATA_DIR, "tools");

/** Apps started from the Dock or a menu get a bare PATH, so add the usual install folders. Our own Node comes last, for computers without one. */
const EXTRA = OS === "windows" ? [] : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
export const toolPath = (own: string | undefined = process.env.PATH) =>
  [...new Set([...(own ?? "").split(path.delimiter), ...EXTRA, TOOLS_DIR, path.dirname(process.execPath)].filter(Boolean))].join(path.delimiter);
process.env.PATH = toolPath();

/** A command from an npm package we depend on, run by the same Node as the server. */
export const npmTool = (file: string): [string, ...string[]] => [process.execPath, path.join(APP_DIR, "node_modules", file)];

/** The true path, with links followed and Windows short names (RUNNER~1) spelled out. */
export const real = (p: string) => realpathSync.native(p);

export const isInside = (child: string, parent: string) => {
  const rel = path.relative(parent, child);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};

const quiet = (file: string, args: string[]) => {
  const child = spawn(file, args, { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
};

/** Opens a web address or folder with whatever the person normally uses. */
export function openWith(target: string) {
  if (WEB) return; // nobody sits at that computer; the page shows the address instead
  if (OS === "mac") quiet("/usr/bin/open", [target]);
  else if (OS === "windows") quiet("explorer.exe", [target]);
  else quiet("xdg-open", [target]);
}
export function openEditor(dir: string) {
  if (OS === "mac") quiet("/usr/bin/open", ["-a", "Visual Studio Code", dir]);
  // `code` is a .cmd file on Windows, which can't be started directly; the URL form works everywhere.
  else openWith(`vscode://file/${encodeURI(dir.replaceAll("\\", "/").replace(/^\//, ""))}`);
}

export const pickFolder = () =>
  new Promise<string | null>((resolve, reject) => {
    const [file, args]: [string, string[]] =
      OS === "mac"
        ? ["/usr/bin/osascript", ["-e", 'tell application "System Events" to activate', "-e", 'POSIX path of (choose folder with prompt "Choose a project folder")']]
        : OS === "windows"
          ? ["powershell.exe", ["-NoProfile", "-STA", "-Command", "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; if ($d.ShowDialog() -eq 'OK') { [Console]::OutputEncoding = [Text.Encoding]::UTF8; $d.SelectedPath }"]]
          : ["zenity", ["--file-selection", "--directory", "--title=Choose a project folder"]];
    execFile(file, args, { timeout: 300_000 }, (e, out) => {
      if (e?.code === "ENOENT") return reject(new Error("There's no folder picker here. Type the folder's path instead."));
      const dir = out.trim();
      resolve(e || !dir ? null : dir.length > 3 ? dir.replace(/[\\/]$/, "") : dir);
    });
  });

/** Copies a folder, sharing disk blocks where the file system can. */
export function cloneDir(from: string, to: string) {
  if (OS === "mac") execFileSync("/bin/cp", ["-Rc", from, to]);
  else if (OS === "linux") execFileSync("cp", ["-a", "--reflink=auto", from, to]);
  else cpSync(from, to, { recursive: true, verbatimSymlinks: true });
}

/** Stops a process and everything it started. Unix children must have been spawned `detached`. */
export function killTree(child: ChildProcess) {
  if (!child.pid) return;
  try {
    if (OS === "windows") execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    // already gone
  }
}

export const hasTool = (name: string) =>
  process.env.PATH!.split(path.delimiter).some((d) => existsSync(path.join(d, OS === "windows" ? `${name}.exe` : name)));

/** Is version a later than b? Both are plain x.y.z. */
export const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  if ([...x, ...y].some(Number.isNaN) || x.length !== 3) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
};
