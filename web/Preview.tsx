import { ExternalLink, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { api, host, type LiveRepo, type Preview } from "./api.ts";

/** The live app at phone size, beside its page. Nothing shows for programs without a page to look at. */
export function AppPreview({ repo, version }: { repo: LiveRepo; version: string }) {
  const [state, setState] = useState<Preview | null>(null);
  const [turn, setTurn] = useState(0);
  // A new deployment or address loads it again; so does the button.
  useEffect(() => {
    let current = true;
    api<Preview>("GET", `/api/repos/${repo.id}/preview`).then((p) => current && setState(p), () => {});
    return () => void (current = false);
  }, [repo.id, repo.liveUrl, version, turn]);
  if (!state?.page || !state.url) return null;
  return (
    <aside aria-label="Preview" className="mx-auto w-full max-w-[24.5rem] shrink-0 min-[72rem]:sticky min-[72rem]:top-8 min-[72rem]:w-[20rem] min-[72rem]:self-start min-[88rem]:w-[24.5rem]">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate font-medium">{host(state.url)}</h2>
        {state.allowed && <button className="btn px-2.5" aria-label="Reload the preview" title="Reload the preview" onClick={() => setTurn(turn + 1)}><RotateCw className="size-4" /></button>}
        <a className="btn px-2.5" aria-label="Open in the browser" title="Open in the browser" href={state.url} target="_blank" rel="noreferrer"><ExternalLink className="size-4" /></a>
      </div>
      {state.allowed ? (
        <>
          {/* Its own origin, and no way to move this window: the app can't reach Launchpad. */}
          <iframe key={`${version}:${turn}`} src={state.url} title={`Preview of ${repo.name}`} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" className="h-[min(48rem,calc(100dvh-9rem))] w-full rounded-lg border border-line bg-white" />
          <p className="mt-2 text-sm text-soft">This is the live app. Signing in may only work in the browser.</p>
        </>
      ) : (
        <p className="rounded-lg border border-line bg-panel p-4 text-soft">{repo.template ? "This version of the app doesn't allow a preview here. Press Ship after your next change and it will." : "This site doesn't allow itself to be shown inside another page."} <a className="link" href={state.url} target="_blank" rel="noreferrer">Open it in the browser</a></p>
      )}
    </aside>
  );
}
