"use client";

import { useRef } from "react";
import { DragStick } from "@/common/drag-stick";
import type { Action, Input } from "@/engine/input";

/** Radians for each pixel of a drag. */
const TURN = 0.0055;

/** Thumb controls. The two areas lie under everything else, and the buttons on top of them, so nothing is ever covered. */
export function Touch({ input }: { input: Input }) {
  const { actions, look } = input.controls;
  const main = actions.filter((a) => a.touch === "main"), side = actions.filter((a) => a.touch === "side");
  return (
    <div className="absolute inset-0 select-none" style={{ touchAction: "none", WebkitTouchCallout: "none" }}>
      {look && <Drag className="absolute inset-y-0 right-0 z-10 w-[58%]" input={input} />}
      <DragStick onMove={(x, y) => input.touchMove(x, y)} className="absolute bottom-0 left-0 z-10 h-[62%] w-[42%]" reach={52} baseClassName="size-32 rounded-full border-2 border-white/35 bg-black/15" knobClassName="size-14 rounded-full bg-white/70 shadow-lg" />
      <div className="pointer-events-none absolute bottom-0 left-0 z-10 grid size-32 place-items-center rounded-full border-2 border-white/20 text-xs font-semibold text-white/70" style={{ margin: "0 0 calc(env(safe-area-inset-bottom) + 28px) calc(env(safe-area-inset-left) + 22px)" }}>{input.controls.move}</div>
      <div className="pointer-events-none absolute bottom-0 right-0 z-20 flex items-end gap-3" style={{ padding: "0 calc(env(safe-area-inset-right) + 18px) calc(env(safe-area-inset-bottom) + 26px) 0" }}>
        <div className="grid grid-cols-2 gap-3" dir="rtl">{side.map((a) => <Press key={a.id} a={a} input={input} className="size-14 text-xs" />)}</div>
        <div className="flex flex-col items-end gap-3">{main.map((a) => <Press key={a.id} a={a} input={input} className="size-[84px] text-sm" />)}</div>
      </div>
    </div>
  );
}

/** Dragging looks around. */
function Drag({ input, className }: { input: Input; className: string }) {
  const last = useRef<{ id: number; x: number; y: number } | null>(null);
  return <div aria-hidden className={className} style={{ touchAction: "none" }} {...follow(input, last)} />;
}
const follow = (input: Input, last: React.RefObject<{ id: number; x: number; y: number } | null>) => ({
  onPointerDown: (e: React.PointerEvent) => {
    if (last.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    last.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  },
  onPointerMove: (e: React.PointerEvent) => {
    const l = last.current;
    if (l?.id !== e.pointerId) return;
    input.look((e.clientX - l.x) * TURN, (e.clientY - l.y) * TURN);
    last.current = { id: l.id, x: e.clientX, y: e.clientY };
  },
  onPointerUp: (e: React.PointerEvent) => { if (last.current?.id === e.pointerId) last.current = null; },
  onPointerCancel: (e: React.PointerEvent) => { if (last.current?.id === e.pointerId) last.current = null; },
});

/** Held for as long as the finger is down. Sliding off it still aims, so firing and turning take one thumb. */
function Press({ a, input, className }: { a: Action; input: Input; className: string }) {
  const last = useRef<{ id: number; x: number; y: number } | null>(null), drag = follow(input, last);
  const off = (e: React.PointerEvent) => (input.touch(a.id, false), drag.onPointerUp(e));
  return (
    <button type="button" dir="ltr" aria-label={a.label} className={`${className} pointer-events-auto grid shrink-0 place-items-center rounded-full border-2 border-white/45 bg-black/35 px-1 text-center font-bold leading-tight text-white active:scale-95 active:border-white active:bg-[var(--accent)] active:text-[var(--on-accent)]`} style={{ touchAction: "none" }}
      onPointerDown={(e) => (input.touch(a.id, true), drag.onPointerDown(e))} onPointerMove={input.controls.look ? drag.onPointerMove : undefined} onPointerUp={off} onPointerCancel={off} onContextMenu={(e) => e.preventDefault()}>
      {a.label}
    </button>
  );
}
