import { ChevronRight, FolderPlus, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, useSyncExternalStore, type DragEvent } from "react";
import { api, useAction, type LiveRepo } from "./api.ts";
import { AppIcon, FolderIcon, IconChoice } from "./AppIcon.tsx";
import { Dot, Err, repoState } from "./bits.tsx";
import { chatKey, read, watch } from "./drafts.ts";

const DRAG = "application/x-launchpad-app";
const CLOSED = "launchpad-closed-folders";
const closedNow = () => (localStorage.getItem(CLOSED) ?? "").split("\n").filter(Boolean);

/** How much is waiting to go online. */
export function Waiting({ n }: { n: number }) {
  if (!n) return null;
  const says = `${n} ${n === 1 ? "change" : "changes"} ready to ship`;
  return <span title={says} aria-label={says} className="ml-auto shrink-0 rounded bg-go px-1.5 text-sm font-semibold text-go-ink">{n}</span>;
}
/** Something is written in the app's chat and not sent. */
export function Unsent({ id }: { id: string }) {
  const { text, files } = useSyncExternalStore(watch, () => read(chatKey(id)));
  if (!text.trim() && !files.length) return null;
  return <span role="img" title="Unsent message" aria-label="Unsent message" className="ml-auto shrink-0 text-soft"><Pencil className="size-3.5" /></span>;
}
/** Nothing is offered while a run is still writing. */
export const waiting = (r: LiveRepo) => (r.busy || r.paused?.length ? 0 : (r.status?.waiting ?? 0));

export const inFolder = (repos: LiveRepo[], folders: string[], f: string | null) => repos.filter((r) => (f ? r.folder === f : !r.folder || !folders.includes(r.folder)));

/** Every app, ticked if it's in the folder. */
export function FolderApps({ name, repos, folders, move }: { name: string; repos: LiveRepo[]; folders: string[]; move: (id: string, folder: string | null) => void }) {
  if (!repos.length) return <p className="px-1 text-sm text-soft">No apps yet.</p>;
  return (
    <fieldset>
      <legend className="px-1 pb-1 text-sm text-soft">Apps in this folder</legend>
      {repos.map((r) => (
        <label key={r.id} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-1 hover:bg-sunk">
          <input type="checkbox" className="size-4 shrink-0 accent-ink" checked={r.folder === name} onChange={(e) => move(r.id, e.target.checked ? name : null)} />
          <span className="min-w-0 flex-1 truncate" title={r.name}>{r.name}</span>
          {r.folder && r.folder !== name && folders.includes(r.folder) && <span className="max-w-20 shrink-0 truncate text-sm text-soft">in {r.folder}</span>}
        </label>
      ))}
    </fieldset>
  );
}

/** The apps in the menu, by folder. Press + on a folder, drag an app onto it, or choose its folder under Options. */
export function AppList({ repos, folders, icons, at, onChange }: { repos: LiveRepo[]; folders: string[]; icons: Record<string, string>; at: string; onChange: () => void }) {
  const [closed, setClosed] = useState(closedNow);
  const [naming, setNaming] = useState<string | null>(null); // "" is a new one
  const [picking, setPicking] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const { busy, error, act } = useAction();
  const toggle = (f: string) => {
    const next = closed.includes(f) ? closed.filter((x) => x !== f) : [...closed, f];
    localStorage.setItem(CLOSED, next.join("\n"));
    setClosed(next);
  };
  const save = (was: string, to: string) => {
    setNaming(null);
    if (to.trim() && to.trim() !== was) void act(async () => (await (was ? api("PATCH", "/api/folders", { name: was, to }) : api("POST", "/api/folders", { name: to })), onChange()));
  };
  const remove = (f: string) => confirm(`Remove the folder ${f}? Its apps stay, outside any folder.`) && void act(async () => (await api("DELETE", "/api/folders", { name: f }), onChange()));
  const move = (id: string, folder: string | null) => void act(async () => (await api("PATCH", `/api/repos/${id}`, { folder }), onChange()));
  const drop = (f: string | null) => ({
    onDragOver: (e: DragEvent) => e.dataTransfer.types.includes(DRAG) && (e.preventDefault(), setOver(f ?? "")),
    onDragLeave: () => setOver(null),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(null);
      const id = e.dataTransfer.getData(DRAG);
      if (id) move(id, f);
    },
  });
  // Not a component: made anew on each poll, it would lose what's being typed.
  const nameBox = (was: string) => (
    <form className="flex-1" onSubmit={(e) => (e.preventDefault(), save(was, new FormData(e.currentTarget).get("name") as string))}>
      <input name="name" autoFocus defaultValue={was} maxLength={40} aria-label="Folder name" placeholder="Folder name" className="field min-h-9 py-1" onBlur={(e) => save(was, e.target.value)} onKeyDown={(e) => e.key === "Escape" && setNaming(null)} />
    </form>
  );
  const row = (r: LiveRepo) => {
    const s = repoState(r);
    return (
      <li key={r.id} className="shrink-0 max-md:max-w-56">
        <a href={`#/repo/${r.id}`} aria-current={at === r.id ? "page" : undefined} draggable onDragStart={(e) => (e.dataTransfer.setData(DRAG, r.id), (e.dataTransfer.effectAllowed = "move"))} className="flex min-h-9 items-center gap-2.5 rounded-md px-2 hover:bg-sunk aria-[current=page]:bg-sunk aria-[current=page]:font-medium">
          <span className="relative shrink-0" title={s.label}><AppIcon repo={r} /><span className="absolute -right-1 -bottom-1 grid rounded-full bg-bg p-0.5"><Dot state={s.tone} /></span></span>
          <span className="min-w-0 flex-1 truncate" title={r.name}>{r.name}</span>
          <Unsent id={r.id} />
          <Waiting n={waiting(r)} />
        </a>
      </li>
    );
  };
  const lit = (f: string) => (over === f ? "rounded-md bg-sunk ring-2 ring-ink/30" : "");
  return (
    <div className="max-md:flex max-md:gap-1 md:mt-3">
      <div className="flex items-center pl-2 text-sm text-soft max-md:hidden">
        <h2 className="flex-1">Apps</h2>
        <button className="grid size-9 place-items-center rounded-md hover:bg-sunk hover:text-ink disabled:opacity-50" aria-label="New folder" title="New folder" disabled={busy} onClick={() => setNaming("")}><FolderPlus className="size-4" /></button>
      </div>
      {naming === "" && <div className="px-1 py-1">{nameBox("")}</div>}
      <Err>{error}</Err>
      {folders.map((f) => {
        const mine = inFolder(repos, folders, f);
        const open = !closed.includes(f);
        const icon = Object.hasOwn(icons, f) ? icons[f] : null;
        return (
          <section key={f} aria-label={f} className={`max-md:contents ${lit(f)}`} {...drop(f)}>
            <div className="group flex items-center max-md:hidden">
              {naming === f ? nameBox(f) : (
                <>
                  <button className="grid size-9 shrink-0 place-items-center rounded-md hover:bg-sunk" title="Change folder icon" aria-label={`Change icon for ${f}`} aria-expanded={picking === f} onClick={() => (setAdding(null), setPicking(picking === f ? null : f))}><FolderIcon name={f} icon={icon ?? undefined} /></button>
                  <button aria-expanded={open} onClick={() => toggle(f)} className="flex min-h-9 min-w-0 flex-1 items-center gap-1 rounded-md pr-1 text-left font-medium hover:bg-sunk">
                    <ChevronRight className={`size-4 shrink-0 ${open ? "rotate-90" : ""}`} /><span className="truncate">{f}</span>
                    {!open && <Waiting n={mine.reduce((n, r) => n + waiting(r), 0)} />}
                  </button>
                  <span className="hidden shrink-0 group-focus-within:flex group-hover:flex [&>button]:grid [&>button]:h-9 [&>button]:w-7 [&>button]:place-items-center [&>button]:rounded-md [&>button]:hover:bg-sunk">
                    <button aria-label={`Rename ${f}`} title="Rename" onClick={() => setNaming(f)}><Pencil className="size-3.5" /></button>
                    <button aria-label={`Remove the folder ${f}`} title="Remove the folder" onClick={() => remove(f)}><Trash2 className="size-3.5" /></button>
                  </span>
                  <button className="grid size-9 shrink-0 place-items-center rounded-md text-soft hover:bg-sunk hover:text-ink" aria-label={`Add apps to ${f}`} title="Add apps" aria-expanded={adding === f} onClick={() => (setPicking(null), setAdding(adding === f ? null : f))}><Plus className="size-4" /></button>
                </>
              )}
            </div>
            {picking === f && <div className="my-1 max-h-60 overflow-y-auto rounded-md border border-line bg-panel p-2 max-md:hidden" onKeyDown={(e) => e.key === "Escape" && setPicking(null)}>
              <IconChoice repo={{ id: f, name: f, description: "", icon }} busy={busy} save={(icon) => void act(async () => {
                await api("PATCH", "/api/folders", { name: f, icon });
                setPicking(null);
                onChange();
              })} />
            </div>}
            {adding === f && <div className="my-1 max-h-60 overflow-y-auto rounded-md border border-line bg-panel p-2 max-md:hidden" onKeyDown={(e) => e.key === "Escape" && setAdding(null)}>
              <FolderApps name={f} repos={repos} folders={folders} move={move} />
            </div>}
            <ul className={`max-md:contents md:ml-4.5 md:border-l md:border-line md:pl-2 ${open ? "" : "md:hidden"}`}>
              {mine.map(row)}
              {!mine.length && <li className="px-2 pb-1 text-sm text-soft max-md:hidden">Empty. Press + or drag an app here.</li>}
            </ul>
          </section>
        );
      })}
      <ul className={`max-md:contents md:min-h-10 ${lit("")}`} {...drop(null)}>{inFolder(repos, folders, null).map(row)}</ul>
    </div>
  );
}
