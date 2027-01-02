import { ExternalLink, Monitor, RotateCw, Smartphone } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Markdown } from "./bits.tsx";
import { api, host, type LiveRepo, type Preview, WEB } from "./api.ts";

const Note = ({ children }: { children: ReactNode }) => <div className="grid min-h-60 flex-1 place-items-center rounded-lg border border-dashed border-line p-6 text-center text-soft"><p className="max-w-sm">{children}</p></div>;

/** For what runs somewhere else: its README, which says how to install and use it. */
export function HowTo({ repo }: { repo: LiveRepo }) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState("");
  // It's read again once a request is done, since that's what changes it.
  useEffect(() => {
    let current = true;
    api<{ text: string }>("GET", `/api/repos/${repo.id}/readme`).then((r) => current && (setText(r.text), setFailed("")), (e: Error) => current && setFailed(e.message));
    return () => void (current = false);
  }, [repo.id, repo.busy, repo.status?.lastCommit?.hash]);
  if (text === null) return <Note>{failed || "Loading…"}</Note>;
  if (!text || text.includes("LAUNCHPAD_PLACEHOLDER")) return <Note>{repo.busy ? "How to install and use it shows up here as soon as it's built." : "Its README doesn't say how to install it yet. Ask for that in the chat."}</Note>;
  return <div className="prose-run max-w-prose [&_h1]:mt-0 [&_h1]:text-xl [&_h2]:mt-6 [&_h2]:text-base"><Markdown>{text}</Markdown></div>;
}

/** The live app, as wide as the pane or at phone size. */
export function AppPreview({ repo, version }: { repo: LiveRepo; version: string }) {
  const [state, setState] = useState<Preview | null>(null);
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  const [phone, setPhone] = useState(localStorage.getItem("preview") !== "wide");
  // A new deployment or address loads it again; so does the button.
  useEffect(() => {
    let current = true;
    setFailed(false);
    api<Preview>("GET", `/api/repos/${repo.id}/preview`).then((p) => current && setState(p), () => current && setFailed(true));
    return () => void (current = false);
  }, [repo.id, repo.liveUrl, version, turn]);
  const size = (p: boolean) => (setPhone(p), localStorage.setItem("preview", p ? "phone" : "wide"));
  if (repo.paused?.length) return <Note>It's paused. Press Resume above to put it back online.</Note>;
  if (!repo.liveUrl) return <Note>{repo.busy ? "Your app shows up here as soon as it's online." : "Nothing online yet. Press Ship and the app shows up here."}</Note>;
  if (!state && failed) return <Note>Couldn't find out where the app is. <button className="link" onClick={() => setTurn(turn + 1)}>Try again</button></Note>;
  if (!state) return <Note>Loading the app…</Note>;
  if (!state.url || !state.page) return <Note>{repo.status?.health && !repo.status.health.ok ? "The app isn't answering right now. Debug finds out why." : "This one has no page to look at. Its log is under Deploy."}</Note>;
  return (
    <div className="flex min-h-80 flex-1 flex-col max-lg:min-h-[70dvh]">
      <div className="mb-3 flex items-center gap-1">
        <h2 className="min-w-0 flex-1 truncate font-medium">{host(state.url)}</h2>
        {state.allowed && (
          <>
            <span role="group" aria-label="Size" className="seg mr-1">
            <button aria-pressed={phone} aria-label="Phone size" title="Phone size" onClick={() => size(true)}><Smartphone className="size-4" /></button>
            <button aria-pressed={!phone} aria-label="Full width" title="Full width" onClick={() => size(false)}><Monitor className="size-4" /></button>
            </span>
            <button className="tool" aria-label="Reload the preview" title="Reload the preview" onClick={() => setTurn(turn + 1)}><RotateCw className="size-4" /></button>
          </>
        )}
        <a className="tool" aria-label="Open in the browser" title="Open in the browser. Signing in may only work there." href={state.url} target="_blank" rel="noreferrer"><ExternalLink className="size-4" /></a>
      </div>
      {state.allowed ? (
        // Its own origin, and no way to move this window: the app can't reach Launchpad.
        <iframe key={`${version}:${turn}`} src={state.url} title={`Preview of ${repo.name}`} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" className={`mx-auto min-h-0 w-full flex-1 rounded-lg border border-line bg-white ${phone ? "max-w-[24.5rem]" : ""}`} />
      ) : (
        <Note>{WEB ? "Your apps only allow themselves to be shown inside the Launchpad on your own computer." : repo.template ? "This version of the app doesn't allow a preview here. Press Ship after your next change and it will." : "This site doesn't allow itself to be shown inside another page."} <a className="link" href={state.url} target="_blank" rel="noreferrer">Open it in the browser</a></Note>
      )}
    </div>
  );
}
