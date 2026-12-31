"use client";

import { useEffect, useRef, useState } from "react";

type Props = {
  /** Called with -1 to 1 on each axis, right and down positive, and 0, 0 on release. */
  onMove: (x: number, y: number) => void;
  /** The area that can be dragged. */
  className?: string;
  baseClassName?: string;
  knobClassName?: string;
  /** How far, in pixels, to drag for full speed. */
  reach?: number;
};

/** The base and knob are centred on the finger; give them a size and colour with the class names. */
export function DragStick({ onMove, className, baseClassName, knobClassName, reach = 48 }: Props) {
  const [stick, setStick] = useState<{ id: number; x: number; y: number; dx: number; dy: number } | null>(null);
  const move = useRef(onMove);
  useEffect(() => {
    move.current = onMove;
  });
  useEffect(() => () => move.current(0, 0), []);

  const stop = (id: number) => {
    if (stick?.id !== id) return;
    setStick(null);
    onMove(0, 0);
  };
  const put = (x: number, y: number) => ({ position: "absolute", left: x, top: y, transform: "translate(-50%, -50%)", pointerEvents: "none" }) as const;
  return (
    <div
      aria-hidden
      className={className}
      style={{ touchAction: "none" }}
      onPointerDown={(e) => {
        if (stick) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const box = e.currentTarget.getBoundingClientRect();
        setStick({ id: e.pointerId, x: e.clientX - box.left, y: e.clientY - box.top, dx: 0, dy: 0 });
      }}
      onPointerMove={(e) => {
        if (stick?.id !== e.pointerId) return;
        const box = e.currentTarget.getBoundingClientRect();
        const [x, y] = [e.clientX - box.left - stick.x, e.clientY - box.top - stick.y];
        const shrink = Math.min(1, reach / (Math.hypot(x, y) || 1));
        setStick({ ...stick, dx: x * shrink, dy: y * shrink });
        onMove((x * shrink) / reach, (y * shrink) / reach);
      }}
      onPointerUp={(e) => stop(e.pointerId)}
      onPointerCancel={(e) => stop(e.pointerId)}
    >
      {stick && (
        <>
          <div className={baseClassName} style={put(stick.x, stick.y)} />
          <div className={knobClassName} style={put(stick.x + stick.dx, stick.y + stick.dy)} />
        </>
      )}
    </div>
  );
}
