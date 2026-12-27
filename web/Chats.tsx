import { Plus, X } from "lucide-react";
import { useEffect } from "react";
import { usePoll, type Connections, type LiveRepo } from "./api.ts";
import { go } from "./App.tsx";
import { Dot, repoState } from "./bits.tsx";
import { DeployStrip } from "./DeployStrip.tsx";
import { Chat, type Data } from "./RepoPage.tsx";

/** Each open chat streams its run, and a browser keeps six connections at most. Any number can run without being open here. */
export const MOST = 4;
const KEY = "launchpad-chats";
const link = (ids: string[]) => `/chats/${ids.join(",")}`;

/** The chats that were open last, with this one among them. */
export function chatsWith(id?: string) {
  const kept = (localStorage.getItem(KEY) ?? "").split(",").filter(Boolean);
  return link(id && !kept.includes(id) ? [...kept.slice(0, MOST - 1), id] : kept);
}

/** Several apps' chats next to each other, each working on its own. */
export function Chats({ ids, repos, connections, onChange }: { ids: string[]; repos: LiveRepo[]; connections: Connections; onChange: () => void }) {
  const open = [...new Set(ids)].filter((id) => repos.some((r) => r.id === id)).slice(0, MOST);
  const now = open.join(",");
  useEffect(() => void localStorage.setItem(KEY, now), [now]);
  const others = repos.filter((r) => !open.includes(r.id));
  return (
    <div className="flex h-dvh flex-col max-md:h-[85dvh]">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-4">
        <h1 className="mr-auto text-lg font-semibold tracking-tight">Chats</h1>
        {open.length < MOST && others.length > 0 && (
          <label className="flex min-w-0 items-center gap-2">
            <Plus className="size-4 shrink-0" />
            <select aria-label="Open a chat" className="pick" value="" onChange={(e) => go(link([...open, e.target.value]))}>
              <option value="" disabled>Open a chat</option>
              {others.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
        )}
      </header>
      {open.length === 0 && <p className="max-w-prose p-5 text-soft">{repos.length ? `Open up to ${MOST} apps' chats next to each other and work on them at the same time. Add the first with Open a chat above.` : "Create or import an app first."}</p>}
      {/* Three rows shared by every column: its name, where its deploy stands, and the chat. That keeps their lines level. */}
      <div className="grid min-h-0 flex-1 snap-x auto-cols-[minmax(min(22rem,100%),1fr)] grid-flow-col grid-rows-[auto_auto_minmax(0,1fr)] overflow-x-auto">
        {open.map((id) => <Column key={id} id={id} connections={connections} onChange={onChange} onClose={() => go(link(open.filter((x) => x !== id)))} />)}
      </div>
    </div>
  );
}

function Column({ id, connections, onChange, onClose }: { id: string; connections: Connections; onChange: () => void; onClose: () => void }) {
  const { data, error, reload } = usePoll<Data>(`/api/repos/${id}`, 4000);
  const state = data && repoState(data.repo);
  const again = async () => (await reload(), onChange());
  return (
    <section aria-label={data?.repo.name ?? "Chat"} className="row-span-3 grid min-w-0 snap-start grid-cols-1 grid-rows-subgrid border-line not-last:border-r">
      <div className="flex items-center gap-2.5 border-b border-line py-1.5 pr-2 pl-5">
        {state && <Dot state={state.tone} />}
        <h2 className="min-w-0 flex-1 truncate font-medium"><a className="hover:underline" href={`#/repo/${id}`}>{data?.repo.name ?? "Chat"}</a></h2>
        <button className="tool" aria-label={`Close ${data?.repo.name ?? "this chat"}`} title="Close this chat. Its work carries on." onClick={onClose}><X className="size-4" /></button>
      </div>
      {data && <DeployStrip repo={data.repo} runs={data.runs} again={again} />}
      <div className="pane row-start-3">
        {data ? <Chat chats={data.chats} repo={data.repo} runs={data.runs} connections={connections} again={again} /> : <p className="p-5 text-soft">{error || "Loading…"}</p>}
      </div>
    </section>
  );
}
