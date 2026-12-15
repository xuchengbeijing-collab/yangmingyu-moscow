// COD8 POS 离线壳 Service Worker (PWA Offline Shell)
// 仅缓存 POS 同源静态核心文件，绝不拦截 Supabase 等跨域 API 请求。

const POS_CACHE_PREFIX = "cod8-pos-shell-";
const POS_CACHE_NAME = `${POS_CACHE_PREFIX}v20261215_03`;

// 离线打开 POS 必需的 6 个核心运行文件
const POS_ESSENTIAL_ASSETS = [
  "./pos.html",
  "./assets/pos.css",
  "./assets/config.js",
  "./assets/receipt-template.js",
  "./assets/feie-wifi-guide.js",
  "./assets/pos-app.js"
];

// 可选的图标、开场动画与 PWA 清单（缺失或临时失败绝不阻断离线壳安装）
const POS_OPTIONAL_ASSETS = [
  "./mascot.png",
  "./pos-manifest.json",
  "./杨铭宇黄焖鸡吉祥鸡开场动画.webp"
];

const POS_ALL_ASSETS = [...POS_ESSENTIAL_ASSETS, ...POS_OPTIONAL_ASSETS];

function isPosShellPath(pathname) {
  let decodedPath = pathname;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch (e) {}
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
    pathname.endsWith("/pos-manifest.json") ||
    decodedPath.endsWith("/杨铭宇黄焖鸡吉祥鸡开场动画.webp")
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

async function fetchWithTimeout(input, init, timeoutMs = 8000) {
  if (typeof AbortController === "undefined") {
    return fetch(input, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...(init || {}), signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function copyAssetFromOldCaches(targetCache, relPath) {
  const cleanHref = getCleanAssetUrl(relPath);
  try {
    const allKeys = await caches.keys();
    const oldKeys = allKeys
      .filter((k) => k.startsWith(POS_CACHE_PREFIX) && k !== POS_CACHE_NAME)
      .sort((a, b) => b.localeCompare(a));
    for (const k of oldKeys) {
      const oldCache = await caches.open(k);
      const hit = (await oldCache.match(cleanHref, { ignoreSearch: true })) || (await oldCache.match(relPath, { ignoreSearch: true }));
      if (hit) {
        await targetCache.put(cleanHref, hit.clone());
        return true;
      }
    }
  } catch (e) {}
  return false;
}

async function cacheSingleAsset(cache, relPath, timeoutMs = 35000) {
  const cleanHref = getCleanAssetUrl(relPath);
  try {
    const req = new Request(cleanHref, { cache: "reload" });
    const res = await fetchWithTimeout(req, null, timeoutMs);
    if (!res || !res.ok) {
      const carried = await copyAssetFromOldCaches(cache, relPath);
      if (carried) return { asset: relPath, ok: true, status: res ? res.status : 0, carried: true };
      return { asset: relPath, ok: false, status: res ? res.status : 0, error: `HTTP ${res ? res.status : 0}` };
    }
    const cleanRes = await normalizeCacheableResponse(res.clone());
    if (cleanRes) {
      await cache.put(cleanHref, cleanRes);
      return { asset: relPath, ok: true, status: res.status };
    }
    const carried = await copyAssetFromOldCaches(cache, relPath);
    if (carried) return { asset: relPath, ok: true, status: res.status, carried: true };
    return { asset: relPath, ok: false, status: res.status, error: "响应不可缓存" };
  } catch (err) {
    // 极慢网/断网超时时，优先沿用旧版可用缓存，绝不让核心 POS 脚本断档
    const carried = await copyAssetFromOldCaches(cache, relPath);
    if (carried) return { asset: relPath, ok: true, status: 0, carried: true };
    const msg = (err && err.name === "AbortError")
      ? "请求超时"
      : ((err && err.message) ? err.message : "网络请求失败");
    return { asset: relPath, ok: false, status: 0, error: msg };
  }
}

async function precachePosShell() {
  const cache = await caches.open(POS_CACHE_NAME);
  const results = [];
  // 先逐个串行缓存 6 个核心运行文件（避免与大体积动画图片争抢极慢网带宽，超时放宽至 35 秒，失败时自动继承旧版缓存）
  for (const asset of POS_ESSENTIAL_ASSETS) {
    results.push(await cacheSingleAsset(cache, asset, 35000));
  }
  // 核心文件全部落盘后，再在后台低优先级缓存可选图标与开场动画
  for (const asset of POS_OPTIONAL_ASSETS) {
    results.push(await cacheSingleAsset(cache, asset, 15000));
  }
  return {
    cacheName: POS_CACHE_NAME,
    results
  };
}

async function hasAllEssentialAssets(cache) {
  for (const asset of POS_ESSENTIAL_ASSETS) {
    const cleanHref = getCleanAssetUrl(asset);
    const hit = (await cache.match(cleanHref, { ignoreSearch: true })) || (await cache.match(asset, { ignoreSearch: true }));
    if (!hit) return false;
  }
  return true;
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
    (async () => {
      const currentCache = await caches.open(POS_CACHE_NAME);
      const isComplete = await hasAllEssentialAssets(currentCache);
      const keys = await caches.keys();
      const oldPosKeys = keys
        .filter((k) => k.startsWith(POS_CACHE_PREFIX) && k !== POS_CACHE_NAME)
        .sort((a, b) => b.localeCompare(a));
      // 仅当新版缓存已包含全部核心文件时才清理所有旧缓存；否则保留最新一份旧缓存作兜底，绝不清空可用离线壳
      const keysToDelete = isComplete ? oldPosKeys : oldPosKeys.slice(1);
      await Promise.all(keysToDelete.map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }
  if (data.type === "CLEAR_SHELL_CACHE") {
    const replyPort = event.ports && event.ports[0];
    event.waitUntil(
      (async () => {
        try {
          const keys = await caches.keys();
          const targets = keys.filter((k) => k.startsWith(POS_CACHE_PREFIX));
          await Promise.all(targets.map((k) => caches.delete(k)));
          if (replyPort) replyPort.postMessage({ ok: true, deleted: targets.length });
        } catch (err) {
          if (replyPort) replyPort.postMessage({ ok: false, error: (err && err.message) || "清理壳缓存失败" });
        }
      })()
    );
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
      const findCachedResponse = async () => {
        const direct =
          (await cache.match(cacheKey, { ignoreSearch: true })) ||
          (await cache.match(req, { ignoreSearch: true })) ||
          (isPosNav ? await cache.match(getCleanAssetUrl("./pos.html"), { ignoreSearch: true }) : null);
        if (direct) return direct;
        // 若新版缓存仍在预热，兜底读取任意已有 POS 离线壳缓存，避免弱网黑屏等待
        const allKeys = await caches.keys();
        const fallbackKeys = allKeys
          .filter((k) => k.startsWith(POS_CACHE_PREFIX) && k !== POS_CACHE_NAME)
          .sort((a, b) => b.localeCompare(a));
        for (const k of fallbackKeys) {
          const oldCache = await caches.open(k);
          const hit =
            (await oldCache.match(cacheKey, { ignoreSearch: true })) ||
            (await oldCache.match(req, { ignoreSearch: true })) ||
            (isPosNav ? await oldCache.match(getCleanAssetUrl("./pos.html"), { ignoreSearch: true }) : null);
          if (hit) return hit;
        }
        return null;
      };

      const findExactCachedResponse = async () => {
        const hit = await cache.match(req.url, { ignoreSearch: false });
        return hit || null;
      };

      const isHeavyOptionalMedia = /\.(webp|png|jpg|jpeg|gif)$/i.test(url.pathname);
      const putFreshResponse = async (networkRes) => {
        if (!networkRes || !networkRes.ok || (networkRes.type !== "basic" && networkRes.type !== "default")) {
          return false;
        }
        const cleanRes1 = await normalizeCacheableResponse(networkRes.clone());
        if (cleanRes1) {
          await cache.put(cacheKey, cleanRes1);
        }
        if (req.url && req.url !== cacheKey) {
          const cleanRes2 = await normalizeCacheableResponse(networkRes.clone());
          if (cleanRes2) {
            await cache.put(req.url, cleanRes2);
          }
        }
        return true;
      };

      const revalidateInBackground = () => {
        // 已缓存的静态大图片/动画无需每次打开都重拉，节省极慢网带宽给核心脚本与同步请求
        if (isHeavyOptionalMedia) return Promise.resolve();
        const netReq = new Request(req.url, { cache: "no-cache" });
        return fetchWithTimeout(netReq, null, 20000)
          .then((networkRes) => putFreshResponse(networkRes))
          .catch(() => {});
      };

      // 1) pos.html 主页面导航：联网时采用短超时（3 秒）网络优先，确保 PWA 打开或点击「刷新界面」立刻拿到最新版；
      //    断网或极慢网超时时秒退回离线壳缓存，绝不黑屏阻塞收银。
      if (isPosNav) {
        try {
          const navReq = new Request(req.url, { cache: "no-cache" });
          const networkRes = await fetchWithTimeout(navReq, null, 3000);
          if (networkRes && networkRes.ok && (networkRes.type === "basic" || networkRes.type === "default")) {
            event.waitUntil(putFreshResponse(networkRes.clone()).catch(() => {}));
            return networkRes;
          }
        } catch (e) {}
        const fallbackNav = await findCachedResponse();
        if (fallbackNav) return fallbackNav;
        return await fetch(req);
      }

      // 2) 带 ?v= 版本号的核心静态资源：优先精确匹配同版本号缓存；若版本号已更新则优先拉取新版，断网再兜底旧缓存
      const hasVersionQuery = Boolean(url.search && !isHeavyOptionalMedia);
      if (hasVersionQuery) {
        const exactCached = await findExactCachedResponse();
        if (exactCached) {
          event.waitUntil(revalidateInBackground());
          return exactCached;
        }
        try {
          const freshReq = new Request(req.url, { cache: "no-cache" });
          const freshRes = await fetchWithTimeout(freshReq, null, 12000);
          if (freshRes && freshRes.ok && (freshRes.type === "basic" || freshRes.type === "default")) {
            event.waitUntil(putFreshResponse(freshRes.clone()).catch(() => {}));
            return freshRes;
          }
        } catch (e) {}
        const staleFallback = await findCachedResponse();
        if (staleFallback) return staleFallback;
      }

      const cached = await findCachedResponse();
      if (cached) {
        // 本地缓存秒开，网络更新放到后台静默完成（弱网绝不阻塞黑屏）
        event.waitUntil(revalidateInBackground());
        return cached;
      }

      // 首次访问尚无缓存时再走网络并写入缓存
      const networkRes = await fetch(req);
      if (networkRes && networkRes.ok && (networkRes.type === "basic" || networkRes.type === "default")) {
        event.waitUntil(putFreshResponse(networkRes.clone()).catch(() => {}));
      }
      return networkRes;
    })()
  );
});
