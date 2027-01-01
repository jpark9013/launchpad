import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { chatWidth, kept, split, USUAL } from "./split.ts";

const KEY = "launchpad-split";

/** The chat next to the app, with the line between them to drag. The chat takes its width from --chat. On a narrow window only one of the two shows, without a line. */
export function Split({ chat, app }: { chat: ReactNode; app: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [wanted, setWanted] = useState(() => kept(localStorage.getItem(KEY)));
  const [room, setRoom] = useState(0);
  /** How far from the line it was taken hold of, so that it doesn't jump. */
  const [held, setHeld] = useState<number | null>(null);
  useLayoutEffect(() => {
    const look = () => setRoom(box.current!.clientWidth / parseFloat(getComputedStyle(document.documentElement).fontSize));
    look();
    const watch = new ResizeObserver(look);
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  const { share, min, max } = split(wanted, room);
  const set = (to: number) => {
    const next = split(to, room).share;
    localStorage.setItem(KEY, String(next));
    setWanted(next);
  };
  const reset = () => (localStorage.removeItem(KEY), setWanted(USUAL));
  const at = (e: PointerEvent) => {
    const { left, width } = box.current!.getBoundingClientRect();
    return (e.clientX - left) / width;
  };
  const take = (e: PointerEvent) => {
    if (e.button) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setHeld(at(e) - share);
  };
  const key = (e: KeyboardEvent) => {
    const to = { ArrowLeft: share - 0.02, ArrowRight: share + 0.02, Home: 0, End: 1 }[e.key];
    if (to !== undefined) (e.preventDefault(), set(to));
  };
  const percent = (n: number) => Math.round(n * 100);
  return (
    <div ref={box} style={{ "--chat": chatWidth(wanted) } as CSSProperties} className={`flex min-h-0 flex-1 max-lg:flex-col ${held === null ? "" : "cursor-col-resize select-none [&_iframe]:pointer-events-none"}`}>
      {chat}
      {/* One pixel to look at and nine to take hold of, most of them on the app's side, clear of the chat's scrollbar. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Width of the chat"
        aria-valuenow={percent(share)}
        aria-valuemin={percent(min)}
        aria-valuemax={percent(max)}
        tabIndex={0}
        title="Drag to resize. Double-click to reset."
        data-held={held === null ? undefined : true}
        onPointerDown={take}
        onPointerMove={(e) => held !== null && set(at(e) - held)}
        onLostPointerCapture={() => setHeld(null)}
        onDoubleClick={reset}
        onKeyDown={key}
        className="relative z-10 w-px shrink-0 cursor-col-resize touch-none bg-line outline-none select-none before:absolute before:inset-y-0 before:-right-1.5 before:-left-0.5 after:absolute after:inset-y-0 after:-inset-x-px hover:after:bg-soft focus-visible:after:bg-ink data-held:after:bg-ink max-lg:hidden"
      />
      {app}
    </div>
  );
}
