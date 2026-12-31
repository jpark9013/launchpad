import "server-only";
import { and, asc, count, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { kinds } from "@/data/kinds";
import { db, schema } from "@/db";

const { space, thing, event } = schema;
const MOST = 20_000, PAGE = 500;
export const Change = z.strictObject({ key: z.string().max(64), id: z.string().regex(/^[\w-]{8,64}$/), kind: z.string().max(40), set: z.record(z.string().max(60), z.unknown()), gone: z.boolean().optional(), at: z.number() });
type Change = z.infer<typeof Change>;
type Row = typeof thing.$inferSelect;

// Only while Launchpad checks the app, which needs a kind it knows whatever the app keeps.
const known: Record<string, z.ZodType> = { ...kinds, ...(process.env.LAUNCHPAD_CHECK && { check: z.object({ text: z.string().max(100), other: z.string().nullish() }) }) };
const merge = (a: Record<string, unknown>, b: Record<string, unknown>) => Object.fromEntries(Object.entries({ ...a, ...b }).filter(([, v]) => v !== null && v !== undefined));
/** Enough to say what happened without keeping a long text twice. */
const brief = (d: Record<string, unknown>) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, 200) : JSON.stringify(v)?.length > 1000 ? true : v]));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Makes someone's changes, each checked against data/kinds.ts, and says which couldn't be. The caller has made sure they're in the group. */
export async function apply(spaceId: string, userId: string, changes: Change[]) {
  const refused: { key: string; id: string; why: string }[] = [];
  if (!changes.length) return refused;
  await db.transaction(async (t) => {
    // Taking the number first makes everyone else's changes to this group wait, so nobody ever misses one.
    const [s] = await t.update(space).set({ version: sql`${space.version} + ${changes.length}` }).where(eq(space.id, spaceId)).returning({ version: space.version });
    const rows = new Map((await t.select().from(thing).where(and(eq(thing.spaceId, spaceId), inArray(thing.id, changes.map((c) => c.id))))).map((r) => [r.id, r]));
    let [{ n }] = changes.some((c) => !rows.has(c.id)) ? await t.select({ n: count() }).from(thing).where(eq(thing.spaceId, spaceId)) : [{ n: 0 }];
    const changed = new Map<string, Row>(), now = Date.now();
    for (const [i, c] of changes.entries()) {
      const was = rows.get(c.id), no = (why: string) => void refused.push({ key: c.key, id: c.id, why });
      if (!Object.hasOwn(known, c.kind) || (was && was.kind !== c.kind)) { no("This app has been updated. Reload it, then try again."); continue; }
      if (!was && c.gone) continue;
      if (!was && ++n > MOST) { no("There's no room for more. Remove some things first."); continue; }
      const right = known[c.kind].safeParse(merge(was?.data ?? {}, c.set));
      if (!right.success) { no(right.error.issues[0].message); continue; }
      const data = merge(right.data as Record<string, unknown>, {}), gone = c.gone ?? was?.gone ?? false;
      if (JSON.stringify(data).length > 200_000) { no("That's too long to keep."); continue; }
      const fields = [...new Set([...Object.keys(data), ...Object.keys(was?.data ?? {})])].filter((k) => !same(data[k], was?.data[k]));
      if (was && !fields.length && was.gone === gone) continue; // sent twice, because the first answer got lost
      const row: Row = { spaceId, id: c.id, kind: c.kind, data, by: was?.by ?? userId, at: was?.at ?? Math.min(now, c.at), edited: now, gone, version: s.version - changes.length + i + 1 };
      (rows.set(c.id, row), changed.set(c.id, row));
      const act = !was ? "added" : gone !== was.gone ? (gone ? "removed" : "restored") : "changed";
      const before = Object.fromEntries(fields.map((k) => [k, was?.data[k] ?? null])), after = Object.fromEntries(fields.map((k) => [k, data[k] ?? null]));
      // Typing and dragging come as many small changes. To a reader they're one. A tick is always worth a line.
      const [last] = act === "changed" && !fields.some((k) => typeof (data[k] ?? was?.data[k]) === "boolean") ? await t.select().from(event).where(and(eq(event.spaceId, spaceId), eq(event.thingId, c.id))).orderBy(desc(event.id)).limit(1) : [];
      if (last && last.by === userId && ["changed", "added"].includes(last.act) && !Object.values(last.set).some((v) => typeof v === "boolean") && now - last.at < 120_000) await t.update(event).set({ at: now, now: brief(data), ...(last.act === "changed" && { was: { ...before, ...last.was }, set: { ...last.set, ...brief(after) } }) }).where(eq(event.id, last.id));
      else await t.insert(event).values({ spaceId, thingId: c.id, kind: c.kind, by: userId, at: now, act, was: act === "changed" ? before : {}, set: act === "changed" ? brief(after) : {}, now: brief(data) });
    }
    for (const r of changed.values()) await t.insert(thing).values(r).onConflictDoUpdate({ target: [thing.spaceId, thing.id], set: { data: r.data, edited: r.edited, gone: r.gone, version: r.version } });
  });
  return refused;
}

const SEEN = { id: thing.id, kind: thing.kind, data: thing.data, by: thing.by, at: thing.at, edited: thing.edited, gone: thing.gone, version: thing.version };
export const asTheyAre = async (spaceId: string, ids: string[]) => (ids.length ? db.select(SEEN).from(thing).where(and(eq(thing.spaceId, spaceId), inArray(thing.id, ids))) : []);
/** What's new since a version, a page at a time. */
export async function news(spaceId: string, since: number) {
  const [s] = await db.select({ version: space.version, name: space.name }).from(space).where(eq(space.id, spaceId));
  if (since > s.version) since = 0; // the database was started afresh
  if (since === s.version) return { ...s, rows: [] as Omit<Row, "spaceId">[], more: false };
  const rows = await db.select(SEEN).from(thing).where(and(eq(thing.spaceId, spaceId), gt(thing.version, since), since ? undefined : eq(thing.gone, false))).orderBy(asc(thing.version)).limit(PAGE + 1);
  const more = rows.length > PAGE;
  return { name: s.name, rows: rows.slice(0, PAGE), more, version: more ? rows[PAGE - 1].version : s.version };
}
