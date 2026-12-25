import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { endpoints } from "./config.ts";
import { availableProviders } from "./connections.ts";
import { repos, runs, settings } from "./db.ts";
import { git, isRepo } from "./git.ts";
import { readPlan, usage } from "./limits.ts";
import { busy, going, noteFaults, start } from "./pipeline.ts";
import { refresh } from "./tracker.ts";
import { inShort, tryOut } from "./tryout.ts";
import type { Repo, Review } from "./types.ts";

/** What Launchpad does without being asked: puts right an app that went down or has something broken in it, and has another model look apps over. */
const MIN = 60_000;
const HOUR = 60 * MIN;
const QUICK = endpoints.liveScheme === "http"; // the tests can't wait minutes

export async function tend() {
  for (const { id } of repos.all()) await outage(id).catch((e) => console.warn(`Watching ${id} failed:`, e.message));
  await visit().catch((e) => console.warn("Trying apps out failed:", e.message));
  await review().catch((e) => console.warn("Reviewing failed:", e.message));
}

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
  start({ mode: "ship", repoId: id, prompt: `${r.name} stopped working`, auto: "debug", debug: true, outage: { seen, again: Date.now() - (r.fixedAt ?? 0) < 24 * HOUR } });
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
  start({ mode: "ship", repoId: r.id, prompt: `Something in ${r.name} doesn't work`, auto: "debug", debug: true, outage: { seen: inShort(fresh), again: false, faults: fresh } });
}

/* ---------- Another model's view ---------- */

export const OFF: Review = { every: 0, does: "suggest" };
export const reviewOf = (r: Repo): Review => r.review ?? settings.get<Review>("review", OFF);

const TOPICS = [
  "bugs: things that would go wrong for someone using it, such as wrong results, lost input, races, and errors nobody handles",
  "security: who can see or change what, what outside input can do, and packages with known holes",
  "how it is to use: confusing steps, missing empty, loading and error states, small screens, keyboard and screen readers",
  "simplicity and speed: code, packages and setup that could go without losing anything, and what makes it slow",
];

async function review() {
  if (settings.get("reviewPaused", false) || going() >= 2) return;
  const due = repos.all().filter((r) => {
    const { every, paused } = reviewOf(r);
    return every && !paused && !busy(r.id) && existsSync(r.path) && isRepo(r.path) && Date.now() - (r.reviewed?.at ?? 0) > every * HOUR;
  }).sort((a, b) => (a.reviewed?.at ?? 0) - (b.reviewed?.at ?? 0));
  if (!due.length) return;
  const providers = await availableProviders();
  if (providers.includes("chatgpt")) await readPlan();
  // Reviews use what's spare. Work you ask for comes first.
  if (!usage(providers).some((u) => !u.full && !u.low)) return;
  for (const r of due) {
    const past = runs.forRepo(r.id, 30);
    if (past[0] && Date.now() - (past[0].finishedAt ?? Date.now()) < (QUICK ? 0 : 10 * MIN)) continue; // someone's at work here
    const changes = await git(r.path, ["status", "--porcelain"]);
    const code = createHash("sha256").update(changes + (await git(r.path, ["rev-parse", "HEAD"]).catch(() => ""))).digest("hex").slice(0, 16);
    const same = r.reviewed?.code === code ? r.reviewed.same + 1 : 0;
    if (same >= TOPICS.length) continue; // everything was looked at and nothing has changed since
    const topic = ((r.reviewed?.topic ?? -1) + 1) % TOPICS.length;
    const builder = past.find((p) => p.route && p.auto !== "review" && (p.mode === "create" || p.mode === "edit"))?.route?.chosen;
    // Someone's unfinished work isn't a good place to make changes.
    const change = reviewOf(r).does === "change" && !changes.trim();
    const prompt = `Look this app over with fresh eyes for ${TOPICS[topic]}.\n\nPick at most three things that are really worth doing, worst first, and be sure of each by reading the code it's in. Leave out matters of taste and anything suggested or done before. ${change ? "Then do them, keeping each change small. If nothing is worth changing, change nothing" : "Plan them as one small change. If nothing is worth changing, reply only: Nothing worth changing"}.`;
    start({ mode: change ? "edit" : "ask", plan: !change || undefined, repoId: r.id, prompt, auto: "review", agents: 1, not: builder && { provider: builder.provider, model: builder.model } });
    repos.update(r.id, { reviewed: { at: Date.now(), code, topic, same } });
    return; // one at a time
  }
}
