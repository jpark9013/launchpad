import { existsSync } from "node:fs";
import path from "node:path";
import { forget, goOn, holds, keep, keptFor, type Kept, type Session } from "../agent/index.ts";
import { runs, settings } from "../db.ts";
import { noteFault } from "../faults.ts";
import { changedSince, isRepo, snapshot, trackedAndNew } from "../git.ts";
import { ownerAi, repair } from "../guardrail.ts";
import { nextPrompt, repairPrompt, systemFor, takeoverPrompt, triedPrompt } from "../prompts.ts";
import { isSolid } from "../instructions.ts";
import { type Began, putBack, shelve, takeOut } from "../library.ts";
import { noteFailure } from "../limits.ts";
import { escalate, recordOutcome, type Task } from "../router.ts";
import { runSandboxed } from "../sandbox.ts";
import { lendStarter, restoreGate } from "../scaffold.ts";
import { redact, scanFiles } from "../scan.ts";
import { lend } from "../skills.ts";
import { settle, type Size, toTask } from "../triage.ts";
import type { Candidate, Choice, Provider, Repo, Run, Trial } from "../types.ts";
import { Trier } from "./trial.ts";
import { staff, chatOf, asWarm, isWeb, needsPackages, GitError } from "./common.ts";

/** The model works, the check runs, and what fails goes back. */
export abstract class Builder extends Trier {
  /** The conversation from the last request in this chat, if this one can go on with it, and what to say to it. */
  protected last: { kept: Kept; message: string } | null = null;
  protected rules = (repo: Repo, small = this.small) => systemFor(repo, this.req.mode, this.req.plan, false, this.debugging, "", small);
  protected async lastTalk(repo: Repo, history: Run[], besides: (string | false | undefined)[]) {
    const from = (small: boolean) => keptFor(chatOf(repo, this.run.thread), this.req.mode === "ask", this.rules(repo, small));
    // A small change can go on from any conversation, but a larger one not from one that was told to keep it small.
    const kept = this.req.auto || !isRepo(repo.path) ? null : (from(this.small) ?? (this.small ? from(false) : null));
    if (!kept) return null;
    const { files } = await changedSince(repo.path, kept.after, `${this.id}-since`);
    // With this much changed, what it remembers would mislead it more than it saves.
    if (files.length > 60) return null;
    return { kept, message: [nextPrompt(this.request, history.filter((r) => r.startedAt > kept.at), files), ...besides].filter(Boolean).join("\n\n") };
  }
  /** What a conversation that goes on was told when it began. */
  protected heard = new WeakMap<Session, string>();
  /** Keeps the conversation for the next request in this chat. */
  protected async hold(repo: Repo, session: Session, route: Candidate) {
    if (this.req.auto || !isRepo(repo.path)) return;
    const after = this.run.after ?? (await snapshot(repo.path, `${this.id}-after`));
    keep(chatOf(repo, this.run.thread), { session, route, readOnly: this.req.mode === "ask", told: this.heard.get(session) ?? this.rules(repo), after });
  }

  /** Where the run this carries on began, if the folder is still as it left it. What it changed then counts, ships and is undone with the rest. */
  protected async resumed(repo: Repo) {
    const was = this.req.resumes ? runs.get(this.req.resumes) : undefined;
    if (!was?.snapshot || !was.after) return null;
    return (await changedSince(repo.path, was.after, this.id)).files.length ? null : was.snapshot;
  }

  /** Model works, gate runs, failures go back; stubborn ones move to a stronger model. */
  protected async build(repo: Repo, size: Size, repoTokens: number, providers: Provider[], prompt: string): Promise<boolean> {
    const before = (await this.resumed(repo)) ?? (await snapshot(repo.path, this.id));
    runs.update(this.id, { snapshot: before });
    const began = await this.useLibrary(repo);
    lend(repo);
    if (this.req.games && isSolid(repo)) lendStarter(repo.path);
    let { task, candidate, session, message, team } = await this.begin(repo, size, repoTokens, providers, prompt);
    let repairs = 0;
    let handovers = 0;
    let rounds = 0;
    /** What was found last time, if nothing was broken. */
    let fine: Trial | null = null;
    const tries = this.tries(repo, size);
    /** Only an app that gets used says whether the model did well, and only if one model did all of it. */
    const learn = (won: boolean, weight = 1) => {
      if (!tries || (won && handovers)) return;
      recordOutcome(candidate.model, candidate.effort, task.difficulty, won, weight);
      if (team) recordOutcome("team", `x${team}`, task.difficulty, won && weight === 1);
    };
    const tried = new Set<string>();
    for (;;) {
      this.stage("build", candidate.label);
      let reply: string;
      const steps = this.steps;
      try {
        reply = await session.send(message);
      } catch (e) {
        this.signal.throwIfAborted();
        const out = await noteFailure(candidate.provider, e as Error);
        if (out && !this.overCap() && (await this.holdOut(task, providers, candidate))) {
          // The conversation goes on if the same model is the one that's back. A long one isn't worth reading again from the start.
          const next = this.route(task, providers);
          const same = next.provider === candidate.provider && next.model === candidate.model && next.effort === candidate.effort && holds(session) < 120_000;
          if (!same) (session = this.session(repo, next)), (message = `${this.sofar(prompt)}\n\nThis was started already and then cut off by a usage limit. Look at what's in the files, keep what's sound and finish the rest.`);
          else if (this.steps > steps) message = "You were cut off by a usage limit, which has refilled. Carry on from where you were, and finish everything you were asked.";
          candidate = next;
          continue;
        }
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
        if (!this.waiting() && tries && !check.skipped && change.files.length) {
          const trial = await this.tryApp(repo, candidate, providers, fine);
          // Twice at most. After that, what's broken keeps it offline and matters of taste are the person's to judge.
          if (trial && rounds < 2 && (trial.broken.length || (!rounds && trial.taste.length))) {
            rounds++;
            repairs = 0;
            fine = trial.broken.length || trial.score === null ? null : trial;
            this.notice(`Trying it out found ${trial.broken.length ? `${trial.broken.length} broken` : "nothing broken"}${trial.taste.length ? ` and ${trial.taste.length} to improve` : ""}. Sending ${trial.broken.length + trial.taste.length > 1 ? "them" : "it"} back.`, trial.broken.length ? "warn" : "info");
            message = triedPrompt(trial);
            continue;
          }
          if (trial?.broken.length) learn(false);
          else if (trial) learn(true, rounds || repairs ? 0.5 : 1);
          // It never got used, so there's nothing to learn from it either way.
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
      learn(false);
      tried.add(`${candidate.model}:${candidate.effort}`);
      const up = this.req.manual || repo.origin === "imported" || handovers++ >= 2 ? null : escalate(task, candidate, tried, providers, this.priority(), this.cap() ?? undefined);
      if (!up) {
        if (repo.origin === "imported") {
          this.notice("The repo's own check still fails. It may have been failing before this change.", "warn");
          return false;
        }
        throw new Error("It still doesn't pass its check, so I didn't publish it. Send a follow-up prompt to keep going, or pick a stronger model.");
      }
      ({ task } = up);
      candidate = up.route.chosen;
      runs.update(this.id, { route: up.route });
      this.emit("route", up.route);
      this.notice(`Moving to ${candidate.label}, a stronger model.`);
      this.small = false; // it wasn't
      session = this.session(repo, candidate);
      message = takeoverPrompt(this.sofar(prompt), check.output);
      repairs = 0;
    }
  }

  /** The common library: what other apps already solved, within reach of this run. Work never stops over it. */
  protected async useLibrary(repo: Repo): Promise<Began | null> {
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
  protected async shareBack(repo: Repo, began: Began | null) {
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
  protected async begin(repo: Repo, size: Size, repoTokens: number, providers: Provider[], prompt: string): Promise<{ task: Task; candidate: Candidate; session: Session; message: string; team: number }> {
    if (!this.look) {
      this.chosen = settle(this.req.priority ?? settings.get<Choice>("priority", "auto"), this.req.prompt, this.req.mode, size).priority;
      await this.holdOut(toTask(size, repoTokens), providers);
    }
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
      const session = goOn(last.kept, this.opening(repo));
      this.heard.set(session, last.kept.told);
      return { task, candidate, session, message: last.message, team: 0 };
    }
    const session = this.session(repo, candidate);
    if (route.agents! < 2) return { task, candidate, session, message: prompt, team: 0 };
    try {
      return { task, candidate, session, ...(await this.team(repo, task, route.agents!, candidate, session, providers, prompt)) };
    } catch (e) {
      this.signal.throwIfAborted();
      const waited = (await noteFailure(candidate.provider, e as Error)) && !this.overCap() && (await this.holdOut(task, providers, candidate));
      // The lead ran out of quota or git refused: carry on with one agent on whatever is there.
      if (this.overCap() || this.req.manual) throw e;
      this.notice(`The team couldn't be used, so one agent is taking over: ${(e as Error).message.slice(0, 300)}`, "warn");
      const others = providers.filter((p) => p !== candidate.provider);
      const next = waited ? this.route(task, providers) : e instanceof GitError || !others.length ? candidate : this.route(task, others);
      return { task, candidate: next, session: this.session(repo, next), message: `${this.sofar(prompt)}\n\nSome of this may already be started. Look at what's in the files before you begin.`, team: 0 };
    }
  }

  protected async check(repo: Repo): Promise<{ ok: boolean; skipped?: boolean; output: string }> {
    // In someone's own repo only what this run touched: the rest is dealt with when it ships.
    const files = repo.template || repo.form ? await trackedAndNew(repo.path) : this.run.changed;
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
    if (repo.template || repo.form) {
      const problem = restoreGate(repo.path, repo, files);
      if (problem) return { ok: false, output: problem };
    }
    if (repo.template || (repo.form && existsSync(path.join(repo.path, "package.json")))) {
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
}
