import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { read, route } from "@/lib/api";
import { placeIn, Refused } from "@/lib/groups";
import { limit } from "@/lib/guard";
import { sendMail } from "@/lib/mail";

/** Emails the group's link to someone. It's the same link anyone in the group can copy. */
export const POST = route<{ id: string }>(async ({ request, user, params }) => {
  const { to } = await read(request, z.strictObject({ to: z.email().max(200) }));
  await placeIn(params.id, user.id);
  // Whoever sends email from here has shown an address of their own.
  if (user.isAnonymous) throw new Refused("Add an email address first. Until then you can copy the link and send it yourself.");
  await limit("invite-day", { max: 20, seconds: 86_400, who: user.id });
  const [group] = await db.select({ name: schema.space.name, invite: schema.space.invite }).from(schema.space).where(eq(schema.space.id, params.id));
  await sendMail(to, { kind: "invite", who: user.name, what: group.name, link: `/join#${group.invite}` }).catch((e: Error) => { throw new Refused(e.message, 502); });
}, { max: 5 });
