import { calendarReply } from "@/common/calendar-feed";
import { feed } from "@/lib/alerts";
import { limit, RateLimited } from "@/lib/guard";

/** Read by calendar apps, which can't sign in: the address itself shows they may. */
export async function GET(_: Request, { params }: { params: Promise<{ feed: string }> }) {
  try {
    await limit("calendar", { max: 120, seconds: 60 });
    const text = await feed((await params).feed);
    return text ? calendarReply(text) : new Response("This calendar isn't here any more.", { status: 404 });
  } catch (e) {
    if (!(e instanceof RateLimited)) console.error(e);
    return new Response("Try again later.", { status: e instanceof RateLimited ? 429 : 500 });
  }
}
