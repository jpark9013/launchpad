"use client";

import { type PointerEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

export interface View { x: number; y: number; scale: number }
/** Turns a point on the screen into one on the surface. */
export type Point = (e: { clientX: number; clientY: number }) => { x: number; y: number };

/**
 * A surface without edges: drag to move over it, pinch or scroll to zoom. For boards, trees and plans.
 * Children are placed in its own measure. Something on it that can be dragged itself calls
 * `e.stopPropagation()` on pointerdown.
 */
export function Surface({ view, onView, min = 0.15, max = 4, className = "", onDown, children, over }: { view: View; onView: (v: View) => void; min?: number; max?: number; className?: string; /** A press on the empty surface. Return true to take it, for drawing say, and the surface stays still. */ onDown?: (e: PointerEvent, point: Point) => boolean | void; children: ReactNode; /** Stays put on top: buttons to zoom, tools. */ over?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), touching = useRef(new Map<number, { x: number; y: number }>()), latest = useRef(view);
  useEffect(() => { latest.current = view; });
  const move = (v: View) => { latest.current = v; onView(v); };
  const zoom = (x: number, y: number, by: number, v = latest.current) => { const scale = Math.min(max, Math.max(min, v.scale * by)), k = scale / v.scale; return { x: x - (x - v.x) * k, y: y - (y - v.y) * k, scale }; };
  const at = (e: { clientX: number; clientY: number }) => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  useEffect(() => {
    const e = box.current!, wheel = (w: WheelEvent) => {
      w.preventDefault();
      const p = at(w), v = latest.current;
      move(w.ctrlKey || w.metaKey ? zoom(p.x, p.y, Math.exp(-w.deltaY * 0.01)) : { ...v, x: v.x - w.deltaX, y: v.y - w.deltaY });
    };
    e.addEventListener("wheel", wheel, { passive: false }); // React's own can't stop the page from scrolling
    return () => e.removeEventListener("wheel", wheel);
  });
  const lift = (e: PointerEvent) => void touching.current.delete(e.pointerId);
  return (
    <div ref={box} className={`relative touch-none overflow-hidden select-none ${className}`}
      onPointerDown={(e) => {
        if (e.button > 1 || onDown?.(e, (p) => { const q = at(p), v = latest.current; return { x: (q.x - v.x) / v.scale, y: (q.y - v.y) / v.scale }; })) return;
        (box.current!.setPointerCapture(e.pointerId), touching.current.set(e.pointerId, at(e)));
      }}
      onPointerMove={(e) => {
        const t = touching.current, was = t.get(e.pointerId);
        if (!was) return;
        const now = at(e), other = [...t].find(([id]) => id !== e.pointerId)?.[1], v = latest.current;
        t.set(e.pointerId, now);
        if (!other) return move({ ...v, x: v.x + now.x - was.x, y: v.y + now.y - was.y });
        const far = (p: { x: number; y: number }) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
        move(zoom((now.x + other.x) / 2, (now.y + other.y) / 2, far(now) / far(was), { ...v, x: v.x + (now.x - was.x) / 2, y: v.y + (now.y - was.y) / 2 }));
      }}
      onPointerUp={lift} onPointerCancel={lift}
    >
      <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>{children}</div>
      {over}
    </div>
  );
}
/** The view that shows all of it. */
export function useFit(box: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => { const o = new ResizeObserver(([e]) => setSize({ width: e.contentRect.width, height: e.contentRect.height })); o.observe(box.current!); return () => o.disconnect(); }, [box]);
  return (all: { x: number; y: number; width: number; height: number }, margin = 40): View => { const scale = Math.min(1.5, (size.width - margin * 2) / Math.max(1, all.width), (size.height - margin * 2) / Math.max(1, all.height)); return { scale, x: (size.width - all.width * scale) / 2 - all.x * scale, y: (size.height - all.height * scale) / 2 - all.y * scale }; };
}
