import { and, desc, eq, lt } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { route } from "@/lib/api";
import { placeIn } from "@/lib/groups";

const Ask = z.object({ thing: z.string().max(64).optional(), before: z.coerce.number().int().positive().optional() });
/** What happened, newest first: in the whole group, or to one thing, which gives its earlier versions. */
export const GET = route<{ id: string }>(async ({ request, user, params }) => {
  await placeIn(params.id, user.id);
  const { thing, before } = Ask.parse(Object.fromEntries(new URL(request.url).searchParams)), e = schema.event;
  const events = await db.select({ id: e.id, thing: e.thingId, kind: e.kind, by: e.by, at: e.at, act: e.act, set: e.set, now: e.now, ...(thing && { was: e.was }) }).from(e).where(and(eq(e.spaceId, params.id), thing ? eq(e.thingId, thing) : undefined, before ? lt(e.id, before) : undefined)).orderBy(desc(e.id)).limit(41);
  return { events: events.slice(0, 40), more: events.length > 40 };
});
