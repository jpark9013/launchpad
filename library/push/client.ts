"use client";

import { useEffect, useState } from "react";

/** `install`: an iPhone or iPad, where only an app on the home screen may notify. `blocked`: turned off for this site in the browser's settings. */
export type PushState = "checking" | "never" | "install" | "blocked" | "off" | "on";
export interface Device { endpoint: string; p256dh: string; auth: string }

const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const asDevice = (s: PushSubscription): Device => { const { endpoint, keys } = s.toJSON(); return { endpoint: endpoint!, p256dh: keys!.p256dh, auth: keys!.auth }; };
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Whether this device gets notifications. The app keeps the list of devices, so turning on and off is told to it through `save` and `forget`. */
export function usePush(publicKey: string) {
  const [state, setState] = useState<PushState>("checking");
  useEffect(() => {
    void (async () => {
      if (!publicKey) return setState("never");
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setState(isApple() && !matchMedia("(display-mode: standalone)").matches ? "install" : "never");
      if (Notification.permission === "denied") return setState("blocked");
      // Without a service worker yet, waiting for one could take forever.
      const at = await navigator.serviceWorker.getRegistration(), has = await at?.pushManager.getSubscription();
      setState(has && Notification.permission === "granted" ? "on" : at ? "off" : "never");
    })().catch(() => setState("never"));
  }, [publicKey]);

  return {
    state,
    /** Call it straight from a press: browsers ask for permission only then. Gives back whether it's on. */
    async turnOn(save: (d: Device) => Promise<unknown>) {
      if ((await Notification.requestPermission()) !== "granted") return (setState(Notification.permission === "denied" ? "blocked" : "off"), false);
      const { pushManager } = await navigator.serviceWorker.ready;
      const old = await pushManager.getSubscription(), key = bytes(publicKey);
      // One made for an earlier key can't be used.
      if (old && new Uint8Array(old.options.applicationServerKey ?? new ArrayBuffer(0)).join() !== key.join()) await old.unsubscribe();
      const now = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      try { await save(asDevice(now)); } catch (e) { await now.unsubscribe(); throw e; }
      return (setState("on"), true);
    },
    async turnOff(forget: (endpoint: string) => Promise<unknown>) {
      const has = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
      if (has) (await forget(has.endpoint), await has.unsubscribe());
      setState("off");
    },
  };
}
