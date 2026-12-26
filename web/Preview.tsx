import { ExternalLink, Monitor, RotateCw, Smartphone } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api, host, type LiveRepo, type Preview, WEB } from "./api.ts";

/** The live app, as wide as the pane or at phone size. */
export function AppPreview({ repo, version }: { repo: LiveRepo; version: string }) {
  const [state, setState] = useState<Preview | null>(null);
  const [turn, setTurn] = useState(0);
  const [phone, setPhone] = useState(localStorage.getItem("preview") !== "wide");
  // A new deployment or address loads it again; so does the button.
  useEffect(() => {
    let current = true;
    api<Preview>("GET", `/api/repos/${repo.id}/preview`).then((p) => current && setState(p), () => {});
    return () => void (current = false);
  }, [repo.id, repo.liveUrl, version, turn]);
  const size = (p: boolean) => (setPhone(p), localStorage.setItem("preview", p ? "phone" : "wide"));
  const Note = ({ children }: { children: ReactNode }) => <div className="grid h-full min-h-60 place-items-center rounded-lg border border-dashed border-line p-6 text-center text-soft"><p className="max-w-sm">{children}</p></div>;
  if (repo.paused?.length) return <Note>It's paused. Press Resume above to put it back online.</Note>;
  if (!repo.liveUrl) return <Note>{repo.busy ? "Your app shows up here as soon as it's online." : "Nothing online yet. Press Ship and the app shows up here."}</Note>;
  if (!state) return <Note>Loading the app…</Note>;
  if (!state.url || !state.page) return <Note>{repo.status?.health && !repo.status.health.ok ? "The app isn't answering right now. Debug finds out why." : "This one has no page to look at. Its log is under Deploy."}</Note>;
  return (
    <div className="flex h-full min-h-[70vh] flex-col">
      <div className="mb-3 flex items-center gap-1">
        <h2 className="min-w-0 flex-1 truncate font-medium">{host(state.url)}</h2>
        {state.allowed && (
          <>
            <button className="tool aria-pressed:bg-sunk" aria-pressed={phone} aria-label="Phone size" title="Phone size" onClick={() => size(true)}><Smartphone className="size-4" /></button>
            <button className="tool aria-pressed:bg-sunk" aria-pressed={!phone} aria-label="Full width" title="Full width" onClick={() => size(false)}><Monitor className="size-4" /></button>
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
