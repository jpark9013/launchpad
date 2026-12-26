import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { DATA_DIR } from "./config.ts";
import { hasTool, OS, TOOLS_DIR } from "./platform.ts";

const run = promisify(execFile);

/**
 * Sign-in goes through each service's own command-line tool. One already installed is used as
 * is; otherwise this exact version is fetched on first use and checked against the hash here.
 */
const RELEASES = {
  ant: {
    url: (f: string) => `https://github.com/anthropics/anthropic-cli/releases/download/v2.24.0/${f}`,
    files: {
      "linux-x64": ["ant_2.24.0_linux_amd64.tar.gz", "a1d3c83b8f9de32fb794614616ca75c6e61a3a9dacd403256f666dc174de2a0d"],
      "linux-arm64": ["ant_2.24.0_linux_arm64.tar.gz", "5e3638a1fab00b85f2e323e39d5af90733bc472538a1c9a423521bbaffa04f42"],
      "darwin-x64": ["ant_2.24.0_macos_amd64.zip", "3b6d8c3cbf58feeccefea015a6b1c574928ba067897b84d83ced1678dd9917f3"],
      "darwin-arm64": ["ant_2.24.0_macos_arm64.zip", "9785e3d9d694f4ad8761b438eaef9340d7f7a9aeaed62093cd120599ba0e36fe"],
      "win32-x64": ["ant_2.24.0_windows_amd64.zip", "5a09a9a1cab197ef3f171223a1534e0812cae797bd0f039f2f06ecb439616377"],
      "win32-arm64": ["ant_2.24.0_windows_arm64.zip", "9ee9f3628092334396f3de82b413d9cd8989e53593bbeb64d28cd55c86f2b48a"],
    },
  },
  gh: {
    url: (f: string) => `https://github.com/cli/cli/releases/download/v2.108.0/${f}`,
    files: {
      "linux-x64": ["gh_2.108.0_linux_amd64.tar.gz", "09e70fd99387e52be0194131aafbac111d3404970ccc0a936f77654bba5f691e"],
      "linux-arm64": ["gh_2.108.0_linux_arm64.tar.gz", "46bb1b078dc84ce817b6a14dc1eeb3e1d7c7e6c16f61a84b73ed8a2f4466df02"],
      "darwin-x64": ["gh_2.108.0_macOS_amd64.zip", "6cbee34b495083414c5d24539741b1cd0628ac96f8ee1007ca205f1a4a3f50c4"],
      "darwin-arm64": ["gh_2.108.0_macOS_arm64.zip", "1d64e18a3b08c9c22109179b4c7e71efee59851afdcf36a67f0dbedbb77dc509"],
      "win32-x64": ["gh_2.108.0_windows_amd64.zip", "fbf16c540c4c167fd0b55da15e52cd62ee47a36bdb54e3092583699eff301ef7"],
      "win32-arm64": ["gh_2.108.0_windows_arm64.zip", "b5c83ab9c836e89ebbe779902495565903b9eddf98688c7bf4af8898693c087e"],
    },
  },
  flyctl: {
    // Always this one: older versions can't sign in from an app.
    own: true,
    url: (f: string) => `https://github.com/superfly/flyctl/releases/download/v0.5.42/${f}`,
    files: {
      "linux-x64": ["flyctl_0.5.42_Linux_x86_64.tar.gz", "d6f84b79fc986403c0f569b55164e59348d80d2a6645ca618a507b7e3c658493"],
      "linux-arm64": ["flyctl_0.5.42_Linux_arm64.tar.gz", "5051072d31c00eca513ede9fb9ec78b5de8c2c1e8ffba0755e19d5abe8a67e27"],
      "darwin-x64": ["flyctl_0.5.42_macOS_x86_64.tar.gz", "65bd7faa3f14ad390e0bb6291fc4865cf5b76ff98bb20c800e0410163af41212"],
      "darwin-arm64": ["flyctl_0.5.42_macOS_arm64.tar.gz", "ba3534b08c9479bb2f543f391e9cc5b35f8a73eefc634585146b5b63d938b87a"],
      "win32-x64": ["flyctl_0.5.42_Windows_x86_64.zip", "64a3599dcc64ca2d3eb464c5591581390c7662bbc0e2798842f1750db182abc9"],
      "win32-arm64": ["flyctl_0.5.42_Windows_arm64.zip", "c7f1ef8993a25898d0b69b91f1c30d092aeaa2c9c5783f20d9578e4138856716"],
    },
  },
} as const;
const PACKAGES = { vercel: "vercel@69.10.0", neon: "neon@9.23.0" } as const;
export type ToolName = keyof typeof RELEASES | keyof typeof PACKAGES;

const exe = (name: string) => (OS === "windows" ? `${name}.exe` : name);
const busy = new Map<string, Promise<[string, ...string[]]>>();

/** The command to start a tool, downloading it first if this computer doesn't have it. */
export function tool(name: ToolName): Promise<[string, ...string[]]> {
  const own = name in RELEASES && "own" in RELEASES[name as keyof typeof RELEASES];
  if (own) {
    const here = path.join(TOOLS_DIR, "flyctl-0.5.42", exe(name));
    if (existsSync(here)) return Promise.resolve([here]);
  } else if (hasTool(name)) return Promise.resolve([name]);
  const going = busy.get(name) ?? (name in PACKAGES ? fromNpm(name as keyof typeof PACKAGES) : fromRelease(name as keyof typeof RELEASES));
  busy.set(name, going);
  return going.finally(() => busy.delete(name));
}

/** Without downloading: is the tool here already? */
export function installed(name: ToolName): [string, ...string[]] | null {
  if (hasTool(name)) return [name];
  return name in PACKAGES ? npmEntry(name as keyof typeof PACKAGES) : null;
}

async function fromRelease(name: keyof typeof RELEASES): Promise<[string, ...string[]]> {
  const files: Record<string, readonly [string, string]> = RELEASES[name].files;
  const [file, sha] = files[`${process.platform}-${process.arch}`] ?? [];
  if (!file) throw new Error(`There's no ${name} download for this kind of computer.`);
  const r = await fetch(RELEASES[name].url(file), { signal: AbortSignal.timeout(180_000) }).catch(() => null);
  if (!r?.ok) throw new Error(`Couldn't download ${name}. Check your internet connection and try again.`);
  const data = Buffer.from(await r.arrayBuffer());
  if (createHash("sha256").update(data).digest("hex") !== sha) throw new Error(`The ${name} download didn't match its expected contents, so I didn't use it.`);
  mkdirSync(TOOLS_DIR, { recursive: true });
  const work = mkdtempSync(path.join(DATA_DIR, "unpack-"));
  try {
    writeFileSync(path.join(work, file), data);
    if (OS === "mac" && file.endsWith(".zip")) await run("/usr/bin/unzip", ["-q", file], { cwd: work });
    else await run(OS === "windows" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar", ["-xf", file], { cwd: work });
    const found = readdirSync(work, { recursive: true, encoding: "utf8" }).find((f) => path.basename(f) === exe(name));
    if (!found) throw new Error(`The ${name} download was missing its program.`);
    const to = "own" in RELEASES[name] ? path.join(TOOLS_DIR, "flyctl-0.5.42", exe(name)) : path.join(TOOLS_DIR, exe(name));
    mkdirSync(path.dirname(to), { recursive: true });
    renameSync(path.join(work, found), to);
    chmodSync(to, 0o755);
    return [to];
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const npmHome = path.join(DATA_DIR, "tools-npm");
function npmEntry(name: keyof typeof PACKAGES): [string, ...string[]] | null {
  const version = PACKAGES[name].split("@")[1];
  const shim = path.join(npmHome, `${name}-${version}`, "node_modules", ".bin", OS === "windows" ? `${name}.cmd` : name);
  return existsSync(shim) ? (OS === "windows" ? [process.env.ComSpec ?? "cmd.exe", "/d", "/c", shim] : [shim]) : null;
}
async function fromNpm(name: keyof typeof PACKAGES): Promise<[string, ...string[]]> {
  const there = npmEntry(name);
  if (there) return there;
  const dir = path.join(npmHome, PACKAGES[name].replace("@", "-"));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "package.json"), '{"private":true}');
  const [node, npm] = npmCli();
  await run(node, [npm, "install", "--ignore-scripts", "--no-audit", "--no-fund", PACKAGES[name]], { cwd: dir, timeout: 300_000, maxBuffer: 32e6 }).catch((e) => {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`Couldn't download the ${name} sign-in tool: ${String(e.stderr || e.message).trim().slice(-300)}`);
  });
  const entry = npmEntry(name);
  if (!entry) throw new Error(`The ${name} sign-in tool didn't install properly.`);
  return entry;
}

/** npm as a script beside the Node that is running us, so no shell or .cmd file is involved. */
export function npmCli(): [string, string] {
  const bin = path.dirname(process.execPath);
  const near = [path.join(bin, "node_modules/npm/bin/npm-cli.js"), path.join(bin, "../lib/node_modules/npm/bin/npm-cli.js"), "/opt/homebrew/lib/node_modules/npm/bin/npm-cli.js", "/usr/lib/node_modules/npm/bin/npm-cli.js", "/usr/share/nodejs/npm/bin/npm-cli.js"];
  const found = near.find((f) => existsSync(f));
  if (!found) throw new Error("Couldn't find npm next to Node. Reinstall Node from https://nodejs.org.");
  return [process.execPath, found];
}
