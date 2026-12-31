"use client";

import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { change, remove, type Row } from "@/data/store";
import { PhotoField, when } from "@/ui/bits";
import { Field, IconButton, Input, Select, TextArea } from "@/ui/controls";
import { Sheet } from "@/ui/sheet";
import { usePeople } from "./session";

/** Everything about one thing. Changes are kept as they're made, so there's no button to forget. */
export function ItemSheet({ item, sections, close }: { item?: Row<"item">; sections: readonly Row<"section">[]; close: () => void }) {
  const [last, setLast] = useState(item); // still drawn while the sheet slides away
  useEffect(() => { if (item) setLast(item); }, [item]);
  const i = item ?? last, { people, me } = usePeople();
  return (
    <Sheet open={Boolean(item)} close={close} title={i?.title ?? ""} actions={i && <IconButton label="Delete" onClick={() => (close(), remove(i, `${i.title} deleted`))}><Trash2 /></IconButton>}>
      {i && (
        <div key={i.id} className="space-y-5">
          <Late label="Name" value={i.title} needed="Give it a name." max={200} onKeep={(title) => change(i, { title })} />
          <Late label="Note" long value={i.note ?? ""} max={5000} onKeep={(note) => change(i, { note: note || null })} />
          {sections.length > 0 && <Field label="Section">{(p) => <Select {...p} value={i.section ?? ""} onChange={(e) => change(i, { section: e.target.value || null })}><option value="">None</option>{sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}</Field>}
          {people.length > 1 && <Field label="Who does it">{(p) => <Select {...p} value={i.who ?? ""} onChange={(e) => change(i, { who: e.target.value || null })}><option value="">Anyone</option>{people.map((x) => <option key={x.id} value={x.id}>{x.id === me ? "Me" : x.name}</option>)}</Select>}</Field>}
          <PhotoField value={i.photo} onChange={(photo) => change(i, { photo })} alt={i.title} />
          <p className="text-sm text-soft">Added {when(i.at)}{people.length > 1 && people.some((p) => p.id === i.by) ? ` by ${i.by === me ? "you" : people.find((p) => p.id === i.by)!.name}` : ""}</p>
        </div>
      )}
    </Sheet>
  );
}

/** A field that keeps what's typed after a short pause and when it's left, rather than at every letter. */
export function Late({ label, value, long, needed, max, onKeep }: { label: string; value: string; long?: boolean; needed?: string; max: number; onKeep: (v: string) => void }) {
  const [text, setText] = useState<string | null>(null), now = text ?? value, wrong = needed && !now.trim() ? needed : undefined;
  const keep = () => { if (text !== null && !wrong && text.trim() !== value) onKeep(text.trim()); };
  useEffect(() => { if (text === null) return; const t = setTimeout(keep, 700); return () => clearTimeout(t); });
  const rest = { value: now, maxLength: max, onBlur: () => (keep(), wrong || setText(null)) };
  return <Field label={label} wrong={wrong}>{(p) => (long ? <TextArea {...p} {...rest} onChange={(e) => setText(e.target.value)} /> : <Input {...p} {...rest} onChange={(e) => setText(e.target.value)} />)}</Field>;
}
