import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { app } from "./app";

const { space, member, user, thing, event, photo, alert, device } = schema;
/** Someone who may not do what they asked. The message is shown to them as it is. */
export class Refused extends Error { constructor(message: string, readonly status = 403) { super(message); } }
const NOT_IN = `You're no longer in this ${app.group}. Ask someone who is to send you the link again.`;

export const newInvite = () => randomBytes(16).toString("base64url");
export const isInvite = async (given?: string | null) => Boolean(given && /^[\w-]{22}$/.test(given) && (await db.select({ id: space.id }).from(space).where(eq(space.invite, given))).length);

/** What a picture is called in the store for files. */
export const photoFile = (spaceId: string, id: string) => `${spaceId}/${id}.jpg`;

export async function makeGroup(userId: string, name: string) {
  const id = randomUUID();
  await db.transaction(async (t) => { await t.insert(space).values({ id, name, invite: newInvite() }); await t.insert(member).values({ spaceId: id, userId, role: "owner" }); });
  return id;
}
/** The groups someone is in, the ones they joined first at the top. */
export const groupsOf = (userId: string) => db.select({ id: space.id, name: space.name, role: member.role, invite: space.invite }).from(member).innerJoin(space, eq(space.id, member.spaceId)).where(and(eq(member.userId, userId), isNull(member.leftAt))).orderBy(asc(member.joinedAt));

/** Call this first for anything inside a group: gives back their place in it, or refuses. An id from the browser proves nothing. */
export async function placeIn(spaceId: string, userId: string) {
  const [m] = await db.select().from(member).where(and(eq(member.spaceId, spaceId), eq(member.userId, userId), isNull(member.leftAt)));
  if (!m) throw new Refused(NOT_IN, 404);
  return m;
}
export async function joinGroup(invite: string, userId: string) {
  const [s] = await db.select({ id: space.id }).from(space).where(eq(space.invite, invite));
  if (!s) throw new Refused("That link doesn't work any more. Ask for a new one.", 404);
  await db.insert(member).values({ spaceId: s.id, userId }).onConflictDoUpdate({ target: [member.spaceId, member.userId], set: { leftAt: null, seenAt: new Date() } });
  return s.id;
}
/** Everything goes when the last one leaves. When the owner leaves, whoever has been there longest takes over. */
export async function leaveGroup(spaceId: string, userId: string) {
  await db.transaction(async (t) => {
    const [me] = await t.update(member).set({ leftAt: new Date(), role: "member" }).where(and(eq(member.spaceId, spaceId), eq(member.userId, userId), isNull(member.leftAt))).returning({ role: member.role });
    if (!me) return;
    const left = await t.select().from(member).where(and(eq(member.spaceId, spaceId), isNull(member.leftAt))).orderBy(asc(member.joinedAt));
    if (!left.length) await t.delete(space).where(eq(space.id, spaceId));
    else if (!left.some((m) => m.role === "owner")) await t.update(member).set({ role: "owner" }).where(and(eq(member.spaceId, spaceId), eq(member.userId, left[0].userId)));
  });
}
/** Everyone who's in it, and everyone who was. */
export const peopleIn = async (spaceId: string) => (await db.select({ id: member.userId, name: user.name, role: member.role, seen: member.seenAt, left: member.leftAt }).from(member).innerJoin(user, eq(user.id, member.userId)).where(eq(member.spaceId, spaceId)).orderBy(asc(member.joinedAt)))
  .map((p) => ({ id: p.id, name: p.name, owner: p.role === "owner", here: !p.left && Date.now() - p.seen.getTime() < 40_000, left: Boolean(p.left) }));

export async function moveTo(from: string, to: string) {
  if (from === to) return;
  await db.transaction(async (t) => {
    for (const m of await t.select().from(member).where(eq(member.userId, from))) await t.insert(member).values({ ...m, userId: to }).onConflictDoUpdate({ target: [member.spaceId, member.userId], set: { leftAt: m.leftAt, ...(m.role === "owner" && { role: "owner" as const }) } });
    await t.delete(member).where(eq(member.userId, from));
    // Fields that name a person hold their id, as `who` does.
    const naming = await t.select({ spaceId: thing.spaceId, id: thing.id, data: thing.data, by: thing.by }).from(thing).where(sql`${thing.by} = ${from} or strpos(${thing.data}::text, ${from}) > 0`);
    for (const r of naming) {
      const [s] = await t.update(space).set({ version: sql`${space.version} + 1` }).where(eq(space.id, r.spaceId)).returning({ version: space.version });
      await t.update(thing).set({ by: r.by === from ? to : r.by, data: JSON.parse(JSON.stringify(r.data).replaceAll(from, to)), version: s.version }).where(and(eq(thing.spaceId, r.spaceId), eq(thing.id, r.id)));
    }
    await t.update(event).set({ by: to }).where(eq(event.by, from));
    await t.update(photo).set({ by: to }).where(eq(photo.by, from));
    await t.update(device).set({ userId: to }).where(eq(device.userId, from));
    for (const a of await t.select().from(alert).where(eq(alert.userId, from))) await t.insert(alert).values({ ...a, userId: to }).onConflictDoNothing();
  });
}
export const othersIn = async (spaceId: string, userId: string) => (await db.select({ id: member.userId }).from(member).where(and(eq(member.spaceId, spaceId), ne(member.userId, userId), isNull(member.leftAt)))).length;
