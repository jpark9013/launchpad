import { openDB, type DBSchema, type IDBPDatabase } from "idb";

/** One thing as it's kept, on the device and on the server. */
export interface Kept { id: string; kind: string; data: Record<string, unknown>; by: string; at: number; edited: number; gone: boolean; version: number }
/** Something done here that the server may not have yet. */
export interface Change { key: string; id: string; kind: string; set: Record<string, unknown>; gone?: boolean; at: number }

interface Schema extends DBSchema {
  things: { key: [string, string]; value: Kept & { space: string }; indexes: { space: string } };
  unsent: { key: string; value: Change & { space: string }; indexes: { space: string } };
  photos: { key: string; value: { id: string; space: string; file: Blob; sent: boolean } };
  facts: { key: string; value: unknown };
}

let opening: Promise<IDBPDatabase<Schema> | null> | undefined;
/** Null where the browser keeps nothing, such as some private windows. The app then works until it's closed. */
const open = () => (opening ??= openDB<Schema>("app", 1, {
  upgrade(d) {
    d.createObjectStore("things", { keyPath: ["space", "id"] }).createIndex("space", "space");
    d.createObjectStore("unsent", { keyPath: "key" }).createIndex("space", "space");
    d.createObjectStore("photos", { keyPath: "id" });
    d.createObjectStore("facts");
  },
}).then((d) => (void navigator.storage?.persist?.().catch(() => {}), d), () => null));

const facts = new Map<string, unknown>(), photos = new Map<string, { id: string; space: string; file: Blob; sent: boolean }>();

export async function load(space: string) {
  const d = await open();
  return d ? { things: await d.getAllFromIndex("things", "space", space) as Kept[], unsent: ((await d.getAllFromIndex("unsent", "space", space)) as Change[]).sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1)) } : { things: [], unsent: [] };
}
export async function save(space: string, things: Kept[], unsent: Change[] = [], sent: string[] = [], forget: string[] = []) {
  const d = await open();
  if (!d) return;
  const t = d.transaction(["things", "unsent"], "readwrite");
  await Promise.all([...things.map((x) => t.objectStore("things").put({ ...x, space })), ...unsent.map((x) => t.objectStore("unsent").put({ ...x, space })), ...sent.map((k) => t.objectStore("unsent").delete(k)), ...forget.map((id) => t.objectStore("things").delete([space, id])), t.done]);
}
export async function forgetAll() {
  const d = await open();
  (facts.clear(), photos.clear());
  if (d) await Promise.all((["things", "unsent", "photos", "facts"] as const).map((s) => d.clear(s)));
}
/** Small things to remember on this device: which list was open, how the page is sorted. */
export async function remember(name: string, value: unknown) {
  facts.set(name, value);
  await (await open())?.put("facts", value, name);
}
export const recall = async <T,>(name: string, otherwise: T): Promise<T> => ((facts.get(name) ?? (await (await open())?.get("facts", name))) as T | undefined) ?? otherwise;

export async function keepPhoto(id: string, space: string, file: Blob, sent: boolean) {
  photos.set(id, { id, space, file, sent });
  await (await open())?.put("photos", { id, space, file, sent });
}
export const unsentPhotos = async (space: string) => [...((await (await open())?.getAll("photos")) ?? photos.values())].filter((p) => p.space === space && !p.sent);
export const keptPhoto = async (id: string) => photos.get(id) ?? (await (await open())?.get("photos", id));
