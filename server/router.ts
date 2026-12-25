import { db } from "./db.ts";
import { MODELS, priceOf, type Model } from "./models.ts";
import type { Candidate, Effort, Priority, Provider, Route } from "./types.ts";

/**
 * Picks the model and effort that minimise the expected total cost of FINISHING the task:
 *
 *   score = (API dollars + wait x dollars/min) / p  +  dollars/follow-up x (1 - p) / p
 *
 * p is the chance one run succeeds. With independent retries a task takes 1/p runs and
 * (1 - p)/p extra prompts from you, so "smart", "cheap", "fast" and "few prompts" all land
 * in one unit. The presets only change what a minute and a follow-up are worth.
 */
export const PRESETS: Record<Priority, { minute: number; prompt: number; floor: number }> = {
  balanced: { minute: 0.03, prompt: 2, floor: 0.6 },
  quality: { minute: 0.01, prompt: 15, floor: 0.75 },
  cheap: { minute: 0.002, prompt: 0.3, floor: 0.4 },
  fast: { minute: 0.4, prompt: 2, floor: 0.6 },
};

/** A ChatGPT plan costs nothing per call but has usage limits, so it is priced at a fraction. */
export const PLAN_WEIGHT = 0.15;

export interface Task {
  /** Same scale as Model.ability: at equal values a run succeeds about half the time. */
  difficulty: number;
  /** Tokens of repo the model will need to read. */
  context: number;
  /** Tokens it will need to write, before thinking. */
  output: number;
}

/** 1..5 from triage, placed on the ability scale. */
export const difficultyOf = (level: number) => [30, 36, 42, 48, 53, 58][Math.max(1, Math.min(5, Math.round(level)))];

const THINKING: Record<Effort, number> = { low: 1.15, medium: 1.5, high: 2.2, xhigh: 3.2, max: 6 };
const bucketOf = (difficulty: number) => Math.round(difficulty / 6);

export const prior = (ability: number, difficulty: number) => 0.98 / (1 + Math.exp(-(ability - difficulty) / 3.5));

/** Prior worth 8 observations, updated with what actually happened here. */
function learned(m: Model, effort: Effort, difficulty: number, p0: number) {
  const row = db.prepare("select wins, losses from outcomes where model = ? and effort = ? and bucket = ?").get(m.id, effort, bucketOf(difficulty)) as { wins: number; losses: number } | undefined;
  return row ? (p0 * 8 + row.wins) / (8 + row.wins + row.losses) : p0;
}

export function recordOutcome(model: string, effort: Effort, difficulty: number, won: boolean, weight = 1) {
  db.prepare(
    "insert into outcomes values (?, ?, ?, ?, ?) on conflict(model, effort, bucket) do update set wins = max(0, wins + excluded.wins), losses = max(0, losses + excluded.losses)",
  ).run(model, effort, bucketOf(difficulty), won ? weight : 0, won ? 0 : weight);
}

export function estimate(m: Model, effort: Effort, task: Task) {
  const out = task.output * THINKING[effort];
  // Fitted to one measured build (10.8 min, 22k tokens out, 2.0M in, part of it wasted on a browser hunt).
  const turns = 4 + task.output / 400;
  // Each turn re-reads the conversation from cache; new tokens are the repo context plus its own output.
  const fresh = 6000 + task.context + out;
  const reread = turns * (6000 + task.context / 2 + out / 2);
  const perTurn = priceOf(m, { input: (fresh + reread) / turns, cached: reread / turns, output: out / turns });
  return { cost: perTurn * turns, minutes: (out / m.speed + turns * 5) / 60 };
}

export function rank(task: Task, providers: Provider[], priority: Priority, o: { cap?: number; exclude?: Set<string> } = {}): Candidate[] {
  const w = PRESETS[priority];
  const all: Candidate[] = [];
  for (const m of MODELS) {
    if (!providers.includes(m.provider) || task.context * 2 > m.context) continue;
    for (const [e, ability] of Object.entries(m.ability)) {
      const effort = e as Effort;
      if (o.exclude?.has(`${m.id}:${effort}`)) continue;
      const success = learned(m, effort, task.difficulty, prior(ability, task.difficulty));
      const { cost: list, minutes } = estimate(m, effort, task);
      const cost = m.provider === "chatgpt" ? list * PLAN_WEIGHT : list;
      const extraPrompts = (1 - success) / success;
      all.push({ model: m.id, label: m.label, provider: m.provider, effort, success, cost, minutes, extraPrompts, score: (cost + minutes * w.minute) / success + extraPrompts * w.prompt });
    }
  }
  const affordable = o.cap ? all.filter((c) => c.provider === "chatgpt" || c.cost <= o.cap!) : all;
  const pool = affordable.length ? affordable : all;
  const reliable = pool.filter((c) => c.success >= w.floor);
  // Nothing clears the bar: take the most likely to work rather than the cheapest to fail.
  return reliable.length ? reliable.sort((a, b) => a.score - b.score) : pool.sort((a, b) => b.success - a.success);
}

const money = (n: number) => (n < 0.01 ? "under 1¢" : n < 1 ? `${Math.round(n * 100)}¢` : `$${n.toFixed(2)}`);

export function choose(task: Task, providers: Provider[], priority: Priority, o: { cap?: number; exclude?: Set<string>; manual?: { model: string; provider: Provider; effort?: Effort } } = {}): Route {
  const ranked = rank(task, providers, priority, o);
  if (!ranked.length) throw new Error("No AI provider is connected. Add a key or sign in with ChatGPT in Settings.");
  if (o.manual) {
    const own = rank(task, [o.manual.provider], priority).filter((c) => c.model === o.manual!.model && (!o.manual!.effort || c.effort === o.manual!.effort));
    if (!own.length) throw new Error("That model can't take this task.");
    return { chosen: own[0], ranked: ranked.slice(0, 6), difficulty: task.difficulty, manual: true, reason: "You picked this model." };
  }
  const [best, next] = [ranked[0], ranked.find((c) => c.model !== ranked[0].model)];
  const pct = Math.round(best.success * 100);
  let reason = `${pct}% likely to finish in one go, ${best.provider === "chatgpt" ? "within your ChatGPT plan" : `for about ${money(best.cost)}`}.`;
  if (next) {
    const d = Math.round((next.success - best.success) * 100);
    reason += d > 1 ? ` ${next.label} is ${d} points likelier, but not enough to repay its extra cost and wait.` : d < -1 ? ` ${next.label} is ${-d} points less likely.` : ` ${next.label} is about as likely but costs more overall.`;
  }
  return { chosen: best, ranked: ranked.slice(0, 6), difficulty: task.difficulty, manual: false, reason };
}

/** After a failed run the task is evidently harder than we thought: re-rank above what failed. */
export function escalate(task: Task, failed: Candidate, tried: Set<string>, providers: Provider[], priority: Priority, cap?: number): { task: Task; route: Route } | null {
  const ability = MODELS.find((m) => m.id === failed.model && m.provider === failed.provider)!.ability[failed.effort]!;
  const harder = { ...task, difficulty: Math.max(task.difficulty + 3, ability) };
  const strongerOnly = new Set(tried);
  for (const m of MODELS) for (const [e, a] of Object.entries(m.ability)) if (a <= ability) strongerOnly.add(`${m.id}:${e}`);
  try {
    return { task: harder, route: choose(harder, providers, priority, { cap, exclude: strongerOnly }) };
  } catch {
    return null;
  }
}
