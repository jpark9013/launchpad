// Keeps the app's own files, so that it opens without a connection. Never what the server says about people's data: data/local.ts does that.
const FILES = "files-1", PHOTOS = "photos";
const keep = async (name, request, response) => { if (response.ok) await (await caches.open(name)).put(request, response.clone()); return response; };
const trim = async (name, most) => { const c = await caches.open(name), keys = await c.keys(); await Promise.all(keys.slice(0, Math.max(0, keys.length - most)).map((k) => c.delete(k))); };

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (n !== FILES && n !== PHOTOS) await caches.delete(n);
  await Promise.all([trim(FILES, 250), trim(PHOTOS, 300), self.clients.claim()]);
})()));
self.addEventListener("message", (e) => {
  if (e.data?.keep) e.waitUntil(Promise.all(e.data.keep.map(async (u) => (await caches.match(u)) || fetch(u).then((r) => keep(FILES, u, r)).catch(() => {}))));
  if (e.data === "forget") e.waitUntil(caches.delete(PHOTOS));
});

self.addEventListener("push", (e) => {
  const m = e.data?.json() ?? {};
  e.waitUntil(self.registration.showNotification(m.title ?? "", { body: m.body, tag: m.tag, renotify: Boolean(m.tag), icon: "/icons/192", data: { url: m.url ?? "/" } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url ?? "/", location.origin);
  if (url.origin === location.origin) e.waitUntil(self.clients.matchAll({ type: "window" }).then(async ([open]) => (open ? (await open.navigate(url.href).catch(() => {}), open.focus()) : self.clients.openWindow(url.href))));
});

self.addEventListener("fetch", (e) => {
  const { request } = e, url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (/^\/api\/groups\/[^/]+\/photos\//.test(url.pathname)) return e.respondWith(caches.match(request).then((hit) => hit || fetch(request).then((r) => keep(PHOTOS, request, r))));
  if (url.pathname.startsWith("/api/")) return;
  if (url.pathname.startsWith("/_next/static/")) return e.respondWith(caches.match(request).then((hit) => hit || fetch(request).then((r) => keep(FILES, request, r))));
  if (request.mode === "navigate") return e.respondWith((async () => {
    const page = url.pathname, kept = () => caches.match(page).then((r) => r || caches.match("/"));
    try {
      const slow = new Promise((_, no) => setTimeout(() => no(new Error("slow")), 5000));
      const got = await Promise.race([fetch(request), slow.catch(async (x) => (await caches.match(page)) || new Promise(() => {}))]);
      return got.redirected || !got.ok ? got : await keep(FILES, page, got);
    } catch { return (await kept()) || Response.error(); }
  })());
  if (/^\/(icons|icon|apple-icon|manifest)/.test(url.pathname)) e.respondWith(fetch(request).then((r) => keep(FILES, request, r)).catch(() => caches.match(request).then((r) => r || Response.error())));
});
