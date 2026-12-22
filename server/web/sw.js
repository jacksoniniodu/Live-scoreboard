const shell = "courtside-shell-v4";
self.addEventListener("install", (e) =>
  e.waitUntil(caches.open(shell).then((c) => c.addAll(["/", "/app.js", "/commands.js", "/style.css"]))),
);
self.addEventListener("activate", (e) =>
  e.waitUntil(
    Promise.all([
      caches.delete("courtside-shell-v1"),
      caches.delete("courtside-shell-v2"),
      caches.delete("courtside-shell-v3"),
      self.clients.claim(),
    ]),
  ),
);
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (
    e.request.method === "GET" &&
    u.origin === self.location.origin &&
    ["/", "/app.js", "/commands.js", "/style.css"].includes(u.pathname)
  ) {
    e.respondWith(fetch(e.request).catch(() => caches.match(u.pathname, { cacheName: shell })));
  }
});
