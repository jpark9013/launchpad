import { ExternalLink } from "lucide-react";
import { ago, host, type Connections } from "./api.ts";
import { go, type State } from "./App.tsx";
import { Dot, gitLine, repoState } from "./bits.tsx";
import { Composer } from "./Composer.tsx";
import { AppIcon } from "./AppIcon.tsx";
import { inFolder, Waiting, waiting } from "./AppList.tsx";
import { SandboxWarning } from "./Settings.tsx";

const AI = ["chatgpt", "claudeplan", "googleplan", "claude", "openai", "gemini"] as const;
export const hasModel = (c: Connections) => AI.some((s) => c[s].ok);

const IDEAS = ["A shared grocery list for my apartment", "A tip splitter that remembers our usual group", "A bot that plays chess on Lichess all day"];

/** `fresh` is the New app page: the same box, by itself and ready to type in. */
export function Home({ fresh, state, connections: c, onChange, onConnect }: { fresh?: boolean; state: State; connections: Connections; onChange: () => void; onConnect: () => void }) {
  const missing = [
    !hasModel(c) && "an AI model",
    !c.github.ok && "GitHub",
    !c.vercel.ok && "Vercel (hosting)",
    !c.neon.ok && "Neon (databases)",
  ].filter(Boolean) as string[];
  const notice = missing.length > 0 && (
    <p className="mt-3 rounded-md border border-line bg-panel px-4 py-3">
        Not connected yet: {missing.join(", ")}.{" "}
        {hasModel(c) && "You can build now; going online waits until these are connected. "}
        <a href="#/settings" className="link font-medium">Open Settings</a>
    </p>
  );
  return (
    <div className="mx-auto max-w-5xl space-y-10 p-5 md:p-8">
      <section>
        <h1 className="text-3xl font-semibold tracking-tight">Create a new app</h1>
        <p className="mt-1 mb-4 max-w-prose text-soft">Describe it in a sentence or two. Launchpad makes the folder, writes and tests the code, keeps it in a private GitHub repo and puts it online.</p>
        <SandboxWarning c={c} reload={onConnect} />
        <Composer mode="create" ideas={fresh ? undefined : IDEAS} templates={fresh && <>{notice}</>} autoFocus={fresh} disabled={hasModel(c) ? undefined : "Connect an AI model in Settings to start building."} onRun={(r) => (onChange(), go(`/run/${r.id}`))} />
        {!fresh && notice}
      </section>

      {!fresh && <p className="-mt-6"><a href="#/new" className="link font-medium">Browse templates</a> for games, tools, sites, bots and more.</p>}

      {!fresh && <section>
        <div className="mb-3 flex items-baseline justify-between gap-4">
          <h2 className="text-lg font-semibold">Your apps and repos</h2>
          <a href="#/import" className="link">Import a repo</a>
        </div>
        {state.repos.length === 0 ? (
          <p className="max-w-prose text-soft">Nothing tracked yet. Describe an app above, or import a folder you already have. New apps are created in {state.parent}.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-line bg-panel">
            <table className="w-full min-w-[46rem] text-left">
              <thead className="text-sm text-soft">
                <tr className="[&>th]:px-4 [&>th]:py-2 [&>th]:font-normal"><th>Name</th><th>Status</th><th>Address</th><th>Last deploy</th><th>Git</th><th>GitHub</th></tr>
              </thead>
              <tbody>
                {[...state.folders, null].flatMap((f) => inFolder(state.repos, state.folders, f)).map((r) => {
                  const s = repoState(r);
                  const d = r.status?.deployments[0];
                  return (
                    <tr key={r.id} className="border-t border-line align-top [&>td]:px-4 [&>td]:py-3">
                      <td>
                        <span className="flex items-center gap-2.5"><AppIcon repo={r} /><a href={`#/repo/${r.id}`} className="font-semibold hover:underline">{r.name}</a><Waiting n={waiting(r)} /></span>
                        <div className="text-sm text-soft">{r.folder && state.folders.includes(r.folder) && <span className="font-medium">{r.folder}. </span>}{r.analysis?.stack.slice(0, 3).join(", ")}</div>
                      </td>
                      <td><span className="flex items-center gap-2 whitespace-nowrap"><Dot state={s.tone} />{s.label}</span></td>
                      <td>{r.liveUrl ? <a href={r.liveUrl} target="_blank" rel="noreferrer" className="link inline-block max-w-52 truncate align-bottom">{host(r.liveUrl)}</a> : <span className="text-soft">None</span>}</td>
                      <td className="whitespace-nowrap">{d ? ago(d.createdAt) : <span className="text-soft">Never</span>}</td>
                      <td>{gitLine(r)}</td>
                      <td>{r.github ? <a href={`https://github.com/${r.github}`} target="_blank" rel="noreferrer" className="link inline-flex items-center gap-1 whitespace-nowrap">{r.github.split("/")[1]} <ExternalLink className="size-3.5" /></a> : <span className="text-soft">None</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>}
      {fresh && <p>Already have the code? <a href="#/import" className="link font-medium">Import a folder or GitHub repo</a> instead.</p>}
    </div>
  );
}
