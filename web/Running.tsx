import { useState } from "react";
import type { RunEvent, Usage } from "../server/types.ts";
import { minutes, money, usePoll, type Run } from "./api.ts";
import { Err, Page, Stop } from "./bits.tsx";
import { Meter, resets, tightest } from "./Limits.tsx";
import { stageName } from "./steps.ts";
import { stepLine } from "./RunView.tsx";
import { Steer } from "./Steer.tsx";

interface Going { runs: (Run & { repoName: string | null; step: RunEvent | null })[]; usage: Usage[] }

/** Everything working now, with how much is left of the account it uses. */
export function Running() {
  const { data, error, reload } = usePoll<Going>("/api/running", 2500);
  return (
    <Page title="Running now" note={<>What's left of each account is in Settings, under <a className="link" href="#/settings/limits">Usage and limits</a>.</>}>
      <Err>{error}</Err>
      {!data && !error && <p className="text-soft">Loading…</p>}
      {data && (data.runs.length ? (
        <ul className="cards">
          {data.runs.map((r) => <Going key={r.id} run={r} usage={data.usage.find((u) => u.provider === r.route?.chosen.provider)} again={reload} />)}
        </ul>
      ) : <p className="text-soft">Nothing is running. Any number of apps can be worked on at once, with one request at a time in each.</p>)}
    </Page>
  );
}

function Going({ run, usage, again }: { run: Going["runs"][number]; usage?: Usage; again: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const fullest = usage && tightest(usage);
  return (
    <li className="min-w-0 space-y-3 rounded-lg border border-line bg-panel p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <span className="mb-1 block text-sm text-soft">{run.repoName ?? "New app"}</span>
          <a href={`#/run/${run.id}`} className="line-clamp-3 font-semibold break-words hover:underline">{run.prompt || "Ship the current version"}</a>
        </div>
        <Stop id={run.id} again={again} />
      </div>
      <p className="flex min-w-0 items-center gap-2"><span className="pulsing size-2 shrink-0 rounded-full bg-ink" /><span className="shrink-0 font-medium">{stageName(run, run.stage ?? "plan")}</span><span className="truncate text-soft">{stepLine(run.step)}</span></p>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-soft">
        {run.route && <span>{(run.route.agents ?? 1) > 1 ? `${run.route.agents} agents led by ` : ""}{run.route.chosen.label}, {run.route.chosen.effort} effort</span>}
        <span>{minutes((Date.now() - run.startedAt) / 60_000)}</span>
        {run.cost > 0 && <span>{money(run.cost)}</span>}
      </p>
      {usage && (fullest ? <Meter name={`${usage.label}: ${fullest.name}`} percent={fullest.used} detail={resets(fullest)} /> : <p className="text-sm text-soft">{usage.label}: {money(usage.spent ?? 0)} this month, no limit to show</p>)}
      {run.mode !== "ship" && (open ? <Steer run={run} onChange={again} /> : <button className="btn-link text-sm font-medium" onClick={() => setOpen(true)}>Add to it or edit it{run.notes?.some((n) => !n.read) ? ` (${run.notes.filter((n) => !n.read).length} not read yet)` : ""}</button>)}
    </li>
  );
}
