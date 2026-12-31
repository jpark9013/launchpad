import { codexLimits } from "./agent/codex.ts";
import { db, settings } from "./db.ts";
import { onPlan, PLANS } from "./plans.ts";
import type { LimitWindow, Provider, Usage } from "./types.ts";

/**
 * How close each AI account is to running out, and what that does to Auto's choice.
 * The ChatGPT and Claude plans report their own windows. Accounts billed per use have no allowance to read,
 * so for those it's the per-minute limits their answers mention and a monthly budget of your own.
 */
db.exec("create table if not exists spending (provider text, month text, cost real not null, tokens integer not null, primary key (provider, month))");

export const LABEL: Record<Provider, string> = { ...PLANS, claude: "Claude API", openai: "OpenAI API", gemini: "Gemini API" };
const month = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const nextMonth = () => new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).getTime();
const monthMinutes = () => (nextMonth() - new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime()) / 60_000;

export function recordSpending(provider: Provider, cost: number, tokens: number) {
  db.prepare("insert into spending values (?, ?, ?, ?) on conflict(provider, month) do update set cost = cost + excluded.cost, tokens = tokens + excluded.tokens").run(provider, month(), cost, tokens);
}
const spent = (p: Provider) => (db.prepare("select cost from spending where provider = ? and month = ?").get(p, month()) as { cost: number } | undefined)?.cost ?? 0;

const budgets = () => settings.get<Partial<Record<Provider, number>>>("budgets", {});
export function setBudget(p: Provider, amount: number | null) {
  const { [p]: _, ...rest } = budgets();
  settings.set("budgets", amount ? { ...rest, [p]: amount } : rest);
}

/* ---------- What the accounts report ---------- */

const windows = new Map<Provider, LimitWindow[]>();
/** Turned away until then. Money running out doesn't come back by waiting. */
const blocked = new Map<Provider, { until: number; money: boolean }>();
const current = (w: LimitWindow) => !w.resetsAt || w.resetsAt > Date.now();
export const setWindows = (p: Provider, w: LimitWindow[]) => void windows.set(p, w);

let plan: { at: number; reading?: Promise<void> } = { at: 0 };
/** Asks ChatGPT how much of the plan is used. Asking uses none of it. */
export async function readPlan(maxAgeMs = 60_000) {
  if (Date.now() - plan.at < maxAgeMs) return;
  plan.reading ??= codexLimits()
    .then((w) => {
      if (w) setWindows("chatgpt", w);
      if (w && !w.some((x) => x.used >= 99)) blocked.delete("chatgpt");
    }, () => {})
    .finally(() => (plan = { at: Date.now() }));
  await plan.reading;
}

const after = (s: string | null): number | null => {
  if (!s) return null;
  if (/^\d{4}-/.test(s)) return Date.parse(s);
  // OpenAI writes these as 1h2m3s, 850ms and so on.
  const units: Record<string, number> = { h: 3_600_000, m: 60_000, s: 1000, ms: 1 };
  return Date.now() + [...s.matchAll(/([\d.]+)(ms|h|m|s)/g)].reduce((t, [, n, u]) => t + Number(n) * units[u], 0);
};
/** A fetch that notes the limits each answer mentions. */
export const watched = (p: "claude" | "openai"): typeof fetch => async (input, init) => {
  const r = await fetch(input, init);
  const read = (what: string) => {
    const [limit, left, reset] = p === "claude" ? ["limit", "remaining", "reset"].map((k) => r.headers.get(`anthropic-ratelimit-${what}-${k}`)) : ["limit", "remaining", "reset"].map((k) => r.headers.get(`x-ratelimit-${k}-${what}`));
    return Number(limit) > 0 && left !== null ? { name: `${what} per minute`, used: Math.max(0, Math.min(100, 100 - (Number(left) / Number(limit)) * 100)), minutes: 1, resetsAt: after(reset) } : null;
  };
  const found = ["requests", "tokens"].map(read).filter((w) => w !== null);
  if (found.length) setWindows(p, found);
  return r;
};

/** The time a refusal names: "resets 4:30am", "resets Jan 3, 4am", "try again at 9:15 PM". */
export function readReset(said: string, now = new Date()): number | null {
  const m = /(?:resets|try again)(?: at| on)?\s+(?:([A-Z][a-z]{2})[a-z]* (\d{1,2})(?:st|nd|rd|th)?,?(?: \d{4},?)?(?: at)? )?(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m/i.exec(said);
  if (!m) return null;
  const [, month, day, hour, minute = "0", half] = m;
  const at = new Date(now);
  at.setHours((Number(hour) % 12) + (half.toLowerCase() === "p" ? 12 : 0), Number(minute), 0, 0);
  if (month) at.setMonth(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(month.toLowerCase()), Number(day));
  if (at <= now) month ? at.setFullYear(at.getFullYear() + 1) : at.setDate(at.getDate() + 1);
  return at.getTime();
}

/** Called when a run is turned away, so the next one doesn't walk into the same wall. Says whether it was a limit. */
export async function noteFailure(p: Provider, e: Error & { status?: number }): Promise<boolean> {
  const money = /credit balance|insufficient_quota|billing|out of credit/i.test(e.message);
  if (!money && e.status !== 429 && !/usage limit|(?:hit|reached) your (?!\S* ?spending).{0,30}limit|rate.?limit|too many requests|quota|RESOURCE_EXHAUSTED/i.test(e.message)) return false;
  if (p === "chatgpt") await readPlan(0);
  const full = windows.get(p)?.filter((w) => w.used >= 90 && w.resetsAt && (w.minutes ?? 0) > 5).map((w) => w.resetsAt!) ?? [];
  blocked.set(p, { money, until: full.length ? Math.max(...full) : ((!money && readReset(e.message)) || Date.now() + (money ? 60 : 10) * 60_000) });
  return true;
}

/* ---------- What that means for choosing ---------- */

/** Everything that can run out, the monthly budget included. Per-minute limits refill too soon to matter. */
function allowances(p: Provider): LimitWindow[] {
  const budget = budgets()[p];
  return [
    ...(windows.get(p) ?? []).filter((w) => (w.minutes ?? 0) > 5 && current(w)),
    ...(budget ? [{ name: "monthly budget", used: Math.min(100, (spent(p) / budget) * 100), minutes: monthMinutes(), resetsAt: nextMonth() }] : []),
  ];
}

/**
 * How much dearer an account should look because it's running low. 1 is an ordinary pace: as much
 * of the allowance left as there is time until it refills. Used faster than that it goes up, and
 * steeply in the last fifth. Used slower it goes down, since what's left over is lost anyway.
 */
export function pressure(p: Provider): { factor: number; full: LimitWindow | null } {
  const until = blocked.get(p)?.until ?? 0;
  if (until > Date.now()) return { factor: 1, full: { name: "limit", used: 100, minutes: null, resetsAt: until } };
  let factor = onPlan(p) ? 0.5 : 1;
  for (const w of allowances(p)) {
    if (w.used >= 99) return { factor: 1, full: w };
    const left = 1 - w.used / 100;
    const time = w.resetsAt && w.minutes ? Math.min(1, (w.resetsAt - Date.now()) / 60_000 / w.minutes) : 1;
    factor = Math.max(factor, (time / left) * (1 + 10 * Math.max(0, 0.2 - left)));
  }
  return { factor: Math.min(factor, 30), full: null };
}

/** When an account that's out comes back by itself. Null when it isn't out, or when that takes money or a bigger budget. */
export function refills(p: Provider): number | null {
  const { full } = pressure(p);
  return full && full.name !== "monthly budget" && !blocked.get(p)?.money ? full.resetsAt : null;
}

export const when = (t: number | null) => {
  if (!t) return "";
  const far = t - Date.now() > 20 * 3_600_000;
  return new Date(t).toLocaleString("en-US", far ? { month: "short", day: "numeric" } : { hour: "numeric", minute: "2-digit" });
};
const fullNote = (p: Provider, w: LimitWindow) => `${LABEL[p]} is at its ${w.name === "monthly budget" ? "monthly budget" : "limit"}${w.resetsAt ? ` until ${when(w.resetsAt)}` : ""}`;

/** One sentence per account whose limits changed the choice. */
export function limitNotes(providers: Provider[]): string {
  return providers.flatMap((p) => {
    const { factor, full } = pressure(p);
    if (full) return [`${fullNote(p, full)}, so I left it out.`];
    if (factor < 1.5) return [];
    const w = allowances(p).sort((a, b) => b.used - a.used)[0];
    return [`${LABEL[p]} has used ${Math.round(w.used)}% of its ${w.name}, so I'm saving the rest for work that needs it.`];
  }).join(" ");
}
/** Why nothing can be chosen, when every connected account is out. */
export function allFull(providers: Provider[]): string | null {
  const notes = providers.map((p) => ({ p, full: pressure(p).full }));
  if (!notes.length || notes.some((n) => !n.full)) return null;
  return `${notes.map((n) => fullNote(n.p, n.full!)).join(", and ")}. Wait until then, connect another model in Settings, or pick a model by hand.`;
}

export const usage = (providers: Provider[]): Usage[] => providers.map((p) => {
  const { factor, full } = pressure(p);
  return {
    provider: p, label: LABEL[p], windows: (windows.get(p) ?? []).map((w) => (current(w) ? w : { ...w, used: 0, resetsAt: null })),
    spent: onPlan(p) ? null : spent(p), budget: budgets()[p] ?? null, fullUntil: full?.resetsAt ?? null, full: Boolean(full), low: factor >= 1.5,
  };
});
