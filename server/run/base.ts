import { AgentError, openSession, type Arrival, type Session } from "../agent/index.ts";
import { availableProviders } from "../connections.ts";
import { events, repos, runs, settings } from "../db.ts";
import { systemFor, withPlan } from "../prompts.ts";
import { expand, placeFiles } from "../files.ts";
import { LABEL, readPlan, when } from "../limits.ts";
import { onPlan } from "../plans.ts";
import { choose, recordOutcome, type Task, worthWaiting } from "../router.ts";
import { redact } from "../scan.ts";
import type { Attached, Candidate, Priority, Provider, Repo, Run, RunEvent, Stage } from "../types.ts";
import { bus, type RunRequest, LOOK, nudges, wording } from "./common.ts";

/** Longer than this and it's better to say so than to stand still. */
const LONG_WAIT = 6 * 3600_000;
const teams = new Set<Provider>();

/** One run: what it says, what it's told while it works, what it spends and which model it opens. */
export abstract class Base {
  protected id: string;
  protected req: RunRequest;
  protected signal: AbortSignal;
  /** Unsent text per agent; "" is the lead, or the only one. */
  protected text = new Map<string, string>();
  protected timer: NodeJS.Timeout | undefined;
  protected chosen: Priority = "balanced";
  /** What the model is asked, with a saved command written out and any approved plan included. */
  protected request: string;

  constructor(id: string, req: RunRequest, signal: AbortSignal) {
    this.id = id;
    const repo = req.repoId ? repos.get(req.repoId) : undefined;
    this.req = { ...req, prompt: expand(this.run.prompt, repo?.path) };
    const planned = req.follows ? runs.get(req.follows) : undefined;
    this.request = planned ? withPlan(this.req.prompt, planned, Boolean(req.plan)) : this.req.prompt;
    this.signal = signal;
  }

  protected get run() {
    return runs.get(this.id)!;
  }
  protected emit<T extends RunEvent["type"]>(type: T, data: Extract<RunEvent, { type: T }>["data"]) {
    if (type !== "text") this.flush();
    bus.emit(this.id, events.add(this.id, type, data));
  }
  /** Tokens arrive one by one; store and send them a few times a second. */
  protected say = (t: string, agent = "") => {
    this.text.set(agent, (this.text.get(agent) ?? "") + t);
    this.timer ??= setTimeout(() => this.flush(), 200);
  };
  protected flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (const [agent, text] of this.text) bus.emit(this.id, events.add(this.id, "text", agent ? { text, agent } : { text }));
    this.text.clear();
  }
  protected stage(stage: Stage, detail?: string) {
    this.signal.throwIfAborted();
    runs.update(this.id, { stage, doing: detail, passed: [...new Set([...(this.run.passed ?? []), stage])] });
    this.emit("stage", { stage, detail });
  }
  protected notice(text: string, tone: "info" | "warn" | "error" = "info") {
    this.emit("notice", { text: redact(text), tone });
  }
  protected log = (text: string) => this.emit("log", { text: redact(text).slice(0, 8000) });
  protected need(what: string) {
    runs.update(this.id, { needs: [...new Set([...this.run.needs, what])] });
  }

  /** A review that looks and changes nothing. Halfway through its budget it's told to wrap up, since one that runs out has nothing to show. */
  protected get look() {
    return this.req.auto === "review" && Boolean(this.req.plan);
  }
  protected steps = 0;
  protected midway = false;
  protected told = false;
  /** A change at one spot. The model is told only what that needs. */
  protected small = false;
  protected enough = () => this.midway && !this.told && (this.look ? this.run.cost > LOOK / 2 || this.steps >= 40 : this.small && this.steps >= 15);

  protected waiting = () => this.enough() || Boolean(this.run.notes?.some((n) => !n.read));
  /** Hands over what the person added since the model last looked. */
  protected inbox = (): Arrival | null => {
    if (this.enough()) {
      this.told = true;
      if (this.small) return { text: "This was meant as a small change, and it has taken 15 steps. If you've found the place, make the change, run the check and finish. If it's larger than it sounded, carry on and do it properly, without reading more than it needs.", files: [] };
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
  protected files = (): Attached[] => [...(this.run.files ?? []), ...(this.run.notes ?? []).filter((n) => n.read).flatMap((n) => n.files ?? [])];
  /** The request with everything added so far, for a model that wasn't there to hear it. */
  protected sofar = (prompt: string) => [prompt, ...(this.run.notes ?? []).filter((n) => n.read).map(wording)].join("\n\n");

  protected mended = 0;
  protected mender: { task: Task; candidate: Candidate; said: string } | null = null;

  /* ---------- Models ---------- */

  protected priority = (): Priority => this.chosen;
  protected cap = (): number | null => (this.req.cap !== undefined ? this.req.cap : settings.get<number | null>("cap", 5));
  protected overCap = () => Boolean(this.cap() && this.run.cost >= this.cap()!);

  protected async providers() {
    const p = await availableProviders();
    if (!p.length) throw new Error("No AI is connected. Sign in to one in Settings.");
    if (p.includes("chatgpt")) await readPlan();
    return p;
  }

  protected route(task: Task, providers: Provider[]): Candidate {
    const manual = this.req.manual && providers.includes(this.req.manual.provider) ? this.req.manual : undefined;
    const route = choose(task, providers, this.priority(), { cap: this.cap() ?? undefined, manual });
    runs.update(this.id, { route });
    this.emit("route", route);
    return route.chosen;
  }

  protected spend = (s: { cost: number; input: number; cached?: number; output: number }) => {
    const r = this.run;
    runs.update(this.id, { cost: r.cost + s.cost, tokensIn: r.tokensIn + s.input, tokensCached: (r.tokensCached ?? 0) + (s.cached ?? 0), tokensOut: r.tokensOut + s.output });
    // Checked here, not per agent, so a whole team shares one limit.
    if (s.cost && this.overCap()) throw new AgentError(this.capMessage());
  };
  protected capMessage = () => `This run reached your $${this.cap()!.toFixed(2)} spending limit. The work so far is kept.`;

  /** Looking into something broken, by request or because a deploy just failed. */
  protected get debugging() {
    return this.req.auto === "debug" || Boolean(this.req.debug || this.req.outage) || this.mended > 0;
  }

  protected session(repo: Repo, c: Candidate, agent?: string, besides: Partial<Parameters<typeof openSession>[1]> = {}): Session {
    return openSession(c, { ...this.opening(repo, agent), ...besides });
  }
  protected opening(repo: Repo, agent?: string): Parameters<typeof openSession>[1] {
    if (this.overCap()) throw new AgentError(this.capMessage());
    return {
      repo,
      system: systemFor(repo, this.req.mode, this.req.plan, this.look, this.debugging, undefined, this.small),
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

  /* ---------- Waiting for a better model ---------- */

  private rest = (ms: number) => new Promise<void>((resolve) => {
    const done = () => (clearTimeout(timer), this.signal.removeEventListener("abort", done), nudges.delete(this.id), resolve());
    const timer = setTimeout(done, ms);
    nudges.set(this.id, done);
    this.signal.addEventListener("abort", done, { once: true });
  });

  /**
   * Stands still while the model this needs is out of its allowance and nothing else is up to it.
   * True once it has waited. A wait of days ends the run instead, which can be picked up later.
   */
  protected async holdOut(task: Task, providers: Provider[], had?: Candidate): Promise<boolean> {
    if (this.req.mode === "ask" || this.req.auto) return false;
    let waited = false;
    for (;;) {
      if (this.run.asked?.weaker) return waited;
      const wait = worthWaiting(task, providers, this.priority(), { cap: this.cap() ?? undefined, had, manual: this.req.manual });
      if (!wait) break;
      const { until, provider, other } = wait;
      const weaker = other && { label: other.label, success: other.success };
      const why = `Your ${LABEL[provider]} is at its limit until ${when(until)}`;
      const instead = weaker ? `${weaker.label} could go on now, but is only about ${Math.round(weaker.success * 100)}% likely to manage this` : "No other connected model can take this";
      runs.update(this.id, { waiting: { why, until, weaker } });
      if (until - Date.now() > LONG_WAIT) throw new AgentError(`${why}. ${instead}. Press Continue once it's back${weaker ? ", or go on with the weaker model" : ""}.`);
      if (!waited) this.notice(`${why}. ${instead}, so this waits and then carries on by itself.`, "warn");
      waited = true;
      // Looked at again now and then: the clock jumps when the computer sleeps, and an allowance can come back early.
      await this.rest(Math.max(200, Math.min(60_000, until - Date.now() + 2000)));
      this.signal.throwIfAborted();
      if (providers.includes("chatgpt")) await readPlan(5 * 60_000);
    }
    if (waited) {
      runs.update(this.id, { waiting: null });
      this.notice("Carrying on.");
    }
    return waited;
  }

  /** One team at a time on each plan: three at once empty a five-hour allowance in minutes, and then none of them finishes. */
  protected async inTurn<T>(plan: Provider, work: () => Promise<T>): Promise<T> {
    if (!onPlan(plan)) return work();
    while (teams.has(plan)) {
      const why = `Another app's team is working on your ${LABEL[plan]}`;
      if (this.run.waiting?.why !== why) this.notice(`${why}. This one starts when that's done, so that both can finish.`);
      runs.update(this.id, { waiting: { why, until: null, weaker: null } });
      await this.rest(1000);
      this.signal.throwIfAborted();
    }
    teams.add(plan);
    runs.update(this.id, { waiting: null });
    try {
      return await work();
    } finally {
      teams.delete(plan);
    }
  }

  /** "It's still broken" right after a run is a verdict on that run's model. */
  protected learnFromComplaint(last?: Run) {
    if (!last?.route || last.mode === "ask" || last.state !== "succeeded" || last.feedback || Date.now() - last.startedAt > 3 * 3600_000) return;
    if (/\b(still|again|didn'?t|doesn'?t|not) (work|fix|broken|there|show|right)|\bbroken\b|\bsame (bug|error|issue|problem)\b/i.test(this.req.prompt)) {
      recordOutcome(last.route.chosen.model, last.route.chosen.effort, last.route.difficulty, false, 0.5);
    }
  }
}
