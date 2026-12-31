import "server-only";
import { z } from "zod";
import { getUser } from "./auth";
import { Refused } from "./groups";
import { limit, RateLimited } from "./guard";

export const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
type User = NonNullable<Awaited<ReturnType<typeof getUser>>>;

const home = (request: Request) => new URL(process.env.BETTER_AUTH_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : request.url)).origin;
/** Every route in app/api goes through this: signed in, from this app's own pages, not too often, and what goes wrong said plainly. */
export const route = <P,>(does: (o: { request: Request; user: User; params: P }) => Promise<unknown>, o: { max?: number } = {}) => async (request: Request, context: { params: Promise<P> }) => {
  try {
    const user = await getUser();
    if (!user) return reply({ error: "Sign in to continue." }, 401);
    if (request.method !== "GET") {
      const from = request.headers.get("origin");
      if (from !== home(request) && from !== new URL(request.url).origin) return reply({ error: "Submit changes from this app." }, 403);
      if (o.max) await limit(new URL(request.url).pathname.replace(/[\w-]{20,}/g, "x"), { max: o.max, seconds: 60, who: user.id });
    }
    const r = await does({ request, user, params: await context.params });
    return r instanceof Response ? r : reply(r ?? { ok: true });
  } catch (e) {
    if (e instanceof RateLimited) return reply({ error: e.message }, 429);
    if (e instanceof Refused) return reply({ error: e.message }, e.status);
    if (e instanceof z.ZodError || e instanceof SyntaxError) return reply({ error: "Check your entries." }, 400);
    console.error(e);
    return reply({ error: "That didn't work. Try again in a moment." }, 500);
  }
};
export async function read<T extends z.ZodType>(request: Request, shape: T, most = 100_000): Promise<z.infer<T>> {
  const text = await request.text();
  if (text.length > most) throw new Refused("That's too much at once.", 413);
  return shape.parse(JSON.parse(text));
}
