// COD8 POS 离线壳 Service Worker (PWA Offline Shell)
// 仅缓存 POS 同源静态核心文件，绝不拦截 Supabase 等跨域 API 请求。

const POS_CACHE_PREFIX = "cod8-pos-shell-";
const POS_CACHE_NAME = `${POS_CACHE_PREFIX}v20261212_15`;

// 离线打开 POS 必需的 6 个核心运行文件
const POS_ESSENTIAL_ASSETS = [
  "./pos.html",
  "./assets/pos.css",
  "./assets/config.js",
  "./assets/receipt-template.js",
  "./assets/feie-wifi-guide.js",
  "./assets/pos-app.js"
];

// 可选的图标与 PWA 清单（缺失或临时失败绝不阻断离线壳安装）
const POS_OPTIONAL_ASSETS = [
  "./mascot.png",
  "./pos-manifest.json"
];

const POS_ALL_ASSETS = [...POS_ESSENTIAL_ASSETS, ...POS_OPTIONAL_ASSETS];

function isPosShellPath(pathname) {
  return (
    pathname.endsWith("/pos.html") ||
    pathname === "/pos.html" ||
    pathname.endsWith("/pos") ||
    pathname === "/pos" ||
    pathname.endsWith("/assets/pos.css") ||
    pathname.endsWith("/assets/config.js") ||
    pathname.endsWith("/assets/receipt-template.js") ||
    pathname.endsWith("/assets/feie-wifi-guide.js") ||
    pathname.endsWith("/assets/pos-app.js") ||
    pathname.endsWith("/mascot.png") ||
    pathname.endsWith("/pos-manifest.json")
  );
}

function getCleanAssetUrl(relPath) {
  const u = new URL(relPath, self.location.href);
  u.search = "";
  u.hash = "";
  return u.href;
}

async function normalizeCacheableResponse(res) {
  if (!res || !res.ok) return null;
  // 若静态托管平台返回重定向响应（如 clean URLs），剥离 redirected 标记以免离线导航报错
  if (res.redirected) {
    const body = await res.arrayBuffer();
    const headers = new Headers(res.headers);
    return new Response(body, {
      status: res.status,
      statusText: res.statusText,
      headers
    });
  }
  return res;
}

async function cacheSingleAsset(cache, relPath) {
  const cleanHref = getCleanAssetUrl(relPath);
  try {
    const req = new Request(cleanHref, { cache: "reload" });
    const res = await fetch(req);
    if (!res || !res.ok) {
      return { asset: relPath, ok: false, status: res ? res.status : 0, error: `HTTP ${res ? res.status : 0}` };
    }
    const cleanRes = await normalizeCacheableResponse(res.clone());
    if (cleanRes) {
      await cache.put(cleanHref, cleanRes);
      return { asset: relPath, ok: true, status: res.status };
    }
    return { asset: relPath, ok: false, status: res.status, error: "响应不可缓存" };
  } catch (err) {
    return { asset: relPath, ok: false, status: 0, error: (err && err.message) ? err.message : "网络请求失败" };
  }
}

async function precachePosShell() {
  const cache = await caches.open(POS_CACHE_NAME);
  // 逐个拉取并写入缓存，绝不使用“一个失败全部作废”的原子 cache.addAll
  const results = await Promise.all(POS_ALL_ASSETS.map((asset) => cacheSingleAsset(cache, asset)));
  return {
    cacheName: POS_CACHE_NAME,
    results
  };
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    precachePosShell()
      .catch(() => null)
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

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }
  if (data.type === "PRECACHE_POS_SHELL") {
    const replyPort = event.ports && event.ports[0];
    event.waitUntil(
      precachePosShell()
        .then((summary) => {
          if (replyPort) replyPort.postMessage({ ok: true, ...summary });
        })
        .catch((err) => {
          if (replyPort) replyPort.postMessage({ ok: false, error: (err && err.message) || "缓存失败" });
        })
    );
  }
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

  const isPosNav = req.mode === "navigate" && (url.pathname.endsWith("/pos.html") || url.pathname.endsWith("/pos"));
  if (!isPosNav && !isPosShellPath(url.pathname)) return;

  const cacheKey = `${url.origin}${url.pathname}`;

  event.respondWith(
    (async () => {
      const cache = await caches.open(POS_CACHE_NAME);
      try {
        const networkRes = await fetch(req);
        if (networkRes && networkRes.ok && (networkRes.type === "basic" || networkRes.type === "default")) {
          normalizeCacheableResponse(networkRes.clone())
            .then((cleanRes) => {
              if (cleanRes) return cache.put(cacheKey, cleanRes);
            })
            .catch(() => {});
        }
        return networkRes;
      } catch (err) {
        const cached =
          (await cache.match(cacheKey, { ignoreSearch: true })) ||
          (await cache.match(req, { ignoreSearch: true })) ||
          (isPosNav ? await cache.match(getCleanAssetUrl("./pos.html"), { ignoreSearch: true }) : null);
        if (cached) return cached;
        throw err;
      }
    })()
  );
});
