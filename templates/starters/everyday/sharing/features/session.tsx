"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { forgetAll, recall, remember } from "@/data/local";
import { store, useStatus } from "@/data/store";
import { call, type Someone, startSync } from "@/data/sync";
import { signOut } from "@/lib/auth-client";
import { Waiting } from "@/ui/bits";
import { Button } from "@/ui/controls";
import { ask } from "@/ui/sheet";
import { say } from "@/ui/toast";
import { Welcome } from "./welcome";

export { People } from "./people";
export interface Person { id: string; name: string; here?: boolean }
export interface Group { id: string; name: string; role: "owner" | "member"; invite: string }
interface Who { me: { id: string; name: string; guest: boolean }; groups: Group[]; /** Whether this app can send email. */ mail?: boolean }
interface Now extends Who { group: Group; people: Someone[]; open: (id: string) => void; reload: () => Promise<void>; leave: () => Promise<void> }

const Context = createContext<Now | null>(null);
export const useSession = () => useContext(Context)!;
/** Who's here: `me` is an id, `people` everyone in the group now. `nameOf` also knows those who left. */
export const usePeople = () => {
  const { me, people } = useSession();
  return { me: me.id, people: people.filter((p) => !p.left), nameOf: (id: string) => (id === me.id ? "You" : (people.find((p) => p.id === id)?.name ?? "Someone")) };
};

/** Finds out who this is and opens their group: from what this device remembers first, so it also works without a connection. */
export function Session({ children }: { children: ReactNode }) {
  const [who, setWho] = useState<Who | null>(null), [at, setAt] = useState(""), [people, setPeople] = useState<Someone[]>([]), [out, setOut] = useState(false), [problem, setProblem] = useState("");
  const { ready } = useStatus();

  const reload = useCallback(async () => {
    const known = await recall<Who | null>("who", null);
    try {
      const now = await call<Who | { me: null }>("GET", "/api/groups");
      if (!now.me) return setOut(true);
      // Someone else on this device: nothing of the last person's stays.
      if (known && known.me.id !== now.me.id) (await forgetAll(), navigator.serviceWorker?.controller?.postMessage("forget"));
      (await remember("who", now), setWho(now), setOut(false), setProblem(""));
    } catch (e) {
      if (known) setWho((w) => w ?? known);
      else setProblem((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void Promise.all([recall<Who | null>("who", null), recall("open", "")]).then(([w, last]) => {
      // A notification opens the group it's about.
      const about = new URLSearchParams(location.search).get("in");
      if (about) (history.replaceState(null, "", location.pathname + location.hash), void remember("open", about));
      (w && setWho((x) => x ?? w), setAt(about ?? last));
    });
    void reload();
  }, [reload]);

  const group = who?.groups.find((g) => g.id === at) ?? who?.groups[0], id = group?.id, me = who?.me.id;
  useEffect(() => {
    if (!id || !me || out) return;
    let stop: (() => void) | undefined, gone = false;
    store.wake = () => {};
    void recall<Someone[]>(`people:${id}`, []).then((p) => !gone && setPeople(p));
    void store.open(id, me).then(() => {
      if (gone) return;
      stop = startSync((n) => {
        setPeople((p) => (JSON.stringify(p) === JSON.stringify(n.people) ? p : (void remember(`people:${id}`, n.people), n.people)));
        setWho((w) => (w && w.groups.some((g) => g.id === id && g.name !== n.name) ? { ...w, groups: w.groups.map((g) => (g.id === id ? { ...g, name: n.name } : g)) } : w));
      }, (why) => { if (why.status === 401) setOut(true); else (say(why.message), void remember("who", null).then(reload)); });
    });
    return () => { (gone = true, stop?.()); };
  }, [id, me, out, reload]);

  const open = useCallback((next: string) => { (setAt(next), void remember("open", next)); }, []);
  const leave = useCallback(async () => {
    if (store.status.unsent && !(await ask("Sign out without sending?", "Sign out", "Some changes haven't been sent yet, and would be lost."))) return;
    // The next person on this device shouldn't get their notifications.
    const has = await navigator.serviceWorker?.getRegistration().then((r) => r?.pushManager?.getSubscription()).catch(() => null);
    if (has && who?.groups[0]) await call("DELETE", `/api/groups/${who.groups[0].id}/alerts`, { endpoint: has.endpoint }).then(() => has.unsubscribe(), () => {});
    const { error } = await signOut();
    if (error) return say("Signing out didn't work. Check your connection and try again.");
    (await forgetAll(), navigator.serviceWorker?.controller?.postMessage("forget"), location.replace("/"));
  }, [who]);
  const now = useMemo(() => (who && group ? { ...who, group, people: people.some((p) => p.id === who.me.id) ? people : [{ id: who.me.id, name: who.me.name, owner: group.role === "owner", here: true, left: false }], open, reload, leave } : null), [who, group, people, open, reload, leave]);

  if (out) return <Welcome />;
  if (who && !group) return <Welcome nothing name={who.me.name} guest={who.me.guest} />;
  if (!now || !ready) return <main className="mx-auto max-w-2xl px-4 pt-20">{problem ? <div className="py-10 text-center"><p className="mb-4">{problem}</p><Button onClick={() => void reload()}>Try again</Button></div> : <Waiting />}</main>;
  return <Context value={now}>{children}</Context>;
}
