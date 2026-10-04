/** Service worker kiosk: cache app shell, model AI, dan vendor agar tetap berfungsi offline (FR-OFF-02). */
const VERSION = "faceattend-v2";
const SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;

  // API: selalu jaringan (data absensi tidak boleh basi); fallback tidak di-cache.
  if (url.pathname.startsWith("/api/")) return;

  // Model AI & vendor: cache-first (offline kiosk).
  if (url.pathname.startsWith("/models/") || url.pathname.startsWith("/vendor/") || url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(event.request).then((cached) => cached || fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((cache) => cache.put(event.request, copy));
        return res;
      })),
    );
    return;
  }

  // Navigasi & shell: network-first dengan fallback cache.
  if (event.request.mode === "navigate" || url.pathname === "/") {
    event.respondWith(
      fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((cache) => cache.put("/index.html", copy));
        return res;
      }).catch(() => caches.match("/index.html")),
    );
    return;
  }

  // Aset statis lain: stale-while-revalidate.
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const network = fetch(event.request).then((res) => {
        if (res.ok) {
          // Clone harus dibuat sinkron sebelum body dipakai halaman
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put(event.request, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    }),
  );
});
