"use client";

import { ChevronDown, FolderPlus, ListChecks, Pencil, Plus, Search as Glass, Trash2 } from "lucide-react";
import { type FormEvent, useMemo, useRef, useState } from "react";
import { add, between, change, inOrder, remove, type Row, together, useAll } from "@/data/store";
import { Avatar, Empty, Photo } from "@/ui/bits";
import { Button, IconButton, Search, Tick } from "@/ui/controls";
import { Shell } from "@/ui/shell";
import { Menu } from "@/ui/sheet";
import { Drop, Sorted, Sorting } from "@/ui/sort";
import { ItemSheet } from "./item";
import { SectionSheet } from "./section";
import { People, usePeople } from "./session";

type Item = Row<"item">;
const LOOSE = "loose";
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The sample: one list in sections. It's here to be turned into the app that was asked for. */
export function Home() {
  const items = useAll("item"), sections = inOrder(useAll("section")), { people } = usePeople();
  const [open, setOpen] = useState<string | null>(null), [naming, setNaming] = useState<Row<"section"> | "new" | null>(null);
  const [words, setWords] = useState(""), [finding, setFinding] = useState(false), [seeDone, setSeeDone] = useState(false);
  const known = new Set(sections.map((s) => s.id));
  const todo = inOrder(items.filter((i) => !i.done && (!words || `${i.title} ${i.note ?? ""}`.toLowerCase().includes(words.trim().toLowerCase()))));
  const done = items.filter((i) => i.done).sort((a, b) => b.edited - a.edited);
  const lists: Record<string, Item[]> = Object.fromEntries([LOOSE, ...sections.map((s) => s.id)].map((id) => [id, todo.filter((i) => (i.section && known.has(i.section) ? i.section : LOOSE) === id)]));
  const row = (i: Item, index: number, list: string) => (
    <Sorted key={i.id} id={i.id} index={index} list={list} className="arrive flex items-center border-line bg-surface not-last:border-b">
      {(grip) => (
        <>
          <Tick label={i.title} on={false} onChange={() => change(i, { done: true }, `${i.title} ticked off`)} />
          <button className="flex min-h-(--row) min-w-0 flex-1 items-center gap-3 py-2 text-left" onClick={() => setOpen(i.id)}>
            <span className="min-w-0 flex-1"><span className="block font-medium [overflow-wrap:anywhere]">{i.title}</span>{i.note && <span className="block truncate text-sm text-soft">{i.note}</span>}</span>
            {i.photo && <Photo id={i.photo} alt="" className="size-10 shrink-0 rounded-(--radius-s)" />}
            {people.filter((p) => p.id === i.who).map((p) => <Avatar key={p.id} {...p} size={26} />)}
          </button>
          {words ? <span className="w-3" /> : grip}
        </>
      )}
    </Sorted>
  );
  return (
    <Shell title="__APP_NAME__" sub={todo.length ? `${todo.length} to go` : undefined}
      side={<>{items.length > 7 && <IconButton label="Search" aria-pressed={finding} onClick={() => (setFinding(!finding), setWords(""))}><Glass /></IconButton>}<People /></>}
      below={<AddBar items={items} sections={sections} />}
    >
      {finding && <div className="pb-3"><Search value={words} onChange={setWords} label="Search this list" /></div>}
      {!items.length && !sections.length ? (
        <Empty icon={<ListChecks />} title="Nothing on the list">Write the first thing below. Things you've added before are suggested as you type.</Empty>
      ) : (
        <Sorting lists={lists} onMove={(i, to) => change(i, { place: to.place, section: to.list === LOOSE ? null : to.list })}>
          {(now) => (
            <div className="space-y-6">
              {(now[LOOSE].length > 0 || !sections.length) && !words && !now[LOOSE].length ? <p className="py-8 text-center text-soft">All done.</p> : now[LOOSE].length > 0 && <Drop list={LOOSE} className="box overflow-hidden">{now[LOOSE].map((i, n) => row(i, n, LOOSE))}</Drop>}
              {sections.map((s) => (!words || now[s.id].length > 0) && (
                <section key={s.id} aria-label={s.name}>
                  <div className="flex items-center pl-1"><h2 className="flex-1 truncate text-lg">{s.name} <span className="font-sans text-sm font-normal tracking-normal text-soft">{now[s.id].length || ""}</span></h2>
                    <Menu label={`${s.name}: more`} items={[{ text: "Rename", icon: <Pencil />, does: () => setNaming(s) }, { text: "Remove section", icon: <Trash2 />, bad: true, does: () => together(`${s.name} removed`, [{ row: s, gone: true }, ...items.filter((i) => i.section === s.id).map((i) => ({ row: i, set: { section: null } }))]) }]} />
                  </div>
                  <Drop list={s.id} className="box overflow-hidden data-over:outline-2 data-over:outline-accent">{now[s.id].map((i, n) => row(i, n, s.id))}{!now[s.id].length && <li className="px-4 py-3.5 text-sm text-soft">Nothing here. Drag something in.</li>}</Drop>
                </section>
              ))}
              {words && !todo.length && <p className="py-6 text-center text-soft">Nothing matches “{words}”.</p>}
              {!words && <Button look="plain" className="-ml-2 text-soft" onClick={() => setNaming("new")}><FolderPlus className="size-4.5" aria-hidden />Add a section</Button>}
              {!words && done.length > 0 && (
                <section aria-label="Done">
                  <div className="flex items-center"><button aria-expanded={seeDone} className="flex min-h-11 flex-1 items-center gap-2 pl-1 text-left font-semibold text-soft" onClick={() => setSeeDone(!seeDone)}><ChevronDown className={`size-5 transition-transform ${seeDone ? "" : "-rotate-90"}`} aria-hidden />Done ({done.length})</button>
                    {seeDone && <Button look="plain" onClick={() => remove(done, `${done.length} cleared`)}>Clear</Button>}
                  </div>
                  {seeDone && <ul>{done.slice(0, 100).map((i) => <li key={i.id} className="flex items-center"><Tick label={i.title} on onChange={() => change(i, { done: false })} /><button className="min-h-12 min-w-0 flex-1 truncate text-left text-soft line-through" onClick={() => setOpen(i.id)}>{i.title}</button></li>)}</ul>}
                </section>
              )}
            </div>
          )}
        </Sorting>
      )}
      <ItemSheet item={items.find((i) => i.id === open)} sections={sections} close={() => setOpen(null)} />
      <SectionSheet of={naming} last={sections.at(-1)?.place} close={() => setNaming(null)} />
    </Shell>
  );
}

/** Adding takes one line and Enter. What was on the list before is offered again, back in its section. */
function AddBar({ items, sections }: { items: readonly Item[]; sections: readonly Row<"section">[] }) {
  const [text, setText] = useState(""), field = useRef<HTMLInputElement>(null);
  const typed = text.trim(), ideas = useMemo(() => (typed ? items.filter((i) => i.done && i.title.toLowerCase().includes(typed.toLowerCase()) && !same(i.title, typed)).slice(-3) : []), [items, typed]);
  const put = (title: string) => {
    const was = items.find((i) => same(i.title, title));
    if (was?.done) change(was, { done: false, place: between(Math.max(0, ...items.map((i) => i.place))) }, `${was.title} is back on the list`);
    else add("item", { title, done: false, place: between(Math.max(0, ...items.map((i) => i.place))) });
    (setText(""), field.current?.focus());
  };
  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); if (typed) put(typed); }}>
      {ideas.length > 0 && <div className="mb-2 flex gap-2 overflow-x-auto [scrollbar-width:none]">{ideas.map((i) => <button key={i.id} type="button" onClick={() => put(i.title)} className="pressable min-h-10 shrink-0 rounded-full border border-line bg-raised px-3.5 font-medium shadow-sm">{i.title}{i.section && <span className="font-normal text-soft"> {sections.find((s) => s.id === i.section)?.name}</span>}</button>)}</div>}
      <div className="flex items-center gap-1 rounded-full border border-line bg-raised p-1.5 pl-5 shadow-lg focus-within:border-accent">
        <input ref={field} aria-label="Add something" placeholder="Add something" value={text} maxLength={200} enterKeyHint="done" autoComplete="off" onChange={(e) => setText(e.target.value)} className="min-h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-soft" />
        <IconButton type="submit" label="Add" disabled={!typed} className="bg-accent text-on-accent enabled:hover:!bg-accent"><Plus /></IconButton>
      </div>
    </form>
  );
}
