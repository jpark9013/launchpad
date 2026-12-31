import type { Metadata, Viewport } from "next";
import { app } from "@/lib/app";
import { Offline } from "@/ui/offline";
import "./globals.css";

export const metadata: Metadata = { title: app.name, description: app.about, appleWebApp: { capable: true, title: app.name, statusBarStyle: "default" }, formatDetection: { telephone: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", interactiveWidget: "resizes-content" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: `try{var m=localStorage.getItem("mode");if(m)document.documentElement.dataset.mode=m}catch(e){}` }} /></head>
      <body>{children}<Offline /></body>
    </html>
  );
}
