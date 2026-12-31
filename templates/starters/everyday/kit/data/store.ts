import { useSyncExternalStore } from "react";
import { say } from "@/ui/toast";
import { type Data, type Kind, kinds } from "./kinds";
import { type Change, type Kept, load, save } from "./local";

/** A thing as the screens see it: its own fields, and who made it when. */
export type Row<K extends Kind = Kind> = Readonly<Data<K> & { id: string; kind: K; by: string; at: number; edited: number }>;
type Draft = Pick<Change, "id" | "kind" | "set" | "gone">;
interface Step { label: string; back: Draft[]; forth: Draft[] }
export interface Status { /** False until there's something to show. */ ready: boolean; online: boolean; unsent: number; problem: string }

const NEVER: never[] = [];
/** `null` takes a field away, so what's kept never holds one. */
const merge = (data: Record<string, unknown>, set: Record<string, unknown>) => Object.fromEntries(Object.entries({ ...data, ...set }).filter(([, v]) => v !== null && v !== undefined));

/** Holds everything of one space in memory. What's done here shows at once; keeping and sending it comes after. */
class Store {
  space = "";
  me = "me";
  status: Status = { ready: false, online: true, unsent: 0, problem: "" };
  /** Set by data/sync.ts where the app is shared: called when there's something to send. */
  wake: (() => void) | null = null;
  private rows = new Map<string, Kept>();
  private unsent = new Map<string, Change>();
  private lists = new Map<string, readonly Row[]>();
  private heard = new Set<() => void>();
  private steps: Step[] = [];
  private undone: Step[] = [];
  private tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("app");

  constructor() {
    // Another tab of this app did something: show it here too.
    this.tabs?.addEventListener("message", ({ data }: MessageEvent<{ space: string; rows: Kept[]; forget: string[]; unsent: Change[]; sent: string[] }>) => {
      if (data.space !== this.space) return;
      for (const c of data.unsent) this.unsent.set(c.key, c);
      for (const k of data.sent) this.unsent.delete(k);
      this.put(data.rows, data.forget);
      if (data.unsent.length) this.wake?.();
    });
  }

  listen = (f: () => void) => (this.heard.add(f), () => void this.heard.delete(f));
  tell(status: Partial<Status> = {}) {
    this.status = { ...this.status, ...status, unsent: this.wake ? this.unsent.size : 0 };
    for (const f of this.heard) f();
  }

  async open(space: string, me: string) {
    if (space === this.space && me === this.me) return;
    (this.space = space, this.me = me);
    (this.rows.clear(), this.unsent.clear(), this.lists.clear(), (this.steps = []), (this.undone = []));
    this.tell({ ready: false, problem: "" });
    const kept = await load(space);
    if (space !== this.space) return;
    for (const c of kept.unsent) this.unsent.set(c.key, c);
    for (const r of kept.things) if (!this.rows.has(r.id)) this.rows.set(r.id, r);
    this.lists.clear();
    this.tell({ ready: this.status.ready || !this.wake || kept.things.length > 0 });
  }

  all<K extends Kind>(kind: K): readonly Row<K>[] {
    let list = this.lists.get(kind);
    if (!list) this.lists.set(kind, (list = [...this.rows.values()].filter((r) => r.kind === kind && !r.gone).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)).map(shown)));
    return list as unknown as readonly Row<K>[];
  }
  one = (id: string | null | undefined) => (id ? this.rows.get(id) : undefined);

  /** Does several things as one step, so that one undo takes them all back. */
  write(label: string, drafts: Draft[], undoable = true): boolean {
    if (!drafts.length) return false;
    const now = Date.now(), changes: Change[] = [], back: Draft[] = [], rows = new Map<string, Kept>();
    for (const [i, d] of drafts.entries()) {
      const was = rows.get(d.id) ?? this.rows.get(d.id);
      const data = merge(was?.data ?? {}, d.set);
      const right = kinds[d.kind as Kind].safeParse(data);
      if (!right.success) {
        const [{ path, message }] = right.error.issues;
        (console.error(`${d.kind}.${path.join(".")}: ${message}`), say(`That couldn't be saved. ${message}`));
        return false;
      }
      back.unshift(!was || was.gone ? { id: d.id, kind: d.kind, set: {}, gone: true } : { id: d.id, kind: d.kind, set: Object.fromEntries(Object.keys(d.set).map((k) => [k, was.data[k] ?? null])), gone: false });
      rows.set(d.id, { id: d.id, kind: d.kind, data: merge(right.data, {}), by: was?.by ?? this.me, at: was?.at ?? now + i / 1000, edited: now, gone: d.gone ?? was?.gone ?? false, version: was?.version ?? 0 });
      changes.push({ ...d, set: JSON.parse(JSON.stringify(d.set)), key: crypto.randomUUID(), at: now + i / 1000 });
    }
    if (undoable) (this.steps.push({ label, back, forth: drafts.map((d) => ({ ...d, gone: d.gone ?? false })) }), this.steps.splice(0, this.steps.length - 60), (this.undone = []));
    const sending = this.wake ? changes : [];
    for (const c of sending) this.unsent.set(c.key, c);
    const kept = [...rows.values()];
    this.put(kept);
    this.tabs?.postMessage({ space: this.space, rows: kept, forget: [], unsent: sending, sent: [] });
    void save(this.space, kept, sending).catch(() => this.tell({ problem: "This device is out of space, so changes may be lost when you close the app." })).then(() => this.wake?.());
    return true;
  }
  undo() {
    const s = this.steps.pop();
    if (!s) return;
    (this.undone.push(s), this.write("", s.back, false), say(s.label ? `Undone: ${s.label}` : "Undone"));
  }
  redo() {
    const s = this.undone.pop();
    if (s) (this.steps.push(s), this.write("", s.forth, false));
  }

  waiting = () => [...this.unsent.values()].sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
  /** What the server says, with whatever it hasn't heard yet kept on top. */
  async receive(space: string, rows: Kept[], sent: string[], refused: string[] = []) {
    if (space !== this.space) return;
    for (const k of sent) this.unsent.delete(k);
    const mine = Map.groupBy(this.waiting(), (c) => c.id), told = new Set(rows.map((r) => r.id));
    const fresh = rows.map((r) => (mine.get(r.id) ?? []).reduce((n, c) => ({ ...n, data: merge(n.data, c.set), gone: c.gone ?? n.gone }), r));
    // Refused before it ever existed there, so it goes from here too.
    const forget = refused.filter((id) => !told.has(id) && !mine.has(id));
    this.put(fresh, forget);
    this.tabs?.postMessage({ space, rows: fresh, forget, unsent: [], sent });
    await save(space, fresh, [], sent, forget).catch(() => {});
  }
  private put(rows: Kept[], forget: string[] = []) {
    for (const r of rows) (this.rows.set(r.id, r), this.lists.delete(r.kind));
    for (const id of forget) (this.lists.delete(this.rows.get(id)?.kind ?? ""), this.rows.delete(id));
    this.tell();
  }
}
const shown = (r: Kept) => ({ ...r.data, id: r.id, kind: r.kind, by: r.by, at: r.at, edited: r.edited }) as unknown as Row;

export const store = new Store();

/* ---------- What the screens use ---------- */

/** Every thing of a kind, oldest first, always up to date. */
export const useAll = <K extends Kind>(kind: K): readonly Row<K>[] => useSyncExternalStore(store.listen, () => store.all(kind), () => NEVER);
export const useStatus = () => useSyncExternalStore(store.listen, () => store.status, () => store.status);

/** `say` is what the message at the bottom reads, with Undo beside it. Without it nothing is said; undo works either way. */
export function add<K extends Kind>(kind: K, data: Data<K>, saying?: string) {
  const id = crypto.randomUUID();
  if (store.write(saying ?? "", [{ id, kind, set: data }]) && saying) say(saying, { undo: true });
  return id;
}
export function change<K extends Kind>(row: Pick<Row<K>, "id" | "kind">, set: Partial<Data<K>>, saying?: string) {
  if (store.write(saying ?? "", [{ id: row.id, kind: row.kind, set }]) && saying) say(saying, { undo: true });
}
export function remove(rows: Pick<Row, "id" | "kind">[] | Pick<Row, "id" | "kind">, saying: string) {
  if (store.write(saying, [rows].flat().map((r) => ({ id: r.id, kind: r.kind, set: {}, gone: true })))) say(saying, { undo: true });
}
/** Several changes that are one step to whoever does them: moving a column, ticking off everything. */
export function together(saying: string, does: { row?: Pick<Row, "id" | "kind">; kind?: Kind; set?: Record<string, unknown>; gone?: boolean }[]) {
  const drafts = does.map((d) => ({ id: d.row?.id ?? crypto.randomUUID(), kind: d.row?.kind ?? d.kind!, set: d.set ?? {}, ...(d.gone !== undefined && { gone: d.gone }) }));
  if (store.write(saying, drafts) && saying) say(saying, { undo: true });
}
/** Somewhere between two neighbours, for things put in order by hand: `place: between(before?.place, after?.place)`. */
export const between = (a?: number, b?: number) => (a === undefined ? (b ?? 1) - 1 : b === undefined ? a + 1 : (a + b) / 2);
export const inOrder = <T extends { place: number }>(rows: readonly T[]) => [...rows].sort((a, b) => a.place - b.place);
