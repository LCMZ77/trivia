const CACHE = "triviador-v1";
const FILES = [
  "./",
  "index.html",
  "app.css",
  "game.js",
  "logic.js",
  "llm.js",
  "questions.js",
  "manifest.json",
  "icon.svg",
  "icon-192.png",
  "icon-512.png",
  "vendor/wllama.js",
  "vendor/wllama.wasm"
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req))
  );
});
