import { RefreshCw, Square } from "lucide-react";
import { useEffect, useState } from "react";
import type { HostUsage, LimitWindow, RunEvent, SignIn, Usage } from "../server/types.ts";
import { api, minutes, money, useAction, usePoll, type LiveRepo, type Run } from "./api.ts";
import { Err, Page, Section } from "./bits.tsx";
import { Waiting } from "./Settings.tsx";
import { stageName } from "./steps.ts";
import { stepLine } from "./RunView.tsx";
import { Reviewers } from "./Reviews.tsx";
import { Steer } from "./Steer.tsx";

const loading = <p className="text-soft">Loading…</p>;

interface Going { runs: (Run & { repoName: string | null; step: RunEvent | null })[]; usage: Usage[] }

/** Everything working now, with how much of each account is left. */
export function Running({ repos }: { repos: LiveRepo[] }) {
  const { data, error, reload } = usePoll<Going>("/api/running", 2500);
  return (
    <Page title="Running now">
      <Err>{error}</Err>
      {!data && !error && loading}
      {data && (data.runs.length ? (
        <ul className="grid items-start gap-4 lg:grid-cols-2">
          {data.runs.map((r) => <Going key={r.id} run={r} usage={data.usage.find((u) => u.provider === r.route?.chosen.provider)} again={reload} />)}
        </ul>
      ) : <p className="text-soft">Nothing is running. Any number of apps can be worked on at once, with one request at a time in each.</p>)}
      <div className="mt-8 border-t border-line pt-7">
        <Section title="Reviewers" note="Models that look over your apps by themselves, on the schedule you set."><Reviewers repos={repos} /></Section>
        <Section title="AI limits" note="Auto weighs these. It holds back an account that's running low and skips one that has run out.">
          {!data && !error && loading}
          {data && (data.usage.length ? <div className="grid items-start gap-4 lg:grid-cols-2">{data.usage.map((u) => <Ai key={u.provider} u={u} again={reload} />)}</div> : <p className="text-soft">No AI model is connected yet. <a href="#/settings" className="link">Open Settings</a></p>)}
        </Section>
        <Hosting />
      </div>
    </Page>
  );
}

function Going({ run, usage, again }: { run: Going["runs"][number]; usage?: Usage; again: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const { busy, error, act } = useAction();
  const fullest = usage && tightest(usage);
  return (
    <li className="min-w-0 space-y-3 rounded-lg border border-line bg-panel p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <span className="mb-1 block text-sm text-soft">{run.repoName ?? "New app"}</span>
          <a href={`#/run/${run.id}`} className="line-clamp-3 font-semibold break-words hover:underline">{run.prompt || "Ship the current version"}</a>
        </div>
        <button className="btn shrink-0" disabled={busy} onClick={() => void act(async () => (await api("POST", `/api/runs/${run.id}/stop`), await again()))}><Square className="size-3.5" /> Stop</button>
      </div>
      <p className="flex min-w-0 items-center gap-2"><span className="pulsing size-2 shrink-0 rounded-full bg-ink" /><span className="shrink-0 font-medium">{stageName(run, run.stage ?? "plan")}</span><span className="truncate text-soft">{stepLine(run.step)}</span></p>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-soft">
        {run.route && <span>{(run.route.agents ?? 1) > 1 ? `${run.route.agents} agents led by ` : ""}{run.route.chosen.label}, {run.route.chosen.effort} effort</span>}
        <span>{minutes((Date.now() - run.startedAt) / 60_000)}</span>
        {run.cost > 0 && <span>{money(run.cost)}</span>}
      </p>
      {usage && (fullest ? <Meter name={`${usage.label}: ${fullest.name}`} percent={fullest.used} detail={resets(fullest)} /> : <p className="text-sm text-soft">{usage.label}: {money(usage.spent ?? 0)} this month, no limit to show</p>)}
      <Err>{error}</Err>
      {run.mode !== "ship" && (open ? <Steer run={run} onChange={again} /> : <button className="link min-h-9 text-sm font-medium" onClick={() => setOpen(true)}>Add to it or edit it{run.notes?.some((n) => !n.read) ? ` (${run.notes.filter((n) => !n.read).length} not read yet)` : ""}</button>)}
    </li>
  );
}

/* ---------- Limits ---------- */

/** What will run out first. Per-minute limits refill at once, so they only count when there's nothing else. */
const tightest = (u: Usage): LimitWindow | undefined => {
  const all = [...u.windows, ...(u.budget ? [budgetWindow(u)] : [])];
  const lasting = all.filter((w) => w.minutes === null || w.minutes > 5);
  return (lasting.length ? lasting : all).sort((a, b) => b.used - a.used)[0];
};
const budgetWindow = (u: Usage): LimitWindow => ({ name: "monthly budget", used: Math.min(100, ((u.spent ?? 0) / u.budget!) * 100), minutes: null, resetsAt: null });
const resets = (w: LimitWindow) => {
  if (!w.resetsAt || (w.minutes ?? 0) <= 5) return "";
  const far = w.resetsAt - Date.now() > 20 * 3_600_000;
  return `refills ${new Date(w.resetsAt).toLocaleString(undefined, far ? { weekday: "short", month: "short", day: "numeric" } : { hour: "numeric", minute: "2-digit" })}`;
};

export function Meter({ name, percent, value, detail }: { name: string; percent: number; value?: string; detail?: string }) {
  const p = Math.max(0, Math.min(100, percent));
  const amount = value ?? `${Math.round(p)}% used`;
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm"><span className="min-w-0 truncate">{name}</span><span className={`${p >= 90 ? "font-semibold text-bad" : "text-soft"}`}>{amount}{detail ? `, ${detail}` : ""}</span></div>
      <div role="meter" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p)} aria-valuetext={amount} className="mt-1.5 h-2 overflow-hidden rounded-sm bg-sunk ring-1 ring-line">
        <div className={`h-full ${p >= 90 ? "bg-bad" : "bg-ink/70"}`} style={{ width: p > 0 ? `max(2px, ${p}%)` : 0 }} />
      </div>
    </div>
  );
}

function Ai({ u, again }: { u: Usage; again: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(u.budget?.toString() ?? "");
  const { busy, error, act } = useAction();
  const save = (value: number | null) => act(async () => (await api("PUT", `/api/budgets/${u.provider}`, { amount: value }), setEditing(false), await again()));
  return (
    <div className="space-y-3 rounded-lg border border-line bg-panel p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3"><h3 className="font-semibold">{u.label}</h3>{(u.full || u.low) && <span className={`text-sm font-medium ${u.full ? "text-bad" : ""}`}>{u.full ? "At its limit" : "Running low, so Auto holds back"}</span>}</div>
      {u.windows.map((w) => <Meter key={w.name} name={w.name[0].toUpperCase() + w.name.slice(1)} percent={w.used} detail={resets(w)} />)}
      {!u.windows.length && <p className="text-sm text-soft">{u.provider === "googleplan" ? "Google shows what's left only in its own Antigravity app." : u.spent === null ? "The plan hasn't reported its limits yet." : u.provider === "gemini" ? "Google doesn't report how close you are to its limits." : "Its rate limits show here after the first request."}</p>}
      {u.spent !== null && (
        <>
          {u.budget ? <Meter name="Monthly budget" percent={(u.spent / u.budget) * 100} value={`${money(u.spent)} of ${money(u.budget)}`} /> : <p className="text-sm">{money(u.spent)} spent from Launchpad this month</p>}
          {editing ? (
            <form className="flex flex-wrap gap-2" onSubmit={(e) => (e.preventDefault(), void save(amount.trim() ? Number(amount) : null))}>
              <input className="field max-w-36" inputMode="decimal" autoFocus aria-label={`Monthly budget for ${u.label}, in dollars`} placeholder="Dollars" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
              <button className="btn" disabled={busy}>Save</button><button type="button" className="btn" onClick={() => setEditing(false)}>Cancel</button>
            </form>
          ) : <button className="link min-h-9 text-sm" onClick={() => setEditing(true)}>{u.budget ? "Change the budget" : "Set a monthly budget"}</button>}
        </>
      )}
      <Err>{error}</Err>
    </div>
  );
}

const amount = (n: number, unit: string) => (unit === "$" ? `$${n.toFixed(2)}` : n.toLocaleString(undefined, { maximumFractionDigits: n < 1 ? 3 : n < 100 ? 1 : 0 }));

function Hosting() {
  const [hosts, setHosts] = useState<HostUsage[] | null>(null);
  const { busy, error, act } = useAction();
  const load = (fresh = false) => act(async () => setHosts((await api<{ hosts: HostUsage[] }>("GET", `/api/usage${fresh ? "?fresh=1" : ""}`)).hosts));
  useEffect(() => void load(), []);
  return (
    <Section title="Hosting limits" note="What each service reports about your account. Some share more than others.">
      <button className="btn mb-4" disabled={busy} onClick={() => void load(true)}><RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} /> {busy ? "Asking each service…" : "Refresh"}</button>
      <Err>{error}</Err>
      {hosts && !hosts.length && <p className="text-soft">No hosting service is connected yet. <a href="#/settings" className="link">Open Settings</a></p>}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {hosts?.map((h) => (
          <div key={h.service} className="space-y-3 rounded-lg border border-line bg-panel p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3"><h3 className="font-semibold">{h.label}{h.plan && <span className="ml-2 font-normal text-soft">{h.plan} plan</span>}</h3><a href={h.link} target="_blank" rel="noreferrer" className="link text-sm">See all of it</a></div>
            {h.items.map((i) => i.limit ? <Meter key={i.name} name={i.name} percent={(i.used / i.limit) * 100} value={`${amount(i.used, i.unit)} of ${amount(i.limit, i.unit)}${i.unit === "$" ? "" : ` ${i.unit}`}`} />
              : <p key={i.name} className="flex justify-between gap-3 text-sm"><span>{i.name}</span><span className="text-soft">{amount(i.used, i.unit)}{i.unit === "$" ? "" : ` ${i.unit}`}</span></p>)}
            {h.note && <p className="text-sm text-soft">{h.note}</p>}
            {h.allow && <Allow done={() => void load(true)} />}
          </div>
        ))}
      </div>
    </Section>
  );
}

/** Asks GitHub for the one extra permission its billing pages need. */
function Allow({ done }: { done: () => void }) {
  const [flow, setFlow] = useState<SignIn>({ state: "idle" });
  const { error, act } = useAction();
  const going = flow.state === "preparing" || flow.state === "waiting";
  useEffect(() => {
    if (!going) return;
    const t = setInterval(() => void api<SignIn>("GET", "/api/signin/github").then((s) => (setFlow(s), s.state === "done" && done()), () => {}), 1200);
    return () => clearInterval(t);
  }, [going]);
  return (
    <div className="space-y-2">
      {going ? <><Waiting flow={flow} name="GitHub" /><button className="btn" onClick={() => void act(async () => (await api("DELETE", "/api/signin/github"), setFlow({ state: "idle" })))}>Cancel</button></>
        : <button className="btn" onClick={() => void act(async () => setFlow(await api<SignIn>("POST", "/api/signin/github?usage=1")))}>Allow it on GitHub</button>}
      <Err>{error || (flow.state === "failed" ? flow.error : "")}</Err>
    </div>
  );
}
