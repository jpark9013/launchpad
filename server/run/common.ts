import { createHash, randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { holds, keptFor, type Kept } from "../agent/index.ts";
import { repos, runs, settings } from "../db.ts";
import * as fly from "../deploy/fly.ts";
import { recipe, type Recipe } from "../deploy/recipe.ts";
import { git } from "../git.ts";
import { systemFor } from "../prompts.ts";
import { limitNotes } from "../limits.ts";
import { choose, crews, shares, type Manual, type Task, type Warm } from "../router.ts";
import { settle, toTask, type Size } from "../triage.ts";
import type { Setup, Analysis, Choice, Fault, HostedService, Live, Mode, Note, Provider, Repo, Route, Run, Stage } from "../types.ts";
import { z } from "zod";

/** What every part of a run shares: what's going on now, and what a repo needs to be shipped. */
export const bus = new EventEmitter().setMaxListeners(0);
/** Wakes a run that's waiting, to look again at whether it still has to. */
export const nudges = new Map<string, () => void>();
export const active = new Map<string, { abort: AbortController; repoId: string | null }>();

export interface RunRequest extends Setup {
  thread?: string;
  mode: Run["mode"];
  repoId?: string;
  prompt: string;
  /** Ids of attachments. */
  files?: string[];
  /** Ask for a plan to approve instead of the work. */
  plan?: boolean;
  /** The run whose plan this carries out or revises. */
  follows?: string;
  priority?: Choice;
  /** How many agents. Leave out to have it decided. */
  agents?: number;
  cap?: number | null;
  manual?: Manual;
  /** Set when Launchpad started this by itself. */
  auto?: Run["auto"];
  /** It brings a game up to this version of Launchpad's engine and rules. */
  games?: number;
  /** The run that stopped part-way and is carried on here. */
  resumes?: string;
  /** Never wait for a better model. */
  weaker?: boolean;
  /** Work on whatever goes wrong while shipping, even with auto-debug off. */
  debug?: boolean;
  /** A live app that stopped working: what was seen, and whether a restart was tried already today. */
  outage?: { seen: string; again: boolean; faults?: Fault[] };
  /** Put this earlier version back online. */
  back?: Live;
  /** For the model only, such as the code that changed since the last review. */
  about?: string;
}

/** The most a fix nobody asked for may spend, in dollars. */
export const UNWATCHED = 1;
/** The most one review may spend, in dollars. */
export const LOOK = 0.5;

/** Every setting for a request, decided in one place: what to optimise for, which model, how hard it thinks, how many agents. */
export function staff(prompt: string, mode: Mode, size: Size, repoTokens: number, providers: Provider[], o: { choice: Choice; agents?: number; manual?: Manual; cap?: number; warm?: Warm }): { route: Route; task: Task } {
  const { priority, why } = settle(o.choice, prompt, mode, size);
  const task = toTask(mode === "ask" ? { ...size, size: Math.max(1, size.size - 1) } : size, repoTokens);
  const manual = o.manual && providers.includes(o.manual.provider) ? o.manual : undefined;
  // Auto stops short of the highest effort. It's for whoever asks for the best result, and for work that has failed.
  const top = o.choice === "quality";
  const base = choose(task, providers, priority, { cap: o.cap, manual, top, warm: o.warm });
  const max = o.agents ?? settings.get("maxAgents", 5);
  const options = crews(task, o.agents ?? size.parts, providers, priority, { cap: o.agents ? undefined : o.cap, max, manual, top, warm: o.warm });
  const best = o.agents ? options.at(-1) : options.toSorted((a, b) => a.score - b.score)[0];
  const agents = o.agents ?? best?.agents ?? 1;
  const [solo, pair] = [options[0], options.find((c) => c.agents === (agents > 1 ? agents : 2))];
  // With a team, the lead is the model that matters most, so that's the one shown.
  const lead = agents > 1 ? choose(shares(task, agents).lead, providers, priority, { cap: o.cap, manual, top }) : base;
  let reason: string;
  if (agents > 1) {
    const odds = `${Math.round((pair?.success ?? base.chosen.success) * 100)}% likely to finish in one go`;
    reason = o.agents
      ? `You asked for ${o.agents} agents. That's ${odds}, in about ${mins(pair?.minutes ?? solo.minutes)}.`
      : `This splits into about ${size.parts} independent parts, so ${agents} agents working side by side are ${odds}, in about ${mins(pair!.minutes)}. One agent would need about ${mins(solo.minutes)} at ${Math.round(solo.success * 100)}%.`;
    reason += ` ${lead.chosen.label} leads; each part gets the model that suits it.`;
  } else reason = `${base.reason} ${o.agents ? "You asked for a single agent." : pair ? "One agent is enough: splitting it up would add more work than it saves." : "It's one piece of work, so one agent does it."}`;
  const held = manual ? "" : limitNotes(providers);
  if (held) reason += ` ${held}`;
  return { task, route: { ...base, chosen: lead.chosen, ranked: base.ranked, reason, priority, priorityWhy: why, agents, crews: options } };
}
/** One conversation is kept per chat. */
export const chatOf = (repo: Pick<Repo, "id">, thread?: string) => `${repo.id}:${thread ?? ""}`;
export const asWarm = (k: Kept): Warm => ({ provider: k.route.provider, model: k.route.model, effort: k.route.effort, tokens: holds(k.session) });
/** What the next request in a chat could go on with, for showing the choice before it's sent. */
export function warmFor(repo: Repo, thread: string | undefined, mode: Mode): Warm | undefined {
  const k = keptFor(chatOf(repo, thread), mode === "ask", systemFor(repo, mode, false, false, false, ""));
  return k ? asWarm(k) : undefined;
}
export const mins = (m: number) => (m < 1 ? "a minute" : `${Math.round(m)} minutes`);

/** Why a run was ended when Launchpad itself closes. */
export const CLOSING = new Error("Launchpad is closing.");

export const busy = (repoId: string) => [...active.values()].some((a) => a.repoId === repoId);
export const wording = (n: Note) => (n.kind === "edit" ? `The person changed their request. It now reads as follows, and replaces the earlier wording:\n<request>\n${n.text}\n</request>` : n.text ? `The person added this to their request:\n<added>\n${n.text}\n</added>` : "The person added the files below to their request.");

export const PLAN: Record<Run["mode"], Stage[]> = {
  create: ["plan", "scaffold", "build", "check", "try", "commit", "hosting", "deploy", "live"],
  edit: ["plan", "build", "check"],
  ask: ["plan", "build"],
  ship: ["commit", "hosting", "deploy", "live"],
};
export const RECOVER: Stage[] = ["check", "build", ...PLAN.ship];
export const BACK: Stage[] = ["deploy", "live"];

export const blank = (): Run => ({
  id: randomUUID().slice(0, 12), repoId: null, mode: "edit", prompt: "", state: "running", stage: null, stages: [], route: null, startedAt: Date.now(), finishedAt: null, cost: 0, tokensIn: 0, tokensOut: 0,
  summary: null, error: null, snapshot: null, after: null, changed: [], undone: false, needs: [], feedback: null, url: null,
});

/** A web app made here, whose AI all goes through lib/ai.ts. */
export const isWeb = (repo: Repo) => Boolean(repo.template && repo.template !== "service");

/** Whether its packages still have to be installed. One that uses none has nothing to install. */
export function needsPackages(dir: string) {
  if (existsSync(path.join(dir, "node_modules"))) return false;
  try {
    const { dependencies, devDependencies, workspaces } = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
    return Boolean(workspaces || Object.keys({ ...dependencies, ...devDependencies }).length);
  } catch {
    return true;
  }
}


/** Opens the app like a stranger's phone would, and throws what's wrong with it. */
export async function asVisitor(repo: Repo, url: string) {
  const get = (p: string, init?: RequestInit) => fetch(url + p, { redirect: "manual", signal: AbortSignal.timeout(15_000), ...init });
  const home = await get("/");
  // An imported server may have nothing at "/", which is fine as long as it answers.
  if (home.status >= (repo.template || !repo.flyApp ? 400 : 500)) throw new Error(`the home page returned ${[home.status, home.headers.get("x-vercel-error")].filter(Boolean).join(" ")}`);
  if (/vercel\.com\/(sso|login)/.test(home.headers.get("location") ?? "")) throw new Error("Vercel is asking visitors to log in");
  if (repo.template === "fullstack") {
    const r = await get("/api/auth/sign-in/email", { method: "POST", headers: { "content-type": "application/json", origin: url }, body: JSON.stringify({ email: "nobody@example.com", password: randomBytes(8).toString("hex") }) });
    if (r.status !== 401) throw new Error(`the sign-in service returned ${r.status} (expected 401 for a wrong password)`);
  }
}
/** Whether visitors can use it right now. */
export const answers = (repo: Repo): Promise<boolean> =>
  repo.liveUrl ? asVisitor(repo, repo.liveUrl).then(() => true, () => false) : repo.flyApp ? fly.listMachines(repo.flyApp).then((m) => m.some((x) => x.state === "ready"), () => false) : Promise.resolve(false);
/** Puts a version first in the list of those that were online. */
export const remember = (id: string, live: Live) => repos.update(id, { lives: [live, ...(repos.get(id)!.lives ?? []).filter((l) => l.ref !== live.ref)].slice(0, 10) });
export const tracked = async (repo: Repo) => (await git(repo.path, ["ls-files", "-z"])).split("\0").filter(Boolean);
export const howToRun = (repo: Repo, files: string[]) => recipe(repo.path, files, { server: Boolean(repo.analysis?.framework || repo.analysis?.stack.some((s) => /^(Express|Fastify|Koa|Hono|NestJS|Apollo-server|FastAPI|Flask|Django|Starlette|Tornado|Aiohttp|Quart)$/.test(s))) });
export const fingerprint = (how: Recipe) => createHash("sha256").update(JSON.stringify(how.files)).digest("hex").slice(0, 16);
/** Whether the folder's last commit is what's online. Ships from before that was written down count if nothing was committed since. */
export async function isOnline(repo: Repo) {
  const [commit, at] = (await git(repo.path, ["log", "-1", "--format=%H %ct"])).trim().split(" ");
  if (repo.shipped) return repo.shipped === commit;
  return runs.forRepo(repo.id, 50).some((r) => r.state === "succeeded" && r.url && r.finishedAt! > Number(at) * 1000);
}
/** Writes down what a look at the live app found, and gives back what still needs somebody. */
export function noteFaults(repo: Repo, found: Fault[] | null, all = false): Fault[] {
  const faults = found ?? [];
  const before = repo.tried?.known ?? [];
  const fresh = faults.filter((f) => all || !before.includes(f.key));
  // One attempt each: a fault that's gone may count as new if it ever comes back.
  repos.update(repo.id, { tried: { at: Date.now(), faults, known: faults.map((f) => f.key), blind: !found } });
  return fresh;
}

/** The person's choice first, then the template's own, then what the files call for. */
export const hostOf = (repo: Repo, plan: Analysis | null): "fly" | "vercel" => (repo.template ? (repo.template === "service" ? "fly" : "vercel") : (repo.host ?? (plan?.target === "fly" && plan.automatic ? "fly" : "vercel")));
/** Everywhere shipping puts it. Only GitHub, when the rest is by hand or there's nothing to put online. */
export const servicesOf = (repo: Repo): HostedService[] =>
  repo.template || repo.host || repo.analysis?.automatic ? ["github", ...(repo.template === "fullstack" || repo.neonProjectId ? ["neon" as const] : []), hostOf(repo, repo.analysis)] : ["github"];

export class GitError extends Error {}

/** How a deploy went. `problem` says it in a sentence; `setup` is what Launchpad added for it. */
export interface Sent { ok: boolean; log: string; problem?: string; live?: Pick<Live, "ref" | "host" | "toml"> }

export const Part = z.object({ name: z.string().min(1).transform((s) => s.slice(0, 60)), task: z.string().min(1), files: z.array(z.string()).default([]), level: z.number().catch(3).transform((n) => Math.max(1, Math.min(5, n))), size: z.number().catch(3).transform((n) => Math.max(1, Math.min(5, n))) });
export type Part = z.infer<typeof Part>;
/** The lead's list of parts, or what's wrong with it. */
export function readParts(reply: string, max: number): Part[] | string {
  const block = [...reply.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].at(-1)?.[1] ?? /\{\s*"parts"[\s\S]*\}/.exec(reply)?.[0];
  if (!block) return "there was no json block.";
  try {
    const { parts } = z.object({ parts: z.array(Part).min(1) }).parse(JSON.parse(block));
    return parts.length > max ? `there were ${parts.length} parts and the most is ${max}.` : parts;
  } catch (e) {
    return e instanceof z.ZodError ? z.prettifyError(e) : (e as Error).message;
  }
}

export const subject = (prompt: string) => {
  const line = prompt.trim().split("\n")[0].replace(/\s+/g, " ");
  return line.length > 72 ? `${line.slice(0, 69).replace(/\s\S*$/, "")}…` : line;
};
/** How a change to Launchpad itself is committed. The first word decides the next version number, and asking for a new major version by its number gets that. */
export function titleOf(prompt: string, auto = false) {
  const text = prompt.replace(/^Something in Launchpad itself went wrong: /, "").replace(/\s+/g, " ");
  const asked = text.slice(0, 90);
  const major = !auto && /\b(?:call (?:it|this)|release (?:it|this)(?: as)?|(?:launchpad|version))\s+(?:version )?v?[1-9]\d*\.0(?:\.0)?(?![\d.]*\d)/i.test(text);
  return `${major ? "feat!" : auto || /\b(fix|bug|broken|wrong|crash\w*|blank|error|fail\w*|(does|is|do|did|ca)n'?t)\b/i.test(asked) ? "fix" : "feat"}: ${asked}`;
}
export const slugOf = (repo: Repo) => path.basename(repo.path).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-|-$/g, "") || "app";

export async function estimateTokens(root: string, files: string[]) {
  let bytes = 0;
  for (const f of files) {
    if (!/\.(tsx?|jsx?|mjs|cjs|py|css|html|md|json|sql|go|rs|java|cpp|cc|c|h|hpp|swift|rb|vue|svelte)$/.test(f) || /lock\.json$/.test(f)) continue;
    const s = statSync(path.join(root, f), { throwIfNoEntry: false });
    if (s && s.size < 400_000) bytes += s.size;
  }
  return Math.round(bytes / 3.6);
}
