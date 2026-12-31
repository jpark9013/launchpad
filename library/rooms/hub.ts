import type { Ticket } from "./ticket.ts";

/**
 * The rooms themselves, whatever carries the messages. It passes them on between the people in a room,
 * keeps who's there and a few values for whoever comes later, and knows nothing of what they mean.
 */
export interface Person { id: string; name: string; /** What they last showed(): a colour, a cursor, "typing". */ shows: unknown }
export type FromServer =
  | { is: "in"; you: string; host: string; people: Person[]; kept: Record<string, unknown>; /** Nobody was here before, so nothing is kept. */ fresh: boolean; at: number }
  | { is: "came"; who: Person } | { is: "left"; id: string } | { is: "host"; id: string } | { is: "shows"; id: string; shows: unknown }
  | { is: "said"; from: string; what: unknown } | { is: "kept"; key: string; value: unknown } | { is: "time"; sent: number; at: number };
/** Why someone is put out. The client tries again only after the first. */
export type Why = "again" | "full" | "elsewhere" | "flood" | "busy";

export const LIMITS = {
  /** Of one message, in characters. */
  message: 16_000,
  /** A second for each person, and how many may come at once. */
  rate: 60, burst: 180,
  people: 32, rooms: 300, kept: 256_000, keys: 500,
  /** How long someone who drops out keeps their place, and an empty room what it kept, in milliseconds. */
  place: 6000, empty: 60_000,
};
interface Seat extends Person { send: (m: FromServer) => void; out: ((why: Why) => void) | null; since: number; left: number; at: number; gone?: ReturnType<typeof setTimeout> }
interface Room { key: string; seats: Map<string, Seat>; host: string; kept: Map<string, string>; size: number; keeps: Ticket["keeps"]; closing?: ReturnType<typeof setTimeout> }

export class Hub {
  readonly rooms = new Map<string, Room>();
  /** Gives back what to call with each message, and once when the connection is over. Null when there's no place, after saying why. */
  join(t: Ticket, send: (m: FromServer) => void, out: (why: Why) => void): { take: (text: string) => void; over: () => void } | null {
    const key = `${t.app}|${t.room}`;
    let room = this.rooms.get(key);
    const fresh = !room;
    if (!room) {
      if (this.rooms.size >= LIMITS.rooms) return (out("busy"), null);
      this.rooms.set(key, (room = { key, seats: new Map(), host: t.id, kept: new Map(), size: 0, keeps: t.keeps }));
    }
    clearTimeout(room.closing);
    let seat = room.seats.get(t.id);
    if (!seat && room.seats.size >= Math.min(t.max, LIMITS.people)) return (this.rest(room), out("full"), null);
    if (seat) {
      // The same person again: after dropping out, or in a second window, which takes over.
      const before = seat.out;
      (clearTimeout(seat.gone), (seat.gone = undefined), (seat.send = send), (seat.out = out), (seat.name = t.name));
      before?.("elsewhere");
    } else {
      seat = { id: t.id, name: t.name, shows: null, send, out, since: Date.now(), left: LIMITS.burst, at: Date.now() };
      this.tell(room, { is: "came", who: { id: seat.id, name: seat.name, shows: null } });
      room.seats.set(t.id, seat);
      if (!room.seats.has(room.host)) this.lead(room);
    }
    send({ is: "in", you: t.id, host: room.host, people: [...room.seats.values()].map(({ id, name, shows }) => ({ id, name, shows })), kept: Object.fromEntries([...room.kept].map(([k, v]) => [k, JSON.parse(v)])), fresh, at: Date.now() });
    const mine = seat, here = room;
    return {
      take: (text) => void (mine.out === out && this.take(here, mine, text)),
      over: () => {
        if (mine.out !== out) return;
        mine.out = null;
        mine.send = () => {};
        mine.gone = setTimeout(() => this.leave(here, mine), LIMITS.place);
      },
    };
  }

  private take(room: Room, seat: Seat, text: string) {
    const now = Date.now();
    seat.left = Math.min(LIMITS.burst, seat.left + ((now - seat.at) / 1000) * LIMITS.rate) - 1;
    seat.at = now;
    if (seat.left < 0 || text.length > LIMITS.message) return this.put(room, seat, "flood");
    let m: { do?: unknown; to?: unknown; what?: unknown; key?: unknown; value?: unknown; shows?: unknown; sent?: unknown };
    try { m = JSON.parse(text); } catch { return; }
    if (!m || typeof m !== "object") return;
    if (m.do === "say") {
      const said: FromServer = { is: "said", from: seat.id, what: m.what ?? null };
      if (m.to === undefined) this.tell(room, said, seat.id);
      else room.seats.get(m.to === "host" ? room.host : String(m.to))?.send(said);
    } else if (m.do === "keep" && typeof m.key === "string" && m.key.length <= 100) {
      if (room.keeps === "host" && seat.id !== room.host) return;
      const value = m.value === undefined || m.value === null ? "" : JSON.stringify(m.value), size = room.size - (room.kept.get(m.key)?.length ?? 0) + value.length;
      if (value && (size > LIMITS.kept || (!room.kept.has(m.key) && room.kept.size >= LIMITS.keys))) return;
      room.size = size;
      if (value) room.kept.set(m.key, value); else room.kept.delete(m.key);
      this.tell(room, { is: "kept", key: m.key, value: m.value ?? null }, seat.id);
    } else if (m.do === "show") {
      if (JSON.stringify(m.shows ?? null).length > 2000) return;
      seat.shows = m.shows ?? null;
      this.tell(room, { is: "shows", id: seat.id, shows: seat.shows }, seat.id);
    } else if (m.do === "time") seat.send({ is: "time", sent: Number(m.sent) || 0, at: now });
    else if (m.do === "leave") this.put(room, seat, "again");
  }
  /** Ends the connection and gives the place up at once. */
  private put(room: Room, seat: Seat, why: Why) {
    const { out } = seat;
    seat.out = null;
    this.leave(room, seat);
    out?.(why);
  }
  private leave(room: Room, seat: Seat) {
    clearTimeout(seat.gone);
    if (room.seats.get(seat.id) !== seat) return;
    room.seats.delete(seat.id);
    this.tell(room, { is: "left", id: seat.id });
    if (room.host === seat.id && room.seats.size) this.lead(room);
    this.rest(room);
  }
  /** The one who has been there longest, and is there now, leads. */
  private lead(room: Room) {
    const next = [...room.seats.values()].sort((a, b) => Number(!a.out) - Number(!b.out) || a.since - b.since)[0];
    room.host = next.id;
    this.tell(room, { is: "host", id: next.id });
  }
  private rest(room: Room) {
    if (room.seats.size) return;
    clearTimeout(room.closing);
    room.closing = setTimeout(() => this.rooms.get(room.key) === room && !room.seats.size && this.rooms.delete(room.key), LIMITS.empty);
    (room.closing as { unref?: () => void }).unref?.();
  }
  private tell(room: Room, m: FromServer, not?: string) { for (const s of room.seats.values()) if (s.id !== not) s.send(m); }
}
