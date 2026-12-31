"use client";

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Drawer } from "@base-ui/react/drawer";
import { Menu as Base } from "@base-ui/react/menu";
import { Ellipsis, X } from "lucide-react";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { Button, IconButton } from "./controls";
import { hush } from "./toast";

const wide = "(min-width: 48rem)";
export const useWide = () => useSyncExternalStore((f) => { const m = matchMedia(wide); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, () => matchMedia(wide).matches, () => false);

/**
 * Details, forms and settings: slides up from the bottom of a phone, where it can be swiped away, and
 * sits in the middle of a larger screen. Render it with `open`, so that it can also slide out.
 */
export function Sheet({ open, close, title, actions, footer, children }: { open: boolean; close: () => void; title: string; /** Beside the close button. */ actions?: ReactNode; /** Stays in view at the bottom: the button that saves. */ footer?: ReactNode; children: ReactNode }) {
  const large = useWide();
  useEffect(() => { if (open) hush(); }, [open]); // a message would cover what just opened
  return (
    <Drawer.Root open={open} onOpenChange={(o) => !o && close()} swipeDirection="down">
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-40 bg-black/45 transition-opacity duration-250 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Drawer.Viewport className={`fixed inset-0 z-50 flex justify-center ${large ? "items-center p-6" : "items-end"}`}>
          <Drawer.Popup className={`flex max-h-[min(92dvh,52rem)] w-full max-w-lg flex-col bg-bg text-ink shadow-2xl outline-none transition-[translate,opacity,scale] duration-300 ease-[cubic-bezier(.2,.85,.25,1)] ${large ? "rounded-(--radius) data-ending-style:scale-97 data-ending-style:opacity-0 data-starting-style:scale-97 data-starting-style:opacity-0" : "translate-y-(--drawer-swipe-movement-y) rounded-t-(--radius) data-ending-style:translate-y-full data-starting-style:translate-y-full data-swiping:duration-0"}`}>
            {!large && <div className="mx-auto mt-2.5 h-1.5 w-10 shrink-0 rounded-full bg-ink/20" aria-hidden />}
            <div className="flex shrink-0 items-center gap-1 pt-2 pr-2.5 pb-1 pl-5">
              <Drawer.Title className="min-w-0 flex-1 truncate py-1 text-xl">{title}</Drawer.Title>
              {actions}
              <Drawer.Close render={<IconButton label="Close"><X /></IconButton>} />
            </div>
            <Drawer.Content className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-2 pb-6">{children}</Drawer.Content>
            {footer && <div className="flex shrink-0 gap-3 border-t border-line px-5 py-3 *:flex-1" style={{ paddingBottom: large ? undefined : "calc(env(safe-area-inset-bottom) + .75rem)" }}>{footer}</div>}
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

/** Seldom-used things a row or page can do, behind three dots. What's used every day gets a button of its own. */
export function Menu({ label, items, children }: { label: string; items: ({ text: string; icon?: ReactNode; bad?: boolean; does: () => void } | false | null | undefined)[]; children?: ReactNode }) {
  return (
    <Base.Root>
      <Base.Trigger render={<IconButton label={label}>{children ?? <Ellipsis />}</IconButton>} />
      <Base.Portal>
        <Base.Positioner align="end" sideOffset={4} className="z-60">
          <Base.Popup className="min-w-52 origin-(--transform-origin) rounded-(--radius-s) border border-line bg-raised p-1.5 text-ink shadow-xl outline-none transition-[scale,opacity] duration-120 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0">
            {items.map((i) => i && <Base.Item key={i.text} onClick={i.does} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-[calc(var(--radius-s)*.7)] px-3 font-medium outline-none data-highlighted:bg-ink/7 [&_svg]:size-4.5 ${i.bad ? "text-bad" : ""}`}>{i.icon}{i.text}</Base.Item>)}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

interface Question { title: string; about?: string; yes: string; done: (yes: boolean) => void }
let put: ((q: Question) => void) | undefined;
/** Only for what undo can't bring back. Everything else happens at once, with Undo beside it. */
export const ask = (title: string, yes: string, about?: string) => new Promise<boolean>((done) => (put ? put({ title, about, yes, done }) : done(false)));
/** Rendered once, by the shell. */
export function Asking() {
  const [q, setQ] = useState<Question | null>(null), [open, setOpen] = useState(false);
  put = (next) => (setQ(next), setOpen(true));
  const answer = (yes: boolean) => (q?.done(yes), setOpen(false));
  return (
    <AlertDialog.Root open={open} onOpenChange={(o) => !o && answer(false)}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-60 bg-black/45 transition-opacity data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <AlertDialog.Popup className="fixed top-1/2 left-1/2 z-70 w-[min(24rem,calc(100vw-2rem))] -translate-1/2 rounded-(--radius) bg-raised p-6 text-ink shadow-2xl transition-[scale,opacity] data-ending-style:scale-97 data-ending-style:opacity-0 data-starting-style:scale-97 data-starting-style:opacity-0">
          <AlertDialog.Title className="text-xl">{q?.title}</AlertDialog.Title>
          {q?.about && <AlertDialog.Description className="mt-2 text-soft">{q.about}</AlertDialog.Description>}
          <div className="mt-6 flex justify-end gap-2"><Button look="plain" onClick={() => answer(false)}>Cancel</Button><Button look="bad" onClick={() => answer(true)}>{q?.yes}</Button></div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
