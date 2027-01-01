import { Code2, ExternalLink, Play, Rocket } from "lucide-react";
import { useState } from "react";
import type { Joined, OtherChange, OwnChange, Unfinished } from "../server/types.ts";
import { api, useAction, usePoll, type Connections, WEB } from "./api.ts";
import { Dot, Err, GitHubMark } from "./bits.tsx";
import { DeployStrip } from "./DeployStrip.tsx";
import { Chat, type Data } from "./RepoPage.tsx";
import { Reviewer } from "./Reviews.tsx";
import { RunView, Tabs } from "./RunView.tsx";

const OWN_TABS = ["Chat", "Reviewer"] as const;
type OwnTab = (typeof OWN_TABS)[number];

/** Launchpad itself, changed by asking like any app. The copy that's running only changes when a release arrives. */
export function OwnPage({ id, runId, connections, onChange }: { id: string; runId?: string; connections: Connections; onChange: () => void }) {
  const { data, error: loadError, reload } = usePoll<Data>(`/api/repos/${id}`, 4000);
  const { data: on, error: offline, reload: look } = usePoll<{ change: OwnChange | null; others: OtherChange[]; left: Unfinished[] }>("/api/self/change", 5000);
  const { busy, error, act } = useAction();
  const joining = useAction();
  const [skipped, setSkipped] = useState<Joined["skipped"]>([]);
  const [tab, setTab] = useState<OwnTab>("Chat");
  if (!data) return <p className="p-5 text-soft">{loadError || "Loading…"}</p>;
  const { repo, runs } = data;
  const again = async () => (await Promise.all([reload(), look()]), onChange());
  const c = on?.change;
  const progress = c?.step && c.version && !c.step.includes(c.version) ? `${c.step}, Launchpad ${c.version}` : c?.step;
  const send = (what: "test" | "release") => void act(async () => (await api("POST", `/api/self/${what}`), await look()));
  const join = () => void joining.act(async () => {
    setSkipped([]);
    setSkipped((await api<Joined>("POST", "/api/self/combine")).skipped);
    await again();
  });
  const settle = (id: string, what: "continue" | "leave") => void act(async () => (await api("POST", `/api/runs/${id}/${what}`), await again()));
  const left = on?.left ?? [];
  const name = c?.version ? `Launchpad ${c.version}` : "This change";
  const said = !c ? "" : c.step ? `${progress}…`
    : c.problem && c.state === "merged" ? "Merged, but publishing failed. Check Releases on GitHub before retrying."
    : c.problem && c.tested ? "The release didn't work. Try again, or ask for a fix below."
    : c.problem && repo.busy ? "It didn't pass. Whatever is being worked on now gets told why, and then it's tested again."
    : c.problem ? "It didn't pass, so it can't be released. Ask for a fix below, or test it again."
    : repo.busy ? "Something is still being worked on. It can be released once that's finished and tested."
    : left.length ? "Not everything you asked for is in it yet. Finish that or leave it out, below."
    : c.tested ? `${name} is tested and built. Releasing it only updates GitHub.` : "Not tested yet with what's on GitHub now. It can be released once it's tested and built.";
  return (
    <div className="flex flex-col md:min-h-dvh lg:h-dvh">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line px-5 py-4">
        <div className="min-w-0 flex-1 basis-80 space-y-1">
          <h1 className="text-lg font-semibold tracking-tight">Edit Launchpad</h1>
          <p className="text-soft">Work happens in a separate copy, so the one you're using keeps running until you release the change.</p>
        </div>
        <span className="flex gap-2">
        {!WEB && repo.status?.exists && <button className="btn" onClick={() => void act(() => api("POST", `/api/repos/${id}/open`, { where: "editor" }))}><Code2 className="size-4" /> Open in VS Code</button>}
        <a className="btn" href={`https://github.com/${repo.github}`} target="_blank" rel="noreferrer"><GitHubMark className="size-4" /> GitHub <ExternalLink className="size-3.5" /></a>
        </span>
      </header>
      <DeployStrip repo={repo} runs={runs} runId={runId} again={again} />
      {c && !c.done && (c.state === "open" || c.step || c.problem) && (
        <section aria-label="Change waiting" className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line bg-panel px-5 py-4">
          <div className="min-w-0 flex-1 basis-72 space-y-1.5">
            <a className="link inline-flex max-w-full items-center gap-1 font-medium" href={c.url} target="_blank" rel="noreferrer"><span className="truncate">{c.title}</span> <ExternalLink className="size-3.5 shrink-0" /></a>
            <p className="flex items-center gap-2"><Dot state={c.step || repo.busy ? "busy" : c.problem ? "bad" : c.tested && !left.length ? "ok" : "idle"} />{said}</p>
            {c.problem && <details className="text-sm"><summary className="link">What went wrong</summary><pre className="mt-1 max-h-60 overflow-auto rounded bg-sunk p-2 whitespace-pre-wrap">{c.problem}</pre></details>}
          </div>
          {c.state === "open" && !c.step && !c.tested && <button className="btn" disabled={busy || joining.busy || repo.busy} title="Takes a few minutes on this Mac, outside the sandbox. A Launchpad window may open and close by itself." onClick={() => send("test")}>{c.problem ? "Test again" : "Test and build it"}</button>}
          {/* Not there at all until everything is done: a greyed-out button still looks like the next step. */}
          {c.state === "open" && c.tested && !c.step && !repo.busy && !left.length && <button className="btn-go" disabled={busy || joining.busy} title="Merges it and publishes the version on GitHub" onClick={() => send("release")}><Rocket className="size-4" /> Release it</button>}
        </section>
      )}
      {c?.state === "open" && left.length > 0 && !repo.busy && (
        <section aria-label="Not finished" className="border-b border-line bg-panel px-5 py-4">
          <p className="font-medium">{left.length === 1 ? "This request isn't finished" : `${left.length} requests aren't finished`}</p>
          <ul className="mt-2 space-y-3">
            {left.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <div className="min-w-0 flex-1 basis-72">
                  <a className="line-clamp-2 break-words hover:underline" href={`#/run/${r.id}`}>{r.prompt}</a>
                  <p className="line-clamp-2 text-soft">{r.state === "cancelled" ? "Stopped before it was done" : `Failed: ${r.error}`}</p>
                </div>
                <span className="flex gap-2">
                  <button className="btn" disabled={busy || joining.busy} onClick={() => settle(r.id, "continue")}><Play className="size-4" /> Continue</button>
                  <button className="btn" disabled={busy} title="Release without it. What it had changed so far isn't in the release, but goes along with your next request unless you undo it." onClick={() => settle(r.id, "leave")}>Leave it out</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {on && on.others.length > 0 && (
        <section aria-label="Other changes waiting" className="flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line bg-panel px-5 py-4">
          <div className="min-w-0 flex-1 basis-72 space-y-1.5">
            <ul className="space-y-1">
              {on.others.map((o) => <li key={o.url}><a className="link inline-flex max-w-full items-center gap-1 font-medium" href={o.url} target="_blank" rel="noreferrer"><span className="truncate">{o.title}</span> <ExternalLink className="size-3.5 shrink-0" /></a></li>)}
            </ul>
            <p>These are open too. Join them to release everything at once.</p>
          </div>
          <button className="btn" disabled={busy || joining.busy || repo.busy} title="Puts them in one pull request, which is then tested and built. This can take a few minutes." onClick={join}>{joining.busy ? "Joining them…" : "Join them into one"}</button>
        </section>
      )}
      {skipped.length > 0 && (
        <div role="status" className="border-b border-line px-5 py-3">
          <p className="font-medium">Not joined</p>
          <ul className="mt-1 space-y-1">{skipped.map((s) => <li key={s.title} className="break-words">{s.title}: <span className="text-soft">{s.why}</span></li>)}</ul>
        </div>
      )}
      {c?.done && <p role="status" className="border-b border-line bg-panel px-5 py-3">{c.version ? <>Released. <a className="link" href={`https://github.com/${repo.github}/releases/tag/v${c.version}`} target="_blank" rel="noreferrer">Launchpad {c.version}</a> is on GitHub. <strong className="font-semibold">Restart to update</strong> appears when the download finishes.</> : "Merged. This change didn't need a new version."}</p>}
      {(error || joining.error || offline) && <div className="border-b border-line px-5 py-2"><Err>{error || joining.error || offline}</Err></div>}
      <Tabs className="px-5" tabs={OWN_TABS} tab={runId ? "Chat" : tab} set={(t) => (runId && t !== "Chat" ? undefined : setTab(t))} />
      {!runId && tab === "Reviewer" ? (
        <section aria-label="Reviewer" className="scroller"><div className="p-5"><Reviewer repo={repo} again={again} /></div></section>
      ) : (
        <section aria-label="Chat" className="pane flex-1 max-lg:[&>[data-scroll]]:overflow-visible">
          {runId ? <div data-scroll className="scroller"><div className="measure"><RunView key={runId} id={runId} repo={repo} onChange={() => void again()} /></div></div>
            : <Chat chats={data.chats} repo={repo} runs={runs} connections={connections} again={again} />}
        </section>
      )}
    </div>
  );
}
