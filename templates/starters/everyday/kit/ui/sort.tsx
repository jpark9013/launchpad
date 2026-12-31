"use client";

import { DragDropProvider, useDroppable } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import { CollisionPriority } from "@dnd-kit/abstract";
import { GripVertical } from "lucide-react";
import { type ReactNode, useState } from "react";
import { move } from "@dnd-kit/helpers";
import { between } from "@/data/store";

interface Thing { id: string; place: number }
/** What to press to pick a row up. A finger anywhere else on the row still scrolls. */
export type Grip = ReactNode;

/**
 * Things put in order by hand, in one list or moved between several: sections, columns, days. Works with
 * a finger, a mouse and the keyboard. `onMove` gives the new `place`, and the list it ended up in. Draw
 * what `children` is given rather than your own lists: it's the order as it stands while something is held.
 */
export function Sorting<T extends Thing>({ lists, onMove, children }: { /** By list id, each already in order. */ lists: Record<string, readonly T[]>; onMove: (thing: T, to: { list: string; place: number }) => void; children: (lists: Record<string, readonly T[]>) => ReactNode }) {
  const [held, setHeld] = useState<Record<string, string[]> | null>(null);
  const all = new Map(Object.values(lists).flat().map((t) => [t.id, t]));
  const ids = () => Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v.map((t) => t.id)]));
  const now = held ? Object.fromEntries(Object.entries(held).map(([k, v]) => [k, v.flatMap((id) => all.get(id) ?? [])])) : lists;
  return (
    <DragDropProvider
      onDragStart={() => setHeld(ids())}
      onDragOver={(e) => setHeld((h) => move(h ?? ids(), e))}
      onDragEnd={(e) => {
        const id = String(e.operation.source?.id), end = held && !e.canceled && isSortable(e.operation.source) ? move(held, e) : null;
        setHeld(null);
        const at = end && Object.entries(end).find(([, v]) => v.includes(id)), thing = all.get(id);
        if (!at || !thing) return;
        const [list, order] = at, i = order.indexOf(id), was = Object.entries(lists).find(([, v]) => v.some((t) => t.id === id))!;
        if (was[0] === list && was[1].findIndex((t) => t.id === id) === i) return;
        onMove(thing, { list, place: between(all.get(order[i - 1])?.place, all.get(order[i + 1])?.place) });
      }}
    >
      {children(now)}
    </DragDropProvider>
  );
}
/** One place things can be dropped, also while it's empty. */
export function Drop({ list, className = "", children }: { list: string; className?: string; children: ReactNode }) {
  const { ref, isDropTarget } = useDroppable({ id: list, type: "list", accept: "thing", collisionPriority: CollisionPriority.Low });
  return <ul ref={ref} data-over={isDropTarget || undefined} className={className}>{children}</ul>;
}
/** One row. Without `grip` in what it draws, it's picked up anywhere on it after holding for a moment. */
export function Sorted({ id, index, list, className = "", children }: { id: string; index: number; list: string; className?: string; children: (grip: Grip) => ReactNode }) {
  const { ref, handleRef, isDragging } = useSortable({ id, index, group: list, type: "thing", accept: "thing" });
  return <li ref={ref} data-held={isDragging || undefined} className={`data-held:z-10 data-held:opacity-90 data-held:shadow-xl ${className}`}>{children(<button ref={handleRef} type="button" aria-label="Move" className="grid h-11 w-8 shrink-0 cursor-grab touch-none place-items-center text-soft/60 hover:text-ink"><GripVertical className="size-5" aria-hidden /></button>)}</li>;
}
