// @ts-check
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { app, BrowserWindow, dialog, Menu, safeStorage, session, shell } from "electron";
import { findRunning, stopRunning } from "./running.mjs";
import { install, installation } from "./update.mjs";

/**
 * The desktop shell. It starts the same server that `npm start` runs, using the Node that ships
 * inside the app, and shows it in a window. The page gets no Electron or Node access at all.
 */
const ROOT = path.resolve(import.meta.dirname, "..");
const DATA = path.resolve(process.env.LAUNCHPAD_DATA ?? path.join(homedir(), ".launchpad"));
const FIRST_PORT = Number(process.env.LAUNCHPAD_PORT ?? 4321);
const WINDOWS = process.platform === "win32";

/** @type {BrowserWindow | undefined} */ let window;
/** @type {import("node:child_process").ChildProcess | undefined} */ let server;
let origin = "";
let quitting = false;
/** A downloaded update, and whether the person asked for it now or it can wait until they quit. */
/** @type {import("./update.mjs").Ready | null} */ let update = null;
let reopen = false;
const installed = app.isPackaged ? installation() : null;
let log = "";

if (process.env.LAUNCHPAD_USER_DATA) app.setPath("userData", process.env.LAUNCHPAD_USER_DATA);
if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(start).catch(fail);

app.on("second-instance", show);
app.on("activate", show);
app.on("window-all-closed", () => app.quit());
app.on("before-quit", (e) => {
  if (quitting) return;
  e.preventDefault();
  void leave();
});

function show() {
  if (!origin) return;
  if (!window) return open();
  if (window.isMinimized()) window.restore();
  window.focus();
}

async function start() {
  menu();
  const link = (await share()) ?? (await launch());
  origin = new URL(link).origin;
  // The page may use the clipboard for keys and codes, say when something is done, and nothing else.
  const allowed = new Set(["clipboard-read", "clipboard-sanitized-write", "notifications"]);
  const ours = (/** @type {string | undefined} */ url) => Boolean(url) && URL.canParse(/** @type {string} */ (url)) && new URL(/** @type {string} */ (url)).origin === origin;
  // By who is asking, not by window: an app shown in the preview gets none of this.
  session.defaultSession.setPermissionRequestHandler((_, permission, done, details) => done(allowed.has(permission) && ours(details.requestingUrl)));
  session.defaultSession.setPermissionCheckHandler((_, permission, from) => allowed.has(permission) && ours(from));
  // Screens kept from an older version would talk to this one in its old ways.
  await session.defaultSession.clearCache();
  open(link);
}

/**
 * Launchpad may already be running from a terminal. Two servers on one database would clash, so
 * the same version is shared. Another version would show its own, different screens in this window.
 */
async function share() {
  const running = await findRunning(DATA, FIRST_PORT);
  if (!running || running.version === app.getVersion()) return running?.link;
  const { response } = await dialog.showMessageBox({
    type: "question",
    message: "Another version of Launchpad is already running",
    detail: `It was started from a terminal${running.version ? ` and is version ${running.version}` : " and is an older version"}. This is ${app.getVersion()}. Close the other one to use this one; your projects and settings stay.${running.working ? `\n\nIt's working on ${running.working === 1 ? "a request" : `${running.working} requests`}, which would stop. The files changed so far are kept.` : ""}`,
    buttons: [`Close it and open ${app.getVersion()}`, "Show the other one", "Quit"], defaultId: running.working ? 1 : 0, cancelId: 2,
  });
  if (response === 1) return running.link;
  if (response === 2) return app.exit(0), new Promise(() => {});
  await stopRunning(running);
}

function open(link = origin) {
  const w = new BrowserWindow({
    width: 1280, height: 860, minWidth: 380, minHeight: 480, title: "Launchpad", autoHideMenuBar: true, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: true },
  });
  window = w;
  const outside = (/** @type {string} */ url) => {
    if (/^https?:\/\//.test(url) && new URL(url).origin !== origin) void shell.openExternal(url);
  };
  w.webContents.setWindowOpenHandler(({ url }) => (outside(url), { action: "deny" }));
  w.webContents.on("will-navigate", (e, url) => {
    if (new URL(url).origin === origin) return;
    e.preventDefault();
    outside(url);
  });
  w.once("ready-to-show", () => w.show());
  w.on("closed", () => (window = undefined));
  void w.loadURL(link);
}

const free = (/** @type {number} */ port) =>
  new Promise((resolve) => {
    const s = createServer().once("error", () => resolve(false)).listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
  });

async function launch() {
  let port = FIRST_PORT;
  while (!(await free(port))) if (++port > FIRST_PORT + 20) throw new Error(`Ports ${FIRST_PORT} to ${port} are all in use.`);
  const node = app.isPackaged ? path.join(process.resourcesPath, "node", WINDOWS ? "node.exe" : "bin/node") : (process.env.LAUNCHPAD_NODE ?? "node");
  const key = process.env.LAUNCHPAD_MASTER_KEY || process.platform === "darwin" ? null : masterKey();
  const child = spawn(node, ["--disable-warning=ExperimentalWarning", path.join(ROOT, "server/index.ts")], {
    cwd: ROOT, windowsHide: true, stdio: ["pipe", "pipe", "pipe", "ipc"],
    env: { ...process.env, LAUNCHPAD_DATA: DATA, LAUNCHPAD_PORT: String(port), LAUNCHPAD_NO_OPEN: "1", LAUNCHPAD_DESKTOP: "1", ...(installed ? { LAUNCHPAD_INSTALLED: JSON.stringify(installed) } : {}), ...(key ? { LAUNCHPAD_KEY_STDIN: "1" } : {}) },
  });
  server = child;
  child.stdin?.end(key ?? "");
  child.on("message", (/** @type {{ ready?: import("./update.mjs").Ready | null, install?: import("./update.mjs").Ready, badge?: number }} */ m) => {
    if (m.badge !== undefined) app.setBadgeCount(m.badge);
    if ("ready" in m) update = m.ready ?? null;
    if (!m.install) return;
    [update, reopen] = [m.install, true];
    void leave();
  });
  return new Promise((/** @type {(link: string) => void} */ resolve, reject) => {
    const read = (/** @type {Buffer} */ d) => {
      log = (log + d).slice(-8000);
      const link = /http:\/\/127\.0\.0\.1:\d+\/\?k=[0-9a-f]+/.exec(log)?.[0];
      if (link) resolve(link);
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.on("error", reject);
    child.on("exit", (code) => {
      server = undefined;
      const e = new Error(`Launchpad's server stopped (${code ?? "killed"}).\n\n${log.replace(/k=[0-9a-f]+/g, "k=…").trim().slice(-1200)}`);
      reject(e);
      if (origin && !quitting) fail(e);
    });
    setTimeout(() => reject(new Error("Launchpad's server took too long to start.")), 60_000).unref();
  });
}

/** Windows and Linux: the vault's key, encrypted by the system's own credential store. macOS uses the Keychain directly. */
function masterKey() {
  if (!safeStorage.isEncryptionAvailable() || (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")) {
    throw new Error("Launchpad keeps your keys encrypted with this computer's password store, and none is running. On Linux, install and unlock GNOME Keyring or KWallet, then open Launchpad again.");
  }
  const file = path.join(DATA, "master-key");
  if (existsSync(file)) return safeStorage.decryptString(readFileSync(file));
  const key = randomBytes(32).toString("hex");
  mkdirSync(DATA, { recursive: true, mode: 0o700 });
  writeFileSync(file, safeStorage.encryptString(key), { mode: 0o600, flag: "wx" });
  return key;
}

async function leave() {
  const child = server;
  if (child && origin) {
    const token = readFileSync(path.join(DATA, "session-token"), "utf8").trim();
    const state = await fetch(`${origin}/api/state`, { headers: { cookie: `launchpad=${token}` }, signal: AbortSignal.timeout(3000) }).then((r) => r.json(), () => null);
    const working = /** @type {{state: string}[]} */ (state?.runs ?? []).filter((r) => r.state === "running").length;
    if (working) {
      const { response } = await dialog.showMessageBox({ type: "warning", message: working === 1 ? "A run is still going." : `${working} runs are still going.`, detail: `${reopen ? "Restarting to update" : "Quitting"} interrupts it. What you asked for carries on when Launchpad opens again, from the files as they are now.`, buttons: ["Keep working", reopen ? "Update anyway" : "Quit anyway"], defaultId: 0, cancelId: 0 });
      if (response === 0) return (reopen = false), child.send({ updateProblem: "" }), show();
    }
  }
  // The .deb asks for a password, which nobody expects from quitting.
  const deb = installed?.kind === "deb";
  if (update && installed && deb && reopen) {
    try {
      await install(installed, update, DATA);
    } catch (e) {
      return (reopen = false), child?.send({ updateProblem: e instanceof Error ? e.message : String(e) }), show();
    }
  }
  quitting = true;
  if (child?.connected) {
    // The server stops its runs first, then exits. It does the same if this app crashes.
    child.send("quit");
    await Promise.race([new Promise((r) => child.once("exit", r)), new Promise((r) => setTimeout(r, 8000))]);
  }
  child?.kill();
  if (update && installed && !deb) await install(installed, update, DATA, reopen).catch((e) => console.error("Updating failed:", e));
  app.quit();
}

function fail(/** @type {unknown} */ e) {
  if (quitting) return;
  quitting = true;
  dialog.showErrorBox("Launchpad couldn't keep running", e instanceof Error ? e.message : String(e));
  server?.kill();
  app.exit(1);
}

/** A newer one shows up in the window, which is also where it's installed from. */
async function lookForUpdate() {
  if (!origin) return;
  show();
  const token = readFileSync(path.join(DATA, "session-token"), "utf8").trim();
  /** @type {{ version: string, update: { stage: string, problem?: string } }} */
  const { version, update: u } = await fetch(`${origin}/api/update/check`, { method: "POST", headers: { cookie: `launchpad=${token}`, "x-launchpad": "1" }, signal: AbortSignal.timeout(30_000) }).then((r) => r.json()).then((j) => (j.error ? Promise.reject(new Error(j.error)) : j)).catch((e) => ({ version: "", update: { stage: "problem", problem: e.message } }));
  if (u.stage === "none") await dialog.showMessageBox({ message: `Launchpad ${version} is the newest version.` });
  else if (u.stage === "problem") await dialog.showMessageBox({ type: "warning", message: "Couldn't check for updates", detail: u.problem });
}

function menu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === "darwin" ? [{ label: "Launchpad", submenu: /** @type {import("electron").MenuItemConstructorOptions[]} */ ([
      { role: "about" }, { label: "Check for Updates…", click: () => void lookForUpdate() }, { type: "separator" }, { role: "services" }, { type: "separator" },
      { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" },
    ]) }] : []),
    { role: "fileMenu" }, { role: "editMenu" },
    { label: "View", submenu: [{ role: "reload" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }] },
    { role: "windowMenu" },
  ]));
}
