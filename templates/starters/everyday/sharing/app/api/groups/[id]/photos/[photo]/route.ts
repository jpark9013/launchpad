import { and, eq, sum } from "drizzle-orm";
import { db, schema } from "@/db";
import { route } from "@/lib/api";
import { placeIn, Refused } from "@/lib/groups";

type P = { id: string; photo: string };
const { photo } = schema, EACH = 700_000, ALL = 60_000_000;
export const GET = route<P>(async ({ user, params }) => {
  await placeIn(params.id, user.id);
  const [p] = await db.select({ file: photo.file }).from(photo).where(and(eq(photo.spaceId, params.id), eq(photo.id, params.photo)));
  if (!p) throw new Refused("That picture isn't here.", 404);
  return new Response(new Uint8Array(p.file), { headers: { "content-type": "image/jpeg", "content-disposition": "inline", "cache-control": "private, max-age=31536000, immutable" } });
});
/** Already made small by data/photos.ts, and a JPEG whatever it was before. */
export const PUT = route<P>(async ({ request, user, params }) => {
  await placeIn(params.id, user.id);
  if (!/^[\w-]{20,64}$/.test(params.photo)) throw new Refused("Check your entries.", 400);
  if (Number(request.headers.get("content-length")) > EACH) throw new Refused("That picture is too large.", 413);
  const file = Buffer.from(await request.arrayBuffer());
  if (file.length > EACH) throw new Refused("That picture is too large.", 413);
  if (file.length < 100 || file.readUIntBE(0, 3) !== 0xffd8ff) throw new Refused("That isn't a picture.", 400);
  const [{ size }] = await db.select({ size: sum(photo.size) }).from(photo).where(eq(photo.spaceId, params.id));
  if (Number(size ?? 0) + file.length > ALL) throw new Refused("There's no room for more pictures. Remove some first.", 413);
  await db.insert(photo).values({ spaceId: params.id, id: params.photo, by: user.id, size: file.length, file }).onConflictDoNothing();
}, { max: 40 });
