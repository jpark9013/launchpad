import "server-only";
import { sql } from "drizzle-orm";
import { headers } from "next/headers";
import { db, schema } from "@/db";

export class RateLimited extends Error {
  constructor() {
    super("Too many requests. Wait a minute and try again.");
  }
}

export async function clientIp() {
  const h = await headers();
  return (h.get("x-vercel-forwarded-for") ?? h.get("x-forwarded-for") ?? "local").split(",")[0].trim();
}

/** Call before any write. `who` is a user id, or omit it to limit by IP address. */
export async function limit(action: string, options: { max: number; seconds: number; who?: string }) {
  const key = `${action}:${options.who ?? (await clientIp())}`;
  const t = schema.actionLimit;
  const next = sql`now() + make_interval(secs => ${options.seconds})`;
  const [row] = await db
    .insert(t)
    .values({ key, count: 1, resetAt: next })
    .onConflictDoUpdate({
      target: t.key,
      set: {
        count: sql`case when ${t.resetAt} < now() then 1 else ${t.count} + 1 end`,
        resetAt: sql`case when ${t.resetAt} < now() then ${next} else ${t.resetAt} end`,
      },
    })
    .returning({ count: t.count });
  if (row.count > options.max) throw new RateLimited();
}

/** For public forms: pair with <Honeypot /> from components/honeypot.tsx. */
export function looksAutomated(form: FormData) {
  return Boolean(form.get("company_site"));
}
