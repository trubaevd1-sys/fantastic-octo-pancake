// SolarPredict AI service worker: makes the dashboard installable and readable offline.
// Same-origin GET → network first, cached copy when offline (the last data you saw).
// Fonts / Plotly CDN → cache first. POST (daily run, CSV upload) is never cached.
const CACHE = "solarpredict-v2";
const SHELL = ["./", "static/app.css", "static/app.js", "static/vendor/plotly.min.js", "static/demo.js",
  "manifest.webmanifest", "static/icons/icon-192.png", "static/icons/icon.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) =>
    Promise.allSettled(SHELL.map((u) => c.add(new Request(u, { cache: "reload" }))))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function networkFirst(req) {
  const c = await caches.open(CACHE);
  try {
    const r = await fetch(req);
    if (r.ok) c.put(req, r.clone());
    return r;
  } catch (err) {
    const hit = await c.match(req, { ignoreSearch: false });
    if (hit) return hit;
    if (req.mode === "navigate") { const shell = await c.match("./"); if (shell) return shell; }
    if (req.headers.get("accept")?.includes("json") || /\/(snap|devices|summary|health|predictions|analytics|events|reports|model|uploads|pipeline)/.test(req.url))
      return new Response(JSON.stringify({ error: "offline", message: "Немає з'єднання, а ці дані ще не відкривались на цьому пристрої" }),
        { status: 503, headers: { "Content-Type": "application/json" } });
    throw err;
  }
}

async function cacheFirst(req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok || r.type === "opaque") c.put(req, r.clone());
  return r;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (url.pathname.endsWith("/docs") || url.pathname.endsWith("/openapi.json")) return;
    e.respondWith(networkFirst(req));
  } else if (/fonts\.(googleapis|gstatic)\.com|cdn\.plot\.ly/.test(url.host)) {
    e.respondWith(cacheFirst(req));
  }
});
