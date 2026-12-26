// @ts-check
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";

/** Installs an older copy, has it update itself from the installer just built, and checks the new one opens by itself. */
const root = path.resolve(import.meta.dirname, "..");
const MAC = process.platform === "darwin", WINDOWS = process.platform === "win32";
const release = path.join(root, "release");
const run = (/** @type {string} */ f, /** @type {string[]} */ ...a) => execFileSync(f, a, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
/** What macOS makes of an app's signature. */
const signed = (/** @type {string} */ app) => `${app}: ${spawnSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", "--verbose=4", app], { encoding: "utf8" }).stderr.split("\n").filter((l) => !/^--(prepared|validated)/.test(l)).join("\n")}`;

for (const [kind, ext] of MAC ? [["mac", ".dmg"]] : WINDOWS ? [["windows", ".exe"]] : [["appimage", ".AppImage"], ["deb", ".deb"]]) {
  const installer = path.join(release, /** @type {string} */ (readdirSync(release).find((f) => f.startsWith("Launchpad-") && f.endsWith(ext))));
  const version = /** @type {RegExpExecArray} */ (/-(\d+\.\d+\.\d+)-/.exec(path.basename(installer)))[1];
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "launchpad-update-")));

  let exe = "", files = "", target = "";
  if (kind === "mac") {
    target = path.join(process.argv[2] ?? dir, "Launchpad.app"); // a folder can be given, such as a new one in /Applications
    run("/usr/bin/ditto", path.join(release, "mac-arm64/Launchpad.app"), target);
    [exe, files] = [path.join(target, "Contents/MacOS/Launchpad"), path.join(target, "Contents/Resources/app")];
  } else if (kind === "windows") {
    run(installer, "/S");
    const programs = path.join(/** @type {string} */ (process.env.LOCALAPPDATA), "Programs");
    target = path.join(programs, /** @type {string} */ (readdirSync(programs).find((f) => /^launchpad$/i.test(f))));
    [exe, files] = [path.join(target, "Launchpad.exe"), path.join(target, "resources/app")];
  } else if (kind === "deb") {
    run("sudo", "apt-get", "install", "-y", installer);
    [exe, files] = ["/opt/Launchpad/launchpad", "/opt/Launchpad/resources/app"];
    run("sudo", "chmod", "a+w", path.join(files, "package.json"));
  } else {
    // Stands for an older AppImage: the file that gets replaced, and its contents running.
    cpSync(path.join(release, "linux-unpacked"), path.join(dir, "old"), { recursive: true });
    [exe, files, target] = [path.join(dir, "old/launchpad"), path.join(dir, "old/resources/app"), path.join(dir, "Launchpad.AppImage")];
    writeFileSync(target, "old", { mode: 0o755 });
  }
  const manifest = path.join(files, "package.json");
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, "utf8")), version: "0.0.0" }));

  const asset = { id: 1, name: path.basename(installer), size: readFileSync(installer).length, digest: `sha256:${createHash("sha256").update(readFileSync(installer)).digest("hex")}` };
  const gh = path.join(dir, "gh.mjs");
  writeFileSync(gh, `import { copyFileSync } from "node:fs";
const a = process.argv.slice(2);
if (a[1] === "user") console.log("tester");
else if (/releases/.test(a[1])) console.log(${JSON.stringify(JSON.stringify([{ tag_name: `v${version}`, html_url: "https://github.com/x", draft: false, prerelease: false, assets: [asset] }]))});
else if (a[1] === "download") copyFileSync(${JSON.stringify(installer)}, a[a.indexOf("--dir") + 1] + "/" + ${JSON.stringify(asset.name)});
else process.exit(1);`);

  const port = 20_000 + Math.floor(Math.random() * 20_000);
  /** @type {Record<string, string>} */
  const env = { .../** @type {Record<string, string>} */ (process.env), LAUNCHPAD_DATA: path.join(dir, "data"), LAUNCHPAD_USER_DATA: path.join(dir, "user"), LAUNCHPAD_PORT: String(port), LAUNCHPAD_NO_CHATGPT: "1", LAUNCHPAD_GH: gh };
  if (!WINDOWS) env.LAUNCHPAD_MASTER_KEY = "ab".repeat(32);
  if (kind === "appimage") Object.assign(env, { APPIMAGE: target, APPIMAGE_EXTRACT_AND_RUN: "1" });
  if (kind === "deb") {
    // Nobody is there to type a password.
    mkdirSync(path.join(dir, "bin"));
    writeFileSync(path.join(dir, "bin/pkexec"), '#!/bin/sh\nexec sudo "$@"\n', { mode: 0o755 });
    env.PATH = `${path.join(dir, "bin")}:${env.PATH}`;
  }
  const app = await _electron.launch({ executablePath: exe, args: process.platform === "linux" ? ["--no-sandbox"] : [], env, timeout: 90_000 });
  const page = await app.firstWindow();
  // A build machine scans every file of a fresh install the first time it runs.
  const began = Date.now();
  const took = page.evaluate(() => Promise.all(["/api/version", "/api/state", "/api/connections"].map(async (u) => {
    const at = Date.now();
    const { status } = await fetch(u);
    return `${u} ${status} in ${Date.now() - at} ms`;
  }))).catch(String);
  await page.getByText("Version 0.0.0").waitFor({ timeout: 240_000 }).catch(async (e) => {
    throw new Error(`${kind}: the old version's page didn't load. It says: ${await page.evaluate(() => document.body.innerText.slice(0, 500)).catch(String)}. ${await Promise.race([took, new Promise((r) => setTimeout(() => r("The requests are still open."), 1000))])}`, { cause: e });
  });
  console.log(`${kind}: the old version loaded after ${Math.round((Date.now() - began) / 1000)} s. ${await took}`);
  const button = page.getByRole("button", { name: "Restart to update" });
  await button.waitFor({ timeout: 120_000 }).catch(async (e) => {
    throw new Error(`${kind}: no update was offered. Launchpad says: ${await page.evaluate(() => fetch("/api/version").then((r) => r.text())).catch(String)}${MAC ? `\n${signed(path.join(dir, "data/updates", version, "Launchpad.app"))}\n${signed(path.join(release, "mac-arm64/Launchpad.app"))}` : ""}`, { cause: e });
  });
  const closed = new Promise((r) => app.process().once("exit", r));
  const pid = app.process().pid;
  await button.click();
  await closed;

  // Windows opens it as the person would, on the usual data; the others keep these settings.
  const [data, at] = WINDOWS ? [path.join(homedir(), ".launchpad"), 4321] : [path.join(dir, "data"), port];
  let now = "";
  for (let i = 0; i < 180 && now !== version; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const token = existsSync(path.join(data, "session-token")) ? readFileSync(path.join(data, "session-token"), "utf8").trim() : "";
    now = await fetch(`http://127.0.0.1:${at}/api/version`, { headers: { cookie: `launchpad=${token}` } }).then((r) => r.json()).then((v) => v.version, () => "");
  }
  assert.equal(now, version, `${kind}: the new version didn't open by itself`);
  assert.throws(() => process.kill(/** @type {number} */ (pid), 0), `${kind}: the old one is still running`);
  if (target && !WINDOWS) for (const left of [".new", ".old"]) assert.ok(!existsSync(target + left), `${kind}: ${left} was left behind`);
  // Only the copy this test started: found by its own folder.
  if (WINDOWS) try { run("taskkill", "/F", "/T", "/IM", "Launchpad.exe"); } catch { /* some end with their parent before their turn */ }
  else {
    const ours = run("ps", "-axo", "pid=,command=").split("\n").filter((l) => l.includes(kind === "mac" ? exe : "--no-sandbox") && !l.includes("--type=") && !l.includes("smoke-update"));
    for (const l of ours) try { process.kill(Number(l.trim().split(" ")[0]), "SIGTERM"); } catch { /* gone with its parent */ }
    await new Promise((r) => setTimeout(r, 4000));
  }
  console.log(`${kind}: 0.0.0 updated itself to ${version} and opened again.`);
}
