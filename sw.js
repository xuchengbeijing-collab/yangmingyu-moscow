// COD8 POS 离线壳 Service Worker (PWA Offline Shell)
// 仅缓存 POS 同源静态核心文件，绝不拦截 Supabase 等跨域 API 请求。

const POS_CACHE_PREFIX = "cod8-pos-shell-";
const POS_CACHE_NAME = `${POS_CACHE_PREFIX}v20261211_05`;

const POS_CORE_ASSETS = [
  "./pos.html",
  "./assets/pos.css",
  "./assets/config.js",
  "./assets/pos-app.js",
  "./mascot.png",
  "./pos-manifest.json"
];

function isPosShellPath(pathname) {
  return (
    pathname.endsWith("/pos.html") ||
    pathname === "/pos.html" ||
    pathname.endsWith("/assets/pos.css") ||
    pathname.endsWith("/assets/config.js") ||
    pathname.endsWith("/assets/pos-app.js") ||
    pathname.endsWith("/mascot.png") ||
    pathname.endsWith("/pos-manifest.json")
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(POS_CACHE_NAME)
      .then((cache) => cache.addAll(POS_CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(POS_CACHE_PREFIX) && k !== POS_CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  // 绝不拦截跨域请求（例如 Supabase API / Auth / Storage）
  if (url.origin !== self.location.origin) return;

  const isPosNav = req.mode === "navigate" && url.pathname.endsWith("/pos.html");
  if (!isPosNav && !isPosShellPath(url.pathname)) return;

  const cacheKey = `${url.origin}${url.pathname}`;

  event.respondWith(
    (async () => {
      const cache = await caches.open(POS_CACHE_NAME);
      try {
        const networkRes = await fetch(req);
        if (networkRes && networkRes.ok && networkRes.type === "basic") {
          cache.put(cacheKey, networkRes.clone()).catch(() => {});
        }
        return networkRes;
      } catch (err) {
        const cached =
          (await cache.match(cacheKey, { ignoreSearch: true })) ||
          (await cache.match(req, { ignoreSearch: true })) ||
          (isPosNav ? await cache.match("./pos.html", { ignoreSearch: true }) : null);
        if (cached) return cached;
        throw err;
      }
    })()
  );
});
