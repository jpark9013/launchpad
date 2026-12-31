import { app } from "@/lib/app";

/** The app's icon, drawn once for every size. Change the drawing to something from this app's own subject. */
export const Mark = ({ size, inset = 0.24 }: { size: number; inset?: number }) => (
  <div style={{ width: size, height: size, display: "flex", alignItems: "center", justifyContent: "center", background: app.color }}>
    <svg width={size * (1 - inset * 2)} height={size * (1 - inset * 2)} viewBox="0 0 24 24" fill="none" stroke={app.onColor} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"><path d="M3 6.5l2 2 3.5-4M13 6.5h8M3 17l2 2 3.5-4M13 17h8" /></svg>
  </div>
);
