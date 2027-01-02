import { ExternalLink } from "lucide-react";
import { ago, host, type Connections } from "./api.ts";
import { go, type State } from "./App.tsx";
import { Dot, gitLine, Page, repoState } from "./bits.tsx";
import { Composer } from "./Composer.tsx";
import { AppIcon } from "./AppIcon.tsx";
import { Games } from "./Games.tsx";
import { inFolder, Waiting, waiting } from "./AppList.tsx";
import { SandboxWarning } from "./Settings.tsx";
import { hasModel } from "./Marketplace.tsx";

const IDEAS = ["A shared grocery list for my apartment", "A tip splitter that remembers our usual group", "A bot that plays chess on Lichess all day"];

/** `fresh` is the New app page: the same box, by itself and ready to type in. */
export function Home({ fresh, state, connections: c, onChange, onConnect }: { fresh?: boolean; state: State; connections: Connections; onChange: () => void; onConnect: () => void }) {
  const missing = [
    !hasModel(c) && "an AI model",
    !c.github.ok && "GitHub",
  ].filter(Boolean) as string[];
  const notice = missing.length > 0 && (
    <p className="mt-3 rounded-md border border-line bg-panel px-4 py-3">
      Connect {missing.join(" and ")}.{" "}
      {hasModel(c) && "You can build locally while GitHub is disconnected. "}
      <a href="#/settings/accounts" className="link font-medium">Open Settings</a>
    </p>
  );
  return (
    <Page title="Create a new app" note="Describe it in a sentence or two. Launchpad makes the folder, writes and tests the code, keeps it in a private GitHub repo and puts it online. What runs on your own computer, such as a browser extension, a script or a game in an engine, comes with the steps to install it.">
      <SandboxWarning c={c} reload={onConnect} />
      <div className={fresh ? "" : "2xl:grid 2xl:grid-cols-2 2xl:items-start 2xl:gap-x-12"}>
        <div className="min-w-0">
          <Composer mode="create" ideas={fresh ? undefined : IDEAS} templates={fresh && <>{notice}</>} autoFocus={fresh} onRun={(r) => (onChange(), go(`/run/${r.id}`))} />
          {fresh ? <p className="mt-8 border-t border-line pt-5">Already have the code? <a href="#/import" className="link font-medium">Import a folder or GitHub repo</a> instead.</p> : (
            <>
              {notice}
              <p className="mt-3"><a href="#/new" className="link font-medium">Browse templates</a> for games, tools, sites, bots and more.</p>
              {hasModel(c) && <Games games={state.games} onChange={onChange} />}
            </>
          )}
        </div>
        {!fresh && (
          <section className="min-w-0 max-2xl:mt-12">
            <div className="mb-2 flex items-center justify-between gap-4">
              <h2 className="text-lg font-semibold">Your apps and repos</h2>
              <a href="#/import" className="btn-link shrink-0">Import a repo</a>
            </div>
            {state.repos.length ? <Apps state={state} /> : <p className="max-w-prose break-words text-soft">Nothing tracked yet. Describe an app above, or import a folder you already have. New apps are created in {state.parent}.</p>}
          </section>
        )}
      </div>
    </Page>
  );
}

/** With less room, columns go one by one and what they said moves under the name or the status. */
function Apps({ state }: { state: State }) {
  return (
    <div className="@container overflow-x-auto rounded-lg border border-line bg-panel">
      <table className="w-full text-left">
        <thead className="text-sm text-soft">
          <tr className="[&>th]:px-3 [&>th]:py-2 [&>th]:font-normal [&>th]:whitespace-nowrap"><th>Name</th><th>Status</th><th className="@max-xl:hidden">Address</th><th className="@max-2xl:hidden">Last deploy</th><th className="@max-4xl:hidden">Git</th><th className="@max-4xl:hidden">GitHub</th></tr>
        </thead>
        <tbody>
          {[...state.folders, null].flatMap((f) => inFolder(state.repos, state.folders, f)).map((r) => {
            const s = repoState(r);
            const d = r.status?.deployments[0];
            const about = [r.folder && state.folders.includes(r.folder) && r.folder, r.analysis?.stack.slice(0, 3).join(", ")].filter(Boolean).join(". ");
            const address = r.liveUrl && <a href={r.liveUrl} target="_blank" rel="noreferrer" className="link inline-block max-w-full truncate align-bottom @xl:max-w-38">{host(r.liveUrl)}</a>;
            return (
              <tr key={r.id} className="border-t border-line align-top hover:bg-sunk/50 [&>td]:px-3 [&>td]:py-3">
                {/* No width of its own when narrow, so a long name is cut short and doesn't push the table wider. */}
                <td className="@max-4xl:w-full @max-4xl:max-w-0">
                  <span className="flex items-center gap-2.5"><AppIcon repo={r} /><a href={`#/repo/${r.id}`} title={r.name} className="-my-1.5 min-w-0 truncate py-1.5 font-semibold hover:underline @4xl:max-w-52">{r.name}</a><Waiting n={waiting(r)} /></span>
                  {about && <div className="mt-1 text-sm break-words text-soft">{about}</div>}
                  <div className="mt-0.5 text-sm text-soft @4xl:hidden">{gitLine(r)}</div>
                  {address && <div className="mt-1 @xl:hidden">{address}</div>}
                </td>
                <td className="whitespace-nowrap">
                  <span className="flex items-center gap-2"><Dot state={s.tone} />{s.label}</span>
                  {d && <span className="mt-1 block text-sm text-soft @2xl:hidden">{ago(d.createdAt)}</span>}
                </td>
                <td className="@max-xl:hidden">{address || <span className="text-soft">None</span>}</td>
                <td className="whitespace-nowrap @max-2xl:hidden">{d ? ago(d.createdAt) : <span className="text-soft">Never</span>}</td>
                <td className="@max-4xl:hidden">{gitLine(r)}</td>
                <td className="@max-4xl:hidden">{r.github ? <a href={`https://github.com/${r.github}`} target="_blank" rel="noreferrer" title={r.github} className="link inline-flex max-w-30 items-center gap-1"><span className="truncate">{r.github.split("/")[1]}</span> <ExternalLink className="size-3.5 shrink-0" /></a> : <span className="text-soft">None</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
