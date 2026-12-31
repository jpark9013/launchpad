import type { MetadataRoute } from "next";
import { app } from "@/lib/app";

const manifest = (): MetadataRoute.Manifest => ({
  name: app.name, short_name: app.name.slice(0, 12), description: app.about, start_url: "/", display: "standalone", background_color: app.color, theme_color: app.color,
  icons: (["192", "512"] as const).flatMap((s) => (["any", "maskable"] as const).map((purpose) => ({ src: `/icons/${s}`, sizes: `${s}x${s}`, type: "image/png", purpose }))),
});
export default manifest;
