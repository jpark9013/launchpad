import { Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Instruction } from "../server/types.ts";
import { Err } from "./bits.tsx";

export const STYLE = `Frontends must not look machine-made:
- Take the palette, type and layout from the app's own subject. No purple or blue gradients, glass effects, glowing blobs or emoji as icons.
- No centered hero over three cards, no pill badge above the headline, no grid of identical rounded boxes. Open on the working tool itself.
- Plain, specific wording. No slogans, no "seamless", "powerful" or "unlock", no invented numbers or testimonials.
- Few type sizes with real contrast between them, generous and uneven spacing, one accent color used sparingly.
- Animation only where it explains a change.`;

const MOST = 20;

/** Separate blocks of standing instructions, each with a name and a switch. Saved as you type. */
export function Instructions({ value, save, style }: { value: Instruction[]; save: (list: Instruction[]) => Promise<unknown>; style?: boolean }) {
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
  const add = (title = "", text = "") => change([...list, { id: crypto.randomUUID().slice(0, 8), title, text, on: true }]);
  return (
    <div>
      {list.length > 0 && (
        <ul className="space-y-3" aria-label="Instructions">
          {list.map((i, n) => {
            const name = i.title.trim() || `block ${n + 1}`;
            return (
              <li key={i.id} className="rounded-lg border border-line bg-panel">
                <div className="flex items-center gap-1 border-b border-line px-1.5 py-1">
                  <label className="tool cursor-pointer" title={i.on ? "On. Models follow this." : "Off. Models don't see this."}><input type="checkbox" className="size-4 accent-ink" aria-label={`Use ${name}`} checked={i.on} onChange={(e) => edit(i.id, { on: e.target.checked }, 0)} /></label>
                  <input className="min-h-9 min-w-0 flex-1 bg-transparent px-1 font-medium placeholder:font-normal placeholder:text-soft" aria-label={`Name of ${name}`} placeholder="Name, such as Style or Data" maxLength={80} value={i.title} onChange={(e) => edit(i.id, { title: e.target.value })} />
                  <button type="button" className="tool" aria-label={`Remove ${name}`} title="Remove" onClick={() => (!i.text.trim() || confirm(`Remove ${name}? Its text is deleted.`)) && change(list.filter((x) => x.id !== i.id), 0)}><Trash2 className="size-4" /></button>
                </div>
                <textarea className={`block field-sizing-content min-h-20 w-full resize-none bg-transparent px-4 py-3 placeholder:text-soft ${i.on ? "" : "text-soft"}`} rows={3} maxLength={10_000} aria-label={`Text of ${name}`} placeholder="What models should always do, or never do" value={i.text} onChange={(e) => edit(i.id, { text: e.target.value })} />
              </li>
            );
          })}
        </ul>
      )}
      <div className={`flex flex-wrap items-center gap-2 ${list.length ? "mt-3" : ""}`}>
        <button type="button" className="btn" disabled={list.length >= MOST} onClick={() => add()}><Plus className="size-4" /> Add instructions</button>
        {style && list.length < MOST && !list.some((i) => i.text.includes(STYLE)) && <button type="button" className="btn" onClick={() => add("No generic AI look", STYLE)}>Add "no generic AI look"</button>}
        <span role="status" className="text-soft">{state === "saving" ? "Saving…" : state === "saved" ? "Saved" : ""}</span>
      </div>
      <div className="mt-2 empty:hidden"><Err>{error}</Err></div>
    </div>
  );
}
