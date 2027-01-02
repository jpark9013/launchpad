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
    own: "0.5.42",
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
  // Google's program for using a Google AI plan. What it may do is set per version, see googleplan.ts.
  antigravity: {
    own: "1.6.4",
    url: (f: string) => `https://github.com/google-antigravity/antigravity-cli/releases/download/1.6.4/${f}`,
    files: {
      "linux-x64": ["agy_cli_linux_x64.tar.gz", "67034c90fbd89a50bf474a1031c2aef8a4af9233ee9bab085a103636cd417ff0"],
      "linux-arm64": ["agy_cli_linux_arm64.tar.gz", "eeade1b2b4f13bb950c1eceea202ba3ed3476ddc09a356ee442c711293361564"],
      "darwin-x64": ["agy_cli_mac_x64.tar.gz", "9429e0cc40d6c7cca1318101afb1896cfd5ac841b27ae7100b5293fa034ef5d7"],
      "darwin-arm64": ["agy_cli_mac_arm64.tar.gz", "3efb2d78bd8f0d22fa8114b04c915b242511fe7c857ebba16ab70a7126fa5ad8"],
      "win32-x64": ["agy_cli_windows_x64.zip", "a8b1416142140342d262122c5047fc48a34d7dd8f9f0eb13f7454a5f528b1883"],
      "win32-arm64": ["agy_cli_windows_arm64.zip", "6be256cb9d37cab785113119020a53035896c51cea8f431652ca4518f5c77df1"],
    },
  },
  // Starts MCP servers written in Python, and fetches Python itself if it has to.
  uv: {
    url: (f: string) => `https://github.com/astral-sh/uv/releases/download/0.14.0/${f}`,
    files: {
      "linux-x64": ["uv-x86_64-unknown-linux-gnu.tar.gz", "5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9"],
      "linux-arm64": ["uv-aarch64-unknown-linux-gnu.tar.gz", "8c02faed8eca1fba99194a9ee56c4795ff78d894bb28559cc2898257d7a88fef"],
      "darwin-x64": ["uv-x86_64-apple-darwin.tar.gz", "07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f75f45"],
      "darwin-arm64": ["uv-aarch64-apple-darwin.tar.gz", "9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1"],
      "win32-x64": ["uv-x86_64-pc-windows-msvc.zip", "4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f"],
      "win32-arm64": ["uv-aarch64-pc-windows-msvc.zip", "8499027486706f43a068b484e8ff22cc2eafe84d9207da46de848832544ff404"],
    },
  },
  // MathWorks' own MCP server, which drives the MATLAB on this computer.
  "matlab-mcp-server": {
    own: "0.18.0",
    url: (f: string) => `https://github.com/matlab/matlab-mcp-server/releases/download/v0.18.0/${f}`,
    files: {
      "linux-x64": ["matlab-mcp-server-linux-x64", "dbff8bc2a891020d78937bc7d97f36878b5a4c92d46dc65e0c967940e158cec7"],
      "darwin-x64": ["matlab-mcp-server-macos-x64", "0da525c1adbb2d1675f245958109114752690f961229cc145f1df3640b664bac"],
      "darwin-arm64": ["matlab-mcp-server-macos-arm64", "d5d7d660f1e4bcdb8bf7af47ea61cf1c2338ce7d7b98ecfa6ad62428f40d7931"],
      "win32-x64": ["matlab-mcp-server-windows-x64.exe", "d7fc1d0169cdb0aab67375409c4573457d2ee87986885a4c3a1f5152a11214d6"],
    },
  },
} as const;
/** `claude` is Anthropic's Claude Code, for using a Claude plan. Always this version, since what it's told depends on it. */
const PACKAGES = { codex: "@openai/codex@0.180.0", vercel: "vercel@69.10.0", neon: "neon@9.23.0", claude: "@anthropic-ai/claude-code@2.1.358" } as const;
const versionOf = (name: keyof typeof PACKAGES) => PACKAGES[name].slice(PACKAGES[name].lastIndexOf("@") + 1);
/** The tests put scripts in place of the programs that would use somebody's plan. */
const STAND_IN: Partial<Record<ToolName, string | undefined>> = { claude: process.env.LAUNCHPAD_CLAUDE_CLI, antigravity: process.env.LAUNCHPAD_GOOGLE_CLI };
export type ToolName = keyof typeof RELEASES | keyof typeof PACKAGES;

const exe = (name: string) => (OS === "windows" ? `${name}.exe` : name);
const busy = new Map<string, Promise<[string, ...string[]]>>();

/** The command to start a tool, downloading it first if this computer doesn't have it. */
export function tool(name: ToolName): Promise<[string, ...string[]]> {
  const here = installed(name);
  if (here) return Promise.resolve(here);
  const going = busy.get(name) ?? (name in PACKAGES ? fromNpm(name as keyof typeof PACKAGES) : fromRelease(name as keyof typeof RELEASES));
  busy.set(name, going);
  return going.finally(() => busy.delete(name));
}

/** Without downloading: is the tool here already? */
export function installed(name: ToolName): [string, ...string[]] | null {
  const script = STAND_IN[name];
  if (script) return [process.execPath, script];
  const own = ownHome(name);
  if (own) return existsSync(path.join(own, exe(name))) ? [path.join(own, exe(name))] : null;
  if (name === "codex") return npmEntry(name);
  if (name !== "claude" && hasTool(name)) return [name];
  return name in PACKAGES ? npmEntry(name as keyof typeof PACKAGES) : null;
}
/** Where a program lives that has to be exactly the version named here. */
const ownHome = (name: ToolName) => {
  const r = name in RELEASES ? RELEASES[name as keyof typeof RELEASES] : null;
  return r && "own" in r ? path.join(TOOLS_DIR, `${name}-${r.own}`) : null;
};

async function fromRelease(name: keyof typeof RELEASES): Promise<[string, ...string[]]> {
  const files: Record<string, readonly [string, string]> = RELEASES[name].files;
  const [file, sha] = files[`${process.platform}-${process.arch}`] ?? [];
  if (!file) throw new Error(`There's no ${name} download for this kind of computer.`);
  const r = await fetch(RELEASES[name].url(file), { signal: AbortSignal.timeout(600_000) }).catch(() => null);
  if (!r?.ok) throw new Error(`Couldn't download ${name}. Check your internet connection and try again.`);
  const data = Buffer.from(await r.arrayBuffer());
  if (createHash("sha256").update(data).digest("hex") !== sha) throw new Error(`The ${name} download didn't match its expected contents, so I didn't use it.`);
  mkdirSync(TOOLS_DIR, { recursive: true });
  const work = mkdtempSync(path.join(DATA_DIR, "unpack-"));
  try {
    // Most come packed. One that's the program itself only needs its name.
    const packed = /\.(zip|tar\.gz)$/.test(file);
    writeFileSync(path.join(work, packed ? file : exe(name)), data);
    if (!packed) { /* nothing to unpack */ }
    else if (OS === "mac" && file.endsWith(".zip")) await run("/usr/bin/unzip", ["-q", file], { cwd: work });
    else await run(OS === "windows" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar", ["-xf", file], { cwd: work });
    const found = readdirSync(work, { recursive: true, encoding: "utf8" }).find((f) => path.basename(f) === exe(name));
    if (!found) throw new Error(`The ${name} download was missing its program.`);
    const to = path.join(ownHome(name) ?? TOOLS_DIR, exe(name));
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
  const version = versionOf(name);
  if (name === "codex") {
    const root = path.join(npmHome, `codex-${version}`, "node_modules/@openai");
    const cli = path.join(root, "codex/bin/codex.js");
    return existsSync(cli) && existsSync(path.join(root, `codex-${process.platform}-${process.arch}/vendor`)) ? [process.execPath, cli] : null;
  }
  if (name === "claude") {
    // The program itself. The package's own command needs an install script, and those are off.
    const file = path.join(npmHome, `claude-${version}`, "node_modules/@anthropic-ai", `claude-code-${process.platform}-${process.arch}`, exe("claude"));
    return existsSync(file) ? [file] : null;
  }
  const shim = path.join(npmHome, `${name}-${version}`, "node_modules", ".bin", OS === "windows" ? `${name}.cmd` : name);
  return existsSync(shim) ? (OS === "windows" ? [process.env.ComSpec ?? "cmd.exe", "/d", "/c", shim] : [shim]) : null;
}
async function fromNpm(name: keyof typeof PACKAGES): Promise<[string, ...string[]]> {
  const there = npmEntry(name);
  if (there) return there;
  const dir = path.join(npmHome, `${name}-${versionOf(name)}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "package.json"), '{"private":true}');
  const [node, npm] = npmCli();
  await run(node, [npm, "install", "--ignore-scripts", "--no-audit", "--no-fund", PACKAGES[name]], { cwd: dir, timeout: 600_000, maxBuffer: 32e6 }).catch((e) => {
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
