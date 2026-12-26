"use client";

import { useEffect, useRef, type ComponentPropsWithoutRef } from "react";

type Props = Omit<ComponentPropsWithoutRef<"dialog">, "open" | "onClose" | "onClick"> & {
  /** Stop showing it. Called for Escape and a click outside; call it from your own buttons too. */
  close: () => void;
};

/** Show it by rendering it. Give it an aria-label or aria-labelledby, and wrap the content in one element that fills it, so a click on the padding doesn't count as outside. */
export function Dialog({ close, children, ...rest }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!ref.current!.open) ref.current!.showModal();
  }, []);
  return (
    <dialog {...rest} ref={ref} onClose={close} onClick={(e) => e.target === ref.current && ref.current.close()}>
      {children}
    </dialog>
  );
}
