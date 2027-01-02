import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import type { AiUse } from "../server/guardrail.ts";
import type { Finding } from "../server/scan.ts";
import type { Live } from "../server/types.ts";
import { ago, api, minutes, useAction, type LiveRepo, type Run } from "./api.ts";
import { Dot, Err, Section, type Tone } from "./bits.tsx";
import { Flow } from "./Flow.tsx";
import { Share } from "./Share.tsx";
import { outcomeOf } from "./steps.ts";

const DEPLOY: Record<string, [Tone, string]> = { ready: ["ok", "Ready"], building: ["busy", "Building"], error: ["bad", "Failed"], canceled: ["idle", "Canceled"] };

const MACHINE: typeof DEPLOY = { ready: ["ok", "Running"], building: ["busy", "Starting"], error: ["bad", "Failed"], canceled: ["idle", "Stopped"] };

/** Programs on Fly.io cost money while they run and explain themselves in a log. */
function FlyControls({ repo }: { repo: LiveRepo }) {
  const [logs, setLogs] = useState<string | null>(null);
  const { busy, error, act } = useAction();
  const machines = repo.status?.deployments.filter((d) => d.source === "fly") ?? [];
  const on = machines.some((d) => d.state !== "canceled");
  return (
    <Section title={`Running on Fly.io as ${repo.flyApp}`} note={on ? "It runs, and is charged for, all the time. Pause it under More at the top of this page." : machines.length ? "It's stopped. Only its storage is charged for." : undefined}>
      <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={busy} onClick={() => void act(async () => setLogs((await api<{ logs: string }>("GET", `/api/repos/${repo.id}/logs`)).logs))}>{logs === null ? "Show its log" : "Refresh the log"}</button>
      </div>
      {logs !== null && <pre tabIndex={0} aria-label="Log" className="mt-3 max-h-96 overflow-auto rounded-md bg-sunk p-3 font-mono text-xs whitespace-pre-wrap">{logs.trim() || "Nothing logged recently."}</pre>}
      <div className="mt-2"><Err>{error}</Err></div>
    </Section>
  );
}

interface Safe { checked: number; findings: Finding[]; ai: AiUse[] }

/** What Launchpad checks before anything goes online, and how this repo does right now. */
function Safeguards({ repo, safe, accept }: { repo: LiveRepo; safe: Safe; accept: (fingerprint: string) => void }) {
  if (!safe.checked) return null;
  const { findings, ai } = safe;
  return (
    <Section title="Safeguards" note="Checked every time this goes online. Launchpad won't push or deploy while one of these fails.">
      <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
        {(ai.length > 0 || repo.status?.usesAi) && <li className="px-4 py-3">
          <span className="flex items-center gap-2.5 font-medium"><Dot state={ai.length ? "bad" : "ok"} />{ai.length ? "Uses AI in a way that isn't allowed" : "Nothing here runs AI on your account"}</span>
          <p className="mt-1 ml-5 max-w-prose text-soft">{ai.length ? "Visitors have to sign in with their own AI account. Ask for that in the chat." : "Visitors sign in with their own account to ask for an AI response."}</p>
          {ai.length > 0 && <ul className="mt-2 ml-5">{ai.slice(0, 10).map((u) => <li key={u.file + u.line + u.what}><span className="font-mono text-xs">{u.file}:{u.line}</span> <span className="text-soft">{u.what}</span></li>)}</ul>}
        </li>}
        <li className="px-4 py-3">
          <span className="flex items-center gap-2.5 font-medium"><Dot state={findings.length ? "bad" : "ok"} />{findings.length ? "Secrets in your files" : "No secrets in its files"}</span>
          <p className="mt-1 ml-5 max-w-prose text-soft">{findings.length ? "Take these out. If a key was ever committed, replace it with a new one too." : "No passwords or keys were found, including any that belong to your other repos."}</p>
          {findings.length > 0 && (
            <ul className="mt-2 ml-5 space-y-2">
              {findings.slice(0, 30).map((f) => (
                <li key={f.fingerprint + f.line} className="flex flex-wrap items-center gap-3">
                  <span className="min-w-0 flex-1 basis-60">{f.what} <span className="block truncate font-mono text-xs text-soft">{f.file}{f.line ? `:${f.line}` : ""}</span></span>
                  {f.kind === "pattern" && <button className="btn" onClick={() => accept(f.fingerprint)}>Not a secret</button>}
                </li>
              ))}
            </ul>
          )}
        </li>
      </ul>
    </Section>
  );
}

const when = (t: number) => new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const tried = (l?: Live) => (l?.faults === 0 ? "everything pressed worked" : l?.faults ? `${l.faults} ${l.faults === 1 ? "thing" : "things"} didn't work` : "");

/** The version a deploy put online, if it can still be put back. Kept runs from before the commit was written down go by the time. */
const liveOf = (run: Run, lives: Live[]) =>
  run.commit ? lives.find((l) => l.commit === run.commit)
  : run.state === "succeeded" ? lives.filter((l) => l.at >= run.startedAt && l.at <= run.finishedAt!).sort((a, b) => b.at - a.at)[0] : undefined;

/** Every time this went online or tried to, with a way back to the versions the host still has. */
function History({ repo, again }: { repo: LiveRepo; again: () => Promise<void> }) {
  const [list, setList] = useState<{ runs: Run[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState("");
  const { busy, error, act } = useAction();
  const { lives = [] } = repo;
  const load = async (before?: number) => {
    const d = await api<{ runs: Run[]; more: boolean }>("GET", `/api/repos/${repo.id}/deploys${before ? `?before=${before}` : ""}`);
    setFailed("");
    setList((old) => {
      if (before) return { runs: [...(old?.runs ?? []), ...d.runs], more: d.more };
      // Whatever was opened with Show earlier stays.
      const earlier = d.runs.length ? (old?.runs ?? []).filter((r) => r.startedAt < d.runs.at(-1)!.startedAt) : [];
      return { runs: [...d.runs, ...earlier], more: earlier.length ? old!.more : d.more };
    });
  };
  // The status is looked at again after every run, so this changes even when one was too quick to be seen running.
  useEffect(() => {
    const look = () => void load().catch((e: Error) => setFailed(e.message));
    look();
    if (!repo.busy) return;
    const t = setInterval(look, 4000);
    return () => clearInterval(t);
  }, [repo.id, repo.busy, repo.status?.checkedAt, lives[0]?.ref]);

  const back = (l: Live) => <button className="btn" disabled={busy || repo.busy} onClick={() => void act(async () => (await api("POST", `/api/repos/${repo.id}/back`, { ref: l.ref }), await again()))}>Put back online</button>;
  const rows = (list?.runs ?? []).map((run) => ({ run, live: liveOf(run, lives) }));
  const online = rows.find((r) => r.live && r.live === lives[0])?.run;
  const others = lives.filter((l) => !rows.some((r) => r.live === l));
  return (
    <Section title={repo.form ? "Saved to GitHub" : "Deployment history"} note={lives.length > 1 ? "Putting a version back online takes about a minute, without building. The code goes back with it; saved data doesn't." : undefined}>
      {!list && !failed && <p className="text-soft">Loading…</p>}
      {list && !rows.length && !others.length && <p className="max-w-prose text-soft">{repo.form ? "Nothing has been saved to GitHub yet. Press Ship at the top of this page, and every time is listed here from then on." : "Nothing has been deployed yet. Press Ship at the top of this page, and every deploy is listed here from then on."}</p>}
      {rows.length > 0 && (
        <ul aria-label="Deploys" className="divide-y divide-line rounded-lg border border-line bg-panel">
          {rows.map(({ run, live }) => <Row key={run.id} run={run} repo={repo} live={live}>{run === online ? <span className="font-medium">Online now</span> : live && live !== lives[0] && back(live)}</Row>)}
        </ul>
      )}
      {list?.more && <button className="btn mt-3" disabled={busy} onClick={() => void act(() => load(list.runs.at(-1)!.startedAt))}>Show earlier</button>}
      {list && others.length > 0 && (
        <>
          <h3 className={`mb-2 font-medium text-soft ${rows.length ? "mt-6" : ""}`}>Other versions the host still has</h3>
          <ul aria-label="Other versions" className="divide-y divide-line rounded-lg border border-line bg-panel">
            {others.map((l) => (
              <li key={l.ref} className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
                <Dot state={l === lives[0] ? "ok" : "idle"} />
                <span className="min-w-0 flex-1 basis-40">{when(l.at)} <span className="text-soft">{[l.commit?.slice(0, 7), tried(l)].filter(Boolean).join(", ")}</span></span>
                {l === lives[0] ? <span className="font-medium">Online now</span> : back(l)}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="mt-2"><Err>{error || failed}</Err></div>
    </Section>
  );
}

function Row({ run, repo, live, children }: { run: Run; repo: LiveRepo; live?: Live; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { tone, said, to } = outcomeOf(run, repo);
  const commit = run.commit ?? live?.commit;
  const code = commit && <span className="font-mono text-sm">{commit.slice(0, 7)}</span>;
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button className="flex min-w-0 flex-1 basis-64 items-start gap-2.5 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronRight className={`mt-1 size-4 shrink-0 text-soft ${open ? "rotate-90" : ""}`} />
          <span className="min-w-0 space-y-1">
            <span className="block truncate font-medium">{run.prompt.split("\n")[0] || "Shipped the current version"}</span>
            <span className="flex flex-wrap items-center gap-x-2 text-sm text-soft"><Dot state={tone} /><span className={tone === "bad" ? "text-bad" : "text-ink"}>{said}</span><span>{[when(run.startedAt), run.finishedAt && minutes((run.finishedAt - run.startedAt) / 60_000), to, tried(live)].filter(Boolean).join(", ")}</span></span>
          </span>
        </button>
        {code && (repo.github ? <a className="btn-link" href={`https://github.com/${repo.github}/commit/${commit}`} target="_blank" rel="noreferrer" title="Open this commit on GitHub">{code}</a> : code)}
        <a className="btn-link text-sm" href={`#/run/${run.id}`}>Show the work</a>
        {children}
      </div>
      {open && (
        <div className="mt-4 space-y-3 sm:ml-6.5">
          <Flow run={run} repo={repo} />
          {run.error && <p className={`max-h-60 max-w-prose overflow-y-auto break-words whitespace-pre-wrap ${run.state === "failed" ? "text-bad" : "text-soft"}`}>{run.error}</p>}
          {run.mode === "ship" && run.summary && <p className="max-w-prose break-words whitespace-pre-wrap">{run.summary}</p>}
        </div>
      )}
    </li>
  );
}

/** What the host itself says it has, including deploys made without Launchpad. */
function Reported({ repo }: { repo: LiveRepo }) {
  const list = repo.status?.deployments ?? [];
  const host = repo.flyApp ? "Fly.io" : repo.vercelProjectId ? "Vercel" : "GitHub";
  return (
    <section className="border-t border-line py-7">
      <h2 className="font-medium text-soft">{repo.flyApp ? "Machines on Fly.io" : `Reported by ${host}`}</h2>
      {list.length === 0 ? <p className="mt-2 max-w-prose text-soft">Nothing found on {host}. If this is hosted somewhere else, add its address under Options and Launchpad will watch it.</p> : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <tbody>
              {list.map((d) => (
                <tr key={d.id} className="border-t border-line first:border-0 [&>td]:py-2 [&>td]:pr-4">
                  <td><span className="flex items-center gap-2"><Dot state={DEPLOY[d.state][0]} />{(d.source === "fly" ? MACHINE : DEPLOY)[d.state][1]}</span></td>
                  <td>{d.environment}</td>
                  <td className="font-mono">{d.commit ?? ""}</td>
                  <td className="text-soft">{ago(d.createdAt)}</td>
                  <td className="text-right">{d.inspect ? <a className="link" href={d.inspect} target="_blank" rel="noreferrer">{d.source === "fly" ? "Open on Fly.io" : "Build log"}</a> : d.url && <a className="link" href={d.url} target="_blank" rel="noreferrer">Open</a>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** The Deploy tab: what went online and when, and where it runs. */
export function Deploy({ repo, again }: { repo: LiveRepo; again: () => Promise<void> }) {
  const { busy, error, act } = useAction();
  const a = repo.analysis;
  const [safe, setSafe] = useState<Safe | null>(null);
  const check = () => api<Safe>("GET", `/api/repos/${repo.id}/findings`).then(setSafe, () => {});
  useEffect(() => void check(), [repo.id]);
  return (
    <>
      <History repo={repo} again={again} />
      {repo.liveUrl && <div className="mb-7"><Share repoId={repo.id} url={repo.liveUrl} /></div>}
      {repo.flyApp && <FlyControls repo={repo} />}
      {!repo.form && <Reported repo={repo} />}
      {safe && <Safeguards repo={repo} safe={safe} accept={(f) => void act(async () => (await api("POST", `/api/repos/${repo.id}/findings/accept`, { fingerprint: f }), await check()))} />}
      <Section title={[repo.form ? "Where it runs" : "Where it should run", a?.title].filter(Boolean).join(": ")}>
        {a ? (
          <>
            <p className="max-w-prose">{a.why}</p>
            {a.stack.length > 0 && <p className="mt-2 text-soft">Found: {a.stack.join(", ")}</p>}
            {a.steps.length > 0 && !repo.liveUrl && <ol className="mt-3 list-decimal space-y-1 pl-5">{a.steps.map((s) => <li key={s}>{s}</li>)}</ol>}
          </>
        ) : <p className="text-soft">Not analyzed yet.</p>}
        <button className="btn mt-4" disabled={busy} onClick={() => void act(async () => (await api("POST", `/api/repos/${repo.id}/analyze`), await again()))}>Analyze again</button>
        <div className="mt-2"><Err>{error}</Err></div>
      </Section>
    </>
  );
}
