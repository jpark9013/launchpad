// @ts-check
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fixture, packaged, resources, root, version } from "./mac-test.mjs";

/** Test the actual package over HTTP and let its own WebKit window report a few things only it can check. */
const list = (/** @type {string} */ dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.relative(dir, path.join(f.parentPath, f.name))).filter((f) => !/node_modules|\.next|\.data|\.DS_Store|\.map$/.test(f)).sort();
for (const part of ["server", "templates", "library", "skills", "dist"]) {
  assert.deepEqual(list(path.join(resources, "app", part)), list(path.join(root, part === "dist" ? "release/work/dist" : part)), `${part} was packaged incompletely`);
}
assert.equal(readdirSync(resources, { recursive: true }).some((f) => String(f).endsWith(".map")), false);
execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", packaged]);
execFileSync(path.join(resources, "node/bin/node"), [path.join(resources, "node/lib/node_modules/npm/bin/npm-cli.js"), "--version"]);

const t = fixture();
const dist = path.join(t.dir, "dist");
cpSync(path.join(resources, "app/dist"), dist, { recursive: true });
let result = "";
const preview = createServer((req, res) => {
  if (req.url === "/preview") {
    res.setHeader("content-type", "text/html");
    res.end(`<script>
      (async () => {
        try { await webkit.messageHandlers.launchpad.postMessage({action:"read"}); parent.postMessage("allowed", "*"); }
        catch { parent.postMessage("denied", "*"); }
      })();
    </script>`);
  } else {
    result = decodeURIComponent(req.url?.slice(1) ?? "");
    res.end();
  }
});
await new Promise((resolve) => preview.listen(0, "127.0.0.1", () => resolve(undefined)));
const host = `http://127.0.0.1:${/** @type {import("node:net").AddressInfo} */(preview.address()).port}`;
// In a disposable copy only. The isolated profile also gives this window a private pasteboard.
appendFileSync(path.join(dist, "appearance.js"), `
window.addEventListener("load", async () => {
  const preview = document.createElement("iframe");
  document.body.append(preview);
  const report = text => preview.src = "${host}/" + encodeURIComponent(text);
  try {
    if (typeof require !== "undefined" || typeof process !== "undefined") throw Error("Page has Node access");
    const bridge = webkit.messageHandlers.launchpad;
    await bridge.postMessage({ action: "copy", text: "sample" });
    if (await bridge.postMessage({ action: "read" }) !== "sample") throw Error("Clipboard failed");
    if (!["granted","denied","default"].includes(await bridge.postMessage({ action: "permission" }))) throw Error("Notification status failed");
    for (let n = 0; n < 100 && !document.querySelector('nav a[href="#/new"]'); n++) await new Promise(r => setTimeout(r, 200));
    if (!document.querySelector('nav a[href="#/new"]')) throw Error("Home screen missing");
    addEventListener("message", e => { if (e.origin === "${host}") report(e.data); });
    preview.src = "${host}/preview";
  } catch(e) { report(String(e)); }
});`);
const child = t.start(packaged, { LAUNCHPAD_DIST: dist });
try {
  await t.until(async () => (await t.call("/api/version")).version === version);
  assert.equal((await fetch(t.origin)).status, 401);
  await t.until(async () => !(await t.call("/api/connections")).checking);
  assert.equal((await t.call("/api/connections")).sandbox, null);
  await t.until(() => Boolean(result), "WebKit didn't report the preview result", 35);
  assert.equal(result, "denied", "the preview reached the clipboard or the main page failed");
  await t.checkKey(await t.save());
  const second = t.start(packaged);
  await t.until(() => second.exitCode === 0, "the second launch didn't focus the existing window", 10);
  assert.equal(child.exitCode, null);
} finally {
  preview.close();
  await t.close(child);
}
assert.equal(child.exitCode, 0);
console.log(`Launchpad ${version} passed signature, WebKit, clipboard, notification status, preview isolation, sandbox, vault and shutdown checks.`);
