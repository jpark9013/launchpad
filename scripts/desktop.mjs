// @ts-check
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/** Build the Mac app with the same layout and identity the installed updater expects. */
if (process.platform !== "darwin" || process.arch !== "arm64") throw new Error("Build Launchpad on an Apple silicon Mac.");
const root = path.resolve(import.meta.dirname, "..");
const release = path.join(root, "release");
const work = path.join(release, "work");
const image = path.join(release, "mac-arm64");
const contents = path.join(image, "Launchpad.app/Contents");
const resources = path.join(contents, "Resources");
const app = path.join(resources, "app");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const version = process.argv.slice(2).find((a) => /^\d+\.\d+\.\d+$/.test(a)) ?? pkg.version;
const run = (/** @type {string} */ cmd, /** @type {string[]} */ ...args) => execFileSync(cmd, args, { cwd: root, stdio: "inherit" });

/** Node and npm are also used to install, check and build the generated apps. */
async function node() {
  const name = "node-v26.8.1-darwin-arm64.tar.gz";
  // From https://nodejs.org/dist/v26.8.1/SHASUMS256.txt. Update both together.
  const sha = "6e577fd0d9db776db82306629e441a9dace416702622aebdd171c9dfaa41f4d2";
  const cache = path.join(root, "node_modules/.cache/launchpad", name);
  if (!existsSync(cache)) {
    const r = await fetch(`https://nodejs.org/dist/v26.8.1/${name}`);
    if (!r.ok) throw new Error(`Couldn't download Node (${r.status}).`);
    mkdirSync(path.dirname(cache), { recursive: true });
    writeFileSync(cache, Buffer.from(await r.arrayBuffer()));
  }
  if (createHash("sha256").update(readFileSync(cache)).digest("hex") !== sha) {
    rmSync(cache);
    throw new Error("The Node download doesn't match its published checksum.");
  }
  const out = path.join(resources, "node");
  mkdirSync(out, { recursive: true });
  run("/usr/bin/tar", "-xzf", cache, "--strip-components", "1", "-C", out, "--exclude=include", "--exclude=share", "--exclude=*.map", "--exclude=CHANGELOG.md");
}

/** Copy exactly the runtime packages in the lockfile, including nested versions.
 * Seatbelt handles sandboxing. The ChatGPT sign-in installs Codex when needed. */
function dependencies() {
  const { packages } = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8"));
  for (const [name, info] of /** @type {[string, {dev?: boolean, optional?: boolean}][]} */ (Object.entries(packages))) {
    if (!name || info.dev || name.startsWith("node_modules/@openai/")) continue;
    const source = path.join(root, name);
    if (info.optional && !existsSync(source)) continue;
    cpSync(source, path.join(app, name), { recursive: true, filter: (f) => {
      const rel = path.relative(source, f);
      return rel !== "node_modules" && !/\.(map|d\.[cm]?ts)$/.test(rel) && !(rel === "src" && ["node_modules/openai", "node_modules/@anthropic-ai/sdk"].includes(name));
    } });
  }
}

function icon() {
  const set = path.join(work, "icon.iconset");
  mkdirSync(set, { recursive: true });
  for (const size of [16, 32, 128, 256, 512]) for (const scale of [1, 2]) {
    const px = String(size * scale);
    execFileSync("/usr/bin/sips", ["-z", px, px, path.join(root, "desktop/icon.png"), "--out", path.join(set, `icon_${size}x${size}${scale === 1 ? "" : "@2x"}.png`)]);
  }
  run("/usr/bin/iconutil", "-c", "icns", set, "-o", path.join(resources, "icon.icns"));
}

const desktop = path.join(root, "desktop");
const env = { ...process.env, PATH: `${path.join(homedir(), ".cargo/bin")}:${process.env.PATH}`, MACOSX_DEPLOYMENT_TARGET: "13.5", TAURI_CONFIG: JSON.stringify({ version }) };
execFileSync("cargo", ["build", "--release", "--locked"], { cwd: desktop, env, stdio: "inherit" });
const binary = path.join(process.env.CARGO_TARGET_DIR ? path.resolve(desktop, process.env.CARGO_TARGET_DIR) : path.join(desktop, "target"), "release/launchpad");
if (process.argv.includes("--dev")) {
  execFileSync(binary, [], { cwd: root, env: { ...process.env, LAUNCHPAD_NODE: process.execPath }, stdio: "inherit" });
  process.exit(0);
}

// A running source checkout may still be serving dist/.
run(process.execPath, "node_modules/vite/bin/vite.js", "build", "--logLevel", "warn", "--outDir", path.join(work, "dist"));
rmSync(image, { recursive: true, force: true });
mkdirSync(path.join(contents, "MacOS"), { recursive: true });
copyFileSync(binary, path.join(contents, "MacOS/Launchpad"));
await node();
icon();
dependencies();
for (const dir of ["server", "templates", "skills", "library", "desktop", "dist"]) {
  const source = path.join(dir === "dist" ? work : root, dir);
  cpSync(source, path.join(app, dir), { recursive: true, filter: (f) => {
    const rel = path.relative(source, f);
    if (dir === "desktop") return !rel || rel.endsWith(".mjs");
    return !/^(node_modules|\.next|\.data|\.git|\.DS_Store|\.env(?!\.example$).*)$|\.map$/.test(path.basename(f));
  } });
}
writeFileSync(path.join(app, "package.json"), JSON.stringify({ ...pkg, version }, null, 2));
const plist = {
  CFBundleIdentifier: "com.jpark9013.launchpad", CFBundleName: "Launchpad", CFBundleDisplayName: "Launchpad", CFBundleExecutable: "Launchpad",
  CFBundlePackageType: "APPL", CFBundleIconFile: "icon.icns", CFBundleVersion: version, CFBundleShortVersionString: version,
  LSMinimumSystemVersion: "13.5", LSApplicationCategoryType: "public.app-category.developer-tools",
  NSHighResolutionCapable: true, NSAppleEventsUsageDescription: "Launchpad uses this to show the folder picker.",
  NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
};
const file = path.join(contents, "Info.plist");
writeFileSync(file, JSON.stringify(plist));
run("/usr/bin/plutil", "-convert", "xml1", file);
run("/usr/bin/codesign", "--force", "--sign", "-", path.join(resources, "node/bin/node"));
run("/usr/bin/codesign", "--force", "--sign", "-", path.dirname(contents));
run("/usr/bin/codesign", "--verify", "--deep", "--strict", path.dirname(contents));
if (!process.argv.includes("--dir")) {
  const link = path.join(image, "Applications");
  symlinkSync("/Applications", link);
  try {
    run("/usr/bin/hdiutil", "create", "-ov", "-volname", "Launchpad", "-format", "UDZO", "-srcfolder", image, path.join(release, `Launchpad-${version}-mac-arm64.dmg`));
  } finally {
    rmSync(link);
  }
}
