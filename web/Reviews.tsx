import { Pause, Play } from "lucide-react";
import type { ReactNode } from "react";
import type { Instruction, Review } from "../server/types.ts";
import { ago, api, useAction, usePoll, type LiveRepo } from "./api.ts";
import { Err } from "./bits.tsx";

export interface Prefs { autoDebug: boolean; instructions: Instruction[]; review: Review; reviewPaused: boolean }
const EVERY: [number, string][] = [[0, "Off"], [4, "Every 4 hours"], [24, "Every day"], [168, "Every week"]];

export function ReviewChoice({ value, onChange, disabled, children }: { value: Review; onChange: (r: Review) => void; disabled?: boolean; /** What else belongs on that line. */ children?: ReactNode }) {
  return (
    <div className="@container"><div className="actions">
      <select aria-label="How often" className="pick" disabled={disabled} value={value.every} onChange={(e) => onChange({ ...value, every: Number(e.target.value) })}>
        {EVERY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {value.every > 0 && (
        <select aria-label="What it may do" className="pick" disabled={disabled} value={value.does} onChange={(e) => onChange({ ...value, does: e.target.value as Review["does"] })}>
          <option value="suggest">Suggest improvements</option>
          <option value="change">Make improvements itself</option>
        </select>
      )}
      {children}
    </div></div>
  );
}

const ABOUT = "A different model than the one that built the app looks it over once for bugs, security, ease of use and simplicity. After that it only looks at what changed, and does nothing while little has. With a ChatGPT sign-in it uses that plan and costs nothing extra. Otherwise each look stops at 50¢, and so does carrying out what it found. It waits when your AI limits are low, and works while Launchpad is open.";

/** One repo's reviewer. */
export function Reviewer({ repo, again }: { repo: LiveRepo; again: () => Promise<void> }) {
  const { data: prefs, error: loadError } = usePoll<Prefs>("/api/prefs", 30_000);
  const { busy, error, act } = useAction();
  if (!prefs) return <p className="text-soft">{loadError || "Loading…"}</p>;
  const now = repo.review ?? prefs.review;
  const save = (review: Review | null) => void act(async () => (await api("PATCH", `/api/repos/${repo.id}`, { review }), await again()));
  return (
    <div className="max-w-2xl space-y-4">
      <p className="max-w-prose text-soft">{ABOUT}</p>
      <ReviewChoice value={now} disabled={busy} onChange={save}>
        {now.every > 0 && <button className="btn" disabled={busy} onClick={() => save({ ...now, paused: !now.paused })}>{now.paused ? <><Play className="size-4" /> Resume</> : <><Pause className="size-4" /> Pause</>}</button>}
        {repo.review && <button className="btn-link" disabled={busy} onClick={() => save(null)}>Use the choice in Settings</button>}
      </ReviewChoice>
      {now.every > 0 && <p>{prefs.reviewPaused ? <>All reviewers are paused under <a className="link" href="#/running">Running and limits</a>.</> : now.paused ? "Paused." : repo.reviewed ? `Last look ${ago(repo.reviewed.at)}.` : "The first look starts within a few minutes, once nothing else is running here."} {!now.paused && (now.does === "suggest" ? "Each look leaves a plan in the chat that you can carry out with one click." : repo.autoShip ? "Its changes go online once they pass the check. Undo works on them." : "Its changes wait in the folder for you to ship.")}</p>}
      <Err>{error}</Err>
    </div>
  );
}

/** Every reviewer at once, on the Running page. */
export function Reviewers({ repos }: { repos: LiveRepo[] }) {
  const { data: prefs, error: loadError, reload } = usePoll<Prefs>("/api/prefs", 10_000);
  const { busy, error, act } = useAction();
  if (!prefs) return <p className="text-soft">{loadError || "Loading…"}</p>;
  const on = repos.filter((r) => (r.review ?? prefs.review).every > 0);
  return (
    <>
      {on.length === 0 ? <p className="text-soft">None are on. Turn one on under Reviewer on an app's page, or for every app in <a className="link" href="#/settings/automation">Settings</a>.</p> : (
        <>
          <button className="btn" disabled={busy} onClick={() => void act(async () => (await api("PUT", "/api/prefs", { reviewPaused: !prefs.reviewPaused }), await reload()))}>{prefs.reviewPaused ? <><Play className="size-4" /> Resume all</> : <><Pause className="size-4" /> Pause all</>}</button>
          <ul className="mt-4 divide-y divide-line rounded-lg border border-line bg-panel">
            {on.map((r) => {
              const v = r.review ?? prefs.review;
              return <li key={r.id} className="flex min-h-11 flex-wrap items-center gap-x-4 px-4 py-1"><a className="btn-link max-w-full font-medium break-words" href={`#/repo/${r.id}`}>{r.name}</a><span className="text-soft">{prefs.reviewPaused || v.paused ? "Paused" : EVERY.find(([e]) => e === v.every)?.[1]}{r.reviewed ? `, last ${ago(r.reviewed.at)}` : ""}</span></li>;
            })}
          </ul>
        </>
      )}
      <div className="mt-2 empty:hidden"><Err>{error}</Err></div>
    </>
  );
}
