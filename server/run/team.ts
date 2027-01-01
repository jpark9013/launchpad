import { existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { AgentError, type Session } from "../agent/index.ts";
import { DATA_DIR } from "../config.ts";
import { runs } from "../db.ts";
import { addCopy, changedSince, isIgnored, mergeCopies, removeCopy, snapshot } from "../git.ts";
import { cloneDir } from "../platform.ts";
import { joinPrompt, splitPrompt, workerPrompt } from "../prompts.ts";
import { isSolid } from "../instructions.ts";
import { shelve } from "../library.ts";
import { placeFiles } from "../files.ts";
import { noteFailure } from "../limits.ts";
import { choose, shares, type Task } from "../router.ts";
import { runSandboxed } from "../sandbox.ts";
import { lendStarter } from "../scaffold.ts";
import { redact } from "../scan.ts";
import { lend } from "../skills.ts";
import { toTask } from "../triage.ts";
import type { Candidate, Provider, Repo, Stage, TeamMember } from "../types.ts";
import { Base } from "./base.ts";
import { GitError, type Part, readParts } from "./common.ts";

/** Several agents on one request: the lead divides it, each builds a part in a copy, and the copies are merged. */
export abstract class Team extends Base {
  protected team(repo: Repo, task: Task, agents: number, lead: Candidate, session: Session, providers: Provider[], prompt: string): Promise<{ message: string; team: number }> {
    return this.inTurn(lead.provider, () => this.teamwork(repo, task, agents, lead, session, providers, prompt));
  }
  private async teamwork(repo: Repo, task: Task, agents: number, lead: Candidate, session: Session, providers: Provider[], prompt: string): Promise<{ message: string; team: number }> {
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
          if (this.req.games && isSolid(repo)) lendStarter(dir);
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
            if ((await noteFailure(pick.provider, e as Error)) && (await this.holdOut(own, pool, pick))) continue;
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
}
