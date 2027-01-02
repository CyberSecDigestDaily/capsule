/* Next Piece's service worker. It only shows price-drop alerts: it caches nothing, so the site always loads fresh. */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

// Only addresses on this site: a message can't send you anywhere else.
const local = u => (typeof u === "string" && /^\/(?!\/)/.test(u) ? u : "/");

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = {}; }
  e.waitUntil(self.registration.showNotification(String(d.title || "Next Piece").slice(0, 90), {
    body: String(d.body || "").slice(0, 240), tag: String(d.tag || "next-piece").slice(0, 32), renotify: true,
    icon: "/icon-192.png", badge: "/icon-192.png", data: {url: local(d.url)}
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL(local(e.notification.data && e.notification.data.url), self.location.origin).href;
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({type: "window", includeUncontrolled: true});
    const win = open.find(w => new URL(w.url).origin === self.location.origin);
    if (win) {
      await win.focus();
      win.postMessage({open: url});
    } else {
      await self.clients.openWindow(url);
    }
  })());
});

// The browser renewed its push address: tell the server the new one (your sign-in cookie goes with the request).
self.addEventListener("pushsubscriptionchange", e => {
  const post = (method, body) => fetch("/api/push/sub", {method, credentials: "same-origin", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
  e.waitUntil((async () => {
    const old = e.oldSubscription;
    let sub = e.newSubscription;
    if (!sub) {
      let key = old && old.options && old.options.applicationServerKey;
      if (!key) {
        const s = (await (await fetch("/api/push/key", {credentials: "same-origin"})).json()).key;
        key = Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
      }
      sub = await self.registration.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: key});
    }
    await post("POST", sub.toJSON());
    if (old && old.endpoint !== sub.endpoint) await post("DELETE", {endpoint: old.endpoint});
  })().catch(() => {}));
});
