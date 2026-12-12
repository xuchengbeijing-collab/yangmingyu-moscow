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

// ================= 全站调试者模式联动（index / pos / admin 共享：本地实时 + 云端跨设备同步） =================
const GLOBAL_DEBUG_MODE_KEY = "ymg_global_debug_mode";
const LEGACY_ADMIN_DEBUG_KEY = "ymg_admin_debug_mode";
const LEGACY_SESSION_DEBUG_KEY = "ymg_debug_authed";
const GLOBAL_DEBUG_CHANNEL_NAME = "ymg_global_debug_mode_bc";
const globalDebugListeners = new Set();
let globalDebugBroadcastChannel = null;
let globalDebugLastCloudPullAt = 0;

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
    // 兼容旧版状态：若后台或当前标签页已处于调试模式，自动迁移到全站共享键
    if (
      localStorage.getItem(LEGACY_ADMIN_DEBUG_KEY) === "on" ||
      sessionStorage.getItem(LEGACY_SESSION_DEBUG_KEY) === "1"
    ) {
      localStorage.setItem(GLOBAL_DEBUG_MODE_KEY, "1");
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
      localStorage.setItem(LEGACY_ADMIN_DEBUG_KEY, "on");
      sessionStorage.setItem(LEGACY_SESSION_DEBUG_KEY, "1");
    } else {
      localStorage.setItem(GLOBAL_DEBUG_MODE_KEY, "0");
      localStorage.setItem(LEGACY_ADMIN_DEBUG_KEY, "off");
      sessionStorage.removeItem(LEGACY_SESSION_DEBUG_KEY);
      sessionStorage.removeItem("ymg_debug_pwd");
    }
  } catch (e) {}
  if (!silentBroadcast && globalDebugBroadcastChannel) {
    try {
      globalDebugBroadcastChannel.postMessage({ enabled: on, ts: Date.now() });
    } catch (e) {}
  }
  return on;
}

function applyGlobalDebugModeFromSettingsRows(rows) {
  if (!Array.isArray(rows)) return null;
  const row = rows.find((r) => r && r.key === "global_debug_mode");
  if (!row || row.value === undefined || row.value === null || row.value === "") return null;
  const v = String(row.value).trim().toLowerCase();
  const remoteOn = (v === "1" || v === "true" || v === "on");
  const localOn = getGlobalDebugMode();
  if (remoteOn !== localOn) {
    setGlobalDebugMode(remoteOn, { silentBroadcast: false });
    notifyGlobalDebugListeners(remoteOn);
  }
  return remoteOn;
}

async function pushGlobalDebugModeToCloud(enabled, opts = {}) {
  const on = Boolean(enabled);
  const fetchFn = (opts && typeof opts.fetchFn === "function") ? opts.fetchFn : null;
  const password = (opts && opts.password) ? String(opts.password) : "";
  try {
    if (fetchFn) {
      // POS / Admin 已有员工登录态，直接写入 settings.global_debug_mode（若无直写权限则回落到 RPC）
      const res = await fetchFn(`${SUPABASE_URL}/settings?on_conflict=key`, {
        method: "POST",
        headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify([{ key: "global_debug_mode", value: on ? "1" : "0" }])
      });
      if (res && res.ok) return true;
    }
    // 顾客端或降级路径：走 SECURITY DEFINER RPC（执行 v26/v40 SQL 后支持手机端 ↔ 电脑端双向同步）
    const res = await fetch(`${SUPABASE_URL}/rpc/set_global_debug_mode`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_enabled: on,
        p_password: password
      })
    });
    const data = await res.json().catch(() => null);
    return Boolean(res && res.ok && (!data || data.ok !== false));
  } catch (e) {
    return false;
  }
}

async function pullGlobalDebugModeFromCloud(force = false) {
  const now = Date.now();
  if (!force && (now - globalDebugLastCloudPullAt) < 3000) return null;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
  globalDebugLastCloudPullAt = now;
  try {
    const res = await fetch(`${SUPABASE_URL}/settings?select=key,value&key=eq.global_debug_mode`, {
      headers: HEADERS
    });
    if (!res.ok) return null;
    const rows = await res.json().catch(() => []);
    return applyGlobalDebugModeFromSettingsRows(rows);
  } catch (e) {
    return null;
  }
}

function subscribeGlobalDebugMode(callback, opts = {}) {
  if (typeof callback !== "function") return;
  const syncCloudOnFocus = Boolean(opts && opts.syncCloudOnFocus);
  globalDebugListeners.add(callback);

  const checkLocalNow = () => {
    callback(getGlobalDebugMode());
  };

  window.addEventListener("storage", (e) => {
    if (!e) return;
    if (
      e.key === GLOBAL_DEBUG_MODE_KEY ||
      e.key === LEGACY_ADMIN_DEBUG_KEY ||
      e.key === null
    ) {
      checkLocalNow();
    }
  });

  if (globalDebugBroadcastChannel) {
    globalDebugBroadcastChannel.addEventListener("message", (ev) => {
      if (ev && ev.data && typeof ev.data.enabled === "boolean") {
        setGlobalDebugMode(ev.data.enabled, { silentBroadcast: true });
        callback(ev.data.enabled);
      } else {
        checkLocalNow();
      }
    });
  }

  window.addEventListener("focus", () => {
    checkLocalNow();
    if (syncCloudOnFocus) pullGlobalDebugModeFromCloud(false);
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      checkLocalNow();
      if (syncCloudOnFocus) pullGlobalDebugModeFromCloud(false);
    }
  });
}
