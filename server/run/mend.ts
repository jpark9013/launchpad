import { type Session } from "../agent/index.ts";
import { push } from "../actions.ts";
import { runs } from "../db.ts";
import * as fly from "../deploy/fly.ts";
import { evidence } from "../evidence.ts";
import { changedSince, commitAll, remoteOf, snapshot } from "../git.ts";
import { repairPrompt } from "../prompts.ts";
import { noteFailure } from "../limits.ts";
import { escalate } from "../router.ts";
import { sandboxProblem } from "../sandbox.ts";
import { redact } from "../scan.ts";
import { inFull } from "../tryout.ts";
import { toTask } from "../triage.ts";
import type { Candidate, Fault, Repo } from "../types.ts";
import { vault } from "../vault.ts";
import { Builder } from "./build.ts";
import { tracked, howToRun } from "./common.ts";

/** Finds out why something that went online doesn't work, and fixes it. */
export abstract class Mender extends Builder {
  protected flyLog = (app: string) => fly.logs(app).then((l) => `The program's own log:\n${l.slice(-20_000)}`, () => "");

  /** What whoever fixes it gets to see: what a visitor saw, how Launchpad runs it, and the telling part of the log. */
  protected async clues(repo: Repo, faults: Fault[], log?: string) {
    // Files Launchpad wrote for the deploy aren't in the repo, so they have to be shown.
    const setup = repo.flyApp ? Object.entries(howToRun(repo, await tracked(repo))?.files ?? {}).map(([name, text]) => `${name}, written by Launchpad because the repo has none (add your own to change it):\n${text}`).join("\n") : "";
    const said = log ?? (repo.flyApp ? await this.flyLog(repo.flyApp) : "");
    return [faults.length && `What a browser found when it went through the live app:\n${redact(inFull(faults))}`, setup, evidence(redact(said))].filter(Boolean).join("\n\n");
  }

  /** What GitHub runs is never changed by a model. */
  protected keepWorkflows() {
    const off = this.run.changed.find((f) => f.startsWith(".github/"));
    if (off) throw new Error(`The change touches ${off}, which decides what GitHub runs, so it wasn't sent anywhere.`);
  }

  /* ---------- Auto-debug ---------- */

  /**
   * Looks into a failed deploy and changes the code. The first try goes to the cheapest model
   * likely to manage, with only the telling part of the log; a second to a stronger one that
   * hears what the first concluded. Leaves the change committed and pushed, or throws. `own` is
   * what to say instead when it's Launchpad's own full tests that failed.
   */
  protected async mend(repo: Repo, host: string, problem: string, log: string, own?: string) {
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
    let ask = `${own ?? `This app was deployed to ${host} and doesn't work there: ${problem.split("\n")[0]}

Find the cause before changing anything, starting from the evidence below, and make the smallest change that fixes it. It may run fine on a developer's computer: think of the address and port it listens on, files, packages, programs or certificates missing from the image, settings that only exist locally, and work done before it starts answering. If the cause isn't in this repo, change nothing and say what the person has to do.`}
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
        if ((await noteFailure(candidate.provider, e as Error)) && (await this.holdOut(task, providers, candidate))) continue;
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
      if (repaired) throw new Error(`The fix for ${own ? "the full tests" : `the ${host} deploy`} broke the local check. Send a follow-up prompt to keep going.`);
      repaired = true;
      ask = repairPrompt("The check", check.output);
    }
    this.mender = { task, candidate, said };
    if (repo.self) this.keepWorkflows();
    this.stage("commit");
    if (!(await commitAll(repo, own ? "test: get the full tests to pass" : `Fix the ${host} deploy`))) throw new Error(`${problem}\n\n${said}`);
    if (await remoteOf(repo.path)) await push(repo);
  }
}
