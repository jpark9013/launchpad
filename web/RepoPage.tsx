import { Code2, ExternalLink, FolderOpen, RefreshCw, Rocket } from "lucide-react";
import { useEffect, useState } from "react";
import type { AiUse } from "../server/guardrail.ts";
import type { Finding } from "../server/scan.ts";
import { ago, api, host, minutes, money, useAction, usePoll, type Connections, type LiveRepo, type Repo, type Run } from "./api.ts";
import { go } from "./App.tsx";
import { Dot, Err, gitLine, repoState, Section, type Tone } from "./bits.tsx";
import { Composer } from "./Composer.tsx";
import { hasModel } from "./Home.tsx";
import { AppPreview } from "./Preview.tsx";
import { Services } from "./Services.tsx";
import { Steer } from "./Steer.tsx";
import { Share } from "./Share.tsx";

interface Data { repo: LiveRepo; runs: Run[]; secrets: string[] }
const TABS = ["Activity", "Deploy", "Secrets", "Services", "Options"] as const;

export function RepoPage({ id, connections, onChange }: { id: string; connections: Connections; onChange: () => void }) {
  const { data, error: loadError, reload } = usePoll<Data>(`/api/repos/${id}`, 4000);
  const [tab, setTab] = useState<(typeof TABS)[number]>("Activity");
  const { busy, error, act } = useAction();
  if (!data) return <p className="p-8 text-soft">{loadError || "Loading…"}</p>;
  const { repo, runs, secrets } = data;
  const s = repo.status;
  const state = repoState(repo);
  const again = async () => (await reload(), onChange());
  const ship = () =>
    act(async () => {
      if (repo.origin === "imported" && s?.dirty && !confirm(`Commit ${s.dirty} changed ${s.dirty === 1 ? "file" : "files"} in ${repo.name}, push to GitHub${repo.analysis?.automatic || repo.host ? " and deploy" : ""}?`)) return;
      const { run } = await api<{ run: Run }>("POST", "/api/runs", { mode: "ship", repoId: id, prompt: "" });
      onChange();
      go(`/run/${run.id}`);
    });

  const going = repo.busy ? runs.find((r) => r.state === "running" && r.mode !== "ship") : undefined;
  const latest = s?.deployments.find((d) => d.state === "ready" && d.environment !== "preview");
  return (
    <div className="mx-auto flex max-w-[84rem] flex-col gap-10 p-5 md:p-8 min-[72rem]:flex-row">
    <div className="mx-auto w-full max-w-4xl min-w-0 flex-1">
      <header className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <h1 className="text-2xl font-semibold tracking-tight">{repo.name}</h1>
          {repo.description && <p className="max-w-prose text-soft">{repo.description}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className="flex items-center gap-2 font-medium"><Dot state={state.tone} />{state.label}{s?.health?.ok && <span className="font-normal text-soft">{s.health.ms} ms</span>}</span>
            {repo.liveUrl && <a className="link inline-flex items-center gap-1" href={repo.liveUrl} target="_blank" rel="noreferrer">{host(repo.liveUrl)} <ExternalLink className="size-3.5" /></a>}
            {repo.github && <a className="link inline-flex items-center gap-1" href={`https://github.com/${repo.github}`} target="_blank" rel="noreferrer">{repo.github} <ExternalLink className="size-3.5" /></a>}
            <span className="text-soft">{gitLine(repo)}</span>
          </div>
        </div>
        <div className="flex gap-2">
          <button className="btn px-2.5" aria-label="Show the folder" title="Show the folder" onClick={() => void act(() => api("POST", `/api/repos/${id}/open`, { where: "finder" }))}><FolderOpen className="size-4" /></button>
          <button className="btn px-2.5" aria-label="Open in VS Code" title="Open in VS Code" onClick={() => void act(() => api("POST", `/api/repos/${id}/open`, { where: "editor" }))}><Code2 className="size-4" /></button>
          <button className="btn px-2.5" aria-label="Refresh status" title="Refresh status" disabled={busy} onClick={() => void act(async () => (await api("POST", `/api/repos/${id}/refresh`), await again()))}><RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} /></button>
          <button className="btn" disabled={busy || repo.busy || !s?.isGit} onClick={() => void ship()}><Rocket className="size-4" /> Ship</button>
        </div>
      </header>
      <div className="mt-2 space-y-1"><Err>{error}</Err>{s?.problem && <p className="text-bad">{s.problem}</p>}</div>

      <div className="mt-6">
        {s && s.exists && !s.isGit ? (
          <p className="rounded-md border border-line bg-panel px-4 py-3">
            This folder isn't a git repo. Setting up git lets Launchpad show and undo every change. <button className="link font-medium" onClick={() => void act(async () => (await api("POST", `/api/repos/${id}/git-init`), await again()))}>Set up git</button>
          </p>
        ) : going ? (
          <>
            <p className="mb-3">Working on: <a href={`#/run/${going.id}`} className="link font-medium">{going.prompt.split("\n")[0].slice(0, 120)}</a></p>
            <Steer run={going} onChange={reload} />
          </>
        ) : (
          <Composer mode="edit" repoId={id} disabled={!hasModel(connections) ? "Connect an AI model in Settings first." : repo.busy ? "It's being shipped. You can send the next request when that finishes." : undefined} onRun={(r) => (onChange(), go(`/run/${r.id}`))} />
        )}
      </div>

      <div className="mt-8 flex gap-4 overflow-x-auto overflow-y-hidden border-b border-line sm:gap-6" role="tablist">
        {TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className="-mb-px border-b-2 border-transparent pb-2 font-medium text-soft aria-selected:border-ink aria-selected:text-ink">{t}</button>)}
      </div>
      <div className="pt-6">
        {tab === "Activity" && <Activity runs={runs} />}
        {tab === "Deploy" && <Deploy repo={repo} again={again} />}
        {tab === "Secrets" && <Secrets repo={repo} names={secrets} again={again} />}
        {tab === "Services" && <Services repo={repo} again={again} />}
        {tab === "Options" && <Options repo={repo} again={again} onChange={onChange} />}
      </div>
    </div>
    {repo.liveUrl && state.label !== "Paused" && <AppPreview repo={repo} version={latest?.id ?? ""} />}
    </div>
  );
}

const RUN: Record<Run["state"], [Tone, string]> = { running: ["busy", "Working"], succeeded: ["ok", "Done"], failed: ["bad", "Failed"], cancelled: ["idle", "Stopped"] };

function Activity({ runs }: { runs: Run[] }) {
  if (!runs.length) return <p className="text-soft">No runs yet. Ask a question or request a change above.</p>;
  return (
    <ul className="divide-y divide-line">
      {runs.map((r) => (
        <li key={r.id}>
          <a href={`#/run/${r.id}`} className="block py-3 hover:bg-sunk/60">
            <span className="flex items-center gap-2.5"><Dot state={RUN[r.state][0]} /><span className="sr-only">{RUN[r.state][1]}</span><span className="truncate font-medium">{r.prompt || "Ship the current version"}</span></span>
            <span className="ml-5 block text-sm text-soft">
              {[ago(r.startedAt), r.route?.chosen.label, r.finishedAt && minutes((r.finishedAt - r.startedAt) / 60_000), r.cost > 0 && money(r.cost), r.undone && "undone"].filter(Boolean).join(", ")}
            </span>
            {(r.error || r.summary) && <span className={`ml-5 line-clamp-2 max-w-prose text-sm ${r.error ? "text-bad" : ""}`}>{r.error || r.summary?.replace(/\*\*|`/g, "")}</span>}
          </a>
        </li>
      ))}
    </ul>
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
    <Section title={`Running on Fly.io as ${repo.flyApp}`} note={on ? "It runs, and is charged for, all the time. Pause it under Services." : machines.length ? "It's stopped. Only its storage is charged for." : undefined}>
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
  const made = repo.template && repo.template !== "service";
  return (
    <Section title="Safeguards" note="Checked every time this goes online. Launchpad won't push or deploy while one of these fails.">
      <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
        <li className="px-4 py-3">
          <span className="flex items-center gap-2.5 font-medium"><Dot state={ai.length ? "bad" : "ok"} />{ai.length ? "Uses AI in a way that isn't allowed" : "Nothing here runs AI on your account"}</span>
          <p className="ml-5 max-w-prose text-soft">{ai.length ? "Visitors have to sign in with their own AI account. Ask for that in the box above." : `If it offers AI, visitors sign in with their own account${made ? ", and the app can use that only to answer what they ask" : ""}.`}</p>
          {ai.length > 0 && <ul className="mt-2 ml-5">{ai.slice(0, 10).map((u) => <li key={u.file + u.line + u.what}><span className="font-mono text-xs">{u.file}:{u.line}</span> <span className="text-soft">{u.what}</span></li>)}</ul>}
        </li>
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

const MANAGED = new Set(["DATABASE_URL", "DATABASE_URL_UNPOOLED", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "ACCESS_MODE", "INVITE_CODE", "AI_COOKIE_SECRET"]);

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
        {!repo.template && <label className="block font-medium">Check command<input className="field mt-1 font-mono text-sm font-normal" value={check} onChange={(e) => setCheck(e.target.value)} placeholder="npm test" /><span className="mt-1 block font-normal text-soft">Runs after every change, with writes limited to this folder. A failure goes back to the model to fix.</span></label>}
        <button className="btn" disabled={busy}>Save</button>
      </form>
      <Err>{error}</Err>
      <div className="border-t border-line pt-5">
        <button className="btn" disabled={busy || repo.busy} onClick={() => confirm(`Stop tracking ${repo.name}? Its folder, GitHub repo and live site stay as they are; to delete those, use Services first. Its run history and saved secrets are deleted from Launchpad.`) && void act(async () => (await api("DELETE", `/api/repos/${repo.id}`), onChange(), go("/")))}>Stop tracking this repo</button>
      </div>
    </div>
  );
}
