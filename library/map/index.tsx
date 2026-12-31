"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { Map as Whole, Marker } from "maplibre-gl";

/** A map from OpenFreeMap, without a key or limits on use. It has to keep the credit in its corner, which it shows by itself. */
export interface Pin { id: string; lat: number; lon: number; label: string; /** Any CSS colour. */ color?: string }
export interface MapProps {
  pins?: Pin[];
  /** Joins these in order: a route, a path, a day's walk. */
  line?: { lat: number; lon: number }[];
  /** Where to look while there are no pins. */
  center?: { lat: number; lon: number };
  zoom?: number;
  look?: "liberty" | "bright" | "positron" | "dark";
  chosen?: string | null;
  onChoose?: (id: string) => void;
  /** Pressing somewhere without a pin, for adding one. */
  onPress?: (at: { lat: number; lon: number }) => void;
  className?: string;
  label?: string;
}
/** Give it a height through className. */
export function PlaceMap({ pins = [], line, center, zoom = 12, look = "liberty", chosen, onChoose, onPress, className = "h-80 w-full", label = "Map" }: MapProps) {
  const box = useRef<HTMLDivElement>(null), at = useRef<{ map: Whole; lib: typeof import("maplibre-gl"); marks: Map<string, Marker>; fit: string } | null>(null);
  const [ready, setReady] = useState(false), [failed, setFailed] = useState(false);
  const now = useRef({ onChoose, onPress });
  now.current = { onChoose, onPress };

  useEffect(() => {
    let gone = false, map: Whole | undefined;
    void import("maplibre-gl").then((lib) => {
      if (gone) return;
      lib.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);
      const first = center ?? pins[0] ?? { lat: 20, lon: 0 };
      map = new lib.Map({ container: box.current!, style: `https://tiles.openfreemap.org/styles/${look}`, center: [first.lon, first.lat], zoom: center || pins[0] ? zoom : 1, attributionControl: { compact: true }, cooperativeGestures: matchMedia("(pointer: coarse)").matches });
      map.addControl(new lib.NavigationControl({ showCompass: false }), "top-right");
      map.on("click", (e) => now.current.onPress?.({ lat: e.lngLat.lat, lon: e.lngLat.lng }));
      map.on("load", () => !gone && setReady(true));
      at.current = { map, lib, marks: new Map(), fit: "" };
    }).catch(() => !gone && setFailed(true)); // a browser without WebGL, or offline
    return () => { ((gone = true), map?.remove(), (at.current = null), setReady(false)); };
    // The map is made once for each look; the rest moves in the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [look]);

  const key = JSON.stringify(pins), path = JSON.stringify(line ?? []);
  useEffect(() => {
    if (!ready || !at.current) return;
    const { map, lib, marks } = at.current, wanted = new Set(pins.map((p) => p.id));
    for (const [id, m] of marks) if (!wanted.has(id)) (m.remove(), marks.delete(id));
    for (const p of pins) {
      marks.get(p.id)?.remove();
      const el = document.createElement("button");
      (el.type = "button"), el.setAttribute("aria-label", p.label), (el.title = p.label), el.setAttribute("aria-pressed", String(p.id === chosen));
      Object.assign(el.style, { width: "44px", height: "44px", display: "grid", placeItems: "center", cursor: "pointer", background: "none", border: "0", padding: "0" });
      const dot = document.createElement("span"), size = p.id === chosen ? 26 : 18;
      Object.assign(dot.style, { width: `${size}px`, height: `${size}px`, borderRadius: "50%", background: p.color ?? "#c2410c", border: "3px solid white", boxShadow: "0 1px 5px rgb(0 0 0 / .45)" });
      el.append(dot);
      el.addEventListener("click", (e) => (e.stopPropagation(), now.current.onChoose?.(p.id)));
      marks.set(p.id, new lib.Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map));
    }
    const points: [number, number][] = [...pins, ...(line ?? [])].map((p) => [p.lon, p.lat]), where = JSON.stringify(points);
    // Only when places change, so that choosing one doesn't move the map away from where someone looked.
    if (points.length > 1 && where !== at.current.fit) map.fitBounds(points.reduce((b, p) => b.extend(p), new lib.LngLatBounds(points[0], points[0])), { padding: 56, maxZoom: 15, duration: at.current.fit ? 500 : 0 });
    else if (points.length === 1 && where !== at.current.fit) map.jumpTo({ center: points[0], zoom });
    at.current.fit = where;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, key, path, chosen]);
  useEffect(() => {
    const map = ready ? at.current?.map : null;
    if (!map) return;
    const data = { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: (line ?? []).map((p) => [p.lon, p.lat]) } }, has = map.getSource("line") as { setData?: (d: typeof data) => void } | undefined;
    if (has?.setData) has.setData(data);
    else (map.addSource("line", { type: "geojson", data }), map.addLayer({ id: "line", type: "line", source: "line", paint: { "line-color": "#c2410c", "line-width": 4, "line-opacity": 0.8 }, layout: { "line-cap": "round", "line-join": "round" } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, path]);

  return (
    <div className={`relative ${className}`} role="region" aria-label={label}>
      <div ref={box} style={{ position: "absolute", inset: 0 }} />
      {failed && <ul style={{ position: "absolute", inset: 0, overflow: "auto", padding: "1rem" }}>{pins.map((p) => <li key={p.id}><a href={`https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=15/${p.lat}/${p.lon}`} target="_blank" rel="noreferrer">{p.label}</a></li>)}</ul>}
    </div>
  );
}
