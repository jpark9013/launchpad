import { Bug, Code2, Columns2, ExternalLink, FolderOpen, RefreshCw, Rocket, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import type { AiUse } from "../server/guardrail.ts";
import type { Finding } from "../server/scan.ts";
import { ago, api, host, minutes, money, useAction, usePoll, type Connections, type LiveRepo, type Repo, type Run, WEB } from "./api.ts";
import { go } from "./App.tsx";
import { Dot, Err, gitLine, repoState, Section, type Tone } from "./bits.tsx";
import { chatsWith } from "./Chats.tsx";
import { Composer } from "./Composer.tsx";
import { hasModel } from "./Home.tsx";
import { Instructions } from "./Instructions.tsx";
import { AppIcon, IconChoice } from "./AppIcon.tsx";
import { waiting } from "./AppList.tsx";
import { AppAi } from "./AppAi.tsx";
import { AppPreview } from "./Preview.tsx";
import { Files } from "./PromptBox.tsx";
import { DEBUG, RunView, Then } from "./RunView.tsx";
import { Reviewer } from "./Reviews.tsx";
import { hasServices, PowerButtons, Services } from "./Services.tsx";
import { Steer } from "./Steer.tsx";
import { Share } from "./Share.tsx";

export interface Data { repo: LiveRepo; runs: Run[]; secrets: string[] }
const TABS = ["Chat", "Preview", "Deploy", "Instructions", "Reviewer", "Secrets", "AI", "Services", "Options"] as const;
type Tab = (typeof TABS)[number];
const available = (repo: LiveRepo, tab: Tab) => (tab !== "AI" || repo.status?.usesAi) && (tab !== "Services" || hasServices(repo));

/** One app: the conversation about it on the left, the app itself and its settings on the right. */
export function RepoPage({ id, runId, connections, onChange }: { id: string; runId?: string; connections: Connections; onChange: () => void }) {
  const { data, error: loadError, reload } = usePoll<Data>(`/api/repos/${id}`, 4000);
  // On a narrow window there's one pane, so Chat is a tab of its own.
  const [selected, setTab] = useState<Tab>("Chat");
  useEffect(() => void (runId && setTab("Chat")), [runId]);
  const { busy, error, act } = useAction();
  if (!data) return <p className="p-8 text-soft">{loadError || "Loading…"}</p>;
  const { repo, runs, secrets } = data;
  const s = repo.status;
  const state = repoState(repo);
  const again = async () => (await reload(), onChange());
  const ship = (debug = false) =>
    act(async () => {
      if (repo.origin === "imported" && s?.dirty && !confirm(`Commit ${s.dirty} changed ${s.dirty === 1 ? "file" : "files"} in ${repo.name}, push to GitHub${repo.analysis?.automatic || repo.host ? " and deploy" : ""}?`)) return;
      await api("POST", "/api/runs", { mode: "ship", repoId: id, prompt: debug ? DEBUG : "", ...(debug ? { debug } : {}) });
      await again();
      go(`/repo/${id}`);
    });
  const back = () => act(async () => (await api("POST", `/api/repos/${id}/back`, {}), await again(), go(`/repo/${id}`)));
  const latest = s?.deployments.find((d) => d.state === "ready" && d.environment !== "preview");
  const faults = (repo.liveUrl && repo.tried?.faults) || [];
  const down = (state.tone === "bad" || faults.length > 0) && s?.exists && !repo.busy;
  const tab = available(repo, selected) ? selected : "Preview";
  const side = tab === "Chat" ? "Preview" : tab;
  return (
    <div className="flex flex-col lg:h-dvh">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-5 py-3">
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="flex min-w-0 items-center gap-2.5 text-lg font-semibold tracking-tight"><AppIcon repo={repo} /><a className="truncate" href={`#/repo/${id}`}>{repo.name}</a></h1>
          <div className="flex flex-wrap items-center gap-x-4">
            <span className="flex items-center gap-2 font-medium"><Dot state={state.tone} />{state.label}</span>
            {repo.liveUrl && <a className="link inline-flex min-w-0 items-center gap-1" href={repo.liveUrl} target="_blank" rel="noreferrer"><span className="truncate">{host(repo.liveUrl)}</span> <ExternalLink className="size-3.5 shrink-0" /></a>}
            {repo.github && <a className="link inline-flex items-center gap-1" href={`https://github.com/${repo.github}`} target="_blank" rel="noreferrer">GitHub <ExternalLink className="size-3.5" /></a>}
            <span className="text-soft">{gitLine(repo)}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex">
            <button className="tool" aria-label="Open beside other chats" title="Open beside other chats" onClick={() => go(chatsWith(id))}><Columns2 className="size-4" /></button>
            {!WEB && <><button className="tool" aria-label="Show the folder" title="Show the folder" onClick={() => void act(() => api("POST", `/api/repos/${id}/open`, { where: "finder" }))}><FolderOpen className="size-4" /></button>
            <button className="tool" aria-label="Open in VS Code" title="Open in VS Code" onClick={() => void act(() => api("POST", `/api/repos/${id}/open`, { where: "editor" }))}><Code2 className="size-4" /></button></>}
            <button className="tool" aria-label="Refresh status" title="Refresh status" disabled={busy} onClick={() => void act(async () => (await api("POST", `/api/repos/${id}/refresh`), await again()))}><RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} /></button>
          </span>
          {(repo.lives?.length ?? 0) > 1 && !repo.paused?.length && <button className="btn" disabled={busy || repo.busy} title={`Puts the version from ${ago(repo.lives![1].at)} back online, with its code. You can switch forward again under Deploy.`} onClick={() => void back()}><Undo2 className="size-4" /> Go back</button>}
          <PowerButtons repo={repo} again={again} />
          {down && <button className="btn" disabled={busy} title="Deploys the folder as it is now, reads the log if it fails, and fixes the cause" onClick={() => void ship(true)}><Bug className="size-4" /> Debug</button>}
          <button className="btn-go min-h-9" disabled={busy || repo.busy || !s?.isGit} title="Commit, push to GitHub and put it online" onClick={() => void ship()}><Rocket className="size-4" /> Ship{waiting(repo) > 0 && <span className="rounded bg-go-ink px-1.5 text-sm text-go" aria-label={`${waiting(repo)} waiting`}>{waiting(repo)}</span>}</button>
        </div>
        {(error || s?.problem) && <div className="w-full"><Err>{error}</Err>{s?.problem && <p className="text-bad">{s.problem}</p>}</div>}
        {faults.length > 0 && (
          <details className="w-full" open={faults.length === 1}>
            <summary className="cursor-pointer font-medium text-bad">{faults.length === 1 ? "Something in the live app doesn't work" : `${faults.length} things in the live app don't work`}</summary>
            <ul className="mt-1 max-w-prose space-y-1">{faults.map((f) => <li key={f.key} className="break-words">{f.did}. <span className="text-soft">{f.saw}</span></li>)}</ul>
          </details>
        )}
      </header>

      <div className="flex min-h-0 flex-1 max-lg:flex-col">
        <nav className="flex shrink-0 gap-4 overflow-x-auto overflow-y-hidden border-b border-line px-5 pt-2 lg:hidden"><Tabs repo={repo} tab={tab} set={setTab} /></nav>
        <section aria-label="Chat" className={`flex min-h-0 flex-col border-line max-lg:[&>[data-scroll]]:overflow-visible lg:w-[clamp(22rem,42%,38rem)] lg:shrink-0 lg:border-r ${tab === "Chat" ? "" : "max-lg:hidden"}`}>
          {runId ? <div data-scroll className="scroller"><RunView key={runId} id={runId} repo={repo} onChange={() => void again()} /></div>
            : <Chat repo={repo} runs={runs} connections={connections} again={again} />}
        </section>
        <section aria-label="App" className={`flex min-w-0 flex-1 flex-col lg:min-h-0 ${tab === "Chat" ? "max-lg:hidden" : ""}`}>
          <nav className="flex shrink-0 gap-5 overflow-x-auto overflow-y-hidden border-b border-line px-5 pt-3 max-lg:hidden"><Tabs repo={repo} tab={side} set={setTab} wide /></nav>
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            {side === "Preview" && <><AppPreview repo={repo} version={latest?.id ?? ""} />{repo.liveUrl && repo.tried && <p className="mt-3 text-soft">{repo.tried.blind ? "Launchpad tries out live apps in Google Chrome or Microsoft Edge, and found neither here." : `Launchpad last tried this app out ${ago(repo.tried.at)}${faults.length ? "" : " and everything it pressed worked"}.`}</p>}</>}
            {side === "Deploy" && <Deploy repo={repo} again={again} />}
            {side === "Instructions" && (
              <div className="max-w-2xl">
                <p className="mb-4 max-w-prose text-soft">Every model that works on {repo.name} follows these, along with <a className="link" href="#/settings">the ones for every app</a>. Where they conflict, these win.</p>
                <Instructions value={repo.instructions ?? []} save={async (instructions) => (await api("PATCH", `/api/repos/${id}`, { instructions }), await reload())} />
              </div>
            )}
            {side === "Reviewer" && <Reviewer repo={repo} again={again} />}
            {side === "Secrets" && <Secrets repo={repo} names={secrets} again={again} />}
            {side === "AI" && <AppAi repo={repo} />}
            {side === "Services" && <Services repo={repo} again={again} />}
            {side === "Options" && <Options repo={repo} again={again} onChange={onChange} />}
          </div>
        </section>
      </div>
    </div>
  );
}

const Tabs = ({ repo, tab, set, wide }: { repo: LiveRepo; tab: Tab; set: (t: Tab) => void; wide?: boolean }) => (
  <div className="flex gap-5" role="tablist">
    {TABS.filter((t) => (!wide || t !== "Chat") && available(repo, t)).map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => set(t)} className="border-b-2 border-transparent pb-2 font-medium text-soft aria-selected:border-ink aria-selected:text-ink">{t}</button>)}
  </div>
);

/** Everything asked of an app, oldest first, with the prompt box always in reach below. */
export function Chat({ repo, runs, connections, again }: { repo: LiveRepo; runs: Run[]; connections: Connections; again: () => Promise<void> }) {
  const [all, setAll] = useState(false);
  const { error, act } = useAction();
  const box = useRef<HTMLDivElement>(null);
  const last = runs[0];
  const shown = (all ? runs : runs.slice(0, 12)).toReversed();
  useEffect(() => void box.current?.scrollTo(0, box.current.scrollHeight), [last?.id, last?.state]);
  const steer = last?.state === "running" && last.mode !== "ship";
  const planned = last?.plan && last.summary && last.state === "succeeded";
  return (
    <>
      <div ref={box} data-scroll className="scroller space-y-8">
        {!repo.self && repo.status?.exists && !repo.status.isGit && (
          <p className="rounded-md border border-line bg-panel px-4 py-3">
            This folder isn't a git repo. Setting up git lets Launchpad show and undo every change. <button className="link font-medium" onClick={() => void act(async () => (await api("POST", `/api/repos/${repo.id}/git-init`), await again()))}>Set up git</button>
          </p>
        )}
        {runs.length > shown.length && <button className="link text-soft" onClick={() => setAll(true)}>Show {runs.length - shown.length} earlier</button>}
        {!runs.length && <p className="text-soft">{repo.description || "Ask for a change, a plan, or a question about the code. Everything you ask stays here, and you can go back to any point."}</p>}
        {shown.map((r) => <Turn key={r.id} run={r} repo={repo} last={r === last} again={again} />)}
        <Err>{error}</Err>
      </div>
      <div className="shrink-0 border-t border-line p-4 max-lg:sticky max-lg:bottom-0 max-lg:z-10 max-lg:bg-bg">
        {steer ? <Steer run={last} onChange={again} /> : (
          <Composer key={planned ? last.id : ""} mode="edit" repoId={repo.id} first={planned ? "plan" : "change"} follows={planned ? last.id : undefined} placeholder={planned ? "Change something in the plan" : undefined} disabled={!hasModel(connections) ? "Connect an AI model in Settings first." : repo.busy ? "It's being shipped. You can send the next request when that finishes." : undefined} onRun={() => void again()} />
        )}
      </div>
    </>
  );
}

/** One request and what came of it. Finished work folds down to its result and a checkpoint. */
function Turn({ run: r, repo, last, again }: { run: Run; repo: LiveRepo; last: boolean; again: () => Promise<void> }) {
  const { busy, error, act } = useAction();
  const running = r.state === "running";
  const who = r.auto === "review" ? "Reviewer" : r.auto === "debug" ? "Auto-debug" : "";
  const files = r.changed.length;
  const back = () => confirm(`Put the files in ${repo.name} back to how they were after this step?\n\nEverything changed since then is taken out, your own edits included. You can undo this afterwards. The database isn't affected.${repo.autoShip ? "\n\nThe older version then goes online." : ""}`) && void act(async () => (await api("POST", `/api/runs/${r.id}/rollback`), await again()));
  return (
    <article aria-label={r.prompt.split("\n")[0] || "Ship"}>
      <div className={`ml-auto w-fit max-w-[90%] rounded-lg px-4 py-2.5 ${who ? "mr-auto ml-0 border border-line" : "bg-sunk"}`}>
        {(who || r.resumes) && <p className="text-sm font-medium text-soft">{who || "Continued"}</p>}
        <p className="line-clamp-6 break-words whitespace-pre-wrap">{who === "Reviewer" ? r.prompt.split("\n")[0] : r.prompt || "Ship the current version"}</p>
        {r.files && r.files.length > 0 && <div className="mt-2"><Files files={r.files} /></div>}
      </div>
      {running ? <div className="mt-3"><RunView id={r.id} repo={repo} onChange={() => void again()} inThread /></div> : (
        <div className="mt-3">
          {r.error ? <p className={`break-words whitespace-pre-wrap ${r.state === "failed" ? "text-bad" : "text-soft"} ${last ? "" : "line-clamp-3"}`}>{r.error}</p> : r.summary ? <div className={`prose-run ${last ? "" : "line-clamp-5"}`}><Markdown>{r.summary}</Markdown></div> : <p>{r.mode === "ship" ? (r.url ? `Live at ${host(r.url)}` : "Shipped.") : "Done."}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-2 text-sm text-soft">
            <Dot state={r.state === "succeeded" ? "ok" : r.state === "failed" ? "bad" : "idle"} />
            <span>{[ago(r.startedAt), r.finishedAt && minutes((r.finishedAt - r.startedAt) / 60_000), r.cost > 0 && money(r.cost), files > 0 && `${files} ${files === 1 ? "file" : "files"} changed`, r.undone && "undone"].filter(Boolean).join(", ")}</span>
            <a className="link" href={`#/run/${r.id}`}>Show the work</a>
            {!last && !repo.self && r.after && files > 0 && <button className="link" disabled={busy || repo.busy} onClick={back}>Go back to here</button>}
            {last && r.mode === "edit" && files > 0 && !r.undone && <button className="link" disabled={busy || repo.busy} onClick={() => void act(async () => (await api("POST", `/api/runs/${r.id}/undo`), await again()))}>Undo</button>}
          </div>
          {last && <Then run={r} repo={repo} onChange={() => void again()} />}
          <Err>{error}</Err>
        </div>
      )}
    </article>
  );
}

const DEPLOY: Record<string, [Tone, string]> = { ready: ["ok", "Ready"], building: ["busy", "Building"], error: ["bad", "Failed"], canceled: ["idle", "Canceled"] };

const MACHINE: typeof DEPLOY = { ready: ["ok", "Running"], building: ["busy", "Starting"], error: ["bad", "Failed"], canceled: ["idle", "Stopped"] };

/** Programs on Fly.io cost money while they run and explain themselves in a log. */
function FlyControls({ repo }: { repo: LiveRepo }) {
  const [logs, setLogs] = useState<string | null>(null);
  const { busy, error, act } = useAction();
  const machines = repo.status?.deployments.filter((d) => d.source === "fly") ?? [];
  const on = machines.some((d) => d.state !== "canceled");
  return (
    <Section title={`Running on Fly.io as ${repo.flyApp}`} note={on ? "It runs, and is charged for, all the time. Pause it at the top of this page." : machines.length ? "It's stopped. Only its storage is charged for." : undefined}>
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
          <p className="ml-5 max-w-prose text-soft">{ai.length ? "Visitors have to sign in with their own AI account. Ask for that in the box above." : "Visitors sign in with their own account to ask for an AI response."}</p>
          {ai.length > 0 && <ul className="mt-2 ml-5">{ai.slice(0, 10).map((u) => <li key={u.file + u.line + u.what}><span className="font-mono text-xs">{u.file}:{u.line}</span> <span className="text-soft">{u.what}</span></li>)}</ul>}
        </li>}
        <li className="px-4 py-3">
          <span className="flex items-center gap-2.5 font-medium"><Dot state={findings.length ? "bad" : "ok"} />{findings.length ? "Secrets in your files" : "No secrets in its files"}</span>
          <p className="ml-5 max-w-prose text-soft">{findings.length ? "Take these out. If a key was ever committed, replace it with a new one too." : "No passwords or keys were found, including any that belong to your other repos."}</p>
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

function Deploy({ repo, again }: { repo: LiveRepo; again: () => Promise<void> }) {
  const { busy, error, act } = useAction();
  const a = repo.analysis;
  const list = repo.status?.deployments ?? [];
  const [safe, setSafe] = useState<Safe | null>(null);
  const check = () => api<Safe>("GET", `/api/repos/${repo.id}/findings`).then(setSafe, () => {});
  useEffect(() => void check(), [repo.id]);
  return (
    <>
      {repo.liveUrl && <div className="mb-6"><Share repoId={repo.id} url={repo.liveUrl} /></div>}
      {safe && <Safeguards repo={repo} safe={safe} accept={(f) => void act(async () => (await api("POST", `/api/repos/${repo.id}/findings/accept`, { fingerprint: f }), await check()))} />}
      <Section title={a ? `Where it should run: ${a.title}` : "Where it should run"}>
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
      {repo.lives && repo.lives.length > 0 && (
        <Section title="Versions" note="Any of these can be online again in about a minute, without building. The code goes back with it; saved data doesn't.">
          <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
            {repo.lives.map((l, i) => (
              <li key={l.ref} className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
                <Dot state={i ? "idle" : "ok"} />
                <span className="min-w-0 flex-1">{new Date(l.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} <span className="text-soft">{[l.commit?.slice(0, 7), l.faults === 0 ? "everything pressed worked" : l.faults && `${l.faults} ${l.faults === 1 ? "thing" : "things"} didn't work`].filter(Boolean).join(", ")}</span></span>
                {i === 0 ? <span className="font-medium">Online now</span> : <button className="btn" disabled={busy || repo.busy} onClick={() => void act(async () => (await api("POST", `/api/repos/${repo.id}/back`, { ref: l.ref }), await again()))}>Put back online</button>}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {repo.flyApp && <FlyControls repo={repo} />}
      <Section title={repo.flyApp ? "Machines" : "Deployments"}>
        {list.length === 0 ? <p className="text-soft">None found on {repo.flyApp ? "Fly.io" : repo.vercelProjectId ? "Vercel" : "GitHub"}. If this is hosted somewhere else, add its address under Options and Launchpad will watch it.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left">
              <tbody>
                {list.map((d) => (
                  <tr key={d.id} className="border-t border-line first:border-0 [&>td]:py-2 [&>td]:pr-4">
                    <td><span className="flex items-center gap-2"><Dot state={DEPLOY[d.state][0]} />{(d.source === "fly" ? MACHINE : DEPLOY)[d.state][1]}</span></td>
                    <td>{d.environment}</td>
                    <td className="font-mono text-sm">{d.commit ?? ""}</td>
                    <td className="text-soft">{ago(d.createdAt)}</td>
                    <td className="text-right">{d.inspect ? <a className="link" href={d.inspect} target="_blank" rel="noreferrer">{d.source === "fly" ? "Open on Fly.io" : "Build log"}</a> : d.url && <a className="link" href={d.url} target="_blank" rel="noreferrer">Open</a>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}

const MANAGED = new Set(["DATABASE_URL", "DATABASE_URL_UNPOOLED", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "ACCESS_MODE", "INVITE_CODE", "AI_COOKIE_SECRET", "AI_FREE_KEY", "AI_FREE_DAILY"]);

function Secrets({ repo, names, again }: { repo: LiveRepo; names: string[]; again: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const { busy, error, act } = useAction();
  const wanted = [...repo.neededSecrets, ...(repo.analysis?.envNames ?? []).filter((n) => !MANAGED.has(n) && !repo.neededSecrets.some((s) => s.name === n)).map((n) => ({ name: n, why: "listed in .env.example" }))].filter((s) => !names.includes(s.name));
  return (
    <>
      <p className="max-w-prose text-soft">Encrypted on this computer and sent only to this app's own hosting, production only. Models never see them, and no other repo can use them.</p>
      {wanted.length > 0 && (
        <ul className="mt-4 space-y-1">{wanted.map((w) => <li key={w.name}>Missing <button className="link font-mono text-sm" onClick={() => setName(w.name)}>{w.name}</button> <span className="text-soft">{w.why}</span></li>)}</ul>
      )}
      <form className="mt-5 flex flex-wrap gap-2" onSubmit={(e) => (e.preventDefault(), void act(async () => (await api("PUT", `/api/repos/${repo.id}/secrets/${encodeURIComponent(name)}`, { value }), setName(""), setValue(""), await again())))}>
        <input className="field flex-1 basis-48 font-mono text-sm" value={name} onChange={(e) => setName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))} placeholder="API_KEY" aria-label="Name" autoComplete="off" />
        <input className="field flex-1 basis-60" type="password" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Value" aria-label="Value" autoComplete="off" />
        <button className="btn" disabled={busy || !name || !value}>Save secret</button>
      </form>
      <div className="mt-2"><Err>{error}</Err></div>
      {names.length > 0 && (
        <ul className="mt-5 divide-y divide-line rounded-lg border border-line bg-panel">
          {names.map((n) => (
            <li key={n} className="flex min-h-12 items-center gap-3 px-4">
              <span className="min-w-0 flex-1 truncate font-mono text-sm">{n}</span>
              {MANAGED.has(n) && repo.template ? <span className="text-sm text-soft">Managed by Launchpad</span> : <button className="link" disabled={busy} onClick={() => confirm(`Delete ${n}? The live app loses it on the next deploy.`) && void act(async () => (await api("DELETE", `/api/repos/${repo.id}/secrets/${n}`), await again()))}>Delete</button>}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-soft">New values reach the live app the next time you press Ship.</p>
    </>
  );
}

function FolderChoice({ repo, busy, save }: { repo: LiveRepo; busy: boolean; save: (folder: string | null) => void }) {
  const [folders, setFolders] = useState<string[]>([]);
  useEffect(() => void api<{ folders: string[] }>("GET", "/api/state").then((s) => setFolders(s.folders), () => {}), []);
  return (
    <label className="block font-medium">Folder
      <select className="field mt-1 font-normal" value={folders.includes(repo.folder ?? "") ? repo.folder! : ""} disabled={busy || !folders.length} onChange={(e) => save(e.target.value || null)}>
        <option value="">{folders.length ? "None" : "None yet. Make one next to Apps in the menu."}</option>
        {folders.map((f) => <option key={f}>{f}</option>)}
      </select>
    </label>
  );
}

function Options({ repo, again, onChange }: { repo: LiveRepo; again: () => Promise<void>; onChange: () => void }) {
  const [name, setName] = useState(repo.name);
  const [url, setUrl] = useState(repo.liveUrl ?? "");
  const [check, setCheck] = useState(repo.checkCommand ?? "");
  const { busy, error, act } = useAction();
  const save = (patch: Partial<Repo>) => act(async () => (await api("PATCH", `/api/repos/${repo.id}`, patch), await again()));
  return (
    <div className="max-w-xl space-y-6">
      <p className="font-mono text-sm break-all text-soft">{repo.path}</p>
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 size-4 accent-ink" checked={repo.autoShip} disabled={busy} onChange={(e) => void save({ autoShip: e.target.checked })} />
        <span><span className="font-medium">Ship changes automatically</span><span className="block text-soft">When a change passes its check, commit it, push it and deploy it. Off, changes wait in the folder for you to review.</span></span>
      </label>
      {repo.template === "fullstack" && (
        <label className="block font-medium">Who can create an account
          <select className="field mt-1 font-normal" value={repo.access ?? "invite"} disabled={busy} onChange={(e) => void save({ access: e.target.value as "open" | "invite" })}>
            <option value="invite">Only people with the invite link</option>
            <option value="open">Anyone</option>
          </select>
          <span className="mt-1 block font-normal text-soft">Takes effect the next time you press Ship.</span>
        </label>
      )}
      {!repo.template && (
        <label className="block font-medium">Where it runs
          <select className="field mt-1 font-normal" value={repo.host ?? ""} disabled={busy} onChange={(e) => void save({ host: (e.target.value || null) as Repo["host"] })}>
            <option value="">Decide for me{repo.analysis ? ` (${repo.analysis.title})` : ""}</option>
            <option value="vercel">Vercel, for websites</option>
            <option value="fly">Fly.io, for programs that keep running</option>
          </select>
          <span className="mt-1 block font-normal text-soft">Takes effect the next time you press Ship.</span>
        </label>
      )}
      <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), void save({ name, liveUrl: url || null, checkCommand: check || null }).then(onChange))}>
        <label className="block font-medium">Name<input className="field mt-1 font-normal" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="block font-medium">Live address<input className="field mt-1 font-normal" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" /></label>
        {!repo.template && <label className="block font-medium">Check command<input className="field mt-1 font-mono text-sm font-normal" value={check} onChange={(e) => setCheck(e.target.value)} placeholder="npm test" /><span className="mt-1 block font-normal text-soft">Runs after edits and before Ship, with writes limited to this folder. A failure blocks shipping.</span></label>}
        <button className="btn" disabled={busy}>Save</button>
      </form>
      <IconChoice repo={repo} busy={busy} save={(icon) => void save({ icon }).then(onChange)} />
      <FolderChoice repo={repo} busy={busy} save={(folder) => void save({ folder }).then(onChange)} />
      <Err>{error}</Err>
      <div className="border-t border-line pt-5">
        <button className="btn" disabled={busy || repo.busy} onClick={() => confirm(`Stop tracking ${repo.name}? Its folder, GitHub repo and live site stay as they are; to delete those, use Services first. Its run history and saved secrets are deleted from Launchpad.`) && void act(async () => (await api("DELETE", `/api/repos/${repo.id}`), onChange(), go("/")))}>Stop tracking this repo</button>
      </div>
    </div>
  );
}
