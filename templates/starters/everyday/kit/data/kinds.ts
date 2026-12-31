import { z } from "zod";

/**
 * Everything the app keeps, by kind. This is the one place to add to: a new kind here can be added,
 * changed, undone, kept offline and, where the app is shared, sent to everyone. No tables, no routes.
 *
 * Each field is saved by itself, so two people can change different fields of one thing at once.
 * What may be missing is `.nullish()`, and null clears it. Never keep a running total in a field two
 * people may change at once: keep each movement as a thing of its own and add them up.
 */
export const kinds = {
  section: z.object({ name: z.string().trim().min(1).max(60), place: z.number() }),
  item: z.object({
    title: z.string().trim().min(1).max(200),
    note: z.string().max(5000).nullish(),
    section: z.string().nullish(),
    done: z.boolean(),
    place: z.number(),
    who: z.string().nullish(),
    photo: z.string().nullish(),
  }),
};

export type Kind = keyof typeof kinds;
export type Data<K extends Kind> = z.infer<(typeof kinds)[K]>;

/**
 * What's due on a day ("2026-03-09"), for a reminder that morning. `who` is the id of the one it's for;
 * without it, everyone in the group hears it. Leave a kind out if nothing in it is ever due.
 */
export const due: { [K in Kind]?: (now: Data<K>, day: string) => { text: string; who?: string | null } | null } = {};

/** What belongs in people's own calendars: `start` and `end` are days, or moments in milliseconds. */
export const dates: { [K in Kind]?: (now: Data<K>) => { title: string; start: string | number; end?: string | number; place?: string; note?: string } | null } = {};

/** What the activity list says happened, after the person's name. Null leaves it out. */
export const told: { [K in Kind]: (now: Data<K>, did: { added?: boolean; removed?: boolean; set: Partial<Data<K>> }) => string | null } = {
  section: (s, d) => (d.added ? `added the section ${s.name}` : d.removed ? `removed the section ${s.name}` : d.set.name ? `renamed a section to ${s.name}` : null),
  item: (i, d) => (d.added ? `added ${i.title}` : d.removed ? `removed ${i.title}` : d.set.done !== undefined ? (d.set.done ? `ticked off ${i.title}` : `put ${i.title} back`) : d.set.place !== undefined && !d.set.title ? null : `changed ${i.title}`),
};
