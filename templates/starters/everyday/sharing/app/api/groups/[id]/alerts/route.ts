import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { canPush, isDevice, publicKey } from "@/common/push/server";
import { db, schema } from "@/db";
import { canRemind, feedOf, hasDates, isZone } from "@/lib/alerts";
import { read, route } from "@/lib/api";
import { placeIn, Refused } from "@/lib/groups";

type P = { id: string };
const { alert, device } = schema;
/** What this person wants to hear about in this group, and what the app can do at all. */
export const GET = route<P>(async ({ user, params }) => {
  const place = await placeIn(params.id, user.id);
  const [a] = await db.select({ changes: alert.changes, remindHour: alert.remindHour }).from(alert).where(and(eq(alert.spaceId, params.id), eq(alert.userId, user.id)));
  return { key: canPush ? publicKey : "", canRemind, feed: hasDates ? `/api/calendar/${feedOf(place)}.ics` : null, wants: a ?? null };
});
const Wish = z.strictObject({ changes: z.boolean(), remindHour: z.number().int().min(0).max(23).nullable(), zone: z.string().max(60).refine(isZone), device: z.strictObject({ endpoint: z.string(), p256dh: z.string(), auth: z.string() }).optional() });
export const PUT = route<P>(async ({ request, user, params }) => {
  await placeIn(params.id, user.id);
  const { device: d, ...wish } = await read(request, Wish);
  if (d && !isDevice(d)) throw new Refused("This browser's notifications aren't supported.", 400);
  if (d) await db.insert(device).values({ ...d, userId: user.id }).onConflictDoUpdate({ target: device.endpoint, set: { ...d, userId: user.id } });
  await db.insert(alert).values({ spaceId: params.id, userId: user.id, ...wish }).onConflictDoUpdate({ target: [alert.spaceId, alert.userId], set: wish });
}, { max: 30 });
/** This device no longer. */
export const DELETE = route<P>(async ({ request, user }) => {
  const { endpoint } = await read(request, z.strictObject({ endpoint: z.string().max(1000) }));
  await db.delete(device).where(and(eq(device.endpoint, endpoint), eq(device.userId, user.id)));
}, { max: 30 });
