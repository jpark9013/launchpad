import { createHash, timingSafeEqual } from "node:crypto";
import { remind } from "@/lib/alerts";

export const maxDuration = 60;
const hash = (s: string) => createHash("sha256").update(s).digest();
/** Vercel calls this every hour (vercel.json) with a secret that Launchpad sets. */
export async function GET(request: Request) {
  const { CRON_SECRET } = process.env;
  if (!CRON_SECRET || !timingSafeEqual(hash(request.headers.get("authorization") ?? ""), hash(`Bearer ${CRON_SECRET}`))) return new Response("There's nothing here.", { status: 404 });
  return Response.json({ sent: await remind() });
}
