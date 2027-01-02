import { Bug, Code2, Columns2, ExternalLink, FolderOpen, Plus, RefreshCw, Rocket, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Attached, Unfinished } from "../server/types.ts";
import { ago, api, host, minutes, money, useAction, usePoll, type Connections, type LiveRepo, type Repo, type Run, WEB } from "./api.ts";
import { go } from "./App.tsx";
import { Dot, Err, gitLine, repoState, GitHubMark, Markdown } from "./bits.tsx";
import { chatsWith } from "./Chats.tsx";
import { Composer } from "./Composer.tsx";
import { Deploy } from "./Deploy.tsx";
import { DeployStrip } from "./DeployStrip.tsx";
import { chatKey, read, watch } from "./drafts.ts";
import { hasModel } from "./Marketplace.tsx";
import { Instructions } from "./Instructions.tsx";
import { AppIcon, IconChoice } from "./AppIcon.tsx";
import { stuck, waiting } from "./AppList.tsx";
import { AppAi } from "./AppAi.tsx";
import { AppPreview, HowTo } from "./Preview.tsx";
import { Files } from "./PromptBox.tsx";
import { DEBUG, RunView, Tabs, Then, Tried, useFollow } from "./RunView.tsx";
import { Reviewer } from "./Reviews.tsx";
import { hasServices, PowerButtons, Services } from "./Services.tsx";
import { Split } from "./Split.tsx";
import { Steer } from "./Steer.tsx";
import { addedTo, onlyShips } from "./steps.ts";

interface Conversation { thread: string; title: string; total: number }
export interface Data { chats: Conversation[]; repo: LiveRepo; runs: Run[]; secrets: string[]; left: Unfinished[] }
const TABS = ["Chat", "Preview", "Use it", "Deploy", "Instructions", "Reviewer", "Secrets", "AI", "Services", "Options"] as const;
type Tab = (typeof TABS)[number];
const available = (repo: LiveRepo, tab: Tab) => (tab !== "AI" || repo.status?.usesAi) && (tab !== (repo.form ? "Preview" : "Use it")) && (tab !== "Services" || hasServices(repo));

/** One app: the conversation about it on the left, the app itself and its settings on the right. */
export function RepoPage({ id, runId, connections, onChange }: { id: string; runId?: string; connections: Connections; onChange: () => void }) {
  const { data, error: loadError, reload } = usePoll<Data>(`/api/repos/${id}`, 4000);
  // On a narrow window there's one pane, so Chat is a tab of its own.
  const [selected, setTab] = useState<Tab>("Chat");
  useEffect(() => void (runId && setTab("Chat")), [runId]);
  const { busy, error, act } = useAction();
  if (!data) return <p className="p-5 text-soft">{loadError || "Loading…"}</p>;
  const { repo, runs, secrets, left } = data;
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
  const down = (state.tone === "bad" || faults.length > 0) && s?.exists && !repo.busy && !stuck(repo);
  const first = repo.form ? "Use it" : "Preview";
  const tab = available(repo, selected) ? selected : first;
  const side = tab === "Chat" ? first : tab;
  const tabs = TABS.filter((t) => available(repo, t));
  return (
    <div className="flex flex-col md:min-h-dvh lg:h-dvh">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line px-5 py-4">
        <div className="min-w-0 flex-1 basis-80 space-y-2">
          <h1 className="flex min-w-0 items-center gap-2.5 text-lg font-semibold tracking-tight"><AppIcon repo={repo} /><a className="truncate" href={`#/repo/${id}`}>{repo.name}</a></h1>
          <div className="flex items-center gap-x-4 whitespace-nowrap">
            <span className="flex shrink-0 items-center gap-2 font-medium"><Dot state={state.tone} />{state.label}</span>
            {repo.liveUrl && <a className="link inline-flex min-w-0 items-center gap-1" href={repo.liveUrl} target="_blank" rel="noreferrer"><span className="truncate">{host(repo.liveUrl)}</span> <ExternalLink className="size-3.5 shrink-0" /></a>}
            {repo.github && <a className="link inline-flex shrink-0 items-center gap-1" href={`https://github.com/${repo.github}`} target="_blank" rel="noreferrer"><GitHubMark className="size-3.5" /> GitHub <ExternalLink className="size-3.5" /></a>}
            <span className="min-w-0 truncate text-soft" title={gitLine(repo)}>{gitLine(repo)}</span>
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:w-full max-sm:gap-1">
          <span className="flex max-sm:-ml-2.5">
            <button className="tool max-sm:hidden" aria-label="Open beside other chats" title="Open beside other chats" onClick={() => go(chatsWith(id))}><Columns2 className="size-4" /></button>
            {!WEB && <><button className="tool" aria-label="Show the folder" title="Show the folder" onClick={() => void act(() => api("POST", `/api/repos/${id}/open`, { where: "finder" }))}><FolderOpen className="size-4" /></button>
            <button className="tool" aria-label="Open in VS Code" title="Open in VS Code" onClick={() => void act(() => api("POST", `/api/repos/${id}/open`, { where: "editor" }))}><Code2 className="size-4" /></button></>}
            <button className="tool" aria-label="Refresh status" title="Refresh status" disabled={busy} onClick={() => void act(async () => (await api("POST", `/api/repos/${id}/refresh`), await again()))}><RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} /></button>
          </span>
          <PowerButtons repo={repo} again={again}>
            {(repo.lives?.length ?? 0) > 1 && !repo.paused?.length && <button disabled={busy || repo.busy} title={`Puts the version from ${ago(repo.lives![1].at)} back online, with its code. You can switch forward again under Deploy.`} onClick={() => void back()}><Undo2 className="size-4" /> Go back a version</button>}
          </PowerButtons>
          {down && <button className="btn" disabled={busy} title="Deploys the folder as it is now, reads the log if it fails, and fixes the cause" onClick={() => void ship(true)}><Bug className="size-4" /> <span className="max-sm:sr-only">Debug</span></button>}
          {!stuck(repo) && <button className="btn-go sm:px-5 max-sm:ml-auto" disabled={busy || repo.busy || !s?.isGit} title={repo.form ? "Check it, commit and push to GitHub" : "Commit, push to GitHub and put it online"} onClick={() => void ship()}><Rocket className="size-4" /> Ship{waiting(repo) > 0 && <span className="rounded bg-go-ink px-1.5 text-sm text-go" aria-label={`${waiting(repo)} waiting`}>{waiting(repo)}</span>}</button>}
        </div>
        {left.length > 0 && !repo.busy && !repo.paused?.length && (
          <p className="w-full">{left.length === 1 ? "One request isn't" : `${left.length} requests aren't`} finished, so this can't be shipped yet. Continue or leave out {left.map((r, i) => <span key={r.id}>{i > 0 && " and "}<a className="link font-medium break-words" href={`#/run/${r.id}`}>{r.prompt.length > 70 ? `${r.prompt.slice(0, 70).trimEnd()}…` : r.prompt}</a></span>)}.</p>
        )}
        {(error || s?.problem) && <div className="w-full space-y-1"><Err>{error}</Err>{s?.problem && <p className="text-bad">{s.problem}</p>}</div>}
        {faults.length > 0 && (
          <details className="w-full" open={faults.length === 1}>
            <summary className="font-medium text-bad">{faults.length === 1 ? "Something in the live app doesn't work" : `${faults.length} things in the live app don't work`}</summary>
            <ul className="mt-2 max-w-prose space-y-1.5">{faults.map((f) => <li key={f.key} className="break-words">{f.did}. <span className="text-soft">{f.saw}</span></li>)}</ul>
          </details>
        )}
      </header>
      <DeployStrip repo={repo} runs={runs} runId={runId} again={again} />

      <Tabs className="px-5 lg:hidden" tabs={tabs} tab={tab} set={setTab} />
      <Split
        chat={<section aria-label="Chat" className={`pane max-lg:flex-1 max-lg:[&>[data-scroll]]:overflow-visible lg:w-(--chat) lg:shrink-0 ${tab === "Chat" ? "" : "max-lg:hidden"}`}>
          {runId ? <div data-scroll className="scroller"><div className="measure"><RunView key={runId} id={runId} repo={repo} onChange={() => void again()} /></div></div>
            : <Chat chats={data.chats} repo={repo} runs={runs} connections={connections} again={again} />}
        </section>}
        app={<section aria-label="App" className={`flex min-w-0 flex-1 flex-col lg:min-h-0 ${tab === "Chat" ? "max-lg:hidden" : ""}`}>
          <Tabs className="px-5 max-lg:hidden" tabs={tabs.filter((t) => t !== "Chat")} tab={side} set={setTab} />
          <div role="tabpanel" aria-label={side} className={`min-h-0 flex-1 overflow-y-auto p-5 ${side === "Preview" ? "flex flex-col" : "lg:[scrollbar-gutter:stable]"}`}>
            {side === "Preview" && <><AppPreview repo={repo} version={latest?.id ?? ""} />{repo.liveUrl && repo.tried && <p className="mt-3 shrink-0 text-soft">{repo.tried.blind ? "Launchpad tries out live apps in Google Chrome or Microsoft Edge, and found neither here." : `Launchpad last tried this app out ${ago(repo.tried.at)}${faults.length ? "" : " and everything it pressed worked"}.`}</p>}</>}
            {side === "Use it" && <HowTo repo={repo} />}
            {side === "Deploy" && <Deploy repo={repo} again={again} />}
            {side === "Instructions" && (
              <div>
                <p className="mb-4 max-w-prose text-soft">Every model that works on {repo.name} follows these, along with <a className="link" href="#/settings/instructions">the ones for every app</a>. Where they conflict, these win.</p>
                <Instructions value={repo.instructions ?? []} save={async (instructions) => (await api("PATCH", `/api/repos/${id}`, { instructions }), await reload())} />
              </div>
            )}
            {side === "Reviewer" && <Reviewer repo={repo} again={again} />}
            {side === "Secrets" && <Secrets repo={repo} names={secrets} again={again} />}
            {side === "AI" && <AppAi repo={repo} />}
            {side === "Services" && <Services repo={repo} again={again} />}
            {side === "Options" && <Options repo={repo} again={again} onChange={onChange} />}
          </div>
        </section>}
      />
    </div>
  );
}

type ChatProps = Pick<Data, "repo" | "runs" | "chats"> & { connections: Connections; again: () => Promise<void> };

/** Closing a tab only hides it on this device. Its runs still belong to the app. */
export function Chat(props: ChatProps) {
  const { repo, chats, runs } = props;
  const key = `launchpad-tabs:${repo.id}`;
  const [tabs, setTabs] = useState(() => {
    const [current = "", ...open] = (localStorage.getItem(key) ?? "").split(",");
    return { current, open: [...new Set(["", ...open, current])] };
  });
  const choose = (current: string, open = tabs.open) => {
    const ids = [...new Set([...open, current])];
    setTabs({ current, open: ids });
    localStorage.setItem(key, [current, ...ids].join(","));
  };
  const title = (id: string) => {
    if (!id) return "Main";
    const found = chats.find((c) => c.thread === id);
    return found ? (found.title || "Earlier chat") : "New chat";
  };
  const hidden = chats.filter((c) => !tabs.open.includes(c.thread));
  const active = runs.find((r) => r.state === "running" && r.mode !== "ship");
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => void selected.current?.scrollIntoView({ inline: "nearest", block: "nearest" }), [tabs.current]);
  return (
    <>
      <div className="tight flex shrink-0 items-center gap-1 border-b border-line px-3">
        <div className="flex min-w-0 overflow-x-auto" role="group" aria-label="Chats in this app">
          {tabs.open.map((id) => (
            <div key={id} className={`flex shrink-0 items-center border-b-2 ${id === tabs.current ? "border-ink font-medium" : "border-transparent text-soft"}`}>
              <button ref={id === tabs.current ? selected : undefined} aria-pressed={id === tabs.current} className="flex min-h-10 items-center gap-2 px-2 hover:text-ink" title={title(id)} onClick={() => choose(id)}>
                {active && (active.thread ?? "") === id && <Dot state="busy" />}
                <span className="max-w-36 truncate">{title(id)}</span>
                <DraftMark id={chatKey(repo.id, id)} />
              </button>
              {id && <button className="tool" aria-label={`Close ${title(id)}`} title="Close tab and keep this chat" onClick={() => choose(id === tabs.current ? "" : tabs.current, tabs.open.filter((v) => v !== id))}><X className="size-3.5" /></button>}
            </div>
          ))}
        </div>
        <button className="tool" title="New chat" aria-label="New chat" onClick={() => choose(crypto.randomUUID())}><Plus className="size-4" /></button>
        {hidden.length > 0 && <select className="pick ml-auto max-w-32" aria-label="Reopen chat" value="" onChange={(e) => choose(e.target.value)}>
          <option value="" disabled>History ({hidden.length})</option>
          {hidden.map((c) => <option key={c.thread} value={c.thread}>{c.title || "Earlier chat"}</option>)}
        </select>}
      </div>
      <Thread key={tabs.current} {...props} thread={tabs.current || undefined} />
    </>
  );
}

function DraftMark({ id }: { id: string }) {
  const draft = useSyncExternalStore(watch, () => read(id));
  return draft.text || draft.files.length ? <span className="text-xs text-soft">Draft</span> : null;
}

function Thread({ repo, runs, chats, thread, connections, again }: ChatProps & { thread?: string }) {
  const [older, setOlder] = useState<Run[]>([]);
  const [limit, setLimit] = useState(12);
  const { busy, error, act } = useAction();
  const { inner, toEnd } = useFollow(true, true);
  const total = chats.find((c) => c.thread === (thread ?? ""))?.total ?? 0;
  const recent = runs.filter((r) => (r.thread ?? "") === (thread ?? "") && !onlyShips(r));
  const asked = [...recent, ...older.filter((r) => !runs.some((n) => n.id === r.id))];
  const last = asked[0];
  const shown = asked.slice(0, limit).toReversed();
  const load = () => void act(async () => {
    const page = await api<Run[]>("GET", `/api/repos/${repo.id}/chat?offset=${asked.length}${thread ? "&thread=" + thread : ""}`);
    setOlder([...older, ...page]);
  });
  useEffect(() => {
    if (asked.length < Math.min(limit, total)) load();
  }, [limit, total, asked.length]);
  const activeRun = runs.find((r) => r.state === "running" && (r.thread ?? "") === (thread ?? ""));
  const running = Boolean(activeRun);
  const steer = activeRun && activeRun.mode !== "ship";
  const planned = last?.plan && last.summary && last.state === "succeeded";
  const wait = running ? "It's being shipped. You can send the next request when that finishes." : repo.busy ? "Something else is running here. You can send the next request when it finishes." : undefined;
  return (
    <>
      <div data-scroll className="scroller">
        <div ref={inner} className="measure space-y-8">
          {!repo.self && repo.status?.exists && !repo.status.isGit && (
            <p className="rounded-md border border-line bg-panel px-4 py-3">
              This folder isn't a git repo. Setting up git lets Launchpad show and undo every change. <button className="link font-medium" onClick={() => void act(async () => (await api("POST", `/api/repos/${repo.id}/git-init`), await again()))}>Set up git</button>
            </p>
          )}
          {total > shown.length && <button className="link text-soft" disabled={busy} onClick={() => error ? load() : setLimit(limit + 50)}>{busy ? "Loading…" : `Show ${total - shown.length} earlier`}</button>}
          {!total && <div className="max-w-prose space-y-1">{repo.description && <p>{repo.description}</p>}<p className="text-soft">Ask for a change, a plan, or a question about the code. Everything you ask stays here, and you can go back to any point.</p></div>}
          {shown.map((r) => <Turn key={r.id} run={r} repo={repo} last={r === last} latest={r === runs.find((n) => !onlyShips(n))} again={again} />)}
          <Err>{error}</Err>
        </div>
      </div>
      {/* The box is at the bottom, so its suggestions open upward. With the model details open it's too tall for that, and scrolls. */}
      <div className="shrink-0 border-t border-line bg-bg py-4 has-[button[aria-expanded=true]]:max-h-[60dvh] has-[button[aria-expanded=true]]:overflow-y-auto max-lg:sticky max-lg:bottom-0 max-lg:z-10 [&_[role=listbox]]:top-auto [&_[role=listbox]]:bottom-full [&_[role=listbox]]:mb-1">
        <div className="measure">
          {steer ? <Steer run={activeRun} onChange={again} /> : (
            <Composer thread={thread} key={planned ? last.id : ""} mode="edit" repoId={repo.id} first={planned ? "plan" : "change"} follows={planned ? last.id : undefined} placeholder={planned ? "Change something in the plan" : undefined} disabled={hasModel(connections) ? wait : "Connect an AI model in Settings first."} onRun={() => (toEnd(), void again())} />
          )}
        </div>
      </div>
    </>
  );
}

/** Something asked for: by the person on the right, by Launchpad itself on the left. */
const Bubble = ({ own, label, text, files = [], end }: { own: boolean; label?: string; text: string; files?: Attached[]; end?: string | false }) => (
  <div className={`w-fit max-w-[90%] space-y-1.5 rounded-lg px-4 py-2.5 not-first:mt-2 ${own ? "ml-auto bg-sunk" : "border border-line"}`}>
    {label && <p className="text-sm font-medium text-soft">{label}</p>}
    {text && <p className="line-clamp-6 break-words whitespace-pre-wrap">{text}</p>}
    <Files files={files} />
    {end && <p className="text-sm font-medium">{end}</p>}
  </div>
);

/** One request and what came of it. Finished work folds down to its result and a checkpoint. */
function Turn({ run: r, repo, last, latest, again }: { run: Run; repo: LiveRepo; last: boolean; latest: boolean; again: () => Promise<void> }) {
  const { busy, error, act } = useAction();
  const running = r.state === "running";
  const who = r.auto === "review" ? "Reviewer" : r.auto === "debug" ? "Auto-debug" : "";
  const files = r.changed.length;
  const back = () => confirm(`Put the files in ${repo.name} back to how they were after this step?\n\nEverything changed since then is taken out, your own edits included. You can undo this afterwards. The database isn't affected.${repo.autoShip ? "\n\nThe older version then goes online." : ""}`) && void act(async () => (await api("POST", `/api/runs/${r.id}/rollback`), await again()));
  return (
    <article aria-label={r.prompt.split("\n")[0] || "Ship"}>
      <Bubble own={!who} label={who || (r.resumes && "Continued")} text={who === "Reviewer" ? r.prompt.split("\n")[0] : r.prompt || "Ship the current version"} files={r.files} />
      {addedTo(r).map((n) => <Bubble key={n.id} own label="Added while it worked" text={n.text} files={n.files} end={!n.read && !r.next && "Not read before it ended"} />)}
      {running ? <div className="mt-4"><RunView id={r.id} repo={repo} onChange={() => void again()} inThread /></div> : (
        <div className="mt-4">
          {r.error ? <p className={`break-words whitespace-pre-wrap ${r.state === "failed" ? "text-bad" : "text-soft"} ${last ? "" : "line-clamp-3"}`}>{r.error}</p> : r.summary ? <div className={`prose-run ${last ? "" : "line-clamp-5"}`}><Markdown>{r.summary}</Markdown></div> : <p>{r.mode === "ship" ? (r.url ? `Live at ${host(r.url)}` : "Shipped.") : "Done."}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-soft">
            <Dot state={r.state === "succeeded" ? "ok" : r.state === "failed" ? "bad" : "idle"} />
            <span>{[ago(r.startedAt), r.finishedAt && minutes((r.finishedAt - r.startedAt) / 60_000), r.cost > 0 && money(r.cost), files > 0 && `${files} ${files === 1 ? "file" : "files"} changed`, r.undone && "undone"].filter(Boolean).join(", ")}</span>
            <a className="link" href={`#/run/${r.id}`}>Show the work</a>
            {!latest && !repo.self && r.after && files > 0 && <button className="link" disabled={busy || repo.busy} onClick={back}>Go back to here</button>}
            {latest && r.mode === "edit" && files > 0 && !r.undone && <button className="link" disabled={busy || repo.busy} onClick={() => void act(async () => (await api("POST", `/api/runs/${r.id}/undo`), await again()))}>Undo</button>}
          </div>
          {last && <><Then run={r} repo={repo} onChange={() => void again()} /><Tried run={r} /></>}
          <Err>{error}</Err>
        </div>
      )}
    </article>
  );
}

const MANAGED = new Set(["DATABASE_URL", "DATABASE_URL_UNPOOLED", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "ACCESS_MODE", "INVITE_CODE", "SIGN_IN_URL", "SIGN_IN_ID", "SIGN_IN_SECRET", "AI_COOKIE_SECRET", "AI_FREE_KEY", "AI_FREE_DAILY"]);

function Secrets({ repo, names, again }: { repo: LiveRepo; names: string[]; again: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const box = useRef<HTMLInputElement>(null);
  const { busy, error, act } = useAction();
  const wanted = [...repo.neededSecrets, ...(repo.analysis?.envNames ?? []).filter((n) => !MANAGED.has(n) && !repo.neededSecrets.some((s) => s.name === n)).map((n) => ({ name: n, why: "listed in .env.example" }))].filter((s) => !names.includes(s.name));
  return (
    <div className="max-w-2xl space-y-5">
      <p className="max-w-prose text-soft">Encrypted on this computer and sent only to this app's own hosting, production only. Models never see them, and no other repo can use them.</p>
      {wanted.length > 0 && (
        <ul aria-label="Missing" className="divide-y divide-line rounded-lg border border-line bg-panel">
          {wanted.map((w) => (
            <li key={w.name} className="flex min-h-12 items-center gap-3 px-4 py-2">
              <span className="min-w-0 flex-1"><span className="font-mono text-sm break-all">{w.name}</span><span className="mt-0.5 block text-sm text-soft">Missing. {w.why}</span></span>
              <button className="btn-link" aria-label={`Add ${w.name}`} onClick={() => (setName(w.name), box.current?.focus())}>Add</button>
            </li>
          ))}
        </ul>
      )}
      <div className="@container"><form className="ask" onSubmit={(e) => (e.preventDefault(), void act(async () => (await api("PUT", `/api/repos/${repo.id}/secrets/${encodeURIComponent(name)}`, { value }), setName(""), setValue(""), await again())))}>
        <label>Name<input className="field mt-1 font-mono text-sm font-normal" value={name} onChange={(e) => setName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"))} placeholder="API_KEY" autoComplete="off" /></label>
        <label>Value<input ref={box} className="field mt-1 font-normal" type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" /></label>
        <button className="btn" disabled={busy || !name || !value}>Save secret</button>
      </form></div>
      <Err>{error}</Err>
      {names.length > 0 ? (
        <ul aria-label="Saved" className="divide-y divide-line rounded-lg border border-line bg-panel">
          {names.map((n) => (
            <li key={n} className="flex min-h-12 items-center gap-3 px-4">
              <span className="min-w-0 flex-1 truncate font-mono text-sm">{n}</span>
              {MANAGED.has(n) && repo.template ? <span className="text-sm text-soft">Managed by Launchpad</span> : <button className="btn-link" aria-label={`Delete ${n}`} disabled={busy} onClick={() => confirm(`Delete ${n}? The live app loses it on the next deploy.`) && void act(async () => (await api("DELETE", `/api/repos/${repo.id}/secrets/${n}`), await again()))}>Delete</button>}
            </li>
          ))}
        </ul>
      ) : <p>None saved yet.</p>}
      <p className="text-soft">New values reach the live app the next time you press Ship.</p>
    </div>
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
  const same = name === repo.name && url === (repo.liveUrl ?? "") && check === (repo.checkCommand ?? "");
  const save = (patch: Partial<Repo>) => act(async () => (await api("PATCH", `/api/repos/${repo.id}`, patch), await again()));
  return (
    <div className="max-w-xl space-y-6">
      <div><p className="font-medium">On this computer</p><p className="mt-1 font-mono text-sm break-all text-soft">{repo.path}</p></div>
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 size-4 accent-ink" checked={repo.autoShip} disabled={busy} onChange={(e) => void save({ autoShip: e.target.checked })} />
        <span><span className="font-medium">Ship changes automatically</span><span className="mt-0.5 block text-soft">When a change passes its check, commit it{repo.form ? " and push it to GitHub" : ", push it and deploy it"}. Off, changes wait in the folder for you to review.</span></span>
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
      {!repo.template && !repo.form && (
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
        {!repo.form && <label className="block font-medium">Live address<input className="field mt-1 font-normal" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" /></label>}
        {!repo.template && !repo.form && <label className="block font-medium">Check command<input className="field mt-1 font-mono text-sm font-normal" value={check} onChange={(e) => setCheck(e.target.value)} placeholder="npm test" /><span className="mt-1 block font-normal text-soft">Runs after edits and before Ship, with writes limited to this folder. A failure blocks shipping.</span></label>}
        <button className="btn" disabled={busy || same}>Save</button>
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
