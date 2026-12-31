import { z } from "zod";
import { read, route } from "@/lib/api";
import { leaveGroup, placeIn, Refused } from "@/lib/groups";

/** Leaving, or the owner taking someone out. */
export const DELETE = route<{ id: string }>(async ({ request, user, params }) => {
  const place = await placeIn(params.id, user.id), { who } = await read(request, z.strictObject({ who: z.string().max(80) }));
  if (who !== user.id && place.role !== "owner") throw new Refused("Only the owner can take someone out.");
  await leaveGroup(params.id, who);
}, { max: 20 });
