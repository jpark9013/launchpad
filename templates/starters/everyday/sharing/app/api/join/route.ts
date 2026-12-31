import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { read, reply, route } from "@/lib/api";
import { getUser } from "@/lib/auth";
import { joinGroup, peopleIn, placeIn, Refused } from "@/lib/groups";
import { limit, RateLimited } from "@/lib/guard";

const Link = z.strictObject({ link: z.string().regex(/^[\w-]{22}$/) });
/** What the link opens, before anyone has said who they are. The link is in the body, so it never ends up in a log. */
export async function PUT(request: Request) {
  try {
    await limit("look", { max: 60, seconds: 60 });
    const { link } = await read(request, Link), [s] = await db.select({ id: schema.space.id, name: schema.space.name }).from(schema.space).where(eq(schema.space.invite, link));
    if (!s) return reply({ error: "This link doesn't work any more. Ask for a new one." }, 404);
    const user = await getUser(), people = (await peopleIn(s.id)).filter((p) => !p.left);
    return reply({ id: s.id, name: s.name, people: people.slice(0, 12).map((p) => ({ id: p.id, name: p.name.split(" ")[0] })), me: user && { name: user.name }, already: Boolean(user && (await placeIn(s.id, user.id).catch(() => null))) });
  } catch (e) {
    return e instanceof RateLimited || e instanceof Refused ? reply({ error: e.message }, 429) : reply({ error: "This link isn't complete. Copy all of it and try again." }, 400);
  }
}
export const POST = route(async ({ request, user }) => ({ id: await joinGroup((await read(request, Link)).link, user.id) }), { max: 20 });
