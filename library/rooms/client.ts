"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { FromServer, Person, Why } from "./hub.ts";
export type { Person } from "./hub.ts";

/** `lost`: the connection dropped and it's trying again. `elsewhere`: this person opened the room in another window. `full`, `refused` (the app said no) and `failed` are final until join() again. */
export type Standing = "joining" | "in" | "lost" | "full" | "elsewhere" | "refused" | "failed" | "left";
export interface Now { standing: Standing; me: string; host: string; people: Person[]; kept: Readonly<Record<string, unknown>>; /** Why it was refused, in the app's own words. */ reason: string }
/** Asks the app's own route for pass(). Throw a Refused with the reason if this person can't come in. */
export type GetPass = () => Promise<{ url: string | null; ticket: string }>;
export class Refused extends Error {}
interface Wire { send: (text: string) => void; close: () => void; /** Bytes that are still waiting to go. */ waiting: () => number }

const EMPTY: Now = { standing: "joining", me: "", host: "", people: [], kept: {}, reason: "" };

/** A place in a room. It comes back by itself after a dropped connection, and keeps its seat for a few seconds meanwhile. */
export class Room {
  now: Now = EMPTY;
  private wire: Wire | null = null;
  private tries = 0;
  private over = false;
  private again?: ReturnType<typeof setTimeout>;
  private beat?: ReturnType<typeof setInterval>;
  private heard = 0;
  private ahead = 0;
  private quickest = Infinity;
  private watchers = new Set<() => void>();
  private listeners = new Set<(what: any, from: string) => void>();
  private shows: unknown = null;
  private readonly getPass: GetPass;
  constructor(getPass: GetPass) {
    this.getPass = getPass;
    void this.enter();
  }

  /** To everyone else, to one person's id, or to "host". For things that happen often: it's gone if nobody was there to hear it. */
  say(what: unknown, to?: string) { this.put({ do: "say", what, to }); }
  /** Hears what others say(). Gives back how to stop. */
  hear(fn: (what: any, from: string) => void) { this.listeners.add(fn); return () => void this.listeners.delete(fn); }
  /** Something the room remembers for whoever comes later or comes back: the score, the map's seed, whose turn it is. Null forgets it. Only the host may, unless the pass says "all". */
  keep(key: string, value: unknown) {
    if (this.now.standing !== "in") return;
    this.put({ do: "keep", key, value });
    this.set({ kept: this.changed(key, value) });
  }
  /** What the others see about this person: a colour, ready or not, typing. Not for positions, which go through say(). */
  show(shows: unknown) {
    this.shows = shows;
    this.put({ do: "show", shows });
    this.set({ people: this.now.people.map((p) => (p.id === this.now.me ? { ...p, shows } : p)) });
  }
  get hosting() { return this.now.standing === "in" && this.now.host === this.now.me; }
  /** A clock that's the same for everyone in the room, for starting together and for who was first. */
  time() { return Date.now() + this.ahead; }
  /** How long a message takes to the room and back, in milliseconds. */
  lag = 0;
  leave() {
    if (this.over) return;
    this.put({ do: "leave" });
    this.end("left");
  }
  watch = (fn: () => void) => { this.watchers.add(fn); return () => void this.watchers.delete(fn); };

  private set(change: Partial<Now>) { this.now = { ...this.now, ...change }; for (const fn of this.watchers) fn(); }
  private changed(key: string, value: unknown) { const { [key]: _, ...rest } = this.now.kept; return value === null || value === undefined ? rest : { ...rest, [key]: value }; }
  private put(m: object) {
    // On a line that can't keep up, a game's next message makes up for one that's left out.
    if (this.wire && this.now.standing === "in" && !((m as { do: string }).do === "say" && this.wire.waiting() > 200_000)) this.wire.send(JSON.stringify(m));
  }
  private end(standing: Standing, reason = "") {
    this.over = true;
    (clearTimeout(this.again), clearInterval(this.beat));
    const { wire } = this;
    this.wire = null;
    // Leaves what was just sent time to go.
    if (wire) setTimeout(wire.close, 200);
    this.set({ standing, reason, people: [], host: "" });
  }
  private dropped(wire: Wire | null) {
    if (this.over || wire !== this.wire) return;
    (clearInterval(this.beat), (this.wire = null));
    wire?.close();
    if (++this.tries > 12) return this.end("failed");
    if (this.now.me) this.set({ standing: "lost" });
    this.again = setTimeout(() => void this.enter(), Math.min(8000, 300 * 1.6 ** this.tries) * (0.6 + Math.random() * 0.8));
  }
  private async enter() {
    let got: Awaited<ReturnType<GetPass>>;
    try { got = await this.getPass(); } catch (e) { return e instanceof Refused ? this.end("refused", e.message) : this.dropped(this.wire); }
    if (this.over) return;
    const wire: Wire = (got.url ? socket : local)(got.url ?? "/api/rooms", got.ticket, (m) => this.wire === wire && this.take(m), () => this.dropped(wire));
    this.wire = wire;
    this.heard = Date.now();
    // A phone that changed networks may not notice for minutes that its line is dead.
    this.beat = setInterval(() => (Date.now() - this.heard > 12_000 ? this.dropped(wire) : this.put({ do: "time", sent: Date.now() })), 4000);
  }
  private take(m: FromServer | { is: "out"; why: Why }) {
    this.heard = Date.now();
    const { people } = this.now;
    if (m.is === "said") { for (const fn of this.listeners) fn(m.what, m.from); }
    else if (m.is === "time") {
      // The quickest answer tells the time best.
      this.lag = Date.now() - m.sent;
      if (this.lag <= this.quickest) ((this.quickest = this.lag), (this.ahead = m.at + this.lag / 2 - Date.now()));
    } else if (m.is === "in") {
      const before = this.now, back = Boolean(before.me);
      this.tries = 0;
      if (this.quickest === Infinity) this.ahead = m.at - Date.now();
      this.set({ standing: "in", me: m.you, host: m.host, people: m.people, kept: m.kept });
      this.put({ do: "time", sent: Date.now() });
      if (back && this.shows !== null) this.show(this.shows);
      // The room server started anew and forgot. Whoever is back first tells it again.
      if (back && m.fresh) for (const [k, v] of Object.entries(before.kept)) this.keep(k, v);
    } else if (m.is === "came") this.set({ people: [...people.filter((p) => p.id !== m.who.id), m.who] });
    else if (m.is === "left") this.set({ people: people.filter((p) => p.id !== m.id) });
    else if (m.is === "host") this.set({ host: m.id });
    else if (m.is === "shows") this.set({ people: people.map((p) => (p.id === m.id ? { ...p, shows: m.shows } : p)) });
    else if (m.is === "kept") this.set({ kept: this.changed(m.key, m.value) });
    else if (m.is === "out") { if (m.why === "full" || m.why === "elsewhere") this.end(m.why); else this.dropped(this.wire); }
  }
}

function socket(url: string, ticket: string, take: (m: any) => void, dropped: () => void): Wire {
  const s = new WebSocket(url);
  s.onopen = () => s.send(ticket);
  s.onmessage = (e) => take(JSON.parse(e.data));
  s.onclose = dropped;
  return { send: (text) => void (s.readyState === 1 && s.send(text)), close: () => s.close(), waiting: () => s.bufferedAmount };
}
/** The same through the app itself, while working locally. */
function local(url: string, ticket: string, take: (m: any) => void, dropped: () => void): Wire {
  const s = new EventSource(`${url}?ticket=${ticket}`);
  let line = "", queue: string[] = [], going = false;
  const flush = async () => {
    if (going || !line || !queue.length) return;
    const all = queue;
    ((queue = []), (going = true));
    const ok = await fetch(url, { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ line, all }) }).then((r) => r.ok, () => false);
    going = false;
    if (ok) void flush(); else (s.close(), dropped());
  };
  s.onmessage = (e) => { const m = JSON.parse(e.data); if (m.is === "line") line = m.line; else take(m); };
  s.onerror = () => (s.close(), dropped());
  return { send: (text) => (queue.push(text), void flush()), close: () => s.close(), waiting: () => queue.reduce((n, q) => n + q.length, 0) };
}

/** Be in a room for as long as the component is there and `key` stays the same. An empty key is no room. */
export function useRoom(key: string, getPass: GetPass) {
  const [room, setRoom] = useState<Room | null>(null);
  useEffect(() => {
    if (!key) return;
    const r = new Room(getPass), bye = () => r.leave();
    setRoom(r);
    return () => (bye(), setRoom(null));
    // Only a different room is a reason to leave this one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { room, ...useSyncExternalStore(room?.watch ?? never, () => room?.now ?? EMPTY, () => EMPTY) };
}
const never = () => () => {};
