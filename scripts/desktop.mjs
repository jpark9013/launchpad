// @ts-check
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { build } from "electron-builder";

/** Builds the installers for this computer's system: node scripts/desktop.mjs [version] [--dir] */
const NODE = "v26.8.1";
/** From https://nodejs.org/dist/v26.8.1/SHASUMS256.txt. Update both together. */
const FILES = /** @type {Record<string, [string, string]>} */ ({
  "darwin-arm64": ["tar.gz", "6e577fd0d9db776db82306629e441a9dace416702622aebdd171c9dfaa41f4d2"],
  "linux-x64": ["tar.gz", "b2b76660fa4ded4e0b2a41ee3c0c651cd52ea8170ead91ebac1e147ac3d55643"],
  "win32-x64": ["zip", "57693d8e93d1b04e7b7de46aca53ecd63e97564e73de36a68428d7ff08d83587"],
});
const root = path.resolve(import.meta.dirname, "..");
const work = path.join(root, "release", "work");
const version = process.argv.slice(2).find((a) => /^\d+\.\d+\.\d+$/.test(a));

/** Node itself, with npm: new apps are installed, checked and built with it, so nobody has to install Node. */
async function fetchNode() {
  const target = `${process.platform}-${process.arch}`;
  const [ext, sha] = FILES[target] ?? [];
  if (!ext) throw new Error(`There's no desktop build for ${target}.`);
  const name = `node-${NODE}-${target.replace("win32", "win")}`;
  const out = path.join(work, "node");
  if (existsSync(path.join(out, `.${name}`))) return;
  const r = await fetch(`https://nodejs.org/dist/${NODE}/${name}.${ext}`);
  if (!r.ok) throw new Error(`Couldn't download Node (${r.status}).`);
  const data = Buffer.from(await r.arrayBuffer());
  if (createHash("sha256").update(data).digest("hex") !== sha) throw new Error("The Node download doesn't match its published checksum.");
  mkdirSync(work, { recursive: true });
  writeFileSync(path.join(work, `node.${ext}`), data);
  // Windows' own tar reads zip files; the one from Git doesn't.
  execFileSync(process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar", ["-xf", `node.${ext}`], { cwd: work });
  rmSync(path.join(work, `node.${ext}`));
  rmSync(out, { recursive: true, force: true });
  renameSync(path.join(work, name), out);
  for (const extra of ["include", "share", "CHANGELOG.md", "README.md"]) rmSync(path.join(out, extra), { recursive: true, force: true });
  writeFileSync(path.join(out, `.${name}`), "");
}

// Pull requests are otherwise left unsigned, and an unsigned copy refuses to update. The signature has no secret in it.
process.env.CSC_FOR_PULL_REQUEST = "true";
await fetchNode();
// Not into dist/: a Launchpad running from this folder is serving that.
execFileSync(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--logLevel", "warn", "--outDir", path.join(work, "dist")], { cwd: root, stdio: "inherit" });
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

await build({
  publish: "never",
  ...(process.argv.includes("--dir") ? { dir: true } : {}),
  config: {
    appId: "com.jpark9013.launchpad",
    productName: "Launchpad",
    extraMetadata: { version: version ?? pkg.version },
    directories: { output: "release", buildResources: "desktop" },
    // The server runs in its own Node, which can't read Electron's archive format.
    asar: false,
    npmRebuild: false,
    files: [
      // On macOS Seatbelt handles sandboxing. ChatGPT installs Codex on demand.
      ...(process.platform === "darwin" ? ["!node_modules/@openai/**"] : []),
      // SDK source maps, declarations and duplicate TypeScript are only needed in development.
      "!node_modules/**/*.{map,d.ts,d.mts,d.cts}",
      "!node_modules/{openai,@anthropic-ai/sdk}/src/**",
      "desktop/main.mjs", "desktop/running.mjs", "desktop/update.mjs", "server", { from: "release/work/dist", to: "dist" }, "package.json"],
    extraResources: [{ from: "release/work/node", to: "node" }, { from: "templates", to: "app/templates", filter: ["**/*", "!**/node_modules", "!**/.next", "!**/.data"] }, { from: "library", to: "app/library" }, { from: "skills", to: "app/skills" }],
    artifactName: "Launchpad-${version}-${os}-${arch}.${ext}",
    icon: "desktop/icon.png",
    electronLanguages: ["en", "en-US"],
    mac: {
      target: ["dmg"],
      category: "public.app-category.developer-tools",
      // Ad-hoc signature: enough to run on this Mac, not enough for Apple's check on downloads.
      identity: "-",
      hardenedRuntime: false,
      extendInfo: { NSAppleEventsUsageDescription: "Launchpad uses this to show the folder picker." },
    },
    win: { target: ["nsis"] },
    nsis: { oneClick: true, perMachine: false, deleteAppDataOnUninstall: false },
    linux: { target: ["AppImage", "deb"], category: "Development", synopsis: "Build, ship and watch your apps", maintainer: "jpark9013 <jpark9013@users.noreply.github.com>" },
    deb: { depends: ["libgtk-3-0", "libnotify4", "libnss3", "libxss1", "libxtst6", "xdg-utils", "libatspi2.0-0", "libuuid1", "libsecret-1-0", "git", "bubblewrap", "zenity"] },
  },
});
