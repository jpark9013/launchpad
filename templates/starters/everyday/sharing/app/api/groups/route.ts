import { z } from "zod";
import { read, reply, route } from "@/lib/api";
import { app } from "@/lib/app";
import { getUser } from "@/lib/auth";
import { groupsOf, makeGroup, Refused } from "@/lib/groups";
import { canMail } from "@/lib/mail";

const first = (name: string) => (app.solo ? app.name : `${name.split(" ")[0].slice(0, 30)}${/s$/i.test(name.split(" ")[0]) ? "'" : "'s"} ${app.group}`);
const mine = route(async ({ user }) => {
  let groups = await groupsOf(user.id);
  if (!groups.length && !user.isAnonymous) (await makeGroup(user.id, first(user.name)), (groups = await groupsOf(user.id)));
  return { me: { id: user.id, name: user.name, guest: Boolean(user.isAnonymous) }, groups, mail: canMail };
});
/** Who's asking and the groups they're in. The first one is made for them, so the app opens on the thing itself. Nobody signed in is an answer too, not an error. */
export const GET: typeof mine = async (request, context) => ((await getUser()) ? mine(request, context) : reply({ me: null, groups: [] }));
export const POST = route(async ({ request, user }) => {
  const { name } = await read(request, z.strictObject({ name: z.string().trim().min(1).max(60) }));
  if (user.isAnonymous) throw new Refused("Add an email address first, so you can always get back to it.");
  if ((await groupsOf(user.id)).length >= 30) throw new Refused(`That's as many ${app.groups} as one person can have.`);
  return { id: await makeGroup(user.id, name) };
}, { max: 10 });
