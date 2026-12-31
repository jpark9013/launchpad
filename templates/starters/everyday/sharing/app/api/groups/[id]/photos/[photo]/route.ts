import { and, eq, inArray, lt, sql, sum } from "drizzle-orm";
import { canStore, openFile, removeFiles, saveFile } from "@/common/files";
import { db, schema } from "@/db";
import { route } from "@/lib/api";
import { photoFile, placeIn, Refused } from "@/lib/groups";

type P = { id: string; photo: string };
const { photo } = schema, EACH = 700_000, ALL = canStore ? 300_000_000 : 60_000_000;
export const GET = route<P>(async ({ user, params }) => {
  await placeIn(params.id, user.id);
  const [p] = await db.select({ file: photo.file }).from(photo).where(and(eq(photo.spaceId, params.id), eq(photo.id, params.photo)));
  if (!p) throw new Refused("That picture isn't here.", 404);
  const body = p.file ? new Uint8Array(p.file) : (await openFile(photoFile(params.id, params.photo)))?.body;
  if (!body) throw new Refused("That picture isn't here.", 404);
  return new Response(body, { headers: { "content-type": "image/jpeg", "content-disposition": "inline", "cache-control": "private, max-age=31536000, immutable" } });
});
/** Already made small by data/photos.ts, and a JPEG whatever it was before. */
export const PUT = route<P>(async ({ request, user, params }) => {
  await placeIn(params.id, user.id);
  if (!/^[\w-]{20,64}$/.test(params.photo)) throw new Refused("Check your entries.", 400);
  if (Number(request.headers.get("content-length")) > EACH) throw new Refused("That picture is too large.", 413);
  const file = Buffer.from(await request.arrayBuffer());
  if (file.length > EACH) throw new Refused("That picture is too large.", 413);
  if (file.length < 100 || file.readUIntBE(0, 3) !== 0xffd8ff) throw new Refused("That isn't a picture.", 400);
  const used = async () => Number((await db.select({ size: sum(photo.size) }).from(photo).where(eq(photo.spaceId, params.id)))[0].size ?? 0);
  if ((await used()) + file.length > ALL) await tidy(params.id);
  if ((await used()) + file.length > ALL) throw new Refused("There's no room for more pictures. Remove some first.", 413);
  if (canStore) await saveFile(photoFile(params.id, params.photo), file, "image/jpeg");
  await db.insert(photo).values({ spaceId: params.id, id: params.photo, by: user.id, size: file.length, file: canStore ? null : file }).onConflictDoNothing();
}, { max: 40 });

/** Only when it's full, because until then someone may still bring something back: the pictures nothing shows any more, a week old at least. */
async function tidy(spaceId: string) {
  const old = await db.select({ id: photo.id }).from(photo).where(and(eq(photo.spaceId, spaceId), lt(photo.createdAt, new Date(Date.now() - 7 * 86_400_000)), sql`not exists (select 1 from thing where thing.space_id = ${spaceId} and not thing.gone and strpos(thing.data::text, ${photo.id}) > 0)`));
  if (!old.length) return;
  await db.delete(photo).where(and(eq(photo.spaceId, spaceId), inArray(photo.id, old.map((p) => p.id))));
  await removeFiles(old.map((p) => photoFile(spaceId, p.id)));
}
