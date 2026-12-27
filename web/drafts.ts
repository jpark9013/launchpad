import type { Attached } from "../server/types.ts";

/** What's written but not sent, by the box it was written in. Lives in localStorage, so it outlasts the screen and a reload. */
export interface Kept { text: string; files: Attached[]; picks: Record<string, string> }
type Entry = [string, Kept];

const KEY = "launchpad-drafts";
const MOST = 50;
const NONE: Kept = { text: "", files: [], picks: {} };
export const chatKey = (repoId: string, thread?: string) => `repo:${repoId}${thread ? ":" + thread : ""}`;
export const hasDraft = (id: string) => all().some(([k, d]) => (k === chatKey(id) || k.startsWith(chatKey(id) + ":")) && (d.text.trim() || d.files.length));

/** A slow response must never erase what was typed or attached after Send. */
export function sent(key: string, text: string, files: Attached[]) {
  if (text.trim()) remember(text.trim());
  change(key, (d) => ({ ...d, text: d.text === text ? "" : d.text, files: d.files.filter((f) => !files.some((old) => f.id === old.id)) }));
}

// What was read last, so the same text always gives the same objects. While storage refuses a write, this is the only copy.
let raw: string | null = null;
let list: Entry[] = [];
let refused = false;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((f) => f());

const strings = (o: unknown, ...names: string[]) => names.every((n) => typeof (o as Record<string, unknown> | null)?.[n] === "string");
function parse(text: string | null): Entry[] {
  try {
    const all: unknown = JSON.parse(text ?? "[]");
    if (!Array.isArray(all)) return [];
    return all.flatMap((e): Entry[] => {
      if (!Array.isArray(e) || typeof e[0] !== "string" || !strings(e[1], "text")) return [];
      const { text, files, picks } = e[1];
      return [[e[0], { text, files: Array.isArray(files) ? files.filter((f) => strings(f, "id", "name", "type")) : [], picks: Object.fromEntries(Object.entries(picks ?? {}).filter((p): p is [string, string] => typeof p[1] === "string")) }]];
    });
  } catch {
    return [];
  }
}
/** Oldest first. */
function all(): Entry[] {
  if (refused) return list;
  try {
    const now = localStorage.getItem(KEY);
    if (now !== raw) (list = parse(now)), (raw = now);
  } catch {
    // blocked: what's in memory has to do
  }
  return list;
}

export const read = (key: string): Kept => all().find(([k]) => k === key)?.[1] ?? NONE;

/** Written on every change. A draft with nothing in it isn't kept. */
export function change(key: string, to: (now: Kept) => Kept) {
  const next = to(read(key));
  const rest = all().filter(([k]) => k !== key);
  list = (next.text || next.files.length ? [...rest, [key, next] satisfies Entry] : rest).slice(-MOST);
  try {
    const text = JSON.stringify(list);
    localStorage.setItem(KEY, text);
    raw = text;
    refused = false;
  } catch {
    refused = true;
  }
  tell();
}

/** Calls back after any change, also one made in another window. */
export function watch(f: () => void) {
  listeners.add(f);
  window.addEventListener("storage", f);
  return () => (listeners.delete(f), window.removeEventListener("storage", f));
}

/** Uploads on their way to a draft. They carry on after the person has left its screen. */
const coming = new Map<string, number>();
export const uploads = (key: string) => coming.get(key) ?? 0;
export function uploading(key: string, more: number) {
  coming.set(key, uploads(key) + more);
  tell();
}

/* ---------- Sent before, for the up arrow ---------- */

const SENT = "launchpad-prompts";
export const sentBefore = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(SENT) ?? "[]");
  } catch {
    return [];
  }
};
export function remember(text: string) {
  try {
    localStorage.setItem(SENT, JSON.stringify([text, ...sentBefore().filter((t) => t !== text)].slice(0, 50)));
  } catch {
    // full or blocked: it was sent all the same
  }
}
