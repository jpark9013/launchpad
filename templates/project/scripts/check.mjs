// The gate every change passes before it's saved. What a project like this runs in usually isn't
// here, so this checks all that can be checked without it, and says what couldn't be.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const wrong = [];
const unseen = new Set();
const SKIP = /^(node_modules|\.git|\.godot|\.venv|venv|__pycache__|Library|Temp|Logs|Binaries|Intermediate|DerivedDataCache|Saved|vendor|third_party|addons|common|\.launchpad-files)$/;
const BUILT = /^(dist|build|out|\.output)\//;
const files = [];
(function walk(dir) {
  for (const e of readdirSync(dir || ".", { withFileTypes: true })) {
    const f = path.posix.join(dir, e.name);
    if (e.isDirectory() && !SKIP.test(e.name)) walk(f);
    else if (e.isFile()) files.push(f);
  }
})("");
const own = files.filter((f) => !BUILT.test(f));
const read = (f) => readFileSync(f, "utf8");
const run = (cmd, args, ms = 120_000) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: ms, maxBuffer: 20_000_000, env: { ...process.env, LAUNCHPAD_CHECK: "1" }, shell: cmd === "npm" && process.platform === "win32" });
  return { missing: r.error?.code === "ENOENT", late: r.error?.code === "ETIMEDOUT", ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
};
/** The first of these that's on this computer. */
const found = (...names) => names.filter(Boolean).find((n) => !run(n, ["--version"], 20_000).missing);
const json = (f) => {
  try {
    return JSON.parse(read(f).replace(/^\uFEFF/, ""));
  } catch (e) {
    wrong.push(`${f}: ${e.message}`);
  }
};

/* ---------- What people read first ---------- */

const readme = existsSync("README.md") ? read("README.md") : "";
if (/LAUNCHPAD_PLACEHOLDER/.test(readme)) wrong.push("README.md: Install or Use still holds the placeholder");
for (const h of ["Install", "Use"]) if (!new RegExp(`^## ${h}\\b.*\\n+(?!#)\\S`, "m").test(readme)) wrong.push(`README.md: nothing under a "## ${h}" heading`);
const code = own.filter((f) => !/^(README|AGENTS|CREDITS|LICENSE|CHANGELOG)|^scripts\/check\.mjs$|(^|\/)\.[^/]*$|^package(-lock)?\.json$/.test(f));
if (!code.length) wrong.push("There's nothing here yet besides the guide and the README");

/* ---------- Files that have to make sense by themselves ---------- */

// These may hold comments.
for (const f of own) if (f.endsWith(".json") && !/(^|\/)([tj]sconfig[^/]*|devcontainer|tasks|launch|settings|extensions|language-configuration)\.json$/.test(f)) json(f);
for (const f of own) {
  if (!/\.[cm]?js$/.test(f)) continue;
  const r = run(process.execPath, ["--check", f]);
  // JSX in a .js file is for the build to judge.
  if (!r.ok && !(existsSync("package.json") && /<[A-Za-z>]/.test(r.out.split("\n")[1] ?? ""))) wrong.push(`${f}: ${r.out.slice(0, 600)}`);
}
const ofKind = (re) => own.filter((f) => re.test(f));
const python = ofKind(/\.py$/);
const py = python.length ? found("python3", "python") : undefined;
if (py) {
  const r = run(py, ["-I", "-c", "import ast,sys\nbad=0\nfor f in sys.argv[1:]:\n  try: ast.parse(open(f,encoding='utf-8-sig').read(),f)\n  except SyntaxError as e: bad=1; print(f'{f}:{e.lineno}: {e.msg}')\nsys.exit(bad)", ...python]);
  if (!r.ok) wrong.push(r.out.slice(0, 2000));
} else if (python.length) unseen.add("Python isn't installed here, so the .py files weren't checked");
for (const f of process.platform === "win32" ? [] : ofKind(/\.(ba)?sh$/)) {
  const r = run("bash", ["-n", f]);
  if (!r.ok && !r.missing) wrong.push(`${f}: ${r.out.slice(0, 600)}`);
}
const powershell = ofKind(/\.psm?1$/);
if (powershell.length) {
  const shell = found("pwsh");
  for (const f of shell ? powershell : []) {
    const r = run(shell, ["-NoProfile", "-Command", `$e=$null; [void][Management.Automation.Language.Parser]::ParseFile((Resolve-Path -LiteralPath '${f.replace(/'/g, "''")}'),[ref]$null,[ref]$e); $e | % { $_.ToString() }; exit $e.Count`]);
    if (!r.ok) wrong.push(`${f}: ${r.out.slice(0, 600)}`);
  }
  if (!shell) unseen.add("PowerShell isn't installed here, so the .ps1 files weren't checked");
}

/* ---------- Packages, if it uses any ---------- */

const pkg = existsSync("package.json") ? json("package.json") : undefined;
const script = (name) => {
  if (!pkg?.scripts?.[name] || /no test specified/.test(pkg.scripts[name])) return false;
  console.log(`> npm run ${name}`);
  const r = run("npm", ["run", name, "--silent"], 300_000);
  if (!r.ok) wrong.push(`npm run ${name}${r.late ? " didn't end within five minutes" : ""}:\n${r.out.slice(-3000)}`);
  return true;
};
script("typecheck");
script("build");
if (!script("test") && own.some((f) => /\.test\.[cm]?[jt]s$/.test(f))) {
  const r = run(process.execPath, ["--test"], 300_000);
  if (!r.ok) wrong.push(`Tests:\n${r.out.slice(-3000)}`);
}
if (py && python.some((f) => /(^|\/)test_[^/]*\.py$/.test(f))) {
  const dir = path.dirname(python.find((f) => /(^|\/)test_[^/]*\.py$/.test(f)));
  const local = [".venv/bin/python", ".venv/Scripts/python.exe"].find((f) => existsSync(f)) ?? py;
  process.env.PYTHONPATH = [process.cwd(), process.env.PYTHONPATH].filter(Boolean).join(path.delimiter);
  const r = run(local, ["-B", "-m", "unittest", "discover", "-s", dir], 300_000);
  // Without the packages it needs there's nothing to learn from it.
  if (/ModuleNotFoundError/.test(r.out) && existsSync("requirements.txt") && local === py) unseen.add("The Python packages aren't installed here, so its tests didn't run");
  else if (!r.ok) wrong.push(`Python tests:\n${r.out.slice(-3000)}`);
}

/* ---------- A browser extension ---------- */

const now = [];
for (const d of ["dist", "build", "out", ".output"]) if (existsSync(d)) now.push(...readdirSync(d, { recursive: true }).map((f) => path.posix.join(d, String(f).split(path.sep).join("/"))));
const manifests = [...new Set([...own, ...now])].filter((f) => /(^|\/)manifest\.json$/.test(f) && /"manifest_version"/.test(read(f)));
// With a build, what's loaded is what it wrote. The source names files that don't exist yet.
const built = manifests.filter((f) => BUILT.test(f));
for (const f of pkg?.scripts?.build && built.length ? built : manifests) {
  const m = json(f);
  if (!m) continue;
  const at = path.posix.dirname(f);
  const say = (what) => wrong.push(`${f}: ${what}`);
  if (m.manifest_version !== 3) say("manifest_version has to be 3");
  if (!m.name || !m.description) say("name and description are required");
  if (!/^\d{1,5}(\.\d{1,5}){0,3}$/.test(m.version ?? "")) say("version has to be one to four numbers with dots");
  const pages = [m.action?.default_popup, m.options_page, m.options_ui?.page, m.side_panel?.default_path, m.sidebar_action?.default_panel, m.devtools_page, ...Object.values(m.chrome_url_overrides ?? {})];
  const icons = [m.icons, m.action?.default_icon].flatMap((i) => (typeof i === "string" ? [i] : Object.values(i ?? {})));
  const scripts = [m.background?.service_worker, ...(m.background?.scripts ?? []), ...(m.content_scripts ?? []).flatMap((c) => [...(c.js ?? []), ...(c.css ?? [])])];
  const shared = (m.web_accessible_resources ?? []).flatMap((w) => w.resources ?? []).filter((r) => !r.includes("*"));
  const there = (name, from = at) => existsSync(path.join(name.startsWith("/") ? at : from, name.split(/[?#]/)[0]));
  for (const name of new Set([...pages, ...icons, ...scripts, ...shared])) if (name && !there(name)) say(`${name} doesn't exist`);
  if (!icons.length) say("it has no icons");
  for (const page of new Set(pages.map((p) => p?.split(/[?#]/)[0]))) {
    if (!page || !there(page)) continue;
    const html = read(path.join(at, page)).replace(/<!--[\s\S]*?-->/g, "");
    const dir = path.posix.join(at, path.posix.dirname(page));
    if (/<script(?![^>]*\bsrc=)[^>]*>\s*\S/i.test(html)) say(`${page} has an inline script, which browsers refuse to run`);
    if (/\son\w+\s*=\s*["']/i.test(html)) say(`${page} has an onclick or similar attribute, which browsers refuse to run`);
    for (const [, name] of html.matchAll(/<(?:script|link|img)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)) {
      if (/^(https?:)?\/\//.test(name) && /<script/i.test(html.slice(html.lastIndexOf("<", html.indexOf(name)), html.indexOf(name)))) say(`${page} loads a script from the internet, which browsers refuse to run`);
      else if (!/^([a-z]+:|\/\/|#)/i.test(name) && !there(name, dir)) say(`${page} names ${name}, which doesn't exist`);
    }
  }
}

/* ---------- Programs that may not be here ---------- */

for (const f of own.filter((f) => /(^|\/)project\.godot$/.test(f))) {
  const godot = found(process.env.GODOT, "godot", "godot4", ...(process.platform === "darwin" ? ["/Applications/Godot.app/Contents/MacOS/Godot", "/Applications/Godot_mono.app/Contents/MacOS/Godot"] : []));
  if (!godot) {
    unseen.add("Godot isn't installed here, so the project wasn't opened");
    continue;
  }
  const dir = path.dirname(f);
  // Godot answers 0 even when a script doesn't parse, so what it says is what counts.
  const bad = (out) => [...new Set(out.split("\n").filter((l) => /SCRIPT ERROR|Parse Error|Compile Error|Failed (to load|loading)|Cannot open file|Can't load|No loader found|Identifier .* not (found|declared)/i.test(l)))];
  // Kept away from the person's own Godot settings, and somewhere it may write.
  const home = path.resolve(dir, ".godot/check");
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true });
  const probe = path.join(home, "probe.gd");
  writeFileSync(probe, `extends SceneTree
func _initialize() -> void:
	look("res://")
	quit()
func look(at: String) -> void:
	for d in DirAccess.get_directories_at(at):
		if not d.begins_with("."):
			look(at.path_join(d))
	for f in DirAccess.get_files_at(at):
		if f.get_extension() in ["gd", "tscn", "tres", "gdshader"] and load(at.path_join(f)) == null:
			printerr("Failed to load " + at.path_join(f))
`);
  const env = { HOME: home, XDG_DATA_HOME: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, APPDATA: home, LOCALAPPDATA: home };
  Object.assign(process.env, env);
  for (const [what, args, ms] of [["importing it", ["--import"], 300_000], ["loading its files", ["--script", probe], 180_000], ["playing it", ["--quit-after", "180"], 120_000]]) {
    console.log(`> Godot, ${what}`);
    const r = run(godot, ["--headless", "--path", dir, ...args], ms);
    const said = bad(r.out);
    if (r.late) wrong.push(`Godot, ${what}: it didn't end in time`);
    else if (said.length || (!r.ok && what !== "importing it")) wrong.push(`Godot, ${what}:\n${(said.length ? said.slice(0, 30).join("\n") : r.out.slice(-2000))}`);
    if (said.length || r.late) break;
  }
  rmSync(home, { recursive: true, force: true });
}
if (ofKind(/\.(m|mlx|slx)$/).length) unseen.add("MATLAB code isn't run by this check");
if (ofKind(/\.uproject$/).length) unseen.add("Unreal Engine isn't opened by this check");
if (own.some((f) => /(^|\/)ProjectSettings\/ProjectVersion\.txt$/.test(f))) unseen.add("Unity isn't opened by this check");
if (ofKind(/\.(applescript|ahk|vba|bas|lua|rb|r|jl)$/i).length) unseen.add("There's a script in a language this check can't read");

for (const u of unseen) console.log(`Not checked: ${u}.`);
if (wrong.length) {
  console.error(`\n${wrong.join("\n")}\n\nCHECK FAILED`);
  process.exit(1);
}
console.log("\nCHECK PASSED");
