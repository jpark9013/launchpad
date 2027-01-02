import { FolderOpen } from "lucide-react";
import { useState } from "react";
import { api, useAction, WEB, type Repo } from "./api.ts";
import { go } from "./App.tsx";
import { Err, Page, Section } from "./bits.tsx";

interface Found { path: string; name: string; git: boolean; tracked: boolean }

export function Import({ parent, onDone }: { parent: string; onDone: () => void }) {
  const [folder, setFolder] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [url, setUrl] = useState("");
  const local = useAction();
  const remote = useAction();

  const scan = (f: string) =>
    local.act(async () => {
      const r = await api<{ found: Found[] }>("POST", "/api/scan", { folder: f });
      setFound(r.found);
      setChosen(new Set(r.found.length === 1 && !r.found[0].tracked ? [r.found[0].path] : []));
    });
  const done = (repos: Repo[]) => (onDone(), go(repos.length === 1 ? `/repo/${repos[0].id}` : "/"));

  return (
    <Page title="Import a repo">
      <div className={WEB ? "max-w-3xl" : "sides"}>
      {!WEB && <Section title="From a folder on this computer" note="The folder stays where it is. Pick one project, or a folder that holds several.">
        <form className="flex flex-wrap gap-2" onSubmit={(e) => (e.preventDefault(), void scan(folder))}>
          <input className="field flex-1 basis-60 max-sm:basis-full font-mono text-sm" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="~/Documents/Coding_Projects" aria-label="Folder path" />
          <button type="button" className="btn max-sm:flex-1" disabled={local.busy} onClick={() => void local.act(async () => {
            const { folder: f } = await api<{ folder: string | null }>("POST", "/api/pick-folder");
            if (f) (setFolder(f), await scan(f));
          })}><FolderOpen className="size-4" /> Choose…</button>
          <button className="btn max-sm:flex-1" disabled={!folder.trim() || local.busy}>Look inside</button>
        </form>
        <div className="mt-3 empty:hidden"><Err>{local.error}</Err></div>
        {found && (
          <>
            <ul className="mt-3 max-h-96 divide-y divide-line overflow-y-auto rounded-lg border border-line bg-panel">
              {found.map((f) => (
                <li key={f.path}>
                  <label className="flex min-h-11 items-center gap-3 px-4 py-2 hover:bg-sunk has-disabled:hover:bg-transparent">
                    <input type="checkbox" className="size-4 shrink-0 accent-ink" disabled={f.tracked} checked={f.tracked || chosen.has(f.path)} onChange={(e) => {
                      const next = new Set(chosen);
                      e.target.checked ? next.add(f.path) : next.delete(f.path);
                      setChosen(next);
                    }} />
                    <span className="min-w-0 flex-1"><span className="block truncate font-medium">{f.name}</span><span className="block truncate font-mono text-xs text-soft">{f.path}</span></span>
                    <span className="shrink-0 text-sm text-soft">{f.tracked ? "Already tracked" : f.git ? "" : "No git yet"}</span>
                  </label>
                </li>
              ))}
            </ul>
            <button className="btn-go mt-3" disabled={!chosen.size || local.busy} onClick={() => void local.act(async () => done((await api<{ repos: Repo[] }>("POST", "/api/repos", { paths: [...chosen] })).repos))}>
              {local.busy ? "Importing…" : chosen.size > 1 ? `Import ${chosen.size} repos` : "Import repo"}
            </button>
          </>
        )}
      </Section>}
      <Section title="From GitHub" note={WEB ? "Works for your private repos too, once GitHub is connected in Settings." : `Clones into ${parent}. Works for your private repos too.`}>
        <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), void remote.act(async () => done((await api<{ repos: Repo[] }>("POST", "/api/clone", { url })).repos)))}>
          <input className="field min-w-0 flex-1 font-mono text-sm" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="owner/name" aria-label="GitHub repo" />
          <button className="btn" disabled={!url.trim() || remote.busy}>{remote.busy ? "Cloning…" : "Clone"}</button>
        </form>
        <div className="mt-3 empty:hidden"><Err>{remote.error}</Err></div>
      </Section>
      </div>
    </Page>
  );
}
