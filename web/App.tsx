import { Activity, Blocks, Columns2, FolderInput, Plus, Settings2, Wrench } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePoll, WEB, type Connections, type LiveRepo, type Run } from "./api.ts";
import { AppList, Unsent, Waiting, waiting } from "./AppList.tsx";
import { Chats, chatsWith } from "./Chats.tsx";
import { Home } from "./Home.tsx";
import { Import } from "./Import.tsx";
import { OwnPage } from "./Own.tsx";
import { RepoPage } from "./RepoPage.tsx";
import { Running } from "./Running.tsx";
import { RunView } from "./RunView.tsx";
import { UpdateButton, useAbout, Version } from "./Update.tsx";
import { hasModel, Marketplace } from "./Marketplace.tsx";
import { SettingsPage } from "./Settings.tsx";
import { ShipAll } from "./ShipAll.tsx";

export const go = (to: string) => (window.location.hash = to);

export interface State {
  parent: string;
  repos: LiveRepo[];
  runs: (Pick<Run, "id" | "repoId" | "mode" | "state" | "finishedAt"> & { message: string })[];
  /** Launchpad's own source, for the person who may change it. */
  own: LiveRepo | null;
  folders: string[];
  folderIcons: Record<string, string>;
  /** A fix Launchpad wrote for itself that waits to be looked at. */
  fix: string | null;
}

export function App() {
  const [route, setRoute] = useState(window.location.hash.slice(1) || "/");
  useEffect(() => {
    const f = () => (setRoute(window.location.hash.slice(1) || "/"), window.scrollTo(0, 0));
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
  }, []);
  const state = usePoll<State>("/api/state", 5000, (s) => s.runs.some((r) => r.state === "running") ? 5000 : s.own ? 20_000 : 8000);
  const links = usePoll<Connections>("/api/connections", 180_000);
  useEffect(() => {
    if (!links.data?.checking) return;
    const t = setTimeout(() => void links.reload(), 3000);
    return () => clearTimeout(t);
  }, [links.data]);
  const { about, reload: lookAgain } = useAbout();
  const [, page, id] = route.split("/");

  // Says so when something finishes while you're looking at something else.
  const was = useRef(new Set<string>());
  const ready = useRef<Map<string, number>>(null);
  useEffect(() => {
    if (!state.data) return;
    const now = state.data.runs;
    const quiet = document.hasFocus() || !("Notification" in window) || Notification.permission !== "granted";
    const waits = [...(state.data.own ? [state.data.own] : []), ...state.data.repos];
    for (const r of waits) {
      const before = ready.current?.get(r.id);
      // A run that just ended has its own notice.
      if (quiet || before !== 0 || !waiting(r) || now.some((x) => x.repoId === r.id && Date.now() - (x.finishedAt ?? 0) < 120_000)) continue;
      new Notification(`${r.name} is ready to ship`, { body: r.self ? "Its change passed the tests." : `${waiting(r)} ${waiting(r) === 1 ? "change isn't" : "changes aren't"} online yet.`, tag: `ready-${r.id}` }).onclick = () => (window.focus(), go(`/repo/${r.id}`));
    }
    ready.current = new Map(waits.map((r) => [r.id, waiting(r)]));
    for (const r of now) {
      if (r.state === "running" || !was.current.has(r.id) || quiet) continue;
      const repo = state.data!.repos.find((x) => x.id === r.repoId)?.name ?? "Launchpad";
      new Notification(`${repo}: ${{ succeeded: "done", failed: "failed", cancelled: "stopped" }[r.state]}`, { body: r.message, tag: r.id }).onclick = () => (window.focus(), go(`/run/${r.id}`));
    }
    was.current = new Set(now.filter((r) => r.state === "running").map((r) => r.id));
  }, [state.data]);

  const reload = () => void state.reload();
  if (!state.data || !links.data) {
    return <p className="p-8 text-soft">{state.error || links.error || "Loading…"}</p>;
  }
  const s = state.data;
  // A run belongs to an app, so it opens inside that app's page.
  const run = page === "run" ? s.runs.find((r) => r.id === id) : undefined;
  const all = s.own ? [s.own, ...s.repos] : s.repos;
  const at = page === "repo" ? id : all.some((r) => r.id === run?.repoId) ? run!.repoId! : "";
  const c = links.data;
  const shown = run && (run.mode !== "create" || run.state === "failed" || run.state === "cancelled") ? id : undefined;
  const going = s.runs.filter((r) => r.state === "running").length;

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15.5rem_1fr]">
      <nav className="flex flex-col border-line max-md:border-b md:sticky md:top-0 md:h-dvh md:border-r" aria-label="Repos">
        <div className="flex items-center gap-2.5 px-4 pt-4 pb-3">
          <img src="/icon.svg" alt="" className="size-7" />
          <a href="#/" className="flex min-h-9 items-center text-lg font-semibold tracking-tight">Launchpad</a>
          <a href="#/settings" aria-current={page === "settings" ? "page" : undefined} className="tool ml-auto aria-[current=page]:bg-sunk" aria-label="Settings">
            <Settings2 className="size-4.5" />
          </a>
        </div>
        <div className="space-y-2 px-3 pb-3">
          <a href="#/new" className="btn-go w-full"><Plus className="size-4" /> New app</a>
          <ShipAll repos={all} onChange={state.reload} />
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 max-md:flex max-md:gap-1 max-md:pb-3">
          <li className="shrink-0">
            <a href="#/marketplace" aria-current={page === "marketplace" ? "page" : undefined} className="flex min-h-9 items-center gap-2 rounded-md px-2 hover:bg-sunk aria-[current=page]:bg-sunk aria-[current=page]:font-medium">
              <Blocks className="size-4 shrink-0" /> Marketplace
            </a>
          </li>
          <li className="shrink-0">
            <a href="#/running" aria-current={page === "running" ? "page" : undefined} className="flex min-h-9 items-center gap-2 rounded-md px-2 hover:bg-sunk aria-[current=page]:bg-sunk aria-[current=page]:font-medium">
              <Activity className="size-4 shrink-0" /> <span className="whitespace-nowrap">Running and limits</span>
              {going > 0 && <span className="ml-auto rounded bg-go px-1.5 text-sm font-semibold text-go-ink" aria-label={`${going} running`}>{going}</span>}
            </a>
          </li>
          {all.length > 1 && (
            <li className="shrink-0">
              <a href={`#${chatsWith()}`} aria-current={page === "chats" ? "page" : undefined} className="flex min-h-9 items-center gap-2 rounded-md px-2 hover:bg-sunk aria-[current=page]:bg-sunk aria-[current=page]:font-medium">
                <Columns2 className="size-4 shrink-0" /> <span className="whitespace-nowrap">Chats side by side</span>
              </a>
            </li>
          )}
          {s.own && (
            <li className="shrink-0">
              <a href={`#/repo/${s.own.id}`} aria-current={at === s.own.id ? "page" : undefined} className="flex min-h-9 items-center gap-2 rounded-md px-2 hover:bg-sunk aria-[current=page]:bg-sunk aria-[current=page]:font-medium">
                <Wrench className="size-4 shrink-0" /> <span className="flex-1 whitespace-nowrap">Edit Launchpad</span><Unsent id={s.own.id} /><Waiting n={waiting(s.own)} />
              </a>
            </li>
          )}
          <li className="max-md:contents"><AppList repos={s.repos} folders={s.folders} icons={s.folderIcons} at={at} onChange={reload} /></li>
        </ul>
        <div className="space-y-2 p-3 max-md:hidden">
          {about && <UpdateButton about={about} reload={lookAgain} />}
          {s.fix && <a href={s.fix} target="_blank" rel="noreferrer" className="btn w-full text-center whitespace-normal">Launchpad wrote a fix for itself. Look it over</a>}
          <a href="#/import" className="btn w-full"><FolderInput className="size-4" /> Import a repo</a>
          {about && !WEB && <Version about={about} reload={lookAgain} />}
        </div>
      </nav>
      <main className="min-w-0">
        {state.error && <p role="alert" className="border-b border-line bg-panel px-5 py-2 text-bad md:px-8">{state.error}</p>}
        {at && at === s.own?.id && !(WEB && !hasModel(c)) ? (
          <OwnPage key={at} id={at} runId={shown} connections={c} onChange={reload} />
        ) : at && !(WEB && !hasModel(c)) ? (
          <RepoPage key={at} id={at} runId={shown} connections={c} onChange={reload} />
        ) : page === "run" ? (
          <div className="mx-auto max-w-4xl p-5 md:p-8"><RunView key={id} id={id} onChange={reload} /></div>
        ) : page === "chats" ? (
          <Chats ids={(id ?? "").split(",")} repos={all} connections={c} onChange={reload} />
        ) : page === "settings" || (WEB && page !== "marketplace" && !hasModel(c) && !run) ? (
          <SettingsPage section={page === "settings" ? id : undefined} connections={c} reload={links.reload} />
        ) : page === "marketplace" ? (
          <Marketplace item={id} c={c} reload={links.reload} />
        ) : page === "running" ? (
          <Running repos={all} />
        ) : page === "import" ? (
          <Import parent={s.parent} onDone={reload} />
        ) : (
          <Home key={page} fresh={page === "new"} state={s} connections={c} onChange={reload} onConnect={() => void links.reload()} />
        )}
      </main>
    </div>
  );
}
