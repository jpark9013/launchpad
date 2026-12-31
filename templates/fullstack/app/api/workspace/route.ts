import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { getUser } from "@/lib/auth";
import { limit, RateLimited } from "@/lib/guard";

// Launchpad workspace v1. The starter checks exercise this API with two accounts.
const { item, preference } = schema;
const pageSize = 30;
const title = z.string().trim().min(1).max(160);
const change = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), title }),
  z.strictObject({ action: z.literal("edit"), id: z.uuid(), title, done: z.boolean() }),
  z.strictObject({ action: z.literal("delete"), id: z.uuid() }),
  z.strictObject({ action: z.literal("settings"), compact: z.boolean(), model: z.enum(["claude", "openai", "gemini"]) }),
]);

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
const signedOut = () => reply({ error: "Sign in to continue." }, 401);

export async function GET(request: Request) {
  const user = await getUser();
  if (!user) return signedOut();
  const page = z.coerce.number().int().min(0).max(100000).safeParse(new URL(request.url).searchParams.get("page") ?? 0);
  if (!page.success) return reply({ error: "Invalid page." }, 400);
  const [items, [settings]] = await Promise.all([
    db.select({ id: item.id, title: item.title, done: item.done }).from(item)
      .where(eq(item.userId, user.id)).orderBy(desc(item.createdAt), desc(item.id)).limit(pageSize + 1).offset(page.data * pageSize),
    db.select({ compact: preference.compact, model: preference.model }).from(preference).where(eq(preference.userId, user.id)),
  ]);
  return reply({ items: items.slice(0, pageSize), more: items.length > pageSize, page: page.data, settings: settings ?? { compact: false, model: "claude" } });
}

export async function POST(request: Request) {
  const user = await getUser();
  if (!user) return signedOut();
  const origin = request.headers.get("origin");
  if (origin !== new URL(baseUrl(request)).origin || !request.headers.get("content-type")?.startsWith("application/json")) {
    return reply({ error: "Submit changes from this app." }, 403);
  }
  const parsed = change.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Check your entries." }, 400);
  try {
    await limit("workspace", { max: 90, seconds: 60, who: user.id });
  } catch (e) {
    if (e instanceof RateLimited) return reply({ error: e.message }, 429);
    throw e;
  }

  const userId = user.id;
  const input = parsed.data;
  if (input.action === "settings") {
    const values = { compact: input.compact, model: input.model };
    await db.insert(preference).values({ userId, ...values }).onConflictDoUpdate({ target: preference.userId, set: values });
    return reply(values);
  }
  if (input.action === "create") {
    const id = randomUUID();
    await db.insert(item).values({ id, userId, title: input.title });
    return reply({ id, title: input.title, done: false }, 201);
  }
  const owned = and(eq(item.id, input.id), eq(item.userId, userId));
  const [updated] = input.action === "delete"
    ? await db.delete(item).where(owned).returning({ id: item.id })
    : await db.update(item).set({ title: input.title, done: input.done }).where(owned).returning({ id: item.id });
  return updated ? reply(updated) : reply({ error: "Item not found." }, 404);
}

function baseUrl(request: Request) {
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return process.env.BETTER_AUTH_URL ?? (production ? `https://${production}` : request.url);
}
