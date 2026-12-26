import { existsSync } from "node:fs";
import { endpoints } from "./config.ts";
import { availableProviders } from "./connections.ts";
import { repos, runs, settings } from "./db.ts";
import { noteFault } from "./faults.ts";
import { git, isRepo } from "./git.ts";
import { readPlan, usage } from "./limits.ts";
import { busy, going, LOOK, noteFaults, start, UNWATCHED } from "./pipeline.ts";
import { secondOpinion } from "./router.ts";
import { redact } from "./scan.ts";
import { mendSelf } from "./self.ts";
import { refresh, refreshNow } from "./tracker.ts";
import { inShort, tryOut } from "./tryout.ts";
import type { Repo, Review } from "./types.ts";
import { askCloud } from "./watcher.ts";

/** What Launchpad does without being asked: puts right an app that went down or has something broken in it, and has another model look apps over. */
const MIN = 60_000;
const HOUR = 60 * MIN;
const QUICK = endpoints.liveScheme === "http"; // the tests can't wait minutes

export async function tend() {
  // Something GitHub noticed while this was closed is looked at first.
  for (const { id } of await askCloud(QUICK ? 0 : undefined)) {
    const r = await refreshNow(id).catch(() => null);
    if (r?.tried) repos.update(id, { tried: { ...r.tried, at: 0 } });
  }
  for (const { id } of repos.all()) await outage(id).catch(failed(`Watching ${id}`));
  await visit().catch(failed("Trying apps out"));
  await review().catch(failed("Reviewing"));
  // Its packages can take minutes to arrive, and the apps are watched meanwhile.
  void mendSelf().catch(failed("Fixing Launchpad itself"));
}
const failed = (what: string) => (e: Error) => (console.warn(`${what} failed:`, e.message), noteFault(what.replace(/ \S*\d\S*$/, " an app"), e));

/* ---------- Apps that stop working ---------- */

/** What's wrong with a live app, or null. Pages that merely refuse a visitor don't count. */
function trouble(r: Repo): string | null {
  const s = r.status;
  if (!s || r.paused?.length || !(r.flyApp || r.vercelProjectId)) return null;
  if (s.deployments[0]?.state === "building") return null;
  if (s.deployments.some((d) => d.source === "fly" && d.state === "error")) return "The program crashed on Fly.io and stayed down.";
  if (!r.liveUrl || !s.health || s.health.ok || (s.health.status > 0 && s.health.status < 500)) return null;
  return s.health.status ? `${r.liveUrl} answers with error ${s.health.status}.` : `${r.liveUrl} stopped answering.`;
}

async function outage(id: string) {
  let r = repos.get(id)!;
  if (busy(id) || !r.status) return;
  if (!trouble(r)) {
    const well = r.status.health?.ok || (!r.liveUrl && r.status.deployments.some((d) => d.source === "fly" && d.state === "ready"));
    if (well && (!r.up || r.downAt)) repos.update(id, { up: true, downAt: null });
    return;
  }
  // Only something seen working can be said to have stopped, and each time gets one attempt.
  if (!r.up) return;
  if (!r.downAt) return void repos.update(id, { downAt: Date.now() });
  if (Date.now() - r.downAt < (QUICK ? 0 : 2 * MIN)) return;
  r = await refresh(id);
  const seen = trouble(r);
  if (!seen || !settings.get("autoDebug", true) || going() >= 3 || !(await online(r))) return;
  start({ mode: "ship", repoId: id, prompt: `${r.name} stopped working`, auto: "debug", debug: true, cap: UNWATCHED, outage: { seen, again: Date.now() - (r.fixedAt ?? 0) < 24 * HOUR } });
  repos.update(id, { up: false, downAt: null, fixedAt: Date.now() });
}
/** A laptop without internet sees every site as down. */
const online = (r: Repo) => fetch(r.flyApp ? endpoints.fly : endpoints.vercel, { signal: AbortSignal.timeout(10_000) }).then(() => true, () => false);

/* ---------- Things in an app that don't work ---------- */

const REST = QUICK ? 1000 : 6 * HOUR;

/** Goes through one live app in a browser. Free, so a model is only asked once something new turns out broken. */
async function visit() {
  const r = repos.all().filter((r) => r.liveUrl && r.status?.health?.ok && !r.paused?.length && !busy(r.id) && Date.now() - (r.tried?.at ?? 0) > REST).sort((a, b) => (a.tried?.at ?? 0) - (b.tried?.at ?? 0))[0];
  if (!r) return;
  const faults = await tryOut(r.liveUrl!);
  const now = repos.get(r.id);
  // Someone may have shipped it, paused it or taken it off the list meanwhile.
  if (!now || now.liveUrl !== r.liveUrl || now.paused?.length || busy(r.id)) return;
  const fresh = noteFaults(now, faults);
  if (!fresh.length || !settings.get("autoDebug", true) || !(now.flyApp || now.vercelProjectId) || !existsSync(now.path)) return;
  start({ mode: "ship", repoId: r.id, prompt: `Something in ${r.name} doesn't work`, auto: "debug", debug: true, cap: UNWATCHED, outage: { seen: inShort(fresh), again: false, faults: fresh } });
}

/* ---------- Another model's view ---------- */

export const OFF: Review = { every: 0, does: "suggest" };
export const reviewOf = (r: Repo): Review => r.review ?? settings.get<Review>("review", OFF);

/** Smaller changes than this wait until there's more to look at. */
const WORTH = QUICK ? 2 : 20;
const NOTHING = /^\W*nothing worth changing/i;

async function review() {
  if (settings.get("reviewPaused", false) || going() >= 2) return;
  const on = repos.all().filter((r) => {
    const { every, paused } = reviewOf(r);
    return every && !paused && !busy(r.id) && existsSync(r.path) && isRepo(r.path);
  });
  // Read once each time round: a commit arriving half way would look like one the review hadn't made.
  const heads = new Map<string, Promise<string>>();
  const headOf = (r: Repo) => heads.get(r.id) ?? heads.set(r.id, git(r.path, ["rev-parse", "HEAD"]).then((s) => s.trim(), () => "")).get(r.id)!;
  for (const r of on) {
    const last = runs.forRepo(r.id, 1)[0];
    if (last?.auto !== "review" || last.state !== "succeeded") continue;
    // What a review changed was looked at by the review.
    if (!last.plan) repos.update(r.id, { reviewed: { ...r.reviewed!, commit: await headOf(r) } });
    else if (reviewOf(r).does === "change" && last.summary && !NOTHING.test(last.summary) && r.reviewed?.commit === (await headOf(r)) && !(await git(r.path, ["status", "--porcelain"])).trim())
      return void start({ mode: "edit", repoId: r.id, prompt: "Make the improvements from the last review", follows: last.id, auto: "review", agents: 1, priority: "cheap", cap: LOOK });
  }

  const due = on.filter((r) => Date.now() - (r.reviewed?.at ?? 0) > reviewOf(r).every * (QUICK ? 100 : HOUR)).sort((a, b) => (a.reviewed?.at ?? 0) - (b.reviewed?.at ?? 0));
  if (!due.length) return;
  const providers = await availableProviders();
  if (providers.includes("chatgpt")) await readPlan();
  for (const { id } of due) {
    const r = repos.get(id)!;
    const past = runs.forRepo(id, 30);
    if (past[0] && Date.now() - (past[0].finishedAt ?? Date.now()) < (QUICK ? 0 : 10 * MIN)) continue; // someone's at work here
    const head = await headOf(r);
    // One that never got as far as reading anything doesn't count.
    const lost = past[0]?.auto === "review" && past[0].plan && past[0].state === "failed" && !past[0].tokensIn;
    const seen = lost ? r.reviewed?.before : r.reviewed?.commit;
    if (!head || head === seen) continue;
    const builder = past.find((p) => p.route && p.auto !== "review" && (p.mode === "create" || p.mode === "edit"))?.route?.chosen;
    const manual = secondOpinion(builder, providers);
    // Reviews use what's spare. When a plan runs low they wait, instead of moving on to what's paid for by the piece.
    if (!manual || !usage([manual.provider]).some((u) => !u.full && !u.low)) continue;
    const diff = seen ? await git(r.path, ["diff", "--no-ext-diff", seen, head, "--", ".", ":(exclude)*lock*", ":(exclude)*.svg", ":(exclude)*.min.*", ":(exclude)*.map"]).catch(() => null) : null;
    if (diff !== null && (diff.match(/^[+-](?![+-]{2} )/gm)?.length ?? 0) < WORTH) continue;
    start({
      mode: "ask", plan: true, repoId: id, auto: "review", agents: 1, manual, cap: LOOK,
      prompt: diff === null ? "Look this app over with fresh eyes" : "Look over what changed since the last review",
      about: diff === null ? undefined : `Judge these changes, and open only the files you need to understand them:\n<changes>\n${redact(diff).slice(0, 60_000)}${diff.length > 60_000 ? "\n[cut off here; the rest is in the files]" : ""}\n</changes>`,
    });
    repos.update(id, { reviewed: { at: Date.now(), commit: head, before: seen } });
    return; // one at a time
  }
}
