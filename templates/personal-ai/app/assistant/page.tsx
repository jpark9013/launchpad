import { eq } from "drizzle-orm";
import Link from "next/link";
import { z } from "zod";
import { AiConnect } from "@/components/ai-connect";
import { db, schema } from "@/db";
import { aiAccess, aiText, AiError, MODELS } from "@/lib/ai";
import { requireUser } from "@/lib/auth";
import { limit, RateLimited } from "@/lib/guard";
import { Ask } from "./ask";

async function ask(_: string, form: FormData) {
  "use server";
  const user = await requireUser();
  const text = z.string().trim().min(1).max(4000).safeParse(form.get("question"));
  if (!text.success) return "Enter a question of up to 4,000 characters.";
  try {
    await limit("assistant", { max: 10, seconds: 60, who: user.id });
    const t = schema.preference;
    const [pref] = await db.select({ model: t.model }).from(t).where(eq(t.userId, user.id));
    const model = z.enum(["claude", "gemini", "openai"]).catch("claude").parse(pref?.model);
    return await aiText({ model: MODELS[model], messages: [{ role: "user", content: text.data }] });
  } catch (e) {
    return e instanceof AiError || e instanceof RateLimited ? e.message : "Could not get an answer. Please try again.";
  }
}

export default async function Assistant() {
  await requireUser();
  const access = await aiAccess();
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-5 py-8">
      <Link href="/" className="underline">Back to __APP_NAME__</Link>
      <h1 className="mt-6 text-2xl font-semibold">Personal assistant</h1>
      <AiConnect access={access} />
      {(access.chatgpt || access.openrouter || access.free > 0) && <Ask action={ask} />}
    </main>
  );
}
