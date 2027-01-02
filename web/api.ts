import { useCallback, useEffect, useRef, useState } from "react";
import type { Candidate, Choice, Connections, FreeAi, HostedService, Preview, Priority, Provider, Repo, Route, Run, RunEvent } from "../server/types.ts";

export type LiveRepo = Repo & { busy: boolean; /** Requests that ended part-way. */ unfinished: number };
export type ModelInfo = { id: string; provider: Provider; label: string; efforts: string[] };
export type { Candidate, Choice, Connections, FreeAi, HostedService, Preview, Priority, Repo, Route, Run, RunEvent };

/** Whether this is the one on the internet, not on the person's own computer. */
export const WEB = "web" in document.documentElement.dataset;

/** Asks for the passkey again. The browser shows its own window for it. */
export async function prove() {
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(await api("POST", "/api/gate/options", {}));
  const answer = (await navigator.credentials.get({ publicKey }).catch(() => null)) as PublicKeyCredential | null;
  if (!answer) throw new Error("That needs your passkey, and it wasn't given.");
  await api("POST", "/api/gate/enter", answer.toJSON());
}

export async function api<T>(method: string, url: string, body?: unknown, again = true): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, { method, headers: { "x-launchpad": "1", ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error(WEB ? "Launchpad can't be reached. Check your connection." : "Launchpad isn't running. Open it again to continue.");
  }
  const json = await r.json().catch(() => ({ error: `Request failed (${r.status}).` }));
  if (json.signIn) location.reload(); // to the sign-in page
  if (json.prove && again) return prove().then(() => api<T>(method, url, body, false));
  if (!r.ok) throw new Error(json.error ?? `Request failed (${r.status}).`);
  return json;
}

/** Loads a URL and reloads it on an interval while the window is visible. */
export function usePoll<T>(url: string | null, ms: number, interval?: (data: T) => number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const current = useRef(url);
  current.current = url;
  const reload = useCallback(async () => {
    if (!url) return;
    const request = ++sequence.current;
    try {
      const d = await api<T>("GET", url);
      if (current.current === url && request === sequence.current) (setData(d), setError(""));
    } catch (e) {
      if (current.current === url && request === sequence.current) setError((e as Error).message);
    }
  }, [url]);
  useEffect(() => {
    setData(null);
    void reload();
    return () => { sequence.current++; };
  }, [reload]);
  const delay = data && interval ? interval(data) : ms;
  useEffect(() => {
    if (!url) return;
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    const schedule = () => {
      clearTimeout(timer);
      if (active && !document.hidden) timer = setTimeout(tick, delay);
    };
    const tick = () => void reload().finally(schedule);
    const visibility = () => {
      clearTimeout(timer);
      if (!document.hidden) tick();
    };
    schedule();
    document.addEventListener("visibilitychange", visibility);
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [reload, url, delay]);
  return { data, error, reload };
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, act, setError };
}

export function useRunEvents(id: string, onEnd: () => void) {
  const [events, setEvents] = useState<RunEvent[]>([]);
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    setEvents([]);
    const source = new EventSource(`/api/runs/${id}/events`);
    let queue: RunEvent[] = [];
    let frame = 0;
    source.onmessage = (m) => {
      queue.push(JSON.parse(m.data));
      frame ||= requestAnimationFrame(() => {
        const batch = queue;
        queue = [];
        frame = 0;
        setEvents((old) => [...old, ...batch.filter((e) => e.seq > (old.at(-1)?.seq ?? 0))]);
      });
    };
    source.addEventListener("end", () => (source.close(), end.current()));
    return () => (source.close(), cancelAnimationFrame(frame));
  }, [id]);
  return events;
}

export const ago = (t: number) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  for (const [size, unit] of [[60, "min"], [3600, "h"], [86400, "d"]] as const) {
    const next = unit === "min" ? 3600 : unit === "h" ? 86400 : 86400 * 45;
    if (s < next) return `${Math.floor(s / size)} ${unit} ago`;
  }
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};
export const money = (n: number) => (n === 0 ? "$0" : n < 0.01 ? "<1¢" : n < 1 ? `${Math.round(n * 100)}¢` : `$${n.toFixed(2)}`);
export const minutes = (m: number) => (m < 1 ? `${Math.max(5, Math.round((m * 60) / 5) * 5)}s` : `${Math.round(m)} min`);
export const host = (u: string) => u.replace(/^https?:\/\//, "").replace(/\/$/, "");
