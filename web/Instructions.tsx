import { Bug, ChevronDown, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { has, PRESETS } from "../server/presets.ts";
import type { Instruction } from "../server/types.ts";
import { Err } from "./bits.tsx";

const MOST = 20;

/** Separate blocks of standing instructions, each with a name, a switch and who it's for. Saved as you type. */
export function Instructions({ value, save, presets }: { value: Instruction[]; save: (list: Instruction[]) => Promise<unknown>; presets?: boolean }) {
  const [open, setOpen] = useState("");
  const [query, setQuery] = useState("");
  const [list, setList] = useState(value);
  const [state, setState] = useState<"" | "saving" | "saved">("");
  const [error, setError] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const waiting = useRef<Instruction[] | null>(null);
  const turn = useRef<Promise<unknown>>(Promise.resolve());

  const send = () => {
    clearTimeout(timer.current);
    const next = waiting.current;
    if (!next) return;
    waiting.current = null;
    // One after the other, so an older text never lands on top of a newer one.
    turn.current = turn.current.then(() => save(next.filter((i) => i.text.trim()))).then(() => (setError(""), setState(waiting.current ? "saving" : "saved")), (e: Error) => (setError(e.message), setState("")));
  };
  const change = (next: Instruction[], wait = 700) => {
    setList(next);
    setState("saving");
    waiting.current = next;
    clearTimeout(timer.current);
    timer.current = setTimeout(send, wait);
  };
  // Leaving the screen mustn't lose the last words.
  useEffect(() => () => send(), []);

  const edit = (id: string, patch: Partial<Instruction>, wait?: number) => change(list.map((i) => (i.id === id ? { ...i, ...patch } : i)), wait);
  const add = (block: Instruction) => {
    setOpen(block.id);
    setQuery("");
    change([...list, block]);
  };
  const found = list.filter((i) => i.id === open || [i.title, i.text, i.for].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="@container">
      {(list.length > 3 || query) && <div className="mb-3 flex items-center gap-3">
        <input className="field min-w-0 flex-1" type="search" placeholder="Find instructions" aria-label="Find instructions" value={query} onChange={(e) => { setOpen(""); setQuery(e.target.value); }} />
        <span className="text-sm text-soft">{list.filter((i) => i.on).length} of {list.length} on</span>
      </div>}
      {query && !found.length && <p className="text-soft">No matching instructions.</p>}
      {found.length > 0 && (
        <ul className="grid items-start gap-1.5 @5xl:grid-cols-2 @5xl:gap-x-4" aria-label="Instructions">
          {found.map((i) => {
            const n = list.indexOf(i);
            const expanded = i.id === open;
            const name = i.title.trim() || `block ${n + 1}`;
            return (
              <li key={i.id} className="@container min-w-0 rounded-lg border border-line bg-panel">
                <div className="flex items-center gap-1 px-1.5 py-1">
                  <label className="tool cursor-pointer" title={i.on ? "On. Models follow this." : "Off. Models don't see this."}><input type="checkbox" className="size-4 accent-ink" aria-label={`Use ${name}`} checked={i.on} onChange={(e) => edit(i.id, { on: e.target.checked }, 0)} /></label>
                  <button type="button" className="flex min-h-10 min-w-0 flex-1 items-center gap-2 pr-2 text-left" aria-expanded={expanded} onClick={() => setOpen(expanded ? "" : i.id)}>
                    <span className={`min-w-0 flex-1 truncate font-medium ${i.on ? "" : "text-soft"}`}>{name}</span>
                    <span className="text-xs text-soft">{i.for ? { build: "Build", debug: "Debug", game: "Games" }[i.for] : "All"}</span>
                    <ChevronDown className={`size-4 shrink-0 ${expanded ? "rotate-180" : ""}`} />
                  </button>
                </div>
                {expanded && <div className="border-t border-line p-3">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <input className="field min-w-0 flex-1 basis-40 bg-transparent px-1 font-medium placeholder:font-normal placeholder:text-soft" aria-label={`Name of ${name}`} placeholder="Name, such as Style or Data" maxLength={80} value={i.title} onChange={(e) => edit(i.id, { title: e.target.value })} />
                    {/* Where there's no room beside the name, it goes on a line of its own under it. */}
                    <select className="pick @max-md:order-last @max-md:w-full" aria-label={`Who follows ${name}`} value={i.for ?? ""} onChange={(e) => edit(i.id, { for: (e.target.value || undefined) as Instruction["for"] }, 0)}>
                      <option value="">Every agent</option>
                      <option value="build">Building only</option>
                      <option value="debug">Debugging only</option>
                      {presets && <option value="game">Games only</option>}
                    </select>
                    <button type="button" className="tool" aria-label={`Remove ${name}`} title="Remove" onClick={() => (!i.text.trim() || confirm(`Remove ${name}? Its text is deleted.`)) && change(list.filter((x) => x.id !== i.id), 0)}><Trash2 className="size-4" /></button>
                  </div>
                  <textarea className={`field min-h-32 max-h-80 resize-y field-sizing-content placeholder:text-soft ${i.on ? "" : "text-soft"}`} rows={3} maxLength={10_000} aria-label={`Text of ${name}`} placeholder="What models should always do, or never do" value={i.text} onChange={(e) => edit(i.id, { text: e.target.value })} />
                </div>}
              </li>
            );
          })}
        </ul>
      )}
      <div className={`@container ${list.length ? "mt-3" : ""}`}><div className="actions">
        <button type="button" className="btn" disabled={list.length >= MOST} onClick={() => add({ id: crypto.randomUUID().slice(0, 8), title: "", text: "", on: true })}><Plus className="size-4" /> Add instructions</button>
        {!list.some((i) => i.for === "debug") && list.length < MOST && !presets && <button type="button" className="btn whitespace-normal" title="Only agents that look into what's broken follow these" onClick={() => add({ id: crypto.randomUUID().slice(0, 8), title: "Debugging", text: "", on: true, for: "debug" })}><Bug className="size-4" /> Add debugging instructions</button>}
        {presets && list.length < MOST && PRESETS.some((p) => !has(list, p)) && <details className="group"><summary className="btn-link list-none">Add a preset <ChevronDown className="size-4 group-open:rotate-180" /></summary><div className="flex flex-wrap gap-2">{PRESETS.filter((p) => !has(list, p)).map((p) => <button key={p.id} type="button" className="btn" onClick={() => add(p)}>Add "{p.title}"</button>)}</div></details>}
        <span role="status" className="text-soft">{state === "saving" ? "Saving…" : state === "saved" ? "Saved" : ""}</span>
      </div></div>
      <div className="mt-2 empty:hidden"><Err>{error}</Err></div>
    </div>
  );
}
