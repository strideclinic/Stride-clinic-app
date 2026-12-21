// Stride Clinic service worker: shows notifications that arrive while the app is closed, and opens the right place when tapped.
self.addEventListener("message", e => { if (e.data && e.data.ping && e.ports && e.ports[0]) e.ports[0].postMessage("sw2") });
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {} } catch (err) { d = { body: e.data ? e.data.text() : "" } }
  e.waitUntil(self.registration.showNotification(d.title || "Stride Clinic", {
    body: d.body || "", tag: d.tag || undefined, renotify: !!d.tag && !d.quiet, data: { url: d.url || "" },
    icon: "icons/icon-192.png", badge: "icons/icon-192.png", lang: "ar", dir: "rtl"
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "";
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) { try { await c.focus(); c.postMessage({ open: url }); return } catch (err) {} }
    await self.clients.openWindow("./" + (url || ""));
  })());
});
