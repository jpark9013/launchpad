import { eq } from "drizzle-orm";
import { z } from "zod";
import { removeFiles } from "@/common/files";
import { db, schema } from "@/db";
import { read, route } from "@/lib/api";
import { newInvite, photoFile, placeIn, Refused } from "@/lib/groups";

type P = { id: string };
/** Renames it, or replaces the link so that the old one stops working. */
export const PATCH = route<P>(async ({ request, user, params }) => {
  const place = await placeIn(params.id, user.id);
  const { name, newLink } = await read(request, z.strictObject({ name: z.string().trim().min(1).max(60).optional(), newLink: z.literal(true).optional() }));
  if (!name && !newLink) throw new Refused("Check your entries.", 400);
  if (newLink && place.role !== "owner") throw new Refused("Only the owner can replace the link.");
  const [s] = await db.update(schema.space).set({ ...(name && { name }), ...(newLink && { invite: newInvite() }) }).where(eq(schema.space.id, params.id)).returning({ name: schema.space.name, invite: schema.space.invite });
  return s;
}, { max: 20 });
export const DELETE = route<P>(async ({ user, params }) => {
  if ((await placeIn(params.id, user.id)).role !== "owner") throw new Refused("Only the owner can delete it.");
  const photos = await db.select({ id: schema.photo.id }).from(schema.photo).where(eq(schema.photo.spaceId, params.id));
  await db.delete(schema.space).where(eq(schema.space.id, params.id));
  await removeFiles(photos.map((p) => photoFile(params.id, p.id)));
}, { max: 10 });
