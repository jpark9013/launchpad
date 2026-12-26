/** The least the chat and the app each need, in rem. */
const CHAT = 20;
const APP = 22;
/** The chat's share of the width until the line is moved. */
export const USUAL = 0.42;

/** The share kept from last time, or the usual one if that's missing or makes no sense. */
export function kept(text: string | null) {
  const n = Number(text);
  return n > 0 && n < 1 ? n : USUAL;
}

/** The share the chat gets out of `room`, the whole width in rem, and how far the line can go either way. */
export function split(wanted: number, room: number) {
  // Without room for both, each gives up its part and the line stays put.
  const tight = CHAT / (CHAT + APP);
  const [min, max] = room > CHAT + APP ? [CHAT / room, 1 - APP / room] : [tight, tight];
  return { share: Math.min(max, Math.max(min, wanted)), min, max };
}
