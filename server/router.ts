import { db } from "./db.ts";
import { allFull, pressure, refills } from "./limits.ts";
import { MODELS, modelsFor, priceOf, type Model } from "./models.ts";
import { onPlan, PLANS } from "./plans.ts";
import type { Candidate, Crew, Effort, Priority, Provider, Route } from "./types.ts";

/**
 * Picks the model and effort that minimise the expected total cost of FINISHING the task:
 *
 *   score = (API dollars + wait x dollars/min) / p  +  dollars/follow-up x (1 - p) / p
 *
 * p is the chance one run succeeds. With independent retries a task takes 1/p runs and
 * (1 - p)/p extra prompts from you, so "smart", "cheap", "fast" and "few prompts" all land
 * in one unit. The presets only change what a minute and a follow-up are worth. An account that
 * is running out faster than it refills has its dollars counted for more (see limits.ts).
 */
export const PRESETS: Record<Priority, { minute: number; prompt: number; floor: number }> = {
  balanced: { minute: 0.03, prompt: 2, floor: 0.6 },
  quality: { minute: 0.01, prompt: 15, floor: 0.75 },
  cheap: { minute: 0.002, prompt: 0.3, floor: 0.4 },
  fast: { minute: 0.4, prompt: 2, floor: 0.6 },
};

/**
 * A plan costs nothing per call but has usage limits, so it is priced at a fraction. At 0.15 the
 * highest efforts looked nearly free, and 71% of what a Claude plan was used for went to them.
 */
export const PLAN_WEIGHT = 0.35;

/** What putting a token into the cache costs, as a multiple of reading it fresh. Claude's plan keeps it for an hour, which is dearer than five minutes. The others charge nothing extra. */
const CACHE_WRITE: Partial<Record<Provider, number>> = { claude: 1.25, claudeplan: 2 };

/** A conversation about this repo that can still go on: which model has it, and how many tokens it holds. */
export interface Warm { provider: Provider; model: string; effort: Effort; tokens: number }

export interface Task {
  /** Same scale as Model.ability: at equal values a run succeeds about half the time. */
  difficulty: number;
  /** Tokens of repo the model will need to read. */
  context: number;
  /** Tokens it will need to write, before thinking. */
  output: number;
}

/**
 * Long jobs drift: more code in one sitting means more chances to lose the thread. My estimate,
 * not a published figure: each doubling past 9k tokens counts as 1.5 points harder.
 */
export const stretch = (output: number) => 1.5 * Math.max(0, Math.log2(output / 9000));

/** 1..5 from triage, placed on the ability scale. */
export const difficultyOf = (level: number) => [30, 36, 42, 48, 53, 58][Math.max(1, Math.min(5, Math.round(level)))];

const THINKING: Record<Effort, number> = { low: 1.15, medium: 1.5, high: 2.2, xhigh: 3.2, max: 6 };
const bucketOf = (difficulty: number) => Math.round(difficulty / 6);

export const prior = (ability: number, difficulty: number) => 0.98 / (1 + Math.exp(-(ability - difficulty) / 3.5));

/** Prior worth 8 observations, updated with what actually happened here. */
function learned(id: string, effort: string, difficulty: number, p0: number) {
  const row = db.prepare("select wins, losses from results where model = ? and effort = ? and bucket = ?").get(id, effort, bucketOf(difficulty)) as { wins: number; losses: number } | undefined;
  return row ? (p0 * 8 + row.wins) / (8 + row.wins + row.losses) : p0;
}

/** A win is an app that worked when it was used, or somebody saying so. That it compiles isn't one. */
export function recordOutcome(model: string, effort: string, difficulty: number, won: boolean, weight = 1) {
  db.prepare(
    "insert into results values (?, ?, ?, ?, ?) on conflict(model, effort, bucket) do update set wins = max(0, wins + excluded.wins), losses = max(0, losses + excluded.losses)",
  ).run(model, effort, bucketOf(difficulty), won ? weight : 0, won ? 0 : weight);
}

export function estimate(m: Model, effort: Effort, task: Task, warm = 0) {
  const out = task.output * THINKING[effort];
  // Fitted to one measured build (10.8 min, 22k tokens out, 2.0M in, part of it wasted on a browser hunt).
  const turns = 4 + task.output / 400 - (warm ? 2 : 0);
  // Each turn re-reads the conversation from cache; new tokens are the repo context plus its own output.
  // One that goes on has read most of the repo, but carries all it holds through every turn.
  const [start, read] = warm ? [warm, task.context / 5] : [6000, task.context];
  const fresh = (warm ? 1000 : start) + read + out;
  const reread = turns * (start + read / 2 + out / 2);
  const perTurn = priceOf(m, { input: (fresh + reread) / turns, cached: reread / turns, output: out / turns });
  const write = (((CACHE_WRITE[m.provider] ?? 1) - 1) * fresh * m.price.in) / 1e6;
  return { cost: perTurn * turns + write, minutes: (out / m.speed + turns * 5) / 60 };
}

interface Options {
  cap?: number;
  exclude?: Set<string>;
  /** Whether the highest effort may be picked. It thinks about three times as long as "high" for a few points more, so only when that was asked for, or when the rest has failed. */
  top?: boolean;
  warm?: Warm;
}

export function rank(task: Task, providers: Provider[], priority: Priority, o: Options & { ignoreLimits?: boolean } = {}): Candidate[] {
  const w = PRESETS[priority];
  const all: Candidate[] = [];
  const limits = new Map(providers.map((p) => [p, o.ignoreLimits ? { factor: 1, full: null } : pressure(p)]));
  for (const m of modelsFor(providers)) {
    const limit = limits.get(m.provider);
    if (!limit || limit.full || task.context * 2 > m.context) continue;
    for (const [e, ability] of Object.entries(m.ability)) {
      const effort = e as Effort;
      if (o.exclude?.has(`${m.id}:${effort}`) || (effort === "max" && !o.top)) continue;
      const success = learned(m.id, effort, task.difficulty, prior(ability, task.difficulty));
      const { cost: list, minutes } = estimate(m, effort, task, o.warm?.provider === m.provider && o.warm.model === m.id && o.warm.effort === effort ? o.warm.tokens : 0);
      const cost = onPlan(m.provider) ? list * PLAN_WEIGHT : list;
      const price = cost * limit.factor;
      const extraPrompts = (1 - success) / success;
      all.push({ model: m.id, label: m.label, provider: m.provider, effort, success, cost, minutes, extraPrompts, price, score: (price + minutes * w.minute) / success + extraPrompts * w.prompt });
    }
  }
  const affordable = o.cap ? all.filter((c) => onPlan(c.provider) || c.cost <= o.cap!) : all;
  const pool = affordable.length ? affordable : all;
  const reliable = pool.filter((c) => c.success >= w.floor);
  if (reliable.length) return reliable.sort((a, b) => a.score - b.score);
  // Nothing clears the bar: stay with those about as likely as the best, but don't pay any price for the last few points.
  const near = Math.max(...pool.map((c) => c.success)) * 0.85;
  return pool.sort((a, b) => Number(a.success < near) - Number(b.success < near) || a.score - b.score);
}

/** What each member of a team of `agents` has to do. The lead splits the work, then joins it up. */
export function shares(task: Task, agents: number) {
  const base = task.difficulty - stretch(task.output);
  const each = (task.output * 1.1) / agents;
  return {
    lead: { difficulty: base, output: 1200 + task.output * 0.15, context: task.context },
    // A part with agreed interfaces and its own files is a little easier than the whole.
    worker: { difficulty: base - 2 + stretch(each), output: each, context: 3000 + task.context / 2 },
    join: { difficulty: base, output: task.output * 0.15, context: task.context },
  };
}

/**
 * One agent or several? Same objective as for models. A team saves waiting, because parts run
 * side by side, and each part is shorter; it pays for that with the lead's extra work, repeated
 * reading, and a chance per helper that the pieces don't fit. `parts` is how many pieces could
 * really be done at the same time, so dependent work stays with one agent.
 */
export function crews(task: Task, parts: number, providers: Provider[], priority: Priority, o: Options & { max?: number; manual?: Manual } = {}): Crew[] {
  const w = PRESETS[priority];
  // Helpers start from nothing, so only one agent can go on with a conversation.
  const pick = (t: Task, warm?: Warm) => (o.manual ? manualOptions(t, o.manual, warm) : rank(t, providers, priority, { cap: o.cap, top: o.top, warm }))[0] as Candidate | undefined;
  const solo = pick(task, o.warm);
  if (!solo) return [];
  const out: Crew[] = [{ agents: 1, success: solo.success, cost: solo.cost, minutes: solo.minutes, score: solo.score }];
  for (let n = 2; n <= Math.min(parts, o.max ?? 5); n++) {
    const s = shares(task, n);
    const [lead, worker, join] = [pick(s.lead), pick(s.worker), pick(s.join)];
    if (!lead || !worker || !join) break;
    // The lead gets a chance to repair any part that came back wrong.
    const guess = lead.success * (1 - (1 - worker.success) * (1 - lead.success)) ** n * 0.985 ** (n - 1);
    const success = learned("team", `x${n}`, task.difficulty, guess);
    const cost = lead.cost + n * worker.cost + join.cost;
    const price = lead.price! + n * worker.price! + join.price!;
    if (o.cap && cost > o.cap && !onPlan(lead.provider)) break;
    const minutes = lead.minutes + worker.minutes * 1.15 + join.minutes;
    out.push({ agents: n, success, cost, minutes, score: (price + minutes * w.minute) / success + ((1 - success) / success) * w.prompt });
  }
  return out;
}

/**
 * Who looks an app over: a model that didn't build it. One that comes with a plan costs nothing
 * extra, so it goes first; then another company's, the cheapest that's good enough. Medium effort,
 * because the highest once spent $5 on one app without finishing.
 */
export function secondOpinion(builder: { provider: Provider; model: string } | undefined, providers: Provider[]): Manual | null {
  const maker = (p: Provider) => ({ chatgpt: "openai", claudeplan: "claude", googleplan: "gemini" } as Partial<Record<Provider, Provider>>)[p] ?? p;
  const price = (m: Model) => (onPlan(m.provider) ? 0 : m.price.in + m.price.out);
  const good = modelsFor(providers).filter((m) => (m.ability.medium ?? 0) >= 50);
  const kin = (m: Model) => Number(price(m) > 0 && builder !== undefined && maker(m.provider) === maker(builder.provider));
  const others = good.filter((m) => m.id !== builder?.model);
  const [m] = (others.length ? others : good).sort((a, b) => Number(price(a) > 0) - Number(price(b) > 0) || kin(a) - kin(b) || price(a) - price(b) || b.ability.medium! - a.ability.medium!);
  return m ? { provider: m.provider, model: m.id, effort: "medium" } : null;
}

export interface Manual { model: string; provider: Provider; effort?: Effort }
/** With the effort left open, it's chosen as for any model, the highest one aside. */
const manualOptions = (task: Task, m: Manual, warm?: Warm) => rank(task, [m.provider], "balanced", { ignoreLimits: true, top: m.effort === "max", warm }).filter((c) => c.model === m.model && (!m.effort || c.effort === m.effort));

/**
 * Whether to stand still until an account refills. Another model that's about as good takes over at
 * once. But a long build handed to one that will probably fail costs more time than the wait, and
 * the app is worse for it. `had` is the model that was at work when its account ran out.
 */
export function worthWaiting(task: Task, providers: Provider[], priority: Priority, o: { cap?: number; had?: Candidate; manual?: Manual } = {}): { until: number; provider: Provider; other: Candidate | null } | null {
  const full = providers.filter((p) => refills(p));
  if (!full.length) return null;
  const { floor } = PRESETS[priority];
  const best = (pool: Provider[]) => rank(task, pool, priority, { cap: o.cap, ignoreLimits: true })[0] as Candidate | undefined;
  const wanted = o.manual ? manualOptions(task, o.manual)[0] : o.had && full.includes(o.had.provider) ? o.had : best(providers.filter((p) => full.includes(p) || !pressure(p).full));
  if (!wanted || !full.includes(wanted.provider)) return null;
  const good = (c?: Candidate) => c && c.success > wanted.success - 0.15 && (c.success >= floor || c.success > wanted.success - 0.05);
  const other = o.manual ? null : (rank(task, providers, priority, { cap: o.cap })[0] ?? null);
  if (other && good(other)) return null;
  const [soonest] = full.filter((p) => p === wanted.provider || (!o.manual && good(best([p])))).map((provider) => ({ provider, until: refills(provider)! })).sort((a, b) => a.until - b.until);
  return { ...soonest, other };
}

const money = (n: number) => (n < 0.01 ? "under 1¢" : n < 1 ? `${Math.round(n * 100)}¢` : `$${n.toFixed(2)}`);

export function choose(task: Task, providers: Provider[], priority: Priority, o: Options & { manual?: Manual } = {}): Route {
  const ranked = rank(task, providers, priority, { ...o, ignoreLimits: Boolean(o.manual) });
  const full = ranked.length ? null : allFull(providers);
  if (full) throw new Error(full);
  if (!ranked.length) throw new Error("No AI is connected. Sign in to one in Settings.");
  if (o.manual) {
    const own = manualOptions(task, o.manual, o.warm);
    if (!own.length) throw new Error("That model can't take this task.");
    return { chosen: own[0], ranked: ranked.slice(0, 6), difficulty: task.difficulty, manual: true, reason: "You picked this model." };
  }
  const [best, next] = [ranked[0], ranked.find((c) => c.model !== ranked[0].model)];
  const pct = Math.round(best.success * 100);
  let reason = `${pct}% likely to finish in one go, ${onPlan(best.provider) ? `within your ${PLANS[best.provider]}` : `for about ${money(best.cost)}`}.`;
  if (next) {
    const d = Math.round((next.success - best.success) * 100);
    reason += d > 1 ? ` ${next.label} is ${d} points likelier, but not enough to repay its extra cost and wait.` : d < -1 ? ` ${next.label} is ${-d} points less likely.` : ` ${next.label} is about as likely but costs more overall.`;
  }
  if (o.warm && o.warm.provider === best.provider && o.warm.model === best.model && o.warm.effort === best.effort) reason += " It still knows this repo from the last request, so it needn't read it again.";
  return { chosen: best, ranked: ranked.slice(0, 6), difficulty: task.difficulty, manual: false, reason };
}

/** After a failed run the task is evidently harder than we thought: re-rank above what failed. */
export function escalate(task: Task, failed: Candidate, tried: Set<string>, providers: Provider[], priority: Priority, cap?: number): { task: Task; route: Route } | null {
  const ability = MODELS.find((m) => m.id === failed.model && m.provider === failed.provider)!.ability[failed.effort]!;
  const harder = { ...task, difficulty: Math.max(task.difficulty + 3, ability) };
  const strongerOnly = new Set(tried);
  for (const m of MODELS) for (const [e, a] of Object.entries(m.ability)) if (a <= ability) strongerOnly.add(`${m.id}:${e}`);
  try {
    return { task: harder, route: choose(harder, providers, priority, { cap, exclude: strongerOnly, top: true }) };
  } catch {
    return null;
  }
}
