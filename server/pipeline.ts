import { createHash, randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { AgentError, forget, goOn, holds, keep, keptFor, openSession, type Arrival, type Kept, type Session } from "./agent/index.ts";
import { push } from "./actions.ts";
import { analyze } from "./analyze.ts";
import { appShape, gameRequest, needsPlaytest, setupBrief } from "./creation.ts";
import { DATA_DIR, endpoints } from "./config.ts";
import { availableProviders } from "./connections.ts";
import { events, parentDir, repos, runs, settings } from "./db.ts";
import { sleep } from "./deploy/http.ts";
import * as fly from "./deploy/fly.ts";
import { evidence } from "./evidence.ts";
import { closeMcp } from "./mcp.ts";
import { createDatabase } from "./deploy/neon.ts";
import { recipe, tooBig, type Recipe } from "./deploy/recipe.ts";
import * as vercel from "./deploy/vercel.ts";
import { noteFault } from "./faults.ts";
import { forEveryApp, inWords } from "./instructions.ts";
import { addCopy, changedSince, commitAll, createPrivateRemote, gh, git, githubAccount, goTo, initRepo, isIgnored, isRepo, mergeCopies, removeCopy, remoteOf, restore, snapshot, trackedAndNew, assertNoLeaks } from "./git.ts";
import { aiParts, isAiKey, ownerAi, refusal, repair, WHY } from "./guardrail.ts";
import { getsGoogle, signInVars } from "./google.ts";
import { cloneDir } from "./platform.ts";
import { createPrompt, editPrompt, joinPrompt, nextPrompt, repairPrompt, splitPrompt, systemFor, takeoverPrompt, withPlan, workerPrompt } from "./prompts.ts";
import { type Began, putBack, shelve, takeOut } from "./library.ts";
import { clearFiles, describe, expand, findFiles, mediaOf, placeFiles } from "./files.ts";
import { limitNotes, noteFailure, readPlan } from "./limits.ts";
import { choose, crews, escalate, recordOutcome, shares, type Manual, type Task, type Warm } from "./router.ts";
import { runSandboxed, sandboxProblem } from "./sandbox.ts";
import { installTemplate, restoreGate, writeTemplate } from "./scaffold.ts";
import { redact, scanFiles } from "./scan.ts";
import { ABOUT, afterRelease, change, lastRelease, ready, releasing, stopTesting, testPushed } from "./source.ts";
import { lend } from "./skills.ts";
import { refresh } from "./tracker.ts";
import { inFull, inShort, tryOut } from "./tryout.ts";
import { askedAccess, planApp, settle, sizeEdit, toTask, type Size } from "./triage.ts";
import type { Setup, Access, Analysis, Attached, Candidate, Choice, Fault, HostedService, Kind, Live, Mode, Note, Priority, Provider, Repo, Route, Run, RunEvent, Stage, TeamMember } from "./types.ts";
import { vault } from "./vault.ts";
import { z } from "zod";

export const bus = new EventEmitter().setMaxListeners(0);
const active = new Map<string, { abort: AbortController; repoId: string | null }>();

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
  /** The run that stopped part-way and is carried on here. */
  resumes?: string;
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
const chatOf = (repo: Pick<Repo, "id">, thread?: string) => `${repo.id}:${thread ?? ""}`;
const asWarm = (k: Kept): Warm => ({ provider: k.route.provider, model: k.route.model, effort: k.route.effort, tokens: holds(k.session) });
/** What the next request in a chat could go on with, for showing the choice before it's sent. */
export function warmFor(repo: Repo, thread: string | undefined, mode: Mode): Warm | undefined {
  const k = keptFor(chatOf(repo, thread), mode === "ask", systemFor(repo, mode, false, false, false, ""));
  return k ? asWarm(k) : undefined;
}
const mins = (m: number) => (m < 1 ? "a minute" : `${Math.round(m)} minutes`);

/** Why a run was ended when Launchpad itself closes. */
const CLOSING = new Error("Launchpad is closing.");

/** Anything left "running" belongs to a process that no longer exists. What a person asked for carries on from where it was. */
export async function recoverInterrupted() {
  rmSync(path.join(DATA_DIR, "teams"), { recursive: true, force: true });
  const cut = runs.recent(500).filter((r) => r.state === "running");
  for (const r of cut) {
    const repo = r.repoId ? repos.get(r.repoId) : undefined;
    if (repo) clearFiles(repo.path);
    runs.update(r.id, { state: "failed", finishedAt: Date.now(), error: "Launchpad was closed during this run. The files it had changed are still there." });
  }
  // Oldest first, so that they're listed in the order they were asked.
  for (const r of cut.toReversed()) {
    if (!carriesOn(r)) continue;
    try {
      const repo = r.repoId ? repos.get(r.repoId) : undefined;
      if (repo && r.snapshot && !r.after) await changedSince(repo.path, r.snapshot, `${r.id}-after`).then((c) => runs.update(r.id, { after: c.now, changed: c.files }));
      const next = r.mode === "ship" ? start({ ...r.asked, thread: r.thread, mode: "ship", repoId: r.repoId!, prompt: r.prompt }) : resume(r.id);
      runs.update(r.id, { state: "cancelled", next: next.id, error: "Launchpad closed during this, so it carried on when Launchpad opened again." });
    } catch (e) {
      console.warn(`Couldn't carry on with run ${r.id}:`, redact((e as Error).message));
    }
  }
}
/** Launchpad's own checks come round again by themselves, and going back a version is a choice to make anew. A run that was already carried on and then crashed Launchpad isn't tried for ever. */
export const carriesOn = (r: Pick<Run, "auto" | "mode" | "stages" | "resumes" | "closed">) => !r.auto && (r.mode !== "ship" || r.stages.includes("commit")) && Boolean(r.closed || !r.resumes);

export const busy = (repoId: string) => [...active.values()].some((a) => a.repoId === repoId);
export const going = () => active.size;
/** Ends reviews that are under way, for one repo or for all. */
export function stopReviews(repoId?: string) {
  for (const [id, a] of active) if (runs.get(id)?.auto === "review" && (!repoId || a.repoId === repoId)) cancel(id);
}

export function cancel(runId: string) {
  active.get(runId)?.abort.abort(new Error("Stopped."));
}

/** Before exiting: agents run in process groups of their own, which would otherwise outlive Launchpad. */
export async function stopAll() {
  for (const a of active.values()) a.abort.abort(CLOSING);
  for (let i = 0; i < 50 && active.size; i++) await sleep(100);
  await closeMcp();
}

/* ---------- Adding to a run while it works ---------- */

const theRun = (id: string) => {
  const run = runs.get(id);
  if (!run || !active.has(id)) throw new Error("That run has finished. Send this as a new request.");
  return run;
};
/** Waits for the model to look, which it does after every step. */
export function addNote(id: string, text: string, files: string[] = [], kind: Note["kind"] = "add") {
  const { notes = [], mode } = theRun(id);
  if (mode === "ship") throw new Error("Nothing is being written in this run, so there's nobody to tell. Send it as a new request when it finishes.");
  // Changing the request twice before the model looks leaves only the latest wording.
  const kept = kind === "edit" ? notes.filter((n) => n.read || n.kind !== "edit") : notes;
  if (kept.length >= 30) throw new Error("That's a lot of additions for one run. Send the rest as a new request.");
  return runs.update(id, { notes: [...kept, { id: randomUUID().slice(0, 8), kind, text, files: findFiles(files), at: Date.now(), read: false }], ...(kind === "edit" ? { prompt: text } : {}) });
}
/** Changes or, with null, takes back something the model hasn't read yet. */
export function editNote(id: string, note: string, text: string | null) {
  const { notes = [] } = theRun(id);
  const n = notes.find((x) => x.id === note && x.kind === "add");
  if (!n) throw new Error("That addition no longer exists.");
  if (text === "" && !n.files?.length) throw new Error("Write something, or remove it.");
  if (n.read) throw new Error("The model has already read that. Add a correction instead.");
  return runs.update(id, { notes: text === null ? notes.filter((x) => x !== n) : notes.map((x) => (x === n ? { ...n, text } : x)) });
}
const wording = (n: Note) => (n.kind === "edit" ? `The person changed their request. It now reads as follows, and replaces the earlier wording:\n<request>\n${n.text}\n</request>` : n.text ? `The person added this to their request:\n<added>\n${n.text}\n</added>` : "The person added the files below to their request.");

const PLAN: Record<Run["mode"], Stage[]> = {
  create: ["plan", "scaffold", "build", "check", "commit", "hosting", "deploy", "live"],
  edit: ["plan", "build", "check"],
  ask: ["plan", "build"],
  ship: ["commit", "hosting", "deploy", "live"],
};
const RECOVER: Stage[] = ["check", "build", ...PLAN.ship];
const BACK: Stage[] = ["deploy", "live"];

const blank = (): Run => ({
  id: randomUUID().slice(0, 12), repoId: null, mode: "edit", prompt: "", state: "running", stage: null, stages: [], route: null, startedAt: Date.now(), finishedAt: null, cost: 0, tokensIn: 0, tokensOut: 0,
  summary: null, error: null, snapshot: null, after: null, changed: [], undone: false, needs: [], feedback: null, url: null,
});

/** A web app made here, whose AI all goes through lib/ai.ts. */
export const isWeb = (repo: Repo) => Boolean(repo.template && repo.template !== "service");

export function start(req: RunRequest): Run {
  const repo = req.repoId ? repos.get(req.repoId) : undefined;
  if (req.mode !== "create") {
    if (!repo) throw new Error("Pick a repo first.");
    if (busy(repo.id)) throw new Error(`${repo.name} already has a run in progress. Wait for it, or stop it.`);
    if (repo.self && req.mode === "ship") throw new Error("Changes to Launchpad itself go out through a pull request on GitHub.");
    if (!repo.self && !existsSync(repo.path)) throw new Error("The folder has moved or been deleted.");
    if (req.mode === "ship" && repo.paused?.length) throw new Error(`${repo.name} is paused. Press Resume on its page first.`);
    if (!repo.self && req.mode !== "ask" && !isRepo(repo.path)) throw new Error("This folder isn't a git repo yet. Set up git first, so changes can be undone.");
  }
  const files = findFiles(req.files);
  const planned = req.follows ? runs.get(req.follows) : undefined;
  if (req.follows && (!planned?.plan || !planned.summary || planned.repoId !== repo?.id)) throw new Error("That plan isn't there any more.");
  if (planned && req.thread && req.thread !== planned.thread) throw new Error("Open the chat with that plan first.");
  const stages = req.back ? BACK : req.outage ? RECOVER : repo?.self && req.mode === "edit" ? [...PLAN.edit, "commit" as const] : req.mode === "edit" && repo?.autoShip ? [...PLAN.edit, ...PLAN.ship] : req.mode === "ship" && repo?.checkCommand ? ["check" as const, ...PLAN.ship] : PLAN[req.mode];
  const run = runs.insert({
    ...blank(), thread: planned?.thread ?? req.thread, repoId: repo?.id ?? null, mode: req.mode, prompt: req.prompt.trim() || (files.length ? `Go by what's attached: ${files.map((f) => f.name).join(", ")}` : ""), files, auto: req.auto, plan: req.plan, follows: req.follows, resumes: req.resumes,
    asked: { priority: req.priority, agents: req.agents, manual: req.manual, cap: req.cap, access: req.access, kind: req.kind, session: req.session, passwordOnly: req.passwordOnly, visitorAi: req.visitorAi, debug: req.debug },
    stages, services: req.back ? [req.back.host] : repo && stages.includes("live") ? servicesOf(repo) : undefined,
  });
  const abort = new AbortController();
  active.set(run.id, { abort, repoId: run.repoId });
  void new Job(run.id, req, abort.signal).execute();
  return run;
}

/** Whether its packages still have to be installed. One that uses none has nothing to install. */
function needsPackages(dir: string) {
  if (existsSync(path.join(dir, "node_modules"))) return false;
  try {
    const { dependencies, devDependencies, workspaces } = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
    return Boolean(workspaces || Object.keys({ ...dependencies, ...devDependencies }).length);
  } catch {
    return true;
  }
}

class Job {
  private id: string;
  private req: RunRequest;
  private signal: AbortSignal;
  /** Unsent text per agent; "" is the lead, or the only one. */
  private text = new Map<string, string>();
  private timer: NodeJS.Timeout | undefined;
  private chosen: Priority = "balanced";
  /** What the model is asked, with a saved command written out and any approved plan included. */
  private request: string;

  constructor(id: string, req: RunRequest, signal: AbortSignal) {
    this.id = id;
    const repo = req.repoId ? repos.get(req.repoId) : undefined;
    this.req = { ...req, prompt: expand(this.run.prompt, repo?.path) };
    const planned = req.follows ? runs.get(req.follows) : undefined;
    this.request = planned ? withPlan(this.req.prompt, planned, Boolean(req.plan)) : this.req.prompt;
    this.signal = signal;
  }

  private get run() {
    return runs.get(this.id)!;
  }
  private emit<T extends RunEvent["type"]>(type: T, data: Extract<RunEvent, { type: T }>["data"]) {
    if (type !== "text") this.flush();
    bus.emit(this.id, events.add(this.id, type, data));
  }
  /** Tokens arrive one by one; store and send them a few times a second. */
  private say = (t: string, agent = "") => {
    this.text.set(agent, (this.text.get(agent) ?? "") + t);
    this.timer ??= setTimeout(() => this.flush(), 200);
  };
  private flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const [agent, text] of this.text) bus.emit(this.id, events.add(this.id, "text", agent ? { text, agent } : { text }));
    this.text.clear();
  }
  private stage(stage: Stage, detail?: string) {
    this.signal.throwIfAborted();
    runs.update(this.id, { stage, doing: detail, passed: [...new Set([...(this.run.passed ?? []), stage])] });
    this.emit("stage", { stage, detail });
  }
  private notice(text: string, tone: "info" | "warn" | "error" = "info") {
    this.emit("notice", { text: redact(text), tone });
  }
  private log = (text: string) => this.emit("log", { text: redact(text).slice(0, 8000) });
  private need(what: string) {
    runs.update(this.id, { needs: [...new Set([...this.run.needs, what])] });
  }

  /** A review that looks and changes nothing. Halfway through its budget it's told to wrap up, since one that runs out has nothing to show. */
  private get look() {
    return this.req.auto === "review" && Boolean(this.req.plan);
  }
  private steps = 0;
  private midway = false;
  private told = false;
  private enough = () => this.look && this.midway && !this.told && (this.run.cost > LOOK / 2 || this.steps >= 40);

  private waiting = () => this.enough() || Boolean(this.run.notes?.some((n) => !n.read));
  /** Hands over what the person added since the model last looked. */
  private inbox = (): Arrival | null => {
    if (this.enough()) {
      this.told = true;
      return { text: "That's enough reading. Reply now with what you have found so far, in the form asked for, without opening anything else.", files: [] };
    }
    const { notes = [] } = this.run;
    const fresh = notes.filter((n) => !n.read);
    if (!fresh.length) return null;
    runs.update(this.id, { notes: notes.map((n) => ({ ...n, read: true })) });
    for (const n of fresh) this.emit("note", { text: n.text, kind: n.kind, files: n.files });
    const repo = this.run.repoId ? repos.get(this.run.repoId) : undefined;
    if (repo) placeFiles(repo.path, this.files());
    return { text: `${fresh.map(wording).join("\n\n")}\n\nThis arrived while you were working. Treat it as part of the request, and change what you've already done where it conflicts.`, files: fresh.flatMap((n) => n.files ?? []) };
  };
  /** Everything attached so far that the model has been told about. */
  private files = (): Attached[] => [...(this.run.files ?? []), ...(this.run.notes ?? []).filter((n) => n.read).flatMap((n) => n.files ?? [])];
  /** The request with everything added so far, for a model that wasn't there to hear it. */
  private sofar = (prompt: string) => [prompt, ...(this.run.notes ?? []).filter((n) => n.read).map(wording)].join("\n\n");

  async execute() {
    let state: Run["state"] = "succeeded";
    try {
      const problem = this.req.mode === "ship" ? null : await sandboxProblem();
      if (problem) throw new Error(problem);
      if (this.req.mode === "create") await this.create();
      else if (this.req.back) await this.goBack(repos.get(this.run.repoId!)!, this.req.back, true);
      else if (this.req.outage) await this.recover(repos.get(this.run.repoId!)!);
      else if (this.req.mode === "ship") await this.ship(this.run.repoId!, this.req.debug ? "Update" : undefined);
      else await this.edit();
    } catch (e) {
      state = this.signal.aborted ? "cancelled" : "failed";
      if (this.signal.reason === CLOSING) return; // see below
      const message = this.signal.aborted ? "Stopped. The files changed so far are still there." : redact((e as Error).message || String(e));
      runs.update(this.id, { error: message });
      if (!this.signal.aborted) noteFault("A run", e);
      if (!this.signal.aborted) console.error(`Run ${this.id} failed:`, redact(String((e as Error).stack ?? e)));
      this.notice(message, this.signal.aborted ? "warn" : "error");
    } finally {
      const { repoId, snapshot: before } = this.run;
      const repo = repoId ? repos.get(repoId) : undefined;
      if (repo) clearFiles(repo.path);
      if (repo && before && !this.run.after) {
        await changedSince(repo.path, before, `${this.id}-after`).then((c) => runs.update(this.id, { after: c.now, changed: c.files }), () => {});
      }
      // It stays "running", and the next start carries it on.
      const closed = state === "cancelled" && this.signal.reason === CLOSING;
      if (closed) this.flush();
      runs.update(this.id, closed ? { closed } : { state, finishedAt: Date.now() });
      active.delete(this.id);
      if (closed) return;
      this.emit("done", { state });
      if (repo) refresh(repo.id).catch(() => {});
      this.carryOn(state);
    }
  }

  /** What was added after the model had finished becomes a request of its own. */
  private carryOn(state: Run["state"]) {
    const late = this.run.notes?.filter((n) => !n.read) ?? [];
    if (state !== "succeeded" || !late.length || !this.run.repoId) return;
    const prompt = late.map((n) => (n.kind === "edit" ? `The last request should have been: ${n.text}` : n.text)).filter(Boolean).join("\n\n");
    try {
      const next = start({ thread: this.run.thread, agents: this.req.agents, debug: this.req.debug, mode: this.req.mode === "ask" ? "ask" : "edit", repoId: this.run.repoId, prompt, files: late.flatMap((n) => n.files ?? []).map((f) => f.id), ...(this.req.plan ? { plan: true, follows: this.id } : {}), priority: this.req.priority, manual: this.req.manual, cap: this.req.cap });
      runs.update(this.id, { next: next.id, notes: this.run.notes!.map((n) => ({ ...n, read: true })) });
    } catch (e) {
      console.warn(`Couldn't carry on from run ${this.id}:`, (e as Error).message);
    }
  }

  /* ---------- Stages ---------- */

  private async create() {
    const providers = await this.providers();
    this.stage("plan", "Working out what to build");
    const choices = setupBrief(this.req);
    const request = choices ? this.request + "\n\nUse these explicit creation settings wherever the description differs. " + choices : this.request;
    const rules = inWords(forEveryApp(), "build", gameRequest(this.request));
    const context = [rules && "The person wants this of every app:\n" + rules, describe(this.files(), undefined, false)].filter(Boolean).join("\n\n");
    const { plan, cost } = await planApp(request, providers, this.signal, this.req.kind ?? (choices ? "web" : undefined), mediaOf(this.files()), context);
    Object.assign(plan, appShape(this.request, this.req, plan));
    if (this.req.access) plan.access = this.req.access;
    this.spend({ cost, input: 0, output: 0 });
    const owner = await githubAccount();
    let slug = plan.slug;
    for (let i = 2; existsSync(path.join(parentDir(), slug)) || (owner && (await gh(["api", `repos/${owner}/${slug}`]).then(() => true, () => false))); i++) slug = `${plan.slug}-${i}`;
    plan.slug = slug;
    const access = plan.backend ? (this.req.access ?? plan.access) : null;

    this.stage("scaffold", `${plan.name}, ${plan.kind === "service" ? "an always-on program" : plan.backend ? "with accounts and a database" : "front end only"}`);
    const dir = path.join(parentDir(), slug);
    const playtest = plan.kind === "web" && needsPlaytest(this.request);
    writeTemplate(dir, plan, { ...this.req, playtest });
    const repo = repos.insert({
      id: randomUUID().slice(0, 8), name: plan.name, path: dir, origin: "created", description: plan.description, createdAt: Date.now(), github: null, autoShip: true,
      template: plan.kind === "service" ? "service" : plan.backend ? "fullstack" : "base", access, playtest, passwordOnly: this.req.passwordOnly, vercelProjectId: null, neonProjectId: null, flyApp: null, host: null, liveUrl: null, checkCommand: "npm run check",
      neededSecrets: plan.secrets, analysis: null, status: null, acceptedFindings: [],
    });
    active.get(this.id)!.repoId = repo.id;
    runs.update(this.id, { repoId: repo.id, services: servicesOf(repo) });
    await initRepo(dir);
    await installTemplate(repo.id, dir, this.signal, this.log);
    await commitAll(repo, "Start from the Launchpad template");
    placeFiles(dir, this.files());

    await this.build(repo, plan, 6000, providers, createPrompt(request, plan));
    repos.update(repo.id, { analysis: await analyze(dir) });
    await this.ship(repo.id, `Build ${plan.name}`);
  }

  private async edit() {
    const repo = repos.get(this.run.repoId!)!;
    const providers = await this.providers();
    if (repo.self && !this.req.auto) {
      this.stage("plan", "Getting Launchpad's source");
      await ready(repo, this.signal);
    }
    this.stage("plan", "Sizing the request");
    const history = runs.inChat(repo.id, this.run.thread).filter((r) => r.id !== this.id);
    this.learnFromComplaint(history[0]);
    const files = isRepo(repo.path) ? await trackedAndNew(repo.path) : [];
    const repoTokens = await estimateTokens(repo.path, files);
    // A review is small by design, so nobody is paid to size it.
    const { size, cost } = this.req.auto === "review" ? { size: { level: 3, size: 2, parts: 1 }, cost: 0 } : await sizeEdit(this.req.prompt, files, repoTokens, providers, this.signal);
    this.spend({ cost, input: 0, output: 0 });
    const besides = [repo.self && lastRelease(), this.req.about];
    const prompt = [editPrompt(this.request, history), repo.self && ABOUT, ...besides].filter(Boolean).join("\n\n");
    this.last = await this.lastTalk(repo, history, besides);
    placeFiles(repo.path, this.files());
    if (this.req.mode === "ask" && !this.look) lend(repo);

    if (this.req.mode === "ask") {
      const { task, ...first } = await this.begin(repo, size, repoTokens, providers, prompt);
      let { candidate, session, message } = first;
      for (let pool = providers; ; ) {
        this.stage("build", candidate.label);
        try {
          runs.update(this.id, { summary: redact(await session.send(message)) });
          return await this.hold(repo, session, candidate);
        } catch (e) {
          this.signal.throwIfAborted();
          await noteFailure(candidate.provider, e as Error);
          pool = pool.filter((p) => p !== candidate.provider);
          if (this.overCap() || this.req.manual || !pool.length) throw e;
          this.notice(`${candidate.label} couldn't continue: ${redact((e as Error).message).slice(0, 300)}`, "warn");
          candidate = this.route(task, pool);
          session = this.session(repo, candidate);
          message = this.sofar(prompt);
        }
      }
    }
    const opened = this.settleAccess(repo);
    const wasDirty = (await git(repo.path, ["status", "--porcelain"])).trim() !== "";
    const passed = await this.build(repo, size, repoTokens, providers, prompt);
    if (!this.run.changed.length && !(opened && repo.autoShip)) return this.notice("No files changed.");
    if (repo.self) return await this.propose(repo, passed);
    if (!repo.autoShip) return;
    if (repo.paused?.length) return this.notice("This app is paused, so the change stays on this computer. Press Resume on its page, then Ship.", "warn");
    if (!passed) return this.notice("The check is failing, so nothing was committed or shipped.", "warn");
    if (wasDirty && repo.origin === "imported") return this.notice("This repo had uncommitted changes before the run, so I didn't commit. Review the changes, then press Ship.", "warn");
    await this.ship(repo.id, subject(this.run.prompt));
  }

  /** Who can create an account is a setting here, so when the person's own words ask to change it, that's done here. The next Ship puts it online. */
  private settleAccess(repo: Repo): boolean {
    const access = repo.template === "fullstack" && !this.req.auto ? askedAccess(this.run.prompt) : null;
    if (!access || access === (repo.access ?? "invite")) return false;
    repos.update(repo.id, { access });
    this.notice(`${access === "open" ? "Anyone can create an account" : "Only people with the invite code can create an account"} in ${repo.name} once this is online, as you asked. You can change it under Options.`);
    return true;
  }

  /** The conversation from the last request in this chat, if this one can go on with it, and what to say to it. */
  private last: { kept: Kept; message: string } | null = null;
  private rules = (repo: Repo) => systemFor(repo, this.req.mode, this.req.plan, false, this.debugging, "");
  private async lastTalk(repo: Repo, history: Run[], besides: (string | false | undefined)[]) {
    const kept = this.req.auto || !isRepo(repo.path) ? null : keptFor(chatOf(repo, this.run.thread), this.req.mode === "ask", this.rules(repo));
    if (!kept) return null;
    const { files } = await changedSince(repo.path, kept.after, `${this.id}-since`);
    // With this much changed, what it remembers would mislead it more than it saves.
    if (files.length > 60) return null;
    return { kept, message: [nextPrompt(this.request, history.filter((r) => r.startedAt > kept.at), files), ...besides].filter(Boolean).join("\n\n") };
  }
  /** Keeps the conversation for the next request in this chat. */
  private async hold(repo: Repo, session: Session, route: Candidate) {
    if (this.req.auto || !isRepo(repo.path)) return;
    const after = this.run.after ?? (await snapshot(repo.path, `${this.id}-after`));
    keep(chatOf(repo, this.run.thread), { session, route, readOnly: this.req.mode === "ask", told: this.rules(repo), after });
  }

  /** A fix to Launchpad itself. It reaches every installed copy once released, so that's left to the person. */
  private async propose(repo: Repo, passed: boolean) {
    if (!passed) throw new Error("The change doesn't pass Launchpad's check, so it wasn't sent anywhere.");
    const off = this.run.changed.find((f) => f.startsWith(".github/"));
    if (off) throw new Error(`The change touches ${off}, which decides what GitHub runs, so it wasn't sent anywhere.`);
    this.stage("commit", "Opening a pull request");
    const asked = this.run.prompt.replace(/^Something in Launchpad itself went wrong: /, "").replace(/\s+/g, " ").slice(0, 90);
    // The first word decides the next version number.
    const title = `${this.req.auto || /\b(fix|bug|broken|wrong|crash\w*|blank|error|fail\w*|(does|is|do|did|ca)n'?t)\b/i.test(asked) ? "fix" : "feat"}: ${asked}`;
    await commitAll(repo, title);
    if (!this.req.auto) await afterRelease(repo, this.signal, () => this.stage("commit", "Waiting for the release to finish"));
    await push(repo);
    const open = this.req.auto ? null : await change(repo);
    if (open?.state === "open") {
      runs.update(this.id, { pull: open.url });
      this.notice(`Added to the pull request that's already open: ${open.url}`);
      return await this.tryOwn(repo, open.url);
    }
    const branch = (await git(repo.path, ["branch", "--show-current"])).trim();
    const text = `${this.run.summary ?? ""}\n\n---\n${this.req.auto ? "Launchpad noted this fault by itself and wrote the fix." : "Asked for in Launchpad."} Quick checks passed locally. ${this.req.auto ? "Use `node scripts/publish.mjs <PR number>` on a Mac to run the full tests, merge and publish." : "Launchpad runs the full tests and builds it on a Mac. Then **Release it** there merges and publishes it."}`;
    const url = (await gh(["pr", "create", "--repo", repo.github!, "--base", "main", "--head", branch, "--title", title, "--body", text])).trim().split("\n").at(-1)!;
    runs.update(this.id, { pull: url });
    this.notice(`${this.req.auto ? "The fix" : "The change"} is ready to look at: ${url}`);
    if (!this.req.auto) await this.tryOwn(repo, url);
  }

  private async tryOwn(repo: Repo, url: string) {
    if (await testPushed(repo, url)) this.notice("Now it's being tested and built on this Mac. You can release it once that has passed.");
  }

  /** Where the run this carries on began, if the folder is still as it left it. What it changed then counts, ships and is undone with the rest. */
  private async resumed(repo: Repo) {
    const was = this.req.resumes ? runs.get(this.req.resumes) : undefined;
    if (!was?.snapshot || !was.after) return null;
    return (await changedSince(repo.path, was.after, this.id)).files.length ? null : was.snapshot;
  }

  /** Model works, gate runs, failures go back; stubborn ones move to a stronger model. */
  private async build(repo: Repo, size: Size, repoTokens: number, providers: Provider[], prompt: string): Promise<boolean> {
    const before = (await this.resumed(repo)) ?? (await snapshot(repo.path, this.id));
    runs.update(this.id, { snapshot: before });
    const began = await this.useLibrary(repo);
    lend(repo);
    let { task, candidate, session, message, team } = await this.begin(repo, size, repoTokens, providers, prompt);
    let repairs = 0;
    let handovers = 0;
    const tried = new Set<string>();
    for (;;) {
      this.stage("build", candidate.label);
      let reply: string;
      try {
        reply = await session.send(message);
      } catch (e) {
        this.signal.throwIfAborted();
        await noteFailure(candidate.provider, e as Error);
        // Out of quota, overloaded or declined: hand over to another provider if there is one.
        const others = providers.filter((p) => p !== candidate.provider);
        if (this.overCap() || this.req.manual || !others.length || handovers++ >= 2) throw e;
        this.notice(`${candidate.label} couldn't continue: ${(e as Error).message.slice(0, 300)}`, "warn");
        providers = others;
        candidate = this.route(task, providers);
        session = this.session(repo, candidate);
        message = `${this.sofar(prompt)}\n\nAnother model may have started on this. Look at what's already in the files before you begin.`;
        continue;
      }
      runs.update(this.id, { summary: redact(reply) });
      const change = await changedSince(repo.path, before, `${this.id}-after`);
      runs.update(this.id, { after: change.now, changed: change.files });

      this.stage("check");
      const check = await this.check(repo);
      if (check.ok) {
        if (!check.skipped && change.files.length) {
          recordOutcome(candidate.model, candidate.effort, task.difficulty, repairs === 0, repairs === 0 ? 1 : 0.5);
          if (team) recordOutcome("team", `x${team}`, task.difficulty, repairs === 0 && !handovers);
        }
        if (!this.waiting()) {
          // Include any sign-in files added or retired by the check in the diff and undo.
          if (isWeb(repo)) {
            const after = await changedSince(repo.path, before, `${this.id}-after`);
            runs.update(this.id, { after: after.now, changed: after.files });
          }
          await this.shareBack(repo, began);
          if (!team) await this.hold(repo, session, candidate);
          return true;
        }
        message = "The check passes. The person added something while it ran."; // the session picks it up
        repairs = 0;
        continue;
      }
      if (repairs++ < 2) {
        this.notice("The check failed. Sending the output back to be fixed.", "warn");
        message = repairPrompt("The check", check.output);
        continue;
      }
      recordOutcome(candidate.model, candidate.effort, task.difficulty, false);
      tried.add(`${candidate.model}:${candidate.effort}`);
      const up = this.req.manual || repo.origin === "imported" || handovers++ >= 2 ? null : escalate(task, candidate, tried, providers, this.priority(), this.cap() ?? undefined);
      if (!up) {
        if (repo.origin === "imported") {
          this.notice("The repo's own check still fails. It may have been failing before this change.", "warn");
          return false;
        }
        throw new Error("The app still doesn't pass its check, so I didn't publish it. Send a follow-up prompt to keep going, or pick a stronger model.");
      }
      ({ task } = up);
      candidate = up.route.chosen;
      runs.update(this.id, { route: up.route });
      this.emit("route", up.route);
      this.notice(`Moving to ${candidate.label}, a stronger model.`);
      session = this.session(repo, candidate);
      message = takeoverPrompt(this.sofar(prompt), check.output);
      repairs = 0;
    }
  }

  /** The common library: what other apps already solved, within reach of this run. Work never stops over it. */
  private async useLibrary(repo: Repo): Promise<Began | null> {
    if (repo.self) return null;
    try {
      const { began, updated } = await takeOut(repo);
      shelve(repo.path);
      if (updated.length) this.notice(`Brought up to date from your common library: ${updated.join(", ")}.`);
      return began;
    } catch (e) {
      noteFault("The common library", e);
      return null;
    }
  }
  private async shareBack(repo: Repo, began: Began | null) {
    if (!began) return;
    try {
      const { saved, refused } = await putBack(repo, this.run.changed, began);
      if (saved.length) this.notice(`Saved to your common library for your other apps: ${saved.join(", ")}.`);
      if (refused.length) this.notice(`Not added to your common library: ${refused.join("; ")}.`, "warn");
    } catch (e) {
      noteFault("The common library", e);
    }
  }

  /** Staffs the task. For a team this also does the split, the parallel work and the merge. */
  private async begin(repo: Repo, size: Size, repoTokens: number, providers: Provider[], prompt: string): Promise<{ task: Task; candidate: Candidate; session: Session; message: string; team: number }> {
    const { task, route } = staff(this.req.prompt, this.req.plan ? "edit" : this.req.mode, size, repoTokens, providers, { choice: this.req.priority ?? settings.get<Choice>("priority", "auto"), agents: this.req.plan ? 1 : this.req.agents, manual: this.req.manual, cap: this.cap() ?? undefined, warm: this.last ? asWarm(this.last.kept) : undefined });
    if (this.look) route.reason = "A model that didn't build the app looks it over, on a plan you already pay for if there is one.";
    this.chosen = route.priority!;
    runs.update(this.id, { route });
    this.emit("route", route);
    const candidate = route.chosen;
    const { last } = this;
    // It's this run's from here on: if it breaks off half-way, nobody should go on with it.
    forget(chatOf(repo, this.run.thread));
    if (last && route.agents! < 2 && candidate.provider === last.kept.route.provider && candidate.model === last.kept.route.model && candidate.effort === last.kept.route.effort) {
      this.notice("It goes on from the last request in this chat, so it needn't read the app again.");
      return { task, candidate, session: goOn(last.kept, this.opening(repo)), message: last.message, team: 0 };
    }
    const session = this.session(repo, candidate);
    if (route.agents! < 2) return { task, candidate, session, message: prompt, team: 0 };
    try {
      return { task, candidate, session, ...(await this.team(repo, task, route.agents!, candidate, session, providers, prompt)) };
    } catch (e) {
      this.signal.throwIfAborted();
      await noteFailure(candidate.provider, e as Error);
      // The lead ran out of quota or git refused: carry on with one agent on whatever is there.
      if (this.overCap() || this.req.manual) throw e;
      this.notice(`The team couldn't be used, so one agent is taking over: ${(e as Error).message.slice(0, 300)}`, "warn");
      const others = providers.filter((p) => p !== candidate.provider);
      const next = e instanceof GitError || !others.length ? candidate : this.route(task, others);
      return { task, candidate: next, session: this.session(repo, next), message: `${this.sofar(prompt)}\n\nSome of this may already be started. Look at what's in the files before you begin.`, team: 0 };
    }
  }

  private async team(repo: Repo, task: Task, agents: number, lead: Candidate, session: Session, providers: Provider[], prompt: string): Promise<{ message: string; team: number }> {
    const readOnly = this.req.mode === "ask";
    const { stages } = this.run;
    runs.update(this.id, { stages: stages.flatMap((s) => (s === "build" ? (["split", "team", "build"] as Stage[]) : [s])) });
    this.stage("split", `${lead.label} is dividing the work`);
    let parts = readParts(await session.send(splitPrompt(prompt, agents, readOnly)), agents);
    if (typeof parts === "string") parts = readParts(await session.send(`I couldn't use that list of parts: ${parts} Reply with just the corrected json block.`), agents);
    if (typeof parts === "string" || parts.length < 2) {
      this.notice("This turned out to be one piece of work, so one agent is doing it.");
      runs.update(this.id, { stages, route: { ...this.run.route!, agents: 1 } });
      return { message: "Leave it as one piece of work, then, and do all of it yourself now, to the standard described earlier.", team: 0 };
    }

    const home = path.join(DATA_DIR, "teams", this.id);
    const share = shares(task, parts.length).worker;
    let base = "";
    if (!readOnly) {
      if (repo.template) {
        // The lead may have added packages the parts rely on.
        const r = await runSandboxed({ repoId: repo.id, repoPath: repo.path, command: "npm install --prefer-offline", signal: this.signal, timeoutMs: 300_000 });
        if (r.code !== 0) this.log(r.output.slice(-3000));
      }
      base = await snapshot(repo.path, `${this.id}-base`);
      mkdirSync(home, { recursive: true });
    }
    const members: TeamMember[] = parts.map((p, i) => ({ id: `a${i + 1}`, name: p.name, task: p.task, model: "", state: "working", summary: null, files: [] }));
    const save = (m: TeamMember, patch: Partial<TeamMember>) => (Object.assign(m, patch), runs.update(this.id, { team: members }));
    runs.update(this.id, { team: members });
    this.stage("team", `${members.length} agents working side by side`);

    const copies = members.map((m) => path.join(home, m.id));
    try {
      if (!readOnly) {
        const modules = existsSync(path.join(repo.path, "node_modules")) && (await isIgnored(repo.path, "node_modules"));
        // One at a time: git locks its list of copies.
        for (const dir of copies) {
          await addCopy(repo.path, dir, base).catch((e) => Promise.reject(new GitError(e.message)));
          if (modules) cloneDir(path.join(repo.path, "node_modules"), path.join(dir, "node_modules"));
          placeFiles(dir, this.files());
          if (!repo.self) shelve(dir);
          lend(repo, dir);
        }
      }
      const results = await Promise.all(members.map(async (m, i) => {
        const part = parts[i] as Part;
        const mine: Repo = readOnly ? repo : { ...repo, path: copies[i] };
        // The lead's sizing of this part, held near the plan so one odd number can't blow the budget.
        const sized = toTask(part, task.context / 2);
        const own: Task = { difficulty: Math.min(sized.difficulty, task.difficulty), output: Math.min(sized.output, share.output * 2), context: share.context };
        let pool = providers;
        for (let attempt = 0; ; attempt++) {
          const manual = this.req.manual && pool.includes(this.req.manual.provider) ? this.req.manual : undefined;
          const pick = choose(own, pool, this.chosen, { cap: this.cap() ?? undefined, manual }).chosen;
          save(m, { model: `${pick.label}, ${pick.effort}` });
          try {
            const reply = await this.session(mine, pick, m.id).send(workerPrompt(this.sofar(this.request), part, readOnly));
            const change = readOnly ? null : await changedSince(mine.path, base, `${this.id}-${m.id}`);
            save(m, { state: "done", summary: redact(reply), files: change?.files ?? [] });
            return change?.now ?? null;
          } catch (e) {
            this.signal.throwIfAborted();
            await noteFailure(pick.provider, e as Error);
            const others = pool.filter((p) => p !== pick.provider);
            const why = redact((e as Error).message).slice(0, 300);
            if (attempt || this.overCap() || manual || !others.length) {
              save(m, { state: "failed", summary: why });
              return null;
            }
            this.emit("notice", { text: `${pick.label} couldn't continue: ${why}`, tone: "warn", agent: m.id });
            pool = others;
          }
        }
      }));
      if (this.overCap()) throw new AgentError(this.capMessage());
      const failed = members.filter((m) => m.state === "failed");
      if (failed.length === members.length) throw new Error(failed[0].summary ?? "None of the agents could finish.");
      const conflicts = readOnly ? [] : await mergeCopies(repo.path, base, results.filter((x) => x !== null)).catch((e) => Promise.reject(new GitError(e.message)));
      if (conflicts.length) this.notice(`Two agents changed the same lines in ${conflicts.join(", ")}. The lead is sorting it out.`);
      if (failed.length) this.notice(`${failed.map((m) => m.name).join(" and ")} didn't finish, so the lead is doing ${failed.length > 1 ? "them" : "it"}.`, "warn");
      const reports = members.filter((m) => m.state === "done").map((m) => `<report from="${m.name.replace(/"/g, "")}">\n${m.summary}\n</report>`).join("\n");
      return { message: joinPrompt({ reports, conflicts, missing: failed.map((m) => `${m.name}: ${m.task}`), readOnly }), team: members.length };
    } finally {
      if (!readOnly) for (const dir of copies) if (existsSync(dir)) await removeCopy(repo.path, dir);
      rmSync(home, { recursive: true, force: true });
    }
  }

  private async check(repo: Repo): Promise<{ ok: boolean; skipped?: boolean; output: string }> {
    // In someone's own repo only what this run touched: the rest is dealt with when it ships.
    const files = repo.template ? await trackedAndNew(repo.path) : this.run.changed;
    const uses = repo.self ? [] : ownerAi(repo.path, files, isWeb(repo));
    if (uses.length) {
      this.emit("tool", { name: "check", detail: "AI runs on the visitor's account", ok: false, output: uses.map((u) => `${u.file}:${u.line} ${u.what}`).join("\n") });
      return { ok: false, output: repair(uses, repo.template !== "service") };
    }
    const leaks = repo.self ? [] : scanFiles(repo.path, files).filter((f) => f.kind === "vault" || !repo.acceptedFindings.includes(f.fingerprint));
    if (leaks.length) {
      const detail = leaks.slice(0, 6).map((f) => `${f.file}${f.line ? `:${f.line}` : ""} ${f.what}`).join("\n");
      this.emit("tool", { name: "check", detail: "No leaked secrets", ok: false, output: detail });
      return { ok: false, output: `Possible leaked secret(s) found. Remove them from files and read secrets from environment variables on the server instead:\n${detail}` };
    }
    if (repo.template) {
      const problem = restoreGate(repo.path, repo, files);
      if (problem) return { ok: false, output: problem };
      const install = await runSandboxed({ repoId: repo.id, repoPath: repo.path, command: "npm install --prefer-offline", signal: this.signal, timeoutMs: 300_000 });
      if (install.code !== 0) return { ok: false, output: install.output };
    }
    const command = repo.checkCommand;
    if (!command) return { ok: true, skipped: true, output: "" };
    if (!repo.template && !repo.self && /\bnpm run\b/.test(command) && [".", repo.analysis?.rootDirectory ?? "."].every((d) => needsPackages(path.join(repo.path, d)))) {
      this.notice(`Skipped \`${command}\` because the repo's packages aren't installed.`, "warn");
      return { ok: true, skipped: true, output: "" };
    }
    const r = await runSandboxed({ repoId: repo.id, repoPath: repo.path, command, signal: this.signal, readEnv: true, timeoutMs: 480_000 });
    this.signal.throwIfAborted();
    const output = redact(r.output);
    this.emit("tool", { name: "check", detail: command, ok: r.code === 0, output: output.slice(-4000) });
    return { ok: r.code === 0, output: r.timedOut ? `${output}\nTimed out after 8 minutes.` : output };
  }

  private async ship(repoId: string, message = subject(this.req.prompt) || "Update") {
    let repo = repos.get(repoId)!;
    // Ship can also be pressed after a hand edit, without going through build().
    if (this.req.mode === "ship" && !this.req.outage && repo.checkCommand) {
      this.stage("check");
      await this.visitorsPay(repo);
      const check = await this.check(repo);
      if (!check.ok) throw new Error(`The local check failed. Fix the errors and press Ship again.\n${redact(check.output).slice(-800)}`);
    }
    this.stage("commit");
    if (repo.template) {
      const problem = restoreGate(repo.path, repo, await trackedAndNew(repo.path));
      if (problem) throw new Error(problem);
    }
    if (await commitAll(repo, message)) this.log(`Committed: ${message}`);
    // A host that watches GitHub deploys on push, so for anything already online this comes first.
    if (repo.template || repo.vercelProjectId || repo.flyApp || repo.liveUrl) await this.visitorsPay(repo);
    let github = await remoteOf(repo.path);
    const foreignRemote = !github && (await git(repo.path, ["remote"])).trim() !== "";
    if (!github && !foreignRemote) {
      if (await githubAccount()) {
        assertNoLeaks(repo, await trackedAndNew(repo.path));
        github = await createPrivateRemote(repo);
        this.notice(`Created the private repo ${github}.`);
      } else {
        this.need("github");
        this.notice("GitHub isn't connected, so the code is only on this computer.", "warn");
      }
    }
    if (github || foreignRemote) await push(repo);
    repo = repos.update(repo.id, { github });

    let plan = repo.analysis;
    // "container" is what older versions said before Fly.io was built in.
    if (!plan || (plan.target === "container" && !repo.template)) repo = repos.update(repo.id, { analysis: (plan = await analyze(repo.path)) });
    runs.update(this.id, { services: servicesOf(repo) });
    if (hostOf(repo, plan) === "fly" || repo.template || plan.automatic || repo.host) await this.visitorsPay(repo);
    if (hostOf(repo, plan) === "fly") return this.shipToFly(repo, github);
    if (!repo.template && !plan.automatic && repo.host !== "vercel") {
      this.need("manual-host");
      if (github) this.notice(plan.target === "none" ? "Pushed to GitHub. There's nothing in this repo to put online." : `Pushed to GitHub. ${plan.title} is the right host for this one, and that part is by hand: see the Deploy tab.`);
      return;
    }
    if (!vault.has("provider", "Vercel token")) {
      this.need("vercel");
      return this.notice("The code is ready. Connect Vercel in the Marketplace, then press Ship to put it online.", "warn");
    }
    if (repo.template === "fullstack" && !vault.has(`repo:${repo.id}`, "DATABASE_URL") && !vault.has("provider", "Neon API key")) {
      this.need("neon");
      return this.notice("This app needs a database. Connect Neon in the Marketplace, then press Ship to put it online.", "warn");
    }
    await this.deploy(repo, plan.framework ?? (repo.template ? "nextjs" : null), plan.rootDirectory, github);
  }

  /** Stops anything that would let strangers use AI on the owner's account. */
  private async visitorsPay(repo: Repo) {
    const uses = ownerAi(repo.path, await trackedAndNew(repo.path), isWeb(repo));
    if (uses.length) throw new Error(refusal(uses));
    const saved = vault.names(`repo:${repo.id}`).filter((n) => isAiKey(n, vault.get(`repo:${repo.id}`, n) ?? ""));
    if (saved.length) throw new Error(`I didn't put this online, because ${saved.join(" and ")} under Secrets would run AI on your account. ${WHY} Delete ${saved.length > 1 ? "them" : "it"} there, then press Ship.`);
  }

  private async deploy(repo: Repo, framework: string | null, rootDirectory: string | null, github: string | null) {
    const scope = `repo:${repo.id}` as const;
    this.stage("hosting");
    let project: vercel.Project;
    if (repo.vercelProjectId) project = await vercel.getProject(repo.vercelProjectId);
    else {
      project = (repo.origin === "imported" && github && (await vercel.findProjectFor(github))) || (await vercel.createProject(slugOf(repo), { framework, rootDirectory }));
      repo = repos.update(repo.id, { vercelProjectId: project.id });
    }

    if (repo.template === "fullstack") {
      if (!vault.has(scope, "DATABASE_URL")) {
        this.log("Creating a Postgres database just for this app…");
        const d = await createDatabase(slugOf(repo), this.signal);
        vault.set(scope, "DATABASE_URL", d.pooled);
        vault.set(scope, "DATABASE_URL_UNPOOLED", d.direct);
        repo = repos.update(repo.id, { neonProjectId: d.projectId });
      }
      if (!vault.has(scope, "BETTER_AUTH_SECRET")) vault.set(scope, "BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
      if (!vault.has(scope, "INVITE_CODE")) vault.set(scope, "INVITE_CODE", randomBytes(9).toString("base64url"));
      vault.set(scope, "ACCESS_MODE", repo.access ?? "invite");
      const domain = await vercel.productionDomain(project.id);
      const origin = domain && `${endpoints.liveScheme}://${domain}`;
      if (origin) vault.set(scope, "BETTER_AUTH_URL", origin);
      for (const [name, value] of Object.entries(signInVars(repo, origin))) {
        if (value) vault.set(scope, name, value);
        else if (vault.has(scope, name)) (await vercel.removeEnv(project.id, name), vault.delete(scope, name));
      }
    }
    const nameless = repo.template === "fullstack" && !vault.has(scope, "BETTER_AUTH_URL");
    // Vercel keeps this one so that nobody can read it back, and no copy stays here: with it, the owner could decrypt visitors' AI keys.
    if (isWeb(repo)) {
      if (vault.has(scope, "AI_COOKIE_SECRET")) vault.delete(scope, "AI_COOKIE_SECRET");
      if (aiParts(repo.path, await tracked(repo)).ai && !(await vercel.hasEnv(project.id, "AI_COOKIE_SECRET"))) await vercel.setEnv(project.id, { AI_COOKIE_SECRET: randomBytes(32).toString("hex") });
    }
    // Only this repo's scope is read here; provider keys and other repos' secrets have no path to Vercel.
    const names = vault.names(scope);
    await vercel.setEnv(project.id, Object.fromEntries(names.map((n) => [n, vault.get(scope, n)!])));
    this.missingSecrets(repo, names);

    await this.publish(repo, "Vercel", github, async (files) => {
      const commit = (await git(repo.path, ["rev-parse", "HEAD"])).trim();
      const d = await vercel.upload(project.id, project.name, repo.path, files, framework, commit, this.signal);
      const result = await vercel.waitUntilLive((d.id ?? d.uid)!, this.log, this.signal);
      if (result.ok) {
        const domain = (await vercel.productionDomain(project.id)) ?? result.aliases.sort((a, b) => a.length - b.length)[0] ?? d.url;
        const problem = await this.confirmLive(repo, `${endpoints.liveScheme}://${domain}`, github);
        if (problem) return { ok: false, log: result.log, problem };
      }
      return { ...result, live: { host: "vercel" as const, ref: (d.id ?? d.uid)! } };
    });
    // Vercel may give out the address only with the first deploy, and Google sign-in goes with the address.
    if (nameless && getsGoogle(repo) && (await vercel.productionDomain(project.id))) await this.deploy(repos.get(repo.id)!, framework, rootDirectory, github);
  }

  /** For programs that have to keep running: one small machine on Fly.io, with the repo's own secrets and nothing else. */
  private async shipToFly(repo: Repo, github: string | null) {
    if (!vault.has("provider", "Fly.io token")) {
      this.need("fly");
      return this.notice("The code is ready. Connect Fly.io in the Marketplace, then press Ship to put it online.", "warn");
    }
    const plan = async (files: string[]) => {
      const how = howToRun(repo, files);
      if (!how) throw new Error("I can't tell how this program starts. Ask for a Dockerfile in the box on its page, then press Ship.");
      const big = (repo.template || this.mended) && existsSync(path.join(repo.path, "fly.toml")) && tooBig(readFileSync(path.join(repo.path, "fly.toml"), "utf8"));
      if (big) throw new Error(`fly.toml asks for ${big}, which costs a lot more each month than these programs normally need, so I didn't deploy it. Ask for something smaller, or deploy it yourself with fly deploy.`);
      return how;
    };
    const { web } = await plan(await tracked(repo));

    this.stage("hosting");
    let app = repo.flyApp ?? null;
    if (!app && !repo.template) {
      const named = fly.namedApp(repo.path);
      if (named && (await fly.appExists(named))) app = named;
    }
    app ??= await fly.createApp(slugOf(repo));
    repo = repos.update(repo.id, { flyApp: app });
    const scope = `repo:${repo.id}` as const;
    const names = vault.names(scope);
    await fly.setSecrets(app, Object.fromEntries(names.map((n) => [n, vault.get(scope, n)!])));
    this.missingSecrets(repo, names);

    await this.publish(repo, "Fly.io", github, async (files) => {
      const how = await plan(files);
      const dir = fly.exportFiles(repo.path, files, how);
      let result: Awaited<ReturnType<typeof fly.deploy>>;
      try {
        result = await fly.deploy(app, dir, this.log, this.signal);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      // The program's own words say more about a crash than the deploy does.
      const failed = async (problem?: string) => ({ ok: false, problem, log: `${result.log}\n${await this.flyLog(app)}` });
      if (!result.ok) return failed();
      await fly.power(app, true).catch(() => {}); // it may have been stopped by hand
      // Fly.io already said nobody will reach it. That can be a slow start, so it gets a moment, not minutes.
      const deaf = /not listening on the expected address/i.test(result.log);
      const problem = how.web ? await this.confirmLive(repo, `${endpoints.liveScheme}://${endpoints.flyHost(app)}`, github, deaf ? 45_000 : undefined) : await this.confirmRunning(app);
      if (problem) return failed(deaf ? `${problem.replace(/\.$/, "")}: the program isn't listening on the port Fly.io uses` : problem);
      const cost = await fly.monthlyCost(app).catch(() => null);
      if (cost) this.notice(`It runs all the time and costs about $${cost.toFixed(2)} a month on Fly.io, plus 15 cents per GB of storage. You can pause it on its page.`);
      repos.update(repo.id, { setup: fingerprint(how) });
      const ref = await fly.imageOf(app).catch(() => null);
      return { ok: true, log: "", live: ref ? { host: "fly" as const, ref, toml: how.files["fly.toml"] ?? readFileSync(path.join(repo.path, "fly.toml"), "utf8") } : undefined };
    }, web);
  }

  /** With no web address to try, "running" means it is still up after a while. Null when it is, else its log. */
  private async confirmRunning(app: string): Promise<string | null> {
    this.stage("live", "Fly.io");
    let good = 0;
    for (let i = 0; i < 24; i++) {
      await sleep(endpoints.liveScheme === "http" ? 50 : 5000, this.signal);
      const all = await fly.listMachines(app);
      good = all.some((m) => m.state === "ready") ? good + 1 : 0;
      if (good === 4) return this.notice("It's running on Fly.io."), null;
    }
    return "The program keeps stopping.";
  }
  private flyLog = (app: string) => fly.logs(app).then((l) => `The program's own log:\n${l.slice(-20_000)}`, () => "");

  private missingSecrets(repo: Repo, names: string[]) {
    const missing = repo.neededSecrets.filter((s) => !names.includes(s.name));
    if (!missing.length) return;
    this.need("secrets");
    this.notice(`The app is missing ${missing.map((s) => s.name).join(", ")}. Add ${missing.length > 1 ? "them" : "it"} under Secrets, then press Ship.`, "warn");
  }

  /** Puts it online. If that takes down something that worked, or a fix breaks something else, the last good version goes back. */
  private async publish(repo: Repo, host: string, github: string | null, send: (files: string[]) => Promise<Sent>, page = true) {
    this.good = await this.onlineNow(repo);
    let error: unknown;
    try {
      await this.deliver(repo, host, github, send, page);
      if (!this.worse) return;
    } catch (e) {
      this.signal.throwIfAborted();
      error = e;
    }
    const now = repos.get(repo.id)!;
    const down = async () => this.sent && settings.get("autoDebug", true) && (this.down || !(await answers(now)));
    if (this.good && (this.worse || (await down()))) {
      this.notice(this.worse ? "The fix broke something else, so I'm putting the version before it back online." : "Visitors can't use it now, so I'm putting the last version that worked back online.", "warn");
      try {
        // Work the person asked for stays in the folder. A fix nobody asked for doesn't.
        await this.goBack(now, this.good, this.goodIsOurs || this.req.auto === "debug");
        if (!error) return;
      } catch (e) {
        this.signal.throwIfAborted();
        this.notice(`Putting it back didn't work: ${redact((e as Error).message)}`, "error");
      }
    }
    if (error) throw error;
  }

  /** The last version seen working, and whether this run made it. */
  private good: Live | null = null;
  private goodIsOurs = false;
  /** Whether this run got as far as sending anything, and whether visitors were let down by the last thing it sent. */
  private sent = false;
  private down = false;
  /** A fix left the app with faults it didn't have. */
  private worse = false;

  /** What the host serves before this deploy, if a visitor can use it. It's asked, since a deploy may have come from elsewhere. */
  private async onlineNow(repo: Repo): Promise<Live | null> {
    if (!(await answers(repo))) return null;
    try {
      const { lives = [] } = repo;
      let live: Live;
      if (repo.flyApp) {
        const ref = await fly.imageOf(repo.flyApp);
        if (!ref) return null;
        const toml = howToRun(repo, await tracked(repo))?.files["fly.toml"] ?? readFileSync(path.join(repo.path, "fly.toml"), "utf8");
        live = { ref, host: "fly", toml, commit: lives.length ? null : (repo.shipped ?? null), at: Date.now() };
      } else {
        const d = await vercel.serving(new URL(repo.liveUrl!).host);
        live = { ref: (d.id ?? d.uid)!, host: "vercel", commit: d.meta?.launchpadCommit ?? d.meta?.githubCommitSha ?? null, at: d.createdAt ?? Date.now() };
      }
      const known = lives.find((l) => l.ref === live.ref);
      remember(repo.id, known ?? live);
      return known ?? live;
    } catch (e) {
      console.warn(`Couldn't note what ${repo.name} runs now:`, (e as Error).message);
      return null;
    }
  }

  /** An earlier version goes online again as it was built then. With `code`, the folder follows, so that the next Ship doesn't undo it. */
  private async goBack(repo: Repo, to: Live, code: boolean) {
    this.stage("deploy", "Putting the earlier version back");
    if (to.host === "vercel") {
      if (!repo.vercelProjectId) throw new Error("This app isn't on Vercel any more.");
      await vercel.promote(repo.vercelProjectId, to.ref, this.signal);
    } else {
      if (!repo.flyApp || !to.toml) throw new Error("This app isn't on Fly.io any more.");
      const dir = fly.exportFiles(repo.path, [], { files: { "fly.toml": to.toml }, web: true });
      try {
        const r = await fly.deploy(repo.flyApp, dir, this.log, this.signal, to.ref);
        if (!r.ok) throw new Error(`Fly.io couldn't start the earlier version:\n${redact(r.log).slice(-1000)}`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      await fly.power(repo.flyApp, true).catch(() => {});
    }
    // It's online from here on, whatever happens to the folder.
    remember(repo.id, to);
    repos.update(repo.id, { shipped: to.commit ?? undefined, setup: undefined });
    // A deploy that never got anything online doesn't get the older version to its name.
    if (this.req.back || this.run.commit) runs.update(this.id, { commit: to.commit ?? undefined });
    const problem = repo.liveUrl ? await this.confirmLive(repo, repo.liveUrl, null) : await this.confirmRunning(repo.flyApp!);
    if (problem) throw new Error(problem);
    // What was already wrong in it isn't news: nothing should set out to fix it again by itself.
    if (repo.liveUrl) await this.tryIt(repos.get(repo.id)!, true);
    const folder = code ? await this.folderTo(repo, to) : "The folder still has the newer work, so fix that before you press Ship.";
    runs.update(this.id, { summary: `The version from ${new Date(to.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })} is back online. ${folder} Data the app saved isn't changed by this.` });
  }

  /** Makes the folder match, as a new commit, unless there's other work in it. Says which it was. */
  private async folderTo(repo: Repo, to: Live): Promise<string> {
    const keep = (why: string) => `I left the folder alone because ${why}, so the next Ship puts the newer code online again.`;
    if (!to.commit || !(await git(repo.path, ["cat-file", "-e", `${to.commit}^{commit}`]).then(() => true, () => false))) return keep("I don't know which code that version was");
    if ((await git(repo.path, ["status", "--porcelain"])).trim()) return keep("it has changes that aren't committed");
    const before = (await git(repo.path, ["rev-parse", "HEAD"])).trim();
    const changed = await goTo(repo.path, before, to.commit);
    if (changed.length) {
      await commitAll(repo, "Go back to an earlier version");
      const after = (await git(repo.path, ["rev-parse", "HEAD"])).trim();
      runs.update(this.id, { snapshot: this.run.snapshot ?? before, after, changed });
      if (await remoteOf(repo.path)) await push(repo).catch((e) => this.notice(`GitHub doesn't have this yet: ${redact((e as Error).message)}`, "warn"));
    }
    repos.update(repo.id, { shipped: (await git(repo.path, ["rev-parse", "HEAD"])).trim() });
    return "The folder matches it, and the newer code is still in its history.";
  }

  /** Scans, uploads and, with auto-debug on, has a failure looked into and tries again. */
  private async deliver(repo: Repo, host: string, github: string | null, send: (files: string[]) => Promise<Sent>, page: boolean) {
    // Only a fix can be worse than what it fixes: new faults in work the person asked for are theirs to judge.
    const keys = () => (repos.get(repo.id)!.tried?.faults ?? []).map((f) => f.key);
    let had = this.mended ? new Set([...(this.req.outage?.faults ?? []).map((f) => f.key), ...keys()]) : null;
    for (;;) {
      this.stage("deploy");
      const files = await tracked(repo);
      assertNoLeaks(repo, files);
      await this.visitorsPay(repo);
      this.sent = true;
      const result = await send(files);
      this.down = Boolean(result.problem);
      const mayMend = (this.req.debug ?? settings.get("autoDebug", true)) && this.mended < 2;
      if (result.ok) {
        const commit = (await git(repo.path, ["rev-parse", "HEAD"])).trim();
        repos.update(repo.id, { shipped: commit });
        runs.update(this.id, { commit });
        const faults = page ? await this.tryIt(repos.get(repo.id)!) : [];
        const seen = repos.get(repo.id)!;
        this.worse = Boolean(had && this.good && keys().some((k) => !had!.has(k)));
        had ??= new Set(keys());
        if (result.live) {
          const live = { ...result.live, commit: seen.shipped!, at: Date.now(), faults: !page || seen.tried?.blind ? undefined : keys().length };
          remember(repo.id, live);
          if (!this.worse) [this.good, this.goodIsOurs] = [live, true];
        }
        if (!faults.length) return;
        this.notice(`It's online, but something in it doesn't work. ${inShort(faults)}`, "warn");
        if (!mayMend) return;
        // It is online and mostly working, so not managing to fix this isn't a failed deploy.
        try {
          await this.mend(repo, host, inShort(faults), await this.clues(repo, faults));
        } catch (e) {
          this.signal.throwIfAborted();
          return this.notice(`I couldn't fix it: ${redact((e as Error).message)}`, "warn");
        }
        continue;
      }
      // It never worked, so it can't be said to have gone down later.
      if (result.problem) repos.update(repo.id, { up: false, downAt: null });
      const problem = result.problem ?? `${host} couldn't build or start it:\n${redact(result.log).slice(-1500)}`;
      if (!mayMend) throw new Error(problem);
      await this.mend(repo, host, problem, await this.clues(repo, [], result.log));
    }
  }

  /** Goes through the live app as a visitor would. Gives back what's broken that nobody has worked on yet. */
  private async tryIt(repo: Repo, quiet = false): Promise<Fault[]> {
    if (!repo.liveUrl) return [];
    this.stage("live", "Trying it out in a browser");
    const faults = await tryOut(repo.liveUrl, this.signal).catch((e) => (this.signal.throwIfAborted(), console.warn(`Trying ${repo.name} failed:`, (e as Error).message), null));
    // After a fix, the same fault again means the fix didn't work, so it's looked at once more.
    const news = noteFaults(repo, faults, this.mended > 0 || this.req.debug);
    return quiet ? [] : news;
  }

  /** What whoever fixes it gets to see: what a visitor saw, how Launchpad runs it, and the telling part of the log. */
  private async clues(repo: Repo, faults: Fault[], log?: string) {
    // Files Launchpad wrote for the deploy aren't in the repo, so they have to be shown.
    const setup = repo.flyApp ? Object.entries(howToRun(repo, await tracked(repo))?.files ?? {}).map(([name, text]) => `${name}, written by Launchpad because the repo has none (add your own to change it):\n${text}`).join("\n") : "";
    const said = log ?? (repo.flyApp ? await this.flyLog(repo.flyApp) : "");
    return [faults.length && `What a browser found when it went through the live app:\n${redact(inFull(faults))}`, setup, evidence(redact(said))].filter(Boolean).join("\n\n");
  }

  /* ---------- Auto-debug ---------- */

  private mended = 0;
  private mender: { task: Task; candidate: Candidate; said: string } | null = null;

  /**
   * Looks into a failed deploy and changes the code. The first try goes to the cheapest model
   * likely to manage, with only the telling part of the log; a second to a stronger one that
   * hears what the first concluded. Leaves the change committed and pushed, or throws.
   */
  private async mend(repo: Repo, host: string, problem: string, log: string) {
    const absent = [...new Set([...repo.neededSecrets.map((s) => s.name), ...(repo.analysis?.envNames ?? [])])].filter((n) => log.includes(n) && !vault.has(`repo:${repo.id}`, n));
    if (absent.length) throw new Error(`${problem}\nIts log mentions ${absent.join(", ")}, which ${absent.length > 1 ? "aren't" : "isn't"} under Secrets. Add ${absent.length > 1 ? "them" : "it"}, then press Ship. No model was used.`);
    const blocked = await sandboxProblem();
    if (blocked) throw new Error(`${problem}\n${blocked}`);
    let providers = await this.providers();
    this.notice(`${this.mended++ ? "It still isn't right, so a stronger model is taking over" : "Working out what went wrong"}: ${problem.split("\n")[0].slice(0, 300)}`, "warn");
    if (!this.run.snapshot) runs.update(this.id, { snapshot: await snapshot(repo.path, this.id) });

    const first = this.mender;
    const up = first && escalate(first.task, first.candidate, new Set([`${first.candidate.model}:${first.candidate.effort}`]), providers, "balanced", this.cap() ?? undefined);
    const task = up?.task ?? toTask({ level: 3, size: 1 }, 20_000);
    this.chosen = first ? "balanced" : "cheap";
    let candidate: Candidate;
    if (up) {
      candidate = up.route.chosen;
      runs.update(this.id, { route: up.route });
      this.emit("route", up.route);
    } else candidate = this.route(task, providers);
    let ask = `This app was deployed to ${host} and doesn't work there: ${problem.split("\n")[0]}

Find the cause before changing anything, starting from the evidence below, and make the smallest change that fixes it. It may run fine on a developer's computer: think of the address and port it listens on, files, packages, programs or certificates missing from the image, settings that only exist locally, and work done before it starts answering. If the cause isn't in this repo, change nothing and say what the person has to do.
${first ? `\nAnother model tried first and the result still fails. It said:\n<earlier>\n${first.said.slice(0, 3000)}\n</earlier>\n` : ""}
<evidence>
${log}
</evidence>`;
    let said = "";
    let session: Session | null = null;
    for (let tries = 0, repaired = false; ; ) {
      this.stage("build", `${candidate.label} is looking into it`);
      try {
        said = redact(await (session ??= this.session(repo, candidate)).send(ask));
      } catch (e) {
        this.signal.throwIfAborted();
        await noteFailure(candidate.provider, e as Error);
        providers = providers.filter((p) => p !== candidate.provider);
        if (this.overCap() || !providers.length || tries++) throw e;
        this.notice(`${candidate.label} couldn't continue: ${redact((e as Error).message).slice(0, 300)}`, "warn");
        candidate = this.route(task, providers);
        session = null;
        continue;
      }
      const change = await changedSince(repo.path, this.run.snapshot!, `${this.id}-after`);
      runs.update(this.id, { summary: said, after: change.now, changed: change.files });
      this.stage("check");
      const check = await this.check(repo);
      if (check.ok) break;
      if (repaired) throw new Error(`The fix for the ${host} deploy broke the local check. Send a follow-up prompt to keep going.`);
      repaired = true;
      ask = repairPrompt("The check", check.output);
    }
    this.mender = { task, candidate, said };
    this.stage("commit");
    if (!(await commitAll(repo, `Fix the ${host} deploy`))) throw new Error(`${problem}\n\n${said}`);
    if (await remoteOf(repo.path)) await push(repo);
  }

  /** A live app stopped working. A restart comes first, since it's free; a model only if that isn't enough. */
  private async recover(repo: Repo) {
    const { seen, again, faults = [] } = this.req.outage!;
    this.stage("check", "Looking at what went wrong");
    const app = repo.flyApp;
    if (app && !again && !faults.length) {
      this.notice(`${seen} Restarting it first.`, "warn");
      await fly.restart(app);
      const still = repo.liveUrl ? await this.confirmLive(repo, repo.liveUrl, null) : await this.confirmRunning(app);
      if (!still) return void runs.update(this.id, { summary: "It stopped working, and restarting it was enough. No model was used. If it happens again within a day, a model will look for the cause." });
    }
    // Fixing it means deploying the folder, which may hold work that isn't ready for that.
    if ((await git(repo.path, ["status", "--porcelain"])).trim() || !(await isOnline(repo))) throw new Error(`${seen} The folder isn't the version that's online, so I left the code alone. Press Ship to put them online, or Debug to have a model look.`);
    // Launchpad may have learned to set apps up better since. That's free to try, and shipping looks again for what's left.
    const how = app ? howToRun(repo, await tracked(repo)) : null;
    if (how && repo.setup !== fingerprint(how)) this.notice(`${seen} Launchpad sets apps like this up differently now, so I'm putting it online again before asking a model.`, "warn");
    else await this.mend(repo, app ? "Fly.io" : "Vercel", seen, await this.clues(repo, faults));
    await this.ship(repo.id, "Fix an outage");
    if (!this.mended && !repos.get(repo.id)!.tried?.faults.length) runs.update(this.id, { summary: `${seen}\n\nPutting it online again with Launchpad's current setup fixed it. No model was used.` });
  }

  /** "Deployed" means a stranger's phone can open it, so test exactly that. */
  private async confirmLive(repo: Repo, url: string, github: string | null, patience = 180_000): Promise<string | null> {
    this.stage("live", url);
    let last = "";
    for (const until = Date.now() + (endpoints.liveScheme === "http" ? 1500 : patience); Date.now() < until; ) {
      this.signal.throwIfAborted();
      try {
        await asVisitor(repo, url);
        repos.update(repo.id, { liveUrl: url });
        runs.update(this.id, { url });
        if (github && repo.origin === "created") await gh(["repo", "edit", github, "--homepage", url]).catch(() => {});
        this.notice(`Live at ${url}`);
        return null;
      } catch (e) {
        last = /timeout/i.test((e as Error).name) ? "it never answers" : (e as Error).message === "fetch failed" ? "nothing answers there" : (e as Error).message;
        await sleep(endpoints.liveScheme === "http" ? 300 : 3000, this.signal);
      }
    }
    repos.update(repo.id, { liveUrl: url });
    return `It deployed to ${url}, but ${last}.`;
  }

  /* ---------- Models ---------- */

  private priority = (): Priority => this.chosen;
  private cap = (): number | null => (this.req.cap !== undefined ? this.req.cap : settings.get<number | null>("cap", 5));
  private overCap = () => Boolean(this.cap() && this.run.cost >= this.cap()!);

  private async providers() {
    const p = await availableProviders();
    if (!p.length) throw new Error("No AI is connected. Sign in to one in Settings.");
    if (p.includes("chatgpt")) await readPlan();
    return p;
  }

  private route(task: Task, providers: Provider[]): Candidate {
    const manual = this.req.manual && providers.includes(this.req.manual.provider) ? this.req.manual : undefined;
    const route = choose(task, providers, this.priority(), { cap: this.cap() ?? undefined, manual });
    runs.update(this.id, { route });
    this.emit("route", route);
    return route.chosen;
  }

  private spend = (s: { cost: number; input: number; cached?: number; output: number }) => {
    const r = this.run;
    runs.update(this.id, { cost: r.cost + s.cost, tokensIn: r.tokensIn + s.input, tokensCached: (r.tokensCached ?? 0) + (s.cached ?? 0), tokensOut: r.tokensOut + s.output });
    // Checked here, not per agent, so a whole team shares one limit.
    if (s.cost && this.overCap()) throw new AgentError(this.capMessage());
  };
  private capMessage = () => `This run reached your $${this.cap()!.toFixed(2)} spending limit. The work so far is kept.`;

  /** Looking into something broken, by request or because a deploy just failed. */
  private get debugging() {
    return this.req.auto === "debug" || Boolean(this.req.debug || this.req.outage) || this.mended > 0;
  }

  private session(repo: Repo, c: Candidate, agent?: string): Session {
    return openSession(c, this.opening(repo, agent));
  }
  private opening(repo: Repo, agent?: string): Parameters<typeof openSession>[1] {
    if (this.overCap()) throw new AgentError(this.capMessage());
    return {
      repo,
      system: systemFor(repo, this.req.mode, this.req.plan, this.look, this.debugging),
      readOnly: this.req.mode === "ask",
      signal: this.signal,
      onSpend: this.spend,
      // In a team the lead hears it, since only the lead can move work between parts.
      ...(agent ? {} : { waiting: this.waiting, inbox: this.inbox }),
      files: this.files,
      onText: (text) => ((this.midway = false), this.say(text, agent)),
      onThinking: (text) => this.emit("thinking", agent ? { text, agent } : { text }),
      onTool: (e) => {
        this.steps++;
        this.midway = true;
        this.emit("tool", agent ? { ...e, agent } : e);
      },
    };
  }

  /** "It's still broken" right after a run is a verdict on that run's model. */
  private learnFromComplaint(last?: Run) {
    if (!last?.route || last.mode === "ask" || last.state !== "succeeded" || last.feedback || Date.now() - last.startedAt > 3 * 3600_000) return;
    if (/\b(still|again|didn'?t|doesn'?t|not) (work|fix|broken|there|show|right)|\bbroken\b|\bsame (bug|error|issue|problem)\b/i.test(this.req.prompt)) {
      recordOutcome(last.route.chosen.model, last.route.chosen.effort, last.route.difficulty, false, 0.5);
    }
  }
}

/** Opens the app like a stranger's phone would, and throws what's wrong with it. */
async function asVisitor(repo: Repo, url: string) {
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
const answers = (repo: Repo): Promise<boolean> =>
  repo.liveUrl ? asVisitor(repo, repo.liveUrl).then(() => true, () => false) : repo.flyApp ? fly.listMachines(repo.flyApp).then((m) => m.some((x) => x.state === "ready"), () => false) : Promise.resolve(false);
/** Puts a version first in the list of those that were online. */
const remember = (id: string, live: Live) => repos.update(id, { lives: [live, ...(repos.get(id)!.lives ?? []).filter((l) => l.ref !== live.ref)].slice(0, 10) });
const tracked = async (repo: Repo) => (await git(repo.path, ["ls-files", "-z"])).split("\0").filter(Boolean);
const howToRun = (repo: Repo, files: string[]) => recipe(repo.path, files, { server: Boolean(repo.analysis?.framework || repo.analysis?.stack.some((s) => /^(Express|Fastify|Koa|Hono|NestJS|Apollo-server|FastAPI|Flask|Django|Starlette|Tornado|Aiohttp|Quart)$/.test(s))) });
const fingerprint = (how: Recipe) => createHash("sha256").update(JSON.stringify(how.files)).digest("hex").slice(0, 16);
/** Whether the folder's last commit is what's online. Ships from before that was written down count if nothing was committed since. */
async function isOnline(repo: Repo) {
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
const hostOf = (repo: Repo, plan: Analysis | null): "fly" | "vercel" => (repo.template ? (repo.template === "service" ? "fly" : "vercel") : (repo.host ?? (plan?.target === "fly" && plan.automatic ? "fly" : "vercel")));
/** Everywhere shipping puts it. Only GitHub, when the rest is by hand or there's nothing to put online. */
const servicesOf = (repo: Repo): HostedService[] =>
  repo.template || repo.host || repo.analysis?.automatic ? ["github", ...(repo.template === "fullstack" || repo.neonProjectId ? ["neon" as const] : []), hostOf(repo, repo.analysis)] : ["github"];

class GitError extends Error {}

/** How a deploy went. `problem` says it in a sentence; `setup` is what Launchpad added for it. */
interface Sent { ok: boolean; log: string; problem?: string; live?: Pick<Live, "ref" | "host" | "toml"> }

const Part = z.object({ name: z.string().min(1).transform((s) => s.slice(0, 60)), task: z.string().min(1), files: z.array(z.string()).default([]), level: z.number().catch(3).transform((n) => Math.max(1, Math.min(5, n))), size: z.number().catch(3).transform((n) => Math.max(1, Math.min(5, n))) });
type Part = z.infer<typeof Part>;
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

const subject = (prompt: string) => {
  const line = prompt.trim().split("\n")[0].replace(/\s+/g, " ");
  return line.length > 72 ? `${line.slice(0, 69).replace(/\s\S*$/, "")}…` : line;
};
const slugOf = (repo: Repo) => path.basename(repo.path).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-|-$/g, "") || "app";

export async function estimateTokens(root: string, files: string[]) {
  let bytes = 0;
  for (const f of files) {
    if (!/\.(tsx?|jsx?|mjs|cjs|py|css|html|md|json|sql|go|rs|java|cpp|cc|c|h|hpp|swift|rb|vue|svelte)$/.test(f) || /lock\.json$/.test(f)) continue;
    const s = statSync(path.join(root, f), { throwIfNoEntry: false });
    if (s && s.size < 400_000) bytes += s.size;
  }
  return Math.round(bytes / 3.6);
}

export async function undo(runId: string) {
  const run = runs.get(runId);
  if (!run?.repoId || !run.snapshot || !run.after || run.mode !== "edit") throw new Error("That run can't be undone.");
  if (run.undone) throw new Error("That run is already undone.");
  if (busy(run.repoId)) throw new Error("Wait for the current run to finish first.");
  const repo = repos.get(run.repoId)!;
  if (repo.self && releasing()) throw new Error("Wait for the release to finish first.");
  const waiting = repo.self ? await change(repo) : null;
  if (waiting && waiting.state !== "open") throw new Error("That's already released. Ask for it to be taken out instead.");
  const files = await restore(repo.path, run.snapshot, run.after, `${runId}-undo`);
  // The pull request has to lose it too, or releasing it would still bring the change.
  if (waiting && (await commitAll(repo, `revert: ${subject(run.prompt)}`))) {
    await stopTesting();
    await push(repo);
    await testPushed(repo, waiting.url);
  }
  runs.update(runId, { undone: true });
  if (run.route) recordOutcome(run.route.chosen.model, run.route.chosen.effort, run.route.difficulty, false);
  // If the change was already shipped, ship its reversal too.
  const shipped = repo.autoShip && !repo.paused?.length && run.state === "succeeded" && files.length > 0;
  return { files, run: shipped ? start({ mode: "ship", repoId: repo.id, prompt: `Undo: ${subject(run.prompt)}` }) : null };
}

/** Carries on with a request that was stopped or failed part-way, from the files as they are now. */
export function resume(runId: string): Run {
  const was = runs.get(runId);
  if (!was || was.auto || was.mode === "ship" || (was.state !== "cancelled" && was.state !== "failed")) throw new Error("There's nothing to continue there.");
  const repo = was.repoId ? repos.get(was.repoId) : undefined;
  if (was.repoId && !repo) throw new Error("That repo is no longer tracked.");
  if (repo && runs.inChat(repo.id, was.thread, 1)[0]?.id !== was.id) throw new Error("Something else was asked after that. Send it as a new request instead.");
  const added = (was.notes ?? []).filter((n) => n.kind === "add");
  const said = events.after(was.id, 0).flatMap((e) => (e.type === "text" && !e.data.agent ? [e.data.text] : [])).join("").trim().slice(-6000);
  const about = [
    `An earlier try at this request ended part-way${was.state === "failed" ? `: ${was.error}` : ", because the person stopped it. They now want it finished."}`,
    was.mode === "create" && "It was building a new app from its template, so start with AGENTS.md.",
    was.changed.length > 0 && !was.undone && `It had changed these files, which are still there:\n${was.changed.slice(0, 100).map((f) => `- ${f}`).join("\n")}`,
    said && `The end of what it said while working:\n<progress>\n${said}\n</progress>`,
    ...added.map(wording),
    "Look at what's in the files before you begin, keep what's sound and finish the rest rather than starting over.",
  ].filter(Boolean).join("\n\n");
  return start({
    ...was.asked, thread: was.thread, mode: !repo ? "create" : was.mode === "create" ? "edit" : was.mode, repoId: repo?.id, prompt: [was.prompt, ...(repo ? [] : added.map((n) => n.text))].filter(Boolean).join("\n\n"),
    files: [...(was.files ?? []), ...added.flatMap((n) => n.files ?? [])].map((f) => f.id), plan: was.plan, follows: was.follows, resumes: was.id, about,
  });
}

/** Puts the folder back to how a run left it. It's kept as a run itself, so it can be looked at and undone. */
export async function rollback(runId: string) {
  const to = runs.get(runId);
  if (!to?.repoId || !to.after) throw new Error("There's no checkpoint there.");
  if (busy(to.repoId)) throw new Error("Wait for the current run to finish first.");
  const repo = repos.get(to.repoId)!;
  // Its earlier snapshots can be older than what's been released since.
  if (repo.self) throw new Error("Launchpad itself can't go back this way. Undo the last change, or ask for it to be taken out.");
  const run = blank();
  const before = await snapshot(repo.path, run.id);
  const changed = await goTo(repo.path, before, to.after);
  if (!changed.length) throw new Error("The folder is already as it was then.");
  const { now } = await changedSince(repo.path, before, `${run.id}-after`);
  runs.insert({ ...run, thread: to.thread, repoId: repo.id, prompt: `Go back to: ${subject(to.prompt) || "an earlier version"}`, state: "succeeded", finishedAt: Date.now(), snapshot: before, after: now, changed, summary: `${changed.length} ${changed.length === 1 ? "file is" : "files are"} back to how ${changed.length === 1 ? "it was" : "they were"} then. The database isn't changed by this.` });
  return { run: repo.autoShip && !repo.paused?.length ? start({ mode: "ship", repoId: repo.id, prompt: `Go back to: ${subject(to.prompt)}` }) : null };
}

/** Puts a version that was online before back there: the one before this, or the one asked for. */
export function goBackLive(repoId: string, ref?: string) {
  const { lives = [] } = repos.get(repoId)!;
  const to = ref ? lives.find((l) => l.ref === ref) : lives[1];
  if (!to) throw new Error("There's no earlier version to go back to yet. Launchpad keeps the last ten from here on.");
  return start({ mode: "ship", repoId, prompt: "Go back to an earlier version", back: to });
}

export function rate(runId: string, feedback: "good" | "bad") {
  const run = runs.get(runId);
  if (!run?.route || run.feedback) return;
  recordOutcome(run.route.chosen.model, run.route.chosen.effort, run.route.difficulty, feedback === "good");
  runs.update(runId, { feedback });
}

