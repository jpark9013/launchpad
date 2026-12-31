/**
 * iCalendar (RFC 5545). A feed's address is all it takes to read it, since a calendar can't sign in,
 * so put something in it that can't be guessed and let people replace it.
 */
export interface CalendarEvent {
  /** The same each time, so that a change moves the event instead of adding another. */
  id: string;
  title: string;
  /** "2026-03-09" for a whole day, or a moment as Date or milliseconds. */
  start: string | number | Date;
  /** The last day of several, or the moment it ends. An hour after the start if it's left out. */
  end?: string | number | Date;
  place?: string;
  note?: string;
  url?: string;
  /** Milliseconds, when it last changed. */
  changed?: number;
}
const two = (n: number) => String(n).padStart(2, "0");
const day = (d: Date) => `${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}`;
const moment = (d: Date) => `${day(d)}T${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}Z`;
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const text = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n").replace(/[\0-\x1f\x7f]/g, "");
/** A line is at most 75 bytes, and goes on after a space. A letter of several bytes stays whole. */
function fold(line: string) {
  const out: string[] = [];
  let now = "", size = 0;
  for (const c of line) {
    const n = new TextEncoder().encode(c).length;
    if (size + n > 74) (out.push(now), (now = ""), (size = 0));
    (now += c), (size += n);
  }
  return [...out, now].join("\r\n ");
}

export function calendar(name: string, events: CalendarEvent[]) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Launchpad//App//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${text(name)}`, `NAME:${text(name)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"];
  for (const e of events) {
    const whole = isDay(e.start), start = new Date(e.start);
    if (Number.isNaN(start.getTime())) continue;
    // Whole days end on the morning after the last one.
    const end = whole ? new Date(Math.max(start.getTime(), isDay(e.end) ? Date.parse(e.end) : 0) + 86_400_000) : new Date(e.end ?? start.getTime() + 3_600_000);
    lines.push("BEGIN:VEVENT", `UID:${text(e.id)}`, `DTSTAMP:${moment(new Date(e.changed ?? start))}`, `SEQUENCE:${Math.max(0, Math.floor((e.changed ?? 0) / 1000) % 2_000_000_000)}`,
      whole ? `DTSTART;VALUE=DATE:${day(start)}` : `DTSTART:${moment(start)}`, whole ? `DTEND;VALUE=DATE:${day(end)}` : `DTEND:${moment(end)}`, `SUMMARY:${text(e.title)}`,
      ...(e.place ? [`LOCATION:${text(e.place)}`] : []), ...(e.note ? [`DESCRIPTION:${text(e.note)}`] : []), ...(e.url && /^https?:\/\/[^\s]+$/.test(e.url) ? [`URL:${e.url}`] : []), "END:VEVENT");
  }
  return `${[...lines, "END:VCALENDAR"].map(fold).join("\r\n")}\r\n`;
}
/** With a file name it's saved and opened by a calendar. Without one it's a feed. */
export const calendarReply = (body: string, fileName?: string) => new Response(body, { headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=300", ...(fileName && { "content-disposition": `attachment; filename="${fileName.replace(/[^\w-]+/g, "-").slice(0, 60)}.ics"` }) } });
/** Where a press goes to follow a feed. `url` is its whole address. */
export const subscribeLinks = (url: string) => { const webcal = url.replace(/^https?:/, "webcal:"); return { apple: webcal, google: `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}` }; };
