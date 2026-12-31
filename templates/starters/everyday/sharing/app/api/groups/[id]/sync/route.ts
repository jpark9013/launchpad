import { and, eq } from "drizzle-orm";
import { after } from "next/server";
import { z } from "zod";
import { db, schema } from "@/db";
import { tellOthers } from "@/lib/alerts";
import { read, reply, route } from "@/lib/api";
import { apply, asTheyAre, Change, news } from "@/lib/changes";
import { peopleIn, placeIn } from "@/lib/groups";
import { limit } from "@/lib/guard";

// Launchpad groups v1. The check tests this with several accounts.
/** A device sends what it did and gets what everyone else did since it last asked. */
export const POST = route<{ id: string }>(async ({ request, user, params }) => {
  const place = await placeIn(params.id, user.id);
  const { since, changes } = await read(request, z.strictObject({ since: z.number().int().min(0), changes: z.array(Change).max(100) }), 3_000_000);
  if (changes.length) await limit("change", { max: 120, seconds: 60, who: user.id });
  if (Date.now() - place.seenAt.getTime() > 15_000) await db.update(schema.member).set({ seenAt: new Date() }).where(and(eq(schema.member.spaceId, params.id), eq(schema.member.userId, user.id)));
  const from = Date.now(), refused = await apply(params.id, user.id, changes);
  if (changes.length) after(() => tellOthers(params.id, user, from).catch((e: Error) => console.error("Couldn't notify:", e.message)));
  const [fresh, people, real] = await Promise.all([news(params.id, since), peopleIn(params.id), asTheyAre(params.id, refused.map((r) => r.id))]);
  return reply({ ...fresh, rows: [...real, ...fresh.rows], refused, people }); // what was refused goes back as it really is
});
