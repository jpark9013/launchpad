import { Code2, ExternalLink, Rocket } from "lucide-react";
import type { OwnChange } from "../server/types.ts";
import { api, useAction, usePoll, type Connections, WEB } from "./api.ts";
import { Dot, Err } from "./bits.tsx";
import { DeployStrip } from "./DeployStrip.tsx";
import { Chat, type Data } from "./RepoPage.tsx";
import { RunView } from "./RunView.tsx";

/** Launchpad itself, changed by asking like any app. The copy that's running only changes when a release arrives. */
export function OwnPage({ id, runId, connections, onChange }: { id: string; runId?: string; connections: Connections; onChange: () => void }) {
  const { data, error: loadError, reload } = usePoll<Data>(`/api/repos/${id}`, 4000);
  const { data: on, error: offline, reload: look } = usePoll<{ change: OwnChange | null }>("/api/self/change", 5000);
  const { busy, error, act } = useAction();
  if (!data) return <p className="p-5 text-soft">{loadError || "Loading…"}</p>;
  const { repo, runs } = data;
  const again = async () => (await Promise.all([reload(), look()]), onChange());
  const c = on?.change;
  const progress = c?.step && c.version && !c.step.includes(c.version) ? `${c.step} · Launchpad ${c.version}` : c?.step;
  const release = () => confirm(`Test, build and release this?\n\n${c!.title}\n\nIt takes a few minutes on this Mac, outside the sandbox, and a Launchpad window may open and close by itself. If a test fails, nothing is merged or published.`) && void act(async () => (await api("POST", "/api/self/release"), await look()));
  return (
    <div className="flex flex-col md:min-h-dvh lg:h-dvh">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line px-5 py-4">
        <div className="min-w-0 flex-1 basis-80 space-y-1">
          <h1 className="text-lg font-semibold tracking-tight">Edit Launchpad</h1>
          <p className="text-soft">Work happens in a separate copy, so the one you're using keeps running until you release the change.</p>
        </div>
        {!WEB && repo.status?.exists && <button className="btn" onClick={() => void act(() => api("POST", `/api/repos/${id}/open`, { where: "editor" }))}><Code2 className="size-4" /> Open in VS Code</button>}
        <a className="btn" href={`https://github.com/${repo.github}`} target="_blank" rel="noreferrer">GitHub <ExternalLink className="size-3.5" /></a>
      </header>
      <DeployStrip repo={repo} runs={runs} runId={runId} again={again} />
      {c && !c.done && (c.state === "open" || c.step || c.problem) && (
        <section aria-label="Change waiting" className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line bg-panel px-5 py-4">
          <div className="min-w-0 flex-1 basis-72 space-y-1.5">
            <a className="link inline-flex max-w-full items-center gap-1 font-medium" href={c.url} target="_blank" rel="noreferrer"><span className="truncate">{c.title}</span> <ExternalLink className="size-3.5 shrink-0" /></a>
            <p className="flex items-center gap-2"><Dot state={c.step ? "busy" : c.problem ? "bad" : "ok"} />{c.step ? `${progress}…` : c.problem ? c.state === "merged" ? "Merged, but publishing failed. Check Releases on GitHub before retrying." : "The release didn't work. Ask for a fix below, or try again." : "Ready. Releasing it runs every test first."}</p>
            {c.problem && <details className="text-sm"><summary className="link">What went wrong</summary><pre className="mt-1 max-h-60 overflow-auto rounded bg-sunk p-2 whitespace-pre-wrap">{c.problem}</pre></details>}
          </div>
          {c.state === "open" && <button className="btn-go" disabled={busy || repo.busy || Boolean(c.step)} title="Tests and builds it here, then merges and publishes it" onClick={release}><Rocket className="size-4" /> {busy || c.step ? "Releasing…" : "Release it"}</button>}
        </section>
      )}
      {c?.done && <p role="status" className="border-b border-line bg-panel px-5 py-3">{c.version ? <>Released. <a className="link" href={`https://github.com/${repo.github}/releases/tag/v${c.version}`} target="_blank" rel="noreferrer">Launchpad {c.version}</a> is on GitHub. <strong className="font-semibold">Restart to update</strong> appears when the download finishes.</> : "Merged. This change didn't need a new version."}</p>}
      {(error || offline) && <div className="border-b border-line px-5 py-2"><Err>{error || offline}</Err></div>}
      <section aria-label="Chat" className="pane flex-1 max-lg:[&>[data-scroll]]:overflow-visible">
        {runId ? <div data-scroll className="scroller"><div className="measure"><RunView key={runId} id={runId} repo={repo} onChange={() => void again()} /></div></div>
          : <Chat repo={repo} runs={runs} connections={connections} again={again} />}
      </section>
    </div>
  );
}
