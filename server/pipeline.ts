import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { push } from "./actions.ts";
import { DATA_DIR } from "./config.ts";
import { events, repos, runs } from "./db.ts";
import { sleep } from "./deploy/http.ts";
import { closeApps } from "./look.ts";
import { closeMcp } from "./mcp.ts";
import { changedSince, commitAll, goTo, restore, snapshot } from "./git.ts";
import { clearFiles, findFiles } from "./files.ts";
import { recordOutcome } from "./router.ts";
import { redact } from "./scan.ts";
import { change, releasing, stopTesting, testPushed } from "./source.ts";
import type { Note, Run } from "./types.ts";
import { blocked } from "./unfinished.ts";
import { active, blank, bus, busy, CLOSING, estimateTokens, isWeb, LOOK, noteFaults, nudges, readParts, staff, subject, UNWATCHED, warmFor, wording } from "./run/common.ts";
import { start } from "./run/job.ts";
import { shotsDir } from "./run/trial.ts";

/** What the rest of Launchpad can do with runs. How one works is in run/, from job.ts down. */
export { shotsDir };
export { bus, busy, estimateTokens, isWeb, LOOK, noteFaults, readParts, staff, start, UNWATCHED, warmFor };

/** Anything left "running" belongs to a process that no longer exists. What a person asked for carries on from where it was. */
export async function recoverInterrupted() {
  rmSync(path.join(DATA_DIR, "teams"), { recursive: true, force: true });
  // Pictures of apps that are no longer in Launchpad.
  const shots = path.dirname(shotsDir("-"));
  for (const id of existsSync(shots) ? readdirSync(shots) : []) if (!runs.get(id)) rmSync(shotsDir(id), { recursive: true, force: true });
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
export const carriesOn = (r: Pick<Run, "auto" | "mode" | "stages" | "resumes" | "closed" | "waiting">) => !r.auto && (r.mode !== "ship" || r.stages.includes("commit")) && Boolean(r.closed || r.waiting || !r.resumes);

/** The person would rather have a weaker model now than wait. A run that already ended because of that is picked up again. */
export function useWeaker(id: string): Run {
  const run = runs.get(id);
  if (!run?.waiting?.weaker) throw new Error("It isn't waiting for a model any more.");
  const next = runs.update(id, { waiting: null, asked: { ...run.asked, weaker: true } });
  if (run.state !== "running") return resume(id);
  nudges.get(id)?.();
  return next;
}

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
  await Promise.all([closeMcp(), closeApps()]);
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
  const shipped = repo.autoShip && !blocked(repo) && run.state === "succeeded" && files.length > 0;
  return { files, run: shipped ? start({ mode: "ship", repoId: repo.id, prompt: `Undo: ${subject(run.prompt)}` }) : null };
}

/** Carries on with a request that was stopped or failed part-way, from the files as they are now. */
export function resume(runId: string): Run {
  const was = runs.get(runId);
  if (!was || was.auto || was.mode === "ship" || (was.state !== "cancelled" && was.state !== "failed")) throw new Error("There's nothing to continue there.");
  const repo = was.repoId ? repos.get(was.repoId) : undefined;
  if (was.repoId && !repo) throw new Error("That repo is no longer tracked.");
  // A question or a review since then is no reason to start over.
  if (repo && runs.inChat(repo.id, was.thread).find((r) => r.id === was.id || (r.mode !== "ask" && !r.auto))?.id !== was.id) throw new Error("Something else was asked after that. Send it as a new request instead.");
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
  return { run: repo.autoShip && !blocked(repo) ? start({ mode: "ship", repoId: repo.id, prompt: `Go back to: ${subject(to.prompt)}` }) : null };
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
