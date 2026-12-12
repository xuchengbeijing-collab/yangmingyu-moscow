// ================= 公共 Supabase 配置与基础工具 =================
const APP_ASSET_VERSION = "20261204";
const SUPABASE_ORIGIN = "https://cknyzylkpravkntgqcgf.supabase.co";
const SUPABASE_URL = `${SUPABASE_ORIGIN}/rest/v1`;
const SUPABASE_STORAGE_BUCKET = "shop-assets";
const PROOF_STORAGE_BUCKET = "payment-proofs";
const SUPABASE_KEY = "sb_publishable_doDI2rTQqOkngzzKMm08yw_mDWm_JWi";
const HEADERS = {
  "apikey": SUPABASE_KEY,
  "Content-Type": "application/json"
};

function escHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  }[c]));
}

function safeHttpUrl(u) {
  const s = String(u || "").trim();
  return /^https?:\/\//i.test(s) ? s : "";
}

function getOrCreateClientToken() {
  const key = "ymg_client_token";
  try {
    let tok = localStorage.getItem(key);
    if (tok && tok.length >= 12) return tok;
    tok = "c_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 12);
    localStorage.setItem(key, tok);
    return tok;
  } catch (e) {
    return "c_" + Math.random().toString(36).slice(2, 14);
  }
}

// ================= 按页面隔离的本地调试者模式（index / pos / admin 互不联动，且仅当前浏览器本地生效） =================
const DEBUG_PAGE_SCOPE = (() => {
  try {
    const p = String(window.location.pathname || "").toLowerCase();
    if (/(?:^|\/)pos(?:\.html)?$/i.test(p)) return "pos";
    if (/(?:^|\/)admin(?:\.html)?$/i.test(p)) return "admin";
  } catch (e) {}
  return "customer";
})();
const GLOBAL_DEBUG_MODE_KEY = `ymg_debug_mode_${DEBUG_PAGE_SCOPE}`;
const LEGACY_ADMIN_DEBUG_KEY = "ymg_admin_debug_mode";
const LEGACY_SESSION_DEBUG_KEY = "ymg_debug_authed";
const GLOBAL_DEBUG_CHANNEL_NAME = `ymg_debug_mode_bc_${DEBUG_PAGE_SCOPE}`;
const globalDebugListeners = new Set();
let globalDebugBroadcastChannel = null;

try {
  if (typeof BroadcastChannel === "function") {
    globalDebugBroadcastChannel = new BroadcastChannel(GLOBAL_DEBUG_CHANNEL_NAME);
  }
} catch (e) {}

function getGlobalDebugMode() {
  try {
    const v = localStorage.getItem(GLOBAL_DEBUG_MODE_KEY);
    if (v === "1" || v === "on") return true;
    if (v === "0" || v === "off") return false;
    if (DEBUG_PAGE_SCOPE === "admin" && localStorage.getItem(LEGACY_ADMIN_DEBUG_KEY) === "on") {
      localStorage.setItem(GLOBAL_DEBUG_MODE_KEY, "1");
      return true;
    }
    if (DEBUG_PAGE_SCOPE !== "admin" && sessionStorage.getItem(LEGACY_SESSION_DEBUG_KEY) === "1") {
      return true;
    }
  } catch (e) {}
  return false;
}

function notifyGlobalDebugListeners(enabled) {
  const on = Boolean(enabled);
  globalDebugListeners.forEach((cb) => {
    try { cb(on); } catch (e) {}
  });
}

function setGlobalDebugMode(enabled, opts = {}) {
  const on = Boolean(enabled);
  const silentBroadcast = Boolean(opts && opts.silentBroadcast);
  try {
    if (on) {
      localStorage.setItem(GLOBAL_DEBUG_MODE_KEY, "1");
      if (DEBUG_PAGE_SCOPE === "admin") {
        localStorage.setItem(LEGACY_ADMIN_DEBUG_KEY, "on");
      }
      sessionStorage.setItem(LEGACY_SESSION_DEBUG_KEY, "1");
    } else {
      localStorage.setItem(GLOBAL_DEBUG_MODE_KEY, "0");
      if (DEBUG_PAGE_SCOPE === "admin") {
        localStorage.setItem(LEGACY_ADMIN_DEBUG_KEY, "off");
      }
      sessionStorage.removeItem(LEGACY_SESSION_DEBUG_KEY);
      sessionStorage.removeItem("ymg_debug_pwd");
    }
  } catch (e) {}
  if (!silentBroadcast && globalDebugBroadcastChannel) {
    try {
      globalDebugBroadcastChannel.postMessage({ enabled: on, scope: DEBUG_PAGE_SCOPE, ts: Date.now() });
    } catch (e) {}
  }
  return on;
}

function applyGlobalDebugModeFromSettingsRows(_rows) {
  // 调试模式已隔离为仅当前浏览器本地按页面生效，不再从云端 settings.global_debug_mode 同步
  return null;
}

async function pushGlobalDebugModeToCloud(_enabled, _opts = {}) {
  // 调试模式已隔离为仅当前浏览器本地按页面生效，禁止推送到云端以免影响其他访客
  return false;
}

async function pullGlobalDebugModeFromCloud(_force = false) {
  return null;
}

function subscribeGlobalDebugMode(callback, _opts = {}) {
  if (typeof callback !== "function") return;
  globalDebugListeners.add(callback);

  const checkLocalNow = () => {
    callback(getGlobalDebugMode());
  };

  window.addEventListener("storage", (e) => {
    if (!e) return;
    if (
      e.key === GLOBAL_DEBUG_MODE_KEY ||
      (DEBUG_PAGE_SCOPE === "admin" && e.key === LEGACY_ADMIN_DEBUG_KEY) ||
      e.key === null
    ) {
      checkLocalNow();
    }
  });

  if (globalDebugBroadcastChannel) {
    globalDebugBroadcastChannel.addEventListener("message", (ev) => {
      if (ev && ev.data && typeof ev.data.enabled === "boolean") {
        if (ev.data.scope && ev.data.scope !== DEBUG_PAGE_SCOPE) return;
        setGlobalDebugMode(ev.data.enabled, { silentBroadcast: true });
        callback(ev.data.enabled);
      } else {
        checkLocalNow();
      }
    });
  }

  window.addEventListener("focus", () => {
    checkLocalNow();
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      checkLocalNow();
    }
  });
}
