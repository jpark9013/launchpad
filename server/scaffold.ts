import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { APP_DIR, DATA_DIR } from "./config.ts";
import { AI_BUTTON, AI_FILES, aiParts } from "./guardrail.ts";
import { nearestRegion } from "./deploy/recipe.ts";
import { cloneDir } from "./platform.ts";
import { runSandboxed } from "./sandbox.ts";
import type { Plan } from "./triage.ts";
import type { Setup, Repo } from "./types.ts";

const PLAYTEST = "Build test/difficulty.mjs for the real game. Export levels (array of { id, tier } covering every difficulty, including hard, with tiers easy, normal or hard) and play(level, profile, seed) returning a boolean win on the first attempt. Import the actual simulation with relative .ts paths. Vary input error and reaction time by seed and profile (idle, casual, regular, expert), keep default assists and a fixed tick budget. Never script a result or change physics. npm run check runs common/difficulty against it. Tune the game, then report the clear counts.";
const TEMPLATES = path.join(APP_DIR, "templates");
/** These values land inside string literals and JSX, so keep only harmless characters. */
const plain = (s: string, max: number) => s.replace(/["`\\{}<>\n\r]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export function writeTemplate(dir: string, plan: Pick<Plan, "name" | "slug" | "description" | "backend" | "kind">, setup: Setup & { playtest?: boolean } = {}) {
  mkdirSync(path.dirname(dir), { recursive: true });
  mkdirSync(dir, { recursive: false });
  const from = path.join(TEMPLATES, plan.kind === "service" ? "service" : "base");
  cpSync(from, dir, { recursive: true, filter: (p) => {
    const f = path.relative(from, p).split(path.sep).join("/");
    return !/(^|\/)(node_modules|\.next|\.data|app\/api\/ai)$/.test(f) && !AI_FILES.includes(f) && f !== AI_BUTTON;
  } });
  renameSync(path.join(dir, "gitignore"), path.join(dir, ".gitignore"));
  if (plan.backend) {
    const over = path.join(TEMPLATES, "fullstack");
    cpSync(over, dir, { recursive: true, filter: (p) => !/(package\.patch\.json|AGENTS\.append\.md|[\\/]node_modules)$/.test(p) });
    const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
    const patch = JSON.parse(readFileSync(path.join(over, "package.patch.json"), "utf8"));
    for (const k of Object.keys(patch)) pkg[k] = { ...pkg[k], ...patch[k] };
    writeFileSync(path.join(dir, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
    writeFileSync(path.join(dir, "AGENTS.md"), readFileSync(path.join(dir, "AGENTS.md"), "utf8") + readFileSync(path.join(over, "AGENTS.append.md"), "utf8"));
  }
  if (setup.playtest) {
    cpSync(path.join(APP_DIR, "library/difficulty"), path.join(dir, "common/difficulty"), { recursive: true });
    const guide = path.join(dir, "AGENTS.md");
    writeFileSync(guide, readFileSync(guide, "utf8") + "\n" + PLAYTEST + "\n");
  }
  if (plan.backend && setup.visitorAi) {
    cpSync(path.join(TEMPLATES, "personal-ai"), dir, { recursive: true });
    replaceIn(path.join(dir, "app/page.tsx"), /assistant=\{false\}/, "assistant");
    restoreGate(dir, { template: "fullstack", name: plan.name }, ["app/assistant/page.tsx"]);
  }
  const values: Record<string, string> = { __APP_NAME__: plain(plan.name, 40) || "App", __APP_SLUG__: plan.slug, __APP_DESCRIPTION__: plain(plan.description, 200) };
  if (plan.kind === "service") replaceIn(path.join(dir, "fly.toml"), /__REGION__/g, nearestRegion());
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile() || e.name === "package-lock.json") continue;
    const file = path.join(e.parentPath, e.name);
    const before = readFileSync(file, "utf8");
    const after = before.replace(/__APP_(NAME|SLUG|DESCRIPTION)__/g, (m) => values[m]);
    if (after !== before) writeFileSync(file, after);
  }
}

/** First app installs from npm; later ones clone that install (copy-on-write, about a second). */
export async function installTemplate(repoId: string, dir: string, signal: AbortSignal, onOutput: (s: string) => void) {
  const key = createHash("sha256").update(readFileSync(path.join(dir, "package-lock.json"))).digest("hex").slice(0, 16);
  const cached = path.join(DATA_DIR, "installs", key);
  if (existsSync(cached)) {
    cloneDir(cached, path.join(dir, "node_modules"));
    return;
  }
  const r = await runSandboxed({ repoId, repoPath: dir, command: "npm ci --prefer-offline", signal, onOutput, timeoutMs: 300_000 });
  signal.throwIfAborted();
  if (r.code !== 0) throw new Error(`Installing packages failed:\n${r.output.slice(-1500)}`);
  // Saved before any model has touched the folder.
  const partial = `${cached}.${process.pid}`;
  mkdirSync(path.dirname(cached), { recursive: true });
  cloneDir(path.join(dir, "node_modules"), partial);
  if (existsSync(cached)) rmSync(partial, { recursive: true, force: true });
  else renameSync(partial, cached);
}

const replaceIn = (file: string, what: RegExp, value: string) => writeFileSync(file, readFileSync(file, "utf8").replace(what, value));

function managed(dir: string, file: string) {
  let dest = dir;
  for (const part of file.split("/")) {
    dest = path.join(dest, part);
    if (lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`Remove the link in ${file} before checking the app.`);
  }
  return dest;
}

/** Install only what the app imports. The protected server files always come from Launchpad. */
export function restoreGate(dir: string, repo: Pick<Repo, "template" | "name" | "playtest">, files: string[]) {
  const from = path.join(TEMPLATES, repo.template === "service" ? "service" : "base");
  cpSync(path.join(from, "scripts/check.mjs"), managed(dir, "scripts/check.mjs"));
  if (repo.template === "service") return;
  if (repo.playtest && (!files.includes("test/difficulty.mjs") || !files.includes("common/difficulty/index.ts"))) return PLAYTEST;
  const { ai, button, loginOnly } = aiParts(dir, files);
  if (loginOnly) return "Remove the AI sign-in and its imports. This app doesn't use ai() or aiText(). If lib/ai.ts holds code of its own, such as a computer opponent, move it to another file.";
  for (const f of [...AI_FILES, AI_BUTTON]) {
    const dest = managed(dir, f);
    if (f === AI_BUTTON ? button : ai) {
      if (f === AI_BUTTON && existsSync(dest)) continue; // may have been restyled
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, readFileSync(path.join(from, f), "utf8").replace("__APP_NAME__", plain(repo.name, 40) || "App"));
    } else if (existsSync(dest)) {
      // Recognize older helpers by their sign-in code. A provider name in a comment isn't enough.
      const source = readFileSync(dest, "utf8");
      if (/openrouter\.ai\/(?:api|auth)|chatgpt\.tokens\.use\.direct|process\.env\.AI_COOKIE_SECRET|\/api\/ai\/connect/.test(source)) rmSync(dest);
      else if (f !== AI_BUTTON) return `Move custom code out of ${f}. Launchpad reserves that file for visitor AI sign-in.`;
    }
  }
  const config = managed(dir, "next.config.ts");
  if (existsSync(config)) replaceIn(config, /"frame-ancestors 'none'"/, `"frame-ancestors 'self' http://127.0.0.1:*"`);
}
