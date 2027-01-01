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

/** The chat's width, by the same rule as split below but left to CSS, so that it's right in the same frame as the window or the text size changes. */
export const chatWidth = (wanted: number) => `clamp(${CHAT}rem, ${wanted * 100}%, max(${CHAT}rem, 100% - ${APP}rem))`;

/** The share the chat gets out of `room`, the whole width in rem, and how far the line can go either way. */
export function split(wanted: number, room: number) {
  // Without room for both, the chat keeps what its prompt box needs, the app has the rest, and the line stays put.
  const tight = CHAT / (room > CHAT ? Math.min(room, CHAT + APP) : CHAT + APP);
  const [min, max] = room > CHAT + APP ? [CHAT / room, 1 - APP / room] : [tight, tight];
  return { share: Math.min(max, Math.max(min, wanted)), min, max };
}
