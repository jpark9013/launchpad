import { Code2, ExternalLink, Rocket } from "lucide-react";
import { useState } from "react";
import type { OwnChange } from "../server/types.ts";
import { api, useAction, usePoll, type Connections, WEB } from "./api.ts";
import { Dot, Err, type Tone } from "./bits.tsx";
import { Chat, type Data } from "./RepoPage.tsx";
import { RunView } from "./RunView.tsx";

const CHECKS: Record<OwnChange["checks"], [Tone, string]> = {
  running: ["busy", "GitHub is running the full tests, which takes about six minutes."],
  passed: ["ok", "The full tests passed."],
  failed: ["bad", "The full tests failed. Ask for a fix below, or open it on GitHub to see why."],
};

/** Launchpad itself, changed by asking like any app. The copy that's running only changes when a release arrives. */
export function OwnPage({ id, runId, connections, onChange }: { id: string; runId?: string; connections: Connections; onChange: () => void }) {
  const { data, error: loadError, reload } = usePoll<Data>(`/api/repos/${id}`, 4000);
  const { data: on, error: offline, reload: look } = usePoll<{ change: OwnChange | null }>("/api/self/change", 20_000);
  const [released, setReleased] = useState("");
  const { busy, error, act } = useAction();
  if (!data) return <p className="p-8 text-soft">{loadError || "Loading…"}</p>;
  const { repo, runs } = data;
  const again = async () => (await Promise.all([reload(), look()]), onChange());
  const c = on?.change;
  const release = () => confirm(`Merge this into Launchpad and release it?\n\n${c!.title}`) && void act(async () => (await api("POST", "/api/self/release"), setReleased(c!.url), await look()));
  const [tone, says] = c ? CHECKS[c.checks] : ["idle" as const, ""];
  return (
    <div className="flex flex-col md:h-dvh">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line px-5 py-3">
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-lg font-semibold tracking-tight">Edit Launchpad</h1>
          <p className="text-soft">Work happens in a separate copy, so the one you're using keeps running until you release the change.</p>
        </div>
        {!WEB && repo.status?.exists && <button className="btn" onClick={() => void act(() => api("POST", `/api/repos/${id}/open`, { where: "editor" }))}><Code2 className="size-4" /> Open in VS Code</button>}
        <a className="btn" href={`https://github.com/${repo.github}`} target="_blank" rel="noreferrer">GitHub <ExternalLink className="size-3.5" /></a>
      </header>
      {c?.state === "open" && (
        <section aria-label="Change waiting" className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line bg-panel px-5 py-3">
          <div className="min-w-0 flex-1 basis-72">
            <a className="link inline-flex max-w-full items-center gap-1 font-medium" href={c.url} target="_blank" rel="noreferrer"><span className="truncate">{c.title}</span> <ExternalLink className="size-3.5 shrink-0" /></a>
            <p className="flex items-center gap-2"><Dot state={tone} />{says}</p>
          </div>
          <button className="btn-go" disabled={busy || repo.busy || c.checks !== "passed"} title="Merges the pull request, which builds and releases a new version" onClick={release}><Rocket className="size-4" /> {busy ? "Releasing…" : "Release it"}</button>
        </section>
      )}
      {c?.state === "merged" && c.url === released && <p role="status" className="border-b border-line bg-panel px-5 py-3">Merged. GitHub is building the new version, which takes a few minutes. <strong className="font-semibold">Restart to update</strong> appears at the bottom left when it's here.</p>}
      {(error || offline) && <div className="border-b border-line px-5 py-2"><Err>{error || offline}</Err></div>}
      <section aria-label="Chat" className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col max-lg:[&>[data-scroll]]:overflow-visible">
        {runId ? <div data-scroll className="scroller"><RunView key={runId} id={runId} repo={repo} onChange={() => void again()} /></div>
          : <Chat repo={repo} runs={runs} connections={connections} again={again} />}
      </section>
    </div>
  );
}
