"use client";

import { useEffect } from "react";

/** Lets the app open without a connection, by keeping its own files (public/sw.js). */
export function Offline() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    void navigator.serviceWorker.register("/sw.js").then(async () => {
      const [ready] = await Promise.all([navigator.serviceWorker.ready, document.fonts.ready]);
      // What this first page loaded came before there was anyone to keep it.
      ready.active?.postMessage({ keep: ["/", ...performance.getEntriesByType("resource").map((r) => r.name).filter((u) => u.startsWith(`${location.origin}/_next/static/`)), ...[...document.querySelectorAll<HTMLLinkElement>("link[rel~=icon], link[rel=manifest]")].map((l) => l.href)] });
    }, () => {});
  }, []);
  return null;
}
