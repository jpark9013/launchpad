import { say } from "@/ui/toast";
import { type Change, keepPhoto, type Kept, recall, remember, unsentPhotos } from "./local";
import { store } from "./store";

export interface Someone { id: string; name: string; owner: boolean; here: boolean; left: boolean }
interface News { version: number; name: string; rows: Kept[]; more: boolean; refused: { key: string; id: string; why: string }[]; people: Someone[] }
export class Failed extends Error { constructor(message: string, readonly status: number) { super(message); } }

/** Every request to this app's own server. Throws a sentence that can be shown, with status 0 when there's no connection. */
export async function call<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const file = body instanceof Blob, r = await fetch(url, { method, cache: "no-store", signal: AbortSignal.timeout(20_000), ...(body !== undefined && { body: file ? body : JSON.stringify(body), headers: { "content-type": file ? body.type : "application/json" } }) }).catch(() => { throw new Failed("There's no connection right now.", 0); });
  const said = await r.json().catch(() => ({}));
  if (!r.ok) throw new Failed(said.error ?? "That didn't work. Try again in a moment.", r.status);
  return said as T;
}
export const photoUrl = (id: string): string | null => `/api/groups/${store.space}/photos/${id}`;

/**
 * Sends what was done here and fetches what others did, every two seconds while people are at it and less
 * often when nobody is. Stops while the app is out of sight. `heard` gets the group's name and people.
 */
export function startSync(heard: (n: Pick<News, "name" | "people">) => void, ended: (why: Failed) => void) {
  const { space } = store;
  let over = false, busy = false, again = false, since = -1, failed = 0, timer: ReturnType<typeof setTimeout> | undefined, moved = Date.now(), touched = Date.now();

  const photos = async () => {
    for (const p of await unsentPhotos(space)) {
      try { await call("PUT", `/api/groups/${space}/photos/${p.id}`, p.file); } catch (e) {
        if ((e as Failed).status === 0 || (e as Failed).status >= 429) throw e;
        say((e as Error).message);
      }
      await keepPhoto(p.id, space, p.file, true);
    }
  };
  const once = async () => {
    if (over || document.hidden && !store.waiting().length) return;
    if (busy) return void (again = true);
    (busy = true, clearTimeout(timer));
    try {
      if (since < 0) since = await recall(`since:${space}`, 0);
      let more = true;
      while (more && !over) {
        const changes: Change[] = store.waiting().slice(0, 100);
        if (changes.length) await photos();
        const n = await call<News>("POST", `/api/groups/${space}/sync`, { since, changes: changes.map(({ key, id, kind, set, gone, at }) => ({ key, id, kind, set, gone, at })) });
        if (over) return;
        await store.receive(space, n.rows, changes.map((c) => c.key), n.refused.map((r) => r.id));
        if (n.refused.length) say(`That couldn't be saved. ${n.refused[0].why}`);
        if (n.rows.length || changes.length) moved = Date.now();
        if (n.version !== since) await remember(`since:${space}`, (since = n.version));
        (heard(n), (more = n.more || store.waiting().length > 0));
      }
      failed = 0;
      if (!store.status.ready || !store.status.online || store.status.problem) store.tell({ ready: true, online: true, problem: "" });
    } catch (e) {
      const why = e instanceof Failed ? e : new Failed("That didn't work. Try again in a moment.", 500);
      if (why.status === 401 || why.status === 404) return (over = true, ended(why));
      if (!(e instanceof Failed)) console.error(e);
      // One bad moment on a phone isn't worth telling anyone about.
      if (++failed > 1 || !navigator.onLine) store.tell({ online: false, ready: true, problem: why.status ? why.message : "" });
    } finally {
      busy = false;
      if (!over) (clearTimeout(timer), (timer = setTimeout(once, again ? 0 : pause())), (again = false));
    }
  };
  const pause = () => {
    const now = Date.now(), idle = now - Math.max(moved, touched);
    return failed ? Math.min(30_000, 1500 * 2 ** failed) : now - moved < 60_000 ? 2000 : idle < 5 * 60_000 ? 4000 : idle < 30 * 60_000 ? 15_000 : 60_000;
  };
  const back = () => { if (!document.hidden) (touched = Date.now(), void once()); }, online = () => void once(), offline = () => store.tell({ online: false });
  const touch = () => { const long = Date.now() - touched > 60_000; touched = Date.now(); if (long) void once(); };
  store.wake = online;
  document.addEventListener("visibilitychange", back);
  addEventListener("online", online);
  addEventListener("offline", offline);
  addEventListener("pointerdown", touch, { passive: true });
  addEventListener("keydown", touch);
  void once();
  return () => {
    (over = true, clearTimeout(timer));
    document.removeEventListener("visibilitychange", back);
    removeEventListener("online", online);
    removeEventListener("offline", offline);
    removeEventListener("pointerdown", touch);
    removeEventListener("keydown", touch);
  };
}
