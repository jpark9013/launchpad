import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq, gte, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { type CalendarEvent, calendar } from "@/common/calendar-feed";
import { canPush, push } from "@/common/push/server";
import { dates, due, type Kind, told } from "@/data/kinds";
import { db, schema } from "@/db";
import { app } from "./app";

/** Tells people about things while the app is closed: what the others did, what's due today, and dates in their own calendar. */
const { space, member, thing, event, user, alert, device } = schema;
type Any = Record<string, unknown>;

// "check" is there only while Launchpad checks the app, which needs a kind it knows whatever the app keeps.
const test = Boolean(process.env.LAUNCHPAD_CHECK);
const dueBy: Record<string, (now: Any, day: string) => { text: string; who?: string | null } | null> = { ...(due as object), ...(test && { check: (c: Any, day: string) => (c.other === day ? { text: String(c.text) } : null) }) };
const datesBy: Record<string, (now: Any) => Omit<CalendarEvent, "id"> | null> = { ...(dates as object), ...(test && { check: (c: Any) => (c.other ? { title: String(c.text), start: String(c.other) } : null) }) };
export const canRemind = canPush && Object.keys(dueBy).length > 0, hasDates = Object.keys(datesBy).length > 0;

async function send(userIds: string[], message: Parameters<typeof push>[1]) {
  if (!userIds.length) return;
  const gone = await push(await db.select({ endpoint: device.endpoint, p256dh: device.p256dh, auth: device.auth }).from(device).where(inArray(device.userId, userIds)), message);
  if (gone.length) await db.delete(device).where(inArray(device.endpoint, gone));
}

/** After someone's changes: one line to each of the others who asked for it and isn't looking. Then nothing more until they've had a look. */
export async function tellOthers(spaceId: string, by: { id: string; name: string }, from: number) {
  if (!canPush) return;
  const [any] = await db.select({ id: alert.userId }).from(alert).where(and(eq(alert.spaceId, spaceId), ne(alert.userId, by.id), eq(alert.changes, true))).limit(1);
  if (!any) return;
  const events = await db.select().from(event).where(and(eq(event.spaceId, spaceId), eq(event.by, by.id), gte(event.at, from))).orderBy(asc(event.id)).limit(50);
  const lines = events.flatMap((e) => {
    if (e.act === "restored") return [];
    const say = told[e.kind as Kind] as undefined | ((now: Any, did: object) => string | null);
    return say?.(e.now, { set: e.set, added: e.act === "added", removed: e.act === "removed" }) ?? [];
  });
  if (!lines.length && !test) return;
  const now = Date.now(), away = new Date(now - 40_000);
  // Written down first, so that two changes at once can't both tell.
  const tell = await db.update(alert).set({ toldAt: new Date(now) }).from(member)
    .where(and(eq(alert.spaceId, spaceId), eq(member.spaceId, spaceId), eq(member.userId, alert.userId), isNull(member.leftAt), ne(alert.userId, by.id), eq(alert.changes, true), lt(member.seenAt, away), or(isNull(alert.toldAt), lt(alert.toldAt, member.seenAt))))
    .returning({ id: alert.userId });
  if (!tell.length) return;
  const [s] = await db.select({ name: space.name }).from(space).where(eq(space.id, spaceId));
  await send(tell.map((t) => t.id), { title: s.name, body: `${by.name} ${lines[0] ?? "changed something"}${lines.length > 1 ? `, and ${lines.length - 1} more` : ""}`, url: `/?in=${spaceId}`, tag: `news-${spaceId}` });
}

/** The day and hour where someone is. */
function clock(zone: string, at = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(at).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
export const isZone = (zone: string) => { try { return Boolean(clock(zone)); } catch { return false; } };

/** Every hour: what's due today, to whoever's hour it is. If a run is missed, the next one within three hours makes up for it. */
export async function remind(at = new Date()) {
  if (!canRemind) return 0;
  const wanted = await db.select({ spaceId: alert.spaceId, userId: alert.userId, hour: alert.remindHour, zone: alert.zone, last: alert.remindedOn, name: space.name }).from(alert)
    .innerJoin(member, and(eq(member.spaceId, alert.spaceId), eq(member.userId, alert.userId), isNull(member.leftAt))).innerJoin(space, eq(space.id, alert.spaceId)).where(sql`${alert.remindHour} is not null`);
  const things = new Map<string, { kind: string; data: Any }[]>();
  let sent = 0;
  for (const w of wanted) {
    const { day, hour } = clock(w.zone, at);
    if (hour < w.hour! || hour > w.hour! + 3 || w.last === day) continue;
    const [mine] = await db.update(alert).set({ remindedOn: day }).where(and(eq(alert.spaceId, w.spaceId), eq(alert.userId, w.userId), or(isNull(alert.remindedOn), ne(alert.remindedOn, day)))).returning({ id: alert.userId });
    if (!mine) continue;
    if (!things.has(w.spaceId)) things.set(w.spaceId, await db.select({ kind: thing.kind, data: thing.data }).from(thing).where(and(eq(thing.spaceId, w.spaceId), eq(thing.gone, false), inArray(thing.kind, Object.keys(dueBy)))));
    const texts = things.get(w.spaceId)!.flatMap(({ kind, data }) => { const d = dueBy[kind](data, day); return d && (!d.who || d.who === w.userId) ? [d.text] : []; });
    if (!texts.length) continue;
    await send([w.userId], { title: app.solo ? "Today" : `Today in ${w.name}`, body: texts.length > 3 ? `${texts.slice(0, 3).join(", ")} and ${texts.length - 3} more` : texts.join(", "), url: `/?in=${w.spaceId}`, tag: `due-${w.spaceId}` });
    sent++;
  }
  return sent;
}

const sign = (text: string) => createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "local-development-only-secret-0000").update(`calendar ${text}`).digest("base64url").slice(0, 32);
/** An address only this person knows, since a calendar can't sign in. It ends when they leave. */
export const feedOf = (m: typeof member.$inferSelect) => `${m.spaceId}.${m.userId}.${sign(`${m.spaceId} ${m.userId} ${m.joinedAt.getTime()}`)}`;
export async function feed(address: string) {
  const [spaceId = "", userId = "", given = ""] = address.replace(/\.ics$/, "").split(".");
  const [m] = await db.select({ m: member, name: space.name }).from(member).innerJoin(space, eq(space.id, member.spaceId)).innerJoin(user, eq(user.id, member.userId)).where(and(eq(member.spaceId, spaceId), eq(member.userId, userId), isNull(member.leftAt)));
  const right = m && feedOf(m.m).split(".")[2];
  if (!right || right.length !== given.length || !timingSafeEqual(Buffer.from(right), Buffer.from(given))) return null;
  const rows = await db.select().from(thing).where(and(eq(thing.spaceId, spaceId), eq(thing.gone, false), inArray(thing.kind, Object.keys(datesBy)))).limit(5000);
  return calendar(app.solo ? app.name : `${m.name} (${app.name})`, rows.flatMap((r) => { const e = datesBy[r.kind](r.data); return e ? [{ ...e, id: r.id, changed: r.edited }] : []; }));
}
