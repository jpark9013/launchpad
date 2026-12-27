import { Bug, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { has, PRESETS } from "../server/presets.ts";
import type { Instruction } from "../server/types.ts";
import { Err } from "./bits.tsx";

const MOST = 20;

/** Separate blocks of standing instructions, each with a name, a switch and who it's for. Saved as you type. */
export function Instructions({ value, save, presets }: { value: Instruction[]; save: (list: Instruction[]) => Promise<unknown>; presets?: boolean }) {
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
  const add = (block: Instruction) => change([...list, block]);
  return (
    <div>
      {list.length > 0 && (
        <ul className="space-y-3" aria-label="Instructions">
          {list.map((i, n) => {
            const name = i.title.trim() || `block ${n + 1}`;
            return (
              <li key={i.id} className="@container rounded-lg border border-line bg-panel">
                <div className="flex flex-wrap items-center gap-1 border-b border-line px-1.5 py-1">
                  <label className="tool cursor-pointer" title={i.on ? "On. Models follow this." : "Off. Models don't see this."}><input type="checkbox" className="size-4 accent-ink" aria-label={`Use ${name}`} checked={i.on} onChange={(e) => edit(i.id, { on: e.target.checked }, 0)} /></label>
                  <input className="min-h-9 min-w-0 flex-1 basis-40 bg-transparent px-1 font-medium placeholder:font-normal placeholder:text-soft" aria-label={`Name of ${name}`} placeholder="Name, such as Style or Data" maxLength={80} value={i.title} onChange={(e) => edit(i.id, { title: e.target.value })} />
                  {/* Where there's no room beside the name, it goes on a line of its own under it. */}
                  <select className="pick @max-md:order-last @max-md:ml-10" aria-label={`Who follows ${name}`} value={i.for ?? ""} onChange={(e) => edit(i.id, { for: (e.target.value || undefined) as Instruction["for"] }, 0)}>
                    <option value="">Every agent</option>
                    <option value="build">Building only</option>
                    <option value="debug">Debugging only</option>
                    {presets && <option value="game">Games only</option>}
                  </select>
                  <button type="button" className="tool" aria-label={`Remove ${name}`} title="Remove" onClick={() => (!i.text.trim() || confirm(`Remove ${name}? Its text is deleted.`)) && change(list.filter((x) => x.id !== i.id), 0)}><Trash2 className="size-4" /></button>
                </div>
                <textarea className={`block field-sizing-content min-h-20 w-full resize-none bg-transparent px-4 py-3 placeholder:text-soft ${i.on ? "" : "text-soft"}`} rows={3} maxLength={10_000} aria-label={`Text of ${name}`} placeholder="What models should always do, or never do" value={i.text} onChange={(e) => edit(i.id, { text: e.target.value })} />
              </li>
            );
          })}
        </ul>
      )}
      <div className={`flex flex-wrap items-center gap-2 ${list.length ? "mt-3" : ""}`}>
        <button type="button" className="btn" disabled={list.length >= MOST} onClick={() => add({ id: crypto.randomUUID().slice(0, 8), title: "", text: "", on: true })}><Plus className="size-4" /> Add instructions</button>
        {!list.some((i) => i.for === "debug") && list.length < MOST && !presets && <button type="button" className="btn" title="Only agents that look into what's broken follow these" onClick={() => add({ id: crypto.randomUUID().slice(0, 8), title: "Debugging", text: "", on: true, for: "debug" })}><Bug className="size-4" /> Add debugging instructions</button>}
        {presets && list.length < MOST && PRESETS.filter((p) => !has(list, p)).map((p) => <button key={p.id} type="button" className="btn" onClick={() => add(p)}>Add "{p.title}"</button>)}
        <span role="status" className="text-soft">{state === "saving" ? "Saving…" : state === "saved" ? "Saved" : ""}</span>
      </div>
      <div className="mt-2 empty:hidden"><Err>{error}</Err></div>
    </div>
  );
}
