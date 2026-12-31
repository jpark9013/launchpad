// @ts-check
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fixture, manifest, packaged, release, version } from "./mac-test.mjs";

/** Upgrade a disposable copy only. Pass the installed .app to also exercise the old Electron updater. */
const name = `Launchpad-${version}-mac-arm64.dmg`;
const dmg = path.join(release, name);
const bytes = readFileSync(dmg);
const asset = { id: 1, name, size: bytes.length, digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}` };
const t = fixture();
const target = path.join(t.dir, "Launchpad.app");
execFileSync("/usr/bin/ditto", [process.argv[2] ?? packaged, target]);
const pkg = JSON.parse(readFileSync(manifest(target), "utf8"));
if (!process.argv[2]) {
  pkg.version = "0.0.0";
  writeFileSync(manifest(target), JSON.stringify(pkg));
  execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", target]);
}
assert.notEqual(pkg.version, version, "Pass a copy older than the test DMG.");
writeFileSync(t.gh, `import { copyFileSync } from "node:fs";
const a = process.argv.slice(2);
if (a[1] === "user") console.log("tester");
else if (/releases/.test(a[1])) console.log(${JSON.stringify(JSON.stringify([{ tag_name: `v${version}`, html_url: "https://github.com/x", draft: false, prerelease: false, assets: [asset] }]))});
else if (a[1] === "download") copyFileSync(${JSON.stringify(dmg)}, a[a.indexOf("--dir") + 1] + "/" + ${JSON.stringify(name)});
else process.exit(1);`);

const child = t.start(target);
try {
  await t.until(async () => (await t.call("/api/version")).version === pkg.version);
  const id = await t.save();
  await t.until(async () => {
    const { update } = await t.call("/api/version");
    if (update.problem) throw new Error(update.problem);
    return update.stage === "ready";
  }, "the update wasn't offered", 120);
  assert.equal((await t.call("/api/update", "POST")).queued, false);
  await t.until(() => child.exitCode === 0, "old app didn't quit", 30);
  await t.until(async () => (await t.call("/api/version")).version === version, "new app didn't reopen", 90);
  assert.equal(JSON.parse(readFileSync(manifest(target), "utf8")).version, version);
  for (const left of [".new", ".old"]) assert.ok(!existsSync(target + left), `${left} was left behind`);
  await t.checkKey(id);
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", target]);
  console.log(`Launchpad ${pkg.version} updated to ${version}, reopened and decrypted the test key.`);
} finally {
  await t.close(child);
}
