import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { push } from "../actions.ts";
import { sweepHomes } from "../cleanup.ts";
import { analyze } from "../analyze.ts";
import { fetchKit } from "../assets.ts";
import { appShape, gameRequest, isForm, KINDS, kitFor, needsPlaytest, sampleFor, setupBrief } from "../creation.ts";
import { parentDir, repos, runs, settings } from "../db.ts";
import * as fly from "../deploy/fly.ts";
import { flowsFor, pointsFor } from "../checklists.ts";
import { noteFault } from "../faults.ts";
import { forEveryApp, GAMES, inWords, isGame } from "../instructions.ts";
import { changedSince, commitAll, gh, git, githubAccount, initRepo, isRepo, trackedAndNew } from "../git.ts";
import { createPrompt, editPrompt, gamePrompt } from "../prompts.ts";
import { clearFiles, describe, findFiles, mediaOf, placeFiles } from "../files.ts";
import { noteFailure } from "../limits.ts";
import { closeApp } from "../look.ts";
import { sandboxProblem } from "../sandbox.ts";
import { installTemplate, writeTemplate } from "../scaffold.ts";
import { redact } from "../scan.ts";
import { ABOUT, afterRelease, change, followTest, lastRelease, mendable, ready, stopTesting, TESTS } from "../source.ts";
import { lend } from "../skills.ts";
import { refresh } from "../tracker.ts";
import { places } from "../places.ts";
import { askedAccess, isSmall, planApp, settle, SMALL, sizeEdit, smallByWords, toTask } from "../triage.ts";
import type { Repo, Run } from "../types.ts";
import { blocked, unfinished } from "../unfinished.ts";
import { Shipper } from "./ship.ts";
import { active, type RunRequest, CLOSING, busy, PLAN, RECOVER, BACK, blank, isWeb, tracked, howToRun, fingerprint, isOnline, servicesOf, subject, titleOf, estimateTokens } from "./common.ts";

/** What happens, in order, for each kind of request. */
export class Job extends Shipper {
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
      if (this.req.games) repos.update(this.run.repoId!, { games: this.req.games });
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
      if (repo) await closeApp(repo.path);
      if (repo && before && !this.run.after) {
        await changedSince(repo.path, before, `${this.id}-after`).then((c) => runs.update(this.id, { after: c.now, changed: c.files }), () => {});
      }
      // It stays "running", and the next start carries it on.
      const closed = state === "cancelled" && this.signal.reason === CLOSING;
      if (closed) this.flush();
      runs.update(this.id, closed ? { closed } : { state, finishedAt: Date.now(), ...(state === "failed" ? {} : { waiting: null }) });
      active.delete(this.id);
      void sweepHomes(() => !active.size);
      if (closed) return;
      this.emit("done", { state });
      if (repo) refresh(repo.id).catch(() => {});
      this.carryOn(state);
    }
  }

  /** What was added after the model had finished becomes a request of its own. */
  protected carryOn(state: Run["state"]) {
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

  protected async create() {
    const providers = await this.providers();
    this.stage("plan", "Working out what to build");
    this.chosen = settle(this.req.priority ?? settings.get("priority", "auto"), this.request, "create", { level: 3, size: 4, parts: 1 }).priority;
    await this.holdOut(toTask({ level: 3, size: 4 }, 6000), providers);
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

    this.stage("scaffold", `${plan.name}, ${isForm(plan.kind) ? KINDS[plan.kind].toLowerCase() : plan.kind === "service" ? "an always-on program" : plan.backend ? "with accounts and a database" : "front end only"}`);
    const dir = path.join(parentDir(), slug);
    const playtest = plan.kind === "web" && needsPlaytest(this.request);
    const sample = plan.kind === "web" ? await this.sample() : null;
    const kit = plan.kind === "web" && !sample ? kitFor(this.request, this.req) : null;
    if (kit) this.notice(`Starting from an app that already keeps${plan.backend ? ", shares" : ""} and undoes things, and works offline.`);
    writeTemplate(dir, plan, { ...this.req, playtest: playtest || Boolean(sample), sample, kit });
    const repo = repos.insert({
      id: randomUUID().slice(0, 8), name: plan.name, path: dir, origin: "created", description: plan.description, createdAt: Date.now(), github: null, autoShip: true,
      ...(isForm(plan.kind) ? { template: null, form: plan.kind } : { template: plan.kind === "service" ? "service" as const : plan.backend ? "fullstack" as const : "base" as const }), access, playtest: playtest || Boolean(sample), passwordOnly: this.req.passwordOnly, from: this.req.from, vercelProjectId: null, neonProjectId: null, flyApp: null, host: null, liveUrl: null, checkCommand: isForm(plan.kind) ? "node scripts/check.mjs" : "npm run check",
      neededSecrets: plan.secrets, analysis: null, status: null, acceptedFindings: [],
    });
    if (isWeb(repo) && (sample || isGame(repo))) repos.update(repo.id, { games: GAMES });
    active.get(this.id)!.repoId = repo.id;
    runs.update(this.id, { repoId: repo.id, services: servicesOf(repo) });
    await initRepo(dir);
    if (repo.template) await installTemplate(repo.id, dir, this.signal, this.log);
    await commitAll(repo, "Start from the Launchpad template");
    placeFiles(dir, this.files());

    if (plan.kind !== "web") runs.update(this.id, { stages: this.run.stages.filter((s) => s !== "try") });
    await this.build(repo, plan, 6000, providers, createPrompt(request, plan, pointsFor(repo), flowsFor(repo), sample, kit));
    repos.update(repo.id, { analysis: await analyze(dir, repo.form) });
    await this.ship(repo.id, `Build ${plan.name}`);
  }

  /** Which finished sample a new game begins from. Without its art there's none, and the game is made from nothing. */
  private async sample() {
    const sample = sampleFor(this.request);
    if (!sample) return null;
    try {
      this.notice("Starting from a 3D game that already plays, with art and sound from Launchpad's kit.");
      await fetchKit(this.signal);
      return sample;
    } catch (e) {
      this.signal.throwIfAborted();
      this.notice(`${(e as Error).message} The game starts from an empty page instead.`, "warn");
      return null;
    }
  }

  protected async edit() {
    const repo = repos.get(this.run.repoId!)!;
    const providers = await this.providers();
    if (repo.self && !this.req.auto) {
      this.stage("plan", "Getting Launchpad's source");
      await ready(repo, this.signal);
      if (await this.retest(repo)) return;
    }
    this.stage("plan", "Sizing the request");
    const history = runs.inChat(repo.id, this.run.thread).filter((r) => r.id !== this.id);
    this.learnFromComplaint(history[0]);
    const files = isRepo(repo.path) ? await trackedAndNew(repo.path) : [];
    const repoTokens = await estimateTokens(repo.path, files);
    // What's attached, planned or broken needs more than finding a spot.
    const plain = this.req.mode === "edit" && !this.req.auto && !this.req.games && !this.req.follows && !this.debugging && !this.req.resumes && !this.files().length && (this.req.agents ?? 1) < 2;
    // A review is small by design and bringing a game up to date is large, so nobody is paid to size them.
    const { size, cost } = this.req.auto === "review" ? { size: { level: 3, size: 2, parts: 1 }, cost: 0 } : this.req.games ? { size: { level: 5, size: 5, parts: 3 }, cost: 0 } : plain && smallByWords(this.req.prompt) ? { size: SMALL, cost: 0 } : await sizeEdit(this.req.prompt, files, repoTokens, providers, this.signal);
    this.spend({ cost, input: 0, output: 0 });
    this.small = plain && isSmall(size);
    if (this.small) this.notice("It's a small change, so it goes straight to the place instead of reading the whole app.");
    const besides = [repo.self && !this.small && lastRelease(), this.req.games ? gamePrompt(repo) : undefined, this.req.about, this.small && await places(repo.path, this.request)];
    const prompt = [editPrompt(this.request, history, this.small), repo.self && (this.small ? ABOUT.split("\n\n").slice(0, 2).join("\n\n") : ABOUT), ...besides].filter(Boolean).join("\n\n");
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
    if (unfinished(repo).length) return this.notice("Another request in this app isn't finished, so this change stays on this computer. Continue that one or leave it out, then press Ship.", "warn");
    if (!passed) return this.notice("The check is failing, so nothing was committed or shipped.", "warn");
    if (wasDirty && repo.origin === "imported") return this.notice("This repo had uncommitted changes before the run, so I didn't commit. Review the changes, then press Ship.", "warn");
    await this.ship(repo.id, subject(this.run.prompt));
  }

  /** Who can create an account is a setting here, so when the person's own words ask to change it, that's done here. The next Ship puts it online. */
  protected settleAccess(repo: Repo): boolean {
    const access = repo.template === "fullstack" && !this.req.auto ? askedAccess(this.run.prompt) : null;
    if (!access || access === (repo.access ?? "invite")) return false;
    repos.update(repo.id, { access });
    this.notice(`${access === "open" ? "Anyone can create an account" : "Only people with the invite code can create an account"} in ${repo.name} once this is online, as you asked. You can change it under Options.`);
    return true;
  }

  /** A fix to Launchpad itself. It reaches every installed copy once released, so that's left to the person. */
  protected async propose(repo: Repo, passed: boolean) {
    if (!passed) throw new Error("The change doesn't pass Launchpad's check, so it wasn't sent anywhere.");
    this.keepWorkflows();
    this.stage("commit", "Opening a pull request");
    const title = titleOf(this.run.prompt, Boolean(this.req.auto));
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
    const text = `${this.run.summary ?? ""}\n\n---\n${this.req.auto ? "Launchpad noted this fault by itself and wrote the fix." : "Asked for in Launchpad."} Quick checks passed locally. ${this.req.auto ? "Use `node scripts/publish.mjs <PR number>` on a Mac to run the full tests, merge and publish." : "Launchpad runs the full tests and builds it on a Mac, and has what fails fixed. Then **Release it** there merges and publishes it."}`;
    const url = (await gh(["pr", "create", "--repo", repo.github!, "--base", "main", "--head", branch, "--title", title, "--body", text])).trim().split("\n").at(-1)!;
    runs.update(this.id, { pull: url });
    this.notice(`${this.req.auto ? "The fix" : "The change"} is ready to look at: ${url}`);
    if (!this.req.auto) await this.tryOwn(repo, url);
  }

  /**
   * The request is only done once the full tests and the build have passed, so all that's left for the person is to release it.
   * Waiting uses no model. What fails goes to one with the telling part of the log, twice at most.
   */
  protected async tryOwn(repo: Repo, url: string) {
    if (!TESTS) return;
    for (;;) {
      let problem;
      try {
        problem = await followTest(repo, url, this.signal, (step) => this.stage("test", step === "Starting" ? "Starting the full tests" : step), this.waiting);
      } catch (e) {
        // When only Launchpad closes, they go on, and the next start looks at what came of them.
        if (this.signal.aborted && this.signal.reason !== CLOSING) await stopTesting();
        throw e;
      }
      if (problem === undefined) return this.notice("The full tests were stopped for what you added. They start over when that's in.");
      if (!problem) return this.notice("Every test passed and it's built. Press Release it to merge and publish it.");
      if (!mendable(problem) || this.mended >= 2 || !settings.get("autoDebug", true)) throw new Error(problem);
      const { summary } = this.run;
      const [first, ...log] = problem.split("\n");
      await this.mend(repo, "", first, log.join("\n"), `${ABOUT}

This was asked for and is in the pull request now:
<request>
${this.sofar(this.request)}
</request>
The quick checks pass, but the full tests or the build don't: ${first}

Find the cause before changing anything, starting from the evidence below, and make the smallest change that fixes it. Change what a test expects only where the request changed that, and never skip or delete one to get past it. If files have <<<<<<< marks, keep what both versions meant to do. If the cause isn't in this repo, change nothing and say what the person has to do.`);
      runs.update(this.id, { summary: [summary, `To get the full tests to pass: ${this.run.summary}`].filter(Boolean).join("\n\n") });
    }
  }

  /** Carrying on with a change that's already in the pull request starts at its tests. No model does the work again. */
  protected async retest(repo: Repo) {
    const was = this.req.resumes ? runs.get(this.req.resumes) : undefined;
    if (!was?.pull || was.notes?.some((n) => !n.read) || (await git(repo.path, ["status", "--porcelain"])).trim()) return false;
    const open = await change(repo);
    if (open?.state !== "open" || open.head !== (await git(repo.path, ["rev-parse", "HEAD"])).trim()) return false;
    runs.update(this.id, { pull: open.url, snapshot: was.snapshot, after: was.after, changed: was.changed, summary: was.summary });
    if (!open.tested) await this.tryOwn(repo, open.url);
    return true;
  }

  /** A live app stopped working. A restart comes first, since it's free; a model only if that isn't enough. */
  protected async recover(repo: Repo) {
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
}

export function start(req: RunRequest): Run {
  const repo = req.repoId ? repos.get(req.repoId) : undefined;
  if (req.mode !== "create") {
    if (!repo) throw new Error("Pick a repo first.");
    if (busy(repo.id)) throw new Error(`${repo.name} already has a run in progress. Wait for it, or stop it.`);
    if (repo.self && req.mode === "ship") throw new Error("Changes to Launchpad itself go out through a pull request on GitHub.");
    if (!repo.self && !existsSync(repo.path)) throw new Error("The folder has moved or been deleted.");
    // Going back replaces the folder, and an outage is only put right from a folder without changes.
    const problem = req.mode === "ship" && (repo.paused?.length || !(req.back || req.outage)) ? blocked(repo) : null;
    if (problem) throw new Error(problem);
    if (!repo.self && req.mode !== "ask" && !isRepo(repo.path)) throw new Error("This folder isn't a git repo yet. Set up git first, so changes can be undone.");
  }
  const files = findFiles(req.files);
  const planned = req.follows ? runs.get(req.follows) : undefined;
  if (req.follows && (!planned?.plan || !planned.summary || planned.repoId !== repo?.id)) throw new Error("That plan isn't there any more.");
  if (planned && req.thread && req.thread !== planned.thread) throw new Error("Open the chat with that plan first.");
  const stages = req.back ? BACK : req.outage ? RECOVER : repo?.self && req.mode === "edit" ? [...PLAN.edit, "commit" as const, ...(TESTS && !req.auto ? ["test" as const] : [])] : req.mode === "edit" && repo?.autoShip ? [...PLAN.edit, ...PLAN.ship] : req.mode === "ship" && repo?.checkCommand ? ["check" as const, ...PLAN.ship] : PLAN[req.mode];
  const run = runs.insert({
    ...blank(), thread: planned?.thread ?? req.thread, repoId: repo?.id ?? null, mode: req.mode, prompt: req.prompt.trim() || (files.length ? `Go by what's attached: ${files.map((f) => f.name).join(", ")}` : ""), files, auto: req.auto, plan: req.plan, follows: req.follows, resumes: req.resumes,
    asked: { priority: req.priority, agents: req.agents, manual: req.manual, cap: req.cap, access: req.access, kind: req.kind, session: req.session, passwordOnly: req.passwordOnly, visitorAi: req.visitorAi, from: req.from, debug: req.debug, weaker: req.weaker, games: req.games },
    stages, services: req.back ? [req.back.host] : repo && stages.includes("live") ? servicesOf(repo) : undefined,
  });
  const abort = new AbortController();
  active.set(run.id, { abort, repoId: run.repoId });
  void new Job(run.id, req, abort.signal).execute();
  return run;
}
