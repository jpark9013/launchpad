/** The Mac window offers these operations only to Launchpad's own main frame. */
type Action = { action: "read" | "enable" | "permission" } | { action: "copy"; text: string } | { action: "notify"; title: string; body: string; route: string };
type Bridge = { postMessage<T>(action: Action): Promise<T> };
const mac = (window as Window & { webkit?: { messageHandlers?: { launchpad?: Bridge } } }).webkit?.messageHandlers?.launchpad;

export const copy = (text: string) => mac ? mac.postMessage<void>({ action: "copy", text }) : navigator.clipboard.writeText(text);
export const paste = () => mac ? mac.postMessage<string>({ action: "read" }) : navigator.clipboard.readText();

export async function permission(ask = false): Promise<NotificationPermission> {
  if (mac) return mac.postMessage<NotificationPermission>({ action: ask ? "enable" : "permission" }).catch(() => "denied" as const);
  if (!("Notification" in window)) return "denied";
  return ask ? Notification.requestPermission() : Notification.permission;
}

export function notify(title: string, body: string, route: string) {
  if (mac) void mac.postMessage({ action: "notify", title, body, route }).catch(() => {});
  else if ("Notification" in window && Notification.permission === "granted") {
    new Notification(title, { body, tag: route }).onclick = () => (window.focus(), window.location.hash = route);
  }
}
