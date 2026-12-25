import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { APP_DIR, DATA_DIR } from "./config.ts";
import { AI_FILES } from "./guardrail.ts";
import { nearestRegion } from "./deploy/recipe.ts";
import { cloneDir } from "./platform.ts";
import { runSandboxed } from "./sandbox.ts";
import type { Plan } from "./triage.ts";
import type { Repo } from "./types.ts";

const TEMPLATES = path.join(APP_DIR, "templates");
/** These values land inside string literals and JSX, so keep only harmless characters. */
const plain = (s: string, max: number) => s.replace(/["`\\{}<>\n\r]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export function writeTemplate(dir: string, plan: Pick<Plan, "name" | "slug" | "description" | "backend" | "kind">) {
  mkdirSync(path.dirname(dir), { recursive: true });
  mkdirSync(dir, { recursive: false });
  cpSync(path.join(TEMPLATES, plan.kind === "service" ? "service" : "base"), dir, { recursive: true, filter: (p) => !/[\\/](node_modules|\.next|\.data)([\\/]|$)/.test(path.relative(TEMPLATES, p)) });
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

/** The gate and the AI sign-in are not the model's to edit. Apps made before the sign-in existed get it here. */
export function restoreGate(dir: string, repo: Pick<Repo, "template" | "name">) {
  const from = path.join(TEMPLATES, repo.template === "service" ? "service" : "base");
  cpSync(path.join(from, "scripts/check.mjs"), path.join(dir, "scripts/check.mjs"));
  if (repo.template === "service") return;
  for (const f of AI_FILES) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), readFileSync(path.join(from, f), "utf8").replace("__APP_NAME__", plain(repo.name, 40) || "App"));
  }
  const button = path.join(dir, "components/ai-connect.tsx");
  if (!existsSync(button)) {
    mkdirSync(path.dirname(button), { recursive: true });
    cpSync(path.join(from, "components/ai-connect.tsx"), button);
  }
  const config = path.join(dir, "next.config.ts");
  if (existsSync(config)) replaceIn(config, /"frame-ancestors 'none'"/, `"frame-ancestors 'self' http://127.0.0.1:*"`);
}
