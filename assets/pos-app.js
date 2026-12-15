// ================= 商用 POS 收银点单核心逻辑 (pos-app.js) =================
// 核心能力：
//   1. 独立 POS Auth 会话 (ymg_pos_session) 与 RBAC 权限校验（支持店主与运营账号）
//   2. 菜单本地持久化缓存 + 极轻量 settings.menu_version 心跳检查（0 冗余流量）
//   3. 点单数据全本地 IndexedDB 秒存，支持离线出单、改量改价、口味备注、挂单取单
//   4. 会员极速查询/3秒开卡/日常充值 + 原子 RPC 扣款 + 余额不足组合支付/现场秒充
//   5. 每日 22:30 定时自动批量上云、严格递增单号断点续传、交班防漏单双重拦截

const AUTH_SESSION_KEY = "ymg_pos_session";
const AUTH_EMAIL_KEY = "ymg_pos_email";
const POS_STORAGE_KEY_OFFLINE_VAULT = "ymg_pos_offline_vault_v1";
const POS_STORAGE_KEY_OFFLINE_LOCKOUT = "ymg_pos_offline_lockout_v1";
const POS_STORAGE_KEY_PROFILE = "ymg_pos_profile_v1";
const POS_STORAGE_KEY_DEVICE_ID = "ymg_pos_device_id";
const POS_STORAGE_KEY_INSTANCE_ID = "ymg_pos_instance_id";
const POS_STORAGE_KEY_DEVICE_META = "ymg_pos_device_meta_v1";
const POS_OFFLINE_VAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const POS_OFFLINE_PBKDF2_ITERS = 100000;
const POS_OFFLINE_MAX_FAILED_ATTEMPTS = 5;
const POS_OFFLINE_LOCKOUT_MS = 5 * 60 * 1000;

const POS_STORAGE_KEY_MENU = "pos_cache_menu_items";
const POS_STORAGE_KEY_MENU_VER = "pos_cache_menu_version";
const POS_STORAGE_KEY_CAT_ORDER = "pos_cache_category_order";
const POS_STORAGE_KEY_PKG_FEE = "pos_cache_packaging_fee";
const POS_STORAGE_KEY_CNY_RATE = "pos_cache_cny_to_rub";
const POS_STORAGE_KEY_MEMBERS = "pos_cache_members";
const POS_STORAGE_KEY_SYNC_STATE = "pos_sync_state";
const POS_STORAGE_KEY_HOLD_ORDERS = "pos_hold_orders";
const POS_STORAGE_KEY_DAILY_SEQ = "pos_daily_seq";
const POS_STORAGE_KEY_PENDING_MENU_OPS = "pos_pending_menu_ops";
const POS_STORAGE_KEY_CUSTOM_CATS = "ymg_pos_custom_cats_v1";
const POS_STORAGE_KEY_LISTEN = "pos_listen_enabled";
const POS_STORAGE_KEY_VIEWED_ONLINE = "pos_viewed_online_orders";
const POS_STORAGE_KEY_OFFLINE_PERMS = "pos_offline_perms";
const POS_STORAGE_KEY_AUTO_SYNC_TIME = "ymg_pos_auto_sync_time";
const POS_STORAGE_KEY_AUTO_SYNC_INTERVAL = "ymg_pos_auto_sync_interval_min";
const POS_STORAGE_KEY_OFFLINE_MEMBER_DEDUCTS = "ymg_pos_offline_member_deducts_v1";
const POS_STORAGE_KEY_FEIE_PRINTER = "ymg_pos_feie_printer_v1";
const POS_STORAGE_KEY_FEIE_PENDING = "ymg_pos_feie_pending_prints_v1";
const DEBUG_SESSION_KEY = "ymg_debug_authed";

const DEFAULT_POS_OFFLINE_PERMS = {
  online_orders_listen: false,
  online_orders_operate: false,
  members_lookup_consume: false,
  members_recharge: false,
  local_orders_view: false,
  cart_price_edit: false,
  dish_manage: false,
  sync_upload: false
};
function initPosDebugMode() {
  try {
    // 清理历史上可能残留的明文调试密码缓存
    sessionStorage.removeItem("ymg_debug_pwd");
    const p = new URLSearchParams(window.location.search).get("debug");
    if (p === "0" || p === "false") {
      if (typeof setGlobalDebugMode === "function") setGlobalDebugMode(false);
      sessionStorage.removeItem(DEBUG_SESSION_KEY);
      return false;
    }
    if (typeof getGlobalDebugMode === "function") {
      return getGlobalDebugMode();
    }
    return sessionStorage.getItem(DEBUG_SESSION_KEY) === "1";
  } catch (e) {
    return false;
  }
}
let isPosDebugMode = initPosDebugMode();

// 数据库 IndexedDB 配置（存储本地离线账单与设备元数据双备份）
const IDB_NAME = "COD8_POS_LOCAL_DB";
const IDB_VERSION = 2;
const IDB_STORE_ORDERS = "pos_local_orders";
const IDB_STORE_META = "pos_local_meta";

let idb = null;

// Auth 运行时状态
let authSession = null;
let refreshPromise = null;
let currentPosProfile = null;
let posCloudReachable = navigator.onLine !== false;
let posCnyToRubRate = (() => {
  try {
    const v = Number(localStorage.getItem(POS_STORAGE_KEY_CNY_RATE));
    return Number.isFinite(v) && v > 0 ? v : 12;
  } catch (e) {
    return 12;
  }
})();

function getPosCnyToRubRate() {
  return Number.isFinite(posCnyToRubRate) && posCnyToRubRate > 0 ? posCnyToRubRate : 12;
}

function isPosRmbMethod(method) {
  return method === "wechat" || method === "alipay";
}

function convertRubToRmb(rubAmount, rateOverride) {
  const rate = Number(rateOverride) > 0 ? Number(rateOverride) : getPosCnyToRubRate();
  const rub = Math.max(0, Number(rubAmount || 0));
  if (rub <= 0) return 0;
  // POS 微信/支付宝换算人民币：只抹分不抹角（向下截断保留到 1 位小数，大于 0 时最小兜底 0.1）
  const floored = Math.floor((rub / rate) * 10 + 1e-9) / 10;
  return floored > 0 ? Number(floored.toFixed(1)) : 0.1;
}

function formatPosAmount(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return "0";
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

// POS 运行时状态
let posMenuItems = [];
let posCategories = []; // [{ key, label }]
let currentOrderDinersCount = null; // 本单强制确认的就餐人数（0=加单，1~30=真实人数，null=尚未确认）
let posDinersModalDraft = null;
let posDinersEditingFromCheckout = false;
let posDinersFreshInput = true;
let posDinersHintTimer = null;
let isUnifiedPosSyncing = false;
let posCategoryOrder = [];
let posPackagingFee = 100;
let currentCategory = "";
let currentCart = [];
let currentSelectedCartIdx = -1;
let currentDiningMode = "堂食"; // 堂食 / 外卖
let activeMember = null;
let cachedMembersList = [];
let heldOrders = [];
let recheckoutState = null; // { originalOrder, refundedMemberAmount }
let todayOrdersFilter = "all"; // 'all' | 'pending' | 'online'
let posPendingMenuOps = []; // [{ op: 'toggle_avail'|'add_dish'|'edit_dish'|'delete_dish', ... }]
let posCustomCategories = []; // [{ key, label }]
let isDishManageMode = false;
let isQuickSoldoutMode = false;
let isMenuDeleteJiggleMode = false;
let editingDishId = null;
let editingCatKey = "";
const posLongPressState = {
  timer: null,
  suppressClickUntil: 0,
  startX: 0,
  startY: 0,
  dragging: false
};

// 线上来单（index.html）实时监听与默认开启听单播报状态（绝不写入 IndexedDB / 本地待传）
let posListenEnabled = localStorage.getItem(POS_STORAGE_KEY_LISTEN) !== "0";
let onlineIncomingOrders = [];
let hiddenOnlineDebugCount = 0;
let hasLoadedOnlineOrders = false;
let isFetchingOnlineOrders = false;
let lastSeenOnlineOrderId = 0;
let lastRemoteOnlineSignal = "";
let lastFallbackOnlineSignal = "";
let onlineOrdersDateStr = "";
let viewedOnlineOrderIds = new Set();
let viewedOnlineInitializedDate = "";
let unreadHighlightOnlineIds = new Set();
const POS_STORAGE_KEY_AUTO_PRINTED_ONLINE = "ymg_pos_auto_printed_online_v1";
let autoPrintedOnlineOrderIds = new Set();
let autoPrintedOnlineDate = "";
let posOfflinePerms = { ...DEFAULT_POS_OFFLINE_PERMS };
let posAutoSyncTime = { hour: 22, minute: 30 };
let posAutoSyncIntervalMin = 60; // 默认每 1 小时自动批量上云（遇网络不佳自动延缓）
let posAutoSyncPickerMin = 60;
let posAutoSyncDeferredRetryAt = 0;
let pendingOfflineMemberDeducts = [];
let autoSyncPickerHour = 22;
let autoSyncPickerMinute = 30;
let autoSyncWheelsBuilt = false;
let posAudioUnlocked = false;
let posAudioCtx = null;
let posChimeAudioEl = null;
let posKeepAliveAudioEl = null;
let posWakeLock = null;
let posAudioUnlockBound = false;
let lastPosVoiceText = "";
let lastPosVoiceAt = 0;

// 结账状态
let checkoutPayMethod = "member"; // member | cash | card | sbp | split
let splitSubMethod = "cash"; // cash | card | sbp
let quickRecPayMethod = "卢布现金"; // 卢布现金 | 卢布刷卡 | 卢布转账 | 微信 | 支付宝
let activeCheckoutKeypadTarget = "cashPaidInput";
let activeSplitKeypadTarget = "splitCashPaidInput";
let activeRechargeKeypadTarget = "quickRecActual";
let isCheckingOut = false;
let isSyncingOrders = false;

// 软键盘与口味备注弹窗状态
let currentKeypadTarget = null; // 'qty' | 'price'
let keypadReplaceOnFirstInput = false;
let remarkOldValue = "";
let remarkReplacePending = false;
const REMARK_DEFAULT_PLACEHOLDER = "或手动输入特殊要求";

// 定时器句柄
let clockTimer = null;
let menuHeartbeatTimer = null;
let heartbeatInFlight = false;
let lastMembersFetchAt = 0;
let lastPosSettingsCheckAt = 0;
let posCloudFailCount = 0;
let posCloudNextRetryAt = 0;

async function posFetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timer = null;
  let didTimeout = false;
  if (controller) {
    timer = setTimeout(() => {
      didTimeout = true;
      try { controller.abort(); } catch (e) {}
    }, timeoutMs);
  }
  try {
    return await fetch(url, controller ? { ...options, signal: controller.signal } : options);
  } catch (err) {
    if (didTimeout || (err && (err.name === "AbortError" || /aborted/i.test(String(err.message || ""))))) {
      const timeoutErr = new Error(`请求超时（超过 ${Math.max(1, Math.round(timeoutMs / 1000))} 秒），请稍后重试`);
      timeoutErr.code = "REQUEST_TIMEOUT";
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function getLocalTodayDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatLocalDateTime(d = new Date()) {
  const datePart = getLocalTodayDateStr(d);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${datePart} ${hh}:${mm}:${ss}`;
}

// 持久化同步状态对象（严格遵循断点续传与定时防漏交规范）
let posSyncState = {
  last_uploaded_order_id: "",
  last_uploaded_at: "",
  has_pending_orders: false,
  today_date: getLocalTodayDateStr(),
  pending_count: 0,
  last_auto_sync_date: "",
  last_hourly_sync_at: 0,
  sync_deferred: false,
  auto_sync_failed: false
};

// ================= 0. 轻提示与网络状态 UI =================
function showPosToast(msg, type = "info", durationMs = 2800) {
  const box = document.getElementById("posToastBox");
  if (!box) return;
  const el = document.createElement("div");
  el.className = `pos-toast-item ${type}`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s ease";
    setTimeout(() => el.remove(), 260);
  }, durationMs);
}

function isPosOfflineAuthSession() {
  return Boolean(authSession && (authSession.offline_mode || !authSession.access_token));
}

function hasCloudAuthSession() {
  return Boolean(authSession && authSession.access_token && !authSession.offline_mode);
}

function isPosEffectivelyOffline() {
  return navigator.onLine === false || !posCloudReachable;
}

function markPosCloudReachable(reachable) {
  const next = Boolean(reachable);
  const wasUnreachable = !posCloudReachable;
  if (next) {
    posCloudFailCount = 0;
    posCloudNextRetryAt = 0;
  } else {
    posCloudFailCount = Math.min(6, posCloudFailCount + 1);
    // 极慢网/断网时对后台自动心跳做指数退避（15s -> 30s -> 60s），避免每 8 秒反复打满弱网带宽
    const backoffMs = Math.min(60000, 15000 * Math.pow(2, Math.min(posCloudFailCount - 1, 2)));
    posCloudNextRetryAt = Date.now() + backoffMs;
  }
  if (posCloudReachable !== next) {
    posCloudReachable = next;
    updateNetworkStatusUI();
    if (typeof updateMemberUI === "function") updateMemberUI();
    if (typeof updateAutoSyncTimeTipUI === "function") updateAutoSyncTimeTipUI();
  }
  // 当云端从不可达恢复为可达且存在延缓/待上传订单或离线会员扣款时，自动补传
  if (
    next &&
    (wasUnreachable || posSyncState.sync_deferred) &&
    hasCloudAuthSession() &&
    !isSyncingOrders &&
    (posSyncState.pending_count > 0 || (typeof getPendingOfflineMemberDeductsCount === "function" && getPendingOfflineMemberDeductsCount() > 0))
  ) {
    posAutoSyncDeferredRetryAt = 0;
    setTimeout(() => {
      if (!isSyncingOrders && navigator.onLine !== false && posCloudReachable && hasCloudAuthSession()) {
        syncPendingOrders({ isManual: false, triggerSource: "reconnect" });
      }
    }, 1500);
  }
}

function updateNetworkStatusUI() {
  const el = document.getElementById("posNetworkStatus");
  if (!el) return;
  if (navigator.onLine === false) {
    el.className = "pos-tag offline";
    el.textContent = "● 离线模式";
    return;
  }
  if (!posCloudReachable) {
    el.className = "pos-tag offline";
    el.textContent = "● 云端不可达";
    return;
  }
  if (isPosOfflineAuthSession()) {
    el.className = "pos-tag";
    el.style.background = "rgba(245,158,11,0.16)";
    el.style.color = "#FBBF24";
    el.style.borderColor = "rgba(245,158,11,0.45)";
    el.textContent = "● 离线登录 (待云端验证)";
    return;
  }
  el.style.background = "";
  el.style.color = "";
  el.style.borderColor = "";
  el.className = "pos-tag online";
  el.textContent = "● 在线模式";
}

function setSyncBannerState(mode, text) {
  const el = document.getElementById("posAutoSyncBanner");
  if (!el) return;
  if (!mode || !text) {
    el.style.display = "none";
    el.className = "pos-sync-toast";
    el.textContent = "";
    return;
  }
  el.style.display = "inline-flex";
  el.className = `pos-sync-toast ${mode}`;
  el.textContent = text;
}

function updateAutoSyncFailStrip() {
  const strip = document.getElementById("posAutoSyncFailStrip");
  const txt = document.getElementById("posAutoSyncFailText");
  if (!strip) return;
  const offlineDeductCnt = typeof getPendingOfflineMemberDeductsCount === "function" ? getPendingOfflineMemberDeductsCount() : 0;
  const hasPending = posSyncState.pending_count > 0 || offlineDeductCnt > 0;
  if (posSyncState.auto_sync_failed && hasPending) {
    strip.style.display = "flex";
    if (txt) {
      const deductPart = offlineDeductCnt > 0 ? `（含 ${offlineDeductCnt} 笔离线会员扣款待核销）` : "";
      txt.innerHTML = `<svg class="pos-ico" viewBox="0 0 24 24"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> 自动上云因网络不佳已延缓：本地仍有 ${posSyncState.pending_count} 笔待传订单${escHtml(deductPart)}，网络恢复后将自动补传，也可手动点击「立即重传」。`;
    }
  } else {
    strip.style.display = "none";
  }
}

// ================= 1. Supabase Auth 会话、本地离线凭证库与 RBAC 鉴权 =================
function normalizeVaultEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function bytesToHex(bytes) {
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
  const clean = String(hex || "").trim();
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function constantTimeEqualHex(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (!sa || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

async function deriveOfflinePasswordHash(password, saltHex, iterations = POS_OFFLINE_PBKDF2_ITERS) {
  if (!window.crypto || !window.crypto.subtle) return "";
  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    "raw",
    enc.encode(String(password || "")),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await window.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: hexToBytes(saltHex),
      iterations: Number(iterations) || POS_OFFLINE_PBKDF2_ITERS
    },
    baseKey,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

function loadOfflineVault() {
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY_OFFLINE_VAULT);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

function saveOfflineVault(vault) {
  try {
    localStorage.setItem(POS_STORAGE_KEY_OFFLINE_VAULT, JSON.stringify(vault || {}));
  } catch (e) {
    console.warn("保存本地离线凭证库失败:", e);
  }
}

async function saveOfflineCredential(email, password, profile = null) {
  const norm = normalizeVaultEmail(email);
  if (!norm || !password || !window.crypto || !window.crypto.subtle) return false;
  try {
    const saltBytes = new Uint8Array(16);
    window.crypto.getRandomValues(saltBytes);
    const saltHex = bytesToHex(saltBytes);
    const hashHex = await deriveOfflinePasswordHash(password, saltHex, POS_OFFLINE_PBKDF2_ITERS);
    if (!hashHex) return false;
    const vault = loadOfflineVault();
    const now = Date.now();
    vault[norm] = {
      email: norm,
      salt: saltHex,
      hash: hashHex,
      iterations: POS_OFFLINE_PBKDF2_ITERS,
      profile: profile ? {
        role: profile.role || "staff",
        display_name: profile.display_name || "",
        email: profile.email || norm,
        is_active: profile.is_active !== false,
        permissions: (profile.permissions && typeof profile.permissions === "object") ? profile.permissions : {}
      } : null,
      updated_at: now,
      expires_at: now + POS_OFFLINE_VAULT_TTL_MS
    };
    saveOfflineVault(vault);
    return true;
  } catch (e) {
    console.warn("写入本地离线凭证失败:", e);
    return false;
  }
}

function loadOfflineLockoutMap() {
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY_OFFLINE_LOCKOUT);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

function saveOfflineLockoutMap(map) {
  try {
    localStorage.setItem(POS_STORAGE_KEY_OFFLINE_LOCKOUT, JSON.stringify(map || {}));
  } catch (e) {}
}

function formatOfflineLockoutDuration(ms) {
  const totalSec = Math.max(1, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins > 0) {
    return secs > 0 ? `${mins} 分 ${secs} 秒` : `${mins} 分钟`;
  }
  return `${secs} 秒`;
}

function getOfflineLockoutStatus(email) {
  const norm = normalizeVaultEmail(email);
  if (!norm) return { locked: false, remainingMs: 0, count: 0 };
  const map = loadOfflineLockoutMap();
  const rec = map[norm];
  if (!rec || typeof rec !== "object") return { locked: false, remainingMs: 0, count: 0 };
  const now = Date.now();
  if (rec.lockedUntil && rec.lockedUntil > now) {
    return {
      locked: true,
      remainingMs: rec.lockedUntil - now,
      count: Number(rec.count || POS_OFFLINE_MAX_FAILED_ATTEMPTS)
    };
  }
  if (rec.lockedUntil && rec.lockedUntil <= now) {
    delete map[norm];
    saveOfflineLockoutMap(map);
    return { locked: false, remainingMs: 0, count: 0 };
  }
  return { locked: false, remainingMs: 0, count: Number(rec.count || 0) };
}

function recordOfflineLoginFailure(email) {
  const norm = normalizeVaultEmail(email);
  if (!norm) return { locked: false, count: 0, remainingAttempts: POS_OFFLINE_MAX_FAILED_ATTEMPTS, remainingMs: 0 };
  const map = loadOfflineLockoutMap();
  const prev = (map[norm] && typeof map[norm] === "object") ? map[norm] : { count: 0, lockedUntil: 0 };
  const nextCount = Number(prev.count || 0) + 1;
  const now = Date.now();
  let lockedUntil = 0;
  if (nextCount >= POS_OFFLINE_MAX_FAILED_ATTEMPTS) {
    lockedUntil = now + POS_OFFLINE_LOCKOUT_MS;
  }
  map[norm] = { count: nextCount, lockedUntil, updatedAt: now };
  saveOfflineLockoutMap(map);
  return {
    locked: lockedUntil > now,
    count: nextCount,
    remainingAttempts: Math.max(0, POS_OFFLINE_MAX_FAILED_ATTEMPTS - nextCount),
    remainingMs: lockedUntil > now ? lockedUntil - now : 0
  };
}

function clearOfflineLoginFailures(email) {
  const norm = normalizeVaultEmail(email);
  if (!norm) return;
  const map = loadOfflineLockoutMap();
  if (map[norm]) {
    delete map[norm];
    saveOfflineLockoutMap(map);
  }
}

function removeOfflineCredential(email) {
  const norm = normalizeVaultEmail(email);
  if (!norm) return;
  const vault = loadOfflineVault();
  if (vault[norm]) {
    delete vault[norm];
    saveOfflineVault(vault);
  }
  clearOfflineLoginFailures(norm);
}

async function verifyOfflineCredential(email, password) {
  if (!window.crypto || !window.crypto.subtle) {
    return {
      ok: false,
      reason: "NO_CRYPTO",
      message: "当前页面非 HTTPS/本地安全环境，浏览器禁用了本地密码校验，请通过 HTTPS 打开 POS"
    };
  }
  const norm = normalizeVaultEmail(email);
  const vault = loadOfflineVault();
  const entry = vault[norm];
  if (!entry || !entry.salt || !entry.hash) {
    return {
      ok: false,
      reason: "NOT_FOUND",
      message: "该账号尚未在本机联网登录过，首次登录需要联网验证以同步本机凭证"
    };
  }
  if (entry.expires_at && Date.now() > entry.expires_at) {
    return {
      ok: false,
      reason: "EXPIRED",
      message: "该账号本机离线凭证已超过 30 天有效期，请联网重新登录刷新"
    };
  }
  const lockStatus = getOfflineLockoutStatus(norm);
  if (lockStatus.locked) {
    return {
      ok: false,
      reason: "LOCKED",
      message: `离线密码连续错误次数过多，该账号已暂时锁定，请 ${formatOfflineLockoutDuration(lockStatus.remainingMs)} 后重试（或联网登录解锁）`
    };
  }
  try {
    const derived = await deriveOfflinePasswordHash(password, entry.salt, entry.iterations || POS_OFFLINE_PBKDF2_ITERS);
    if (constantTimeEqualHex(derived, entry.hash)) {
      clearOfflineLoginFailures(norm);
      return { ok: true, entry };
    }
    const failState = recordOfflineLoginFailure(norm);
    if (failState.locked) {
      return {
        ok: false,
        reason: "LOCKED",
        message: `离线密码已连续错误 ${POS_OFFLINE_MAX_FAILED_ATTEMPTS} 次，该账号已锁定 5 分钟（联网登录可立即解锁）`
      };
    }
    return {
      ok: false,
      reason: "BAD_PASSWORD",
      message: `离线校验失败：密码错误（剩余 ${failState.remainingAttempts} 次机会；若近期修改过密码，请联网登录更新本机凭证）`
    };
  } catch (e) {
    return { ok: false, reason: "VERIFY_ERROR", message: "本地离线校验异常，请重试" };
  }
}

function loadStoredProfile() {
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY_PROFILE);
    if (!raw) return null;
    const p = JSON.parse(raw);
    return p && typeof p === "object" ? p : null;
  } catch (e) {
    return null;
  }
}

function saveStoredProfile(profile) {
  if (!profile || profile.ok === false) return;
  try {
    localStorage.setItem(POS_STORAGE_KEY_PROFILE, JSON.stringify(profile));
  } catch (e) {}
}

function restoreCachedMembersFromStorage() {
  try {
    const rawMem = localStorage.getItem(POS_STORAGE_KEY_MEMBERS);
    if (rawMem) {
      const parsed = JSON.parse(rawMem);
      if (Array.isArray(parsed)) {
        cachedMembersList = parsed;
        return;
      }
    }
  } catch (e) {}
  cachedMembersList = [];
}

function loadStoredSession() {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (s && s.access_token && s.refresh_token) return s;
    if (s && s.offline_mode && s.email) {
      const vault = loadOfflineVault();
      const entry = vault[normalizeVaultEmail(s.email)];
      if (entry && entry.salt && entry.hash && (!entry.expires_at || Date.now() <= entry.expires_at)) {
        return s;
      }
      localStorage.removeItem(AUTH_SESSION_KEY);
    }
  } catch (e) {}
  return null;
}

function saveAuthSession(data, fallbackEmail = "") {
  const expiresIn = Number(data.expires_in) || 3600;
  const email = (data.user && data.user.email) || fallbackEmail || (authSession && authSession.email) || "";
  authSession = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + expiresIn * 1000,
    email,
    offline_mode: false,
    cloud_expired: false
  };
  localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(authSession));
  if (email) localStorage.setItem(AUTH_EMAIL_KEY, email);
  updateOperatorBadgeUI();
  updateNetworkStatusUI();
  return authSession;
}

function saveOfflineAuthSession(email, profile = null, cloudExpired = false) {
  const norm = normalizeVaultEmail(email) || (authSession && authSession.email) || "";
  authSession = {
    access_token: "",
    refresh_token: "",
    expires_at: 0,
    email: norm,
    offline_mode: true,
    cloud_expired: Boolean(cloudExpired),
    logged_in_at: Date.now()
  };
  localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(authSession));
  if (norm) localStorage.setItem(AUTH_EMAIL_KEY, norm);
  if (profile) {
    currentPosProfile = profile;
    saveStoredProfile(profile);
  }
  restoreCachedMembersFromStorage();
  updateOperatorBadgeUI();
  updateNetworkStatusUI();
  updateMemberUI();
  updateTopSyncStatusUI();
  return authSession;
}

function downgradeSessionToOffline(toastMsg = "") {
  if (!authSession) return;
  if (authSession.offline_mode) return;
  const prevEmail = authSession.email || localStorage.getItem(AUTH_EMAIL_KEY) || "";
  const prevProfile = currentPosProfile || loadStoredProfile();
  saveOfflineAuthSession(prevEmail, prevProfile, true);
  if (toastMsg) showPosToast(toastMsg, "warn", 3800);
}

function isPosStaffLoggedIn() {
  return Boolean(authSession && (authSession.access_token || authSession.offline_mode));
}

function hasPosCapability(capKey) {
  if (!isPosStaffLoggedIn()) return false;
  const prof = currentPosProfile || loadStoredProfile();
  if (!prof || prof.is_active === false) return false;
  if (prof.role === "owner") return true;
  const perms = (prof.permissions && typeof prof.permissions === "object") ? prof.permissions : {};
  switch (capKey) {
    case "online_orders_listen":
      return Boolean(perms.orders_view_today || perms.orders_complete || perms.orders_confirm_pay);
    case "online_orders_operate":
      return Boolean(perms.orders_complete || perms.orders_confirm_pay);
    case "members_lookup_consume":
      return Boolean(perms.members_view || perms.members_consume || perms.members_recharge || perms.members_add_edit);
    case "members_recharge":
      return Boolean(perms.members_recharge || perms.members_add_edit);
    case "local_orders_view":
      return Boolean(perms.orders_view_today || perms.orders_view_today_sum || perms.orders_view_daily);
    case "cart_price_edit":
      return Boolean(perms.menu_edit_price || perms.orders_cancel);
    case "dish_manage":
      return Boolean(perms.menu_toggle_avail || perms.menu_edit || perms.menu_edit_price);
    case "sync_upload":
      return Boolean(perms.orders_view_today || perms.orders_complete || perms.menu_toggle_avail || perms.menu_edit || perms.members_consume);
    default:
      return Boolean(perms[capKey]);
  }
}

function requirePosCapability(capKey, actionDesc = "使用该功能") {
  if (!isPosStaffLoggedIn()) {
    showPosToast(`请先登录店主或运营账号后再${actionDesc}`, "warn", 3200);
    openPosLoginModal(true);
    return false;
  }
  if (!hasPosCapability(capKey)) {
    showPosToast(`当前账号暂无「${actionDesc}」权限，请联系店主在员工权限中开通`, "warn", 3200);
    return false;
  }
  return true;
}

function requirePosStaffAuth(actionDesc = "使用该功能") {
  if (isPosStaffLoggedIn()) return true;
  showPosToast(`请先登录店主或运营账号后再${actionDesc}`, "warn", 3200);
  openPosLoginModal(true);
  return false;
}

function openAdminFromPos() {
  if (!requirePosStaffAuth("进入后台管理")) return;
  if (isPosEffectivelyOffline() || isPosOfflineAuthSession()) {
    showPosToast("后台管理需要联网且完成云端验证后进入", "warn", 3000);
    return;
  }
  window.location.href = "admin.html";
}

function setPosButtonLockedState(el, allowed, unlockedTitle = "") {
  if (!el) return;
  el.classList.toggle("pos-auth-locked", !allowed);
  if (el.dataset.origTitle === undefined) {
    el.dataset.origTitle = unlockedTitle || el.getAttribute("title") || "";
  }
  if (!allowed) {
    el.setAttribute("title", "请先登录店主或运营账号后使用");
  } else if (el.dataset.origTitle) {
    el.setAttribute("title", el.dataset.origTitle);
  }
}

function applyPosAuthRestrictionsUI() {
  const authed = isPosStaffLoggedIn();
  const canListenOnline = hasPosCapability("online_orders_listen");
  const canMemberConsume = hasPosCapability("members_lookup_consume");
  const canMemberRecharge = hasPosCapability("members_recharge");
  const canLocalOrders = hasPosCapability("local_orders_view");
  const canPriceEdit = hasPosCapability("cart_price_edit");
  const canDishManage = hasPosCapability("dish_manage");
  const canSyncUpload = hasPosCapability("sync_upload");

  const guestBanner = document.getElementById("posGuestRestrictedBanner");
  if (guestBanner) {
    guestBanner.style.display = authed ? "none" : "flex";
  }

  setPosButtonLockedState(document.getElementById("btnCartChangePrice"), canPriceEdit);
  setPosButtonLockedState(document.getElementById("btnQuickSoldout"), canDishManage);
  setPosButtonLockedState(document.getElementById("btnToggleDishManage"), canDishManage);
  setPosButtonLockedState(document.getElementById("btnPosMemberMgr"), canMemberRecharge);
  setPosButtonLockedState(document.getElementById("btnPosTodayOrders"), canLocalOrders);
  setPosButtonLockedState(document.getElementById("btnPosCloudSync"), canSyncUpload || canLocalOrders);
  setPosButtonLockedState(document.getElementById("btnPosSyncAllNow"), canSyncUpload);
  setPosButtonLockedState(document.getElementById("btnPosSyncViewOrders"), canLocalOrders);
  setPosButtonLockedState(document.getElementById("btnPosOnlineOrders"), canListenOnline || canLocalOrders);
  setPosButtonLockedState(document.getElementById("btnPosOrderListen"), canListenOnline);
  setPosButtonLockedState(document.getElementById("btnPosPrinterConfig"), authed);
  setPosButtonLockedState(document.getElementById("btnPosGoAdmin"), authed);

  const chkMemBtn = document.getElementById("chkMemberPayBtn");
  if (chkMemBtn) chkMemBtn.style.display = canMemberConsume ? "" : "none";

  const quickCreateBtn = document.getElementById("btnQuickCreateMemberEntry")
    || document.querySelector('#memberSearchModal button[onclick*="openQuickCreateMember"]');
  setPosButtonLockedState(quickCreateBtn, canMemberRecharge);

  if (!canDishManage && (isDishManageMode || isQuickSoldoutMode)) {
    if (typeof exitAllPosMenuModes === "function") exitAllPosMenuModes(true);
  }
}

function clearAuthSession() {
  authSession = null;
  currentPosProfile = null;
  localStorage.removeItem(AUTH_SESSION_KEY);
  localStorage.removeItem(POS_STORAGE_KEY_PROFILE);
  // 退出账号时仅清空内存态，保留 localStorage 中的 pos_cache_members 与离线凭证库，
  // 以便离线换班登录后仍可查询会员并享受会员折扣（离线不可扣余额）。
  activeMember = null;
  cachedMembersList = [];
  if (typeof renderMgrMembersTable === "function") renderMgrMembersTable([]);
  if (typeof renderMemberSearchResults === "function") renderMemberSearchResults([]);
  updateOperatorBadgeUI();
  updateNetworkStatusUI();
  updateMemberUI();
  updateCartSummary();
  updateTopSyncStatusUI();
  closeMemberManagerModal();
  closeTodayOrdersModal();
}

async function refreshAuthSession() {
  if (!authSession || !authSession.refresh_token || authSession.offline_mode) return null;
  if (navigator.onLine === false) return null;
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await posFetchWithTimeout(`${SUPABASE_ORIGIN}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({ refresh_token: authSession.refresh_token })
      }, 8000);
      markPosCloudReachable(true);
      if (!res.ok) {
        if (res.status === 400 || res.status === 401) {
          downgradeSessionToOffline("云端登录令牌已过期，已自动保持离线收银模式（联网后请重新输入密码验证以同步云端）");
        }
        return null;
      }
      const data = await res.json().catch(() => null);
      if (!data || !data.access_token) return null;
      saveAuthSession(data);
      return authSession.access_token;
    } catch (e) {
      // 网络断开或超时绝不踢出当前收银员
      markPosCloudReachable(false);
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function ensureValidAccessToken(forceRefresh = false) {
  if (!authSession) authSession = loadStoredSession();
  if (!authSession || authSession.offline_mode) return null;
  if (!forceRefresh && authSession.expires_at && Date.now() < authSession.expires_at - 90000) {
    return authSession.access_token;
  }
  return await refreshAuthSession();
}

async function authFetch(url, options = {}) {
  let token = await ensureValidAccessToken(false);
  if (!token) {
    const code = isPosOfflineAuthSession() ? "POS_OFFLINE_AUTH_REQUIRED" : "POS_NOT_AUTHENTICATED";
    const err = new Error(code);
    err.code = code;
    throw err;
  }
  const makeHeaders = (tk) => {
    const hdrs = { ...(options.headers || {}) };
    hdrs["apikey"] = SUPABASE_KEY;
    hdrs["Authorization"] = `Bearer ${tk}`;
    if (!hdrs["Content-Type"] && typeof options.body === "string") {
      hdrs["Content-Type"] = "application/json";
    }
    return hdrs;
  };
  const timeoutMs = Number(options.timeoutMs) || 10000;
  const skipOfflineMark = Boolean(options.skipOfflineMark);
  const fetchOptions = { ...options };
  delete fetchOptions.timeoutMs;
  delete fetchOptions.skipOfflineMark;
  let res;
  try {
    res = await posFetchWithTimeout(url, { ...fetchOptions, headers: makeHeaders(token) }, timeoutMs);
    if (!skipOfflineMark) markPosCloudReachable(true);
  } catch (netErr) {
    if (!skipOfflineMark) markPosCloudReachable(false);
    throw netErr;
  }
  if (res.status === 401) {
    const newToken = await ensureValidAccessToken(true);
    if (!newToken) {
      if (authSession && !authSession.offline_mode && navigator.onLine !== false && posCloudReachable) {
        downgradeSessionToOffline("云端会话已失效，已自动切入离线收银模式，请重新输入密码验证后再同步云端");
      }
      const err = new Error("POS_SESSION_EXPIRED");
      err.code = "POS_SESSION_EXPIRED";
      throw err;
    }
    try {
      res = await posFetchWithTimeout(url, { ...fetchOptions, headers: makeHeaders(newToken) }, timeoutMs);
      if (!skipOfflineMark) markPosCloudReachable(true);
    } catch (netErr) {
      if (!skipOfflineMark) markPosCloudReachable(false);
      throw netErr;
    }
  }
  return res;
}

async function loadPosAdminProfile() {
  if (!authSession) {
    updateOperatorBadgeUI();
    return null;
  }
  if (authSession.offline_mode) {
    const vaultEntry = loadOfflineVault()[normalizeVaultEmail(authSession.email)];
    const vaultProfile = (vaultEntry && vaultEntry.profile && typeof vaultEntry.profile === "object")
      ? vaultEntry.profile
      : null;
    if (vaultProfile) {
      currentPosProfile = vaultProfile;
      saveStoredProfile(vaultProfile);
    } else if (!currentPosProfile) {
      currentPosProfile = loadStoredProfile();
    }
    updateOperatorBadgeUI();
    return currentPosProfile;
  }
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/get_my_admin_profile`, {
      method: "POST",
      headers: HEADERS,
      body: "{}",
      timeoutMs: 8000
    });
    if (res.status === 404) {
      currentPosProfile = {
        role: "owner",
        display_name: "店主",
        email: authSession.email || "",
        is_active: true,
        permissions: {}
      };
      saveStoredProfile(currentPosProfile);
      updateOperatorBadgeUI();
      return currentPosProfile;
    }
    const data = await res.json().catch(() => null);
    if (res.ok && data && data.ok) {
      currentPosProfile = data;
      saveStoredProfile(currentPosProfile);
      updateOperatorBadgeUI();
      updateNetworkStatusUI();
      updateTopSyncStatusUI();
      return currentPosProfile;
    }
    if (data && data.ok === false) {
      return { ok: false, error: data.error || "该账号未开通 POS 权限" };
    }
  } catch (e) {
    if (!currentPosProfile) currentPosProfile = loadStoredProfile();
  }
  updateOperatorBadgeUI();
  return currentPosProfile;
}

function updateOperatorBadgeUI() {
  const el = document.getElementById("posOpName");
  const logoutBtn = document.getElementById("btnPosLogout");
  const curInfoEl = document.getElementById("posLoginCurrentInfo");
  let displayLabel = "";
  let roleLabel = "";
  if (currentPosProfile && currentPosProfile.ok !== false && (currentPosProfile.display_name || currentPosProfile.email)) {
    displayLabel = currentPosProfile.display_name || currentPosProfile.email.split("@")[0];
    roleLabel = currentPosProfile.role === "owner" ? "店主" : "运营";
  } else if (authSession && authSession.email) {
    displayLabel = authSession.email.split("@")[0];
  }
  const offlineSuffix = isPosOfflineAuthSession() ? " [离线]" : "";
  if (el) {
    el.textContent = displayLabel ? `收银员：${displayLabel}${offlineSuffix}` : "收银员：未登录 (点击登录)";
  }
  if (curInfoEl) {
    if (authSession) {
      curInfoEl.style.display = "block";
      if (isPosOfflineAuthSession()) {
        curInfoEl.style.background = "#FFFBEB";
        curInfoEl.style.borderColor = "#FCD34D";
        curInfoEl.style.color = "#B45309";
        curInfoEl.textContent = `当前离线登录：${authSession.email || displayLabel}${roleLabel ? `（${roleLabel}）` : ""} — 联网后在此重新输入密码即可恢复云端同步与会员扣款`;
      } else {
        curInfoEl.style.background = "#F0FDF4";
        curInfoEl.style.borderColor = "#86EFAC";
        curInfoEl.style.color = "#15803D";
        curInfoEl.textContent = `当前已登录：${authSession.email || displayLabel}${roleLabel ? `（${roleLabel}）` : ""}`;
      }
    } else {
      curInfoEl.style.display = "none";
      curInfoEl.textContent = "";
    }
  }
  if (logoutBtn) {
    logoutBtn.style.display = authSession ? "inline-flex" : "none";
  }
  applyPosAuthRestrictionsUI();
}

function openPosLoginModal(isRequired = false) {
  const emailEl = document.getElementById("posLoginEmail");
  const pwdEl = document.getElementById("posLoginPwd");
  const errEl = document.getElementById("posLoginError");
  const savedEmail = (authSession && authSession.email) || localStorage.getItem(AUTH_EMAIL_KEY) || "";
  if (emailEl) emailEl.value = savedEmail;
  if (pwdEl) pwdEl.value = "";
  if (errEl) errEl.textContent = "";
  const closeBtn = document.getElementById("btnClosePosLogin");
  const mustLock = Boolean(isRequired || !isPosStaffLoggedIn());
  if (closeBtn) closeBtn.style.display = mustLock ? "none" : "inline-block";
  updateOperatorBadgeUI();
  document.getElementById("posLoginModal").classList.add("open");
}

function closePosLoginModal() {
  if (!isPosStaffLoggedIn()) {
    showPosToast("POS 必须登录员工账号后才可操作", "warn", 2600);
    return;
  }
  document.getElementById("posLoginModal").classList.remove("open");
}

async function submitPosLogin() {
  const email = (document.getElementById("posLoginEmail")?.value || "").trim();
  const pwd = document.getElementById("posLoginPwd")?.value || "";
  const errEl = document.getElementById("posLoginError");
  const btn = document.getElementById("btnPosLoginSubmit");
  if (errEl) errEl.textContent = "";

  if (!email || !pwd) {
    if (errEl) errEl.textContent = "请输入店主或运营账号邮箱和密码";
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = "登录验证中...";
  }
  try {
    const vaultEntry = loadOfflineVault()[normalizeVaultEmail(email)];
    const hasLocalVaultCred = Boolean(
      vaultEntry &&
      vaultEntry.salt &&
      vaultEntry.hash &&
      (!vaultEntry.expires_at || vaultEntry.expires_at > Date.now())
    );
    // 极慢网/离线保护：若本机已有该账号有效离线凭证且已探测到离线/云端不可达，直接 30ms 本地 PBKDF2 放行；
    // 若看似在线但已有本地凭证，云端认证超时缩短至 2.5 秒，超限立即秒切离线登录，绝不让收银员干等 15 秒
    let shouldFallbackOffline = navigator.onLine === false || (hasLocalVaultCred && !posCloudReachable);
    const loginTimeoutMs = hasLocalVaultCred ? 2500 : 7000;

    if (!shouldFallbackOffline) {
      try {
        const res = await posFetchWithTimeout(`${SUPABASE_ORIGIN}/auth/v1/token?grant_type=password`, {
          method: "POST",
          headers: HEADERS,
          body: JSON.stringify({ email, password: pwd })
        }, loginTimeoutMs);
        markPosCloudReachable(true);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.access_token) {
          if (errEl) errEl.textContent = data.error_description || data.msg || "账号或密码错误";
          return;
        }
        saveAuthSession(data, email);
        let prof = null;
        if (hasLocalVaultCred && vaultEntry && vaultEntry.profile && typeof vaultEntry.profile === "object") {
          // 已有本地缓存资料时，先限时 2.5s 尝试刷新，弱网下直接沿用缓存资料放行并在后台补刷
          prof = await Promise.race([
            loadPosAdminProfile(),
            new Promise((resolve) => setTimeout(() => resolve(vaultEntry.profile), 2500))
          ]);
          if (prof === vaultEntry.profile) {
            currentPosProfile = vaultEntry.profile;
            saveStoredProfile(vaultEntry.profile);
            updateOperatorBadgeUI();
            setTimeout(() => { loadPosAdminProfile().catch(() => {}); }, 1500);
          }
        } else {
          prof = await loadPosAdminProfile();
        }
        if (prof && prof.ok === false) {
          removeOfflineCredential(email);
          clearAuthSession();
          if (errEl) errEl.textContent = prof.error || "该账号未开通 POS 登录权限（仅限店主或运营账号）";
          return;
        }
        // 在线登录成功后，立即清除该账号离线锁定计数，并在本地安全缓存 PBKDF2 离线校验凭证
        clearOfflineLoginFailures(email);
        const offlineSaved = await saveOfflineCredential(email, pwd, prof || currentPosProfile);
        restoreCachedMembersFromStorage();
        closePosLoginModal();
        const opDisplayName = (prof && prof.display_name) || email;
        if (offlineSaved) {
          showPosToast(`POS 登录成功：${opDisplayName}（已同步本机离线凭证）`, "success", 3200);
        } else {
          showPosToast(`POS 登录成功：${opDisplayName}，但本机离线凭证未写入（请确认使用 HTTPS 并点顶部自检）`, "warn", 4600);
        }
        refreshOfflineReadiness();
        // 后台非阻塞同步设备码注册、菜单、会员、线上单与本地待传订单，完成后再次刷新离线自检状态
        setTimeout(() => {
          (async () => {
            if (navigator.storage && typeof navigator.storage.persist === "function") {
              navigator.storage.persist().catch(() => {});
            }
            await syncPosDeviceWithCloud({ mode: "auto" }).catch(() => {});
            await checkMenuVersionUpdate(false).catch(() => {});
            await refreshMembersCache(false).catch(() => {});
            await fetchOnlineIncomingOrders(false).catch(() => {});
            if (posSyncState.pending_count > 0 && !isSyncingOrders) {
              syncPendingOrders({ isManual: false, triggerSource: "reconnect" });
            }
            const report = await refreshOfflineReadiness();
            if (report && !report.ready && report.primaryHint) {
              showPosToast(`离线自检提醒：${report.primaryHint}`, "warn", 4800);
            }
          })();
        }, 600);
        return;
      } catch (netErr) {
        markPosCloudReachable(false);
        shouldFallbackOffline = true;
      }
    }

    if (shouldFallbackOffline) {
      const verify = await verifyOfflineCredential(email, pwd);
      if (!verify.ok) {
        if (errEl) errEl.textContent = verify.message || "离线校验失败";
        return;
      }
      saveOfflineAuthSession(email, verify.entry.profile, false);
      closePosLoginModal();
      const nameLabel = (verify.entry.profile && verify.entry.profile.display_name) || email;
      showPosToast(`已离线登录：${nameLabel}（现付/刷卡/转账与会员折扣正常可用，扣余额与上云待联网恢复）`, "warn", 4200);
      refreshOfflineReadiness();
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "登录进入 POS";
    }
  }
}

function clearPosOnlineRuntimeOnLogout() {
  onlineIncomingOrders = [];
  hiddenOnlineDebugCount = 0;
  hasLoadedOnlineOrders = false;
  lastSeenOnlineOrderId = 0;
  lastRemoteOnlineSignal = "";
  lastFallbackOnlineSignal = "";
  unreadHighlightOnlineIds.clear();
  if (typeof updateOnlineOrderBadgeUI === "function") {
    updateOnlineOrderBadgeUI();
  }
}

function posLogout() {
  if (!confirm("确定退出当前 POS 账号登录吗？（本地未上传订单保留，重新登录后可继续上传）")) return;
  clearAuthSession();
  clearPosOnlineRuntimeOnLogout();
  cachedMembersList = [];
  const pwdEl = document.getElementById("posLoginPwd");
  if (pwdEl) pwdEl.value = "";
  updateOperatorBadgeUI();
  refreshOfflineReadiness();
  showPosToast("已退出 POS 账号，请登录员工账号继续操作", "warn");
  openPosLoginModal(true);
}

// ================= 2. IndexedDB 本地数据库初始化与读写 =================
let posUrlRequestedDeviceCode = "";
let posDeviceCloudRuntime = {
  status: "unknown", // unknown | bound | conflict | unmigrated | offline
  errorMessage: "",
  conflictCode: "",
  conflictDetail: "",
  devices: [],
  lastCheckedAt: 0
};
let posDeviceSyncInFlight = null;

let idbInitPromise = null;

function initIndexedDB() {
  if (idb) return Promise.resolve(idb);
  if (idbInitPromise) return idbInitPromise;
  idbInitPromise = new Promise((resolve, reject) => {
    try {
      const request = indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(IDB_STORE_ORDERS)) {
          const store = db.createObjectStore(IDB_STORE_ORDERS, { keyPath: "order_no" });
          store.createIndex("created_at", "created_at", { unique: false });
          store.createIndex("synced", "synced", { unique: false });
        }
        if (!db.objectStoreNames.contains(IDB_STORE_META)) {
          db.createObjectStore(IDB_STORE_META, { keyPath: "key" });
        }
      };
      request.onsuccess = (e) => {
        idb = e.target.result;
        resolve(idb);
      };
      request.onerror = (e) => {
        idbInitPromise = null;
        console.error("IndexedDB 打开失败:", e);
        reject(e);
      };
    } catch (err) {
      idbInitPromise = null;
      console.error("IndexedDB 初始化异常:", err);
      reject(err);
    }
  });
  return idbInitPromise;
}

async function ensureIdbReady() {
  if (idb) return idb;
  try {
    return await initIndexedDB();
  } catch (e) {
    return null;
  }
}

function idbGetMetaValue(key) {
  return new Promise((resolve) => {
    try {
      if (!idb || !idb.objectStoreNames.contains(IDB_STORE_META)) return resolve(null);
      const tx = idb.transaction(IDB_STORE_META, "readonly");
      const store = tx.objectStore(IDB_STORE_META);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
}

function idbSetMetaValue(key, value) {
  return new Promise((resolve) => {
    try {
      if (!idb || !idb.objectStoreNames.contains(IDB_STORE_META)) return resolve(false);
      const tx = idb.transaction(IDB_STORE_META, "readwrite");
      const store = tx.objectStore(IDB_STORE_META);
      store.put({ key, value, updated_at: Date.now() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (e) {
      resolve(false);
    }
  });
}

async function idbSaveOrder(orderObj) {
  const db = await ensureIdbReady();
  if (!db) {
    throw new Error("本地 IndexedDB 账单库未就绪");
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_ORDERS, "readwrite");
    const store = tx.objectStore(IDB_STORE_ORDERS);
    store.put(orderObj);
    tx.oncomplete = () => resolve(true);
    tx.onerror = (e) => reject(e);
  });
}

async function idbGetAllOrders() {
  const db = await ensureIdbReady();
  if (!db) return [];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_ORDERS, "readonly");
    const store = tx.objectStore(IDB_STORE_ORDERS);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = (e) => reject(e);
  });
}

function getMoscowTodayDateStr(d = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Europe/Moscow",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(d);
    const map = {};
    parts.forEach(p => { map[p.type] = p.value; });
    if (map.year && map.month && map.day) {
      return `${map.year}-${map.month}-${map.day}`;
    }
  } catch (e) {}
  return getLocalTodayDateStr(d);
}

function getMoscowCompactYYMMDD(d = new Date()) {
  return getMoscowTodayDateStr(d).replace(/-/g, "").slice(2);
}

// 比较两个 POS / 线上 / 调试单号大小（支持 POS01-261212-0001 / DBG-POS01-261212-0001 / Online-261212-0001 / DBG-Online-261212-0001 及历史格式）
function parseOrderIdParts(orderNo) {
  const s = String(orderNo || "").trim();
  // 1) 多机位新格式（带分隔符）：POS<2~4位设备码>-<YYMMDD>-<4位及以上流水> / DBG-POS<2~4位设备码>-<YYMMDD>-<4位及以上流水>
  const mPosHyphen = s.match(/^(DBG-)?POS([A-Z0-9]{2,4})-(\d{6})-(\d{4,})$/i);
  if (mPosHyphen) {
    return {
      prefix: mPosHyphen[1] ? "DBG" : "POS",
      date: "20" + mPosHyphen[3],
      device: mPosHyphen[2].toUpperCase(),
      seq: parseInt(mPosHyphen[4], 10)
    };
  }
  // 2) 线上自助新格式（带分隔符）：Online-<YYMMDD>-<XXXX> / DBG-Online-<YYMMDD>-<XXXX>
  const mOnlineHyphen = s.match(/^(DBG-)?Online-(\d{6})-(\d+)$/i);
  if (mOnlineHyphen) {
    return {
      prefix: mOnlineHyphen[1] ? "DBG" : "ONLINE",
      date: "20" + mOnlineHyphen[2],
      device: "",
      seq: parseInt(mOnlineHyphen[3], 10)
    };
  }
  // 3) 多机位过渡旧格式：POS01-2612120001 / DBG01-2612120001
  const mMulti = s.match(/^(POS|DBG)([A-Z0-9]{2,4})-(\d{6})(\d{4,})$/i);
  if (mMulti) {
    return {
      prefix: mMulti[1].toUpperCase(),
      date: "20" + mMulti[3],
      device: mMulti[2].toUpperCase(),
      seq: parseInt(mMulti[4], 10)
    };
  }
  // 4) 统一单机历史格式：POSYYMMDD-XXXX / OnlineYYMMDD-XXXX / DBGYYMMDD-XXXX
  const mUnified = s.match(/^(POS|Online|DBG)(\d{6})-(\d+)$/i);
  if (mUnified) {
    return {
      prefix: mUnified[1].toUpperCase(),
      date: "20" + mUnified[2],
      device: "",
      seq: parseInt(mUnified[3], 10)
    };
  }
  const mDev = s.match(/^P(\d{6})-([A-Z0-9]{2,4})-(\d+)$/i);
  if (mDev) return { prefix: "POS", date: "20" + mDev[1], device: mDev[2].toUpperCase(), seq: parseInt(mDev[3], 10) };
  const mPos = s.match(/^P(\d{6})(\d+)$/);
  if (mPos) return { prefix: "POS", date: "20" + mPos[1], device: "", seq: parseInt(mPos[2], 10) };
  const mLegacy = s.match(/^(\d{8})-(\d+)$/);
  if (mLegacy) return { prefix: "POS", date: mLegacy[1], device: "", seq: parseInt(mLegacy[2], 10) };
  return null;
}

function normalizePosDeviceCodeInput(raw) {
  const clean = String(raw || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return /^[A-Z0-9]{2,4}$/.test(clean) ? clean : "";
}

function loadPosDeviceMeta() {
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY_DEVICE_META);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") return parsed;
  } catch (e) {}
  return {};
}

function savePosDeviceMeta(patch = {}) {
  const prev = loadPosDeviceMeta();
  const next = { ...prev, ...patch, updated_at: Date.now() };
  try {
    localStorage.setItem(POS_STORAGE_KEY_DEVICE_META, JSON.stringify(next));
  } catch (e) {}
  idbSetMetaValue("device_meta", next);
  return next;
}

function getOrCreatePosInstanceId() {
  try {
    const existing = String(localStorage.getItem(POS_STORAGE_KEY_INSTANCE_ID) || "").trim();
    if (existing.length >= 8 && existing.length <= 128) return existing;
  } catch (e) {}
  let hex = "";
  try {
    const arr = new Uint8Array(12);
    window.crypto.getRandomValues(arr);
    hex = Array.from(arr, b => b.toString(16).padStart(2, "0")).join("");
  } catch (e) {
    hex = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
  const inst = `pos_${hex}`;
  try {
    localStorage.setItem(POS_STORAGE_KEY_INSTANCE_ID, inst);
  } catch (e) {}
  idbSetMetaValue("instance_id", inst);
  return inst;
}

function persistPosDeviceIdentity(code, metaPatch = {}) {
  const clean = normalizePosDeviceCodeInput(code);
  if (!clean) return "";
  try {
    localStorage.setItem(POS_STORAGE_KEY_DEVICE_ID, clean);
  } catch (e) {}
  idbSetMetaValue("device_code", clean);
  const inst = getOrCreatePosInstanceId();
  savePosDeviceMeta({
    device_code: clean,
    instance_id: inst,
    ...metaPatch
  });
  return clean;
}

function getOrCreatePosDeviceCode() {
  try {
    const existing = normalizePosDeviceCodeInput(localStorage.getItem(POS_STORAGE_KEY_DEVICE_ID));
    if (existing) return existing;
  } catch (e) {}
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  try {
    const arr = new Uint8Array(2);
    window.crypto.getRandomValues(arr);
    code = alphabet[arr[0] % alphabet.length] + alphabet[arr[1] % alphabet.length];
  } catch (e) {
    code = alphabet[Math.floor(Math.random() * alphabet.length)] + alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  const existingMeta = loadPosDeviceMeta();
  persistPosDeviceIdentity(code, {
    source: existingMeta.source || "provisional",
    cloud_bound: Boolean(existingMeta.cloud_bound)
  });
  return code;
}

async function restorePosDeviceIdentityOnBoot() {
  // 1) 先用 IndexedDB 备份恢复可能被浏览器清理的 localStorage 设备码与 instance_id
  let lsInst = "";
  let lsCode = "";
  try {
    lsInst = String(localStorage.getItem(POS_STORAGE_KEY_INSTANCE_ID) || "").trim();
    lsCode = normalizePosDeviceCodeInput(localStorage.getItem(POS_STORAGE_KEY_DEVICE_ID));
  } catch (e) {}
  let lsMeta = loadPosDeviceMeta();

  const [idbInst, idbCode, idbMeta, idbOfflineDeducts] = await Promise.all([
    idbGetMetaValue("instance_id"),
    idbGetMetaValue("device_code"),
    idbGetMetaValue("device_meta"),
    idbGetMetaValue("offline_member_deducts")
  ]);

  if ((!pendingOfflineMemberDeducts || !pendingOfflineMemberDeducts.length) && Array.isArray(idbOfflineDeducts) && idbOfflineDeducts.length) {
    pendingOfflineMemberDeducts = idbOfflineDeducts.filter(x => x && !x.synced && x.order_no && Number(x.member_id) > 0 && Number(x.amount) > 0);
    try { localStorage.setItem(POS_STORAGE_KEY_OFFLINE_MEMBER_DEDUCTS, JSON.stringify(pendingOfflineMemberDeducts)); } catch (e) {}
  }

  if ((!lsInst || lsInst.length < 8) && typeof idbInst === "string" && idbInst.length >= 8) {
    try { localStorage.setItem(POS_STORAGE_KEY_INSTANCE_ID, idbInst); } catch (e) {}
    lsInst = idbInst;
  }
  if (!lsCode && typeof idbCode === "string" && normalizePosDeviceCodeInput(idbCode)) {
    const restored = normalizePosDeviceCodeInput(idbCode);
    try { localStorage.setItem(POS_STORAGE_KEY_DEVICE_ID, restored); } catch (e) {}
    lsCode = restored;
  }
  if ((!lsMeta || !lsMeta.device_code) && idbMeta && typeof idbMeta === "object") {
    lsMeta = { ...idbMeta, ...lsMeta };
    try { localStorage.setItem(POS_STORAGE_KEY_DEVICE_META, JSON.stringify(lsMeta)); } catch (e) {}
  }

  // 确保两者都有值且互相同步
  const inst = getOrCreatePosInstanceId();
  const devCode = getOrCreatePosDeviceCode();
  idbSetMetaValue("instance_id", inst);
  idbSetMetaValue("device_code", devCode);
  if (!lsMeta || !lsMeta.device_code) {
    savePosDeviceMeta({
      device_code: devCode,
      instance_id: inst,
      source: lsMeta.source || (lsCode ? "local_saved" : "provisional"),
      cloud_bound: Boolean(lsMeta.cloud_bound)
    });
  }

  // 2) 解析启动参数 ?dev=01 或 ?device=01（快捷方式固定设备码场景）
  try {
    const params = new URLSearchParams(window.location.search);
    const rawParam = params.get("dev") || params.get("device") || "";
    const urlCode = normalizePosDeviceCodeInput(rawParam);
    if (urlCode) {
      posUrlRequestedDeviceCode = urlCode;
      if (urlCode !== devCode) {
        const pending = await idbGetPendingOrders();
        if (!pending.length) {
          persistPosDeviceIdentity(urlCode, {
            source: "url",
            cloud_bound: false
          });
        } else {
          showPosToast(`当前尚有 ${pending.length} 笔未上传订单（设备码 ${devCode}），已先保留旧码直至上传完成`, "warn", 4200);
        }
      } else {
        savePosDeviceMeta({ source: "url" });
      }
    } else if (rawParam && rawParam.trim()) {
      showPosToast("网址参数 ?dev= 设备码无效（需为 2~4 位字母或数字，如 ?dev=01）", "warn", 3800);
    }
  } catch (e) {}
}

async function fetchRegisteredPosDevices() {
  if (navigator.onLine === false || !hasCloudAuthSession()) return [];
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/list_pos_devices`, {
      method: "POST",
      headers: HEADERS,
      body: "{}",
      timeoutMs: 7000
    });
    if (res.status === 404) return [];
    const data = await res.json().catch(() => null);
    if (res.ok && data && data.ok && Array.isArray(data.devices)) {
      posDeviceCloudRuntime.devices = data.devices;
      return data.devices;
    }
  } catch (e) {}
  return posDeviceCloudRuntime.devices || [];
}

async function syncPosDeviceWithCloud({
  mode = "auto",
  desiredCode = null,
  label = null,
  takeover = false,
  strictDesired = false,
  silent = false
} = {}) {
  if (navigator.onLine === false || !hasCloudAuthSession()) {
    posDeviceCloudRuntime.status = navigator.onLine === false ? "offline" : "unknown";
    return { ok: false, skipped: true };
  }

  if (mode === "auto" && posDeviceSyncInFlight) {
    return await posDeviceSyncInFlight;
  }

  const runTask = async () => {
    const inst = getOrCreatePosInstanceId();
    const localCode = getOrCreatePosDeviceCode();
    const meta = loadPosDeviceMeta();
    const cleanDesired = desiredCode ? normalizePosDeviceCodeInput(desiredCode) : "";
    const effectiveLabel = label !== null ? String(label || "").trim() : String(meta.label || "").trim();

    let sendDesired = cleanDesired || null;
    let sendStrict = Boolean(strictDesired);

    if (mode === "auto") {
      if (posUrlRequestedDeviceCode) {
        sendDesired = posUrlRequestedDeviceCode;
        sendStrict = true;
      } else if (meta.source === "provisional" && !meta.cloud_bound && !/^\d{2,4}$/.test(localCode)) {
        const pending = await idbGetPendingOrders().catch(() => []);
        sendDesired = pending.length > 0 ? localCode : null;
      } else {
        // 已有本机设备码（如 04、01 等数字码或已绑定码）始终作为期望码上报云端，避免被随意刷新
        sendDesired = localCode;
      }
    }

    try {
      const res = await authFetch(`${SUPABASE_URL}/rpc/register_or_verify_pos_device`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({
          p_instance_id: inst,
          p_desired_code: sendDesired,
          p_label: effectiveLabel,
          p_mode: mode,
          p_takeover: Boolean(takeover),
          p_strict_desired: sendStrict
        }),
        timeoutMs: 8000
      });

      if (res.status === 404) {
        posDeviceCloudRuntime.status = "unmigrated";
        posDeviceCloudRuntime.errorMessage = "云端设备同步暂不可用，当前仅在本机保存设备码";
        posDeviceCloudRuntime.lastCheckedAt = Date.now();
        return { ok: false, unmigrated: true };
      }

      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !data.ok) {
        const errCode = (data && data.error) || "DEVICE_VERIFY_FAILED";
        const errMsg = (data && data.message) || `云端设备码校验失败（HTTP ${res.status}）`;
        if (errCode === "DEVICE_CODE_CONFLICT") {
          posDeviceCloudRuntime.status = "conflict";
          posDeviceCloudRuntime.conflictCode = data.conflict_code || sendDesired || localCode;
          posDeviceCloudRuntime.conflictDetail = errMsg;
          posDeviceCloudRuntime.errorMessage = errMsg;
        } else {
          posDeviceCloudRuntime.errorMessage = errMsg;
        }
        posDeviceCloudRuntime.lastCheckedAt = Date.now();
        await fetchRegisteredPosDevices();
        renderPosDeviceBindPanel();
        if (!silent) {
          showPosToast(errMsg, "warn", 4600);
        }
        return data || { ok: false, error: errCode, message: errMsg };
      }

      const confirmedCode = normalizePosDeviceCodeInput(data.device_code) || localCode;
      const codeChanged = confirmedCode !== localCode;
      const nextSource = mode === "manual"
        ? "manual"
        : (posUrlRequestedDeviceCode && confirmedCode === posUrlRequestedDeviceCode ? "url" : "cloud_auto");

      persistPosDeviceIdentity(confirmedCode, {
        source: nextSource,
        label: effectiveLabel,
        cloud_bound: true,
        cloud_checked_at: Date.now()
      });

      posDeviceCloudRuntime.status = "bound";
      posDeviceCloudRuntime.errorMessage = "";
      posDeviceCloudRuntime.conflictCode = "";
      posDeviceCloudRuntime.conflictDetail = "";
      posDeviceCloudRuntime.lastCheckedAt = Date.now();

      if (codeChanged) {
        await syncDailySeqWithIndexedDB();
        if (data.reassigned_from_collision && !silent) {
          showPosToast(
            `防撞车提示：原临时码「${data.previous_attempted_code || localCode}」已被占用，云端已自动分配新设备码「${confirmedCode}」`,
            "warn",
            5200
          );
        } else if (mode === "manual" && !silent) {
          showPosToast(`本机设备码已绑定为：${confirmedCode}`, "success", 3200);
        }
      } else if (mode === "manual" && !silent) {
        showPosToast(`已更新本机云端登记（设备码：${confirmedCode}）`, "success", 3000);
      }

      await fetchRegisteredPosDevices();
      renderPosDeviceBindPanel();
      return data;
    } catch (e) {
      posDeviceCloudRuntime.errorMessage = (e && e.message) || "网络异常，暂未完成云端设备查重";
      posDeviceCloudRuntime.lastCheckedAt = Date.now();
      return { ok: false, error: "NETWORK_ERROR" };
    }
  };

  if (mode === "auto") {
    posDeviceSyncInFlight = runTask().finally(() => {
      posDeviceSyncInFlight = null;
    });
    return await posDeviceSyncInFlight;
  }
  return await runTask();
}

function getPosDeviceShortcutUrl(code = getOrCreatePosDeviceCode()) {
  try {
    const u = new URL(window.location.href);
    u.searchParams.set("dev", normalizePosDeviceCodeInput(code) || "01");
    u.hash = "";
    return u.toString();
  } catch (e) {
    return `pos.html?dev=${encodeURIComponent(normalizePosDeviceCodeInput(code) || "01")}`;
  }
}

async function copyPosDeviceShortcutUrl() {
  const code = getOrCreatePosDeviceCode();
  const url = getPosDeviceShortcutUrl(code);
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(url);
      showPosToast(`已复制设备 ${code} 专属地址：${url}`, "success", 3600);
      return;
    }
  } catch (e) {}
  window.prompt(`请复制当前设备（${code}）专属启动链接：`, url);
}

async function submitPosDeviceBindingForm() {
  if (!isCurrentPosOwner()) {
    showPosToast("仅店主 (owner) 账号可修改或接管本机设备码", "warn", 3200);
    return;
  }
  const codeInp = document.getElementById("posDeviceCodeInput");
  const labelInp = document.getElementById("posDeviceLabelInput");
  const takeoverChk = document.getElementById("posDeviceTakeoverChk");
  const saveBtn = document.getElementById("btnPosDeviceSave");
  const rawCode = codeInp ? codeInp.value : "";
  const cleanCode = normalizePosDeviceCodeInput(rawCode);
  const label = labelInp ? labelInp.value.trim() : "";
  const takeover = Boolean(takeoverChk && takeoverChk.checked);

  if (!cleanCode) {
    showPosToast("设备码必须为 2~4 位大写字母或数字（如 01、02、A1）", "warn", 3400);
    if (codeInp) codeInp.focus();
    return;
  }

  const currentCode = getOrCreatePosDeviceCode();
  const pending = await idbGetPendingOrders().catch(() => []);
  if (cleanCode !== currentCode && pending.length > 0) {
    const proceed = window.confirm(
      `本机当前尚有 ${pending.length} 笔未上传订单使用旧设备码「${currentCode}」。\n更改为「${cleanCode}」不会丢失已开订单，后续新开单将改用 ${cleanCode}。建议先备份上传，是否仍继续修改？`
    );
    if (!proceed) return;
  }

  if (navigator.onLine === false || !hasCloudAuthSession()) {
    showPosToast("修改并查重绑定设备码需要联网且在线登录店主账号（当前离线不可查重）", "warn", 4000);
    return;
  }

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "查重绑定中...";
  }
  try {
    const res = await syncPosDeviceWithCloud({
      mode: "manual",
      desiredCode: cleanCode,
      label,
      takeover,
      strictDesired: true,
      silent: false
    });
    if (res && res.ok) {
      if (takeoverChk) takeoverChk.checked = false;
      await refreshOfflineReadiness();
    } else {
      renderPosDeviceBindPanel();
    }
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "查重并绑定";
    }
  }
}

function compareOrderIds(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (sa === sb) return 0;
  const pa = parseOrderIdParts(sa);
  const pb = parseOrderIdParts(sb);
  if (pa && pb) {
    if (pa.date !== pb.date) return pa.date < pb.date ? -1 : 1;
    if (pa.seq !== pb.seq) return pa.seq - pb.seq;
    if (pa.device !== pb.device) return pa.device < pb.device ? -1 : 1;
    return sa < sb ? -1 : 1;
  }
  return sa < sb ? -1 : 1;
}

async function idbDeleteOrder(orderNo) {
  if (!orderNo) return false;
  const db = await ensureIdbReady();
  if (!db) return false;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_ORDERS, "readwrite");
    const store = tx.objectStore(IDB_STORE_ORDERS);
    store.delete(orderNo);
    tx.oncomplete = () => resolve(true);
    tx.onerror = (e) => reject(e);
  });
}

async function idbGetPendingOrders() {
  const all = await idbGetAllOrders();
  // 按创建时间升序 + 单号升序排列，确保断点续传严格递增
  return all
    .filter(o => !o.synced)
    .sort((a, b) => {
      const ta = new Date(a.created_at || 0).getTime();
      const tb = new Date(b.created_at || 0).getTime();
      if (ta !== tb) return ta - tb;
      return compareOrderIds(a.order_no, b.order_no);
    });
}

async function idbMarkOrdersSynced(orderNos) {
  if (!orderNos || !orderNos.length) return true;
  const db = await ensureIdbReady();
  if (!db) return true;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE_ORDERS, "readwrite");
    const store = tx.objectStore(IDB_STORE_ORDERS);
    const nowIso = new Date().toISOString();
    orderNos.forEach(no => {
      const getReq = store.get(no);
      getReq.onsuccess = () => {
        const data = getReq.result;
        if (data) {
          data.synced = true;
          data.synced_at = nowIso;
          store.put(data);
        }
      };
    });
    tx.oncomplete = () => resolve(true);
    tx.onerror = (e) => reject(e);
  });
}

// ================= 3. 状态持久化与单号自增管理 =================
function loadPersistedStates() {
  try {
    const rawSync = localStorage.getItem(POS_STORAGE_KEY_SYNC_STATE);
    if (rawSync) {
      const parsed = JSON.parse(rawSync);
      // 兼容旧字段 last_uploaded_order_no -> last_uploaded_order_id
      if (parsed.last_uploaded_order_no && !parsed.last_uploaded_order_id) {
        parsed.last_uploaded_order_id = parsed.last_uploaded_order_no;
      }
      posSyncState = Object.assign(posSyncState, parsed);
    }
    posSyncState.today_date = getLocalTodayDateStr();

    const rawHold = localStorage.getItem(POS_STORAGE_KEY_HOLD_ORDERS);
    if (rawHold) heldOrders = JSON.parse(rawHold);
    updateHoldBadge();

    try {
      const rawPerms = localStorage.getItem(POS_STORAGE_KEY_OFFLINE_PERMS);
      if (rawPerms) {
        const parsedPerms = JSON.parse(rawPerms);
        if (parsedPerms && typeof parsedPerms === "object") {
          posOfflinePerms = { ...DEFAULT_POS_OFFLINE_PERMS, ...parsedPerms };
        }
      }
    } catch (e) {}

    if (hasPosCapability("members_lookup_consume") || hasPosCapability("members_recharge")) {
      const rawMem = localStorage.getItem(POS_STORAGE_KEY_MEMBERS);
      if (rawMem) cachedMembersList = JSON.parse(rawMem);
    } else {
      cachedMembersList = [];
    }

    const rawMenu = localStorage.getItem(POS_STORAGE_KEY_MENU);
    if (rawMenu) posMenuItems = JSON.parse(rawMenu);

    const rawCatOrder = localStorage.getItem(POS_STORAGE_KEY_CAT_ORDER);
    if (rawCatOrder) posCategoryOrder = JSON.parse(rawCatOrder);

    const rawCustomCats = localStorage.getItem(POS_STORAGE_KEY_CUSTOM_CATS);
    if (rawCustomCats) {
      const parsedCats = JSON.parse(rawCustomCats);
      if (Array.isArray(parsedCats)) posCustomCategories = parsedCats;
    }

    const rawPkg = localStorage.getItem(POS_STORAGE_KEY_PKG_FEE);
    if (rawPkg !== null && !isNaN(Number(rawPkg))) {
      posPackagingFee = Math.max(0, Math.round(Number(rawPkg)));
    }

    const rawMenuOps = localStorage.getItem(POS_STORAGE_KEY_PENDING_MENU_OPS);
    if (rawMenuOps) posPendingMenuOps = JSON.parse(rawMenuOps) || [];
    updatePosSyncMenuButtonUI();

    try {
      const rawSyncInterval = localStorage.getItem(POS_STORAGE_KEY_AUTO_SYNC_INTERVAL);
      if (rawSyncInterval !== null && rawSyncInterval !== "") {
        const iv = Math.floor(Number(rawSyncInterval));
        if ([30, 60, 120, 180].includes(iv)) {
          posAutoSyncIntervalMin = iv;
          posAutoSyncPickerMin = iv;
        }
      }
    } catch (e) {}

    try {
      const rawOfflineDeducts = localStorage.getItem(POS_STORAGE_KEY_OFFLINE_MEMBER_DEDUCTS);
      if (rawOfflineDeducts) {
        const parsedDeducts = JSON.parse(rawOfflineDeducts);
        if (Array.isArray(parsedDeducts)) {
          pendingOfflineMemberDeducts = parsedDeducts.filter(x => x && !x.synced && x.order_no && Number(x.member_id) > 0 && Number(x.amount) > 0);
        }
      }
    } catch (e) {}

    updateAutoSyncTimeTipUI();
  } catch (e) {
    console.warn("读取本地缓存出错:", e);
  }
}

function saveSyncState() {
  try {
    localStorage.setItem(POS_STORAGE_KEY_SYNC_STATE, JSON.stringify(posSyncState));
  } catch (e) {}
  updateTopSyncStatusUI();
  updateAutoSyncFailStrip();
}

// ================= 3.2 离线会员卡扣款本地队列（方案 A：仅限未开启线上支付会员） & 触控无键盘刷新 =================
function savePendingOfflineMemberDeducts() {
  const clean = (Array.isArray(pendingOfflineMemberDeducts) ? pendingOfflineMemberDeducts : [])
    .filter(x => x && !x.synced && x.order_no && Number(x.member_id) > 0 && Number(x.amount) > 0);
  pendingOfflineMemberDeducts = clean;
  try {
    localStorage.setItem(POS_STORAGE_KEY_OFFLINE_MEMBER_DEDUCTS, JSON.stringify(clean));
  } catch (e) {}
  idbSetMetaValue("offline_member_deducts", clean);
  updateTopSyncStatusUI();
  updateAutoSyncFailStrip();
  updateAutoSyncTimeTipUI();
}

function getPendingOfflineMemberDeductsCount() {
  return (Array.isArray(pendingOfflineMemberDeducts) ? pendingOfflineMemberDeducts : [])
    .filter(x => x && !x.synced && Number(x.amount) > 0).length;
}

function getPendingOfflineDeductSumForMember(memberId, excludeOrderNo = "") {
  const mid = Number(memberId || 0);
  if (!mid) return 0;
  const ex = String(excludeOrderNo || "").trim();
  const sum = (Array.isArray(pendingOfflineMemberDeducts) ? pendingOfflineMemberDeducts : [])
    .filter(x => x && !x.synced && Number(x.member_id) === mid && (!ex || String(x.order_no || "") !== ex))
    .reduce((acc, x) => acc + Math.max(0, Number(x.amount || 0)), 0);
  return Number(sum.toFixed(2));
}

function getMemberLocalAvailableBalance(member, excludeOrderNo = "") {
  if (!member) return 0;
  const baseBal = Number(member.balance || 0);
  const pending = getPendingOfflineDeductSumForMember(member.id, excludeOrderNo);
  return Number(Math.max(0, baseBal - pending).toFixed(2));
}

function canMemberDeductOffline(member) {
  if (!member || !Number(member.id)) {
    return { ok: false, reason: "请先选择需要扣款的会员" };
  }
  if (String(member.status || "active") !== "active") {
    return { ok: false, reason: "该会员卡已冻结，离线模式不可扣款，请改用现付/刷卡/转账" };
  }
  if (member.online_pay_enabled === true) {
    return { ok: false, reason: "该会员已开启线上支付，为防线下/线上同时扣卡透支，断网时不可扣卡，请改用现付/刷卡/转账（仍享会员折扣）" };
  }
  if (member.require_frontdesk_confirm === true) {
    return { ok: false, reason: "该会员开启了手机确认扣款，断网时无法发送手机确认，请改用现付/刷卡/转账" };
  }
  return { ok: true, reason: "" };
}

function recordOfflineMemberDeduct({ order_no, member_id, member_name, amount, payment_method, is_test, created_at }) {
  const no = String(order_no || "").trim();
  const mid = Number(member_id || 0);
  const amt = Number(Number(amount || 0).toFixed(2));
  if (!no || !mid || amt <= 0) return false;
  pendingOfflineMemberDeducts = (pendingOfflineMemberDeducts || []).filter(x => String(x.order_no || "") !== no);
  pendingOfflineMemberDeducts.push({
    order_no: no,
    member_id: mid,
    member_name: String(member_name || ""),
    amount: amt,
    payment_method: String(payment_method || "会员余额(离线补扣)"),
    note: "POS断网本地扣卡·联网补扣",
    is_test: Boolean(is_test),
    operator_email: (authSession && authSession.email) || "",
    created_at: created_at || new Date().toISOString(),
    synced: false
  });
  savePendingOfflineMemberDeducts();
  return true;
}

function removeOfflineMemberDeductByOrderNo(orderNo) {
  const no = String(orderNo || "").trim();
  if (!no) return false;
  const before = (pendingOfflineMemberDeducts || []).length;
  pendingOfflineMemberDeducts = (pendingOfflineMemberDeducts || []).filter(x => String(x.order_no || "") !== no);
  if (pendingOfflineMemberDeducts.length !== before) {
    savePendingOfflineMemberDeducts();
    return true;
  }
  return false;
}

async function idbMarkOrdersOfflineDeductSynced(orderNos) {
  if (!orderNos || !orderNos.length) return true;
  const db = await ensureIdbReady();
  if (!db) return true;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_ORDERS, "readwrite");
      const store = tx.objectStore(IDB_STORE_ORDERS);
      const nowIso = new Date().toISOString();
      orderNos.forEach(no => {
        const getReq = store.get(no);
        getReq.onsuccess = () => {
          const rec = getReq.result;
          if (rec && rec.member_deduct_offline) {
            rec.member_deduct_synced = true;
            rec.member_deduct_synced_at = nowIso;
            store.put(rec);
          }
        };
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (e) {
      resolve(false);
    }
  });
}

async function syncPendingOfflineMemberDeducts({ silent = true } = {}) {
  const unsynced = (pendingOfflineMemberDeducts || []).filter(x => x && !x.synced && x.order_no && Number(x.member_id) > 0 && Number(x.amount) > 0);
  if (!unsynced.length) {
    return { ok: true, syncedCount: 0, overdraftCount: 0, overdraftItems: [] };
  }
  if (navigator.onLine === false || !hasCloudAuthSession()) {
    return { ok: false, skipped: true, syncedCount: 0, overdraftCount: 0, overdraftItems: [] };
  }
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/pos_sync_offline_member_deducts`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_deducts: unsynced }),
      timeoutMs: 12000
    });
    if (res.status === 404) {
      const errMsg = "离线会员补扣服务暂不可用，请稍后重试";
      if (!silent) showPosToast(errMsg, "warn", 4600);
      return { ok: false, unmigrated: true, error: errMsg, syncedCount: 0, overdraftCount: 0, overdraftItems: [] };
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || data.ok === false) {
      const errMsg = (data && (data.message || data.error)) || `离线会员补扣失败 (HTTP ${res.status})`;
      if (!silent) showPosToast(errMsg, "warn", 4200);
      return { ok: false, error: errMsg, syncedCount: 0, overdraftCount: 0, overdraftItems: [] };
    }
    const confirmedNos = Array.isArray(data.synced_order_nos)
      ? data.synced_order_nos.map(x => String(x || "").trim()).filter(Boolean)
      : [];
    const failedCount = Number(data.failed_count || 0);
    if (failedCount > 0) {
      const failedMsgs = (Array.isArray(data.results) ? data.results : [])
        .filter(r => r && r.ok === false)
        .map(r => `${r.order_no || ""}:${r.message || r.error || "失败"}`)
        .join("；");
      console.warn("离线会员补扣部分失败:", failedMsgs);
      if (!silent) showPosToast(`部分离线扣款未入账（${failedCount} 笔）：${failedMsgs}`, "warn", 5200);
    }
    if (confirmedNos.length > 0) {
      const doneSet = new Set(confirmedNos);
      pendingOfflineMemberDeducts = (pendingOfflineMemberDeducts || []).filter(x => !doneSet.has(String(x.order_no || "").trim()));
      savePendingOfflineMemberDeducts();
      await idbMarkOrdersOfflineDeductSynced(confirmedNos);
      await refreshMembersCache(false).catch(() => {});
    }
    const overdraftItems = Array.isArray(data.overdraft_items) ? data.overdraft_items : [];
    const overdraftCount = Number(data.overdraft_count || overdraftItems.length || 0);
    const serverSyncedCount = Number(data.synced_count || confirmedNos.length || 0);
    if (overdraftCount > 0) {
      const names = overdraftItems.map(it => `${it.member_name || "#" + it.member_id}(余 ${it.balance_after}₽)`).join("、");
      showPosToast(`注意：${overdraftCount} 笔离线会员补扣发生余额透支（${names}），已按账目优先落账并在后台标红提醒`, "warn", 7000);
    } else if (serverSyncedCount > 0 && !silent) {
      showPosToast(`已核销 ${serverSyncedCount} 笔离线会员扣款并同步最新余额`, "success", 3200);
    }
    return {
      ok: true,
      syncedCount: confirmedNos.length,
      failedCount,
      overdraftCount,
      overdraftItems
    };
  } catch (e) {
    const errMsg = (e && e.message) || "离线会员补扣网络异常";
    if (!silent) showPosToast(errMsg, "warn", 3800);
    return { ok: false, error: errMsg, syncedCount: 0, overdraftCount: 0, overdraftItems: [] };
  }
}

// 无键盘触控屏安全刷新（检查新版 SW 并清理静态壳缓存，绝不删除 IndexedDB 订单与本地登录态）
async function forceRefreshPosApp() {
  if (currentCart.length > 0) {
    const okCart = window.confirm(
      `当前点单台还有 ${currentCart.length} 道未结账菜品，刷新界面会清空点单台（已结账待上传订单、挂单与登录状态会完整保留）。确定刷新吗？`
    );
    if (!okCart) return;
  }
  const btn = document.getElementById("btnPosForceRefresh");
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<svg class="pos-ico" viewBox="0 0 24 24"><path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/></svg><span>刷新中...</span>`;
  }
  try {
    if (navigator.onLine !== false) {
      // 1) 触发 Service Worker 更新
      if ("serviceWorker" in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg) {
            await reg.update().catch(() => {});
            if (reg.waiting) {
              try { reg.waiting.postMessage({ type: "SKIP_WAITING" }); } catch (e) {}
            }
          }
        } catch (e) {}
      }
      // 2) 仅清理静态壳 CacheStorage（绝不动 IndexedDB 账单库和 localStorage）
      if (typeof caches !== "undefined" && typeof caches.keys === "function") {
        try {
          const keys = await caches.keys();
          await Promise.all(
            keys.filter(k => k.startsWith("cod8-pos-shell-")).map(k => caches.delete(k))
          );
        } catch (e) {}
      }
    }
    window.__POS_INTENTIONAL_RELOAD__ = true;
    // 保留 ?dev= 等已有参数并刷新页面
    window.location.reload();
  } catch (e) {
    window.__POS_INTENTIONAL_RELOAD__ = true;
    window.location.reload();
  }
}

function refreshPosCloudSyncCompositeUI() {
  const btn = document.getElementById("btnPosCloudSync");
  const labelEl = document.getElementById("posCloudSyncLabel");
  const badgeEl = document.getElementById("posCloudSyncBadge");
  const popOrdEl = document.getElementById("posSyncPopPendingOrders");
  const popDedEl = document.getElementById("posSyncPopOfflineDeducts");
  const popMenuEl = document.getElementById("posSyncPopPendingMenu");
  const popLastEl = document.getElementById("posSyncPopLastTime");
  const popOrdChip = document.getElementById("posSyncPopOrderChip");

  const pendingOrders = Number(posSyncState.pending_count || 0);
  const offlineDeductCnt = typeof getPendingOfflineMemberDeductsCount === "function" ? getPendingOfflineMemberDeductsCount() : 0;
  const pendingMenuCnt = Array.isArray(posPendingMenuOps) ? posPendingMenuOps.length : 0;
  const totalPending = pendingOrders + offlineDeductCnt + pendingMenuCnt;

  if (popOrdEl) popOrdEl.textContent = `${pendingOrders} 单`;
  if (popDedEl) popDedEl.textContent = `${offlineDeductCnt} 笔`;
  if (popMenuEl) popMenuEl.textContent = `${pendingMenuCnt} 项`;
  if (popLastEl) {
    popLastEl.textContent = posSyncState.last_uploaded_at
      ? `最近成功上云：${posSyncState.last_uploaded_at}`
      : "最近同步：今日尚无上云记录";
  }
  if (popOrdChip) {
    popOrdChip.textContent = pendingOrders > 0 ? `${pendingOrders} 待传` : "0";
    popOrdChip.classList.toggle("has-pending", pendingOrders > 0);
  }

  if (!btn || !labelEl) return;
  const canUse = hasPosCapability("local_orders_view") || hasPosCapability("sync_upload");
  btn.classList.remove("is-aligned", "is-pending", "is-syncing", "is-locked");

  if (!canUse) {
    btn.classList.add("is-locked");
    labelEl.textContent = totalPending > 0 ? "待登录同步" : "未登录";
    if (badgeEl) {
      badgeEl.style.display = totalPending > 0 ? "inline-flex" : "none";
      badgeEl.textContent = String(totalPending);
    }
    return;
  }

  if (isUnifiedPosSyncing || isSyncingOrders) {
    btn.classList.add("is-syncing");
    labelEl.textContent = "同步中...";
    if (badgeEl) badgeEl.style.display = "none";
    return;
  }

  if (totalPending > 0 || posSyncState.has_pending_orders) {
    btn.classList.add("is-pending");
    labelEl.textContent = posSyncState.sync_deferred ? "待补传" : "待同步";
    if (badgeEl) {
      badgeEl.style.display = "inline-flex";
      badgeEl.textContent = String(Math.max(1, totalPending));
    }
  } else {
    btn.classList.add("is-aligned");
    labelEl.textContent = "云端已对齐";
    if (badgeEl) badgeEl.style.display = "none";
  }
}

function positionPosCloudSyncPopover() {
  const wrap = document.getElementById("posCloudSyncWrap");
  const pop = document.getElementById("posCloudSyncPopover");
  if (!wrap || !pop || !wrap.classList.contains("open")) return;
  pop.style.left = "50%";
  pop.style.right = "auto";
  pop.style.transform = "translateX(-50%)";
  const rect = pop.getBoundingClientRect();
  const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
  const margin = 12;
  let shift = 0;
  if (rect.left < margin) {
    shift = margin - rect.left;
  } else if (rect.right > vw - margin) {
    shift = (vw - margin) - rect.right;
  }
  if (shift !== 0) {
    pop.style.transform = `translateX(calc(-50% + ${Math.round(shift)}px))`;
  }
}

function togglePosCloudSyncMenu(ev) {
  if (ev) ev.stopPropagation();
  const wrap = document.getElementById("posCloudSyncWrap");
  const btn = document.getElementById("btnPosCloudSync");
  if (!wrap) return;
  const willOpen = !wrap.classList.contains("open");
  if (willOpen) {
    refreshPosCloudSyncCompositeUI();
    updateAutoSyncTimeTipUI();
  }
  wrap.classList.toggle("open", willOpen);
  if (btn) btn.setAttribute("aria-expanded", willOpen ? "true" : "false");
  if (willOpen) {
    requestAnimationFrame(positionPosCloudSyncPopover);
  }
}

function closePosCloudSyncMenu() {
  const wrap = document.getElementById("posCloudSyncWrap");
  const btn = document.getElementById("btnPosCloudSync");
  if (wrap) wrap.classList.remove("open");
  if (btn) btn.setAttribute("aria-expanded", "false");
}

window.addEventListener("resize", () => {
  positionPosCloudSyncPopover();
});

document.addEventListener("click", (e) => {
  const wrap = document.getElementById("posCloudSyncWrap");
  if (wrap && wrap.classList.contains("open") && !wrap.contains(e.target)) {
    closePosCloudSyncMenu();
  }
});

async function triggerUnifiedPosCloudSync() {
  closePosCloudSyncMenu();
  if (!requirePosCapability("sync_upload", "一键全部同步")) return false;
  if (isUnifiedPosSyncing || isSyncingOrders) {
    showPosToast("正在同步云端数据，请稍候...", "info");
    return false;
  }
  if (navigator.onLine === false) {
    alert("当前处于离线状态，无法连接云端。未传订单、离线会员扣款与本地菜单更改均已安全保存在本机，待联网后再一键同步即可！");
    return false;
  }
  if (!hasCloudAuthSession()) {
    openPosLoginModal(false);
    alert("当前为离线登录会话，同步云端数据前请先输入密码完成云端身份验证！");
    return false;
  }

  isUnifiedPosSyncing = true;
  refreshPosCloudSyncCompositeUI();
  setSyncBannerState("syncing", "正在一键同步订单、会员与菜单...");
  try {
    const orderOk = await syncPendingOrders({ isManual: false, triggerSource: "manual_unified" });
    const menuOk = await syncMenuBidirectional(false);
    if (typeof refreshMembersCache === "function") {
      await refreshMembersCache(false).catch(() => {});
    }
    refreshPosCloudSyncCompositeUI();
    updateAutoSyncTimeTipUI();
    if (orderOk && menuOk !== false) {
      showPosToast("一键全部同步完成：订单、离线扣卡、菜单与会员缓存均已对齐云端", "success", 3600);
    } else if (orderOk) {
      showPosToast("订单与离线扣卡已同步，菜单同步部分请稍后重试", "warn", 3600);
    } else {
      showPosToast("部分同步未完成，请查看顶部提示并重试", "warn", 3800);
    }
    return Boolean(orderOk);
  } catch (e) {
    console.error("一键全部同步失败:", e);
    showPosToast(`一键同步失败：${(e && e.message) || "网络异常"}`, "error", 4000);
    return false;
  } finally {
    isUnifiedPosSyncing = false;
    refreshPosCloudSyncCompositeUI();
  }
}

function updateTopSyncStatusUI() {
  refreshPosCloudSyncCompositeUI();
}

function formatPosOrderNo(prefix, devCode, yymmdd, seq) {
  const kind = String(prefix || "POS").trim().toUpperCase();
  const seqStr = String(seq).padStart(4, "0");
  if (kind === "DBG" || kind === "DBG-POS") {
    return `DBG-POS${devCode}-${yymmdd}-${seqStr}`;
  }
  return `POS${devCode}-${yymmdd}-${seqStr}`;
}

function getDailySeqStore(devCode = getOrCreatePosDeviceCode()) {
  const todayMsk = getMoscowTodayDateStr();
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY_DAILY_SEQ);
    if (raw) {
      const obj = JSON.parse(raw);
      if (obj && obj.date === todayMsk && (!obj.device || obj.device === devCode)) {
        return {
          date: todayMsk,
          device: devCode,
          seq: typeof obj.seq === "number" ? obj.seq : 0,
          dbg_seq: typeof obj.dbg_seq === "number" ? obj.dbg_seq : 0
        };
      }
    }
  } catch (e) {}
  return { date: todayMsk, device: devCode, seq: 0, dbg_seq: 0 };
}

async function syncDailySeqWithIndexedDB() {
  const todayMsk = getMoscowTodayDateStr();
  const yymmdd = getMoscowCompactYYMMDD();
  const devCode = getOrCreatePosDeviceCode();
  const all = await idbGetAllOrders();
  const store = getDailySeqStore(devCode);
  let maxPosSeq = store.seq || 0;
  let maxDbgSeq = store.dbg_seq || 0;
  all.forEach(o => {
    const parts = parseOrderIdParts(o.order_no);
    if (!parts || parts.date !== "20" + yymmdd || isNaN(parts.seq)) return;
    if (parts.prefix !== "POS" && parts.prefix !== "DBG") return;
    if (parts.prefix === "DBG") {
      if ((!parts.device || parts.device === devCode) && parts.seq > maxDbgSeq) maxDbgSeq = parts.seq;
    } else if (!parts.device || parts.device === devCode) {
      if (parts.seq > maxPosSeq) maxPosSeq = parts.seq;
    }
  });
  localStorage.setItem(POS_STORAGE_KEY_DAILY_SEQ, JSON.stringify({
    date: todayMsk,
    device: devCode,
    seq: maxPosSeq,
    dbg_seq: maxDbgSeq
  }));
  updateNextOrderPreview();
}

function allocateNextOrderNo() {
  const todayMsk = getMoscowTodayDateStr();
  const yymmdd = getMoscowCompactYYMMDD();
  const devCode = getOrCreatePosDeviceCode();
  const store = getDailySeqStore(devCode);
  const isDbg = Boolean(isPosDebugMode);
  const currentSeq = store.date === todayMsk ? (isDbg ? (store.dbg_seq || 0) : (store.seq || 0)) : 0;
  const nextSeq = currentSeq + 1;
  const nextStore = {
    date: todayMsk,
    device: devCode,
    seq: isDbg ? (store.date === todayMsk ? (store.seq || 0) : 0) : nextSeq,
    dbg_seq: isDbg ? nextSeq : (store.date === todayMsk ? (store.dbg_seq || 0) : 0)
  };
  localStorage.setItem(POS_STORAGE_KEY_DAILY_SEQ, JSON.stringify(nextStore));
  const prefix = isDbg ? "DBG" : "POS";
  return formatPosOrderNo(prefix, devCode, yymmdd, nextSeq);
}

function updateNextOrderPreview() {
  const el = document.getElementById("posOrderMeta");
  if (!el) return;
  if (recheckoutState && recheckoutState.originalOrder) {
    el.style.color = "#C2410C";
    el.textContent = `反结账：${recheckoutState.originalOrder.order_no}`;
    return;
  }
  el.style.color = "";
  const yymmdd = getMoscowCompactYYMMDD();
  const devCode = getOrCreatePosDeviceCode();
  const store = getDailySeqStore(devCode);
  const isDbg = Boolean(isPosDebugMode);
  const currentSeq = isDbg ? (store.dbg_seq || 0) : (store.seq || 0);
  const prefix = isDbg ? "DBG" : "POS";
  const nextNo = formatPosOrderNo(prefix, devCode, yymmdd, currentSeq + 1);
  el.textContent = `下笔单号：${nextNo}`;
}

// ================= 4. 菜单本地缓存与极轻量心跳检查 =================
function loadLocalMenuAndRender() {
  window.__POS_FULL_MENU_RENDERED__ = true;
  if (posMenuItems && posMenuItems.length) {
    extractCategories();
    renderCategoryTabs();
    renderDishGrid();
  }
}

function savePosCustomCategories() {
  try {
    localStorage.setItem(POS_STORAGE_KEY_CUSTOM_CATS, JSON.stringify(posCustomCategories || []));
  } catch (e) {}
}

function getPosCategoryKey(item) {
  const zh = String((item && item.category_zh) || "").trim();
  if (zh) return zh;
  const ru = String((item && item.category) || "").trim();
  return ru || "Другое";
}

function extractCategories() {
  const map = new Map();
  (posMenuItems || []).forEach(item => {
    const key = getPosCategoryKey(item);
    const ru = String(item.category || "").trim();
    if (!map.has(key)) {
      map.set(key, { key, label: key, ru });
    } else {
      const entry = map.get(key);
      if (!entry.ru && ru) entry.ru = ru;
    }
  });
  (posCustomCategories || []).forEach(cat => {
    if (!cat || !cat.key) return;
    const key = String(cat.label || cat.key).trim();
    if (!key) return;
    if (!map.has(key)) {
      map.set(key, { key, label: key, ru: String(cat.ru || cat.key || "").trim() });
    }
  });

  const idxMap = new Map((posCategoryOrder || []).map((k, idx) => [String(k || "").trim(), idx]));
  posCategories = Array.from(map.values())
    .sort((a, b) => {
      const ia = idxMap.has(a.key) ? idxMap.get(a.key) : (a.ru && idxMap.has(a.ru) ? idxMap.get(a.ru) : 999999);
      const ib = idxMap.has(b.key) ? idxMap.get(b.key) : (b.ru && idxMap.has(b.ru) ? idxMap.get(b.ru) : 999999);
      return ia - ib;
    });

  if (!posCategories.some(c => c.key === currentCategory)) {
    currentCategory = posCategories.length ? posCategories[0].key : "";
  }
}

function savePendingMenuOps() {
  try {
    localStorage.setItem(POS_STORAGE_KEY_PENDING_MENU_OPS, JSON.stringify(posPendingMenuOps));
  } catch (e) {}
  updatePosSyncMenuButtonUI();
}

function updatePosSyncMenuButtonUI() {
  refreshPosCloudSyncCompositeUI();
}

function applyPendingMenuOpsToItems(items) {
  if (!Array.isArray(items) || !posPendingMenuOps.length) return items;
  let next = [...items];
  posPendingMenuOps.forEach(op => {
    if (op.op === "toggle_avail") {
      const hit = next.find(d => d.id === op.dish_id);
      if (hit) hit.available = op.available;
    } else if (op.op === "add_dish" && op.local_item) {
      if (!next.some(d => d.id === op.local_item.id)) {
        next.push(op.local_item);
      }
    } else if (op.op === "edit_dish" && op.dish_id && op.payload) {
      const idx = next.findIndex(d => d.id === op.dish_id);
      if (idx > -1) next[idx] = { ...next[idx], ...op.payload };
    } else if (op.op === "delete_dish" && op.dish_id) {
      next = next.filter(d => d.id !== op.dish_id);
    }
  });
  return next;
}

// 双向同步入口：先将 POS 本地待传菜单变更（沽清/新增/编辑/删除）增量推送到云端，再从云端拉取权威菜单刷新本地
async function syncMenuBidirectional(isManual = true) {
  if (isManual && !requirePosCapability("sync_upload", "手动同步菜单")) return false;
  if (navigator.onLine === false) {
    if (isManual) showPosToast("当前离线，本地菜单更改已暂存，联网后再点“同步菜单”即可上传并刷新", "warn", 3200);
    return false;
  }

  let pushedCount = 0;
  if (posPendingMenuOps.length > 0) {
    try {
      const remainingOps = [];
      for (let i = 0; i < posPendingMenuOps.length; i++) {
        const op = posPendingMenuOps[i];
        if (op.op === "toggle_avail") {
          const res = await authFetch(`${SUPABASE_URL}/menu?id=eq.${op.dish_id}`, {
            method: "PATCH",
            headers: HEADERS,
            body: JSON.stringify({ available: op.available })
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            if (res.status === 401 || res.status === 403 || err.code === "42501") {
              if (isManual) alert(`上传沽清状态失败：${err.message || "当前账号无沽清权限"}`);
              continue;
            }
            remainingOps.push(...posPendingMenuOps.slice(i));
            throw new Error(err.message || `HTTP ${res.status}`);
          }
          pushedCount += 1;
        } else if (op.op === "add_dish") {
          const res = await authFetch(`${SUPABASE_URL}/menu`, {
            method: "POST",
            headers: { ...HEADERS, "Prefer": "return=representation" },
            body: JSON.stringify(op.payload)
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            if (res.status === 401 || res.status === 403 || err.code === "42501") {
              if (isManual) alert(`上传新增菜品失败：${err.message || "当前账号无新增菜品权限"}`);
              continue;
            }
            remainingOps.push(...posPendingMenuOps.slice(i));
            throw new Error(err.message || `HTTP ${res.status}`);
          }
          pushedCount += 1;
        } else if (op.op === "edit_dish") {
          const res = await authFetch(`${SUPABASE_URL}/menu?id=eq.${op.dish_id}`, {
            method: "PATCH",
            headers: HEADERS,
            body: JSON.stringify(op.payload)
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            if (res.status === 401 || res.status === 403 || err.code === "42501") {
              if (isManual) alert(`上传菜品修改失败：${err.message || "当前账号无修改菜品权限"}`);
              continue;
            }
            remainingOps.push(...posPendingMenuOps.slice(i));
            throw new Error(err.message || `HTTP ${res.status}`);
          }
          pushedCount += 1;
        } else if (op.op === "delete_dish") {
          const res = await authFetch(`${SUPABASE_URL}/menu?id=eq.${op.dish_id}`, {
            method: "DELETE",
            headers: HEADERS
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            if (res.status === 401 || res.status === 403 || err.code === "42501") {
              if (isManual) alert(`上传菜品删除失败：${err.message || "当前账号无删除菜品权限"}`);
              continue;
            }
            remainingOps.push(...posPendingMenuOps.slice(i));
            throw new Error(err.message || `HTTP ${res.status}`);
          }
          pushedCount += 1;
        }
      }
      posPendingMenuOps = remainingOps;
      savePendingMenuOps();
      if (pushedCount > 0) {
        await bumpPosMenuVersion();
      }
    } catch (e) {
      if (e.code === "POS_NOT_AUTHENTICATED" || e.code === "POS_SESSION_EXPIRED") {
        if (isManual) {
          openPosLoginModal(false);
          alert("检测到 POS 本地有待传的菜单修改，请先登录收银员账号后再点“同步菜单”！");
        }
        return false;
      }
      if (isManual) showPosToast(`推送本地菜单变更中断：${e.message || "网络异常"}`, "error");
      return false;
    }
  }

  const pulled = await checkMenuVersionUpdate(isManual, pushedCount > 0);
  if (isManual && pushedCount > 0 && pulled) {
    showPosToast(`✅ 已将 ${pushedCount} 项 POS 菜单修改推上云端，并对齐最新完整菜单！`, "success", 3200);
  }
  return pulled;
}

async function checkMenuVersionUpdate(isManual = false, forceFetch = false) {
  if (navigator.onLine === false) {
    markPosCloudReachable(false);
    if (isManual) showPosToast("当前处于离线模式，正在使用本地缓存菜单", "warn");
    return false;
  }
  try {
    // 若有离线待推菜单变更且拥有云端会话，心跳时顺带先推后拉
    if (!forceFetch && posPendingMenuOps.length > 0 && hasCloudAuthSession()) {
      return await syncMenuBidirectional(false);
    }

    const cachedVer = localStorage.getItem(POS_STORAGE_KEY_MENU_VER) || "0";

    // 超轻量级联合心跳：一次只查 public.settings 中的几个标量键（约百字节），兼顾菜单热更新、小票模板同步、实时汇率与线上来单监听
    const res = await posFetchWithTimeout(
      `${SUPABASE_URL}/settings?select=key,value&key=in.(menu_version,latest_online_order_id,packaging_fee,cny_to_rub,category_order,split_row_categories,receipt_shop_name,receipt_template,receipt_font_config,feie_wifi_ssid,feie_ap_gateway,feie_static_ip)`,
      { headers: HEADERS, cache: "no-store" },
      7000
    );
    markPosCloudReachable(true);

    let remoteVer = null;
    let remoteOnlineSignal = "";
    let hasOnlineSignalKey = false;
    let catOrderChanged = false;
    if (res.ok) {
      const rows = await res.json().catch(() => []);
      if (Array.isArray(rows)) {
        if (window.ReceiptTemplate) {
          window.ReceiptTemplate.applySettingsRows(rows);
          posReceiptTemplateLastSyncAt = Date.now();
        }
        if (window.FeieWifiGuide) {
          window.FeieWifiGuide.applySettingsRows(rows);
        }
        rows.forEach(r => {
          if (r.key === "menu_version" && r.value) {
            remoteVer = String(r.value);
          } else if (r.key === "latest_online_order_id") {
            hasOnlineSignalKey = true;
            remoteOnlineSignal = String(r.value || "0");
          } else if (r.key === "packaging_fee" && r.value !== undefined && !isNaN(Number(r.value))) {
            const nextFee = Math.max(0, Math.round(Number(r.value)));
            if (nextFee !== posPackagingFee) {
              posPackagingFee = nextFee;
              localStorage.setItem(POS_STORAGE_KEY_PKG_FEE, String(posPackagingFee));
              updateCartSummary();
            }
          } else if (r.key === "cny_to_rub" && r.value !== undefined && Number(r.value) > 0) {
            const nextRate = Number(r.value);
            if (Number.isFinite(nextRate) && nextRate > 0 && nextRate !== posCnyToRubRate) {
              posCnyToRubRate = nextRate;
              localStorage.setItem(POS_STORAGE_KEY_CNY_RATE, String(posCnyToRubRate));
              if (document.getElementById("checkoutModal")?.classList.contains("open")) {
                updateConfirmPayButtonUI();
                if (checkoutPayMethod === "wechat" || checkoutPayMethod === "alipay") {
                  renderRmbConvertBox(checkoutPayMethod);
                }
              }
              if (document.getElementById("splitCheckoutModal")?.classList.contains("open")) {
                selectSplitSubMethod(splitSubMethod);
              }
              if (document.getElementById("quickRechargeModal")?.classList.contains("open")) {
                updateQuickRechargePreview();
              }
              if (document.getElementById("memberRechargeModal")?.classList.contains("open")) {
                updateNormalRechargePreview();
              }
            }
          } else if (r.key === "category_order" && r.value) {
            try {
              const parsed = JSON.parse(r.value);
              if (Array.isArray(parsed) && JSON.stringify(parsed) !== JSON.stringify(posCategoryOrder)) {
                posCategoryOrder = parsed;
                localStorage.setItem(POS_STORAGE_KEY_CAT_ORDER, JSON.stringify(parsed));
                catOrderChanged = true;
              }
            } catch (e) {}
          }
        });
      }
    }

    // 检查是否有顾客线上下单（仅云端在线会话）
    if (hasCloudAuthSession() && typeof fetchOnlineIncomingOrders === "function") {
      let fetchedBySignal = false;
      if (hasOnlineSignalKey) {
        if (!hasLoadedOnlineOrders || (remoteOnlineSignal && remoteOnlineSignal !== lastRemoteOnlineSignal)) {
          const ok = await fetchOnlineIncomingOrders(false);
          if (ok) {
            if (remoteOnlineSignal) lastRemoteOnlineSignal = remoteOnlineSignal;
            fetchedBySignal = true;
          }
        }
      }
      if (!fetchedBySignal) {
        await checkFallbackOnlineOrderSignal();
      }
    }

    if (!posMenuItems.length || (remoteVer && remoteVer !== cachedVer) || isManual || forceFetch) {
      const ok = await fetchFullMenuFromServer(remoteVer || String(Date.now()));
      if (isManual && !forceFetch) {
        showPosToast(ok ? "菜单已与云端同步并更新！" : "拉取菜单失败，继续使用本地缓存", ok ? "success" : "error");
      } else if (ok && posMenuItems.length && !forceFetch) {
        showPosToast("检测到菜单版本更新，已静默热刷新", "info", 2200);
      }
      return ok;
    } else if (catOrderChanged) {
      extractCategories();
      renderCategoryTabs();
      return true;
    } else {
      return true;
    }
  } catch (e) {
    markPosCloudReachable(false);
    console.warn("检查菜单版本跳过:", e);
    if (isManual) showPosToast("网络异常，菜单同步失败", "warn");
    return false;
  }
}

async function fetchFullMenuFromServer(newVer) {
  try {
    let res = await posFetchWithTimeout(`${SUPABASE_URL}/menu?select=*&order=sort_order.asc,id.asc`, {
      headers: HEADERS
    }, 8000);
    if (!res.ok) {
      res = await posFetchWithTimeout(`${SUPABASE_URL}/menu?select=*&order=id.asc`, { headers: HEADERS }, 8000);
    }
    if (!res.ok) return false;
    markPosCloudReachable(true);
    const items = await res.json();
    if (Array.isArray(items)) {
      posMenuItems = applyPendingMenuOpsToItems(items);
      localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
      localStorage.setItem(POS_STORAGE_KEY_MENU_VER, newVer);
      extractCategories();
      renderCategoryTabs();
      renderDishGrid();
      return true;
    }
  } catch (e) {
    console.error("从云端拉取菜单失败:", e);
  }
  return false;
}

function clearPosLongPressTimer() {
  if (posLongPressState.timer) {
    clearTimeout(posLongPressState.timer);
    posLongPressState.timer = null;
  }
}

function activateMenuJiggleInPlace() {
  if (!isDishManageMode) return;
  isMenuDeleteJiggleMode = true;

  const catWrap = document.getElementById("posCategoryTabs");
  if (catWrap) {
    catWrap.querySelectorAll(".pos-cat-btn").forEach(btn => {
      btn.classList.add("jiggle-delete");
      const editHint = btn.querySelector(".pos-cat-edit-hint");
      if (editHint) editHint.style.display = "none";
      if (!btn.querySelector(".pos-cat-del-badge")) {
        const badge = document.createElement("button");
        badge.type = "button";
        badge.className = "pos-cat-del-badge";
        badge.dataset.catKey = btn.dataset.catKey || "";
        badge.title = "删除此系列";
        badge.innerHTML = `<svg class="pos-ico" style="width:12px;height:12px;" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
        badge.onclick = (ev) => {
          ev.stopPropagation();
          deletePosCategory(badge.dataset.catKey);
        };
        btn.insertBefore(badge, btn.firstChild);
      }
    });
  }

  const grid = document.getElementById("posDishGrid");
  if (grid) {
    grid.querySelectorAll(".pos-dish-card").forEach(card => {
      card.classList.add("jiggle-delete");
      if (!card.querySelector(".pos-card-del-badge")) {
        const dishId = Number(card.dataset.dishId);
        const badge = document.createElement("button");
        badge.type = "button";
        badge.className = "pos-card-del-badge";
        badge.title = "删除此菜品";
        badge.innerHTML = `<svg class="pos-ico" style="width:13px;height:13px;" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
        badge.onclick = (ev) => {
          ev.stopPropagation();
          deletePosDish(dishId);
        };
        card.insertBefore(badge, card.firstChild);
      }
    });
  }
}

function setMenuDeleteJiggleMode(enabled) {
  const next = !!enabled && isDishManageMode;
  if (isMenuDeleteJiggleMode === next) return;
  if (next) {
    activateMenuJiggleInPlace();
    return;
  }
  isMenuDeleteJiggleMode = false;
  renderCategoryTabs();
  renderDishGrid();
}

function beginPosAndroidDrag(el, kind, startClientX, startClientY) {
  if (!el || posLongPressState.dragging) return;
  const container = document.getElementById(kind === "dish" ? "posDishGrid" : "posCategoryTabs");
  if (!container) return;

  posLongPressState.dragging = true;
  posLongPressState.suppressClickUntil = Date.now() + 900;

  const rect = el.getBoundingClientRect();
  const offsetX = startClientX - rect.left;
  const offsetY = startClientY - rect.top;

  const ghost = el.cloneNode(true);
  ghost.classList.remove("jiggle-delete");
  ghost.classList.add("pos-drag-ghost");
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  ghost.style.left = `${startClientX - offsetX}px`;
  ghost.style.top = `${startClientY - offsetY}px`;
  document.body.appendChild(ghost);

  el.classList.add("pos-drag-placeholder");

  const selector = kind === "dish" ? ".pos-dish-card[data-dish-id]" : ".pos-cat-btn[data-cat-key]";
  const getSig = () => Array.from(container.querySelectorAll(selector))
    .map(node => kind === "dish" ? node.dataset.dishId : node.dataset.catKey)
    .join("|");
  const beforeSig = getSig();

  const onDragMove = (ev) => {
    ev.preventDefault();
    const x = ev.clientX;
    const y = ev.clientY;
    ghost.style.left = `${x - offsetX}px`;
    ghost.style.top = `${y - offsetY}px`;

    const cRect = container.getBoundingClientRect();
    if (kind === "dish") {
      if (y < cRect.top + 46) container.scrollTop -= 14;
      else if (y > cRect.bottom - 46) container.scrollTop += 14;

      const siblings = Array.from(container.querySelectorAll(selector)).filter(s => s !== el);
      for (const sib of siblings) {
        const sr = sib.getBoundingClientRect();
        if (x >= sr.left && x <= sr.right && y >= sr.top && y <= sr.bottom) {
          const pos = el.compareDocumentPosition(sib);
          if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
            container.insertBefore(el, sib.nextSibling);
          } else if (pos & Node.DOCUMENT_POSITION_PRECEDING) {
            container.insertBefore(el, sib);
          }
          break;
        }
      }
    } else {
      if (x < cRect.left + 44) container.scrollLeft -= 14;
      else if (x > cRect.right - 44) container.scrollLeft += 14;

      const siblings = Array.from(container.querySelectorAll(selector)).filter(s => s !== el);
      for (const sib of siblings) {
        const sr = sib.getBoundingClientRect();
        const midX = sr.left + sr.width / 2;
        if (x < midX && (el.compareDocumentPosition(sib) & Node.DOCUMENT_POSITION_PRECEDING)) {
          container.insertBefore(el, sib);
          break;
        }
        if (x > midX && (el.compareDocumentPosition(sib) & Node.DOCUMENT_POSITION_FOLLOWING)) {
          container.insertBefore(el, sib.nextSibling);
          break;
        }
      }
    }
  };

  const finishDrag = async () => {
    window.removeEventListener("pointermove", onDragMove);
    window.removeEventListener("pointerup", finishDrag);
    window.removeEventListener("pointercancel", finishDrag);
    posLongPressState.dragging = false;
    posLongPressState.suppressClickUntil = Date.now() + 450;
    el.classList.remove("pos-drag-placeholder");
    if (ghost.parentNode) ghost.parentNode.removeChild(ghost);

    const afterSig = getSig();
    if (afterSig !== beforeSig) {
      if (kind === "dish") {
        await savePosDishGridOrderFromDom();
      } else {
        await savePosCategoryOrderFromDom();
      }
    }
  };

  window.addEventListener("pointermove", onDragMove, { passive: false });
  window.addEventListener("pointerup", finishDrag);
  window.addEventListener("pointercancel", finishDrag);
}

function startPosAndroidPointerInteraction(e, kind) {
  if (!isDishManageMode) return;
  if (e && e.button && e.button !== 0) return;
  if (e && e.target && e.target.closest(".pos-card-del-badge, .pos-cat-del-badge, .avail-toggle-btn")) return;

  const el = e.currentTarget;
  if (!el) return;
  clearPosLongPressTimer();

  const startX = e.clientX;
  const startY = e.clientY;
  let lastX = startX;
  let lastY = startY;
  let detached = false;

  const cleanupWait = () => {
    if (detached) return;
    detached = true;
    clearPosLongPressTimer();
    window.removeEventListener("pointermove", onWaitMove);
    window.removeEventListener("pointerup", onWaitEnd);
    window.removeEventListener("pointercancel", onWaitEnd);
  };

  const onWaitMove = (ev) => {
    lastX = ev.clientX;
    lastY = ev.clientY;
    const dx = Math.abs(lastX - startX);
    const dy = Math.abs(lastY - startY);
    if (isMenuDeleteJiggleMode) {
      // 处于抖动编辑态时，拖动超过 7px 立即拖起卡片/系列排序
      if (dx > 7 || dy > 7) {
        cleanupWait();
        beginPosAndroidDrag(el, kind, lastX, lastY);
      }
    } else if (dx > 10 || dy > 10) {
      // 未进入抖动态时移动过大视为正常滑动浏览
      cleanupWait();
    }
  };

  const onWaitEnd = () => {
    cleanupWait();
  };

  window.addEventListener("pointermove", onWaitMove, { passive: true });
  window.addEventListener("pointerup", onWaitEnd);
  window.addEventListener("pointercancel", onWaitEnd);

  if (!isMenuDeleteJiggleMode) {
    posLongPressState.timer = setTimeout(() => {
      cleanupWait();
      posLongPressState.suppressClickUntil = Date.now() + 700;
      activateMenuJiggleInPlace();
      try { if (navigator.vibrate) navigator.vibrate(25); } catch (err) {}
      // 长按触发抖动后，保持按住继续移动即可直接拖放换位
      beginPosAndroidDrag(el, kind, lastX, lastY);
    }, 430);
  }
}

async function savePosDishGridOrderFromDom() {
  const grid = document.getElementById("posDishGrid");
  if (!grid) return;
  const orderedIds = Array.from(grid.querySelectorAll(".pos-dish-card[data-dish-id]"))
    .map(el => Number(el.dataset.dishId))
    .filter(n => !isNaN(n));
  if (!orderedIds.length) return;

  const changedRemote = [];
  orderedIds.forEach((id, idx) => {
    const newSort = (idx + 1) * 10;
    const item = posMenuItems.find(d => d.id === id);
    if (item && Number(item.sort_order ?? item.id ?? 0) !== newSort) {
      item.sort_order = newSort;
      if (id < 0) {
        const addOp = posPendingMenuOps.find(x => x.op === "add_dish" && x.temp_id === id);
        if (addOp) {
          addOp.payload.sort_order = newSort;
          addOp.local_item.sort_order = newSort;
          savePendingMenuOps();
        }
      } else {
        changedRemote.push({ id, sort_order: newSort });
      }
    }
  });

  sortPosMenuItemsLocal();
  localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
  renderDishGrid();

  if (!changedRemote.length) return;
  if (navigator.onLine !== false && authSession) {
    try {
      const results = await Promise.all(changedRemote.map(u =>
        authFetch(`${SUPABASE_URL}/menu?id=eq.${u.id}`, {
          method: "PATCH",
          headers: HEADERS,
          body: JSON.stringify({ sort_order: u.sort_order })
        })
      ));
      const failed = results.find(r => !r.ok);
      if (failed) {
        const err = await failed.json().catch(() => ({}));
        if (failed.status === 401 || failed.status === 403 || err.code === "42501") {
          alert(`同步菜品排序失败：${err.message || "当前账号无菜单排序权限"}`);
          return;
        }
      }
      await bumpPosMenuVersion();
      showPosToast("菜品顺序已拖拽更新并同步云端", "success", 2000);
      return;
    } catch (e) {}
  }

  changedRemote.forEach(u => {
    const item = posMenuItems.find(d => d.id === u.id);
    if (!item) return;
    posPendingMenuOps = posPendingMenuOps.filter(x => !(x.op === "edit_dish" && x.dish_id === u.id));
    posPendingMenuOps.push({ op: "edit_dish", dish_id: u.id, payload: { sort_order: u.sort_order }, ts: Date.now() });
  });
  savePendingMenuOps();
  showPosToast("菜品顺序已本地更新，联网后点“同步菜单”上传", "warn", 2500);
}

async function savePosCategoryOrderFromDom() {
  const wrap = document.getElementById("posCategoryTabs");
  if (!wrap) return;
  const newKeys = Array.from(wrap.querySelectorAll(".pos-cat-btn[data-cat-key]"))
    .map(el => el.dataset.catKey)
    .filter(Boolean);
  if (!newKeys.length) return;
  posCategoryOrder = newKeys;
  extractCategories();
  renderCategoryTabs();
  const synced = await savePosCategoryOrderRemote();
  showPosToast(synced ? "系列顺序已拖拽更新并同步云端" : "系列顺序已本地更新", synced ? "success" : "info", 2000);
}

function isPosClickSuppressed() {
  return Date.now() < posLongPressState.suppressClickUntil;
}

async function bumpPosMenuVersion() {
  if (navigator.onLine === false || !authSession) return false;
  try {
    const newVer = String(Date.now());
    const res = await authFetch(`${SUPABASE_URL}/settings`, {
      method: "POST",
      headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify([{ key: "menu_version", value: newVer }])
    });
    if (res.ok) {
      localStorage.setItem(POS_STORAGE_KEY_MENU_VER, newVer);
      return true;
    }
  } catch (e) {}
  return false;
}

async function savePosCategoryOrderRemote() {
  localStorage.setItem(POS_STORAGE_KEY_CAT_ORDER, JSON.stringify(posCategoryOrder));
  if (navigator.onLine === false || !authSession) return false;
  try {
    const res = await authFetch(`${SUPABASE_URL}/settings`, {
      method: "POST",
      headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify([{ key: "category_order", value: JSON.stringify(posCategoryOrder) }])
    });
    if (res.ok) {
      await bumpPosMenuVersion();
      return true;
    }
    const err = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403 || err.code === "42501") {
      alert(`同步系列顺序失败：${err.message || "当前账号无菜单排序权限"}`);
    }
  } catch (e) {}
  return false;
}

function sortPosMenuItemsLocal() {
  posMenuItems.sort((a, b) => {
    const sa = Number(a.sort_order ?? a.id ?? 0);
    const sb = Number(b.sort_order ?? b.id ?? 0);
    if (sa !== sb) return sa - sb;
    return Number(a.id || 0) - Number(b.id || 0);
  });
}

function renderCategoryTabs() {
  const wrap = document.getElementById("posCategoryTabs");
  if (!wrap) return;
  let html = "";
  if (!posCategories.length) {
    html = `<span style="color:#94a3b8;font-size:13px;padding:8px;">暂无菜单系列</span>`;
  } else {
    html = posCategories.map(cat => {
      const isActive = cat.key === currentCategory;
      const cls = [
        "pos-cat-btn",
        isActive ? "active" : "",
        isDishManageMode ? "edit-mode" : "",
        (isDishManageMode && isMenuDeleteJiggleMode) ? "jiggle-delete" : ""
      ].filter(Boolean).join(" ");
      const editHint = (isDishManageMode && isActive && !isMenuDeleteJiggleMode)
        ? `<span class="pos-cat-edit-hint" title="点击编辑当前系列"><svg class="pos-ico" style="width:13px;height:13px;" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg></span>`
        : "";
      const delBadge = (isDishManageMode && isMenuDeleteJiggleMode)
        ? `<button type="button" class="pos-cat-del-badge" data-cat-key="${escHtml(cat.key)}" title="删除此系列" onclick="event.stopPropagation(); deletePosCategory(this.dataset.catKey)"><svg class="pos-ico" style="width:12px;height:12px;" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>`
        : "";
      return `
        <button type="button" class="${cls}" data-cat-key="${escHtml(cat.key)}"
          onclick="handlePosCategoryClick(this.dataset.catKey)"
          onpointerdown="startPosAndroidPointerInteraction(event, 'cat')"
          oncontextmenu="if(isDishManageMode){event.preventDefault();setMenuDeleteJiggleMode(true);}">
          ${delBadge}${escHtml(cat.label)}${editHint}
        </button>
      `;
    }).join("");
  }

  if (isDishManageMode) {
    html += `
      <button type="button" class="pos-cat-add-btn" title="新建菜品系列" onclick="openPosCategoryModal('')">
        <svg class="pos-ico" style="width:18px;height:18px;" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
      </button>
    `;
  }
  wrap.innerHTML = html;
}

function handlePosCategoryClick(catKey) {
  if (isPosClickSuppressed()) return;
  if (isDishManageMode) {
    if (isMenuDeleteJiggleMode) {
      setMenuDeleteJiggleMode(false);
      return;
    }
    if (catKey === currentCategory) {
      openPosCategoryModal(catKey);
      return;
    }
  }
  switchCategory(catKey);
}

function switchCategory(catKey) {
  currentCategory = catKey;
  renderCategoryTabs();
  renderDishGrid();
}

function updatePosMenuModeToolbarUI() {
  const soldBtn = document.getElementById("btnQuickSoldout");
  const soldTxt = document.getElementById("posQuickSoldoutText");
  const editBtn = document.getElementById("btnToggleDishManage");
  const editTxt = document.getElementById("posToggleDishManageText");

  if (soldBtn) soldBtn.classList.toggle("soldout-active", isQuickSoldoutMode);
  if (soldTxt) soldTxt.textContent = isQuickSoldoutMode ? "完成沽清" : "快捷沽清";
  if (editBtn) editBtn.classList.toggle("active", isDishManageMode);
  if (editTxt) editTxt.textContent = isDishManageMode ? "完成编辑" : "菜单编辑";
}

function exitAllPosMenuModes(silentRender = false) {
  isDishManageMode = false;
  isQuickSoldoutMode = false;
  isMenuDeleteJiggleMode = false;
  clearPosLongPressTimer();
  updatePosMenuModeToolbarUI();
  if (!silentRender || typeof renderCategoryTabs === "function") renderCategoryTabs();
  if (!silentRender || typeof renderDishGrid === "function") renderDishGrid();
}

function toggleQuickSoldoutMode(forceState) {
  const nextState = (typeof forceState === "boolean") ? forceState : !isQuickSoldoutMode;
  if (nextState && !requirePosCapability("dish_manage", "切换菜品沽清状态")) return;
  isQuickSoldoutMode = nextState;
  if (isQuickSoldoutMode) {
    isDishManageMode = false;
    isMenuDeleteJiggleMode = false;
    clearPosLongPressTimer();
  }
  updatePosMenuModeToolbarUI();
  renderCategoryTabs();
  renderDishGrid();
}

function toggleDishManageMode(forceState) {
  const nextState = (typeof forceState === "boolean") ? forceState : !isDishManageMode;
  if (nextState && !requirePosCapability("dish_manage", "进入菜单视觉编辑模式")) return;
  isDishManageMode = nextState;
  if (isDishManageMode) {
    isQuickSoldoutMode = false;
  } else {
    isMenuDeleteJiggleMode = false;
    clearPosLongPressTimer();
  }
  updatePosMenuModeToolbarUI();
  renderCategoryTabs();
  renderDishGrid();
}

async function batchSetPosCategoryAvailability(availVal, targetCatKey = currentCategory) {
  if (!requirePosCapability("dish_manage", "批量修改菜品在售/沽清状态")) return;
  const catKey = String(targetCatKey || "");
  if (!catKey) return;
  const targets = posMenuItems.filter(d => getPosCategoryKey(d) === catKey);
  if (!targets.length) {
    showPosToast("当前系列下暂无菜品", "info", 1600);
    return;
  }
  const catObj = posCategories.find(c => c.key === catKey);
  const label = (catObj && catObj.label) || catKey;
  const actionLabel = availVal ? "恢复全部在售" : "全部设为已沽清";
  if (!confirm(`确定将系列「${label}」下共 ${targets.length} 道菜品${actionLabel}吗？`)) return;

  for (const item of targets) {
    if (Boolean(item.available !== false) !== !!availVal) {
      await togglePosDishAvailability(item.id);
    }
  }
  showPosToast(`已将「${label}」${actionLabel}`, "success", 2200);
}

function renderDishGrid() {
  const grid = document.getElementById("posDishGrid");
  if (!grid) return;
  const filtered = posMenuItems.filter(it => getPosCategoryKey(it) === currentCategory);

  if (!filtered.length && !isDishManageMode) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:#94a3b8;padding:40px 0;">该系列下暂无菜品</div>`;
    return;
  }

  let cardsHtml = filtered.map(item => {
    const isAvail = item.available !== false;
    const imgUrl = safeHttpUrl(item.image_url);
    const titleZh = String(item.name_zh || item.name || "未命名");
    const titleCompactCls = titleZh.length >= (imgUrl ? 6 : 9) ? "compact" : "";

    let badgeHtml = "";
    if (isQuickSoldoutMode) {
      badgeHtml = `<span class="dish-card-badge ${isAvail ? "avail-pill" : ""}">${isAvail ? "在售 · 点沽清" : "已沽清 · 点恢复"}</span>`;
    } else if (isDishManageMode) {
      badgeHtml = `<button type="button" class="dish-card-badge avail-toggle-btn ${isAvail ? "avail-pill" : ""}" title="一键切换在售/沽清" onclick="event.stopPropagation(); togglePosDishAvailability(${Number(item.id)})">${isAvail ? "在售" : "已沽清"}</button>`;
    } else if (!isAvail) {
      badgeHtml = `<span class="dish-card-badge">已售罄</span>`;
    }

    const miniTags = [];
    if (item.visible_on_index === false) miniTags.push(`<span class="dish-mini-tag" style="background:#E2E8F0;color:#475569;">仅POS</span>`);
    if (item.is_hot) miniTags.push(`<span class="dish-mini-tag hot">招牌</span>`);
    if (posDishAllowsSpice(item)) miniTags.push(`<span class="dish-mini-tag spice">可选辣</span>`);

    const delBadgeHtml = (isDishManageMode && isMenuDeleteJiggleMode)
      ? `<button type="button" class="pos-card-del-badge" title="删除此菜品" onclick="event.stopPropagation(); deletePosDish(${Number(item.id)})"><svg class="pos-ico" style="width:13px;height:13px;" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>`
      : "";

    const cardCls = [
      "pos-dish-card",
      isAvail ? "" : "soldout",
      isQuickSoldoutMode ? "soldout-mode" : "",
      isDishManageMode ? "manage-mode" : "",
      (isDishManageMode && isMenuDeleteJiggleMode) ? "jiggle-delete" : ""
    ].filter(Boolean).join(" ");

    return `
      <div class="${cardCls}" data-dish-id="${Number(item.id)}"
        onclick="handleDishClick(${Number(item.id)})"
        onpointerdown="startPosAndroidPointerInteraction(event, 'dish')"
        oncontextmenu="if(isDishManageMode){event.preventDefault();setMenuDeleteJiggleMode(true);}">
        ${delBadgeHtml}
        <div class="pos-dish-card-top">
          <div class="pos-dish-card-titlewrap">
            <div class="dish-card-name-zh ${titleCompactCls}">${escHtml(titleZh)}</div>
            <div class="dish-card-name-ru">${escHtml(item.name || "")}</div>
          </div>
          ${imgUrl ? `<img class="pos-dish-card-thumb" src="${escHtml(imgUrl)}" alt="" loading="lazy" decoding="async" fetchpriority="low" />` : ""}
        </div>
        <div class="dish-card-footer">
          <span class="dish-card-price">${Number(item.price || 0)} ₽</span>
          <div class="pos-dish-footer-right">
            ${miniTags.join("")}${badgeHtml}
          </div>
        </div>
      </div>
    `;
  }).join("");

  if (isDishManageMode) {
    cardsHtml += `
      <button type="button" class="pos-dish-add-tile" onclick="openPosAddDishModal()" title="在此系列中添加新菜品">
        <span class="pos-dish-add-iconbox">
          <svg class="pos-ico" style="width:28px;height:28px;stroke-width:2.2;" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </span>
        <span class="pos-dish-add-label">添加</span>
      </button>
    `;
  }

  grid.innerHTML = cardsHtml;
  if (typeof updatePosDishScrollbar === "function") {
    requestAnimationFrame(updatePosDishScrollbar);
  }
}

async function togglePosDishAvailability(dishId) {
  const dish = posMenuItems.find(d => d.id === dishId);
  if (!dish) return;
  const nextAvail = dish.available === false;
  const label = dish.name_zh || dish.name || `#${dishId}`;

  if (dishId < 0) {
    dish.available = nextAvail;
    const op = posPendingMenuOps.find(x => x.op === "add_dish" && x.temp_id === dishId);
    if (op) {
      op.payload.available = nextAvail;
      op.local_item.available = nextAvail;
      savePendingMenuOps();
    }
    localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
    renderDishGrid();
    showPosToast(`「${label}」已${nextAvail ? "恢复在售" : "设为沽清"}`, "info", 1800);
    return;
  }

  if (navigator.onLine !== false && isPosStaffLoggedIn()) {
    try {
      const res = await authFetch(`${SUPABASE_URL}/menu?id=eq.${dishId}`, {
        method: "PATCH",
        headers: HEADERS,
        body: JSON.stringify({ available: nextAvail })
      });
      if (res.ok) {
        dish.available = nextAvail;
        localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
        renderDishGrid();
        showPosToast(`「${label}」已${nextAvail ? "恢复在售" : "设为沽清"}（已同步云端）`, "success", 2000);
        return;
      }
      const err = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403 || err.code === "42501") {
        alert(`操作失败：${err.message || "当前账号无菜品沽清权限，请联系店主处理"}`);
        return;
      }
    } catch (e) {}
  }

  dish.available = nextAvail;
  localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
  posPendingMenuOps = posPendingMenuOps.filter(x => !(x.op === "toggle_avail" && x.dish_id === dishId));
  posPendingMenuOps.push({ op: "toggle_avail", dish_id: dishId, available: nextAvail, ts: Date.now() });
  savePendingMenuOps();
  renderDishGrid();
  showPosToast(`「${label}」已本地${nextAvail ? "恢复在售" : "设为沽清"}（联网后点“同步菜单”上传）`, "warn", 2500);
}

// 图片压缩与 Supabase Storage 上传（对齐 Admin 逻辑）
function compressPosImageFile(file, maxWidth = 1000) {
  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (w > maxWidth) {
        h = Math.round(h * (maxWidth / w));
        w = maxWidth;
      }
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(blob => {
        if (blob) resolve(blob);
        else reject(new Error("图片压缩失败"));
      }, "image/jpeg", 0.84);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error("无法读取该图片文件"));
    };
    img.src = objUrl;
  });
}

async function uploadPosDishImage(inputEl) {
  const file = inputEl && inputEl.files && inputEl.files[0];
  if (!file) return;
  if (!authSession) {
    inputEl.value = "";
    alert("上传图片需要先登录收银员/管理员账号！");
    openPosLoginModal(false);
    return;
  }
  const stEl = document.getElementById("posDishImgStatus");
  if (stEl) { stEl.style.color = "#2563eb"; stEl.textContent = "正在压缩并上传..."; }
  try {
    const blob = await compressPosImageFile(file, 1000);
    const objectPath = `dishes/dish_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.jpg`;
    const res = await authFetch(`${SUPABASE_ORIGIN}/storage/v1/object/${SUPABASE_STORAGE_BUCKET}/${objectPath}`, {
      method: "POST",
      headers: {
        "apikey": SUPABASE_KEY,
        "Content-Type": blob.type || "image/jpeg",
        "x-upsert": "true"
      },
      body: blob
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || err.error || `HTTP ${res.status}`);
    }
    const publicUrl = `${SUPABASE_ORIGIN}/storage/v1/object/public/${SUPABASE_STORAGE_BUCKET}/${objectPath}`;
    const urlInput = document.getElementById("posNewDishImgUrl");
    if (urlInput) urlInput.value = publicUrl;
    syncPosDishImgPreview();
    if (stEl) { stEl.style.color = "#16a34a"; stEl.textContent = "已上传至云端，记得点保存"; }
  } catch (e) {
    if (stEl) { stEl.style.color = "#dc2626"; stEl.textContent = e.message || "上传失败"; }
    alert(`上传图片失败：${e.message || "网络异常"}`);
  } finally {
    inputEl.value = "";
  }
}

function syncPosDishImgPreview() {
  const url = safeHttpUrl(document.getElementById("posNewDishImgUrl")?.value || "");
  const box = document.getElementById("posDishImgPreview");
  if (!box) return;
  box.innerHTML = url ? `<img src="${escHtml(url)}" alt="菜品预览" />` : "无图";
}

function clearPosDishImage() {
  const urlInput = document.getElementById("posNewDishImgUrl");
  const stEl = document.getElementById("posDishImgStatus");
  if (urlInput) urlInput.value = "";
  if (stEl) stEl.textContent = "";
  syncPosDishImgPreview();
}

function populatePosDishCatSelect(targetCatKey) {
  const sel = document.getElementById("posNewDishCatSelect");
  if (!sel) return;
  const opts = posCategories.map(c =>
    `<option value="${escHtml(c.key)}">${escHtml(c.label)}${c.ru && c.ru !== c.label ? ` (${escHtml(c.ru)})` : ""}</option>`
  ).join("");
  sel.innerHTML = opts + `<option value="__NEW__">+ 新建系列...</option>`;
  if (targetCatKey && posCategories.some(c => c.key === targetCatKey)) {
    sel.value = targetCatKey;
  } else if (posCategories.length && !targetCatKey) {
    sel.value = posCategories[0].key;
  } else {
    sel.value = "__NEW__";
  }
}

// POS 全字段菜品编辑与新增弹窗逻辑
function openPosDishEditor(dishId) {
  if (!requirePosCapability("dish_manage", "编辑菜品信息")) return;
  const dish = posMenuItems.find(d => d.id === dishId);
  if (!dish) return;
  openPosAddDishModal(dish);
}

function openPosAddDishModal(editOrPrefillDish = null) {
  if (!requirePosCapability("dish_manage", editOrPrefillDish && editOrPrefillDish.id ? "编辑菜品" : "新增菜品")) return;
  const isEdit = !!(editOrPrefillDish && editOrPrefillDish.id !== undefined && editOrPrefillDish.id !== null);
  editingDishId = isEdit ? editOrPrefillDish.id : null;

  const titleEl = document.getElementById("posDishModalTitle");
  if (titleEl) {
    titleEl.textContent = isEdit
      ? `编辑菜品：${editOrPrefillDish.name_zh || editOrPrefillDish.name || `#${editingDishId}`}`
      : "+ 添加新菜品";
  }

  const targetCat = editOrPrefillDish ? getPosCategoryKey(editOrPrefillDish) : currentCategory;
  populatePosDishCatSelect(targetCat);

  const src = editOrPrefillDish || {};
  document.getElementById("posNewDishNameZh").value = src.name_zh || "";
  document.getElementById("posNewDishNameRu").value = src.name || "";
  document.getElementById("posNewDishPrice").value = src.price ? String(src.price) : "";
  document.getElementById("posNewDishDescZh").value = src.description_zh || "";
  document.getElementById("posNewDishDescRu").value = src.description || "";
  document.getElementById("posNewDishImgUrl").value = src.image_url || "";

  document.getElementById("posNewDishAvailable").checked = src.available !== false;
  document.getElementById("posNewDishIsHot").checked = !!src.is_hot;
  document.getElementById("posNewDishHasSpice").checked = !!src.has_spice;
  document.getElementById("posNewDishIncludeStats").checked = src.include_in_stats !== false;
  const visOnIdxEl = document.getElementById("posNewDishVisibleOnIndex");
  if (visOnIdxEl) visOnIdxEl.checked = src.visible_on_index !== false;

  if (src.category || src.category_zh) {
    document.getElementById("posNewDishCatZh").value = src.category_zh || src.category || "";
    document.getElementById("posNewDishCatRu").value = src.category || "";
  } else {
    onPosDishCatSelectChange();
  }

  syncPosDishImgPreview();
  const imgSt = document.getElementById("posDishImgStatus");
  if (imgSt) imgSt.textContent = "";
  const stEl = document.getElementById("posNewDishStatus");
  if (stEl) stEl.textContent = "";

  const dupBtn = document.getElementById("btnPosDishDuplicate");
  const delBtn = document.getElementById("btnPosDishDelete");
  const submitBtn = document.getElementById("btnPosAddDishSubmit");
  if (dupBtn) dupBtn.style.display = isEdit ? "inline-flex" : "none";
  if (delBtn) delBtn.style.display = isEdit ? "inline-flex" : "none";
  if (submitBtn) submitBtn.textContent = isEdit ? "保存修改并同步" : "保存并同步上架";

  document.getElementById("posAddDishModal").classList.add("open");
  setTimeout(() => document.getElementById("posNewDishNameZh")?.focus(), 60);
}

function closePosAddDishModal() {
  editingDishId = null;
  document.getElementById("posAddDishModal").classList.remove("open");
}

function duplicatePosDishFromEditor() {
  if (!editingDishId) return;
  const origNameZh = document.getElementById("posNewDishNameZh").value.trim();
  const origNameRu = document.getElementById("posNewDishNameRu").value.trim();
  editingDishId = null;
  document.getElementById("posDishModalTitle").textContent = "+ 复制为新菜品";
  document.getElementById("posNewDishNameZh").value = origNameZh ? `${origNameZh} (新)` : "";
  document.getElementById("posNewDishNameRu").value = origNameRu ? `${origNameRu} (new)` : "";
  const dupBtn = document.getElementById("btnPosDishDuplicate");
  const delBtn = document.getElementById("btnPosDishDelete");
  const submitBtn = document.getElementById("btnPosAddDishSubmit");
  if (dupBtn) dupBtn.style.display = "none";
  if (delBtn) delBtn.style.display = "none";
  if (submitBtn) submitBtn.textContent = "保存并同步上架";
  const stEl = document.getElementById("posNewDishStatus");
  if (stEl) { stEl.style.color = "#0284C7"; stEl.textContent = "已转为新建草稿，请核对名称与价格后点“保存并同步上架”"; }
}

function onPosDishCatSelectChange() {
  const sel = document.getElementById("posNewDishCatSelect");
  const zhEl = document.getElementById("posNewDishCatZh");
  const ruEl = document.getElementById("posNewDishCatRu");
  if (!sel || !zhEl || !ruEl) return;
  if (sel.value && sel.value !== "__NEW__") {
    const matched = posMenuItems.find(x => getPosCategoryKey(x) === sel.value);
    const customCat = posCategories.find(c => c.key === sel.value);
    zhEl.value = (matched && matched.category_zh) ? matched.category_zh : ((customCat && customCat.label) || sel.value);
    ruEl.value = (matched && matched.category) ? matched.category : ((customCat && customCat.ru) || "");
  } else if (sel.value === "__NEW__") {
    zhEl.value = "";
    ruEl.value = "";
    zhEl.focus();
  }
}

async function aiTranslatePosNewDish() {
  const nameZh = document.getElementById("posNewDishNameZh").value.trim();
  const catZh = document.getElementById("posNewDishCatZh").value.trim();
  const descZh = document.getElementById("posNewDishDescZh").value.trim();
  const stEl = document.getElementById("posNewDishStatus");
  if (!nameZh && !catZh && !descZh) {
    if (stEl) { stEl.style.color = "#dc2626"; stEl.textContent = "请先填写中文菜名或简介"; }
    return;
  }
  const btn = document.getElementById("btnPosAiTransDish");
  if (btn) { btn.disabled = true; btn.textContent = "翻译中..."; }
  try {
    const res = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/translate-menu-ru`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name_zh: nameZh,
        category_zh: document.getElementById("posNewDishCatRu").value.trim() ? "" : catZh,
        description_zh: descZh
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) {
      throw new Error((data && (data.detail || data.error)) || `HTTP ${res.status}`);
    }
    if (data.name_ru) document.getElementById("posNewDishNameRu").value = data.name_ru;
    if (data.category_ru && !document.getElementById("posNewDishCatRu").value.trim()) {
      document.getElementById("posNewDishCatRu").value = data.category_ru;
    }
    if (data.description_ru && !document.getElementById("posNewDishDescRu").value.trim()) {
      document.getElementById("posNewDishDescRu").value = data.description_ru;
    }
    if (stEl) { stEl.style.color = "#15803d"; stEl.textContent = `AI 翻译完成 (${data.provider || "AI"})`; }
  } catch (e) {
    if (stEl) { stEl.style.color = "#dc2626"; stEl.textContent = "AI 翻译暂不可用，可直接保存（中文兜底）"; }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "AI 翻译"; }
  }
}

async function submitPosNewDish() {
  const nameZh = document.getElementById("posNewDishNameZh").value.trim();
  let nameRu = document.getElementById("posNewDishNameRu").value.trim();
  const price = Math.round(Number(document.getElementById("posNewDishPrice").value) || 0);
  const catZh = document.getElementById("posNewDishCatZh").value.trim() || "精品新菜";
  let catRu = document.getElementById("posNewDishCatRu").value.trim();
  const descZh = document.getElementById("posNewDishDescZh").value.trim();
  let descRu = document.getElementById("posNewDishDescRu").value.trim();
  const imageUrl = safeHttpUrl(document.getElementById("posNewDishImgUrl").value.trim()) || "";
  const isHot = document.getElementById("posNewDishIsHot").checked;
  const hasSpice = document.getElementById("posNewDishHasSpice").checked;
  const available = document.getElementById("posNewDishAvailable").checked;
  const includeInStats = document.getElementById("posNewDishIncludeStats").checked;
  const visOnIdxEl = document.getElementById("posNewDishVisibleOnIndex");
  const visibleOnIndex = visOnIdxEl ? visOnIdxEl.checked : true;
  const stEl = document.getElementById("posNewDishStatus");

  if (!nameZh && !nameRu) return alert("请至少填写中文菜名或俄文菜名");
  if (!price || price <= 0) return alert("请填写有效价格");

  const isEdit = editingDishId !== null && editingDishId !== undefined;
  const existingDish = isEdit ? posMenuItems.find(d => d.id === editingDishId) : null;
  const isAddon = existingDish ? !!existingDish.is_addon : false;
  const btn = document.getElementById("btnPosAddDishSubmit");
  if (btn) { btn.disabled = true; btn.textContent = "保存中..."; }

  try {
    if ((!nameRu || !catRu || (descZh && !descRu)) && navigator.onLine !== false && authSession) {
      try {
        if (stEl) { stEl.style.color = "#2563eb"; stEl.textContent = "正在尝试 AI 自动生成俄文..."; }
        const trRes = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/translate-menu-ru`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name_zh: nameRu ? "" : nameZh,
            category_zh: catRu ? "" : catZh,
            description_zh: descRu ? "" : descZh
          })
        });
        const tr = await trRes.json().catch(() => ({}));
        if (trRes.ok && tr && tr.ok) {
          if (!nameRu && tr.name_ru) nameRu = tr.name_ru;
          if (!catRu && tr.category_ru) catRu = tr.category_ru;
          if (!descRu && tr.description_ru) descRu = tr.description_ru;
        }
      } catch (e) {}
    }

    const finalNameRu = nameRu || nameZh;
    const finalCatRu = catRu || catZh;
    const finalCatKey = catZh || finalCatRu;
    const maxSort = posMenuItems
      .filter(i => getPosCategoryKey(i) === finalCatKey)
      .reduce((m, i) => Math.max(m, Number(i.sort_order) || Number(i.id) || 0), 0);
    const sortOrder = (existingDish && existingDish.sort_order !== undefined && existingDish.sort_order !== null)
      ? Math.round(Number(existingDish.sort_order))
      : (maxSort + 10);

    const payload = {
      name: finalNameRu,
      name_zh: nameZh || finalNameRu,
      category: finalCatRu,
      category_zh: catZh,
      price,
      description: descRu || descZh,
      description_zh: descZh,
      image_url: imageUrl,
      is_hot: isHot,
      is_addon: isAddon,
      has_spice: hasSpice,
      available,
      include_in_stats: includeInStats,
      visible_on_index: visibleOnIndex,
      sort_order: sortOrder
    };

    if (isEdit) {
      const targetId = editingDishId;
      if (targetId < 0) {
        const idx = posMenuItems.findIndex(d => d.id === targetId);
        if (idx > -1) posMenuItems[idx] = { ...posMenuItems[idx], ...payload };
        const op = posPendingMenuOps.find(x => x.op === "add_dish" && x.temp_id === targetId);
        if (op) {
          op.payload = payload;
          op.local_item = { ...payload, id: targetId };
          savePendingMenuOps();
        }
        sortPosMenuItemsLocal();
        localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
        currentCategory = finalCatKey;
        extractCategories();
        renderCategoryTabs();
        renderDishGrid();
        closePosAddDishModal();
        showPosToast(`菜品「${nameZh || finalNameRu}」已在本地更新`, "info", 2400);
        return;
      }

      if (navigator.onLine !== false && authSession) {
        let res = await authFetch(`${SUPABASE_URL}/menu?id=eq.${targetId}`, {
          method: "PATCH",
          headers: { ...HEADERS, "Prefer": "return=representation" },
          body: JSON.stringify(payload)
        });
        if (!res.ok && res.status === 400) {
          const { visible_on_index: _omitVis, ...fallbackPayload } = payload;
          res = await authFetch(`${SUPABASE_URL}/menu?id=eq.${targetId}`, {
            method: "PATCH",
            headers: { ...HEADERS, "Prefer": "return=representation" },
            body: JSON.stringify(fallbackPayload)
          });
        }
        if (res.ok) {
          const updatedArr = await res.json().catch(() => []);
          const updated = Array.isArray(updatedArr) ? updatedArr[0] : updatedArr;
          const idx = posMenuItems.findIndex(d => d.id === targetId);
          if (idx > -1) posMenuItems[idx] = updated || { ...posMenuItems[idx], ...payload };
          sortPosMenuItemsLocal();
          localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
          currentCategory = finalCatKey;
          extractCategories();
          renderCategoryTabs();
          renderDishGrid();
          closePosAddDishModal();
          await bumpPosMenuVersion();
          showPosToast(`菜品「${nameZh || finalNameRu}」已保存并同步至云端`, "success", 2600);
          return;
        }
        const err = await res.json().catch(() => ({}));
        if (res.status === 401 || res.status === 403 || err.code === "42501") {
          alert(`修改菜品失败：${err.message || "当前账号无修改菜品或调价权限，请联系店主开通"}`);
          return;
        }
      }

      if (!authSession && navigator.onLine !== false) {
        openPosLoginModal(false);
        alert("修改完整菜品信息或价格需要登录收银员/管理员账号！");
        return;
      }

      const idx = posMenuItems.findIndex(d => d.id === targetId);
      if (idx > -1) posMenuItems[idx] = { ...posMenuItems[idx], ...payload };
      sortPosMenuItemsLocal();
      localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
      posPendingMenuOps = posPendingMenuOps.filter(x => !(x.op === "edit_dish" && x.dish_id === targetId));
      posPendingMenuOps.push({ op: "edit_dish", dish_id: targetId, payload, ts: Date.now() });
      savePendingMenuOps();
      currentCategory = finalCatKey;
      extractCategories();
      renderCategoryTabs();
      renderDishGrid();
      closePosAddDishModal();
      showPosToast(`菜品「${nameZh || finalNameRu}」已本地更新，联网后点“同步菜单”上传`, "warn", 3000);
      return;
    }

    // 新增菜品
    if (navigator.onLine !== false && authSession) {
      let res = await authFetch(`${SUPABASE_URL}/menu`, {
        method: "POST",
        headers: { ...HEADERS, "Prefer": "return=representation" },
        body: JSON.stringify(payload)
      });
      if (!res.ok && res.status === 400) {
        const { visible_on_index: _omitVis, ...fallbackPayload } = payload;
        res = await authFetch(`${SUPABASE_URL}/menu`, {
          method: "POST",
          headers: { ...HEADERS, "Prefer": "return=representation" },
          body: JSON.stringify(fallbackPayload)
        });
      }
      if (res.ok) {
        const createdArr = await res.json().catch(() => []);
        const created = Array.isArray(createdArr) ? createdArr[0] : createdArr;
        if (created) posMenuItems.push(created);
        sortPosMenuItemsLocal();
        localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
        currentCategory = finalCatKey;
        extractCategories();
        renderCategoryTabs();
        renderDishGrid();
        closePosAddDishModal();
        await bumpPosMenuVersion();
        showPosToast(`新菜品「${nameZh || finalNameRu}」已添加并同步至云端`, "success", 2800);
        return;
      }
      const err = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403 || err.code === "42501") {
        alert(`新增菜品失败：${err.message || "当前账号无新增菜品权限，请联系店主开通"}`);
        return;
      }
    }

    if (!authSession && navigator.onLine !== false) {
      openPosLoginModal(false);
      alert("上架新菜品需要先登录收银员/管理员账号！");
      return;
    }

    const tempId = -Date.now();
    const localItem = { ...payload, id: tempId };
    posMenuItems.push(localItem);
    sortPosMenuItemsLocal();
    localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
    posPendingMenuOps.push({ op: "add_dish", temp_id: tempId, payload, local_item: localItem, ts: Date.now() });
    savePendingMenuOps();

    currentCategory = finalCatKey;
    extractCategories();
    renderCategoryTabs();
    renderDishGrid();
    closePosAddDishModal();
    showPosToast(`新菜品「${nameZh || finalNameRu}」已在本地上架，联网后点“同步菜单”上传`, "warn", 3200);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = isEdit ? "保存修改并同步" : "保存并同步上架";
    }
  }
}

async function deleteEditingPosDish() {
  if (!editingDishId) return;
  const idToDelete = editingDishId;
  const ok = await deletePosDish(idToDelete);
  if (ok) closePosAddDishModal();
}

async function deletePosDish(dishId) {
  if (!requirePosCapability("dish_manage", "删除菜品")) return false;
  const dish = posMenuItems.find(d => d.id === dishId);
  if (!dish) return false;
  const label = dish.name_zh || dish.name || `#${dishId}`;
  if (!confirm(`确定要彻底删除菜品「${label}」吗？\n删除后前后台菜单将同步移除该菜品。`)) {
    return false;
  }

  if (dishId < 0) {
    posMenuItems = posMenuItems.filter(d => d.id !== dishId);
    posPendingMenuOps = posPendingMenuOps.filter(op => !(op.op === "add_dish" && op.temp_id === dishId));
    savePendingMenuOps();
    localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
    extractCategories();
    renderCategoryTabs();
    renderDishGrid();
    showPosToast(`已移除本地菜品「${label}」`, "info", 2200);
    return true;
  }

  if (navigator.onLine !== false && authSession) {
    try {
      const res = await authFetch(`${SUPABASE_URL}/menu?id=eq.${dishId}`, {
        method: "DELETE",
        headers: HEADERS
      });
      if (res.ok) {
        posMenuItems = posMenuItems.filter(d => d.id !== dishId);
        posPendingMenuOps = posPendingMenuOps.filter(op => op.dish_id !== dishId);
        savePendingMenuOps();
        localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
        extractCategories();
        renderCategoryTabs();
        renderDishGrid();
        await bumpPosMenuVersion();
        showPosToast(`菜品「${label}」已从云端删除`, "success", 2400);
        return true;
      }
      const err = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403 || err.code === "42501") {
        alert(`删除失败：${err.message || "当前账号无删除菜品权限，请联系店主开通"}`);
        return false;
      }
    } catch (e) {}
  }

  if (!authSession && navigator.onLine !== false) {
    openPosLoginModal(false);
    alert("删除菜品需要先登录具有对应权限的账号！");
    return false;
  }

  posMenuItems = posMenuItems.filter(d => d.id !== dishId);
  localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
  posPendingMenuOps = posPendingMenuOps.filter(op => op.dish_id !== dishId);
  posPendingMenuOps.push({ op: "delete_dish", dish_id: dishId, ts: Date.now() });
  savePendingMenuOps();
  extractCategories();
  renderCategoryTabs();
  renderDishGrid();
  showPosToast(`已本地标记删除「${label}」，联网后点“同步菜单”生效`, "warn", 2800);
  return true;
}

// POS 系列（分类）新建 / 改名 / 排序 / 统计 / 删除管理
function openPosCategoryModal(catKey = "") {
  if (!requirePosCapability("dish_manage", "管理菜品系列")) return;
  editingCatKey = String(catKey || "").trim();
  const isEdit = !!editingCatKey && posCategories.some(c => c.key === editingCatKey);
  if (!isEdit) editingCatKey = "";

  const titleEl = document.getElementById("posCatModalTitle");
  const zhEl = document.getElementById("posCatModalNameZh");
  const ruEl = document.getElementById("posCatModalNameRu");
  const extraPanel = document.getElementById("posCatEditExtraPanel");
  const countEl = document.getElementById("posCatDishCount");
  const delBtn = document.getElementById("btnPosCatDelete");
  const stEl = document.getElementById("posCatModalStatus");

  if (stEl) stEl.textContent = "";

  if (isEdit) {
    const matched = posMenuItems.find(d => getPosCategoryKey(d) === editingCatKey);
    const catObj = posCategories.find(c => c.key === editingCatKey);
    const dishCount = posMenuItems.filter(d => getPosCategoryKey(d) === editingCatKey).length;
    if (titleEl) titleEl.textContent = `编辑系列：${(catObj && catObj.label) || editingCatKey}`;
    if (zhEl) zhEl.value = (matched && matched.category_zh) || (catObj && catObj.label) || editingCatKey;
    if (ruEl) ruEl.value = (matched && matched.category) || (catObj && catObj.ru) || "";
    if (extraPanel) extraPanel.style.display = "block";
    if (countEl) countEl.textContent = String(dishCount);
    if (delBtn) delBtn.style.display = "inline-flex";
    updatePosCategorySplitRowBtnUI(editingCatKey, (matched && matched.category) || (catObj && catObj.ru) || "");
  } else {
    if (titleEl) titleEl.textContent = "+ 新建菜品系列";
    if (zhEl) zhEl.value = "";
    if (ruEl) ruEl.value = "";
    if (extraPanel) extraPanel.style.display = "none";
    if (delBtn) delBtn.style.display = "none";
  }

  document.getElementById("posCategoryModal").classList.add("open");
  setTimeout(() => document.getElementById("posCatModalNameZh")?.focus(), 60);
}

function closePosCategoryModal() {
  editingCatKey = "";
  document.getElementById("posCategoryModal").classList.remove("open");
}

async function aiTranslatePosCategory() {
  const catZh = document.getElementById("posCatModalNameZh").value.trim();
  const stEl = document.getElementById("posCatModalStatus");
  if (!catZh) {
    if (stEl) { stEl.style.color = "#dc2626"; stEl.textContent = "请先填写中文系列名"; }
    return;
  }
  const btn = document.getElementById("btnPosAiTransCat");
  if (btn) { btn.disabled = true; btn.textContent = "翻译中..."; }
  try {
    const res = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/translate-menu-ru`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category_zh: catZh })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) {
      throw new Error((data && (data.detail || data.error)) || `HTTP ${res.status}`);
    }
    if (data.category_ru) document.getElementById("posCatModalNameRu").value = data.category_ru;
    if (stEl) { stEl.style.color = "#15803d"; stEl.textContent = `AI 翻译完成 (${data.provider || "AI"})`; }
  } catch (e) {
    if (stEl) { stEl.style.color = "#dc2626"; stEl.textContent = "AI 翻译暂不可用，可直接保存（中文兜底）"; }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "AI 翻译"; }
  }
}

async function savePosCategoryModal() {
  const catZh = document.getElementById("posCatModalNameZh").value.trim();
  let catRu = document.getElementById("posCatModalNameRu").value.trim();
  const stEl = document.getElementById("posCatModalStatus");
  if (!catZh && !catRu) return alert("请至少填写中文系列名或俄文系列名");

  const btn = document.getElementById("btnPosCatSave");
  if (btn) { btn.disabled = true; btn.textContent = "保存中..."; }

  try {
    if (!catRu && navigator.onLine !== false && authSession) {
      try {
        const trRes = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/translate-menu-ru`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category_zh: catZh })
        });
        const tr = await trRes.json().catch(() => ({}));
        if (trRes.ok && tr && tr.ok && tr.category_ru) catRu = tr.category_ru;
      } catch (e) {}
    }

    const finalCatRu = catRu || catZh;
    const finalCatZh = catZh || finalCatRu;
    const finalCatKey = finalCatZh;

    if (!editingCatKey) {
      if (!posCustomCategories.some(c => (c.label || c.key) === finalCatKey)) {
        posCustomCategories.push({ key: finalCatKey, label: finalCatZh, ru: finalCatRu });
        savePosCustomCategories();
      }
      if (!posCategoryOrder.includes(finalCatKey)) {
        posCategoryOrder = posCategories.map(c => c.key).concat([finalCatKey]);
        await savePosCategoryOrderRemote();
      }
      currentCategory = finalCatKey;
      extractCategories();
      renderCategoryTabs();
      renderDishGrid();
      closePosCategoryModal();
      showPosToast(`已新建系列「${finalCatZh}」，可直接点击下方「+ 添加」上架菜品`, "success", 2800);
      return;
    }

    // 重命名已有系列
    const oldKey = editingCatKey;
    const affectedDishes = posMenuItems.filter(d => getPosCategoryKey(d) === oldKey);
    const remoteIds = affectedDishes.filter(d => Number(d.id) > 0).map(d => Number(d.id));
    if (remoteIds.length > 0 && navigator.onLine !== false) {
      if (!authSession) {
        openPosLoginModal(false);
        alert("修改系列名称并同步菜单需要先登录账号！");
        return;
      }
      const res = await authFetch(`${SUPABASE_URL}/menu?id=in.(${remoteIds.join(",")})`, {
        method: "PATCH",
        headers: HEADERS,
        body: JSON.stringify({ category: finalCatRu, category_zh: finalCatZh })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(`系列改名失败：${err.message || "当前账号无修改菜单权限"}`);
        return;
      }
    }

    posMenuItems.forEach(d => {
      if (getPosCategoryKey(d) === oldKey) {
        d.category = finalCatRu;
        d.category_zh = finalCatZh;
      }
    });
    localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));

    posCustomCategories = posCustomCategories.map(c => (c.key === oldKey || c.label === oldKey) ? { key: finalCatKey, label: finalCatZh, ru: finalCatRu } : c);
    savePosCustomCategories();

    posCategoryOrder = posCategories.map(c => (c.key === oldKey ? finalCatKey : c.key));
    await savePosCategoryOrderRemote();
    if (finalCatKey !== oldKey && window.ReceiptTemplate && typeof window.ReceiptTemplate.getSplitRowCategoryMap === "function") {
      const splitMap = window.ReceiptTemplate.getSplitRowCategoryMap();
      if (typeof splitMap[oldKey] === "boolean") {
        splitMap[finalCatKey] = splitMap[oldKey];
        delete splitMap[oldKey];
        const savedMap = window.ReceiptTemplate.setSplitRowCategoryMap(splitMap);
        await savePosSplitRowCategoriesRemote(savedMap);
      }
    }

    currentCategory = finalCatKey;
    extractCategories();
    renderCategoryTabs();
    renderDishGrid();
    closePosCategoryModal();
    showPosToast(`系列已更新为「${finalCatZh}」`, "success", 2400);
  } catch (e) {
    if (stEl) { stEl.style.color = "#dc2626"; stEl.textContent = e.message || "保存失败"; }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "保存系列"; }
  }
}

async function nudgePosCategoryOrder(catKey, delta) {
  if (!catKey) return;
  const keys = posCategories.map(c => c.key);
  const idx = keys.indexOf(catKey);
  const targetIdx = idx + delta;
  if (idx < 0 || targetIdx < 0 || targetIdx >= keys.length) {
    showPosToast(delta < 0 ? "已经是第一个系列" : "已经是最后一个系列", "info", 1600);
    return;
  }
  const tmp = keys[idx];
  keys[idx] = keys[targetIdx];
  keys[targetIdx] = tmp;
  posCategoryOrder = keys;
  extractCategories();
  renderCategoryTabs();
  await savePosCategoryOrderRemote();
  showPosToast("系列展示顺序已更新", "success", 1800);
}

async function togglePosCategoryStats(catKey, val) {
  if (!catKey) return;
  const affected = posMenuItems.filter(d => getPosCategoryKey(d) === catKey);
  if (!affected.length) {
    showPosToast("该系列暂无菜品", "info", 1600);
    return;
  }
  const remoteIds = affected.filter(d => Number(d.id) > 0).map(d => Number(d.id));
  if (remoteIds.length > 0 && navigator.onLine !== false && authSession) {
    const res = await authFetch(`${SUPABASE_URL}/menu?id=in.(${remoteIds.join(",")})`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ include_in_stats: !!val })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      alert(`批量设置失败：${err.message || "当前账号无此权限"}`);
      return;
    }
    await bumpPosMenuVersion();
  }
  affected.forEach(d => { d.include_in_stats = !!val; });
  localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
  showPosToast(`已将该系列全部 ${affected.length} 道菜品设为「${val ? "计入统计" : "不计统计"}」`, "success", 2400);
}

async function togglePosCategoryIndexVisibility(catKey, val) {
  if (!catKey) return;
  const affected = posMenuItems.filter(d => getPosCategoryKey(d) === catKey);
  if (!affected.length) {
    showPosToast("该系列暂无菜品", "info", 1600);
    return;
  }
  const remoteIds = affected.filter(d => Number(d.id) > 0).map(d => Number(d.id));
  if (remoteIds.length > 0 && navigator.onLine !== false && authSession) {
    const res = await authFetch(`${SUPABASE_URL}/menu?id=in.(${remoteIds.join(",")})`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ visible_on_index: !!val })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      alert(`批量设置失败：${err.message || "请检查当前账号编辑权限或稍后重试"}`);
      return;
    }
    await bumpPosMenuVersion();
  }
  affected.forEach(d => { d.visible_on_index = !!val; });
  localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
  renderDishGrid();
  showPosToast(`已将该系列全部 ${affected.length} 道菜品设为「${val ? "顾客端可见" : "仅POS可见"}」`, "success", 2400);
}

function updatePosCategorySplitRowBtnUI(catKey, catRu = "") {
  const btn = document.getElementById("btnPosCatSplitRow");
  if (!btn || !catKey) return;
  const enabled = (window.ReceiptTemplate && typeof window.ReceiptTemplate.isCategorySplitRowEnabled === "function")
    ? window.ReceiptTemplate.isCategorySplitRowEnabled(catKey, catRu)
    : /黄焖|砂锅|Тушён/i.test(`${catKey} ${catRu || ""}`);
  btn.textContent = enabled ? "每份分行出单：开" : "每份分行出单：关";
  btn.classList.toggle("pos-btn-green", enabled);
  btn.classList.toggle("pos-btn-gray", !enabled);
}

async function savePosSplitRowCategoriesRemote(mapObj) {
  if (navigator.onLine === false || !authSession) return false;
  try {
    const res = await authFetch(`${SUPABASE_URL}/settings`, {
      method: "POST",
      headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify([{ key: "split_row_categories", value: JSON.stringify(mapObj || {}) }])
    });
    if (res.ok) {
      await bumpPosMenuVersion();
      return true;
    }
    const err = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403 || err.code === "42501") {
      alert(`同步分行出单开关失败：${err.message || "当前账号无修改系统设置权限"}`);
    }
  } catch (e) {}
  return false;
}

async function togglePosCategorySplitRow(catKey) {
  if (!catKey) return;
  const matched = posMenuItems.find(d => getPosCategoryKey(d) === catKey);
  const catObj = posCategories.find(c => c.key === catKey);
  const catRu = String((matched && matched.category) || (catObj && catObj.ru) || "").trim();
  const currentlyOn = (window.ReceiptTemplate && typeof window.ReceiptTemplate.isCategorySplitRowEnabled === "function")
    ? window.ReceiptTemplate.isCategorySplitRowEnabled(catKey, catRu)
    : /黄焖|砂锅|Тушён/i.test(`${catKey} ${catRu}`);
  const nextVal = !currentlyOn;
  const curMap = (window.ReceiptTemplate && typeof window.ReceiptTemplate.getSplitRowCategoryMap === "function")
    ? window.ReceiptTemplate.getSplitRowCategoryMap()
    : {};
  curMap[String(catKey).trim()] = nextVal;
  if (catRu && catRu !== String(catKey).trim()) {
    delete curMap[catRu];
  }
  const savedMap = (window.ReceiptTemplate && typeof window.ReceiptTemplate.setSplitRowCategoryMap === "function")
    ? window.ReceiptTemplate.setSplitRowCategoryMap(curMap)
    : curMap;
  updatePosCategorySplitRowBtnUI(catKey, catRu);
  const synced = await savePosSplitRowCategoriesRemote(savedMap);
  showPosToast(
    `已将「${(catObj && catObj.label) || catKey}」设为${nextVal ? "每份分行出单" : "合并数量出单"}${synced ? "（已同步云端）" : "（已本地生效）"}`,
    "success",
    2400
  );
}

async function deleteEditingPosCategory() {
  if (!editingCatKey) return;
  const ok = await deletePosCategory(editingCatKey);
  if (ok) closePosCategoryModal();
}

async function deletePosCategory(catKey) {
  if (!requirePosCapability("dish_manage", "删除菜品系列")) return false;
  if (!catKey) return false;
  const catObj = posCategories.find(c => c.key === catKey);
  const label = (catObj && catObj.label) || catKey;
  const dishes = posMenuItems.filter(d => getPosCategoryKey(d) === catKey);
  const confirmMsg = dishes.length
    ? `系列「${label}」下目前有 ${dishes.length} 道菜品！\n确定要删除整个系列以及这 ${dishes.length} 道菜品吗？`
    : `确定要删除空系列「${label}」吗？`;
  if (!confirm(confirmMsg)) return false;

  const remoteDishes = dishes.filter(d => d.id > 0);
  if (remoteDishes.length > 0 && navigator.onLine !== false) {
    if (!authSession) {
      openPosLoginModal(false);
      alert("删除含云端菜品的系列需要先登录有删除权限的账号！");
      return false;
    }
    const remoteIds = remoteDishes.map(d => Number(d.id));
    const res = await authFetch(`${SUPABASE_URL}/menu?id=in.(${remoteIds.join(",")})`, {
      method: "DELETE",
      headers: HEADERS
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      alert(`删除系列失败：${err.message || "当前账号无删除菜单权限"}`);
      return false;
    }
  }

  const deletedIds = new Set(dishes.map(d => d.id));
  posMenuItems = posMenuItems.filter(d => !deletedIds.has(d.id));
  posPendingMenuOps = posPendingMenuOps.filter(op => !deletedIds.has(op.dish_id) && !deletedIds.has(op.temp_id));
  savePendingMenuOps();
  localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));

  posCustomCategories = posCustomCategories.filter(c => c.key !== catKey && c.label !== catKey);
  savePosCustomCategories();
  posCategoryOrder = posCategoryOrder.filter(k => k !== catKey);
  await savePosCategoryOrderRemote();
  if (window.ReceiptTemplate && typeof window.ReceiptTemplate.getSplitRowCategoryMap === "function") {
    const splitMap = window.ReceiptTemplate.getSplitRowCategoryMap();
    if (typeof splitMap[catKey] === "boolean") {
      delete splitMap[catKey];
      const savedMap = window.ReceiptTemplate.setSplitRowCategoryMap(splitMap);
      await savePosSplitRowCategoriesRemote(savedMap);
    }
  }

  extractCategories();
  renderCategoryTabs();
  renderDishGrid();
  showPosToast(`已删除系列「${label}」`, "success", 2400);
  return true;
}

const POS_SPICE_OPTIONS = [
  { key: "不辣", zh: "不辣", ru: "Не острое", levelCls: "level-0" },
  { key: "微辣", zh: "微辣", ru: "Слабо острое", levelCls: "level-1" },
  { key: "中辣", zh: "中辣", ru: "Средне острое", levelCls: "level-2" },
  { key: "重辣", zh: "重辣", ru: "Очень острое", levelCls: "level-3" }
];
let posSpicePickerDishId = null;

function posDishAllowsSpice(item) {
  if (!item) return false;
  if (item.has_spice === true) return true;
  if (item.has_spice === false) return false;
  return /黄焖|Тушён/i.test(`${item.category_zh || ""} ${item.category || ""}`);
}

function resolvePosItemWithMenuCategory(dishOrItem) {
  if (!dishOrItem || typeof dishOrItem !== "object") return dishOrItem;
  if (dishOrItem.category_zh || dishOrItem.category) return dishOrItem;
  const lookupId = Number(dishOrItem.dish_id || dishOrItem.id || 0);
  if (lookupId > 0 && Array.isArray(posMenuItems) && posMenuItems.length) {
    const found = posMenuItems.find(m => Number(m && m.id) === lookupId);
    if (found) {
      return {
        ...dishOrItem,
        category_zh: found.category_zh || "",
        category: found.category || ""
      };
    }
  }
  return dishOrItem;
}

function isPosSplitRowDish(dishOrItem) {
  const enriched = resolvePosItemWithMenuCategory(dishOrItem);
  if (window.ReceiptTemplate && typeof window.ReceiptTemplate.isFreshCookedSplitItem === "function") {
    return window.ReceiptTemplate.isFreshCookedSplitItem(enriched);
  }
  if (!enriched || enriched.is_fee || enriched.name_zh === "打包费") return false;
  const catText = `${enriched.category_zh || ""} ${enriched.category || ""}`.trim();
  if (catText) return /黄焖|砂锅|Тушён/i.test(catText);
  return /黄焖|砂锅/i.test(`${enriched.name_zh || ""} ${enriched.name || ""}`);
}

function addDishToPosCart(dish, remark = "") {
  if (!dish) return;
  const cleanRemark = String(remark || "").trim();
  const dishPrice = Number(dish.price) || 0;
  const splitRow = isPosSplitRowDish(dish);
  const existIdx = splitRow ? -1 : currentCart.findIndex(i =>
    i.dish_id === dish.id &&
    String(i.remark || "").trim() === cleanRemark &&
    Number(i.price) === dishPrice
  );
  if (existIdx > -1) {
    currentCart[existIdx].qty += 1;
    currentSelectedCartIdx = existIdx;
  } else {
    currentCart.push({
      dish_id: dish.id,
      name_zh: dish.name_zh || dish.name || "",
      name_ru: dish.name || "",
      category_zh: dish.category_zh || "",
      category: dish.category || "",
      price: dishPrice,
      orig_price: dishPrice,
      qty: 1,
      remark: cleanRemark
    });
    currentSelectedCartIdx = currentCart.length - 1;
  }
  renderCart();
}

function openPosSpiceModal(dish) {
  if (!dish) return;
  posSpicePickerDishId = dish.id;
  const zhEl = document.getElementById("posSpiceDishNameZh");
  const ruEl = document.getElementById("posSpiceDishNameRu");
  const priceEl = document.getElementById("posSpiceDishPrice");
  const gridEl = document.getElementById("posSpiceOptionsGrid");
  const modalEl = document.getElementById("posSpicePickerModal");
  if (!modalEl || !gridEl) {
    addDishToPosCart(dish, "");
    return;
  }
  if (zhEl) zhEl.textContent = dish.name_zh || dish.name || "未命名菜品";
  if (ruEl) {
    const ruText = (dish.name && dish.name !== dish.name_zh) ? dish.name : "";
    ruEl.textContent = ruText;
    ruEl.style.display = ruText ? "" : "none";
  }
  if (priceEl) priceEl.textContent = `${Number(dish.price) || 0} ₽`;
  gridEl.innerHTML = POS_SPICE_OPTIONS.map(opt => `
    <button type="button" class="pos-spice-btn ${opt.levelCls}" onclick="confirmPosSpicePick('${opt.key}')">
      <span class="pos-spice-btn-zh">${escHtml(opt.zh)}</span>
      <span class="pos-spice-btn-ru">${escHtml(opt.ru)}</span>
    </button>
  `).join("");
  modalEl.classList.add("open");
}

function closePosSpiceModal() {
  posSpicePickerDishId = null;
  document.getElementById("posSpicePickerModal")?.classList.remove("open");
}

function confirmPosSpicePick(spiceKey) {
  const dish = posMenuItems.find(d => d.id === posSpicePickerDishId);
  closePosSpiceModal();
  if (!dish) return;
  addDishToPosCart(dish, spiceKey);
}

function handleDishClick(dishId) {
  if (isPosClickSuppressed()) return;
  if (isQuickSoldoutMode) {
    togglePosDishAvailability(dishId);
    return;
  }
  if (isDishManageMode) {
    if (isMenuDeleteJiggleMode) {
      setMenuDeleteJiggleMode(false);
      return;
    }
    openPosDishEditor(dishId);
    return;
  }
  const dish = posMenuItems.find(d => d.id === dishId);
  if (!dish) return;
  if (dish.available === false) {
    showPosToast(`「${dish.name_zh || dish.name}」当前已沽清`, "warn", 1800);
    return;
  }

  if (posDishAllowsSpice(dish)) {
    openPosSpiceModal(dish);
    return;
  }

  addDishToPosCart(dish, "");
}

// ================= 5. 购物车与点单交互 =================
function renderCart() {
  const tbody = document.getElementById("posCartBody");
  const emptyEl = document.getElementById("posCartEmpty");
  if (!tbody) return;

  if (!currentCart.length) {
    tbody.innerHTML = "";
    if (emptyEl) emptyEl.style.display = "block";
    currentSelectedCartIdx = -1;
  } else {
    if (emptyEl) emptyEl.style.display = "none";
    tbody.innerHTML = currentCart.map((item, idx) => {
      const isSelected = idx === currentSelectedCartIdx;
      const rowSum = (item.price * item.qty).toFixed(1);
      return `
        <tr class="pos-cart-row ${isSelected ? "selected" : ""}" onclick="selectCartRow(${idx})">
          <td style="text-align:center;"><span class="dish-qty-badge">${item.qty}</span></td>
          <td>
            <div class="dish-name-cell">
              <span class="name-zh">${escHtml(item.name_zh)}</span>
              <span class="name-ru">${escHtml(item.name_ru)}</span>
              ${item.remark ? `<span class="dish-remark-tag">※ ${escHtml(item.remark)}</span>` : ""}
            </div>
          </td>
          <td style="text-align:right;"><span class="dish-price-text">${rowSum}</span></td>
        </tr>
      `;
    }).join("");
  }
  updateCartSummary();
}

function selectCartRow(idx) {
  currentSelectedCartIdx = idx;
  renderCart();
}

function computeCartTotals() {
  let totalQty = 0;
  let subtotal = 0;
  currentCart.forEach(i => {
    totalQty += i.qty;
    subtotal += i.price * i.qty;
  });

  let discountAmt = 0;
  if (activeMember && activeMember.discount_rate > 0 && activeMember.discount_rate < 100) {
    const rate = activeMember.discount_rate / 100;
    discountAmt = Number((subtotal * (1 - rate)).toFixed(2));
  }

  const pkgFee = (currentDiningMode === "外卖" && currentCart.length > 0) ? posPackagingFee : 0;
  const rawPayable = Math.max(0, Number((subtotal - discountAmt + pkgFee).toFixed(2)));
  // POS 结账自动抹零（去除小数点后零头），若存在会员折扣则将抹零零头并入折扣额保持账目平衡
  const finalPayable = Math.floor(rawPayable);
  if (discountAmt > 0) {
    discountAmt = Math.max(0, Number((subtotal + pkgFee - finalPayable).toFixed(2)));
  }
  return { totalQty, subtotal, discountAmt, pkgFee, finalPayable };
}

function updateCartSummary() {
  const { totalQty, subtotal, discountAmt, pkgFee, finalPayable } = computeCartTotals();
  document.getElementById("posSumTotalQty").textContent = totalQty;
  document.getElementById("posSumSubtotal").textContent = formatPosAmount(subtotal);
  document.getElementById("posSumDiscount").textContent = `-${formatPosAmount(discountAmt)} ₽`;
  document.getElementById("posSumPkgFee").textContent = `+${formatPosAmount(pkgFee)} ₽`;
  document.getElementById("posSumPayable").textContent = formatPosAmount(finalPayable);
  document.getElementById("btnCheckoutSumText").textContent = `结账收款 ₽ ${formatPosAmount(finalPayable)}`;
  const chkPayableEl = document.getElementById("chkTotalPayable");
  if (chkPayableEl) chkPayableEl.textContent = `${formatPosAmount(finalPayable)} ₽`;
}

function normalizePosDiningMode(mode) {
  return (mode === "打包" || mode === "外卖" || mode === "takeaway") ? "外卖" : "堂食";
}

function getCurrentTableOrModeLabel() {
  if (currentDiningMode !== "堂食") return "外卖";
  const el = document.getElementById("posTableInput");
  const val = el && el.value ? el.value.trim() : "";
  return val || "1号桌";
}

function setDiningMode(mode) {
  const nextMode = normalizePosDiningMode(mode);
  currentDiningMode = nextMode;
  document.getElementById("posDineInGroup")?.classList.toggle("active", nextMode === "堂食");
  document.getElementById("btnDiningDineIn")?.classList.toggle("active", nextMode === "堂食");
  document.getElementById("btnDiningTakeout")?.classList.toggle("active", nextMode === "外卖");
  const tableEl = document.getElementById("posTableInput");
  if (tableEl) {
    tableEl.style.display = nextMode === "堂食" ? "" : "none";
  }
  updateCartSummary();
}

function cartItemQtyChange(delta) {
  if (currentSelectedCartIdx < 0 || currentSelectedCartIdx >= currentCart.length) return;
  const item = currentCart[currentSelectedCartIdx];
  if (delta > 0 && isPosSplitRowDish(item)) {
    const addCount = Math.max(1, Math.floor(delta));
    const clones = [];
    for (let k = 0; k < addCount; k++) {
      clones.push({ ...item, qty: 1 });
    }
    currentCart.splice(currentSelectedCartIdx + 1, 0, ...clones);
    currentSelectedCartIdx += addCount;
    renderCart();
    return;
  }
  item.qty += delta;
  if (item.qty <= 0) {
    currentCart.splice(currentSelectedCartIdx, 1);
    currentSelectedCartIdx = currentCart.length ? Math.min(currentSelectedCartIdx, currentCart.length - 1) : -1;
  }
  renderCart();
}

function cartItemDelete() {
  if (currentSelectedCartIdx < 0 || currentSelectedCartIdx >= currentCart.length) return;
  currentCart.splice(currentSelectedCartIdx, 1);
  currentSelectedCartIdx = currentCart.length ? Math.min(currentSelectedCartIdx, currentCart.length - 1) : -1;
  renderCart();
}

function clearCurrentCart() {
  if (recheckoutState) {
    cancelRecheckoutMode();
    return;
  }
  if (!currentCart.length) return;
  if (!confirm("确定要清空当前未结账单吗？")) return;
  currentCart = [];
  currentSelectedCartIdx = -1;
  activeMember = null;
  currentOrderDinersCount = null;
  updateMemberUI();
  renderCart();
}

// 口味备注
function openRemarkModal() {
  if (currentSelectedCartIdx < 0 || currentSelectedCartIdx >= currentCart.length) {
    showPosToast("请先在左侧选择需要添加备注的菜品", "warn");
    return;
  }
  const inp = document.getElementById("remarkTextInput");
  const oldRemark = String(currentCart[currentSelectedCartIdx].remark || "").trim();
  remarkOldValue = oldRemark;
  inp.value = "";
  if (oldRemark) {
    inp.placeholder = oldRemark;
    inp.classList.add("is-old-placeholder");
    remarkReplacePending = true;
  } else {
    inp.placeholder = REMARK_DEFAULT_PLACEHOLDER;
    inp.classList.remove("is-old-placeholder");
    remarkReplacePending = false;
  }
  document.getElementById("remarkModal").classList.add("open");
}

function closeRemarkModal() {
  document.getElementById("remarkModal").classList.remove("open");
  const inp = document.getElementById("remarkTextInput");
  if (inp) {
    inp.placeholder = REMARK_DEFAULT_PLACEHOLDER;
    inp.classList.remove("is-old-placeholder");
  }
  remarkOldValue = "";
  remarkReplacePending = false;
}

function appendRemarkTag(tag) {
  const inp = document.getElementById("remarkTextInput");
  if (remarkReplacePending) {
    remarkReplacePending = false;
    inp.placeholder = REMARK_DEFAULT_PLACEHOLDER;
    inp.classList.remove("is-old-placeholder");
    inp.value = tag;
    return;
  }
  inp.value = inp.value ? `${inp.value} ${tag}` : tag;
}

function clearRemarkInput() {
  const inp = document.getElementById("remarkTextInput");
  inp.value = "";
  inp.placeholder = REMARK_DEFAULT_PLACEHOLDER;
  inp.classList.remove("is-old-placeholder");
  remarkReplacePending = false;
}

function saveCartRemark() {
  if (currentSelectedCartIdx >= 0 && currentSelectedCartIdx < currentCart.length) {
    const inp = document.getElementById("remarkTextInput");
    const newVal = inp.value.trim();
    if (remarkReplacePending && !newVal) {
      currentCart[currentSelectedCartIdx].remark = remarkOldValue;
    } else {
      currentCart[currentSelectedCartIdx].remark = newVal;
    }
    renderCart();
  }
  closeRemarkModal();
}

// 触控小键盘改量/改价
function openKeypadModal(target) {
  if (target === "price" && !requirePosCapability("cart_price_edit", "修改菜品单价")) return;
  if (currentSelectedCartIdx < 0 || currentSelectedCartIdx >= currentCart.length) {
    showPosToast("请先在左侧选择菜品", "warn");
    return;
  }
  currentKeypadTarget = target;
  const titleEl = document.getElementById("keypadModalTitle");
  const displayEl = document.getElementById("keypadDisplay");
  const item = currentCart[currentSelectedCartIdx];

  if (target === "qty") {
    titleEl.textContent = `修改数量 · ${item.name_zh}`;
    displayEl.value = String(item.qty);
  } else if (target === "price") {
    titleEl.textContent = `单品改价 · ${item.name_zh}`;
    displayEl.value = String(item.price);
  }
  keypadReplaceOnFirstInput = true;
  displayEl.classList.add("is-old-value");
  document.getElementById("keypadModal").classList.add("open");
}

function closeKeypadModal() {
  document.getElementById("keypadModal").classList.remove("open");
  keypadReplaceOnFirstInput = false;
  const displayEl = document.getElementById("keypadDisplay");
  if (displayEl) displayEl.classList.remove("is-old-value");
}

function keypadNumPress(char) {
  const inp = document.getElementById("keypadDisplay");
  if (keypadReplaceOnFirstInput) {
    keypadReplaceOnFirstInput = false;
    inp.classList.remove("is-old-value");
    if (char === "back") {
      inp.value = "";
    } else if (char === ".") {
      inp.value = "0.";
    } else {
      inp.value = char;
    }
    return;
  }
  if (char === "back") {
    inp.value = inp.value.slice(0, -1);
  } else if (char === ".") {
    if (!inp.value.includes(".")) inp.value = (inp.value || "0") + ".";
  } else {
    inp.value += char;
  }
}

function submitKeypadModal() {
  const val = Number(document.getElementById("keypadDisplay").value);
  if (isNaN(val) || val <= 0) {
    alert("请输入大于 0 的有效数字");
    return;
  }
  const item = currentCart[currentSelectedCartIdx];
  if (currentKeypadTarget === "qty") {
    const nextQty = Math.max(1, Math.round(val));
    if (isPosSplitRowDish(item)) {
      item.qty = 1;
      if (nextQty > 1) {
        const clones = [];
        for (let k = 1; k < nextQty; k++) {
          clones.push({ ...item, qty: 1 });
        }
        currentCart.splice(currentSelectedCartIdx + 1, 0, ...clones);
        currentSelectedCartIdx += nextQty - 1;
      }
    } else {
      item.qty = nextQty;
    }
  } else if (currentKeypadTarget === "price") {
    item.price = Number(val.toFixed(2));
  }
  closeKeypadModal();
  renderCart();
}

// 挂单与取单
function holdCurrentOrder() {
  if (recheckoutState) {
    alert("当前正在反结账修改原单，不能暂存挂单！请先完成结账，或点击「放弃反结账」。");
    return;
  }
  if (!currentCart.length) return showPosToast("当前账单为空，无需挂单", "warn");
  const table = getCurrentTableOrModeLabel();
  const holdItem = {
    id: Date.now(),
    time: new Date().toLocaleTimeString(),
    table,
    diningMode: currentDiningMode,
    cart: [...currentCart],
    member: activeMember,
    diners_count: Number.isInteger(currentOrderDinersCount) ? currentOrderDinersCount : null
  };
  heldOrders.push(holdItem);
  localStorage.setItem(POS_STORAGE_KEY_HOLD_ORDERS, JSON.stringify(heldOrders));
  updateHoldBadge();

  currentCart = [];
  currentSelectedCartIdx = -1;
  activeMember = null;
  currentOrderDinersCount = null;
  updateMemberUI();
  renderCart();
  showPosToast(`已挂起 [${table}] 账单，可先为下位顾客点单`, "info");
}

function updateHoldBadge() {
  const el = document.getElementById("posHoldCount");
  if (el) el.textContent = heldOrders.length;
}

function openPendingOrdersModal() {
  const listEl = document.getElementById("pendingOrdersList");
  if (!heldOrders.length) {
    listEl.innerHTML = `<div style="text-align:center;padding:30px;color:#94a3b8;">暂无挂单记录</div>`;
  } else {
    listEl.innerHTML = heldOrders.map((h, idx) => `
      <div class="mem-search-item">
        <div>
          <b>${escHtml(h.table)} (${escHtml(h.diningMode)})</b> · <small>${escHtml(h.time)}</small>
          <div style="font-size:12px;color:#64748b;margin-top:2px;">
            ${h.cart.map(c => `${escHtml(c.name_zh)}x${c.qty}`).join(", ")}
          </div>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="pos-btn-action" onclick="resumeHeldOrder(${idx})">取单</button>
          <button type="button" class="pos-btn-top pos-btn-danger" onclick="deleteHeldOrder(${idx})">作废</button>
        </div>
      </div>
    `).join("");
  }
  document.getElementById("pendingOrdersModal").classList.add("open");
}

function closePendingOrdersModal() {
  document.getElementById("pendingOrdersModal").classList.remove("open");
}

function resumeHeldOrder(idx) {
  if (currentCart.length && !confirm("当前有正在点单的内容，取单将覆盖当前单，是否继续？")) return;
  const h = heldOrders[idx];
  if (!h) return;
  currentCart = h.cart || [];
  currentSelectedCartIdx = currentCart.length ? 0 : -1;
  const restoredMode = normalizePosDiningMode(h.diningMode || "堂食");
  activeMember = h.member || null;
  currentOrderDinersCount = Number.isInteger(Number(h.diners_count)) && h.diners_count !== null && h.diners_count !== undefined
    ? Number(h.diners_count)
    : null;
  const tableEl = document.getElementById("posTableInput");
  if (tableEl && restoredMode === "堂食") {
    const rawTable = String(h.table || "1号桌").replace(/号台$/, "号桌");
    const hasOpt = Array.from(tableEl.options || []).some(opt => opt.value === rawTable);
    tableEl.value = hasOpt ? rawTable : "1号桌";
  }
  setDiningMode(restoredMode);
  updateMemberUI();
  renderCart();

  heldOrders.splice(idx, 1);
  localStorage.setItem(POS_STORAGE_KEY_HOLD_ORDERS, JSON.stringify(heldOrders));
  updateHoldBadge();
  closePendingOrdersModal();
}

function deleteHeldOrder(idx) {
  if (!confirm("确定作废该挂单吗？")) return;
  heldOrders.splice(idx, 1);
  localStorage.setItem(POS_STORAGE_KEY_HOLD_ORDERS, JSON.stringify(heldOrders));
  updateHoldBadge();
  openPendingOrdersModal();
}

// ================= 6. 会员体系与前台管理 =================
function generateDefaultMemberNo() {
  let maxSeq = 0;
  if (Array.isArray(cachedMembersList)) {
    for (const m of cachedMembersList) {
      const match = /^VIP88(\d+)$/i.exec(String(m?.member_no || "").trim());
      if (match) {
        const n = parseInt(match[1], 10);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    }
  }
  return `VIP88${String(maxSeq + 1).padStart(2, "0")}`;
}

async function refreshMembersCache(isManual = false) {
  if (!isPosStaffLoggedIn()) {
    cachedMembersList = [];
    return false;
  }
  if (navigator.onLine === false) {
    if (isManual) showPosToast("当前处于离线状态，展示本地缓存会员列表", "warn");
    return false;
  }
  if (!hasCloudAuthSession()) {
    if (isManual) showPosToast("当前为离线登录，请先点击收银员联网验证后再刷新云端会员", "warn", 3200);
    return false;
  }
  try {
    const res = await authFetch(`${SUPABASE_URL}/members?select=*&order=updated_at.desc`, { headers: HEADERS, timeoutMs: 8000 });
    if (res.ok) {
      const rows = await res.json().catch(() => []);
      cachedMembersList = Array.isArray(rows) ? rows : [];
      lastMembersFetchAt = Date.now();
      localStorage.setItem(POS_STORAGE_KEY_MEMBERS, JSON.stringify(cachedMembersList));
      if (activeMember) {
        const refreshed = cachedMembersList.find(m => m.id === activeMember.id);
        if (refreshed) {
          activeMember = refreshed;
          updateMemberUI();
          updateCartSummary();
        }
      }
      renderMgrMembersTable(cachedMembersList);
      if (posActiveBgoldMemberId) {
        const bgoldM = cachedMembersList.find(m => Number(m.id) === Number(posActiveBgoldMemberId));
        const bgoldModal = document.getElementById("posMemberDetailModal");
        if (bgoldM && bgoldModal && bgoldModal.classList.contains("open")) {
          renderPosMemberBlackGoldModal(bgoldM);
        }
      }
      if (isManual) showPosToast("会员数据已刷新！", "success");
      return true;
    }
    if (isManual) showPosToast(`刷新会员失败 (HTTP ${res.status})`, "error");
  } catch (e) {
    if (isManual) {
      if (e.code === "POS_NOT_AUTHENTICATED" || e.code === "POS_SESSION_EXPIRED" || e.code === "POS_OFFLINE_AUTH_REQUIRED") {
        openPosLoginModal(false);
        showPosToast("请先联网验证收银员账号以读取云端会员数据", "warn");
      } else {
        showPosToast("会员缓存刷新失败，继续使用本地缓存", "warn");
      }
    }
  }
  return false;
}

const POS_COMMON_PINYIN_MAP = {
  "许": "xu", "徐": "xu", "赵": "zhao", "钱": "qian", "孙": "sun", "李": "li", "周": "zhou", "吴": "wu",
  "郑": "zheng", "王": "wang", "冯": "feng", "陈": "chen", "褚": "chu", "卫": "wei", "蒋": "jiang", "沈": "shen",
  "韩": "han", "杨": "yang", "朱": "zhu", "秦": "qin", "尤": "you", "何": "he", "吕": "lv", "施": "shi",
  "张": "zhang", "孔": "kong", "曹": "cao", "严": "yan", "华": "hua", "金": "jin", "魏": "wei", "陶": "tao",
  "姜": "jiang", "戚": "qi", "谢": "xie", "邹": "zou", "喻": "yu", "柏": "bai", "水": "shui", "窦": "dou",
  "章": "zhang", "云": "yun", "苏": "su", "潘": "pan", "葛": "ge", "奚": "xi", "范": "fan", "彭": "peng",
  "郎": "lang", "鲁": "lu", "韦": "wei", "昌": "chang", "马": "ma", "苗": "miao", "凤": "feng", "花": "hua",
  "方": "fang", "俞": "yu", "任": "ren", "袁": "yuan", "柳": "liu", "酆": "feng", "鲍": "bao", "史": "shi",
  "唐": "tang", "费": "fei", "廉": "lian", "岑": "cen", "薛": "xue", "雷": "lei", "贺": "he", "倪": "ni",
  "汤": "tang", "滕": "teng", "殷": "yin", "罗": "luo", "毕": "bi", "郝": "hao", "邬": "wu", "安": "an",
  "常": "chang", "乐": "le", "于": "yu", "时": "shi", "傅": "fu", "皮": "pi", "卞": "bian", "齐": "qi",
  "康": "kang", "伍": "wu", "余": "yu", "元": "yuan", "卜": "bu", "顾": "gu", "孟": "meng", "平": "ping",
  "黄": "huang", "和": "he", "穆": "mu", "萧": "xiao", "尹": "yin", "姚": "yao", "邵": "shao", "湛": "zhan",
  "汪": "wang", "祁": "qi", "毛": "mao", "禹": "yu", "狄": "di", "米": "mi", "贝": "bei", "明": "ming",
  "臧": "zang", "计": "ji", "伏": "fu", "成": "cheng", "戴": "dai", "谈": "tan", "宋": "song", "茅": "mao",
  "庞": "pang", "熊": "xiong", "纪": "ji", "舒": "shu", "屈": "qu", "项": "xiang", "祝": "zhu", "董": "dong",
  "梁": "liang", "杜": "du", "阮": "ruan", "蓝": "lan", "闵": "min", "席": "xi", "季": "ji", "麻": "ma",
  "强": "qiang", "贾": "jia", "路": "lu", "娄": "lou", "危": "wei", "江": "jiang", "童": "tong", "颜": "yan",
  "郭": "guo", "梅": "mei", "盛": "sheng", "林": "lin", "刁": "diao", "钟": "zhong", "丘": "qiu", "骆": "luo",
  "高": "gao", "夏": "xia", "蔡": "cai", "田": "tian", "樊": "fan", "胡": "hu", "凌": "ling", "霍": "huo",
  "虞": "yu", "万": "wan", "支": "zhi", "柯": "ke", "昝": "zan", "管": "guan", "卢": "lu", "莫": "mo",
  "经": "jing", "房": "fang", "裘": "qiu", "缪": "miao", "干": "gan", "解": "xie", "应": "ying", "宗": "zong",
  "丁": "ding", "宣": "xuan", "贲": "ben", "邓": "deng", "郁": "yu", "单": "shan", "杭": "hang", "洪": "hong",
  "包": "bao", "诸": "zhu", "左": "zuo", "石": "shi", "崔": "cui", "吉": "ji", "钮": "niu", "龚": "gong",
  "程": "cheng", "嵇": "ji", "邢": "xing", "滑": "hua", "裴": "pei", "陆": "lu", "荣": "rong", "翁": "weng",
  "荀": "xun", "羊": "yang", "於": "yu", "惠": "hui", "甄": "zhen", "曲": "qu", "家": "jia", "封": "feng",
  "芮": "rui", "羿": "yi", "储": "chu", "靳": "jin", "汲": "ji", "邴": "bing", "糜": "mi", "松": "song",
  "井": "jing", "段": "duan", "富": "fu", "巫": "wu", "乌": "wu", "焦": "jiao", "巴": "ba", "弓": "gong",
  "牧": "mu", "隗": "kui", "山": "shan", "谷": "gu", "车": "che", "侯": "hou", "宓": "mi", "蓬": "peng",
  "全": "quan", "郗": "xi", "班": "ban", "仰": "yang", "秋": "qiu", "仲": "zhong", "伊": "yi", "宫": "gong",
  "宁": "ning", "仇": "qiu", "栾": "luan", "暴": "bao", "甘": "gan", "钭": "tou", "厉": "li", "戎": "rong",
  "祖": "zu", "武": "wu", "符": "fu", "刘": "liu", "景": "jing", "詹": "zhan", "束": "shu", "龙": "long",
  "叶": "ye", "幸": "xing", "司": "si", "韶": "shao", "郜": "gao", "黎": "li", "蓟": "ji", "薄": "bo",
  "印": "yin", "宿": "su", "白": "bai", "怀": "huai", "蒲": "pu", "邰": "tai", "从": "cong", "鄂": "e",
  "索": "suo", "咸": "xian", "籍": "ji", "赖": "lai", "卓": "zhuo", "蔺": "lin", "屠": "tu", "蒙": "meng",
  "池": "chi", "乔": "qiao", "阴": "yin", "胥": "xu", "能": "neng", "苍": "cang", "双": "shuang", "闻": "wen",
  "莘": "shen", "党": "dang", "翟": "zhai", "谭": "tan", "贡": "gong", "劳": "lao", "逄": "pang", "姬": "ji",
  "申": "shen", "扶": "fu", "堵": "du", "冉": "ran", "宰": "zai", "郦": "li", "雍": "yong", "却": "que",
  "桑": "sang", "桂": "gui", "濮": "pu", "牛": "niu", "寿": "shou", "通": "tong", "边": "bian", "扈": "hu",
  "燕": "yan", "冀": "ji", "郏": "jia", "浦": "pu", "尚": "shang", "农": "nong", "温": "wen", "别": "bie",
  "庄": "zhuang", "晏": "yan", "柴": "chai", "瞿": "qu", "阎": "yan", "充": "chong", "慕": "mu", "连": "lian",
  "茹": "ru", "习": "xi", "宦": "huan", "艾": "ai", "鱼": "yu", "容": "rong", "向": "xiang", "古": "gu",
  "易": "yi", "慎": "shen", "戈": "ge", "廖": "liao", "庾": "yu", "终": "zhong", "暨": "ji", "居": "ju",
  "衡": "heng", "步": "bu", "都": "du", "耿": "geng", "满": "man", "弘": "hong", "匡": "kuang", "国": "guo",
  "文": "wen", "寇": "kou", "广": "guang", "禄": "lu", "阙": "que", "东": "dong", "欧": "ou", "殳": "shu",
  "沃": "wo", "利": "li", "蔚": "wei", "越": "yue", "夔": "kui", "隆": "long", "师": "shi", "巩": "gong",
  "厍": "she", "聂": "nie", "晁": "chao", "勾": "gou", "敖": "ao", "融": "rong", "冷": "leng", "訾": "zi",
  "辛": "xin", "阚": "kan", "那": "na", "简": "jian", "饶": "rao", "空": "kong", "曾": "zeng", "毋": "wu",
  "沙": "sha", "乜": "nie", "养": "yang", "鞠": "ju", "须": "xu", "丰": "feng", "巢": "chao", "关": "guan",
  "蒯": "kuai", "相": "xiang", "查": "zha", "后": "hou", "荆": "jing", "红": "hong", "游": "you", "竺": "zhu",
  "权": "quan", "逯": "lu", "盖": "ge", "益": "yi", "桓": "huan", "公": "gong", "丞": "cheng"
};

const POS_PINYIN_ANCHORS = [
  ["a", "啊"], ["ai", "哎"], ["an", "安"], ["ang", "肮"], ["ao", "凹"],
  ["ba", "八"], ["bai", "白"], ["ban", "班"], ["bang", "帮"], ["bao", "包"], ["bei", "杯"], ["ben", "奔"], ["beng", "崩"], ["bi", "逼"], ["bian", "边"], ["biao", "标"], ["bie", "憋"], ["bin", "宾"], ["bing", "冰"], ["bo", "波"], ["bu", "不"],
  ["ca", "擦"], ["cai", "猜"], ["can", "餐"], ["cang", "仓"], ["cao", "操"], ["ce", "册"], ["cen", "参"], ["ceng", "曾"], ["cha", "插"], ["chai", "拆"], ["chan", "搀"], ["chang", "昌"], ["chao", "抄"], ["che", "车"], ["chen", "尘"], ["cheng", "撑"], ["chi", "吃"], ["chong", "充"], ["chou", "抽"], ["chu", "出"], ["chua", "歘"], ["chuai", "揣"], ["chuan", "川"], ["chuang", "窗"], ["chui", "吹"], ["chun", "春"], ["chuo", "戳"], ["ci", "词"], ["cong", "聪"], ["cou", "凑"], ["cu", "粗"], ["cuan", "蹿"], ["cui", "催"], ["cun", "村"], ["cuo", "搓"],
  ["da", "搭"], ["dai", "呆"], ["dan", "单"], ["dang", "当"], ["dao", "刀"], ["de", "的"], ["dei", "得"], ["deng", "灯"], ["di", "低"], ["dia", "嗲"], ["dian", "颠"], ["diao", "雕"], ["die", "爹"], ["ding", "丁"], ["diu", "丢"], ["dong", "东"], ["dou", "都"], ["du", "督"], ["duan", "端"], ["dui", "堆"], ["dun", "吨"], ["duo", "多"],
  ["e", "阿"], ["ei", "诶"], ["en", "恩"], ["er", "儿"],
  ["fa", "发"], ["fan", "帆"], ["fang", "方"], ["fei", "飞"], ["fen", "分"], ["feng", "风"], ["fo", "佛"], ["fou", "否"], ["fu", "夫"],
  ["ga", "咖"], ["gai", "该"], ["gan", "干"], ["gang", "刚"], ["gao", "高"], ["ge", "哥"], ["gei", "给"], ["gen", "根"], ["geng", "更"], ["gong", "工"], ["gou", "沟"], ["gu", "姑"], ["gua", "瓜"], ["guai", "乖"], ["guan", "关"], ["guang", "光"], ["gui", "归"], ["gun", "滚"], ["guo", "锅"],
  ["ha", "哈"], ["hai", "海"], ["han", "憨"], ["hang", "夯"], ["hao", "好"], ["he", "喝"], ["hei", "黑"], ["hen", "痕"], ["heng", "哼"], ["hong", "轰"], ["hou", "侯"], ["hu", "呼"], ["hua", "花"], ["huai", "怀"], ["huan", "欢"], ["huang", "荒"], ["hui", "灰"], ["hun", "昏"], ["huo", "豁"],
  ["ji", "机"], ["jia", "家"], ["jian", "尖"], ["jiang", "江"], ["jiao", "交"], ["jie", "接"], ["jin", "斤"], ["jing", "京"], ["jiong", "窘"], ["jiu", "揪"], ["ju", "居"], ["juan", "捐"], ["jue", "决"], ["jun", "军"],
  ["ka", "咖"], ["kai", "开"], ["kan", "刊"], ["kang", "康"], ["kao", "考"], ["ke", "科"], ["ken", "肯"], ["keng", "坑"], ["kong", "空"], ["kou", "抠"], ["ku", "哭"], ["kua", "夸"], ["kuai", "快"], ["kuan", "宽"], ["kuang", "框"], ["kui", "亏"], ["kun", "坤"], ["kuo", "扩"],
  ["la", "拉"], ["lai", "来"], ["lan", "兰"], ["lang", "郎"], ["lao", "捞"], ["le", "乐"], ["lei", "雷"], ["leng", "冷"], ["li", "哩"], ["lia", "俩"], ["lian", "连"], ["liang", "凉"], ["liao", "撩"], ["lie", "列"], ["lin", "林"], ["ling", "灵"], ["liu", "溜"], ["long", "龙"], ["lou", "楼"], ["lu", "卢"], ["luan", "乱"], ["lue", "略"], ["lun", "抡"], ["luo", "罗"], ["lv", "驴"],
  ["ma", "妈"], ["mai", "埋"], ["man", "蛮"], ["mang", "忙"], ["mao", "猫"], ["me", "么"], ["mei", "眉"], ["men", "门"], ["meng", "蒙"], ["mi", "咪"], ["mian", "眠"], ["miao", "喵"], ["mie", "咩"], ["min", "民"], ["ming", "名"], ["miu", "谬"], ["mo", "摸"], ["mou", "谋"], ["mu", "母"],
  ["na", "拿"], ["nai", "奶"], ["nan", "南"], ["nang", "囊"], ["nao", "挠"], ["ne", "呢"], ["nei", "内"], ["nen", "嫩"], ["neng", "能"], ["ni", "妮"], ["nian", "粘"], ["niang", "娘"], ["niao", "鸟"], ["nie", "捏"], ["nin", "您"], ["ning", "宁"], ["niu", "牛"], ["nong", "农"], ["nu", "奴"], ["nuan", "暖"], ["nue", "虐"], ["nuo", "挪"], ["nv", "女"],
  ["o", "哦"], ["ou", "欧"],
  ["pa", "趴"], ["pai", "拍"], ["pan", "潘"], ["pang", "旁"], ["pao", "抛"], ["pei", "胚"], ["pen", "喷"], ["peng", "烹"], ["pi", "批"], ["pian", "偏"], ["piao", "飘"], ["pie", "撇"], ["pin", "拼"], ["ping", "平"], ["po", "坡"], ["pou", "剖"], ["pu", "铺"],
  ["qi", "七"], ["qia", "掐"], ["qian", "千"], ["qiang", "枪"], ["qiao", "敲"], ["qie", "切"], ["qin", "亲"], ["qing", "清"], ["qiong", "穷"], ["qiu", "秋"], ["qu", "区"], ["quan", "圈"], ["que", "缺"], ["qun", "群"],
  ["ran", "然"], ["rang", "嚷"], ["rao", "饶"], ["re", "热"], ["ren", "人"], ["reng", "扔"], ["ri", "日"], ["rong", "容"], ["rou", "柔"], ["ru", "如"], ["ruan", "软"], ["rui", "锐"], ["run", "润"], ["ruo", "若"],
  ["sa", "撒"], ["sai", "塞"], ["san", "三"], ["sang", "桑"], ["sao", "骚"], ["se", "色"], ["sen", "森"], ["seng", "僧"], ["sha", "沙"], ["shai", "筛"], ["shan", "山"], ["shang", "商"], ["shao", "烧"], ["she", "奢"], ["shen", "申"], ["sheng", "生"], ["shi", "诗"], ["shou", "收"], ["shu", "书"], ["shua", "刷"], ["shuai", "衰"], ["shuan", "栓"], ["shuang", "双"], ["shui", "水"], ["shun", "顺"], ["shuo", "说"], ["si", "丝"], ["song", "松"], ["sou", "搜"], ["su", "苏"], ["suan", "酸"], ["sui", "虽"], ["sun", "孙"], ["suo", "缩"],
  ["ta", "他"], ["tai", "胎"], ["tan", "摊"], ["tang", "汤"], ["tao", "涛"], ["te", "特"], ["teng", "疼"], ["ti", "梯"], ["tian", "天"], ["tiao", "挑"], ["tie", "贴"], ["ting", "听"], ["tong", "通"], ["tou", "偷"], ["tu", "突"], ["tuan", "湍"], ["tui", "推"], ["tun", "吞"], ["tuo", "托"],
  ["wa", "挖"], ["wai", "歪"], ["wan", "弯"], ["wang", "汪"], ["wei", "威"], ["wen", "温"], ["weng", "翁"], ["wo", "窝"], ["wu", "屋"],
  ["xi", "西"], ["xia", "虾"], ["xian", "先"], ["xiang", "香"], ["xiao", "消"], ["xie", "些"], ["xin", "心"], ["xing", "星"], ["xiong", "兄"], ["xiu", "修"], ["xu", "虚"], ["xuan", "宣"], ["xue", "薛"], ["xun", "勋"],
  ["ya", "压"], ["yan", "烟"], ["yang", "央"], ["yao", "腰"], ["ye", "耶"], ["yi", "一"], ["yin", "音"], ["ying", "英"], ["yo", "哟"], ["yong", "拥"], ["you", "优"], ["yu", "鱼"], ["yuan", "冤"], ["yue", "约"], ["yun", "晕"],
  ["za", "扎"], ["zai", "灾"], ["zan", "赞"], ["zang", "脏"], ["zao", "遭"], ["ze", "责"], ["zei", "贼"], ["zen", "怎"], ["zeng", "增"], ["zha", "渣"], ["zhai", "摘"], ["zhan", "沾"], ["zhang", "张"], ["zhao", "招"], ["zhe", "遮"], ["zhen", "真"], ["zheng", "正"], ["zhi", "之"], ["zhong", "中"], ["zhou", "周"], ["zhu", "猪"], ["zhua", "抓"], ["zhuai", "拽"], ["zhuan", "专"], ["zhuang", "庄"], ["zhui", "追"], ["zhun", "准"], ["zhuo", "桌"], ["zi", "资"], ["zong", "宗"], ["zou", "邹"], ["zu", "租"], ["zuan", "钻"], ["zui", "嘴"], ["zun", "尊"], ["zuo", "作"]
];

const POS_PINYIN_COLLATOR = (() => {
  try {
    const col = new Intl.Collator("zh-CN-u-co-pinyin");
    if (col.compare("啊", "吧") < 0 && col.compare("许", "匝") < 0) return col;
  } catch (e) {}
  return null;
})();

const posCharPinyinCache = new Map();
function getPosChineseCharPinyin(ch) {
  if (!ch || ch.charCodeAt(0) < 0x4e00 || ch.charCodeAt(0) > 0x9fff) return "";
  if (POS_COMMON_PINYIN_MAP[ch]) return POS_COMMON_PINYIN_MAP[ch];
  if (posCharPinyinCache.has(ch)) return posCharPinyinCache.get(ch);
  let res = "";
  if (POS_PINYIN_COLLATOR) {
    let lo = 0;
    let hi = POS_PINYIN_ANCHORS.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const cmp = POS_PINYIN_COLLATOR.compare(ch, POS_PINYIN_ANCHORS[mid][1]);
      if (cmp >= 0) {
        res = POS_PINYIN_ANCHORS[mid][0];
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
  }
  posCharPinyinCache.set(ch, res);
  return res;
}

function getPosNamePinyinTokens(name) {
  const tokens = [];
  for (const ch of String(name || "")) {
    const py = getPosChineseCharPinyin(ch);
    if (py) {
      tokens.push(py);
    } else if (/[a-z0-9]/i.test(ch)) {
      tokens.push(ch.toLowerCase());
    }
  }
  return tokens;
}

function searchPosMembersByKeyword(kw, limit = 8) {
  const norm = String(kw || "").trim().toLowerCase();
  if (!norm) return [];
  const normPy = norm.replace(/[^a-z0-9]/g, "");
  const scoreMember = (m) => {
    const phone = String(m.phone || "").toLowerCase();
    const name = String(m.name || "").toLowerCase();
    const no = String(m.member_no || "").toLowerCase();
    if (phone.startsWith(norm) || name.startsWith(norm) || no.startsWith(norm)) return 0;
    if (phone.includes(norm) || name.includes(norm) || no.includes(norm)) return 1;
    if (normPy) {
      const tokens = getPosNamePinyinTokens(m.name || "");
      if (tokens.length) {
        const fullPy = tokens.join("");
        const initials = tokens.map(t => t[0]).join("");
        if (fullPy.startsWith(normPy) || initials.startsWith(normPy) || tokens[0].startsWith(normPy)) return 0;
        if (fullPy.includes(normPy) || initials.includes(normPy) || tokens.some(t => t.startsWith(normPy))) return 1;
      }
    }
    return 99;
  };
  return cachedMembersList
    .map(m => ({ m, s: scoreMember(m) }))
    .filter(x => x.s < 99)
    .sort((a, b) => a.s - b.s || Number(b.m.balance || 0) - Number(a.m.balance || 0))
    .slice(0, limit)
    .map(x => x.m);
}

function isPosDebugMember(m) {
  if (!m) return false;
  if (m.is_test === true) return true;
  return String(m.name || "").trim() === "许丞";
}

function updateMemberUI() {
  const chkInfo = document.getElementById("chkMemberInfo");
  const chkBalDesc = document.getElementById("chkMemberBalanceDesc");
  const switchBtn = document.getElementById("btnChkSwitchMember");
  const isOffline = isPosEffectivelyOffline() || isPosOfflineAuthSession();
  if (!hasPosCapability("members_lookup_consume")) {
    if (chkInfo) chkInfo.textContent = "散客（请先登录账号）";
    if (chkBalDesc) chkBalDesc.textContent = "需登录可用";
    if (switchBtn) switchBtn.style.display = "none";
    return;
  }
  if (activeMember) {
    const effBal = getEffectiveMemberBalanceForCheckout();
    const pendingOffSum = getPendingOfflineDeductSumForMember(activeMember.id);
    const dbgMemberTag = isPosDebugMember(activeMember) ? " [调试会员·不计营收]" : "";
    const pendingTag = pendingOffSum > 0 ? ` (含离线待核销 -${formatPosAmount(pendingOffSum)} ₽)` : "";
    const hasBoost = recheckoutState && recheckoutState.originalOrder &&
      Number(recheckoutState.originalOrder.member_id || 0) === Number(activeMember.id) &&
      Number(recheckoutState.origMemVerifiedPaid || 0) > 0;
    const offlineElig = canMemberDeductOffline(activeMember);
    if (chkInfo) {
      chkInfo.textContent = hasBoost
        ? `${activeMember.name}${dbgMemberTag} (${activeMember.phone}) 可用余额: ${formatPosAmount(effBal)} ₽ (含原单可退 ${formatPosAmount(recheckoutState.origMemVerifiedPaid)} ₽)${pendingTag}`
        : `${activeMember.name}${dbgMemberTag} (${activeMember.phone}) 可用余额: ${formatPosAmount(effBal)} ₽${pendingTag}`;
    }
    if (chkBalDesc) {
      if (isOffline) {
        if (offlineElig.ok) {
          chkBalDesc.textContent = `离线扣卡可用: ${formatPosAmount(effBal)} ₽`;
        } else if (activeMember.online_pay_enabled === true) {
          chkBalDesc.textContent = "已开线上支付 · 离线不可扣卡";
        } else if (activeMember.status !== "active") {
          chkBalDesc.textContent = "会员已冻结 · 不可扣卡";
        } else {
          chkBalDesc.textContent = "需手机确认 · 离线不可扣卡";
        }
      } else {
        chkBalDesc.textContent = hasBoost
          ? `可用: ${formatPosAmount(effBal)} ₽`
          : `可用: ${formatPosAmount(effBal)} ₽`;
      }
    }
    if (switchBtn) switchBtn.style.display = "inline-flex";
  } else {
    if (chkInfo) chkInfo.textContent = "散客（无会员折扣）";
    if (chkBalDesc) chkBalDesc.textContent = isOffline ? "离线可选未开线上支付会员" : "未绑定会员";
    if (switchBtn) switchBtn.style.display = "none";
  }
  const chkModal = document.getElementById("checkoutModal");
  if (chkModal && chkModal.classList.contains("open")) {
    const payableNow = Number(document.getElementById("posSumPayable")?.textContent) || 0;
    const totalEl = document.getElementById("chkTotalPayable");
    if (totalEl) totalEl.textContent = `${formatPosAmount(payableNow)} ₽`;
    if (recheckoutState && recheckoutState.originalOrder) {
      renderRecheckoutCheckoutPanel();
      updateConfirmPayButtonUI();
    }
  }
}

function updateMemSearchCacheHint() {
  const hint = document.getElementById("memSearchCacheHint");
  if (!hint) return;
  const total = cachedMembersList.length;
  hint.textContent = total > 0
    ? `已缓存 ${total} 位会员 · 边输入边显示最接近的匹配结果，点击即可选择该会员结账`
    : `边输入边在下方显示匹配结果，点击即可选择该会员结账`;
}

function openMemberSearchModal() {
  if (!requirePosCapability("members_lookup_consume", "会员查询与扣款")) return;
  const inp = document.getElementById("memSearchInput");
  if (inp) inp.value = "";
  const clearBtn = document.getElementById("memSearchClearBtn");
  if (clearBtn) clearBtn.style.display = "none";
  const drop = document.getElementById("memSearchResultList");
  if (drop) {
    drop.style.display = "none";
    drop.innerHTML = "";
  }
  const guide = document.getElementById("memSearchEmptyGuide");
  if (guide) guide.style.display = "block";
  updateMemSearchCacheHint();
  const detachBtn = document.getElementById("btnMemModalDetach");
  if (detachBtn) detachBtn.style.display = activeMember ? "inline-flex" : "none";
  document.getElementById("memberSearchModal").classList.add("open");
  if (!cachedMembersList.length && navigator.onLine !== false) {
    refreshMembersCache(false).then(() => {
      updateMemSearchCacheHint();
      if (inp && inp.value.trim()) searchMembersNow();
    });
  }
  setTimeout(() => inp?.focus(), 40);
}

function clearMemberSearchInput() {
  const inp = document.getElementById("memSearchInput");
  if (inp) {
    inp.value = "";
    inp.focus();
  }
  searchMembersNow();
}

let pendingMemberPaySelect = false;

function syncCheckoutModalAfterMemberChange() {
  const chkOpen = document.getElementById("checkoutModal")?.classList.contains("open");
  if (!chkOpen) {
    pendingMemberPaySelect = false;
    return;
  }
  const payable = Number(document.getElementById("posSumPayable")?.textContent) || 0;
  const chkPayableEl = document.getElementById("chkTotalPayable");
  if (chkPayableEl) chkPayableEl.textContent = `${payable.toFixed(1)} ₽`;

  if (activeMember && (pendingMemberPaySelect || checkoutPayMethod === "member")) {
    pendingMemberPaySelect = false;
    selectPayMethod("member");
  } else if (!activeMember && checkoutPayMethod === "member") {
    pendingMemberPaySelect = false;
    selectPayMethod("cash");
  } else {
    pendingMemberPaySelect = false;
    selectPayMethod(checkoutPayMethod || "cash");
  }
}

function closeMemberSearchModal(keepPending = false) {
  document.getElementById("memberSearchModal").classList.remove("open");
  if (!keepPending) {
    pendingMemberPaySelect = false;
    // 若从结账弹窗点“会员卡”跳来但未绑定会员直接返回，切回现金支付防止状态滞留
    const chkOpen = document.getElementById("checkoutModal")?.classList.contains("open");
    if (chkOpen && checkoutPayMethod === "member" && !activeMember) {
      selectPayMethod("cash");
    }
  }
}

function searchMembersNow() {
  const inp = document.getElementById("memSearchInput");
  const drop = document.getElementById("memSearchResultList");
  const guide = document.getElementById("memSearchEmptyGuide");
  const clearBtn = document.getElementById("memSearchClearBtn");
  const kw = String(inp ? inp.value : "").trim().toLowerCase();

  if (clearBtn) clearBtn.style.display = kw ? "inline-flex" : "none";
  if (!kw) {
    if (drop) {
      drop.style.display = "none";
      drop.innerHTML = "";
    }
    if (guide) guide.style.display = "block";
    return;
  }
  if (guide) guide.style.display = "none";
  const matched = searchPosMembersByKeyword(kw, 8);
  renderMemberSearchResults(matched, kw);
}

/** Mask member phone keeping only the first 3 and last 4 characters. */
function maskPosMemberPhone(phone) {
  const raw = String(phone || "").trim();
  if (!raw) return "无手机号";
  if (raw.length <= 7) return `${raw.slice(0, Math.min(3, raw.length))}***`;
  return `${raw.slice(0, 3)}***${raw.slice(-4)}`;
}

/** Render a shared black-gold member search dropdown row (name + masked phone only). */
function renderPosMemberDropItem(m, onclickExpr, actionLabel, actionStyle) {
  const isFrozen = m.status === "frozen";
  return `
      <button type="button" class="pos-mgr-drop-item" onclick="${onclickExpr}">
        <div class="pos-mgr-drop-main">
          <div class="pos-mgr-drop-title">
            <span>${escHtml(m.name || "未命名会员")}</span>
            ${isFrozen ? `<span class="pos-tag offline" style="font-size:10.5px;">已冻结</span>` : ""}
          </div>
          <div class="pos-mgr-drop-sub">${escHtml(maskPosMemberPhone(m.phone))}</div>
        </div>
        <div class="pos-mgr-drop-right">
          <span class="pos-tag" style="${actionStyle}">${actionLabel}</span>
        </div>
      </button>
    `;
}

function renderMemberSearchResults(list, kw = "") {
  const wrap = document.getElementById("memSearchResultList");
  if (!wrap) return;
  wrap.style.display = "block";
  if (!list.length) {
    wrap.innerHTML = `<div class="pos-mgr-drop-empty">未找到与 “${escHtml(kw)}” 匹配的会员，可点击右上角「+ 新增会员」极速开卡</div>`;
    return;
  }
  const actionStyle = "background:rgba(212,175,55,0.16);color:#F5D06F;border-color:rgba(245,208,111,0.45);";
  wrap.innerHTML = list.map(m => renderPosMemberDropItem(m, `attachMemberToCart(${m.id})`, "选择结账", actionStyle)).join("");
}

function attachMemberToCart(memberId) {
  const m = cachedMembersList.find(x => x.id === memberId);
  if (!m) return;
  if (m.status === "frozen") {
    alert(`会员 [${m.name}] 当前处于冻结状态，无法使用会员卡结账。`);
    return;
  }
  const shouldAutoSelectMemberPay = pendingMemberPaySelect || checkoutPayMethod === "member";
  activeMember = m;
  updateMemberUI();
  updateCartSummary();
  closeMemberSearchModal(true);
  pendingMemberPaySelect = shouldAutoSelectMemberPay;
  syncCheckoutModalAfterMemberChange();
}

function detachMemberFromCart() {
  activeMember = null;
  pendingMemberPaySelect = false;
  updateMemberUI();
  updateCartSummary();
  closeMemberSearchModal();
  syncCheckoutModalAfterMemberChange();
}

function openQuickCreateMember() {
  if (!requirePosCapability("members_recharge", "会员开卡与充值")) return;
  closeMemberSearchModal(true);
  openMemberManagerModal("create");
}

let posActiveBgoldMemberId = 0;

function openMemberManagerModal(initialTab = "list") {
  if (!requirePosCapability("members_recharge", "会员管理与开卡充值")) return;
  switchMgrTab(initialTab);
  const inp = document.getElementById("mgrFilterInput");
  if (inp) inp.value = "";
  const clearBtn = document.getElementById("mgrFilterClearBtn");
  if (clearBtn) clearBtn.style.display = "none";
  const drop = document.getElementById("mgrSearchDropdown");
  if (drop) {
    drop.style.display = "none";
    drop.innerHTML = "";
  }
  const guide = document.getElementById("mgrSearchEmptyGuide");
  if (guide) guide.style.display = "block";
  renderMgrMembersTable(cachedMembersList);
  document.getElementById("memberManagerModal").classList.add("open");
  if (initialTab === "list") {
    setTimeout(() => document.getElementById("mgrFilterInput")?.focus(), 40);
  }
  // 20秒内已成功拉取过全量会员则复用内存缓存，减少冗余查询
  if (!cachedMembersList.length || (Date.now() - lastMembersFetchAt > 20000)) {
    refreshMembersCache(false);
  }
}

function closeMemberManagerModal() {
  document.getElementById("memberManagerModal").classList.remove("open");
  const chkOpen = document.getElementById("checkoutModal")?.classList.contains("open");
  if (chkOpen && pendingMemberPaySelect && !activeMember) {
    pendingMemberPaySelect = false;
    selectPayMethod("cash");
  }
}

function switchMgrTab(tab) {
  document.getElementById("tabMgrList").classList.toggle("active", tab === "list");
  document.getElementById("tabMgrCreate").classList.toggle("active", tab === "create");
  document.getElementById("mgrSectionList").style.display = (tab === "list") ? "block" : "none";
  document.getElementById("mgrSectionCreate").style.display = (tab === "create") ? "block" : "none";
}

function clearMgrMemberSearch() {
  const inp = document.getElementById("mgrFilterInput");
  if (inp) {
    inp.value = "";
    inp.focus();
  }
  filterMgrMembers();
}

function filterMgrMembers() {
  const inp = document.getElementById("mgrFilterInput");
  const drop = document.getElementById("mgrSearchDropdown");
  const guide = document.getElementById("mgrSearchEmptyGuide");
  const clearBtn = document.getElementById("mgrFilterClearBtn");
  const kw = String(inp ? inp.value : "").trim().toLowerCase();

  if (clearBtn) clearBtn.style.display = kw ? "inline-flex" : "none";
  if (!kw) {
    if (drop) {
      drop.style.display = "none";
      drop.innerHTML = "";
    }
    if (guide) guide.style.display = "block";
    return;
  }
  if (guide) guide.style.display = "none";

  const matched = searchPosMembersByKeyword(kw, 8);

  renderMgrSearchDropdown(matched, kw);
}

function renderMgrMembersTable(list) {
  const hint = document.getElementById("mgrMemberCacheHint");
  if (hint) {
    const total = Array.isArray(list) ? list.length : cachedMembersList.length;
    hint.textContent = total > 0
      ? `已缓存 ${total} 位会员 · 边输入边显示最接近的匹配结果，点击即可打开黑金会员详情页`
      : `边输入边显示最接近的匹配结果，点击即可打开黑金会员详情页`;
  }
  const inp = document.getElementById("mgrFilterInput");
  if (inp && inp.value.trim()) {
    filterMgrMembers();
  }
}

function renderMgrSearchDropdown(list, kw = "") {
  const drop = document.getElementById("mgrSearchDropdown");
  if (!drop) return;
  drop.style.display = "block";
  if (!list.length) {
    drop.innerHTML = `<div class="pos-mgr-drop-empty">未找到与 “${escHtml(kw)}” 匹配的会员，可点击上方「3秒极速开卡」新增</div>`;
    return;
  }
  const actionStyle = "font-size:14px;font-weight:700;padding:5px 14px;background:rgba(212,175,55,0.18);color:#F5D06F;border-color:rgba(245,208,111,0.5);";
  drop.innerHTML = list.map(m => renderPosMemberDropItem(m, `openPosMemberBlackGoldModal(${m.id})`, "黑金详情", actionStyle)).join("");
}

function openPosMemberBlackGoldModal(memberId) {
  const m = cachedMembersList.find(x => Number(x.id) === Number(memberId));
  if (!m) {
    showPosToast("未找到该会员信息", "warn");
    return;
  }
  posActiveBgoldMemberId = Number(m.id);
  renderPosMemberBlackGoldModal(m);
  document.getElementById("posMemberDetailModal")?.classList.add("open");
}

function closePosMemberBlackGoldModal() {
  posActiveBgoldMemberId = 0;
  closePosMemberSubModal();
  document.getElementById("posMemberDetailModal")?.classList.remove("open");
}

function renderPosMemberBlackGoldModal(m) {
  const titleEl = document.getElementById("posBgoldName");
  const bodyEl = document.getElementById("posBgoldBody");
  if (!titleEl || !bodyEl || !m) return;

  const disc = Number(m.discount_rate || 100);
  const discText = disc < 100 ? `${(disc / 10).toFixed(disc % 10 === 0 ? 0 : 1)}折会员` : "尊享标准价";
  const isActivated = m.must_change_password === false;
  const onlinePayOn = m.online_pay_enabled === true;
  const reqConfirm = m.require_frontdesk_confirm === true;
  const isFrozen = m.status === "frozen";
  const winExpMs = m.first_login_expires_at ? new Date(m.first_login_expires_at).getTime() : 0;
  const winRemainMin = winExpMs > Date.now() ? Math.max(1, Math.ceil((winExpMs - Date.now()) / 60000)) : 0;

  titleEl.textContent = `${m.name || "尊贵会员"} · ${m.member_no || `#${m.id}`}`;

  const phoneIco = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.58 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`;
  const cardIco = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>`;
  const shieldIco = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`;
  const awardIco = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/></svg>`;
  const plusIco = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`;
  const listIco = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`;
  const ticketIco = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V9z"/></svg>`;

  bodyEl.innerHTML = `
    <div class="pos-bgold-hero">
      <div class="pos-bgold-hero-top">
        <div>
          <div class="pos-bgold-bal-label">当前账户可用余额</div>
          <div class="pos-bgold-bal-val">${Number(m.balance || 0).toFixed(0)} ₽</div>
        </div>
        <div class="pos-bgold-status-row">
          <span class="pos-bgold-pill ${isFrozen ? "is-danger" : ""}">${isFrozen ? "已冻结" : "状态正常"}</span>
          <span class="pos-bgold-pill">${isActivated ? "已激活" : (winRemainMin > 0 ? `首登余${winRemainMin}分` : "未激活")}</span>
          <span class="pos-bgold-pill">${reqConfirm ? "扣款需确认" : "免密扣款"}</span>
        </div>
      </div>

      <div class="pos-bgold-meta-grid">
        <div class="pos-bgold-meta-item">
          <span class="pos-bgold-ico">${phoneIco}</span>
          <span>联系方式：<b>${escHtml(m.phone || "-")}</b></span>
        </div>
        <div class="pos-bgold-meta-item">
          <span class="pos-bgold-ico">${cardIco}</span>
          <span>累计充值：<b>${Number(m.total_recharged || 0).toFixed(0)} ₽</b></span>
        </div>
        <div class="pos-bgold-meta-item">
          <span class="pos-bgold-ico">${awardIco}</span>
          <span>专属权益：<b>${escHtml(discText)}</b></span>
        </div>
        <div class="pos-bgold-meta-item">
          <span class="pos-bgold-ico">${shieldIco}</span>
          <span>线上余额付：<b>${onlinePayOn ? "已开启" : "已关闭"}</b></span>
        </div>
      </div>

      <div class="pos-bgold-ops-row">
        <button type="button" class="pos-bgold-btn-primary" onclick="openQuickRechargeModal(${m.id})">立即充值</button>
        <button type="button" class="pos-bgold-btn-ghost" onclick="posOpenMemberFirstLogin(${m.id})" ${isFrozen ? "disabled" : ""}>${isActivated ? "重置密码" : "开启首登"}</button>
        <button type="button" class="pos-bgold-btn-ghost" onclick="posToggleMemberOnlinePay(${m.id}, ${!onlinePayOn})" ${(!onlinePayOn && !isActivated) || isFrozen ? 'disabled title="顾客须先完成首登并修改默认密码"' : ""}>${onlinePayOn ? "关闭线上付" : "开启线上付"}</button>
      </div>
    </div>

    <div class="pos-bgold-entry-grid">
      <button type="button" class="pos-bgold-entry-btn" onclick="openPosMemberSubDetail('recharge')">
        <span class="pos-bgold-entry-ico">${plusIco}</span>
        <span class="pos-bgold-entry-title">充值记录</span>
        <span class="pos-bgold-entry-sub">点击查看近1年充值</span>
      </button>
      <button type="button" class="pos-bgold-entry-btn" onclick="openPosMemberSubDetail('consume')">
        <span class="pos-bgold-entry-ico">${listIco}</span>
        <span class="pos-bgold-entry-title">消费记录</span>
        <span class="pos-bgold-entry-sub">点击查看近1年消费</span>
      </button>
      <button type="button" class="pos-bgold-entry-btn" onclick="openPosMemberSubDetail('coupons')">
        <span class="pos-bgold-entry-ico">${ticketIco}</span>
        <span class="pos-bgold-entry-title">优惠券</span>
        <span class="pos-bgold-entry-sub">点击查看可用优惠券</span>
      </button>
    </div>
  `;
}

function closePosMemberSubModal() {
  document.getElementById("posMemberSubModal")?.classList.remove("open");
}

async function openPosMemberSubDetail(kind) {
  const m = cachedMembersList.find(x => Number(x.id) === Number(posActiveBgoldMemberId));
  if (!m) return;
  if (!isPosStaffLoggedIn()) {
    requirePosStaffAuth("查看会员明细");
    return;
  }
  if (navigator.onLine === false) {
    showPosToast("当前离线，无法拉取云端会员明细", "warn");
    return;
  }

  const modal = document.getElementById("posMemberSubModal");
  const eyebrow = document.getElementById("posBgoldSubEyebrow");
  const titleEl = document.getElementById("posBgoldSubTitle");
  const bodyEl = document.getElementById("posBgoldSubBody");
  if (!modal || !titleEl || !bodyEl) return;

  const titles = {
    recharge: { eye: "RECHARGE HISTORY", title: `${m.name} · 充值记录（近1年）` },
    consume: { eye: "CONSUME HISTORY", title: `${m.name} · 消费记录（近1年）` },
    coupons: { eye: "ACTIVE COUPONS", title: `${m.name} · 可用优惠券` }
  };
  const cfg = titles[kind] || titles.consume;
  if (eyebrow) eyebrow.textContent = cfg.eye;
  titleEl.textContent = cfg.title;
  bodyEl.innerHTML = `<div class="pos-bgold-sub-empty">正在加载云端数据...</div>`;
  modal.classList.add("open");

  try {
    if (kind === "coupons") {
      const res = await authFetch(`${SUPABASE_URL}/rpc/staff_get_member_coupons`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({ p_member_id: m.id })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data || data.ok === false) {
        bodyEl.innerHTML = `<div class="pos-bgold-sub-empty">优惠券加载失败</div>`;
        return;
      }
      const list = (Array.isArray(data.coupons) ? data.coupons : []).filter(c => {
        const st = String(c.effective_status || "").toLowerCase();
        return st !== "used" && st !== "expired" && c.status !== "used" && !c.used_at;
      });
      if (!list.length) {
        bodyEl.innerHTML = `<div class="pos-bgold-sub-empty">该会员当前暂无可用或待生效优惠券</div>`;
        return;
      }
      bodyEl.innerHTML = `<div class="pos-bgold-sub-list">${list.map(c => {
        const name = c.prize_name_zh || c.prize_name_ru || c.code;
        const isPending = c.effective_status === "pending";
        const expText = c.expires_at ? `有效期至 ${formatOnlineOrderTime(c.expires_at)}` : "长期有效";
        return `
          <div class="pos-bgold-sub-card">
            <div>
              <div class="pos-bgold-sub-title">${escHtml(name)}</div>
              <div class="pos-bgold-sub-meta">券码：${escHtml(c.code)} · ${escHtml(isPending ? "待生效" : "可使用")} · ${escHtml(expText)}</div>
            </div>
            <div class="pos-bgold-sub-amt">${escHtml(c.prize_value || "券")}</div>
          </div>
        `;
      }).join("")}</div>`;
      return;
    }

    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
    const txFilter = kind === "recharge" ? "tx_type=in.(recharge,gift,refund,adjust)" : "tx_type=eq.consume";
    const url = `${SUPABASE_URL}/member_transactions?member_id=eq.${m.id}&${txFilter}&created_at=gte.${encodeURIComponent(oneYearAgo.toISOString())}&select=id,tx_type,amount,gift_amount,balance_after,payment_method,order_no,note,created_at&order=created_at.desc&limit=100`;
    const res = await authFetch(url, { headers: HEADERS });
    if (!res.ok) {
      bodyEl.innerHTML = `<div class="pos-bgold-sub-empty">记录加载失败 (HTTP ${res.status})</div>`;
      return;
    }
    const rows = await res.json().catch(() => []);
    if (!Array.isArray(rows) || !rows.length) {
      bodyEl.innerHTML = `<div class="pos-bgold-sub-empty">近 1 年暂无${kind === "recharge" ? "充值" : "消费"}记录</div>`;
      return;
    }
    bodyEl.innerHTML = `<div class="pos-bgold-sub-list">${rows.map(tx => {
      const dt = new Date(tx.created_at).toLocaleString("zh-CN", { timeZone: "Europe/Moscow", hour12: false });
      const amt = Number(tx.amount || 0);
      const gift = Number(tx.gift_amount || 0);
      const isNeg = tx.tx_type === "consume" || amt < 0;
      const amtStr = `${isNeg ? "-" : "+"}${Math.abs(amt).toFixed(0)} ₽${gift > 0 ? ` (赠${gift}₽)` : ""}`;
      const subParts = [dt];
      if (tx.payment_method) subParts.push(tx.payment_method);
      if (tx.order_no) subParts.push(`单号:${tx.order_no}`);
      if (tx.note) subParts.push(tx.note);
      subParts.push(`余额:${Number(tx.balance_after || 0).toFixed(0)}₽`);
      const typeTitle = tx.tx_type === "consume"
        ? "门店消费"
        : (tx.tx_type === "recharge"
          ? "会员充值"
          : (tx.tx_type === "refund"
            ? "会员退款"
            : (tx.payment_method === "期初余额导入" ? "期初余额导入" : "余额调账")));
      return `
        <div class="pos-bgold-sub-card">
          <div>
            <div class="pos-bgold-sub-title">${escHtml(typeTitle)}</div>
            <div class="pos-bgold-sub-meta">${escHtml(subParts.join(" · "))}</div>
          </div>
          <div class="pos-bgold-sub-amt" style="color:${isNeg ? "#FCA5A5" : "#F5D06F"};">${escHtml(amtStr)}</div>
        </div>
      `;
    }).join("")}</div>`;
  } catch (e) {
    bodyEl.innerHTML = `<div class="pos-bgold-sub-empty">加载失败，请稍后重试</div>`;
  }
}

async function posOpenMemberFirstLogin(memberId) {
  if (!isPosStaffLoggedIn()) {
    return alert("开启会员首次登录窗口需要先登录 POS 员工账号。");
  }
  const m = cachedMembersList.find(x => x.id === memberId);
  if (!m) return;
  const isActivated = m.must_change_password === false;
  const tip = isActivated
    ? `确定为「${m.name}」重置密码并开启 10 分钟首次登录窗口？（临时密码为手机号后 6 位，线上消费将暂时关闭，顾客改密后自动重新开启）`
    : `确定为「${m.name}」开启 10 分钟首次登录窗口？（临时密码为手机号后 6 位，登录后强制改密并自动开启线上消费）`;
  if (!confirm(tip)) return;
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/staff_open_member_first_login`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_member_id: memberId })
    });
    if (res.status === 404) {
      return alert("会员服务暂不可用，请稍后重试");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return alert(`开启失败：${data.error || data.message || res.status}`);
    }
    alert(`✅ 已为「${m.name}」开启 10 分钟首登窗口！\n账号：${data.phone || m.phone}\n临时密码：${data.default_pwd_hint || "手机号后 6 位"}`);
    await refreshMembersCache(true);
  } catch (e) {
    alert("网络异常，开启失败");
  }
}

async function posToggleMemberOnlinePay(memberId, enable) {
  if (!isPosStaffLoggedIn()) {
    return alert("设置线上余额消费权限需要先登录 POS 员工账号。");
  }
  const m = cachedMembersList.find(x => x.id === memberId);
  if (!m) return;
  if (!confirm(enable ? `确定为「${m.name}」开启线上余额消费？` : `确定为「${m.name}」关闭线上余额消费？`)) return;
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/staff_set_member_online_pay`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_member_id: memberId, p_enabled: !!enable })
    });
    if (res.status === 404) {
      return alert("会员服务暂不可用，请稍后重试");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return alert(`操作失败：${data.error || data.message || res.status}`);
    }
    await refreshMembersCache(true);
  } catch (e) {
    alert("网络异常，操作失败");
  }
}

// 快速建卡（遵循 v11 rbac_guard_members：先 0 余额建卡，再调 member_adjust_balance 充首充）
async function submitQuickCreateMember() {
  if (isPosEffectivelyOffline()) {
    alert("当前处于离线状态，新增会员卡需要联网实时建档，请恢复网络后再开卡。");
    return;
  }
  if (isPosOfflineAuthSession()) {
    alert("当前为离线登录会话，新增会员卡请先点击右上角收银员重新输入密码完成云端验证。");
    openPosLoginModal(false);
    return;
  }
  const name = document.getElementById("newMemName").value.trim();
  const phone = document.getElementById("newMemPhone").value.trim();
  const discount = Math.min(100, Math.max(10, Number(document.getElementById("newMemDiscount").value) || 100));
  const initRec = Math.max(0, Number(document.getElementById("newMemInitRecharge").value) || 0);
  const initGift = Math.max(0, Number(document.getElementById("newMemInitGift").value) || 0);
  const note = document.getElementById("newMemNote").value.trim();

  if (!name || !phone) return alert("请填写会员姓名和手机号");

  const btn = document.getElementById("btnQuickCreateMember");
  if (btn) { btn.disabled = true; btn.textContent = "创建中..."; }

  try {
    const memberNo = generateDefaultMemberNo();
    let createdMember = null;
    if (isPosStaffLoggedIn()) {
      const res = await authFetch(`${SUPABASE_URL}/members`, {
        method: "POST",
        headers: { ...HEADERS, "Prefer": "return=representation" },
        body: JSON.stringify({
          member_no: memberNo,
          name,
          phone,
          discount_rate: discount,
          note,
          status: "active"
        })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        return alert(`开卡失败：${err.message || `HTTP ${res.status}`}`);
      }
      const createdArr = await res.json();
      createdMember = Array.isArray(createdArr) ? createdArr[0] : createdArr;
    } else {
      requirePosStaffAuth("会员开卡与充值");
      return;
    }

    // 若有首充或赠送金额，走安全原子 RPC 入账
    if (createdMember && createdMember.id && (initRec > 0 || initGift > 0)) {
      const isNewMemDbg = Boolean(isPosDebugMode) || isPosDebugMember(createdMember) || String(name || "").trim() === "许丞";
      const adjRes = await authFetch(`${SUPABASE_URL}/rpc/member_adjust_balance`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({
          p_member_id: createdMember.id,
          p_tx_type: "recharge",
          p_amount: initRec,
          p_gift_amount: initGift,
          p_payment_method: "开卡首充",
          p_order_no: "",
          p_note: "POS前台3秒极速开卡首充",
          p_operator_email: (authSession && authSession.email) || "",
          p_is_test: isNewMemDbg
        })
      });
      const adjData = await adjRes.json().catch(() => ({}));
      if (!adjRes.ok || !adjData.ok) {
        alert(`会员卡已建好，但首充入账失败：${adjData.error || adjData.message || adjRes.status}`);
      } else {
        createdMember.balance = Number(adjData.balance_after ?? (initRec + initGift));
        createdMember.total_recharged = initRec;
        createdMember.total_gifted = initGift;
        if (initRec > 0 || initGift > 0) {
          printMemberRechargeReceipt({
            member_id: createdMember.id,
            member_name: createdMember.name || name,
            member_phone: createdMember.phone || "",
            amount: initRec,
            gift_amount: initGift,
            payment_method: "开卡首充",
            balance_before: 0,
            balance_after: createdMember.balance,
            note: "开卡首充",
            is_test: isNewMemDbg,
            created_at: new Date().toISOString()
          }).catch(() => {});
        }
      }
    }

    // 清空开卡表单
    ["newMemName", "newMemPhone", "newMemNote"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = "";
    });
    document.getElementById("newMemDiscount").value = "100";
    document.getElementById("newMemInitRecharge").value = "0";
    document.getElementById("newMemInitGift").value = "0";

    if (createdMember) {
      cachedMembersList.unshift(createdMember);
      localStorage.setItem(POS_STORAGE_KEY_MEMBERS, JSON.stringify(cachedMembersList));
      activeMember = createdMember;
      updateMemberUI();
      updateCartSummary();
    }
    await refreshMembersCache(false);
    closeMemberManagerModal();
    syncCheckoutModalAfterMemberChange();
    showPosToast(`会员 [${name}] 开卡成功，余额 ${Number(createdMember?.balance || 0)} ₽`, "success");
  } catch (e) {
    if (e.code === "POS_NOT_AUTHENTICATED" || e.code === "POS_SESSION_EXPIRED") {
      openPosLoginModal(false);
      alert("请先登录收银员账号后再开卡！");
    } else {
      alert("开卡网络异常，请检查网络连接");
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "确认创建会员卡"; }
  }
}

// 独立日常充值
let rechargeTargetMemberId = null;
function openQuickRechargeModal(memberId) {
  if (!requirePosCapability("members_recharge", "会员充值")) return;
  rechargeTargetMemberId = memberId;
  const m = cachedMembersList.find(x => x.id === memberId);
  if (!m) return;
  document.getElementById("rechargeTargetTitle").textContent = `日常充值 · ${m.name} (当前余额 ${m.balance} ₽)`;
  document.getElementById("recFormActual").value = "";
  document.getElementById("recFormGift").value = "0";
  document.getElementById("memberRechargeModal").classList.add("open");
  updateNormalRechargePreview();
}

function updateNormalRechargePreview() {
  const amtEl = document.getElementById("recFormActual");
  const methodEl = document.getElementById("recFormMethod");
  const rmbBox = document.getElementById("memRecRmbBox");
  const btn = document.getElementById("btnNormalRecharge");
  if (!amtEl || !methodEl) return;

  const amt = Math.max(0, Number(amtEl.value) || 0);
  const method = String(methodEl.value || "卢布现金");
  const isRmb = method === "微信" || method === "支付宝";
  const rate = getPosCnyToRubRate();
  const rmbAmt = amt > 0 ? convertRubToRmb(amt, rate) : 0;

  if (rmbBox) {
    rmbBox.style.display = isRmb ? "block" : "none";
    if (isRmb) {
      rmbBox.classList.toggle("is-alipay", method === "支付宝");
      const titleEl = document.getElementById("memRecRmbTitle");
      const pillEl = document.getElementById("memRecRmbRatePill");
      const valEl = document.getElementById("memRecRmbAmount");
      const subEl = document.getElementById("memRecRmbSub");
      if (titleEl) titleEl.textContent = method === "支付宝" ? "支付宝人民币充值" : "微信人民币充值";
      if (pillEl) pillEl.textContent = `当前汇率 1 ¥ = ${rate} ₽`;
      if (valEl) valEl.textContent = `¥ ${formatPosAmount(rmbAmt)}`;
      if (subEl) subEl.textContent = `实充 ${amt.toFixed(0)} ₽ ÷ ${rate}（只抹分不抹角，保留到角）`;
    }
  }
  if (btn && !btn.disabled) {
    btn.textContent = (isRmb && amt > 0)
      ? `确认充值 ¥${formatPosAmount(rmbAmt)} (${amt.toFixed(0)} ₽) 入账`
      : "确认充值入账";
  }
}

function closeMemberRechargeModal() {
  document.getElementById("memberRechargeModal").classList.remove("open");
  rechargeTargetMemberId = null;
}

async function submitNormalRecharge() {
  if (!requirePosCapability("members_recharge", "会员充值")) return;
  if (!rechargeTargetMemberId) return;
  if (isPosEffectivelyOffline()) {
    alert("当前处于离线状态，会员充值需要联网实时入账，请恢复网络后再操作。");
    return;
  }
  if (isPosOfflineAuthSession()) {
    alert("当前为离线登录会话，会员充值请先点击右上角收银员重新输入密码完成云端验证。");
    openPosLoginModal(false);
    return;
  }
  const amt = Math.max(0, Number(document.getElementById("recFormActual").value) || 0);
  const gift = Math.max(0, Number(document.getElementById("recFormGift").value) || 0);
  const method = document.getElementById("recFormMethod").value;
  if (amt <= 0 && gift <= 0) return alert("充值金额与赠送金额不能同时为 0");

  if (!requirePosStaffAuth("会员充值")) return;

  const btn = document.getElementById("btnNormalRecharge");
  if (btn) { btn.disabled = true; btn.textContent = "入账中..."; }

  const targetMem = cachedMembersList.find(x => x.id === rechargeTargetMemberId);
  const beforeBal = targetMem ? Number(targetMem.balance || 0) : null;
  const isRmbRec = method === "微信" || method === "支付宝";
  const recFxRate = isRmbRec ? getPosCnyToRubRate() : null;
  const recRmbAmt = isRmbRec && amt > 0 ? convertRubToRmb(amt, recFxRate) : 0;
  const recPayLabel = isRmbRec ? `${method} (¥${formatPosAmount(recRmbAmt)})` : (method || "卢布现金");

  const isTargetMemDbg = Boolean(isPosDebugMode) || isPosDebugMember(targetMem);
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/member_adjust_balance`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_member_id: rechargeTargetMemberId,
        p_tx_type: "recharge",
        p_amount: amt,
        p_gift_amount: gift,
        p_payment_method: method,
        p_order_no: "",
        p_note: isRmbRec
          ? `前台POS日常充值 (${method} ¥${formatPosAmount(recRmbAmt)}, 汇率 1¥=${recFxRate}₽)`
          : `前台POS日常充值 (${method})`,
        p_operator_email: (authSession && authSession.email) || "",
        p_is_test: isTargetMemDbg
      })
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok || (result && result.ok === false)) {
      return alert(`充值失败：${(result && (result.error || result.message)) || res.status}`);
    }
    const afterNormalBal = Number(result.balance_after ?? 0);
    closeMemberRechargeModal();
    await refreshMembersCache(false);
    showPosToast(`充值入账成功！余额增至 ${result.balance_after ?? ""} ₽`, "success");
    if (amt > 0 || gift > 0) {
      printMemberRechargeReceipt({
        member_id: targetMem ? targetMem.id : rechargeTargetMemberId,
        member_name: targetMem ? targetMem.name : "尊享会员",
        member_phone: targetMem ? (targetMem.phone || "") : "",
        amount: amt,
        gift_amount: gift,
        payment_method: recPayLabel,
        balance_before: beforeBal,
        balance_after: afterNormalBal,
        note: isRmbRec ? `日常充值 (${method} ¥${recRmbAmt})` : "日常充值",
        is_test: isTargetMemDbg,
        created_at: new Date().toISOString()
      }).catch(() => {});
    }
  } catch (e) {
    if (e.code === "POS_NOT_AUTHENTICATED" || e.code === "POS_SESSION_EXPIRED") {
      openPosLoginModal(false);
      alert("请先登录收银员账号再操作充值！");
    } else {
      alert("充值网络异常，请重试");
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "确认充值入账";
      if (document.getElementById("memberRechargeModal")?.classList.contains("open")) {
        updateNormalRechargePreview();
      }
    }
  }
}

// ================= 7. 核心结账与混合/秒充支付（含反结账 v2 双轨核算引擎） =================
function detectPosChannelFromLabel(rawLabel) {
  const s = String(rawLabel || "").trim().toLowerCase();
  if (!s) return "cash";
  if (/会员卡余额|会员余额|会员扣|member/.test(s)) return "member";
  if (/微信|wechat/.test(s)) return "wechat";
  if (/支付宝|alipay/.test(s)) return "alipay";
  if (/刷卡|银行卡|pos|card/.test(s)) return "card";
  if (/现金|cash|налич/.test(s)) return "cash";
  if (/转账|сбп|sbp|扫码|银行/.test(s)) return "transfer";
  return "transfer";
}

function parseOriginalOrderPaymentLegs(order) {
  const o = order || {};
  const totalRub = Math.max(0, Number(o.total_price || 0));
  const rawPay = String(o.payment_method || "").trim();
  const explicitMemDeduct = Math.max(0, Number(o.member_deduct_amount || 0));
  const origFx = Number(o.fx_rate || 0) > 0 ? Number(o.fx_rate) : getPosCnyToRubRate();
  const legs = [];
  let seq = 0;

  if (/组合支付/.test(rawPay)) {
    const innerMatch = rawPay.match(/\(([^)]+)\)/);
    const inner = innerMatch ? innerMatch[1] : rawPay.replace(/^组合支付\s*/, "");
    const parts = inner.split("+").map(s => s.trim()).filter(Boolean);
    for (const part of parts) {
      const m = part.match(/^(.+?)\s*(-?[0-9]+(?:\.[0-9]+)?)\s*([₽¥￥])?$/);
      if (!m) continue;
      const labelRaw = m[1].trim();
      const numVal = Number(m[2] || 0);
      const unit = m[3] || "₽";
      const ch = detectPosChannelFromLabel(labelRaw);
      const isCny = unit === "¥" || unit === "￥" || ch === "wechat" || ch === "alipay";
      const amtRub = isCny ? Number((numVal * origFx).toFixed(2)) : Number(numVal.toFixed(2));
      const isMem = ch === "member";
      legs.push({
        id: `leg_${seq++}`,
        kind: isMem ? "member" : "non_member",
        channel: ch,
        label: labelRaw,
        amountRub: amtRub,
        amountOrig: Number(numVal.toFixed(2)),
        currency: isCny ? "CNY" : "RUB",
        status: isMem ? "verifying" : (numVal < 0 ? "paid" : "pending"),
        verifyNote: ""
      });
    }
    // 若只有一条非会员 CNY 腿且有会员腿，使用精确 totalRub - memRub 修正汇率误差
    const memSum = legs.filter(l => l.kind === "member").reduce((s, l) => s + l.amountRub, 0);
    const nonMemLegs = legs.filter(l => l.kind !== "member");
    if (nonMemLegs.length === 1 && nonMemLegs[0].currency === "CNY" && nonMemLegs[0].amountOrig > 0) {
      nonMemLegs[0].amountRub = Math.max(0, Number((totalRub - memSum).toFixed(2)));
    }
  } else {
    const ch = detectPosChannelFromLabel(rawPay || "卢布现金");
    const isMem = ch === "member";
    const isCny = !isMem && (String(o.pay_currency || "").toUpperCase() === "CNY" || ch === "wechat" || ch === "alipay");
    const paidCny = Number(o.paid_amount_cny || 0);
    const amtOrig = isCny ? (paidCny > 0 ? paidCny : convertRubToRmb(totalRub, origFx)) : totalRub;
    const label = rawPay || (POS_PAY_METHOD_META[ch] ? POS_PAY_METHOD_META[ch].label : "卢布现金");
    legs.push({
      id: `leg_${seq++}`,
      kind: isMem ? "member" : "non_member",
      channel: ch,
      label,
      amountRub: totalRub,
      amountOrig: Number(amtOrig.toFixed(2)),
      currency: isCny ? "CNY" : "RUB",
      status: isMem ? "verifying" : "pending",
      verifyNote: ""
    });
  }

  // 兜底：若订单记录了 member_deduct_amount > 0 但 payment_method 未解析出会员腿，补一条会员腿
  if (explicitMemDeduct > 0 && !legs.some(l => l.kind === "member")) {
    legs.unshift({
      id: `leg_${seq++}`,
      kind: "member",
      channel: "member",
      label: "会员卡余额",
      amountRub: explicitMemDeduct,
      amountOrig: explicitMemDeduct,
      currency: "RUB",
      status: "verifying",
      verifyNote: ""
    });
  }

  return legs;
}

function getEffectiveMemberBalanceForCheckout() {
  if (!activeMember) return 0;
  const origOrder = recheckoutState && recheckoutState.originalOrder ? recheckoutState.originalOrder : null;
  const isRecheckoutSameMemOffline = Boolean(
    origOrder &&
    !origOrder.synced &&
    origOrder.member_deduct_offline &&
    !origOrder.member_deduct_synced &&
    Number(origOrder.member_id || 0) === Number(activeMember.id)
  );
  // 若正在反结账同一位会员尚未同步的离线扣卡单，排除原单自身的本地待扣款避免重复扣除
  const baseBal = getMemberLocalAvailableBalance(activeMember, isRecheckoutSameMemOffline ? origOrder.order_no : "");
  if (
    !isRecheckoutSameMemOffline &&
    origOrder &&
    recheckoutState.memberVerifyDone &&
    !recheckoutState.memberVerifyError &&
    Number(origOrder.member_id || 0) > 0 &&
    Number(origOrder.member_id) === Number(activeMember.id)
  ) {
    return Number((baseBal + Math.max(0, Number(recheckoutState.origMemVerifiedPaid || 0))).toFixed(2));
  }
  return baseBal;
}

async function verifyRecheckoutOriginalMemberPayment() {
  if (!recheckoutState || !recheckoutState.originalOrder) return;
  const orig = recheckoutState.originalOrder;
  const memLegs = (recheckoutState.origLegs || []).filter(l => l.kind === "member");
  const hasOrigMem = Boolean(memLegs.length > 0 || (orig.member_id && Number(orig.member_deduct_amount || 0) > 0));

  if (!hasOrigMem) {
    recheckoutState.memberVerifyDone = true;
    recheckoutState.memberVerifyError = "";
    recheckoutState.origMemVerifiedPaid = 0;
    renderRecheckoutCheckoutPanel();
    updateConfirmPayButtonUI();
    return;
  }

  // 若原单是尚未上传/核销的本地离线扣卡单，直接本地核验，无需强制联网
  if (!orig.synced && orig.member_deduct_offline && !orig.member_deduct_synced) {
    const localMemPaid = Math.max(0, Number(orig.member_deduct_amount || 0));
    recheckoutState.memberVerifyDone = true;
    recheckoutState.memberVerifyError = "";
    recheckoutState.origMemVerifiedPaid = localMemPaid;
    memLegs.forEach(l => {
      l.amountRub = localMemPaid;
      l.amountOrig = localMemPaid;
      l.status = localMemPaid > 0 ? "paid" : "unpaid";
      l.verifyNote = "本地离线扣卡（尚未上云，可直接本地修改/撤销）";
    });
    renderRecheckoutCheckoutPanel();
    updateConfirmPayButtonUI();
    return;
  }

  recheckoutState.memberVerifyDone = false;
  recheckoutState.memberVerifyError = "";
  memLegs.forEach(l => {
    l.status = "verifying";
    l.verifyNote = "正在联网核验会员实际扣款记录...";
  });
  renderRecheckoutCheckoutPanel();
  updateConfirmPayButtonUI();

  if (isPosEffectivelyOffline() || isPosOfflineAuthSession()) {
    recheckoutState.memberVerifyDone = false;
    recheckoutState.memberVerifyError = "当前离线或离线登录会话，无法联网核验原单会员扣款（为防账目错误已拦截提交）";
    memLegs.forEach(l => {
      l.status = "error";
      l.verifyNote = "需联网后点击「重新核验」";
    });
    renderRecheckoutCheckoutPanel();
    updateConfirmPayButtonUI();
    return;
  }

  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/pos_verify_order_member_payment`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_member_id: Number(orig.member_id),
        p_order_no: String(orig.order_no || "")
      }),
      timeoutMs: 10000
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || data.ok === false) {
      const msg = (data && (data.message || data.error)) || `HTTP ${res.status}`;
      recheckoutState.memberVerifyDone = false;
      recheckoutState.memberVerifyError = `会员扣款核验失败：${msg}`;
      memLegs.forEach(l => {
        l.status = "error";
        l.verifyNote = msg;
      });
    } else {
      const netDeducted = Math.max(0, Number(data.net_deducted || 0));
      const liveBal = Number(data.member_balance || 0);
      recheckoutState.memberVerifyDone = true;
      recheckoutState.memberVerifyError = "";
      recheckoutState.origMemVerifiedPaid = netDeducted;
      recheckoutState.origMemLiveBalance = liveBal;
      if (activeMember && Number(activeMember.id) === Number(orig.member_id)) {
        activeMember.balance = liveBal;
      }
      const cached = (cachedMembersList || []).find(m => Number(m.id) === Number(orig.member_id));
      if (cached) cached.balance = liveBal;
      memLegs.forEach(l => {
        l.amountRub = netDeducted;
        l.amountOrig = netDeducted;
        l.status = netDeducted > 0 ? "paid" : "unpaid";
        l.verifyNote = netDeducted > 0
          ? `云端已核实扣款 ${formatPosAmount(netDeducted)} ₽（结账时自动原路退回）`
          : `云端核实未扣款或已退回（0 ₽）`;
      });
    }
  } catch (e) {
    const msg = (e && e.message) || "网络超时";
    recheckoutState.memberVerifyDone = false;
    recheckoutState.memberVerifyError = `会员扣款核验异常：${msg}`;
    memLegs.forEach(l => {
      l.status = "error";
      l.verifyNote = msg;
    });
  }

  updateMemberUI();
  selectPayMethod(checkoutPayMethod || "cash");
}

function setRecheckoutLegStatus(legId, status) {
  if (!recheckoutState || !Array.isArray(recheckoutState.origLegs)) return;
  const leg = recheckoutState.origLegs.find(l => l.id === legId);
  if (!leg || leg.kind === "member") return;
  leg.status = status === "paid" ? "paid" : "unpaid";
  renderRecheckoutCheckoutPanel();
  if (checkoutPayMethod === "cash") {
    renderCashCalculatorBox();
  } else if (isPosRmbMethod(checkoutPayMethod)) {
    renderRmbConvertBox(checkoutPayMethod);
  }
  updateConfirmPayButtonUI();
}

function selectRecheckoutRefundChannel(ch) {
  if (!recheckoutState) return;
  recheckoutState.refundChannel = ch || "cash";
  renderRecheckoutCheckoutPanel();
  updateConfirmPayButtonUI();
}

function computeRecheckoutSettlement() {
  if (!recheckoutState || !recheckoutState.originalOrder) return null;
  const orig = recheckoutState.originalOrder;
  const newTotal = Number(document.getElementById("posSumPayable")?.textContent) || 0;
  const origMemberId = orig.member_id ? Number(orig.member_id) : null;
  const hasOrigMem = (recheckoutState.origLegs || []).some(l => l.kind === "member") || Number(orig.member_deduct_amount || 0) > 0;
  const origMemVerifiedPaid = hasOrigMem ? Number(recheckoutState.origMemVerifiedPaid || 0) : 0;
  const effMemBal = getEffectiveMemberBalanceForCheckout();

  let newMemDeduct = 0;
  if (checkoutPayMethod === "member") {
    newMemDeduct = Math.min(newTotal, effMemBal);
  } else if (checkoutPayMethod === "split") {
    newMemDeduct = Math.min(newTotal, effMemBal);
  }
  const newNonMemPayable = Math.max(0, Number((newTotal - newMemDeduct).toFixed(2)));

  const nonMemLegs = (recheckoutState.origLegs || []).filter(l => l.kind !== "member");
  const allNonMemConfirmed = nonMemLegs.every(l => l.status === "paid" || l.status === "unpaid");
  const origNonMemPaid = Number(
    nonMemLegs.reduce((sum, l) => sum + (l.status === "paid" ? Number(l.amountRub || 0) : 0), 0).toFixed(2)
  );
  const netDiffRub = Number((newNonMemPayable - origNonMemPaid).toFixed(2));
  const fxRate = getPosCnyToRubRate();

  const activeCollectChannel = checkoutPayMethod === "split"
    ? (splitSubMethod || "cash")
    : (checkoutPayMethod === "member" ? "cash" : (checkoutPayMethod || "cash"));
  const refundChannel = recheckoutState.refundChannel || "cash";

  const absDiffRub = Math.abs(netDiffRub);
  const absDiffCny = absDiffRub > 0.009 ? convertRubToRmb(absDiffRub, fxRate) : 0;

  let blockReason = "";
  if (hasOrigMem && (!recheckoutState.memberVerifyDone || recheckoutState.memberVerifyError)) {
    blockReason = recheckoutState.memberVerifyError || "正在核验原单会员扣款，请稍候...";
  } else if (!allNonMemConfirmed) {
    blockReason = "请先逐笔确认原单非会员支付是否已收款";
  } else if (orig.synced && (isPosEffectivelyOffline() || isPosOfflineAuthSession())) {
    blockReason = "已上云订单反结账需要联网在线操作";
  }

  return {
    origOrderNo: orig.order_no,
    origTotal: Number(orig.total_price || 0),
    newTotal,
    origMemberId,
    hasOrigMem,
    origMemVerifiedPaid,
    effMemBal,
    newMemDeduct,
    newNonMemPayable,
    nonMemLegs,
    allNonMemConfirmed,
    origNonMemPaid,
    netDiffRub,
    absDiffRub,
    absDiffCny,
    fxRate,
    activeCollectChannel,
    refundChannel,
    mode: netDiffRub > 0.009 ? "collect" : (netDiffRub < -0.009 ? "refund" : "even"),
    blockReason,
    canSubmit: !blockReason
  };
}

function renderRecheckoutCheckoutPanel() {
  const diffBox = document.getElementById("chkRecheckoutDiffBox");
  const skipWrap = document.getElementById("chkSkipKitchenPrintWrap");
  if (!diffBox) return;
  if (!recheckoutState || !recheckoutState.originalOrder) {
    diffBox.style.display = "none";
    diffBox.innerHTML = "";
    if (skipWrap) skipWrap.style.display = "none";
    return;
  }
  if (skipWrap) skipWrap.style.display = "flex";

  const st = computeRecheckoutSettlement();
  if (!st) return;

  const legsHtml = (recheckoutState.origLegs || []).map(leg => {
    const amtStr = leg.currency === "CNY"
      ? `¥ ${formatPosAmount(leg.amountOrig)} (约 ${formatPosAmount(leg.amountRub)} ₽)`
      : `${formatPosAmount(leg.amountRub)} ₽`;
    if (leg.kind === "member") {
      let badge = `<span class="rc-status-badge warn">自动核验中...</span>`;
      if (leg.status === "paid") badge = `<span class="rc-status-badge ok">系统已确认扣款</span>`;
      else if (leg.status === "unpaid") badge = `<span class="rc-status-badge warn">核实未扣/已退</span>`;
      else if (leg.status === "error") {
        badge = `<button type="button" class="rc-confirm-btn active-unpaid" onclick="verifyRecheckoutOriginalMemberPayment()">核验失败 · 重试</button>`;
      }
      return `
        <div class="rc-leg-row">
          <div class="rc-leg-info">
            <div class="rc-leg-title">原单会员余额：${amtStr}</div>
            <div class="rc-leg-sub">${escHtml(leg.verifyNote || "将自动核验并在结账时原路退回")}</div>
          </div>
          <div class="rc-leg-actions">${badge}</div>
        </div>
      `;
    }
    const isNeg = leg.amountOrig < 0;
    return `
      <div class="rc-leg-row">
        <div class="rc-leg-info">
          <div class="rc-leg-title">原单「${escHtml(leg.label)}」：${amtStr}</div>
          <div class="rc-leg-sub">${isNeg ? "前次反结账退款记录，请确认是否已退还" : "请核对收银台/收款码，确认该笔是否已实际收到"}</div>
        </div>
        <div class="rc-leg-actions">
          <button type="button" class="rc-confirm-btn ${leg.status === "paid" ? "active-paid" : ""}" onclick="setRecheckoutLegStatus('${leg.id}', 'paid')">${isNeg ? "已退还" : "已收款"}</button>
          <button type="button" class="rc-confirm-btn ${leg.status === "unpaid" ? "active-unpaid" : ""}" onclick="setRecheckoutLegStatus('${leg.id}', 'unpaid')">${isNeg ? "未退还" : "未收款"}</button>
        </div>
      </div>
    `;
  }).join("");

  const hasAnyCnyInvolved =
    (recheckoutState.origLegs || []).some(l => l.currency === "CNY" && l.status === "paid") ||
    (st.mode === "collect" && isPosRmbMethod(st.activeCollectChannel)) ||
    (st.mode === "refund" && isPosRmbMethod(st.refundChannel));

  let netLineHtml = "";
  let refundPickerHtml = "";
  if (!st.allNonMemConfirmed) {
    netLineHtml = `<div class="rc-calc-net even"><span>差额核算：</span><span>请先逐笔确认原单收款状态</span></div>`;
  } else if (st.mode === "collect") {
    const chLabel = (POS_PAY_METHOD_META[st.activeCollectChannel] || { label: "现金" }).label;
    const cnyTip = (isPosRmbMethod(st.activeCollectChannel) || hasAnyCnyInvolved)
      ? `（汇率 1¥=${st.fxRate}₽ → 折合 ¥ ${formatPosAmount(st.absDiffCny)}，只抹分不抹角）`
      : "";
    netLineHtml = `
      <div class="rc-calc-net collect">
        <span>需向顾客补收（${escHtml(chLabel)}）：</span>
        <span>+${formatPosAmount(st.absDiffRub)} ₽</span>
      </div>
      ${cnyTip ? `<div style="font-size:11.5px;color:#047857;font-weight:700;text-align:right;">${escHtml(cnyTip)}</div>` : ""}
    `;
  } else if (st.mode === "refund") {
    const refLabel = (POS_PAY_METHOD_META[st.refundChannel] || { label: "卢布现金" }).label;
    const isRefCny = isPosRmbMethod(st.refundChannel);
    const cnyTip = (isRefCny || hasAnyCnyInvolved)
      ? `（汇率 1¥=${st.fxRate}₽ → 折合退还 ¥ ${formatPosAmount(st.absDiffCny)}，只抹分不抹角）`
      : "";
    netLineHtml = `
      <div class="rc-calc-net refund">
        <span>应退还顾客（${escHtml(refLabel)}）：</span>
        <span>-${formatPosAmount(st.absDiffRub)} ₽</span>
      </div>
      ${cnyTip ? `<div style="font-size:11.5px;color:#047857;font-weight:700;text-align:right;">${escHtml(cnyTip)}</div>` : ""}
    `;
    const refundOpts = [
      { key: "cash", label: "退卢布现金" },
      { key: "card", label: "退卢布刷卡" },
      { key: "transfer", label: "退卢布转账" },
      { key: "wechat", label: `退微信 (¥${formatPosAmount(st.absDiffCny)})` },
      { key: "alipay", label: `退支付宝 (¥${formatPosAmount(st.absDiffCny)})` }
    ];
    refundPickerHtml = `
      <div style="margin-top:4px;font-size:11.5px;color:#475569;font-weight:700;">选择退还给顾客的渠道：</div>
      <div class="rc-refund-channels">
        ${refundOpts.map(o => `<button type="button" class="rc-refund-pill ${st.refundChannel === o.key ? "active" : ""}" onclick="selectRecheckoutRefundChannel('${o.key}')">${escHtml(o.label)}</button>`).join("")}
      </div>
    `;
  } else {
    netLineHtml = `<div class="rc-calc-net even"><span>非会员现金/渠道差额：</span><span>已持平（0 ₽，无需补收或退款）</span></div>`;
  }

  const memTrackHtml = (st.hasOrigMem || st.newMemDeduct > 0)
    ? `<div class="rc-calc-row"><span>会员卡自动轨道：</span><b>原单退 +${formatPosAmount(st.origMemVerifiedPaid)} ₽ / 新单扣 -${formatPosAmount(st.newMemDeduct)} ₽</b></div>`
    : "";

  diffBox.innerHTML = `
    <div class="rc-box-head">
      <span>反结账核算 · 原单 ${escHtml(st.origOrderNo)}</span>
      <span>原单 ${formatPosAmount(st.origTotal)} ₽ → 新单 ${formatPosAmount(st.newTotal)} ₽</span>
    </div>
    <div class="rc-legs-list">${legsHtml}</div>
    <div class="rc-calc-panel">
      ${memTrackHtml}
      <div class="rc-calc-row"><span>原单已收非会员实付：</span><b>${formatPosAmount(st.origNonMemPaid)} ₽</b></div>
      <div class="rc-calc-row"><span>新单需非会员支付：</span><b>${formatPosAmount(st.newNonMemPayable)} ₽</b></div>
      ${netLineHtml}
      ${refundPickerHtml}
      ${st.blockReason ? `<div style="margin-top:4px;color:#DC2626;font-size:11.5px;font-weight:700;">提示：${escHtml(st.blockReason)}</div>` : ""}
    </div>
  `;
  diffBox.style.display = "flex";
}

function computeRecheckoutItemDiff(origItems, newCart) {
  const agg = (arr, isCart) => {
    const map = new Map();
    for (const it of (arr || [])) {
      if (!it || it.is_fee || it.name_zh === "打包费") continue;
      const name = String(it.name_zh || it.name || "菜品").trim();
      const remark = String(isCart ? (it.remark || "") : (it.spice || it.remark || "")).trim();
      const key = `${name}||${remark}`;
      const cur = map.get(key) || { name_zh: name, remark, qty: 0 };
      cur.qty += Math.max(0, Number(it.qty || 1));
      map.set(key, cur);
    }
    return map;
  };
  const oldMap = agg(origItems, false);
  const newMap = agg(newCart, true);
  const allKeys = new Set([...oldMap.keys(), ...newMap.keys()]);
  const added = [];
  const removed = [];
  for (const key of allKeys) {
    const o = oldMap.get(key);
    const n = newMap.get(key);
    const delta = (n ? n.qty : 0) - (o ? o.qty : 0);
    if (delta > 0) {
      added.push({ name_zh: n.name_zh, remark: n.remark, qty: delta });
    } else if (delta < 0) {
      removed.push({ name_zh: o.name_zh, remark: o.remark, qty: Math.abs(delta) });
    }
  }
  return { added, removed, unchanged: added.length === 0 && removed.length === 0 };
}

function formatPosDinersLabel(val) {
  if (!Number.isInteger(val) || val < 0) return "未选择";
  return val === 0 ? "0 人（老桌加菜）" : `${val} 人`;
}

function clearPosDinersHint() {
  if (posDinersHintTimer) {
    clearTimeout(posDinersHintTimer);
    posDinersHintTimer = null;
  }
  const hintEl = document.getElementById("posDinersInlineHint");
  if (hintEl) {
    hintEl.textContent = "";
    hintEl.style.display = "none";
  }
}

function flashPosDinersHint(msg) {
  const hintEl = document.getElementById("posDinersInlineHint");
  const displayEl = document.getElementById("posDinersDisplay");
  if (posDinersHintTimer) {
    clearTimeout(posDinersHintTimer);
    posDinersHintTimer = null;
  }
  if (hintEl) {
    hintEl.textContent = msg;
    hintEl.style.display = "";
  }
  if (displayEl) {
    displayEl.classList.remove("is-shake");
    void displayEl.offsetWidth;
    displayEl.classList.add("is-shake");
  }
  posDinersHintTimer = setTimeout(() => {
    clearPosDinersHint();
  }, 2200);
}

function openPosDinersModal(fromCheckout = false) {
  if (!currentCart.length) return showPosToast("请先点单再进行结账", "warn");
  posDinersEditingFromCheckout = Boolean(fromCheckout);
  posDinersModalDraft = Number.isInteger(currentOrderDinersCount) && currentOrderDinersCount >= 0
    ? currentOrderDinersCount
    : null;
  posDinersFreshInput = true;
  clearPosDinersHint();

  const table = getCurrentTableOrModeLabel();
  const modeLabel = currentDiningMode === "外卖" ? "外卖" : `堂食 · ${table}`;
  const totalQty = currentCart.reduce((acc, c) => acc + Math.max(1, Number(c.qty || 1)), 0);
  const { finalPayable } = computeCartTotals();
  const ctxEl = document.getElementById("posDinersOrderContext");
  if (ctxEl) {
    ctxEl.innerHTML = `<span>${escHtml(modeLabel)}</span><span>·</span><span>共 ${totalQty} 件</span><span>·</span><span>应收 <b>${formatPosAmount(finalPayable)} ₽</b></span>`;
  }

  const cancelBtn = document.getElementById("btnCancelDinersModal");
  if (cancelBtn) {
    cancelBtn.textContent = posDinersEditingFromCheckout ? "取消" : "返回改菜";
  }

  updatePosDinersModalUI();
  const modal = document.getElementById("posDinersModal");
  if (modal) modal.classList.add("open");
}

function closePosDinersModal() {
  clearPosDinersHint();
  const modal = document.getElementById("posDinersModal");
  if (modal) modal.classList.remove("open");
  posDinersEditingFromCheckout = false;
  posDinersFreshInput = true;
}

function selectPosDinersCount(val) {
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n) || n < 0 || n > 30) return;
  clearPosDinersHint();
  posDinersModalDraft = n;
  posDinersFreshInput = n === 0;
  updatePosDinersModalUI();
}

function togglePosDinersAddon() {
  clearPosDinersHint();
  if (posDinersModalDraft === 0) {
    posDinersModalDraft = null;
    posDinersFreshInput = true;
  } else {
    posDinersModalDraft = 0;
    posDinersFreshInput = true;
  }
  updatePosDinersModalUI();
}

function inputPosDinersDigit(rawDigit) {
  const digit = Math.floor(Number(rawDigit));
  if (!Number.isFinite(digit) || digit < 0 || digit > 9) return;
  clearPosDinersHint();

  if (digit === 0) {
    if (!posDinersFreshInput && posDinersModalDraft !== null && posDinersModalDraft >= 1 && posDinersModalDraft <= 3) {
      posDinersModalDraft = posDinersModalDraft * 10;
    } else if (posDinersFreshInput || posDinersModalDraft === null || posDinersModalDraft === 0) {
      posDinersModalDraft = 0;
      posDinersFreshInput = true;
    } else {
      flashPosDinersHint("最多支持 30 人，如需重输请点清空");
      return;
    }
    updatePosDinersModalUI();
    return;
  }

  if (posDinersFreshInput || posDinersModalDraft === null || posDinersModalDraft === 0) {
    posDinersModalDraft = digit;
    posDinersFreshInput = false;
  } else {
    const candidate = posDinersModalDraft * 10 + digit;
    if (candidate <= 30) {
      posDinersModalDraft = candidate;
    } else if (posDinersModalDraft >= 3 && posDinersModalDraft <= 9) {
      // 单键快速改数：例如误按 4 想改 5，直接再按 5 即可切换为 5 人
      posDinersModalDraft = digit;
      posDinersFreshInput = false;
    } else {
      flashPosDinersHint("最多支持 30 人，按退格或清空可重输");
      return;
    }
  }
  updatePosDinersModalUI();
}

function backspacePosDinersCount() {
  clearPosDinersHint();
  if (posDinersModalDraft === null || posDinersModalDraft === 0) {
    posDinersModalDraft = null;
    posDinersFreshInput = true;
  } else if (posDinersModalDraft >= 10) {
    posDinersModalDraft = Math.floor(posDinersModalDraft / 10);
    posDinersFreshInput = false;
  } else {
    posDinersModalDraft = null;
    posDinersFreshInput = true;
  }
  updatePosDinersModalUI();
}

function clearPosDinersCount() {
  clearPosDinersHint();
  posDinersModalDraft = null;
  posDinersFreshInput = true;
  updatePosDinersModalUI();
}

function updatePosDinersModalUI() {
  const draft = posDinersModalDraft;
  const isAddon = draft === 0;
  const displayEl = document.getElementById("posDinersDisplay");
  const mainEl = document.getElementById("posDinersDisplayMain");
  const metaEl = document.getElementById("posDinersDisplayMeta");
  const keypadEl = document.getElementById("posDinersKeypad");
  const addonBtn = document.getElementById("btnPosDinersAddon");
  const addonTagEl = document.getElementById("posDinersAddonTag");
  const addonSubEl = document.getElementById("posDinersAddonSub");
  const confirmBtn = document.getElementById("btnConfirmDinersNext");
  const { finalPayable } = computeCartTotals();

  if (keypadEl) {
    keypadEl.classList.toggle("is-addon-active", isAddon);
  }

  document.querySelectorAll("#posDinersKeypad .pos-diner-key[data-digit]").forEach(btn => {
    const d = Number(btn.dataset.digit);
    const active = draft !== null && draft >= 1 && draft <= 9 && draft === d;
    btn.classList.toggle("is-active", active);
  });

  if (addonBtn) {
    addonBtn.classList.toggle("selected", isAddon);
    addonBtn.setAttribute("aria-checked", isAddon ? "true" : "false");
  }
  if (addonTagEl) {
    addonTagEl.textContent = isAddon ? "已开启 · 再点取消" : "0 人 · 不计人次";
  }
  if (addonSubEl) {
    addonSubEl.textContent = isAddon
      ? "本单不计新增人次，再次点击可取消，或直接按数字改人数"
      : "加单 / 添饭 / 纯饮品 · 消费额照常计入人均";
  }

  if (displayEl && mainEl && metaEl) {
    displayEl.classList.remove("is-empty", "is-filled", "is-addon");
    if (draft === null) {
      displayEl.classList.add("is-empty");
      mainEl.innerHTML = `<span class="pos-diners-val is-empty">—</span><span class="pos-diners-unit">人就餐</span>`;
      metaEl.textContent = "支持 1 ~ 30 人";
    } else if (draft === 0) {
      displayEl.classList.add("is-addon");
      mainEl.innerHTML = `<span class="pos-diners-val is-addon">老桌加菜</span><span class="pos-diners-unit">0 人</span>`;
      metaEl.textContent = "不计新增人次";
    } else {
      displayEl.classList.add("is-filled");
      mainEl.innerHTML = `<span class="pos-diners-val">${draft}</span><span class="pos-diners-unit">人就餐</span>`;
      const pc = finalPayable > 0 ? Math.round(finalPayable / draft) : 0;
      metaEl.textContent = pc > 0 ? `折合人均约 ${pc} ₽` : "支持 1 ~ 30 人";
    }
  }

  if (confirmBtn) {
    const valid = Number.isInteger(draft) && draft >= 0 && draft <= 30;
    confirmBtn.disabled = !valid;
    confirmBtn.classList.toggle("is-addon-confirm", valid && draft === 0);
    const arrowSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>`;
    if (!valid) {
      confirmBtn.innerHTML = "<span>请先输入人数</span>";
    } else if (posDinersEditingFromCheckout) {
      confirmBtn.innerHTML = `<span>保存为 ${draft === 0 ? "老桌加菜" : `${draft} 人`}</span>`;
    } else if (draft === 0) {
      confirmBtn.innerHTML = `<span>确认老桌加菜 · 去结账</span>${arrowSvg}`;
    } else {
      confirmBtn.innerHTML = `<span>确认 ${draft} 人 · 去结账</span>${arrowSvg}`;
    }
  }
}

function confirmPosDinersAndProceed() {
  if (!Number.isInteger(posDinersModalDraft) || posDinersModalDraft < 0 || posDinersModalDraft > 30) {
    flashPosDinersHint("请先按数字键输入人数，或选择老桌中途加菜");
    return;
  }
  currentOrderDinersCount = posDinersModalDraft;
  const wasEditingFromCheckout = posDinersEditingFromCheckout;
  closePosDinersModal();
  const chkDinersEl = document.getElementById("chkDinersText");
  if (chkDinersEl) {
    chkDinersEl.textContent = formatPosDinersLabel(currentOrderDinersCount);
  }
  if (!wasEditingFromCheckout) {
    openCheckoutModal({ fromDinersConfirm: true });
  }
}

function editDinersFromCheckout() {
  openPosDinersModal(true);
}

// 实体键盘快捷支持（仅当就餐人数弹窗打开时生效）
document.addEventListener("keydown", function (e) {
  const modal = document.getElementById("posDinersModal");
  if (!modal || !modal.classList.contains("open")) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (e.key >= "0" && e.key <= "9") {
    e.preventDefault();
    inputPosDinersDigit(Number(e.key));
  } else if (e.key === "Backspace") {
    e.preventDefault();
    backspacePosDinersCount();
  } else if (e.key === "Delete" || e.key === "c" || e.key === "C") {
    e.preventDefault();
    clearPosDinersCount();
  } else if (e.key === "Enter") {
    e.preventDefault();
    confirmPosDinersAndProceed();
  } else if (e.key === "Escape") {
    e.preventDefault();
    closePosDinersModal();
  }
});

function openCheckoutModal(options = {}) {
  if (!currentCart.length) return showPosToast("请先点单再进行结账", "warn");
  if (!options || options.fromDinersConfirm !== true) {
    openPosDinersModal(false);
    return;
  }
  const canMem = hasPosCapability("members_lookup_consume");
  if (!canMem && activeMember) {
    activeMember = null;
  }
  const chkMemBtn = document.getElementById("chkMemberPayBtn");
  if (chkMemBtn) chkMemBtn.style.display = canMem ? "" : "none";

  const table = getCurrentTableOrModeLabel();
  const payable = Number(document.getElementById("posSumPayable").textContent) || 0;

  document.getElementById("chkTableText").textContent = currentDiningMode === "外卖" ? "外卖" : `${table} (堂食)`;
  const chkDinersEl = document.getElementById("chkDinersText");
  if (chkDinersEl) {
    chkDinersEl.textContent = formatPosDinersLabel(currentOrderDinersCount);
  }
  document.getElementById("chkTotalPayable").textContent = `${formatPosAmount(payable)} ₽`;
  const skipCb = document.getElementById("chkSkipKitchenPrint");
  if (skipCb) skipCb.checked = false;

  document.getElementById("cashPaidInput").value = "";
  activeCheckoutKeypadTarget = "cashPaidInput";
  splitSubMethod = "cash";
  updateMemberUI();

  const isOfflineNow = isPosEffectivelyOffline() || isPosOfflineAuthSession();
  const canAutoMember = Boolean(
    canMem &&
    activeMember &&
    (!isOfflineNow || canMemberDeductOffline(activeMember).ok)
  );
  if (canAutoMember) {
    selectPayMethod("member");
  } else {
    selectPayMethod("cash");
  }

  if (recheckoutState && recheckoutState.originalOrder) {
    renderRecheckoutCheckoutPanel();
    verifyRecheckoutOriginalMemberPayment();
  } else {
    renderRecheckoutCheckoutPanel();
  }

  document.getElementById("checkoutModal").classList.add("open");
}

function closeCheckoutModal() {
  document.getElementById("checkoutModal").classList.remove("open");
  closeSplitCheckoutModal();
  closeCheckoutRechargeModal();
}

function getSplitRemainAmount() {
  const payable = Number(document.getElementById("posSumPayable").textContent) || 0;
  const bal = getEffectiveMemberBalanceForCheckout();
  const baseRemain = Math.max(0, Number((payable - Math.min(payable, bal)).toFixed(2)));
  if (recheckoutState && recheckoutState.originalOrder) {
    const nonMemLegs = (recheckoutState.origLegs || []).filter(l => l.kind !== "member");
    const allConfirmed = nonMemLegs.every(l => l.status === "paid" || l.status === "unpaid");
    if (allConfirmed) {
      const origNonMemPaid = nonMemLegs.reduce((s, l) => s + (l.status === "paid" ? Number(l.amountRub || 0) : 0), 0);
      return Math.max(0, Number((baseRemain - origNonMemPaid).toFixed(2)));
    }
  }
  return baseRemain;
}

const POS_PAY_METHOD_META = {
  card: { label: "卢布刷卡", btnText: "确认卢布刷卡收款" },
  cash: { label: "卢布现金", btnText: "确认卢布现金收款" },
  transfer: { label: "卢布转账", btnText: "确认卢布转账收款" },
  wechat: { label: "微信", btnText: "确认微信收款" },
  alipay: { label: "支付宝", btnText: "确认支付宝收款" },
  member: { label: "会员卡", btnText: "确认会员扣款" }
};

function updateConfirmPayButtonUI() {
  const payable = Number(document.getElementById("posSumPayable").textContent) || 0;
  const btn = document.getElementById("btnExecuteCheckout");
  if (!btn) return;

  if (recheckoutState && recheckoutState.originalOrder) {
    const st = computeRecheckoutSettlement();
    if (checkoutPayMethod === "member" && activeMember && st.effMemBal < payable) {
      btn.disabled = false;
      btn.innerHTML = `进入方案 A 组合结账 →`;
      return;
    }
    if (!st.canSubmit) {
      btn.disabled = true;
      btn.innerHTML = `请先完成原单核验与确认`;
      return;
    }
    btn.disabled = false;
    if (st.mode === "collect") {
      const ch = st.activeCollectChannel;
      const meta = POS_PAY_METHOD_META[ch] || POS_PAY_METHOD_META.cash;
      if (isPosRmbMethod(ch)) {
        btn.innerHTML = `确认反结账并补收${meta.label} (¥ <span id="btnPaySum">${formatPosAmount(st.absDiffCny)}</span>)`;
      } else {
        btn.innerHTML = `确认反结账并补收${meta.label} (₽ <span id="btnPaySum">${formatPosAmount(st.absDiffRub)}</span>)`;
      }
    } else if (st.mode === "refund") {
      const refMeta = POS_PAY_METHOD_META[st.refundChannel] || POS_PAY_METHOD_META.cash;
      if (isPosRmbMethod(st.refundChannel)) {
        btn.innerHTML = `确认反结账并退还${refMeta.label} (¥ <span id="btnPaySum">${formatPosAmount(st.absDiffCny)}</span>)`;
      } else {
        btn.innerHTML = `确认反结账并退还${refMeta.label} (₽ <span id="btnPaySum">${formatPosAmount(st.absDiffRub)}</span>)`;
      }
    } else {
      btn.innerHTML = `确认反结账（差额已平 0 ₽）`;
    }
    return;
  }

  btn.disabled = false;
  const effBalNow = getEffectiveMemberBalanceForCheckout();
  const isOfflineMemNow = isPosEffectivelyOffline() || isPosOfflineAuthSession();
  if (checkoutPayMethod === "member" && activeMember && effBalNow < payable) {
    btn.innerHTML = `进入方案 A 组合结账 →`;
  } else if (isPosRmbMethod(checkoutPayMethod)) {
    const meta = POS_PAY_METHOD_META[checkoutPayMethod] || POS_PAY_METHOD_META.wechat;
    const rmbAmt = convertRubToRmb(payable);
    btn.innerHTML = `${meta.btnText} (¥ <span id="btnPaySum">${formatPosAmount(rmbAmt)}</span>)`;
  } else if (checkoutPayMethod === "member" && isOfflineMemNow) {
    btn.innerHTML = `确认离线会员扣款 (₽ <span id="btnPaySum">${formatPosAmount(payable)}</span>)`;
  } else {
    const meta = POS_PAY_METHOD_META[checkoutPayMethod] || POS_PAY_METHOD_META.member;
    btn.innerHTML = `${meta.btnText} (₽ <span id="btnPaySum">${formatPosAmount(payable)}</span>)`;
  }
}

function getActiveCashTargetRub() {
  if (recheckoutState && recheckoutState.originalOrder) {
    const st = computeRecheckoutSettlement();
    if (st && st.allNonMemConfirmed) {
      return st.mode === "collect" ? st.absDiffRub : 0;
    }
  }
  return Number(document.getElementById("posSumPayable")?.textContent) || 0;
}

function renderRmbConvertBox(method) {
  const box = document.getElementById("rmbConvertBox");
  if (!box) return;
  let targetRub = Number(document.getElementById("posSumPayable").textContent) || 0;
  let modePrefix = "原账单";
  if (recheckoutState && recheckoutState.originalOrder) {
    const st = computeRecheckoutSettlement();
    if (st && st.allNonMemConfirmed) {
      if (st.mode !== "collect") {
        box.style.display = "none";
        return;
      }
      targetRub = st.absDiffRub;
      modePrefix = "反结账需补收";
    }
  }
  const rate = getPosCnyToRubRate();
  const rmbAmt = convertRubToRmb(targetRub, rate);
  const label = method === "alipay" ? "支付宝人民币收款" : "微信人民币收款";

  box.classList.toggle("is-alipay", method === "alipay");
  const titleEl = document.getElementById("rmbConvertTitle");
  const pillEl = document.getElementById("rmbRatePill");
  const amtEl = document.getElementById("rmbConvertAmount");
  const subEl = document.getElementById("rmbConvertSub");

  if (titleEl) titleEl.textContent = label;
  if (pillEl) pillEl.textContent = `当前汇率 1 ¥ = ${rate} ₽`;
  if (amtEl) amtEl.textContent = `¥ ${formatPosAmount(rmbAmt)}`;
  if (subEl) subEl.textContent = `${modePrefix} ${formatPosAmount(targetRub)} ₽ · 结算汇率 1 ¥ = ${rate} ₽（只抹分不抹角，以人民币入账并打印人民币小票）`;
  box.style.display = "block";
}

function renderCashCalculatorBox() {
  const cashBox = document.getElementById("cashCalcBox");
  const titleEl = document.getElementById("cashCalcTitle");
  const exactBtn = document.getElementById("btnCashQuickExact");
  if (!cashBox) return;

  if (recheckoutState && recheckoutState.originalOrder) {
    const st = computeRecheckoutSettlement();
    if (st && st.allNonMemConfirmed && st.mode !== "collect") {
      cashBox.style.display = "none";
      return;
    }
  }

  const needCash = getActiveCashTargetRub();
  if (titleEl) {
    titleEl.textContent = recheckoutState
      ? `反结账现金补收与找零计算（需补收 ${formatPosAmount(needCash)} ₽）`
      : `现金收款与找零计算（应收 ${formatPosAmount(needCash)} ₽）`;
  }
  if (exactBtn) {
    exactBtn.textContent = `正好 (${Math.ceil(needCash)})`;
  }
  cashBox.style.display = "block";
  calculateCashChange();
}

function selectPayMethod(method) {
  if (method === "member" && !requirePosCapability("members_lookup_consume", "会员卡余额扣款")) {
    method = "cash";
  }
  const isOfflineMode = isPosEffectivelyOffline() || isPosOfflineAuthSession();
  if ((method === "member" || method === "split") && isOfflineMode && activeMember) {
    const elig = canMemberDeductOffline(activeMember);
    if (!elig.ok) {
      showPosToast(elig.reason, "warn", 4200);
      method = "cash";
    }
  }
  checkoutPayMethod = method;
  document.querySelectorAll(".pay-method-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.method === method || (method === "split" && btn.dataset.method === "member"));
  });

  const payable = Number(document.getElementById("posSumPayable").textContent) || 0;
  const sufficientBox = document.getElementById("memberSufficientBox");
  const insufficientBox = document.getElementById("memberInsufficientBox");
  const offlineTipBox = document.getElementById("memberOfflineDeductTip");
  const rechBtn = document.getElementById("btnInsufficientRechargeEntry");
  const cashBox = document.getElementById("cashCalcBox");
  const rmbBox = document.getElementById("rmbConvertBox");

  if (method === "member") {
    if (cashBox) cashBox.style.display = "none";
    if (rmbBox) rmbBox.style.display = "none";
    if (!activeMember) {
      if (sufficientBox) sufficientBox.style.display = "none";
      if (insufficientBox) insufficientBox.style.display = "none";
      if (offlineTipBox) offlineTipBox.style.display = "none";
      pendingMemberPaySelect = true;
      openMemberSearchModal();
      return;
    }
    if (offlineTipBox) {
      offlineTipBox.style.display = isOfflineMode ? "block" : "none";
    }
    if (rechBtn) {
      rechBtn.style.display = isOfflineMode ? "none" : "";
    }
    const bal = getEffectiveMemberBalanceForCheckout();
    if (bal < payable) {
      if (sufficientBox) sufficientBox.style.display = "none";
      const diff = Math.max(0, Number((payable - bal).toFixed(1)));
      document.getElementById("insufficientDetailText").innerHTML =
        `当前可用余额：<b>${bal.toFixed(1)} ₽</b>，本次账单：<b>${payable.toFixed(1)} ₽</b>，尚缺：<b style="color:#DC2626;">${diff.toFixed(1)} ₽</b>`;
      document.getElementById("splitDeductBalText").textContent = `${bal.toFixed(1)} ₽`;
      document.getElementById("splitRemainText").textContent = `${diff.toFixed(1)} ₽`;
      if (insufficientBox) insufficientBox.style.display = "block";
    } else {
      if (insufficientBox) insufficientBox.style.display = "none";
      if (sufficientBox) {
        document.getElementById("sufCurBalText").textContent = `${bal.toFixed(1)} ₽`;
        document.getElementById("sufDeductText").textContent = `-${payable.toFixed(1)} ₽`;
        document.getElementById("sufRemainText").textContent = `${Math.max(0, bal - payable).toFixed(1)} ₽`;
        sufficientBox.style.display = "flex";
      }
    }
  } else if (method === "cash") {
    if (sufficientBox) sufficientBox.style.display = "none";
    if (insufficientBox) insufficientBox.style.display = "none";
    if (offlineTipBox) offlineTipBox.style.display = "none";
    if (rmbBox) rmbBox.style.display = "none";
    renderCashCalculatorBox();
  } else if (isPosRmbMethod(method)) {
    if (sufficientBox) sufficientBox.style.display = "none";
    if (insufficientBox) insufficientBox.style.display = "none";
    if (offlineTipBox) offlineTipBox.style.display = "none";
    if (cashBox) cashBox.style.display = "none";
    renderRmbConvertBox(method);
  } else {
    if (sufficientBox) sufficientBox.style.display = "none";
    if (insufficientBox) insufficientBox.style.display = "none";
    if (offlineTipBox) offlineTipBox.style.display = "none";
    if (cashBox) cashBox.style.display = "none";
    if (rmbBox) rmbBox.style.display = "none";
  }

  if (recheckoutState && recheckoutState.originalOrder) {
    renderRecheckoutCheckoutPanel();
  }
  updateConfirmPayButtonUI();
}

function setCheckoutKeypadTarget(inputId) {
  activeCheckoutKeypadTarget = inputId || "cashPaidInput";
}

function calculateCashChange() {
  const targetAmt = getActiveCashTargetRub();
  const paidRaw = document.getElementById("cashPaidInput").value;
  const changeEl = document.getElementById("cashChangeText");
  if (!changeEl) return;
  if (paidRaw === "") {
    changeEl.style.color = "#16A34A";
    changeEl.textContent = "0.0 ₽";
    return;
  }
  const paid = Number(paidRaw) || 0;
  if (paid < targetAmt) {
    changeEl.style.color = "#DC2626";
    changeEl.textContent = `实付不足 (还差 ${(targetAmt - paid).toFixed(1)} ₽)`;
  } else {
    changeEl.style.color = "#16A34A";
    changeEl.textContent = `${(paid - targetAmt).toFixed(1)} ₽`;
  }
}

function fillCashQuick(val) {
  const targetAmt = getActiveCashTargetRub();
  document.getElementById("cashPaidInput").value = (val === "exact") ? Math.ceil(targetAmt) : val;
  calculateCashChange();
}

function checkoutKeypadPress(char) {
  let inp = document.getElementById(activeCheckoutKeypadTarget || "cashPaidInput");
  if (!inp) inp = document.getElementById("cashPaidInput");
  if (!inp) return;

  if (inp.id === "cashPaidInput" && checkoutPayMethod !== "cash") {
    selectPayMethod("cash");
  }
  if (char === "back") {
    inp.value = inp.value.slice(0, -1);
  } else if (char === ".") {
    if (!inp.value.includes(".")) inp.value = (inp.value || "0") + ".";
  } else {
    inp.value += char;
  }
  if (inp.id === "cashPaidInput") calculateCashChange();
}

// ================= 方案 A：组合结账独立向导弹窗 =================
function openSplitCheckoutModal() {
  if (!activeMember) return openMemberSearchModal();
  const payable = Number(document.getElementById("posSumPayable").textContent) || 0;
  const bal = Math.min(payable, getEffectiveMemberBalanceForCheckout());
  const remain = getSplitRemainAmount();

  document.getElementById("splitModalTitle").textContent = `方案 A：组合结账 · ${activeMember.name}`;
  document.getElementById("spTotalPayable").textContent = `${payable.toFixed(1)} ₽`;
  document.getElementById("spMemberDeduct").textContent = `-${bal.toFixed(1)} ₽`;
  document.getElementById("spRemainNeed").textContent = `${remain.toFixed(1)} ₽`;

  document.getElementById("splitCashPaidInput").value = "";
  activeSplitKeypadTarget = "splitCashPaidInput";
  selectSplitSubMethod(splitSubMethod || "cash");

  document.getElementById("splitCheckoutModal").classList.add("open");
}

function closeSplitCheckoutModal() {
  document.getElementById("splitCheckoutModal").classList.remove("open");
  if (checkoutPayMethod === "split") {
    checkoutPayMethod = "member";
    updateConfirmPayButtonUI();
  }
}

function selectSplitSubMethod(sub) {
  splitSubMethod = sub || "cash";
  document.querySelectorAll("#splitCheckoutModal .split-sub-btn[data-split-method]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.splitMethod === splitSubMethod);
  });

  const remain = getSplitRemainAmount();
  const payable = Number(document.getElementById("posSumPayable").textContent) || 0;
  const bal = Math.min(payable, getEffectiveMemberBalanceForCheckout());

  const cashBox = document.getElementById("splitCashCalcBox");
  const nonCashBox = document.getElementById("splitNonCashTipBox");
  const nonCashTitle = document.getElementById("splitNonCashTipTitle");
  const nonCashDesc = document.getElementById("splitNonCashTipDesc");
  const exactBtn = document.getElementById("btnSplitCashExact");
  const titleEl = document.getElementById("splitCashCalcTitle");
  const isRmbSub = isPosRmbMethod(splitSubMethod);
  const rate = getPosCnyToRubRate();
  const remainRmb = isRmbSub ? convertRubToRmb(remain, rate) : 0;

  if (splitSubMethod === "cash") {
    if (cashBox) cashBox.style.display = "block";
    if (nonCashBox) nonCashBox.style.display = "none";
    if (titleEl) titleEl.textContent = `卢布现金补差找零计算（需补 ${remain.toFixed(1)} ₽）`;
    if (exactBtn) exactBtn.textContent = `正好 (${Math.ceil(remain)})`;
    calculateSplitCashChange();
  } else {
    if (cashBox) cashBox.style.display = "none";
    if (nonCashBox) nonCashBox.style.display = "flex";
    const subMeta = POS_PAY_METHOD_META[splitSubMethod] || { label: "卢布转账" };
    if (nonCashTitle) {
      nonCashTitle.textContent = isRmbSub
        ? `请通过「${subMeta.label}」收取余款 ¥ ${formatPosAmount(remainRmb)}（原余款 ${formatPosAmount(remain)} ₽，只抹分不抹角）`
        : `请通过「${subMeta.label}」收取余款 ${formatPosAmount(remain)} ₽`;
    }
    if (nonCashDesc) {
      nonCashDesc.textContent = isRmbSub
        ? `当前结算汇率：1 ¥ = ${rate} ₽（余款部分将以人民币入账并打印在消费小票上）。`
        : "确认客户已完成余款支付后，点击右侧绿色按钮即可扣除卡内余额并出单。";
    }
  }

  const confirmBtn = document.getElementById("btnConfirmSplitCheckout");
  if (confirmBtn) {
    const subMeta = POS_PAY_METHOD_META[splitSubMethod] || { label: "卢布转账" };
    confirmBtn.textContent = isRmbSub
      ? `确认组合结账 (扣卡 ${formatPosAmount(bal)}₽ + ${subMeta.label} ¥${formatPosAmount(remainRmb)})`
      : `确认组合结账 (扣卡 ${formatPosAmount(bal)} + ${subMeta.label} ${formatPosAmount(remain)} ₽)`;
  }
}

function setSplitKeypadTarget(inputId) {
  activeSplitKeypadTarget = inputId || "splitCashPaidInput";
}

function calculateSplitCashChange() {
  const remain = getSplitRemainAmount();
  const paidRaw = document.getElementById("splitCashPaidInput").value;
  const changeEl = document.getElementById("splitCashChangeText");
  if (!changeEl) return;
  if (paidRaw === "") {
    changeEl.style.color = "#16A34A";
    changeEl.textContent = "0.0 ₽";
    return;
  }
  const paid = Number(paidRaw) || 0;
  if (paid < remain) {
    changeEl.style.color = "#DC2626";
    changeEl.textContent = `实付不足 (还差 ${(remain - paid).toFixed(1)} ₽)`;
  } else {
    changeEl.style.color = "#16A34A";
    changeEl.textContent = `${(paid - remain).toFixed(1)} ₽`;
  }
}

function fillSplitCashQuick(val) {
  const remain = getSplitRemainAmount();
  document.getElementById("splitCashPaidInput").value = (val === "exact") ? Math.ceil(remain) : val;
  calculateSplitCashChange();
}

function splitKeypadPress(char) {
  const inp = document.getElementById(activeSplitKeypadTarget || "splitCashPaidInput");
  if (!inp) return;
  if (splitSubMethod !== "cash") {
    selectSplitSubMethod("cash");
  }
  if (char === "back") {
    inp.value = inp.value.slice(0, -1);
  } else if (char === ".") {
    if (!inp.value.includes(".")) inp.value = (inp.value || "0") + ".";
  } else {
    inp.value += char;
  }
  calculateSplitCashChange();
}

async function executeSplitCheckoutOrder() {
  if (!activeMember) return;
  if (splitSubMethod === "cash") {
    const remain = getSplitRemainAmount();
    const paidRaw = document.getElementById("splitCashPaidInput").value;
    if (paidRaw !== "" && Number(paidRaw) < remain) {
      alert(`补交的实付现金 (${paidRaw} ₽) 少于需补金额 (${remain.toFixed(1)} ₽)！`);
      return;
    }
  }
  checkoutPayMethod = "split";
  document.getElementById("splitCheckoutModal").classList.remove("open");
  await executeCheckoutOrder();
}

// ================= 方案 B：弹出独立「现场秒充并扣款核算」窗口 =================
function openCheckoutRechargeModal(presetActual = "diff", presetGift = 0) {
  if (!requirePosCapability("members_recharge", "会员现场充值")) return;
  if (!activeMember) return openMemberSearchModal();

  const payable = Number(document.getElementById("posSumPayable").textContent) || 0;
  const origBal = Math.max(0, Number(activeMember.balance || 0));
  const diff = Math.max(0, Number((payable - origBal).toFixed(1)));

  document.getElementById("quickRecModalTitle").textContent = `方案 B：会员现场秒充 · ${activeMember.name}`;
  document.getElementById("qRecDiffBtnVal").textContent = diff.toFixed(1);
  document.getElementById("quickRecCashPaid").value = "";
  activeRechargeKeypadTarget = "quickRecActual";
  selectQuickRecPayMethod(quickRecPayMethod || "卢布现金");
  applyQuickRechargePreset(presetActual, presetGift);

  document.getElementById("quickRechargeModal").classList.add("open");
}

function closeCheckoutRechargeModal() {
  document.getElementById("quickRechargeModal").classList.remove("open");
}

function setRechargeKeypadTarget(inputId) {
  activeRechargeKeypadTarget = inputId || "quickRecActual";
}

function rechargeKeypadPress(char) {
  const inp = document.getElementById(activeRechargeKeypadTarget || "quickRecActual");
  if (!inp) return;
  if (char === "back") {
    inp.value = inp.value.slice(0, -1);
  } else if (char === ".") {
    if (!inp.value.includes(".")) inp.value = (inp.value || "0") + ".";
  } else {
    if (inp.value === "0") inp.value = char;
    else inp.value += char;
  }
  updateQuickRechargePreview();
}

function applyQuickRechargePreset(act, gift = 0) {
  const payable = Number(document.getElementById("posSumPayable").textContent) || 0;
  const origBal = Math.max(0, Number(activeMember ? activeMember.balance : 0));
  if (act === "diff") {
    const diff = Math.max(0, payable - origBal);
    document.getElementById("quickRecActual").value = Math.ceil(diff);
    document.getElementById("quickRecGift").value = 0;
  } else {
    document.getElementById("quickRecActual").value = act;
    document.getElementById("quickRecGift").value = gift;
  }
  updateQuickRechargePreview();
}

function selectQuickRecPayMethod(method) {
  quickRecPayMethod = method || "卢布现金";
  document.querySelectorAll(".split-sub-btn[data-rec-pay]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.recPay === quickRecPayMethod);
  });
  const cashBox = document.getElementById("quickRecCashBox");
  const isCash = quickRecPayMethod === "卢布现金" || quickRecPayMethod === "现金";
  if (cashBox) cashBox.style.display = isCash ? "block" : "none";
  const rmbBox = document.getElementById("quickRecRmbBox");
  const isRmb = quickRecPayMethod === "微信" || quickRecPayMethod === "支付宝";
  if (rmbBox) rmbBox.style.display = isRmb ? "block" : "none";
  updateQuickRechargePreview();
}

function fillQuickRecCash(val) {
  const act = Math.max(0, Number(document.getElementById("quickRecActual").value) || 0);
  document.getElementById("quickRecCashPaid").value = (val === "exact") ? Math.ceil(act) : val;
  updateQuickRechargePreview();
}

function updateQuickRechargePreview() {
  if (!activeMember) return;
  const payable = Number(document.getElementById("posSumPayable").textContent) || 0;
  const origBal = Math.max(0, Number(activeMember.balance || 0));
  const act = Math.max(0, Number(document.getElementById("quickRecActual").value) || 0);
  const gift = Math.max(0, Number(document.getElementById("quickRecGift").value) || 0);
  const totalAdd = act + gift;
  const afterRec = origBal + totalAdd;
  const finalRemain = afterRec - payable;

  document.getElementById("qRecOrigBal").textContent = `${origBal.toFixed(1)} ₽`;
  document.getElementById("qRecAddAmt").textContent = gift > 0
    ? `+${totalAdd.toFixed(1)} ₽（实充 ${act.toFixed(0)} + 赠 ${gift.toFixed(0)}）`
    : `+${totalAdd.toFixed(1)} ₽`;
  document.getElementById("qRecAfterRecBal").textContent = `${afterRec.toFixed(1)} ₽`;
  document.getElementById("qRecOrderCost").textContent = `-${payable.toFixed(1)} ₽`;

  const remainEl = document.getElementById("qRecFinalRemain");
  const warnEl = document.getElementById("qRecShortWarn");
  const submitBtn = document.getElementById("btnSubmitQuickRec");
  const isRmb = quickRecPayMethod === "微信" || quickRecPayMethod === "支付宝";
  const rate = getPosCnyToRubRate();
  const rmbAmt = act > 0 ? convertRubToRmb(act, rate) : 0;

  const rmbBox = document.getElementById("quickRecRmbBox");
  if (rmbBox) {
    rmbBox.style.display = isRmb ? "block" : "none";
    if (isRmb) {
      rmbBox.classList.toggle("is-alipay", quickRecPayMethod === "支付宝");
      const titleEl = document.getElementById("quickRecRmbTitle");
      const pillEl = document.getElementById("quickRecRmbRatePill");
      const amtEl = document.getElementById("quickRecRmbAmount");
      const subEl = document.getElementById("quickRecRmbSub");
      if (titleEl) titleEl.textContent = quickRecPayMethod === "支付宝" ? "支付宝人民币充值" : "微信人民币充值";
      if (pillEl) pillEl.textContent = `当前汇率 1 ¥ = ${rate} ₽`;
      if (amtEl) amtEl.textContent = `¥ ${formatPosAmount(rmbAmt)}`;
      if (subEl) subEl.textContent = `实充 ${act.toFixed(0)} ₽ ÷ ${rate}（只抹分不抹角，保留到角）`;
    }
  }

  if (finalRemain < -0.001) {
    remainEl.style.color = "#F87171";
    remainEl.textContent = `${finalRemain.toFixed(1)} ₽（不足）`;
    if (warnEl) {
      warnEl.style.display = "block";
      warnEl.textContent = `⚠️ 充值后共计 ${afterRec.toFixed(1)} ₽，仍不足支付本单 ${payable.toFixed(1)} ₽（还差 ${Math.abs(finalRemain).toFixed(1)} ₽），请调高充值金额或点“正好补齐差额”！`;
    }
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "充值后仍不足支付本单";
    }
  } else {
    remainEl.style.color = "#4ADE80";
    remainEl.textContent = `${Math.max(0, finalRemain).toFixed(1)} ₽`;
    if (warnEl) warnEl.style.display = "none";
    if (submitBtn) {
      submitBtn.disabled = act <= 0 && gift <= 0;
      submitBtn.textContent = isRmb
        ? `确认充值 ¥${formatPosAmount(rmbAmt)} (${act.toFixed(0)} ₽) 并扣除本单 (余 ${Math.max(0, finalRemain).toFixed(1)} ₽)`
        : `确认充值 ${act.toFixed(0)} ₽ 并扣除本单 (余 ${Math.max(0, finalRemain).toFixed(1)} ₽)`;
    }
  }

  // 现金充值找零计算
  if (quickRecPayMethod === "卢布现金" || quickRecPayMethod === "现金") {
    const paidRaw = document.getElementById("quickRecCashPaid").value;
    const chgEl = document.getElementById("quickRecCashChangeText");
    if (chgEl) {
      if (paidRaw === "") {
        chgEl.style.color = "#4ADE80";
        chgEl.textContent = "0.0 ₽";
      } else {
        const paid = Number(paidRaw) || 0;
        if (paid < act) {
          chgEl.style.color = "#F87171";
          chgEl.textContent = `实付不足 (差 ${(act - paid).toFixed(1)} ₽)`;
        } else {
          chgEl.style.color = "#4ADE80";
          chgEl.textContent = `${(paid - act).toFixed(1)} ₽`;
        }
      }
    }
  }
}

// 现场秒充执行（先原子充值入账，再自动扣款出单）
async function submitQuickRecharge() {
  if (!activeMember) return;
  const payable = Number(document.getElementById("posSumPayable").textContent) || 0;
  const origBal = Math.max(0, Number(activeMember.balance || 0));
  const act = Math.max(0, Number(document.getElementById("quickRecActual").value) || 0);
  const gift = Math.max(0, Number(document.getElementById("quickRecGift").value) || 0);
  if (act <= 0 && gift <= 0) return alert("请输入有效充值金额");
  if (origBal + act + gift < payable) {
    return alert("充值后总余额仍不足以支付本单，请调高充值金额！");
  }
  if (quickRecPayMethod === "卢布现金" || quickRecPayMethod === "现金") {
    const cashPaidRaw = document.getElementById("quickRecCashPaid").value;
    if (cashPaidRaw !== "" && Number(cashPaidRaw) < act) {
      return alert(`实付充值现金 (${cashPaidRaw} ₽) 少于本次实收充值金额 (${act} ₽)！`);
    }
  }

  if (navigator.onLine === false) {
    alert("当前处于离线状态，现场秒充需要联网入账，请改用「方案 A 现金/刷卡/СБП」收款！");
    return;
  }

  const btn = document.getElementById("btnSubmitQuickRec");
  if (btn) { btn.disabled = true; btn.textContent = "正在充值并扣款..."; }

  try {
    let newBal = origBal + act + gift;
    if (!requirePosStaffAuth("会员现场充值")) return;
    const isRmbRec = quickRecPayMethod === "微信" || quickRecPayMethod === "支付宝";
    const recFxRate = isRmbRec ? getPosCnyToRubRate() : null;
    const recRmbAmt = isRmbRec && act > 0 ? convertRubToRmb(act, recFxRate) : 0;
    const recPayLabel = isRmbRec ? `${quickRecPayMethod} (¥${formatPosAmount(recRmbAmt)})` : (quickRecPayMethod || "卢布现金");
    const isQuickMemDbg = Boolean(isPosDebugMode) || isPosDebugMember(activeMember);
    const res = await authFetch(`${SUPABASE_URL}/rpc/member_adjust_balance`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_member_id: activeMember.id,
        p_tx_type: "recharge",
        p_amount: act,
        p_gift_amount: gift,
        p_payment_method: quickRecPayMethod,
        p_order_no: "",
        p_note: isRmbRec
          ? `前台结账现场秒充 (${quickRecPayMethod} ¥${formatPosAmount(recRmbAmt)}, 汇率 1¥=${recFxRate}₽)`
          : `前台结账现场秒充 (${quickRecPayMethod})`,
        p_operator_email: (authSession && authSession.email) || "",
        p_is_test: isQuickMemDbg
      })
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok || (result && result.ok === false)) {
      return alert(`秒充失败：${(result && (result.error || result.message)) || res.status}`);
    }
    newBal = Number(result.balance_after ?? newBal);
    activeMember.balance = newBal;
    const cached = cachedMembersList.find(x => x.id === activeMember.id);
    if (cached) {
      cached.balance = newBal;
      localStorage.setItem(POS_STORAGE_KEY_MEMBERS, JSON.stringify(cachedMembersList));
    }
    updateMemberUI();
    closeCheckoutRechargeModal();
    document.getElementById("memberInsufficientBox").style.display = "none";
    checkoutPayMethod = "member";
    showPosToast(`秒充成功！正在打印充值小票并扣除本单 ${payable.toFixed(1)} ₽...`, "success");
    // 先单独打印充值小票并等待出票，再结算打印商品消费小票（商品小票使用会员余额支付，实收 0）
    await printMemberRechargeReceipt({
      member_id: activeMember.id,
      member_name: activeMember.name || "尊享会员",
      member_phone: activeMember.phone || "",
      amount: act,
      gift_amount: gift,
      payment_method: recPayLabel,
      balance_before: origBal,
      balance_after: newBal,
      note: "现场秒充",
      is_test: isQuickMemDbg,
      created_at: new Date().toISOString()
    }).catch(() => {});
    await executeCheckoutOrder();
  } catch (e) {
    if (e.code === "POS_NOT_AUTHENTICATED" || e.code === "POS_SESSION_EXPIRED") {
      openPosLoginModal(false);
      alert("请先登录收银员账号后再执行现场充值！");
    } else {
      alert("秒充网络异常，请重试");
    }
  } finally {
    updateQuickRechargePreview();
  }
}

let posConfirmWaitCtx = null; // { requestId, memberId, memberName, amount, orderNo, expiresAt, pollTimer, tickTimer, resolve }

function cleanupPosMemberConfirmWait() {
  if (posConfirmWaitCtx) {
    if (posConfirmWaitCtx.pollTimer) clearInterval(posConfirmWaitCtx.pollTimer);
    if (posConfirmWaitCtx.tickTimer) clearInterval(posConfirmWaitCtx.tickTimer);
  }
  const modal = document.getElementById("posMemberConfirmModal");
  if (modal) modal.classList.remove("open");
}

function finishPosMemberConfirmWait(result) {
  const ctx = posConfirmWaitCtx;
  cleanupPosMemberConfirmWait();
  posConfirmWaitCtx = null;
  if (ctx && typeof ctx.resolve === "function") {
    ctx.resolve(result);
  }
}

function updatePosMcwCountdown() {
  const el = document.getElementById("posMcwCountdown");
  if (!el || !posConfirmWaitCtx) return;
  const remainSec = Math.max(0, Math.ceil((new Date(posConfirmWaitCtx.expiresAt).getTime() - Date.now()) / 1000));
  const mm = String(Math.floor(remainSec / 60)).padStart(2, "0");
  const ss = String(remainSec % 60).padStart(2, "0");
  el.textContent = `剩余有效期：${mm}:${ss}`;
}

async function pollPosMemberConfirmStatus() {
  if (!posConfirmWaitCtx) return;
  const reqId = posConfirmWaitCtx.requestId;
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/staff_get_deduct_request_status`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_request_id: reqId })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) return;
    if (!posConfirmWaitCtx || posConfirmWaitCtx.requestId !== reqId) return;

    if (data.status === "confirmed") {
      finishPosMemberConfirmWait({ ok: true, balance_after: data.balance_after });
    } else if (data.status === "rejected") {
      alert("❌ 顾客已拒绝本次扣款，余额未扣除。");
      finishPosMemberConfirmWait({ ok: false });
    } else if (data.status === "expired") {
      alert("⌛ 等待顾客确认超时（3分钟），本次扣款已自动取消。");
      finishPosMemberConfirmWait({ ok: false });
    } else if (data.status === "cancelled") {
      finishPosMemberConfirmWait({ ok: false });
    }
  } catch (e) {}
}

async function cancelPosMemberConfirmWait() {
  if (!posConfirmWaitCtx) {
    cleanupPosMemberConfirmWait();
    return;
  }
  const reqId = posConfirmWaitCtx.requestId;
  finishPosMemberConfirmWait({ ok: false });
  if (reqId) {
    await authFetch(`${SUPABASE_URL}/rpc/staff_cancel_deduct_request`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_request_id: reqId })
    }).catch(() => {});
  }
}

async function ownerForceDeductInPos() {
  if (!posConfirmWaitCtx) return;
  const { memberId, memberName, amount, orderNo } = posConfirmWaitCtx;
  const reason = prompt(`【店主紧急强制扣款】\n将为「${memberName}」强制扣除 ${amount} ₽（顾客流水将标红显示“店主强制扣款”）。\n\n请填写强制扣款原因（必填）：`);
  if (reason === null) return;
  const trimmed = reason.trim();
  if (!trimmed) {
    return alert("必须填写强制扣款原因！");
  }
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/staff_create_deduct_request`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_member_id: memberId,
        p_amount: amount,
        p_order_no: orderNo || "",
        p_note: trimmed,
        p_payment_method: "会员余额",
        p_owner_override: true
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      alert(`强制扣款失败：${data.error || data.message || res.status}`);
      return;
    }
    finishPosMemberConfirmWait({ ok: true, balance_after: data.balance_after });
  } catch (e) {
    alert("网络异常，强制扣款失败");
  }
}

function waitForPosMemberConfirm(reqData, memberId, amount, orderNo) {
  return new Promise(resolve => {
    cleanupPosMemberConfirmWait();
    posConfirmWaitCtx = {
      requestId: reqData.request_id,
      memberId,
      memberName: reqData.member_name || (activeMember ? activeMember.name : `#${memberId}`),
      amount,
      orderNo: orderNo || "",
      expiresAt: reqData.expires_at,
      pollTimer: setInterval(pollPosMemberConfirmStatus, 2000),
      tickTimer: setInterval(updatePosMcwCountdown, 1000),
      resolve
    };
    const sumEl = document.getElementById("posMcwSummary");
    if (sumEl) {
      sumEl.innerHTML = `会员：<b>${escHtml(posConfirmWaitCtx.memberName)}</b><br/>本次扣款：<b style="font-size:20px;color:#B91C1C;">${amount} ₽</b>`;
    }
    const hintEl = document.getElementById("posMcwHint");
    if (hintEl) {
      hintEl.textContent = "请提示顾客打开点餐页顶部【会员】点击【确认扣款】";
    }
    const forceBtn = document.getElementById("btnPosMcwOwnerForce");
    if (forceBtn) {
      forceBtn.style.display = reqData.is_owner ? "inline-flex" : "none";
    }
    updatePosMcwCountdown();
    document.getElementById("posMemberConfirmModal")?.classList.add("open");
  });
}

async function callMemberDeductRPC(memberId, amount, orderNo) {
  if (!requirePosCapability("members_lookup_consume", "会员消费扣款")) return false;
  if (isPosEffectivelyOffline()) {
    alert("当前处于离线状态，会员卡余额扣款必须联网实时核销以防超扣/双花。\n请改用「现金 / 刷卡 / 转账 / 微信 / 支付宝」结账（仍可享会员折扣）。");
    return false;
  }
  if (isPosOfflineAuthSession()) {
    alert("当前为离线登录会话，会员卡余额扣款需要先联网验证身份。\n请点击右上角收银员重新输入密码验证，或改用现付/刷卡/转账结账（仍可享会员折扣）。");
    openPosLoginModal(false);
    return false;
  }
  try {
    let data = {};
    if (isPosStaffLoggedIn()) {
      const res = await authFetch(`${SUPABASE_URL}/rpc/staff_create_deduct_request`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({
          p_member_id: memberId,
          p_amount: amount,
          p_order_no: orderNo,
          p_note: "POS前台点单结算扣款",
          p_payment_method: "会员余额",
          p_owner_override: false
        })
      });
      if (res.status === 404) {
        alert("会员服务暂不可用，请稍后重试");
        return false;
      }
      data = await res.json().catch(() => ({}));
      if (!res.ok || !data || data.ok === false) {
        alert(`会员扣款失败：${(data && (data.error || data.message)) || "余额不足或账号无扣款权限"}`);
        return false;
      }
      if (data.status === "pending") {
        const waitRes = await waitForPosMemberConfirm(data, memberId, amount, orderNo);
        if (!waitRes || !waitRes.ok) return false;
        data.balance_after = waitRes.balance_after;
      } else if (data.status !== "completed") {
        alert(`会员扣款状态异常（${data.status || "unknown"}），为防止未确认扣款已中止。`);
        return false;
      }
    } else {
      requirePosStaffAuth("会员卡消费扣款");
      return false;
    }

    const newBal = Number(data.balance_after ?? (Number(activeMember.balance || 0) - amount));
    activeMember.balance = newBal;
    const cached = cachedMembersList.find(x => x.id === memberId);
    if (cached) {
      cached.balance = newBal;
      localStorage.setItem(POS_STORAGE_KEY_MEMBERS, JSON.stringify(cachedMembersList));
    }
    updateMemberUI();
    return true;
  } catch (e) {
    if (e.code === "POS_NOT_AUTHENTICATED" || e.code === "POS_SESSION_EXPIRED") {
      openPosLoginModal(false);
      alert("请先登录收银员账号后再执行会员卡扣款！");
    } else {
      alert("会员扣款请求异常，请检查网络连接（会员余额扣款必须在线原子核销）");
    }
    return false;
  }
}

function buildRecheckoutPaymentRecord(st, finalPayable) {
  const fxRate = st.fxRate || getPosCnyToRubRate();
  const paidNonMemLegs = (recheckoutState.origLegs || []).filter(l => l.kind !== "member" && l.status === "paid");

  // 情况 1：原单没有已收款的非会员支付腿（例如原单纯会员或原单均未收款），按全新单方式构建
  if (paidNonMemLegs.length === 0) {
    if (st.newMemDeduct > 0 && st.newNonMemPayable <= 0.009) {
      return {
        finalPayMethodStr: "会员卡余额",
        payCurrency: "RUB",
        paidAmountCny: null,
        appliedFxRate: null
      };
    }
    if (st.newMemDeduct > 0) {
      const subCh = st.activeCollectChannel || "cash";
      const subMeta = POS_PAY_METHOD_META[subCh] || { label: "卢布现金" };
      if (isPosRmbMethod(subCh)) {
        const cny = convertRubToRmb(st.newNonMemPayable, fxRate);
        return {
          finalPayMethodStr: `组合支付 (会员卡余额 ${formatPosAmount(st.newMemDeduct)} ₽ + ${subMeta.label} ${formatPosAmount(cny)} ¥)`,
          payCurrency: "CNY",
          paidAmountCny: cny,
          appliedFxRate: fxRate
        };
      }
      return {
        finalPayMethodStr: `组合支付 (会员卡余额 ${formatPosAmount(st.newMemDeduct)} ₽ + ${subMeta.label} ${formatPosAmount(st.newNonMemPayable)} ₽)`,
        payCurrency: "RUB",
        paidAmountCny: null,
        appliedFxRate: null
      };
    }
    const ch = st.activeCollectChannel || "cash";
    const meta = POS_PAY_METHOD_META[ch] || { label: "卢布现金" };
    if (isPosRmbMethod(ch)) {
      const cny = convertRubToRmb(finalPayable, fxRate);
      return {
        finalPayMethodStr: meta.label,
        payCurrency: "CNY",
        paidAmountCny: cny,
        appliedFxRate: fxRate
      };
    }
    return {
      finalPayMethodStr: meta.label,
      payCurrency: "RUB",
      paidAmountCny: null,
      appliedFxRate: null
    };
  }

  // 情况 2：原单存在已收款的非会员腿，组合记录“原已收腿 + 本次补收/退还腿 + 新会员腿”以保证跨渠道财务完全对账
  const legs = [];
  if (st.newMemDeduct > 0) {
    legs.push({ channel: "member", label: "会员卡余额", amt: st.newMemDeduct, unit: "₽", isCny: false });
  }
  for (const l of paidNonMemLegs) {
    legs.push({
      channel: l.channel,
      label: l.label,
      amt: Number(l.amountOrig || 0),
      unit: l.currency === "CNY" ? "¥" : "₽",
      isCny: l.currency === "CNY"
    });
  }
  if (st.mode === "collect" && st.absDiffRub > 0.009) {
    const ch = st.activeCollectChannel || "cash";
    const meta = POS_PAY_METHOD_META[ch] || { label: "卢布现金" };
    if (isPosRmbMethod(ch)) {
      legs.push({ channel: ch, label: meta.label, amt: st.absDiffCny, unit: "¥", isCny: true });
    } else {
      legs.push({ channel: ch, label: meta.label, amt: st.absDiffRub, unit: "₽", isCny: false });
    }
  } else if (st.mode === "refund" && st.absDiffRub > 0.009) {
    const ch = st.refundChannel || "cash";
    const meta = POS_PAY_METHOD_META[ch] || { label: "卢布现金" };
    if (isPosRmbMethod(ch)) {
      legs.push({ channel: ch, label: `${meta.label}退`, amt: -st.absDiffCny, unit: "¥", isCny: true });
    } else {
      legs.push({ channel: ch, label: `${meta.label}退`, amt: -st.absDiffRub, unit: "₽", isCny: false });
    }
  }

  // 若所有腿属于同一单一渠道（如全现金收+全现金退，或全微信收+全微信退），简化为单一渠道
  const distinctChannels = Array.from(new Set(legs.map(l => l.channel)));
  if (distinctChannels.length === 1) {
    const onlyCh = distinctChannels[0];
    if (onlyCh === "member") {
      return { finalPayMethodStr: "会员卡余额", payCurrency: "RUB", paidAmountCny: null, appliedFxRate: null };
    }
    const meta = POS_PAY_METHOD_META[onlyCh] || { label: legs[0].label };
    if (isPosRmbMethod(onlyCh)) {
      const netCny = Number(legs.reduce((s, l) => s + Number(l.amt || 0), 0).toFixed(2));
      return {
        finalPayMethodStr: meta.label,
        payCurrency: "CNY",
        paidAmountCny: netCny > 0 ? netCny : convertRubToRmb(finalPayable, fxRate),
        appliedFxRate: fxRate
      };
    }
    return { finalPayMethodStr: meta.label, payCurrency: "RUB", paidAmountCny: null, appliedFxRate: null };
  }

  const cnyLegsSum = Number(legs.filter(l => l.isCny).reduce((s, l) => s + Number(l.amt || 0), 0).toFixed(2));
  const hasCny = legs.some(l => l.isCny);
  const partsStr = legs.map(l => `${l.label} ${formatPosAmount(l.amt)} ${l.unit}`).join(" + ");
  return {
    finalPayMethodStr: `组合支付 (${partsStr})`,
    payCurrency: hasCny ? "CNY" : "RUB",
    paidAmountCny: hasCny && cnyLegsSum > 0 ? cnyLegsSum : null,
    appliedFxRate: hasCny ? fxRate : null
  };
}

// 真正执行结账出单（纯离线方式 0 毫秒本地 IndexedDB 落盘；会员扣款先走在线 RPC 原子防双花；反结账走 v2 原子事务）
async function executeCheckoutOrder() {
  if (isCheckingOut || !currentCart.length) return;
  if (!Number.isInteger(currentOrderDinersCount) || currentOrderDinersCount < 0 || currentOrderDinersCount > 30) {
    openPosDinersModal(true);
    return;
  }
  const { subtotal, discountAmt, pkgFee, finalPayable } = computeCartTotals();
  const table = getCurrentTableOrModeLabel();
  const isRecheckout = Boolean(recheckoutState && recheckoutState.originalOrder);
  const origOrder = isRecheckout ? recheckoutState.originalOrder : null;
  const rcSt = isRecheckout ? computeRecheckoutSettlement() : null;

  if (isRecheckout && rcSt) {
    if (checkoutPayMethod === "member" && activeMember && rcSt.effMemBal < finalPayable) {
      openSplitCheckoutModal();
      return;
    }
    if (!rcSt.canSubmit) {
      alert(rcSt.blockReason || "请先完成原单核验与分笔收款确认后再提交反结账。");
      return;
    }
    // 现金找零校验：仅针对需补收的净差额 NetDiff
    if (rcSt.mode === "collect") {
      if (checkoutPayMethod === "cash") {
        const paidRaw = document.getElementById("cashPaidInput").value;
        if (paidRaw !== "" && Number(paidRaw) < rcSt.absDiffRub) {
          alert(`实付现金额度 (${paidRaw} ₽) 少于反结账需补收金额 (${rcSt.absDiffRub.toFixed(1)} ₽)！`);
          return;
        }
      }
      if (checkoutPayMethod === "split" && splitSubMethod === "cash") {
        const paidRaw = document.getElementById("splitCashPaidInput").value;
        if (paidRaw !== "" && Number(paidRaw) < rcSt.absDiffRub) {
          alert(`补交的实付现金 (${paidRaw} ₽) 少于反结账需补收金额 (${rcSt.absDiffRub.toFixed(1)} ₽)！`);
          return;
        }
      }
    }
  } else {
    if (checkoutPayMethod === "cash") {
      const paidRaw = document.getElementById("cashPaidInput").value;
      if (paidRaw !== "" && Number(paidRaw) < finalPayable) {
        alert(`实付现金额度 (${paidRaw} ₽) 少于应收金额 (${finalPayable.toFixed(1)} ₽)！`);
        return;
      }
    }
    if (checkoutPayMethod === "split" && splitSubMethod === "cash") {
      const needCash = getSplitRemainAmount();
      const paidRaw = document.getElementById("splitCashPaidInput").value;
      if (paidRaw !== "" && Number(paidRaw) < needCash) {
        alert(`补交的实付现金 (${paidRaw} ₽) 少于需补金额 (${needCash.toFixed(1)} ₽)！`);
        return;
      }
    }
  }

  isCheckingOut = true;
  const confirmBtn = document.getElementById("btnExecuteCheckout");
  const splitConfirmBtn = document.getElementById("btnConfirmSplitCheckout");
  if (confirmBtn) confirmBtn.disabled = true;
  if (splitConfirmBtn) splitConfirmBtn.disabled = true;

  try {
    const isSyncedRecheckout = Boolean(isRecheckout && origOrder && origOrder.synced);
    if (isSyncedRecheckout) {
      if (isPosEffectivelyOffline()) {
        alert("该订单已上传至云端，反结账修改需要联网同步更新云端记录，请恢复网络后再试。");
        return;
      }
      if (isPosOfflineAuthSession()) {
        alert("当前为离线登录会话，修改已上云订单请先点击右上角收银员重新联网验证。");
        openPosLoginModal(false);
        return;
      }
    }

    const allocOrderNo = () => (isRecheckout && origOrder ? origOrder.order_no : allocateNextOrderNo());
    let orderNo = allocOrderNo();
    let finalPayMethodStr = checkoutPayMethod;
    let memberDeductedAmt = 0;
    let memberDeductOfflineFlag = false;
    let payCurrency = "RUB";
    let paidAmountCny = null;
    let appliedFxRate = null;
    let updatedMemberBalanceAfter = activeMember ? getEffectiveMemberBalanceForCheckout() : null;
    let recheckoutSettlementSummary = "";
    let recheckoutItemDiff = null;
    const isOfflineCheckoutMode = isPosEffectivelyOffline() || isPosOfflineAuthSession();

    if (isRecheckout && rcSt) {
      // 反结账 v2：根据双轨核算构建支付方式与财务字段
      memberDeductedAmt = rcSt.newMemDeduct;
      const payRec = buildRecheckoutPaymentRecord(rcSt, finalPayable);
      finalPayMethodStr = payRec.finalPayMethodStr;
      payCurrency = payRec.payCurrency;
      paidAmountCny = payRec.paidAmountCny;
      appliedFxRate = payRec.appliedFxRate;

      const isOrigUnsyncedOfflineMem = Boolean(
        origOrder && !origOrder.synced && origOrder.member_deduct_offline && !origOrder.member_deduct_synced
      );
      const needsMemberCloudSettlement = Boolean(
        !isOrigUnsyncedOfflineMem &&
        ((rcSt.hasOrigMem && rcSt.origMemVerifiedPaid > 0) || memberDeductedAmt > 0)
      );

      // 构建反结账结算摘要（供审计 note 与小票打印使用）
      const deltaDesc = rcSt.mode === "collect"
        ? `补收${(POS_PAY_METHOD_META[rcSt.activeCollectChannel] || { label: "现金" }).label} ${formatPosAmount(rcSt.absDiffRub)}₽${isPosRmbMethod(rcSt.activeCollectChannel) ? `(¥${formatPosAmount(rcSt.absDiffCny)})` : ""}`
        : (rcSt.mode === "refund"
          ? `退还${(POS_PAY_METHOD_META[rcSt.refundChannel] || { label: "现金" }).label} ${formatPosAmount(rcSt.absDiffRub)}₽${isPosRmbMethod(rcSt.refundChannel) ? `(¥${formatPosAmount(rcSt.absDiffCny)})` : ""}`
          : "差额已平 0₽");
      recheckoutSettlementSummary = `原${formatPosAmount(rcSt.origTotal)}₽→新${formatPosAmount(finalPayable)}₽ | 原已收非会员${formatPosAmount(rcSt.origNonMemPaid)}₽ | ${deltaDesc}`;
      recheckoutItemDiff = computeRecheckoutItemDiff(recheckoutState.origItems || origOrder.items || [], currentCart);

      if (isOrigUnsyncedOfflineMem) {
        // 原单是尚未上云核销的离线扣卡单：先移除旧本地待扣记录，再按当前在线/离线状态处理新扣款
        if (memberDeductedAmt > 0) {
          if (!requirePosCapability("members_lookup_consume", "会员反结账结算")) return;
          if (isOfflineCheckoutMode) {
            const elig = canMemberDeductOffline(activeMember);
            if (!elig.ok) {
              alert(elig.reason);
              return;
            }
            const availBefore = getMemberLocalAvailableBalance(activeMember, orderNo);
            removeOfflineMemberDeductByOrderNo(orderNo);
            recordOfflineMemberDeduct({
              order_no: orderNo,
              member_id: activeMember.id,
              member_name: activeMember.name,
              amount: memberDeductedAmt,
              payment_method: finalPayMethodStr,
              is_test: Boolean(origOrder.is_test) || isPosDebugMember(activeMember),
              created_at: origOrder.created_at
            });
            memberDeductOfflineFlag = true;
            updatedMemberBalanceAfter = Number((availBefore - memberDeductedAmt).toFixed(2));
          } else {
            removeOfflineMemberDeductByOrderNo(orderNo);
            const ok = await callMemberDeductRPC(activeMember.id, memberDeductedAmt, orderNo);
            if (!ok) {
              // 恢复旧离线扣款记录避免丢账
              if (Number(origOrder.member_deduct_amount || 0) > 0 && origOrder.member_id) {
                recordOfflineMemberDeduct({
                  order_no: orderNo,
                  member_id: origOrder.member_id,
                  member_name: origOrder.member_name,
                  amount: origOrder.member_deduct_amount,
                  payment_method: origOrder.payment_method,
                  is_test: Boolean(origOrder.is_test),
                  created_at: origOrder.created_at
                });
              }
              return;
            }
            updatedMemberBalanceAfter = activeMember ? Number(activeMember.balance || 0) : null;
          }
        } else {
          removeOfflineMemberDeductByOrderNo(orderNo);
        }
      } else if (needsMemberCloudSettlement) {
        if (!requirePosCapability("members_lookup_consume", "会员反结账结算")) return;
        if (isOfflineCheckoutMode) {
          alert("原单已涉及云端会员实扣或本次需云端结算，请恢复网络并使用在线账号后再反结账。");
          return;
        }
        // 若是未上云本地单且涉及会员余额变动，先在云端单事务内原子完成“退原会员 + 扣新会员”
        if (!isSyncedRecheckout) {
          const memRes = await authFetch(`${SUPABASE_URL}/rpc/pos_recheckout_settle_member_only`, {
            method: "POST",
            headers: HEADERS,
            body: JSON.stringify({
              p_order_no: orderNo,
              p_orig_member_id: rcSt.origMemberId || null,
              p_new_member_id: activeMember ? Number(activeMember.id) : null,
              p_new_deduct_amount: memberDeductedAmt,
              p_reason: `POS反结账(${getCurrentCashierDisplayName()})`
            }),
            timeoutMs: 12000
          });
          const memData = await memRes.json().catch(() => ({}));
          if (!memRes.ok || !memData || memData.ok === false) {
            const errMsg = (memData && (memData.message || memData.error)) || `HTTP ${memRes.status}`;
            alert(`反结账会员原子结算失败（已回滚）：${errMsg}`);
            return;
          }
          if (memData.new_member_balance !== null && memData.new_member_balance !== undefined) {
            updatedMemberBalanceAfter = Number(memData.new_member_balance);
            if (activeMember) activeMember.balance = updatedMemberBalanceAfter;
          }
          await refreshMembersCache(false);
        }
      }
    } else if (checkoutPayMethod === "member") {
      const effBalNow = getEffectiveMemberBalanceForCheckout();
      if (!activeMember || effBalNow < finalPayable) {
        openSplitCheckoutModal();
        return;
      }
      if (!requirePosCapability("members_lookup_consume", "会员消费扣款")) return;
      if (isOfflineCheckoutMode) {
        const elig = canMemberDeductOffline(activeMember);
        if (!elig.ok) {
          alert(elig.reason);
          return;
        }
        recordOfflineMemberDeduct({
          order_no: orderNo,
          member_id: activeMember.id,
          member_name: activeMember.name,
          amount: finalPayable,
          payment_method: "会员余额(离线补扣)",
          is_test: Boolean(isPosDebugMode) || isPosDebugMember(activeMember),
          created_at: new Date().toISOString()
        });
        memberDeductedAmt = finalPayable;
        memberDeductOfflineFlag = true;
        updatedMemberBalanceAfter = Number((effBalNow - finalPayable).toFixed(2));
        finalPayMethodStr = "会员卡余额";
      } else {
        const ok = await callMemberDeductRPC(activeMember.id, finalPayable, orderNo);
        if (!ok) return;
        memberDeductedAmt = finalPayable;
        updatedMemberBalanceAfter = activeMember ? Number(activeMember.balance || 0) : null;
        finalPayMethodStr = "会员卡余额";
      }
    } else if (checkoutPayMethod === "split") {
      if (!activeMember) {
        alert("请先绑定会员再使用组合支付");
        return;
      }
      const effBalNow = getEffectiveMemberBalanceForCheckout();
      const memberDeductAmt = Math.min(finalPayable, Math.max(0, effBalNow));
      const subMethodLabel = (POS_PAY_METHOD_META[splitSubMethod] || { label: "卢布转账" }).label;
      const diff = Math.max(0, Number((finalPayable - memberDeductAmt).toFixed(2)));

      if (memberDeductAmt > 0) {
        if (!requirePosCapability("members_lookup_consume", "会员消费扣款")) return;
        if (isOfflineCheckoutMode) {
          const elig = canMemberDeductOffline(activeMember);
          if (!elig.ok) {
            alert(elig.reason);
            return;
          }
          recordOfflineMemberDeduct({
            order_no: orderNo,
            member_id: activeMember.id,
            member_name: activeMember.name,
            amount: memberDeductAmt,
            payment_method: "组合支付-会员余额(离线补扣)",
            is_test: Boolean(isPosDebugMode) || isPosDebugMember(activeMember),
            created_at: new Date().toISOString()
          });
          memberDeductedAmt = memberDeductAmt;
          memberDeductOfflineFlag = true;
          updatedMemberBalanceAfter = Number((effBalNow - memberDeductAmt).toFixed(2));
        } else {
          const ok = await callMemberDeductRPC(activeMember.id, memberDeductAmt, orderNo);
          if (!ok) return;
          memberDeductedAmt = memberDeductAmt;
          updatedMemberBalanceAfter = activeMember ? Number(activeMember.balance || 0) : null;
        }
      }
      if (isPosRmbMethod(splitSubMethod)) {
        appliedFxRate = getPosCnyToRubRate();
        paidAmountCny = convertRubToRmb(diff, appliedFxRate);
        payCurrency = "CNY";
        finalPayMethodStr = `组合支付 (会员卡余额 ${formatPosAmount(memberDeductAmt)} ₽ + ${subMethodLabel} ${formatPosAmount(paidAmountCny)} ¥)`;
      } else {
        finalPayMethodStr = `组合支付 (会员卡余额 ${formatPosAmount(memberDeductAmt)} ₽ + ${subMethodLabel} ${formatPosAmount(diff)} ₽)`;
      }
    } else {
      if (POS_PAY_METHOD_META[checkoutPayMethod]) {
        finalPayMethodStr = POS_PAY_METHOD_META[checkoutPayMethod].label;
        if (isPosRmbMethod(checkoutPayMethod)) {
          appliedFxRate = getPosCnyToRubRate();
          paidAmountCny = convertRubToRmb(finalPayable, appliedFxRate);
          payCurrency = "CNY";
        }
      } else {
        finalPayMethodStr = "卢布转账";
      }
    }

    // 构造与后台 orders / v8 统计分析完全兼容的结构化数组
    const itemsArr = currentCart.map(c => {
      const enriched = resolvePosItemWithMenuCategory(c);
      return {
        id: c.dish_id,
        name_zh: c.name_zh,
        name: c.name_ru,
        category_zh: enriched.category_zh || "",
        category: enriched.category || "",
        price: c.price,
        qty: c.qty,
        spice: c.remark || ""
      };
    });
    if (pkgFee > 0) {
      itemsArr.push({
        id: 0,
        name: "Упаковка (самовывоз / доставка)",
        name_zh: "打包费",
        price: pkgFee,
        qty: 1,
        spice: "",
        is_fee: true
      });
    }

    const spiceSummary = Array.from(new Set(currentCart.map(c => c.remark).filter(Boolean))).join(" / ");

    const orderRecord = {
      order_no: orderNo,
      table_num: table,
      dining_mode: currentDiningMode === "外卖" ? "takeaway" : "dinein",
      diners_count: Number.isInteger(currentOrderDinersCount) ? currentOrderDinersCount : null,
      spice: spiceSummary,
      items: itemsArr,
      dish_summary: currentCart.map(c => `${c.name_zh}x${c.qty}`).join("、"),
      items_subtotal: subtotal,
      packaging_fee: pkgFee,
      discount_amount: discountAmt,
      total_price: finalPayable,
      payment_method: finalPayMethodStr,
      pay_currency: payCurrency,
      paid_amount_cny: paidAmountCny,
      fx_rate: appliedFxRate,
      member_id: activeMember ? activeMember.id : null,
      member_name: activeMember ? activeMember.name : "",
      customer_phone: activeMember ? (activeMember.phone || "") : "",
      member_deduct_amount: memberDeductedAmt,
      member_deduct_offline: Boolean(memberDeductOfflineFlag),
      member_deduct_synced: memberDeductOfflineFlag ? false : true,
      member_balance_after: updatedMemberBalanceAfter,
      note: memberDeductOfflineFlag ? "[离线扣卡·待联网核销]" : "",
      is_test: (isRecheckout && origOrder ? Boolean(origOrder.is_test) : Boolean(isPosDebugMode)) || isPosDebugMember(activeMember),
      is_paid: true,
      status: "done",
      created_at: isRecheckout && origOrder ? origOrder.created_at : new Date().toISOString(),
      synced: isSyncedRecheckout ? true : false,
      ...(isRecheckout ? {
        recheckout_count: Number((origOrder && origOrder.recheckout_count) || 0) + 1,
        is_recheckout: true,
        last_recheckout_at: new Date().toISOString(),
        last_recheckout_by: getCurrentCashierDisplayName(),
        prev_total_price: Number((origOrder && origOrder.total_price) || 0),
        recheckout_item_diff: recheckoutItemDiff,
        recheckout_settlement_summary: recheckoutSettlementSummary
      } : {})
    };

    if (isSyncedRecheckout) {
      const cloudNote = `${orderRecord.payment_method || ""}${orderRecord.pay_currency === "CNY" && Number(orderRecord.paid_amount_cny || 0) > 0 ? ` ¥${formatPosAmount(orderRecord.paid_amount_cny)} (汇率1¥=${orderRecord.fx_rate || getPosCnyToRubRate()}₽)` : ""}${orderRecord.member_name ? ` · 会员:${orderRecord.member_name}` : ""} · [反结账:${getCurrentCashierDisplayName()} | ${recheckoutSettlementSummary}]`.trim();
      const cloudPayload = {
        order_no: orderRecord.order_no,
        table_num: orderRecord.table_num,
        dining_mode: orderRecord.dining_mode,
        diners_count: orderRecord.diners_count,
        spice: orderRecord.spice || "",
        nickname: orderRecord.member_name ? `POS · ${orderRecord.member_name}` : "POS前台",
        items: orderRecord.items,
        items_subtotal: orderRecord.items_subtotal,
        packaging_fee: orderRecord.packaging_fee,
        discount_amount: orderRecord.discount_amount,
        total_price: orderRecord.total_price,
        payment_method: orderRecord.payment_method,
        pay_currency: orderRecord.pay_currency,
        paid_amount_cny: orderRecord.paid_amount_cny,
        fx_rate: orderRecord.fx_rate,
        member_id: orderRecord.member_id,
        orig_member_id: rcSt ? rcSt.origMemberId : null,
        refund_orig_member: Boolean(rcSt && rcSt.hasOrigMem && rcSt.origMemVerifiedPaid > 0),
        new_member_deduct_amount: memberDeductedAmt,
        note: cloudNote
      };
      const upRes = await authFetch(`${SUPABASE_URL}/rpc/pos_recheckout_update_order`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({ p_order: cloudPayload }),
        timeoutMs: 12000
      });
      const upData = await upRes.json().catch(() => ({}));
      if (!upRes.ok || (upData && upData.ok === false)) {
        const errMsg = (upData && (upData.message || upData.error)) || `HTTP ${upRes.status}`;
        alert(`云端反结账更新失败（已回滚）：${errMsg}\n\n请检查网络连接后重试。`);
        return;
      }
      orderRecord.synced_at = new Date().toISOString();
      if (upData && upData.new_member_balance !== null && upData.new_member_balance !== undefined) {
        orderRecord.member_balance_after = Number(upData.new_member_balance);
        if (activeMember) activeMember.balance = Number(upData.new_member_balance);
      }
      if ((upData && Number(upData.refunded_member_amount || 0) > 0) || (upData && Number(upData.deducted_member_amount || 0) > 0)) {
        await refreshMembersCache(false);
      }
    }

    // 极速落盘本地 IndexedDB（若会员已扣款但落盘异常，保留紧急备份并提示核对）
    try {
      await idbSaveOrder(orderRecord);
    } catch (saveErr) {
      try {
        localStorage.setItem(`ymg_pos_emergency_${orderNo}`, JSON.stringify(orderRecord));
      } catch (e2) {}
      if (memberDeductedAmt > 0) {
        alert(`⚠️ 会员余额已实扣 ${memberDeductedAmt} ₽，但本地订单保存异常：${(saveErr && saveErr.message) || "存储失败"}。\n请记录单号 [${orderNo}] 并稍后重试/联系店主核对！`);
      }
      throw saveErr;
    }

    // 读取真实待上传数，避免并发下覆盖计数值
    const remainAfterSave = await idbGetPendingOrders().catch(() => null);
    posSyncState.pending_count = Array.isArray(remainAfterSave)
      ? remainAfterSave.length
      : (posSyncState.pending_count + 1);
    posSyncState.has_pending_orders = posSyncState.pending_count > 0;
    posSyncState.today_date = getLocalTodayDateStr();
    saveSyncState();

    const skipKitchenPrint = Boolean(isRecheckout && document.getElementById("chkSkipKitchenPrint")?.checked);
    closeCheckoutModal();
    const actualCollectedRub = Math.max(0, Number((finalPayable - memberDeductedAmt).toFixed(2)));
    const toastAmtText = isRecheckout
      ? `${recheckoutSettlementSummary}${skipKitchenPrint ? "（已跳过重打后厨小票）" : ""}`
      : ((payCurrency === "CNY" && paidAmountCny !== null && checkoutPayMethod !== "split")
        ? `实收 ¥${formatPosAmount(paidAmountCny)} (${finalPayMethodStr} · 汇率 1¥=${appliedFxRate}₽)`
        : (memberDeductedAmt > 0
            ? `${memberDeductOfflineFlag ? "离线扣卡(待联网核销)" : "会员账户支付"} ${formatPosAmount(memberDeductedAmt)} ₽ · 实收 ${actualCollectedRub.toFixed(1)} ₽`
            : `实收 ${actualCollectedRub.toFixed(1)} ₽ (${finalPayMethodStr})`));
    showPosToast(
      isRecheckout ? `反结账成功 [${orderNo}] ${toastAmtText}` : `出单成功 [${orderNo}] ${toastAmtText}`,
      "success",
      4500
    );

    // 异步非阻塞调用飞鹅云打印机出票（反结账勾选“不重打后厨小票”时跳过）
    if (!skipKitchenPrint) {
      autoPrintPosOrder(orderRecord);
    }

    recheckoutState = null;
    const rcBanner = document.getElementById("posRecheckoutBanner");
    if (rcBanner) rcBanner.style.display = "none";
    currentCart = [];
    currentSelectedCartIdx = -1;
    activeMember = null;
    currentOrderDinersCount = null;
    updateMemberUI();
    renderCart();
    updateNextOrderPreview();
  } finally {
    isCheckingOut = false;
    if (confirmBtn) confirmBtn.disabled = false;
    if (splitConfirmBtn) splitConfirmBtn.disabled = false;
  }
}

function getPosAutoSyncIntervalLabel(mins = posAutoSyncIntervalMin) {
  const m = Number(mins) || 60;
  if (m < 60) return `每 ${m} 分钟`;
  const hrs = m / 60;
  return Number.isInteger(hrs) ? `每 ${hrs} 小时` : `每 ${m} 分钟`;
}

function getPosAutoSyncTimeLabel() {
  return getPosAutoSyncIntervalLabel(posAutoSyncIntervalMin);
}

function updateAutoSyncTimeTipUI() {
  const txtEl = document.getElementById("posAutoSyncTipText");
  const offlineDeductCnt = typeof getPendingOfflineMemberDeductsCount === "function" ? getPendingOfflineMemberDeductsCount() : 0;
  const totalNeedSync = Number(posSyncState.pending_count || 0) + offlineDeductCnt;
  if (txtEl) {
    if (posSyncState.sync_deferred && totalNeedSync > 0) {
      txtEl.textContent = `网络不佳已延缓 · 待补传(${totalNeedSync})`;
    } else {
      txtEl.textContent = `${getPosAutoSyncIntervalLabel()}自动上云`;
    }
  }
  refreshPosCloudSyncCompositeUI();
}

function highlightAutoSyncIntervalPresets(activeMin) {
  document.querySelectorAll("#autoSyncIntervalPresets [data-sync-min]").forEach(btn => {
    const val = Number(btn.dataset.syncMin);
    const isAct = val === Number(activeMin);
    btn.style.background = isAct ? "#C86D14" : "";
    btn.style.color = isAct ? "#FFFFFF" : "";
    btn.style.borderColor = isAct ? "#C86D14" : "";
  });
}

function selectAutoSyncIntervalPreset(mins) {
  const iv = Math.floor(Number(mins) || 60);
  if (![30, 60, 120, 180].includes(iv)) return;
  posAutoSyncPickerMin = iv;
  highlightAutoSyncIntervalPresets(iv);
  const curLbl = document.getElementById("autoSyncIntervalCurrentLabel");
  if (curLbl) curLbl.textContent = `${getPosAutoSyncIntervalLabel(iv)}自动批量上云`;
}

function openAutoSyncTimeModal() {
  posAutoSyncPickerMin = posAutoSyncIntervalMin || 60;
  const curLbl = document.getElementById("autoSyncIntervalCurrentLabel");
  if (curLbl) curLbl.textContent = `${getPosAutoSyncIntervalLabel(posAutoSyncPickerMin)}自动批量上云`;
  const stLine = document.getElementById("autoSyncIntervalStatusLine");
  if (stLine) {
    const lastTxt = posSyncState.last_uploaded_at ? `最近成功上云：${posSyncState.last_uploaded_at}` : "今日尚无上云记录";
    const defTxt = posSyncState.sync_deferred ? " · 当前因网络不佳延缓中，联网后将自动补传" : " · 遇网络不佳自动延缓，待网络变好后自动补传";
    stLine.textContent = `${lastTxt}${defTxt}`;
  }
  highlightAutoSyncIntervalPresets(posAutoSyncPickerMin);
  document.getElementById("autoSyncTimeModal").classList.add("open");
}

function closeAutoSyncTimeModal() {
  document.getElementById("autoSyncTimeModal").classList.remove("open");
}

function saveAutoSyncTimeSetting() {
  posAutoSyncIntervalMin = [30, 60, 120, 180].includes(Number(posAutoSyncPickerMin)) ? Number(posAutoSyncPickerMin) : 60;
  try {
    localStorage.setItem(POS_STORAGE_KEY_AUTO_SYNC_INTERVAL, String(posAutoSyncIntervalMin));
  } catch (e) {}
  posAutoSyncDeferredRetryAt = 0;
  updateAutoSyncTimeTipUI();
  closeAutoSyncTimeModal();
  showPosToast(`已设置${getPosAutoSyncIntervalLabel()}自动批量上云（遇断网/弱网自动延缓）`, "success", 2600);
}

// ================= 8. 每小时网络感知自动上云 & 断点续传 =================
function startClockAndAutoSyncTimer() {
  if (clockTimer) clearInterval(clockTimer);
  // 若从未记录过最近周期时间，先以启动时刻为起点（避免刚开页立刻无故触发，若本机已有积压待传则由 1 小时周期或重连触发）
  if (!posSyncState.last_hourly_sync_at) {
    posSyncState.last_hourly_sync_at = Date.now();
  }
  clockTimer = setInterval(() => {
    const now = new Date();
    const hhNum = now.getHours();
    const mmNum = now.getMinutes();
    const hh = String(hhNum).padStart(2, "0");
    const mm = String(mmNum).padStart(2, "0");
    const ss = String(now.getSeconds()).padStart(2, "0");

    const clockEl = document.getElementById("posCurrentClock");
    if (clockEl) clockEl.textContent = `${hh}:${mm}:${ss}`;

    const today = getLocalTodayDateStr(now);
    if (posSyncState.today_date !== today) {
      posSyncState.today_date = today;
      saveSyncState();
      syncDailySeqWithIndexedDB();
    }

    // 每 1 小时（或自定义间隔）定时批量静默上云；若当前网络不佳/断网则自动延缓，待网络恢复再自动补传
    const nowMs = now.getTime();
    const intervalMs = Math.max(30, Number(posAutoSyncIntervalMin) || 60) * 60 * 1000;
    const offlineDeductCnt = getPendingOfflineMemberDeductsCount();
    const hasAnythingPending = (posSyncState.pending_count > 0 || posSyncState.has_pending_orders || offlineDeductCnt > 0);
    const dueByInterval = (nowMs - Number(posSyncState.last_hourly_sync_at || 0)) >= intervalMs;
    const dueByDeferredRetry = posSyncState.sync_deferred && posAutoSyncDeferredRetryAt > 0 && nowMs >= posAutoSyncDeferredRetryAt;

    if (hasAnythingPending && !isSyncingOrders && (dueByInterval || dueByDeferredRetry)) {
      if (navigator.onLine === false || !posCloudReachable || !hasCloudAuthSession()) {
        if (!posSyncState.sync_deferred) {
          posSyncState.sync_deferred = true;
          saveSyncState();
          updateAutoSyncTimeTipUI();
        }
        // 网络不佳时延缓 5 分钟后再探一次（若收到 online 事件或心跳恢复则立刻补传）
        posAutoSyncDeferredRetryAt = nowMs + 5 * 60 * 1000;
      } else {
        console.log(`⏰ ${getPosAutoSyncIntervalLabel()}定时器触发：开始执行本地流水与离线会员扣款自动上云...`);
        posSyncState.last_hourly_sync_at = nowMs;
        posAutoSyncDeferredRetryAt = 0;
        syncPendingOrders({ isManual: false, triggerSource: "auto_hourly" });
      }
    }
  }, 1000);

  if (menuHeartbeatTimer) clearInterval(menuHeartbeatTimer);
  menuHeartbeatTimer = setInterval(() => {
    runLightweightHeartbeat();
  }, 8000);
}

async function runLightweightHeartbeat(forceNow = false) {
  if (heartbeatInFlight || navigator.onLine === false) return;
  if (!forceNow && posCloudNextRetryAt > 0 && Date.now() < posCloudNextRetryAt) return;
  const allowBackgroundListen = Boolean(posListenEnabled && hasPosCapability("online_orders_listen") && hasCloudAuthSession());
  if (!forceNow && document.visibilityState === "hidden" && !allowBackgroundListen) return;
  const needFastPoll = hasPosCapability("online_orders_listen") || posPendingMenuOps.length > 0;
  if (!forceNow && !needFastPoll && (Date.now() - lastPosSettingsCheckAt < 28000)) {
    return;
  }
  heartbeatInFlight = true;
  try {
    lastPosSettingsCheckAt = Date.now();
    await checkMenuVersionUpdate(false);
  } finally {
    heartbeatInFlight = false;
  }
}

async function triggerManualSync(isManual = true) {
  if (isManual && !requirePosCapability("sync_upload", "手动备份上传订单")) return false;
  return await syncPendingOrders({
    isManual,
    triggerSource: isManual ? "manual" : "auto_hourly"
  });
}

// 核心批量上传（按创建时间 & 单号升序，先补扣离线会员卡，再分片幂等断点续传订单）
async function syncPendingOrders({ isManual = true, triggerSource = "manual" } = {}) {
  if (isSyncingOrders) {
    if (isManual) showPosToast("正在上传中，请稍候...", "info");
    return false;
  }

  const isAutoTrigger = triggerSource === "auto_hourly" || triggerSource === "auto_2230" || triggerSource === "reconnect";
  // 按创建时间升序 + 单号升序获取所有未同步订单（严格从 last_uploaded_order_id 断点往后继续）
  const pendingList = await idbGetPendingOrders();
  const offlineDeductCnt = getPendingOfflineMemberDeductsCount();

  if (!pendingList.length && offlineDeductCnt === 0) {
    posSyncState.pending_count = 0;
    posSyncState.has_pending_orders = false;
    posSyncState.auto_sync_failed = false;
    posSyncState.sync_deferred = false;
    posSyncState.last_hourly_sync_at = Date.now();
    if (isManual) {
      showPosToast("今日订单与会员扣款均已在云端备份完毕，无需重复上传！", "success");
    }
    saveSyncState();
    updateAutoSyncTimeTipUI();
    return true;
  }

  if (navigator.onLine === false) {
    if (isAutoTrigger) {
      posSyncState.sync_deferred = true;
      posAutoSyncDeferredRetryAt = Date.now() + 5 * 60 * 1000;
      saveSyncState();
      updateAutoSyncTimeTipUI();
      setSyncBannerState("error", "网络断开，自动上云已延缓待联网补传");
    } else if (isManual) {
      alert("当前处于离线状态，无法连接云端。订单与离线会员扣款已安全保存在本地，可先点击「导出本地备份」，待联网后再上传！");
    }
    return false;
  }

  if (!hasCloudAuthSession()) {
    if (isAutoTrigger) {
      posSyncState.sync_deferred = true;
      posSyncState.auto_sync_failed = true;
      posAutoSyncDeferredRetryAt = Date.now() + 5 * 60 * 1000;
      saveSyncState();
      updateAutoSyncTimeTipUI();
      setSyncBannerState("error", "当前为离线登录，请联网验证后自动补传");
    } else if (isManual) {
      openPosLoginModal(false);
      alert("当前为离线登录会话，上传订单与核销离线会员扣款前请重新输入密码完成云端身份验证！");
    }
    return false;
  }

  if (isManual) {
    const deductHint = offlineDeductCnt > 0 ? `（含 ${offlineDeductCnt} 笔离线会员扣款待核销）` : "";
    const okConfirm = confirm(`检测到本地有 ${pendingList.length} 笔待传订单${deductHint}，是否立即上云备份？`);
    if (!okConfirm) return false;
  }

  // 上传前确保本机设备码（如 04）已写入云端防撞车注册表（静默登记，不改已有未上传单号）
  if (!loadPosDeviceMeta().cloud_bound) {
    await syncPosDeviceWithCloud({ mode: "auto", silent: true }).catch(() => {});
  }

  isSyncingOrders = true;
  refreshPosCloudSyncCompositeUI();
  setSyncBannerState(
    "syncing",
    isAutoTrigger
      ? `正在自动上云 (${pendingList.length} 单${offlineDeductCnt > 0 ? ` + ${offlineDeductCnt} 笔扣卡` : ""})...`
      : `正在上传流水 (${pendingList.length} 单${offlineDeductCnt > 0 ? ` + ${offlineDeductCnt} 笔扣卡` : ""})...`
  );

  let totalUploaded = 0;
  let deductSyncedCount = 0;
  const CHUNK_SIZE = 50;

  try {
    // 1. 优先幂等补扣离线期间本地记录的会员扣款（账目优先落账，允许透支为负并在后台标红）
    if (offlineDeductCnt > 0) {
      const deductRes = await syncPendingOfflineMemberDeducts({ silent: !isManual });
      if (deductRes && deductRes.ok) {
        deductSyncedCount = Number(deductRes.syncedCount || 0);
      } else if (deductRes && !deductRes.skipped && !deductRes.unmigrated) {
        throw new Error(deductRes.error || "离线会员补扣失败");
      }
    }

    // 2. 分片上传本地未传订单
    for (let i = 0; i < pendingList.length; i += CHUNK_SIZE) {
      const chunk = pendingList.slice(i, i + CHUNK_SIZE);
      const chunkPayload = chunk.map(o => {
        const itemsArr = Array.isArray(o.items) ? o.items : (() => {
          try { return JSON.parse(o.items || "[]"); } catch (e) { return []; }
        })();
        return {
          order_no: o.order_no,
          table_num: o.table_num,
          dining_mode: o.dining_mode,
          diners_count: (o.diners_count !== undefined && o.diners_count !== null && o.diners_count !== "" && Number.isInteger(Number(o.diners_count)))
            ? Number(o.diners_count)
            : null,
          spice: o.spice || "",
          nickname: o.member_name ? `POS · ${o.member_name}` : "POS前台",
          items: itemsArr,
          items_subtotal: o.items_subtotal ?? o.total_price,
          packaging_fee: o.packaging_fee ?? 0,
          discount_amount: o.discount_amount ?? 0,
          total_price: o.total_price,
          payment_method: o.payment_method || "",
          pay_currency: o.pay_currency || "RUB",
          paid_amount_cny: o.paid_amount_cny ?? null,
          fx_rate: o.fx_rate ?? null,
          member_id: o.member_id || null,
          status: o.status === "cancelled" ? "cancelled" : "done",
          is_test: Boolean(o.is_test),
          created_at: o.created_at,
          note: `${o.payment_method || ""}${o.pay_currency === "CNY" && Number(o.paid_amount_cny || 0) > 0 ? ` ¥${formatPosAmount(o.paid_amount_cny)} (汇率1¥=${o.fx_rate || getPosCnyToRubRate()}₽)` : ""}${o.member_name ? ` · 会员:${o.member_name}` : ""}${o.member_deduct_offline ? " · [离线扣卡]" : ""}${o.status === "cancelled" ? " · [POS作废]" : ""}`.trim()
        };
      });

      const reqOpts = {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({ p_orders: chunkPayload }),
        timeoutMs: 12000
      };
      const res = await authFetch(`${SUPABASE_URL}/rpc/pos_batch_upload_orders`, reqOpts);

      if (res.status === 404) {
        throw new Error("云端订单上传服务暂不可用，请稍后重试");
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok || (data && data.ok === false)) {
        throw new Error((data && (data.error || data.message)) || `HTTP ${res.status}`);
      }

      // 仅对服务端确认落库（inserted + skipped 去重）的订单标记已同步
      const serverConfirmed = Array.isArray(data && data.uploaded_order_nos)
        ? data.uploaded_order_nos.map(x => String(x || "").trim()).filter(Boolean)
        : [];
      const chunkNos = serverConfirmed.length > 0 ? serverConfirmed : chunk.map(o => o.order_no);
      await idbMarkOrdersSynced(chunkNos);
      totalUploaded += chunkNos.length;

      posSyncState.last_uploaded_order_id = chunkNos[chunkNos.length - 1] || posSyncState.last_uploaded_order_id;
      posSyncState.last_uploaded_at = formatLocalDateTime(new Date());
      const remain = await idbGetPendingOrders();
      posSyncState.pending_count = remain.length;
      posSyncState.has_pending_orders = remain.length > 0;
      saveSyncState();
    }

    const finalRemain = await idbGetPendingOrders();
    const remainDeducts = getPendingOfflineMemberDeductsCount();
    posSyncState.pending_count = finalRemain.length;
    posSyncState.has_pending_orders = finalRemain.length > 0;
    posSyncState.last_hourly_sync_at = Date.now();
    posSyncState.sync_deferred = remainDeducts > 0 || finalRemain.length > 0;
    posSyncState.auto_sync_failed = false;
    saveSyncState();
    updateAutoSyncTimeTipUI();

    const timeTag = formatLocalDateTime(new Date()).slice(11, 16);
    const deductDoneText = deductSyncedCount > 0 ? `，核销离线扣卡 ${deductSyncedCount} 笔` : "";
    const doneMsg = `${timeTag} 流水已备份至云端 (共${totalUploaded}单${deductDoneText})`;
    setSyncBannerState("success", doneMsg);
    setTimeout(() => setSyncBannerState(null, ""), 15000);

    if (isManual) showPosToast(doneMsg, "success", 3800);
    return true;
  } catch (e) {
    console.error("批量上传出错:", e);
    const remain = await idbGetPendingOrders();
    posSyncState.pending_count = remain.length;
    posSyncState.has_pending_orders = remain.length > 0;
    posSyncState.sync_deferred = true;
    posAutoSyncDeferredRetryAt = Date.now() + 5 * 60 * 1000;
    if (isAutoTrigger) {
      posSyncState.auto_sync_failed = true;
    }
    saveSyncState();
    updateAutoSyncTimeTipUI();

    setSyncBannerState("error", isAutoTrigger ? "网络不佳，自动上云已延缓待重传" : "上传中断，断点已保存");

    if (e.code === "POS_NOT_AUTHENTICATED" || e.code === "POS_SESSION_EXPIRED") {
      if (isManual) {
        openPosLoginModal(false);
        alert("请先登录收银员账号后再备份上传订单！");
      }
    } else if (isManual) {
      alert(`备份上传中断：${e.message || "网络异常"}\n已完成部分已保存断点，下次将自动续传剩余 ${remain.length} 单。`);
    }
    return false;
  } finally {
    isSyncingOrders = false;
    refreshPosCloudSyncCompositeUI();
  }
}

// ================= 9. 交班打烊强制防漏交校验、本地备份导出 & 关闭保护 =================
async function exportLocalOrdersBackup(scope = "all") {
  try {
    const all = await idbGetAllOrders();
    const list = scope === "pending"
      ? all.filter(o => !o.synced)
      : all;
    if (!list.length) {
      showPosToast(scope === "pending" ? "当前没有未上传的本地订单可导出" : "本机暂无本地订单记录可导出", "info");
      return false;
    }
    const sorted = [...list].sort((a, b) => {
      const ta = new Date(a.created_at || 0).getTime();
      const tb = new Date(b.created_at || 0).getTime();
      if (ta !== tb) return ta - tb;
      return compareOrderIds(a.order_no, b.order_no);
    });
    const devCode = getOrCreatePosDeviceCode();
    const payload = {
      exported_at: new Date().toISOString(),
      device_code: devCode,
      scope,
      operator_email: (authSession && authSession.email) || "",
      total_orders: sorted.length,
      pending_orders: sorted.filter(o => !o.synced).length,
      orders: sorted
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = formatLocalDateTime(new Date()).replace(/[: ]/g, "-");
    a.href = url;
    a.download = `cod8-pos-backup-${devCode}-${scope}-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 300);
    showPosToast(`已导出 ${sorted.length} 笔本地订单备份文件 (JSON)`, "success", 3200);
    return true;
  } catch (e) {
    console.error("导出本地备份失败:", e);
    alert("导出本地账单备份失败，请重试");
    return false;
  }
}

async function handleShiftClosing() {
  const pending = await idbGetPendingOrders();
  const bodyEl = document.getElementById("shiftCloseBody");
  if (!bodyEl) return;

  if (!isPosStaffLoggedIn()) {
    bodyEl.innerHTML = `
      <div style="background:#FFFBEB;border:1.5px solid #F59E0B;border-radius:10px;padding:14px;margin-bottom:14px;">
        <h4 style="color:#B45309;font-size:15.5px;margin-bottom:8px;">当前尚未登录 POS 员工账号</h4>
        <p style="font-size:13px;color:#78350F;line-height:1.6;">
          ${pending.length > 0
            ? `本机当前有 <b>${pending.length}</b> 笔本地收银订单尚未上传。请由店主或运营账号登录后核对流水并上传备份。`
            : `请先使用店主或运营账号登录（断网时支持本机离线校验登录）。`}
        </p>
      </div>
      <div class="modal-foot-actions">
        <button type="button" class="pos-btn-action pos-btn-blue" onclick="closeShiftCloseModal();openPosLoginModal(true);">立即登录账号</button>
        <button type="button" class="pos-btn-gray" onclick="closeShiftCloseModal()">关闭</button>
      </div>
    `;
    document.getElementById("shiftCloseModal").classList.add("open");
    return;
  }

  const offlineDeductPending = getPendingOfflineMemberDeductsCount();
  if (pending.length > 0 || offlineDeductPending > 0) {
    const offlineTip = (isPosEffectivelyOffline() || isPosOfflineAuthSession())
      ? `<br/>当前处于离线/未云端验证状态，可先点击「导出本地备份 (JSON)」留存文件，待联网后再一键上传至云端。`
      : "";
    const deductWarnText = offlineDeductPending > 0 ? `（含 <b>${offlineDeductPending}</b> 笔离线会员扣款待核销）` : "";
    bodyEl.innerHTML = `
      <div style="background:#FEF2F2;border:2px solid #F59E0B;border-radius:10px;padding:14px;margin-bottom:14px;">
        <h4 style="color:#B91C1C;font-size:16px;margin-bottom:8px;">警告：检测到今日还有 [ ${pending.length} ] 笔订单尚未上传至云端服务器${deductWarnText}！</h4>
        <p style="font-size:13px;color:#7F1D1D;line-height:1.6;">
          未上传前直接清理浏览器缓存将导致云端后台统计漏单。建议先一键上传备份或导出本地文件后再交班！${offlineTip}
        </p>
      </div>
      <div class="modal-foot-actions" style="flex-wrap:wrap;justify-content:flex-end;">
        <button type="button" class="pos-btn-action pos-btn-green" style="padding:10px 16px;font-size:13.5px;" onclick="uploadAndCloseShift()">立即一键上传并退出</button>
        <button type="button" class="pos-btn-action pos-btn-blue" style="padding:10px 14px;font-size:13.5px;" onclick="exportLocalOrdersBackup('pending')">导出未传订单备份 (JSON)</button>
        <button type="button" class="pos-btn-action" style="padding:10px 14px;font-size:13.5px;background:#D97706;" onclick="viewPendingOrdersFromShiftClose()">查看未上传订单明细</button>
        <button type="button" class="pos-btn-gray" style="padding:10px 14px;font-size:13.5px;" onclick="closeShiftCloseModal()">暂不退出继续收银</button>
      </div>
    `;
  } else {
    bodyEl.innerHTML = `
      <div style="background:#F0FDF4;border:1.5px solid #86EFAC;border-radius:10px;padding:14px;margin-bottom:14px;">
        <h4 style="color:#15803D;font-size:16px;margin-bottom:6px;">✅ 今日订单已全量备份成功，可以安心交班或关闭电脑！</h4>
        <p style="font-size:13px;color:#166534;line-height:1.6;">
          所有本地账单均已与云端对齐${posSyncState.last_uploaded_at ? `（最近同步：${escHtml(posSyncState.last_uploaded_at)}）` : ""}。
        </p>
      </div>
      <div class="modal-foot-actions">
        <button type="button" class="pos-btn-gray" onclick="exportLocalOrdersBackup('all')">导出本地备份 (JSON)</button>
        <button type="button" class="pos-btn-action pos-btn-blue" onclick="finishShiftAndLogout()">退出当前账号</button>
        <button type="button" class="pos-btn-gray" onclick="closeShiftCloseModal()">留在本页</button>
      </div>
    `;
  }
  document.getElementById("shiftCloseModal").classList.add("open");
}

function closeShiftCloseModal() {
  document.getElementById("shiftCloseModal").classList.remove("open");
}

function finishShiftAndLogout() {
  clearAuthSession();
  clearPosOnlineRuntimeOnLogout();
  closeShiftCloseModal();
  openPosLoginModal(false);
  showPosToast("已安全交班并退出 POS 登录", "success");
}

function viewPendingOrdersFromShiftClose() {
  closeShiftCloseModal();
  openTodayOrdersModal("pending");
}

async function uploadAndCloseShift() {
  const ok = await syncPendingOrders({ isManual: false, triggerSource: "manual" });
  const pending = await idbGetPendingOrders();
  if (ok && !pending.length) {
    await handleShiftClosing();
    showPosToast("今日所有订单已全量备份至云端，可安全退出账号或关闭页面", "success", 3600);
  } else {
    await handleShiftClosing();
    alert(`尚有 ${pending.length} 笔订单未成功上传，请检查网络或登录后重试。`);
  }
}

// 浏览器原生关闭防误触拦截（触控刷新按钮主动刷新时放行）
window.onbeforeunload = (e) => {
  if (window.__POS_INTENTIONAL_RELOAD__) return;
  if (posSyncState.has_pending_orders || posSyncState.pending_count > 0 || getPendingOfflineMemberDeductsCount() > 0 || currentCart.length > 0) {
    e.preventDefault();
    e.returnValue = "系统还有未上传的营业订单，确定要离开吗？请先完成上传！";
    return e.returnValue;
  }
};

// ================= 10. 线上来单监听、默认开启听单播报 & 今日账单流水 =================
function isPosDebugOrderRow(o) {
  return Boolean(o && (o.is_test === true || (typeof o.order_no === "string" && /^DBG(?:-(?:POS[A-Z0-9]{2,4}|Online)|(?:[A-Z0-9]{2,4}))?-?\d{6}-?\d+/i.test(o.order_no.trim()))));
}

function isFromPosSelfOrder(o) {
  if (!o) return false;
  if (String(o.source || "").trim().toLowerCase() === "pos") return true;
  if (typeof o.order_no === "string" && (/^(?:DBG-)?POS(?:[A-Z0-9]{2,4}-)?\d{6}-?\d+/i.test(o.order_no.trim()) || /^P\d{6,}/.test(o.order_no.trim()))) return true;
  return false;
}

function buildPosWavDataUrl(freq1 = 880, freq2 = 1174.66) {
  const sampleRate = 22050;
  const partSamples = Math.floor(sampleRate * 0.16);
  const gapSamples = Math.floor(sampleRate * 0.04);
  const totalSamples = partSamples * 2 + gapSamples;
  const buf = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + totalSamples * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, totalSamples * 2, true);

  for (let i = 0; i < totalSamples; i++) {
    let val = 0;
    if (i < partSamples) {
      const t = i / sampleRate;
      const env = Math.min(1, i / 250) * Math.exp(-t * 10);
      val = Math.sin(2 * Math.PI * freq1 * t) * 0.45 * env;
    } else if (i >= partSamples + gapSamples) {
      const idx = i - partSamples - gapSamples;
      const t = idx / sampleRate;
      const env = Math.min(1, idx / 250) * Math.exp(-t * 8);
      val = Math.sin(2 * Math.PI * freq2 * t) * 0.48 * env;
    }
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, val)) * 32767, true);
  }

  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return "data:audio/wav;base64," + btoa(bin);
}

function buildPosSilentKeepAliveWav() {
  const sampleRate = 8000;
  const totalSamples = sampleRate;
  const buf = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + totalSamples * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, totalSamples * 2, true);
  for (let i = 0; i < totalSamples; i++) {
    const s = Math.sin((2 * Math.PI * 20 * i) / sampleRate) * 0.002;
    view.setInt16(44 + i * 2, s * 32767, true);
  }
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return "data:audio/wav;base64," + btoa(bin);
}

function ensurePosAudioElements() {
  if (!posChimeAudioEl) {
    posChimeAudioEl = new Audio(buildPosWavDataUrl(880, 1174.66));
    posChimeAudioEl.preload = "auto";
    posChimeAudioEl.volume = 1;
  }
  if (!posKeepAliveAudioEl) {
    posKeepAliveAudioEl = new Audio(buildPosSilentKeepAliveWav());
    posKeepAliveAudioEl.loop = true;
    posKeepAliveAudioEl.volume = 0.02;
  }
}

async function requestPosWakeLock() {
  try {
    if ("wakeLock" in navigator && document.visibilityState === "visible" && !posWakeLock) {
      posWakeLock = await navigator.wakeLock.request("screen");
      posWakeLock.addEventListener("release", () => { posWakeLock = null; });
    }
  } catch (e) {}
}

function releasePosWakeLock() {
  if (posWakeLock) {
    try { posWakeLock.release(); } catch (e) {}
    posWakeLock = null;
  }
}

function unlockPosAudioResources() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx && !posAudioCtx) posAudioCtx = new Ctx();
    if (posAudioCtx && posAudioCtx.state === "suspended") {
      posAudioCtx.resume().catch(() => {});
    }
    ensurePosAudioElements();
    if (posListenEnabled && posKeepAliveAudioEl && posKeepAliveAudioEl.paused) {
      posKeepAliveAudioEl.play().catch(() => {});
    }
    if (posListenEnabled && "mediaSession" in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: "POS 线上来单自动听单中",
          artist: "餐饮前台收银系统",
          album: "实时接单播报"
        });
        navigator.mediaSession.setActionHandler("play", () => posKeepAliveAudioEl?.play().catch(() => {}));
        navigator.mediaSession.setActionHandler("pause", () => posKeepAliveAudioEl?.pause());
      } catch (e) {}
    }
    if (posListenEnabled) requestPosWakeLock();
    posAudioUnlocked = true;
  } catch (e) {}
}

function bindPosAudioUnlockOnGesture() {
  if (posAudioUnlockBound) return;
  posAudioUnlockBound = true;
  const unlockOnce = () => {
    if (!posAudioUnlocked && posListenEnabled) {
      unlockPosAudioResources();
    }
  };
  document.addEventListener("pointerdown", unlockOnce, { capture: true, passive: true });
  document.addEventListener("keydown", unlockOnce, { capture: true, passive: true });
}

function playPosOrderChime() {
  try {
    ensurePosAudioElements();
    if (posChimeAudioEl) {
      posChimeAudioEl.currentTime = 0;
      const p = posChimeAudioEl.play();
      if (p && typeof p.catch === "function") p.catch(() => {});
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) {
      if (!posAudioCtx) posAudioCtx = new Ctx();
      const scheduleTones = () => {
        try {
          const now = posAudioCtx.currentTime;
          const tone = (freq, start, dur) => {
            const osc = posAudioCtx.createOscillator();
            const gain = posAudioCtx.createGain();
            osc.type = "triangle";
            osc.frequency.setValueAtTime(freq, now + start);
            gain.gain.setValueAtTime(0.0001, now + start);
            gain.gain.exponentialRampToValueAtTime(0.28, now + start + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
            osc.connect(gain);
            gain.connect(posAudioCtx.destination);
            osc.start(now + start);
            osc.stop(now + start + dur);
          };
          tone(880, 0, 0.16);
          tone(1174.66, 0.20, 0.22);
        } catch (err) {}
      };
      if (posAudioCtx.state === "suspended") {
        posAudioCtx.resume().then(scheduleTones).catch(() => {});
      } else {
        scheduleTones();
      }
    }
  } catch (e) {}
}

function speakPosVoice(text) {
  if (!posListenEnabled || !text || !("speechSynthesis" in window)) return;
  const now = Date.now();
  if (text === lastPosVoiceText && now - lastPosVoiceAt < 1800) return;
  lastPosVoiceText = text;
  lastPosVoiceAt = now;
  try {
    const synth = window.speechSynthesis;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-CN";
    u.rate = 1.05;
    u.pitch = 1.02;
    u.volume = 1;
    if (synth.speaking || synth.pending) {
      synth.cancel();
      setTimeout(() => {
        try { synth.speak(u); } catch (err) {}
      }, 60);
    } else {
      synth.speak(u);
    }
  } catch (e) {}
}

function formatOnlineOrderItemsList(items) {
  if (!Array.isArray(items) || !items.length) return [];
  return items.map(it => {
    const qty = Number(it.qty || it.quantity || 1);
    const name = it.name_zh || it.name || it.title || "菜品";
    return `${name}×${qty}`;
  });
}

function playPosOrderVoiceAlert(newOrders) {
  if (!posListenEnabled || !Array.isArray(newOrders) || !newOrders.length) return;
  playPosOrderChime();
  setTimeout(() => speakPosVoice("线上有新订单，请及时查看确认收款"), 240);
}

const POS_SVG_PATHS = {
  "vol-on": '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  "vol-off": '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
  globe: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
  cloud: '<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>'
};

function posPencilIcon(name) {
  const path = POS_SVG_PATHS[name] || "";
  return `<svg class="pos-ico" viewBox="0 0 24 24">${path}</svg>`;
}

function updatePosOrderListenUI() {
  const btn = document.getElementById("btnPosOrderListen");
  if (!btn) return;
  btn.classList.toggle("on", posListenEnabled);
  btn.classList.toggle("off", !posListenEnabled);
  btn.innerHTML = posListenEnabled
    ? `${posPencilIcon("vol-on")} 听单播报：开`
    : `${posPencilIcon("vol-off")} 听单播报：关`;
  btn.title = posListenEnabled
    ? "默认已开启顾客线上来单自动声音与语音播报，点击可静音"
    : "当前已静音，线上来单仍会静默加载但不会发出提示音，点击重新开启";
}

function togglePosOrderListen() {
  if (!requirePosCapability("online_orders_listen", "线上来单听单播报")) return;
  posListenEnabled = !posListenEnabled;
  localStorage.setItem(POS_STORAGE_KEY_LISTEN, posListenEnabled ? "1" : "0");
  updatePosOrderListenUI();
  if (posListenEnabled) {
    unlockPosAudioResources();
    playPosOrderChime();
    setTimeout(() => speakPosVoice("前台线上听单播报已开启"), 220);
    showPosToast("听单播报已开启（自动语音提示新线上订单）", "success", 2500);
  } else {
    try { window.speechSynthesis?.cancel(); } catch (e) {}
    try { posKeepAliveAudioEl?.pause(); } catch (e) {}
    releasePosWakeLock();
    showPosToast("听单播报已关闭（仍会静默同步顾客线上来单）", "warn", 2500);
  }
}

function loadViewedOnlineIds(moscowDate) {
  if (viewedOnlineInitializedDate === moscowDate) return true;
  viewedOnlineOrderIds = new Set();
  viewedOnlineInitializedDate = moscowDate;
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY_VIEWED_ONLINE);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.ids)) {
      parsed.ids.forEach(id => {
        const num = Number(id);
        if (num > 0) viewedOnlineOrderIds.add(num);
      });
      return true;
    }
  } catch (e) {}
  return false;
}

function saveViewedOnlineIds(moscowDate) {
  try {
    const arr = Array.from(viewedOnlineOrderIds).slice(-1000);
    localStorage.setItem(POS_STORAGE_KEY_VIEWED_ONLINE, JSON.stringify({
      date: moscowDate || getMoscowTodayDateStr(),
      ids: arr
    }));
  } catch (e) {}
}

function loadAutoPrintedOnlineIds(moscowDate) {
  const targetDate = moscowDate || getMoscowTodayDateStr();
  if (autoPrintedOnlineDate === targetDate) return true;
  autoPrintedOnlineOrderIds = new Set();
  autoPrintedOnlineDate = targetDate;
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY_AUTO_PRINTED_ONLINE);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.date === targetDate && Array.isArray(parsed.ids)) {
      parsed.ids.forEach(id => {
        const num = Number(id);
        if (num > 0) autoPrintedOnlineOrderIds.add(num);
      });
      return true;
    }
  } catch (e) {}
  return false;
}

function saveAutoPrintedOnlineIds(moscowDate) {
  try {
    const targetDate = moscowDate || getMoscowTodayDateStr();
    const arr = Array.from(autoPrintedOnlineOrderIds).slice(-1000);
    localStorage.setItem(POS_STORAGE_KEY_AUTO_PRINTED_ONLINE, JSON.stringify({
      date: targetDate,
      ids: arr
    }));
  } catch (e) {}
}

function markOnlineOrderAutoPrinted(orderId, moscowDate) {
  const oid = Number(orderId || 0);
  if (oid <= 0) return;
  const targetDate = moscowDate || getMoscowTodayDateStr();
  loadAutoPrintedOnlineIds(targetDate);
  autoPrintedOnlineOrderIds.add(oid);
  saveAutoPrintedOnlineIds(targetDate);
}

function getUnreadOnlineOrderCount() {
  if (!onlineIncomingOrders.length) return 0;
  const moscowToday = onlineOrdersDateStr || getMoscowTodayDateStr();
  loadViewedOnlineIds(moscowToday);
  return onlineIncomingOrders.filter(o => {
    const oid = Number(o.id || 0);
    if (oid <= 0) return false;
    return !viewedOnlineOrderIds.has(oid);
  }).length;
}

function captureAndMarkOnlineOrdersViewed() {
  const moscowToday = onlineOrdersDateStr || getMoscowTodayDateStr();
  loadViewedOnlineIds(moscowToday);
  let changed = false;
  onlineIncomingOrders.forEach(o => {
    const oid = Number(o.id || 0);
    if (oid > 0 && !viewedOnlineOrderIds.has(oid)) {
      unreadHighlightOnlineIds.add(oid);
      viewedOnlineOrderIds.add(oid);
      changed = true;
    }
  });
  if (changed) saveViewedOnlineIds(moscowToday);
  updateOnlineOrderBadgeUI();
}

function openAllOrdersFromHeader() {
  const canOnline = hasPosCapability("online_orders_listen");
  const canLocal = hasPosCapability("local_orders_view");
  if (!canOnline && !canLocal) {
    requirePosStaffAuth("查看订单");
    return;
  }
  const targetTab = canOnline ? "online" : "all";
  openTodayOrdersModal(targetTab);
}

function updateOnlineOrderBadgeUI() {
  const unreadCount = getUnreadOnlineOrderCount();
  const badge = document.getElementById("posOnlineOrderBadge");
  const navBtn = document.getElementById("btnPosOnlineOrders");
  const tabCountEl = document.getElementById("onlineOrdersTabCount");

  if (badge) badge.textContent = String(unreadCount);
  if (navBtn) navBtn.classList.toggle("has-unread", unreadCount > 0);
  if (tabCountEl) tabCountEl.textContent = String(onlineIncomingOrders.length);
  updateTopSyncStatusUI();
}

async function checkFallbackOnlineOrderSignal() {
  if (!hasPosCapability("online_orders_listen") || navigator.onLine === false) return;
  if (!isPosStaffLoggedIn()) {
    await fetchOnlineIncomingOrders(false);
    return;
  }
  try {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const tId = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (err) {} }, 6000) : null;
    let res;
    try {
      const fbBaseOpts = ctrl ? { headers: HEADERS, cache: "no-store", signal: ctrl.signal } : { headers: HEADERS, cache: "no-store" };
      res = await authFetch(
        `${SUPABASE_URL}/orders?select=id,status,is_paid&or=(source.is.null,source.neq.pos)&order=id.desc&limit=5`,
        fbBaseOpts
      );
      if (!res.ok && res.status === 400) {
        res = await authFetch(
          `${SUPABASE_URL}/orders?select=id,status,is_paid&order=id.desc&limit=5`,
          fbBaseOpts
        );
      }
    } finally {
      if (tId) clearTimeout(tId);
    }
    if (!res.ok) {
      console.warn("线上来单兜底信号查询失败:", res.status);
      return;
    }
    const rows = await res.json().catch(() => []);
    const sig = (Array.isArray(rows) && rows.length)
      ? "fb:" + rows.map(r => `${r.id}:${r.status || ""}:${r.is_paid ? 1 : 0}`).join("|")
      : "fb:0";
    if (!hasLoadedOnlineOrders || sig !== lastFallbackOnlineSignal) {
      const ok = await fetchOnlineIncomingOrders(false);
      if (ok) lastFallbackOnlineSignal = sig;
    }
  } catch (e) {
    console.warn("线上来单兜底信号异常:", e);
  }
}

async function fetchOnlineIncomingOrders(isManual = false) {
  if (!hasPosCapability("online_orders_listen")) {
    if (isManual) requirePosCapability("online_orders_listen", "接收与查看线上来单");
    return false;
  }
  if (navigator.onLine === false) {
    if (isManual) showPosToast("当前离线，无法刷新顾客线上来单", "warn");
    return false;
  }
  if (isPosOfflineAuthSession()) {
    if (isManual) showPosToast("当前为离线登录模式，请联网后点击右上角重新登录以同步线上来单", "warn", 4200);
    return false;
  }
  if (isFetchingOnlineOrders) return false;

  isFetchingOnlineOrders = true;
  try {
    const moscowToday = getMoscowTodayDateStr();
    if (onlineOrdersDateStr && onlineOrdersDateStr !== moscowToday) {
      onlineIncomingOrders = [];
      hiddenOnlineDebugCount = 0;
      lastSeenOnlineOrderId = 0;
      hasLoadedOnlineOrders = false;
      unreadHighlightOnlineIds.clear();
    }
    onlineOrdersDateStr = moscowToday;

    let res;
    if (isPosStaffLoggedIn()) {
      // 已登录员工直接查今日非 POS 订单（含 source IS NULL 兼容，以及电话、会员、金额明细字段，供小票模板准确打印）
      const startIso = `${moscowToday}T00:00:00+03:00`;
      const fullSelectFields = "id,order_no,table_num,dining_mode,spice,nickname,customer_phone,member_id,items,items_subtotal,packaging_fee,discount_amount,total_price,payment_method,pay_currency,paid_amount_rub,paid_amount_cny,fx_rate,pay_promo_rub,pay_payable_rub,pay_promo_cny,pay_payable_cny,pay_promo_fx_rate,pay_match_status,pay_matched_amount,pay_matched_currency,pay_matched_channel,pay_matched_summary,note,status,is_paid,is_test,payment_proof_url,proof_ai_status,courier_arriving_at,created_at";
      const preV59SelectFields = "id,order_no,table_num,dining_mode,spice,nickname,customer_phone,member_id,items,items_subtotal,packaging_fee,discount_amount,total_price,payment_method,pay_currency,paid_amount_cny,fx_rate,pay_promo_rub,pay_payable_rub,pay_promo_cny,pay_payable_cny,pay_promo_fx_rate,pay_match_status,pay_matched_amount,pay_matched_currency,pay_matched_channel,pay_matched_summary,note,status,is_paid,is_test,payment_proof_url,proof_ai_status,courier_arriving_at,created_at";
      const basicSelectFields = "id,order_no,table_num,dining_mode,spice,nickname,customer_phone,items,total_price,note,status,is_paid,is_test,payment_proof_url,proof_ai_status,courier_arriving_at,created_at";
      const minimalSelectFields = "id,order_no,table_num,dining_mode,nickname,customer_phone,items,total_price,note,status,is_paid,is_test,created_at";
      res = await authFetch(
        `${SUPABASE_URL}/orders?select=${fullSelectFields}&or=(source.is.null,source.neq.pos)&created_at=gte.${encodeURIComponent(startIso)}&order=created_at.desc,id.desc&limit=300`,
        { headers: HEADERS, cache: "no-store" }
      );
      if (!res.ok && res.status === 400) {
        res = await authFetch(
          `${SUPABASE_URL}/orders?select=${preV59SelectFields}&or=(source.is.null,source.neq.pos)&created_at=gte.${encodeURIComponent(startIso)}&order=created_at.desc,id.desc&limit=300`,
          { headers: HEADERS, cache: "no-store" }
        );
      }
      if (!res.ok && res.status === 400) {
        res = await authFetch(
          `${SUPABASE_URL}/orders?select=${basicSelectFields}&created_at=gte.${encodeURIComponent(startIso)}&order=created_at.desc,id.desc&limit=300`,
          { headers: HEADERS, cache: "no-store" }
        );
      }
      if (!res.ok && res.status === 400) {
        res = await authFetch(
          `${SUPABASE_URL}/orders?select=${minimalSelectFields}&created_at=gte.${encodeURIComponent(startIso)}&order=created_at.desc,id.desc&limit=300`,
          { headers: HEADERS, cache: "no-store" }
        );
      }
    } else {
      return false;
    }
    if (!res.ok) {
      console.warn("拉取线上来单失败:", res.status);
      if (isManual || res.status === 401 || res.status === 403) {
        showPosToast(`拉取线上来单失败 (HTTP ${res.status})，请检查账号权限或登录状态`, "error", 4500);
      }
      return false;
    }

    const rows = await res.json().catch(() => []);
    if (!Array.isArray(rows)) return false;

    let hiddenDebugCnt = 0;
    const filtered = rows
      .filter(o => {
        if (!isOrderInMoscowToday(o, moscowToday)) return false;
        if (isFromPosSelfOrder(o)) return false;
        if (!isPosDebugMode && isPosDebugOrderRow(o)) {
          hiddenDebugCnt += 1;
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ta = new Date(a.created_at || 0).getTime();
        const tb = new Date(b.created_at || 0).getTime();
        if (tb !== ta) return tb - ta;
        return Number(b.id || 0) - Number(a.id || 0);
      });
    hiddenOnlineDebugCount = hiddenDebugCnt;

    const prevPaidById = new Map();
    onlineIncomingOrders.forEach(o => {
      const oid = Number(o && o.id || 0);
      if (oid > 0) prevPaidById.set(oid, Boolean(o.is_paid));
    });

    const maxId = filtered.reduce((m, o) => Math.max(m, Number(o.id || 0)), 0);
    const newlyArrived = hasLoadedOnlineOrders
      ? filtered.filter(o => Number(o.id || 0) > lastSeenOnlineOrderId && o.status !== "done" && o.status !== "cancelled")
      : [];

    const hadAutoPrintStore = loadAutoPrintedOnlineIds(moscowToday);
    let newlyAutoPaidToPrint = [];
    const nowMs = Date.now();
    if (!hasLoadedOnlineOrders) {
      // 首次加载（含刷新/重开 POS）：
      // - 若今日已有自动打印记录（刷新/重开 POS）：30 分钟内未打印的「已付款新单」自动补打，避免刷新漏单；
      // - 若今日首次打开 POS：5 分钟内刚付款的新单同样自动出票，其余较早历史单记为基线，避免重复刷屏。
      const freshWindowMs = hadAutoPrintStore ? (30 * 60 * 1000) : (5 * 60 * 1000);
      let seeded = false;
      filtered.forEach(o => {
        const oid = Number(o.id || 0);
        if (oid <= 0 || !o.is_paid || autoPrintedOnlineOrderIds.has(oid)) return;
        const createdMs = o.created_at ? new Date(o.created_at).getTime() : 0;
        const ageMs = createdMs > 0 ? (nowMs - createdMs) : Number.POSITIVE_INFINITY;
        const isFreshPending = o.status !== "done" && o.status !== "cancelled" && ageMs >= -60000 && ageMs <= freshWindowMs;
        if (isFreshPending) {
          newlyAutoPaidToPrint.push(o);
        } else {
          autoPrintedOnlineOrderIds.add(oid);
          seeded = true;
        }
      });
      if (seeded) saveAutoPrintedOnlineIds(moscowToday);
    } else {
      // 线上顾客直接用会员余额付款（下单即付或后续点“会员余额付款”）或扫码支付到账时，自动触发小票机出票
      newlyAutoPaidToPrint = filtered.filter(o => {
        const oid = Number(o.id || 0);
        if (oid <= 0 || !o.is_paid || o.status === "done" || o.status === "cancelled") return false;
        if (autoPrintedOnlineOrderIds.has(oid)) return false;
        const wasKnown = prevPaidById.has(oid);
        const wasPaid = wasKnown ? prevPaidById.get(oid) : false;
        return !wasKnown || !wasPaid;
      });
    }
    if (newlyAutoPaidToPrint.length > 0 && posFeieConfig.enabled) {
      newlyAutoPaidToPrint.forEach(o => autoPrintedOnlineOrderIds.add(Number(o.id)));
      saveAutoPrintedOnlineIds(moscowToday);
    }

    const hadViewedStore = loadViewedOnlineIds(moscowToday);
    if (!hadViewedStore) {
      // 首次初始化本地已读表：历史日期或已出餐/已取消订单自动归为已读，仅今日未处理来单保持未查看
      filtered.forEach(o => {
        const oid = Number(o.id || 0);
        const oMskDate = o.created_at ? getMoscowTodayDateStr(new Date(o.created_at)) : moscowToday;
        if (oid > 0 && (oMskDate !== moscowToday || o.status === "done" || o.status === "cancelled")) {
          viewedOnlineOrderIds.add(oid);
        }
      });
      saveViewedOnlineIds(moscowToday);
    }

    onlineIncomingOrders = filtered;
    lastSeenOnlineOrderId = Math.max(lastSeenOnlineOrderId, maxId);
    hasLoadedOnlineOrders = true;

    const modalOpenOnOnline = Boolean(
      document.getElementById("todayOrdersModal")?.classList.contains("open") &&
      todayOrdersFilter === "online"
    );
    if (modalOpenOnOnline) {
      captureAndMarkOnlineOrdersViewed();
    } else {
      updateOnlineOrderBadgeUI();
    }

    if (newlyArrived.length > 0) {
      playPosOrderVoiceAlert(newlyArrived);
      const first = newlyArrived[0];
      const place = first.dining_mode === "courier"
        ? "Yandex 速递"
        : (first.dining_mode === "takeaway" ? "打包取餐" : `${first.table_num || "堂食"}桌`);
      const paidTag = first.is_paid ? "（已付款）" : "";
      showPosToast(`收到新线上订单${paidTag}！${place} · ${first.total_price} ₽`, "info", 8000);
    } else if (newlyAutoPaidToPrint.length > 0) {
      const firstPaid = newlyAutoPaidToPrint[0];
      const lbl = firstPaid.order_no || `#${firstPaid.id}`;
      showPosToast(`线上订单 [${lbl}] 已在线付款，正在自动打印小票`, "success", 3600);
    } else if (isManual) {
      if (filtered.length === 0 && hiddenOnlineDebugCount > 0 && !isPosDebugMode) {
        showPosToast(`正式线上来单 0 单，另有 ${hiddenOnlineDebugCount} 笔调试单已隐藏（开启 POS 调试模式可见）`, "info", 4200);
      } else {
        showPosToast(`线上来单已刷新（共 ${filtered.length} 单）`, "success", 2200);
      }
    }

    if (newlyAutoPaidToPrint.length > 0) {
      if (!posFeieConfig.enabled) {
        const firstUnprinted = newlyAutoPaidToPrint[0];
        const lbl = firstUnprinted.order_no || `#${firstUnprinted.id}`;
        showPosToast(`收到已付款线上订单 [${lbl}]，但「小票打印」自动打印开关当前已关闭，未自动出票`, "warn", 5500);
      } else {
        newlyAutoPaidToPrint.forEach(o => {
          autoPrintOnlineOrder(o);
        });
      }
    }

    if (document.getElementById("todayOrdersModal")?.classList.contains("open") && todayOrdersFilter === "online") {
      await renderTodayOrdersTable();
    }
    return true;
  } catch (e) {
    console.warn("拉取线上来单异常:", e);
    if (isManual) showPosToast("网络异常，线上来单刷新失败", "warn");
    return false;
  } finally {
    isFetchingOnlineOrders = false;
  }
}

let posConfirmOnlinePaidOrderId = null;
let posConfirmOnlinePaidSnapshot = null;
let posConfirmOnlinePaidMode = "promo"; // "promo" | "original"
let posConfirmOnlinePaidSubmitting = false;

function roundPosMoney2(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function getPosOnlineConfirmAmounts(ord, mode = "promo") {
  const origRub = Math.max(0, roundPosMoney2(ord?.total_price || 0));
  const fx = Number(ord?.pay_promo_fx_rate || 0) > 0
    ? Number(ord.pay_promo_fx_rate)
    : (Number(ord?.fx_rate || 0) > 0 ? Number(ord.fx_rate) : getPosCnyToRubRate());
  const origCny = fx > 0 ? roundPosMoney2(origRub / fx) : 0;
  const promoRub = Math.max(0, roundPosMoney2(ord?.pay_promo_rub || 0));
  const payableRub = Number(ord?.pay_payable_rub || 0) > 0 ? roundPosMoney2(ord.pay_payable_rub) : origRub;
  const promoCny = Math.max(0, roundPosMoney2(ord?.pay_promo_cny || 0));
  const payableCny = Number(ord?.pay_payable_cny || 0) > 0 ? roundPosMoney2(ord.pay_payable_cny) : origCny;
  const hasAnyPromo = (promoRub > 0 && payableRub > 0 && payableRub < origRub) || (promoCny > 0 && payableCny > 0);
  const usePromo = mode === "promo" && hasAnyPromo;
  const rubAmt = usePromo && promoRub > 0 && payableRub > 0 ? payableRub : origRub;
  const cnyAmt = usePromo && promoCny > 0 && payableCny > 0 ? payableCny : origCny;
  const cnyEquivRub = fx > 0 && cnyAmt > 0 ? roundPosMoney2(cnyAmt * fx) : origRub;
  return {
    origRub,
    origCny,
    fx,
    promoRub,
    payableRub,
    promoCny,
    payableCny,
    hasAnyPromo,
    usePromo,
    rubAmt,
    cnyAmt,
    cnyEquivRub
  };
}

async function executePosConfirmOnlinePaidPatch(orderId, patchBody) {
  let effectivePatch = { ...patchBody };
  let res = await authFetch(`${SUPABASE_URL}/orders?id=eq.${Number(orderId)}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify(effectivePatch)
  });
  if (res.status === 400 && Object.prototype.hasOwnProperty.call(effectivePatch, "paid_amount_rub")) {
    delete effectivePatch.paid_amount_rub;
    res = await authFetch(`${SUPABASE_URL}/orders?id=eq.${Number(orderId)}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify(effectivePatch)
    });
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return { ok: false, error: err.message || err.error || `HTTP ${res.status}` };
  }
  const target = onlineIncomingOrders.find(o => Number(o.id) === Number(orderId));
  if (target) {
    Object.assign(target, effectivePatch);
  }
  updateOnlineOrderBadgeUI();
  await renderTodayOrdersTable();
  const chTxt = effectivePatch.payment_method ? `（${effectivePatch.payment_method}）` : "";
  showPosToast(`已确认该线上订单收款${chTxt}`, "success");
  if (target) {
    markOnlineOrderAutoPrinted(orderId, onlineOrdersDateStr || getMoscowTodayDateStr());
    autoPrintOnlineOrder(target);
  }
  return { ok: true };
}

function closePosConfirmOnlinePaidModal() {
  const modal = document.getElementById("posConfirmOnlinePaidModal");
  if (modal) modal.classList.remove("open");
  posConfirmOnlinePaidOrderId = null;
  posConfirmOnlinePaidSnapshot = null;
  posConfirmOnlinePaidSubmitting = false;
}

function setPosConfirmPaidPriceMode(mode) {
  posConfirmOnlinePaidMode = mode === "original" ? "original" : "promo";
  renderPosConfirmOnlinePaidBody();
}

function togglePosConfirmPaidCustom() {
  const panel = document.getElementById("posCpCustomPanel");
  if (!panel) return;
  const willOpen = panel.style.display === "none";
  panel.style.display = willOpen ? "block" : "none";
  if (willOpen) onPosConfirmPaidCustomMethodChange();
}

function onPosConfirmPaidCustomMethodChange() {
  if (!posConfirmOnlinePaidSnapshot) return;
  const method = document.getElementById("posCpCustomMethod")?.value || "卢布转账";
  const lbl = document.getElementById("posCpCustomAmountLabel");
  const amtEl = document.getElementById("posCpCustomAmount");
  const fxWrap = document.getElementById("posCpCustomFxWrap");
  const fxEl = document.getElementById("posCpCustomFxRate");
  const info = getPosOnlineConfirmAmounts(posConfirmOnlinePaidSnapshot, posConfirmOnlinePaidMode);
  const isCny = method === "微信" || method === "支付宝";
  if (lbl) lbl.textContent = isCny ? "实际收到人民币 (¥)" : "实际收到卢布 (₽)";
  if (fxWrap) fxWrap.style.display = isCny ? "block" : "none";
  if (fxEl && (!fxEl.value || Number(fxEl.value) <= 0)) fxEl.value = info.fx;
  if (amtEl) amtEl.value = isCny ? String(info.cnyAmt) : String(info.rubAmt);
}

function renderPosConfirmOnlinePaidBody() {
  const ord = posConfirmOnlinePaidSnapshot;
  if (!ord) return;
  const info = getPosOnlineConfirmAmounts(ord, posConfirmOnlinePaidMode);
  const metaEl = document.getElementById("posCpOrderMeta");
  const hintEl = document.getElementById("posCpPromoHint");
  const toggleWrap = document.getElementById("posCpModeToggleWrap");
  const promoBtn = document.getElementById("posCpModePromoBtn");
  const origBtn = document.getElementById("posCpModeOrigBtn");
  const gridEl = document.getElementById("posCpChannelGrid");
  const errEl = document.getElementById("posCpErrorMsg");

  if (errEl) errEl.textContent = "";
  if (metaEl) {
    const label = ord.order_no || `#${ord.id}`;
    const place = ord.dining_mode === "courier" ? "Yandex 速递" : (ord.dining_mode === "takeaway" ? "打包自提" : (ord.table_num || "堂食"));
    metaEl.innerHTML = `
      <div><b>单号：${escHtml(label)}</b> · ${escHtml(place)} · 订单原价 <b>${info.origRub} ₽</b></div>
      <div style="color:#786452;margin-top:2px;">结算汇率参考：1 ¥ = ${info.fx} ₽${ord.nickname ? ` · 顾客：${escHtml(ord.nickname)}` : ""}</div>
    `;
  }
  if (hintEl) {
    if (info.hasAnyPromo) {
      const parts = [];
      if (info.promoRub > 0) parts.push(`俄卡立减应付 <b>${info.payableRub} ₽</b>（省 ${info.promoRub} ₽）`);
      if (info.promoCny > 0) parts.push(`微信/支付宝立减应付 <b>¥${info.payableCny}</b>（省 ¥${info.promoCny}）`);
      hintEl.style.display = "block";
      hintEl.innerHTML = `该线上单已生成随机立减：${parts.join("；")}。入账后营业额将按实收金额统计。`;
    } else {
      hintEl.style.display = "none";
      hintEl.innerHTML = "";
    }
  }
  if (toggleWrap) toggleWrap.style.display = info.hasAnyPromo ? "grid" : "none";
  if (promoBtn) promoBtn.classList.toggle("active", posConfirmOnlinePaidMode === "promo");
  if (origBtn) origBtn.classList.toggle("active", posConfirmOnlinePaidMode === "original");

  const rubSaveTxt = (info.usePromo && info.promoRub > 0) ? `立减 ${info.promoRub} ₽` : "按原价入账";
  const cnySaveTxt = (info.usePromo && info.promoCny > 0)
    ? `立减 ¥${info.promoCny} · 折合 ${info.cnyEquivRub} ₽`
    : `折合 ${info.cnyEquivRub} ₽`;
  const rubIco = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>`;
  const wechatIco = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`;
  const alipayIco = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 8h10"/><path d="M12 6v5"/><path d="M8 15c2.2-2.2 5.6-2.2 8 0"/><path d="M15 11c-1.5 3.2-4.2 5.2-7.5 5.5"/></svg>`;

  if (gridEl) {
    gridEl.innerHTML = `
      <button type="button" class="pos-cp-channel-btn is-rub" onclick="submitPosConfirmOnlinePaidQuick('卢布转账')">
        <span class="pos-cp-channel-left">
          <span class="pos-cp-channel-ico">${rubIco}</span>
          <span>
            <div class="pos-cp-channel-title">俄卡转账 / SBP（卢布）</div>
            <div class="pos-cp-channel-sub">记入「卢布转账」实收营业额</div>
          </span>
        </span>
        <span class="pos-cp-channel-right">
          <div class="pos-cp-channel-amt">${info.rubAmt} ₽</div>
          <div class="pos-cp-channel-save">${rubSaveTxt}</div>
        </span>
      </button>
      <button type="button" class="pos-cp-channel-btn is-wechat" onclick="submitPosConfirmOnlinePaidQuick('微信')">
        <span class="pos-cp-channel-left">
          <span class="pos-cp-channel-ico">${wechatIco}</span>
          <span>
            <div class="pos-cp-channel-title">微信支付（人民币）</div>
            <div class="pos-cp-channel-sub">记入「微信」原币 ¥，按汇率 ${info.fx} 折算</div>
          </span>
        </span>
        <span class="pos-cp-channel-right">
          <div class="pos-cp-channel-amt">¥ ${info.cnyAmt}</div>
          <div class="pos-cp-channel-save">${cnySaveTxt}</div>
        </span>
      </button>
      <button type="button" class="pos-cp-channel-btn is-alipay" onclick="submitPosConfirmOnlinePaidQuick('支付宝')">
        <span class="pos-cp-channel-left">
          <span class="pos-cp-channel-ico">${alipayIco}</span>
          <span>
            <div class="pos-cp-channel-title">支付宝（人民币）</div>
            <div class="pos-cp-channel-sub">记入「支付宝」原币 ¥，按汇率 ${info.fx} 折算</div>
          </span>
        </span>
        <span class="pos-cp-channel-right">
          <div class="pos-cp-channel-amt">¥ ${info.cnyAmt}</div>
          <div class="pos-cp-channel-save">${cnySaveTxt}</div>
        </span>
      </button>
    `;
  }
  const customPanel = document.getElementById("posCpCustomPanel");
  if (customPanel && customPanel.style.display !== "none") {
    onPosConfirmPaidCustomMethodChange();
  }
}

function openPosConfirmOnlinePaidModal(orderId) {
  const target = onlineIncomingOrders.find(o => Number(o.id) === Number(orderId)) || null;
  if (!target) {
    showPosToast("未找到该线上订单，请先刷新列表", "warn");
    return;
  }
  posConfirmOnlinePaidOrderId = Number(orderId);
  posConfirmOnlinePaidSnapshot = target;
  const info = getPosOnlineConfirmAmounts(target, "promo");
  posConfirmOnlinePaidMode = info.hasAnyPromo ? "promo" : "original";
  posConfirmOnlinePaidSubmitting = false;

  const customPanel = document.getElementById("posCpCustomPanel");
  if (customPanel) customPanel.style.display = "none";
  renderPosConfirmOnlinePaidBody();

  const modal = document.getElementById("posConfirmOnlinePaidModal");
  if (modal) modal.classList.add("open");
}

async function submitPosConfirmOnlinePaidQuick(channel) {
  if (posConfirmOnlinePaidSubmitting || !posConfirmOnlinePaidOrderId || !posConfirmOnlinePaidSnapshot) return;
  const errEl = document.getElementById("posCpErrorMsg");
  if (errEl) errEl.textContent = "";
  posConfirmOnlinePaidSubmitting = true;
  document.querySelectorAll("#posCpChannelGrid .pos-cp-channel-btn").forEach(b => { b.disabled = true; });
  try {
    const info = getPosOnlineConfirmAmounts(posConfirmOnlinePaidSnapshot, posConfirmOnlinePaidMode);
    const paidAtIso = new Date().toISOString();
    const patchBody = { is_paid: true, paid_at: paidAtIso };
    if (channel === "微信" || channel === "支付宝") {
      patchBody.payment_method = channel;
      patchBody.pay_currency = "CNY";
      patchBody.paid_amount_cny = info.cnyAmt;
      patchBody.fx_rate = info.fx;
      patchBody.paid_amount_rub = roundPosMoney2(info.cnyAmt * info.fx);
    } else {
      patchBody.payment_method = channel || "卢布转账";
      patchBody.pay_currency = "RUB";
      patchBody.paid_amount_rub = info.rubAmt;
      patchBody.paid_amount_cny = null;
      patchBody.fx_rate = null;
    }
    const r = await executePosConfirmOnlinePaidPatch(posConfirmOnlinePaidOrderId, patchBody);
    if (!r.ok) {
      if (errEl) errEl.textContent = `确认收款失败：${r.error}`;
      return;
    }
    closePosConfirmOnlinePaidModal();
  } catch (e) {
    if (errEl) errEl.textContent = `确认收款失败：${(e && e.message) || "网络异常"}`;
  } finally {
    posConfirmOnlinePaidSubmitting = false;
    document.querySelectorAll("#posCpChannelGrid .pos-cp-channel-btn").forEach(b => { b.disabled = false; });
  }
}

async function submitPosConfirmOnlinePaidCustom() {
  if (posConfirmOnlinePaidSubmitting || !posConfirmOnlinePaidOrderId || !posConfirmOnlinePaidSnapshot) return;
  const errEl = document.getElementById("posCpErrorMsg");
  const btn = document.getElementById("btnPosCpCustomSubmit");
  if (errEl) errEl.textContent = "";

  const method = (document.getElementById("posCpCustomMethod")?.value || "卢布转账").trim();
  const amtNum = parseFloat(document.getElementById("posCpCustomAmount")?.value || "");
  const isCny = method === "微信" || method === "支付宝";
  if (!Number.isFinite(amtNum) || amtNum <= 0) {
    if (errEl) errEl.textContent = "请填写有效的实际收款金额（大于 0）";
    return;
  }
  let fxNum = 0;
  if (isCny) {
    fxNum = parseFloat(document.getElementById("posCpCustomFxRate")?.value || "");
    if (!Number.isFinite(fxNum) || fxNum <= 0) {
      if (errEl) errEl.textContent = "请填写有效的人民币结算汇率（大于 0）";
      return;
    }
  }

  posConfirmOnlinePaidSubmitting = true;
  if (btn) {
    btn.disabled = true;
    btn.textContent = "提交中...";
  }
  try {
    const paidAtIso = new Date().toISOString();
    const patchBody = { is_paid: true, paid_at: paidAtIso, payment_method: method };
    if (isCny) {
      patchBody.pay_currency = "CNY";
      patchBody.paid_amount_cny = roundPosMoney2(amtNum);
      patchBody.fx_rate = Number(fxNum.toFixed(4));
      patchBody.paid_amount_rub = roundPosMoney2(amtNum * fxNum);
    } else {
      patchBody.pay_currency = "RUB";
      patchBody.paid_amount_rub = roundPosMoney2(amtNum);
      patchBody.paid_amount_cny = null;
      patchBody.fx_rate = null;
    }
    const r = await executePosConfirmOnlinePaidPatch(posConfirmOnlinePaidOrderId, patchBody);
    if (!r.ok) {
      if (errEl) errEl.textContent = `确认收款失败：${r.error}`;
      return;
    }
    closePosConfirmOnlinePaidModal();
  } catch (e) {
    if (errEl) errEl.textContent = `确认收款失败：${(e && e.message) || "网络异常"}`;
  } finally {
    posConfirmOnlinePaidSubmitting = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = "按此金额确认收款";
    }
  }
}

async function confirmOnlineOrderPaid(orderId) {
  if (!requirePosCapability("online_orders_operate", "确认线上订单收款")) return;
  if (navigator.onLine === false) {
    showPosToast("当前离线，请联网后操作", "warn");
    return;
  }
  if (!isPosStaffLoggedIn()) {
    requirePosStaffAuth("确认线上订单收款");
    return;
  }
  const target = onlineIncomingOrders.find(o => Number(o.id) === Number(orderId)) || null;
  const existingMethod = String(target?.payment_method || "").trim();

  // 1) 收款机已精准核验到账：一键直通确认，自动落库渠道与实收金额
  if (target && target.pay_match_status === "matched") {
    try {
      const paidAtIso = new Date().toISOString();
      const patchBody = { is_paid: true, paid_at: paidAtIso };
      if (!existingMethod) {
        const ch = String(target.pay_matched_channel || "").trim();
        const cur = String(target.pay_matched_currency || "").toUpperCase();
        const amt = roundPosMoney2(target.pay_matched_amount || 0);
        if (cur === "CNY" && amt > 0) {
          const usedFx = Number(target.pay_promo_fx_rate || 0) > 0 ? Number(target.pay_promo_fx_rate) : getPosCnyToRubRate();
          patchBody.payment_method = ch === "微信" ? "微信" : "支付宝";
          patchBody.pay_currency = "CNY";
          patchBody.paid_amount_cny = amt;
          patchBody.fx_rate = usedFx;
          patchBody.paid_amount_rub = roundPosMoney2(amt * usedFx);
        } else if (cur === "RUB" && amt > 0) {
          patchBody.payment_method = "卢布转账";
          patchBody.pay_currency = "RUB";
          patchBody.paid_amount_rub = amt;
        }
      }
      const r = await executePosConfirmOnlinePaidPatch(orderId, patchBody);
      if (!r.ok) showPosToast(`确认收款失败：${r.error}`, "error");
    } catch (e) {
      showPosToast("确认收款失败，请稍后重试", "error");
    }
    return;
  }

  // 2) 弹出一步选渠道弹窗，自动带入立减后实收金额
  if (target && document.getElementById("posConfirmOnlinePaidModal")) {
    openPosConfirmOnlinePaidModal(orderId);
    return;
  }

  try {
    const r = await executePosConfirmOnlinePaidPatch(orderId, { is_paid: true, paid_at: new Date().toISOString() });
    if (!r.ok) showPosToast(`确认收款失败：${r.error}`, "error");
  } catch (e) {
    showPosToast("确认收款失败，请稍后重试", "error");
  }
}

async function markOnlineOrderDone(orderId) {
  if (!requirePosCapability("online_orders_operate", "完成线上订单出餐")) return;
  if (navigator.onLine === false) {
    showPosToast("当前离线，请联网后操作", "warn");
    return;
  }
  try {
    let ok = false;
    let errMsg = "权限不足";
    if (!isPosStaffLoggedIn()) {
      requirePosStaffAuth("完成线上订单出餐");
      return;
    }
    const res = await authFetch(`${SUPABASE_URL}/orders?id=eq.${Number(orderId)}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ status: "done" })
    });
    ok = res.ok;
    if (!ok) {
      const err = await res.json().catch(() => ({}));
      errMsg = err.message || errMsg;
    }
    if (!ok) {
      showPosToast(`出餐核销失败：${errMsg}`, "error");
      return;
    }
    const target = onlineIncomingOrders.find(o => Number(o.id) === Number(orderId));
    if (target) target.status = "done";
    updateOnlineOrderBadgeUI();
    await renderTodayOrdersTable();
    showPosToast("线上订单已标记出餐完成", "success");
  } catch (e) {
    showPosToast("操作失败，请稍后重试", "error");
  }
}

async function deleteOnlineDebugOrder(orderId) {
  if (!requirePosCapability("online_orders_operate", "删除线上调试单")) return;
  if (navigator.onLine === false) {
    showPosToast("当前离线，请联网后操作", "warn");
    return;
  }
  if (!isPosStaffLoggedIn()) {
    requirePosStaffAuth("删除线上调试单");
    return;
  }
  const oid = Number(orderId);
  const target = onlineIncomingOrders.find(o => Number(o.id) === oid);
  if (!target) {
    showPosToast("未找到该线上订单", "warn");
    return;
  }
  if (!isPosDebugOrderRow(target)) {
    showPosToast("仅允许删除调试单，正式顾客订单不可直接删除", "warn");
    return;
  }
  const label = target.order_no || `#${oid}`;
  if (!confirm(`确定要永久删除线上调试单 [${label}] 吗？删除后无法恢复。`)) return;

  try {
    const res = await authFetch(`${SUPABASE_URL}/orders?id=eq.${oid}`, {
      method: "DELETE",
      headers: {
        ...HEADERS,
        Prefer: "return=representation"
      }
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      showPosToast(`删除调试单失败：${err.message || `HTTP ${res.status}`}`, "error");
      return;
    }
    const deletedRows = await res.json().catch(() => []);
    if (!Array.isArray(deletedRows) || deletedRows.length === 0) {
      showPosToast("删除未生效：当前账号缺少「清理调试单」权限，请使用店主账号或在后台开通权限", "error", 5200);
      return;
    }
    onlineIncomingOrders = onlineIncomingOrders.filter(o => Number(o.id) !== oid);
    viewedOnlineOrderIds.delete(oid);
    unreadHighlightOnlineIds.delete(oid);
    updateOnlineOrderBadgeUI();
    await renderTodayOrdersTable();
    showPosToast(`已删除线上调试单 [${label}]`, "success");
  } catch (e) {
    showPosToast("删除调试单失败，请稍后重试", "error");
  }
}

async function handleTodayOrdersHeaderAction() {
  if (todayOrdersFilter === "online") {
    await fetchOnlineIncomingOrders(true);
  } else {
    await triggerManualSync(true);
  }
}

function normalizeOrdersFilterMode(mode) {
  if (mode === "pending" || mode === "online") return mode;
  return "all";
}

function syncOrdersModalFilterButtonsUI() {
  const canLocal = hasPosCapability("local_orders_view");
  const canOnline = hasPosCapability("online_orders_listen");
  const allBtn = document.getElementById("btnFilterOrdersAll");
  const pendBtn = document.getElementById("btnFilterOrdersPending");
  const onBtn = document.getElementById("btnFilterOrdersOnline");
  if (allBtn) {
    allBtn.style.display = canLocal ? "" : "none";
    allBtn.classList.toggle("active", todayOrdersFilter === "all");
  }
  if (pendBtn) {
    pendBtn.style.display = canLocal ? "" : "none";
    pendBtn.classList.toggle("active", todayOrdersFilter === "pending");
  }
  if (onBtn) {
    onBtn.style.display = canOnline ? "" : "none";
    onBtn.classList.toggle("active", todayOrdersFilter === "online");
  }
}

async function setOrdersModalFilter(mode) {
  const normalized = normalizeOrdersFilterMode(mode);
  if (normalized === "online" && !requirePosCapability("online_orders_listen", "查看今日线上来单")) return;
  if (normalized !== "online" && !requirePosCapability("local_orders_view", "查看本地账单流水")) return;
  todayOrdersFilter = normalized;
  syncOrdersModalFilterButtonsUI();
  if (todayOrdersFilter === "online") {
    await fetchOnlineIncomingOrders(false);
    captureAndMarkOnlineOrdersViewed();
  } else {
    unreadHighlightOnlineIds.clear();
  }
  await renderTodayOrdersTable();
}

async function openTodayOrdersModal(filterMode = "all") {
  let normalized = normalizeOrdersFilterMode(filterMode);
  if (normalized === "online") {
    if (!requirePosCapability("online_orders_listen", "查看今日线上来单")) return;
  } else if (!hasPosCapability("local_orders_view")) {
    if (!requirePosCapability("local_orders_view", "查看营业流水与本地订单")) return;
  }
  todayOrdersFilter = normalized;
  syncOrdersModalFilterButtonsUI();
  unreadHighlightOnlineIds.clear();
  document.getElementById("todayOrdersModal").classList.add("open");
  if (todayOrdersFilter === "online") {
    await fetchOnlineIncomingOrders(false);
    captureAndMarkOnlineOrdersViewed();
  }
  await renderTodayOrdersTable();
}

function isOrderInMoscowToday(o, todayMsk = getMoscowTodayDateStr()) {
  if (!o || !o.created_at) return false;
  const d = new Date(o.created_at);
  if (Number.isNaN(d.getTime())) return false;
  return getMoscowTodayDateStr(d) === todayMsk;
}

function formatOnlineOrderTime(iso) {
  if (!iso) return "-";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "-";
    const mskDay = getMoscowTodayDateStr(d);
    const todayMsk = getMoscowTodayDateStr();
    const timeStr = d.toLocaleTimeString("zh-CN", { timeZone: "Europe/Moscow", hour12: false });
    return mskDay === todayMsk ? timeStr : `${mskDay.slice(5)} ${timeStr}`;
  } catch (e) {
    return new Date(iso).toLocaleTimeString();
  }
}

async function renderTodayOrdersTable() {
  const todayMsk = getMoscowTodayDateStr();
  const allOrders = await idbGetAllOrders();
  allOrders.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
  // 未上传订单包含所有尚未备份上云的本地单（含往日遗留）；"所有本地订单"仅显示当天本地单 + 往日未上传单
  const pending = allOrders.filter(o => !o.synced);
  const todayOrPendingLocal = allOrders.filter(o => !o.synced || isOrderInMoscowToday(o, todayMsk));

  const summaryEl = document.getElementById("todayOrdersBannerSummary");
  const lastEl = document.getElementById("todayLastSyncText");
  const actionBtn = document.getElementById("btnTodayOrdersAction");
  const tbody = document.getElementById("todayOrdersTableBody");

  updateOnlineOrderBadgeUI();

  if (todayOrdersFilter === "online") {
    const todayOnline = onlineIncomingOrders.filter(o => isOrderInMoscowToday(o, todayMsk));
    const activeOnline = todayOnline.filter(o => o.status !== "done" && o.status !== "cancelled").length;
    if (summaryEl) {
      const hiddenDebugBadge = (!isPosDebugMode && hiddenOnlineDebugCount > 0)
        ? `<span style="color:#CBD5E1;">|</span><span style="color:#6D28D9;">另有 <b>${hiddenOnlineDebugCount}</b> 笔调试单已隐藏</span>`
        : "";
      summaryEl.innerHTML = `<span>今日线上来单 · 共 <b>${todayOnline.length}</b> 单</span><span style="color:#CBD5E1;">|</span><span>待处理 <b style="color:${activeOnline > 0 ? "#DC2626" : "#16A34A"};">${activeOnline}</b> 单</span>${hiddenDebugBadge}`;
    }
    if (lastEl) {
      lastEl.textContent = "展示今日顾客线上点单，按时间从晚到早排列";
    }
    if (actionBtn) {
      actionBtn.className = "orders-action-btn primary";
      actionBtn.innerHTML = `${posPencilIcon("refresh")} 刷新线上来单`;
    }
    if (!tbody) return;

    if (!hasPosCapability("online_orders_listen")) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:26px;">当前未登录模式未开通线上来单权限，请先登录员工账号</td></tr>`;
      return;
    }
    if (isPosOfflineAuthSession()) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#b45309;padding:26px;">当前为离线登录状态，无法拉取云端线上来单。<button type="button" class="pos-btn-top" style="margin-left:8px;padding:4px 10px;background:#FFF7ED;color:#C2410C;border-color:#FDBA74;" onclick="openPosLoginModal(true)">重新联网登录</button></td></tr>`;
      return;
    }
    if (!todayOnline.length) {
      if (!isPosDebugMode && hiddenOnlineDebugCount > 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#64748b;padding:26px;">今日暂无正式线上来单，但检测到 <b style="color:#6D28D9;">${hiddenOnlineDebugCount}</b> 笔顾客端「调试单」因未开启 POS 调试模式被隐藏。<button type="button" class="pos-btn-top" style="margin-left:8px;padding:4px 10px;background:#EDE9FE;color:#6D28D9;border-color:#C4B5FD;" onclick="openPosDebugAuthModal()">开启 POS 调试模式查看</button></td></tr>`;
      } else {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:26px;">今日暂无顾客线上来单</td></tr>`;
      }
      return;
    }

    const sortedOnline = [...todayOnline].sort((a, b) => {
      const ta = new Date(a.created_at || 0).getTime();
      const tb = new Date(b.created_at || 0).getTime();
      if (tb !== ta) return tb - ta;
      return Number(b.id || 0) - Number(a.id || 0);
    });

    tbody.innerHTML = sortedOnline.map(o => {
      const oid = Number(o.id || 0);
      const isUnreadFlash = unreadHighlightOnlineIds.has(oid);
      const dishSummary = formatOnlineOrderItemsList(o.items).join("，") || "-";
      const tableText = o.dining_mode === "courier"
        ? "Yandex 速递"
        : (o.dining_mode === "takeaway"
          ? (o.table_num && o.table_num !== "外卖" ? `${escHtml(o.table_num)} (外卖)` : "外卖")
          : `${escHtml(o.table_num || "1号桌")} (堂食)`);
      const resolvedMem = o.member_id ? resolveMemberMetaById(o.member_id) : null;
      const displayCustomerName = (resolvedMem && resolvedMem.name) || o.member_name || o.nickname || "";
      const displayCustomerTag = displayCustomerName
        ? `${o.member_id ? "会员" : "顾客"}:${escHtml(displayCustomerName)}`
        : "";
      const displayPhone = o.customer_phone || (resolvedMem && resolvedMem.phone) || "";
      const extraTags = [
        displayCustomerTag,
        displayPhone ? `电话:${escHtml(displayPhone)}` : "",
        o.spice ? `辣度:${escHtml(o.spice)}` : "",
        o.note ? `备注:${escHtml(o.note)}` : ""
      ].filter(Boolean).join(" · ");
      const proofSafe = safeHttpUrl(o.payment_proof_url);
      const payStatusBadge = o.is_paid
        ? `<span class="pos-tag" style="background:#DCFCE7;color:#15803D;border-color:#86EFAC;">已收款</span>`
        : `<span class="pos-tag" style="background:#FEF3C7;color:#B45309;border-color:#FDE68A;">待收款</span>`;
      const cancelledBadge = o.status === "cancelled"
        ? `<span class="pos-tag offline">已取消</span>`
        : "";
      const printCount = getOrderPrintCount("online", oid);
      const printStatusBadge = printCount > 0
        ? `<span class="pos-tag" style="background:#ECFDF5;color:#047857;border-color:#6EE7B7;">已打印小票${printCount > 1 ? `(${printCount}次)` : ""}</span>`
        : `<span class="pos-tag" style="background:#F8FAFC;color:#64748B;border-color:#CBD5E1;">未打印小票</span>`;
      const printBtnLabel = printCount > 0
        ? `重打${formatReceiptCopyLabel(printCount + 1)}`
        : "打小票";

      const actionBtns = [];
      if (hasPosCapability("online_orders_operate")) {
        if (!o.is_paid && o.status !== "cancelled") {
          actionBtns.push(`<button type="button" class="pos-btn-top" style="padding:4px 8px;font-size:11.5px;background:#FFF7ED;color:#C2410C;border-color:#FDBA74;" onclick="confirmOnlineOrderPaid(${oid})">确认收款</button>`);
        }
      }
      actionBtns.push(`<button type="button" class="pos-btn-top" style="padding:4px 8px;font-size:11.5px;background:#EFF6FF;color:#1D4ED8;border-color:#93C5FD;" onclick="reprintOnlineOrder(${oid})">${printBtnLabel}</button>`);
      if (hasPosCapability("online_orders_operate") && isPosDebugOrderRow(o)) {
        actionBtns.push(`<button type="button" class="pos-btn-top pos-btn-danger" style="padding:4px 8px;font-size:11.5px;" onclick="deleteOnlineDebugOrder(${oid})">删除调试单</button>`);
      }
      if (!actionBtns.length) {
        actionBtns.push(`<span style="font-size:11.5px;color:#94a3b8;">${hasPosCapability("online_orders_operate") ? "已处理" : "仅查看"}</span>`);
      }

      const rawPayMethod = String(o.payment_method || "").trim();
      const paidRubNum = Number(o.paid_amount_rub || 0);
      const paidCnyNum = Number(o.paid_amount_cny || 0);
      const totalRubNum = Number(o.total_price || 0);
      const effFx = Number(o.fx_rate || 0) > 0 ? Number(o.fx_rate) : Number(o.pay_promo_fx_rate || 0);
      const isPureCny = (String(o.pay_currency || "").toUpperCase() === "CNY" || /^(微信|支付宝)$/.test(rawPayMethod)) && paidCnyNum > 0;
      const hasRubActualDiff = !isPureCny && paidRubNum > 0 && Math.abs(paidRubNum - totalRubNum) >= 0.01;
      let priceCellHtml = `<b style="color:#C86D14;">${o.total_price} ₽</b>`;
      if (o.is_paid && isPureCny) {
        const eqRub = paidRubNum > 0 ? paidRubNum : (effFx > 0 ? roundPosMoney2(paidCnyNum * effFx) : totalRubNum);
        priceCellHtml = `<b style="color:#047857;">¥ ${paidCnyNum.toFixed(2)}</b><div style="font-size:10.5px;color:#64748B;">折合 ${eqRub} ₽</div>`;
      } else if (o.is_paid && hasRubActualDiff) {
        priceCellHtml = `<b style="color:#047857;">${roundPosMoney2(paidRubNum)} ₽</b><div style="font-size:10.5px;color:#94A3B8;text-decoration:line-through;">${o.total_price} ₽</div>`;
      } else if (!o.is_paid) {
        const pHints = [];
        if (Number(o.pay_promo_rub || 0) > 0 && Number(o.pay_payable_rub || 0) > 0) pHints.push(`${roundPosMoney2(o.pay_payable_rub)}₽`);
        if (Number(o.pay_promo_cny || 0) > 0 && Number(o.pay_payable_cny || 0) > 0) pHints.push(`¥${roundPosMoney2(o.pay_payable_cny)}`);
        if (pHints.length) {
          priceCellHtml = `<b style="color:#C86D14;">${o.total_price} ₽</b><div style="font-size:10.5px;color:#B45309;font-weight:700;">立减 ${pHints.join(" / ")}</div>`;
        }
      }
      const listenerMatchBadge = o.pay_match_status === "matched"
        ? `<span class="pos-tag" style="background:#ECFDF5;color:#047857;border-color:#6EE7B7;">收款机已核验</span>`
        : "";

      return `
        <tr class="pos-order-row-clickable${isUnreadFlash ? " pos-online-row-unread" : ""}" data-order-kind="online" data-order-id="${oid}" onclick="handlePosOrderRowClick(event, 'online', ${oid})">
          <td>
            <b>${escHtml(o.order_no || ("#" + o.id))}</b>
          </td>
          <td>${escHtml(formatOnlineOrderTime(o.created_at))}</td>
          <td>
            <div>${tableText}</div>
            ${extraTags ? `<div style="font-size:11px;color:#64748B;margin-top:2px;">${extraTags}</div>` : ""}
          </td>
          <td style="max-width:240px;"><div class="pos-dish-summary-clamp" title="${escHtml(dishSummary)}">${escHtml(dishSummary)}</div></td>
          <td>
            <div>${escHtml(rawPayMethod || "线上点单")}</div>
            ${proofSafe ? `<a href="${proofSafe}" target="_blank" rel="noopener noreferrer" style="font-size:11px;color:#2563EB;text-decoration:underline;">查看转账凭证</a>` : ""}
          </td>
          <td>${priceCellHtml}</td>
          <td>
            <div class="pos-status-tags">
              ${payStatusBadge}
              ${listenerMatchBadge}
              ${printStatusBadge}
              ${cancelledBadge}
              ${isUnreadFlash ? '<span class="pos-tag" data-unread-badge="1" style="background:#EA580C;color:#FFFFFF;border-color:#C2410C;">新单未读</span>' : ""}
              ${isPosDebugOrderRow(o) ? '<span class="pos-tag" style="background:#EDE9FE;color:#6D28D9;border-color:#C4B5FD;">调试单</span>' : ""}
            </div>
          </td>
          <td style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">${actionBtns.join("")}</td>
        </tr>
      `;
    }).join("");
    return;
  }

  const olderPendingCount = pending.filter(o => !isOrderInMoscowToday(o, todayMsk)).length;
  if (summaryEl) {
    summaryEl.innerHTML = `<span>今日本地订单 <b id="todayLocalCount">${todayOrPendingLocal.length}</b> 单</span><span style="color:#CBD5E1;">|</span><span>未上传 <b id="todayPendingCount" style="color:${pending.length > 0 ? "#D97706" : "#16A34A"};">${pending.length}</b> 单</span>${olderPendingCount > 0 ? ` <span style="color:#D97706;font-size:12px;">(含往日未传 ${olderPendingCount} 单)</span>` : ""}`;
  } else {
    const localEl = document.getElementById("todayLocalCount");
    const pendEl = document.getElementById("todayPendingCount");
    if (localEl) localEl.textContent = todayOrPendingLocal.length;
    if (pendEl) pendEl.textContent = pending.length;
  }
  if (actionBtn) {
    actionBtn.className = pending.length > 0 ? "orders-action-btn primary" : "orders-action-btn";
    actionBtn.textContent = "立即备份未传订单";
  }
  if (lastEl) {
    lastEl.textContent = posSyncState.last_uploaded_order_id
      ? `最近备份：${posSyncState.last_uploaded_order_id} (${posSyncState.last_uploaded_at || ""})`
      : `每日 ${getPosAutoSyncTimeLabel()} 自动同步，支持随时手动备份`;
  }

  const listToShow = todayOrdersFilter === "pending" ? pending : todayOrPendingLocal;
  if (!tbody) return;

  if (!listToShow.length) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:26px;">${todayOrdersFilter === "pending" ? "暂无未上传的本地订单" : "今日暂无本地订单"}</td></tr>`;
    return;
  }

  tbody.innerHTML = listToShow.map(o => {
    const isOlderPending = !o.synced && !isOrderInMoscowToday(o, todayMsk);
    const printCount = getOrderPrintCount("pos", o.order_no);
    const printedBadge = printCount > 0
      ? ` <span class="pos-tag" style="background:#ECFDF5;color:#047857;border-color:#6EE7B7;">已打印小票${printCount > 1 ? `(${printCount}次)` : ""}</span>`
      : "";
    const printBtnLabel = printCount > 0
      ? `重打${formatReceiptCopyLabel(printCount + 1)}`
      : "打小票";
    return `
    <tr class="pos-order-row-clickable" data-order-kind="local" data-order-no="${escHtml(o.order_no)}" onclick="handlePosOrderRowClick(event, 'local', '${escHtml(o.order_no)}')">
      <td>
        <b>${escHtml(o.order_no)}</b>
      </td>
      <td>${escHtml(formatOnlineOrderTime(o.created_at))}</td>
      <td>${o.dining_mode === "takeaway" ? (o.table_num && o.table_num !== "外卖" ? `${escHtml(o.table_num)} (外卖)` : "外卖") : `${escHtml(o.table_num || "1号桌")} (堂食)`}</td>
      <td style="max-width:240px;"><div class="pos-dish-summary-clamp" title="${escHtml(o.dish_summary || "-")}">${escHtml(o.dish_summary || "-")}</div></td>
      <td>${escHtml(o.payment_method)}</td>
      <td>${
        o.pay_currency === "CNY" && Number(o.paid_amount_cny || 0) > 0 && !/组合支付/.test(String(o.payment_method || ""))
          ? `<b style="color:#047857;">¥ ${formatPosAmount(o.paid_amount_cny)}</b><div style="font-size:11px;color:#64748B;">汇率 1¥=${o.fx_rate || getPosCnyToRubRate()}₽</div>`
          : `<b style="color:#C86D14;">${formatPosAmount(o.total_price)} ₽</b>${o.pay_currency === "CNY" && Number(o.paid_amount_cny || 0) > 0 ? `<div style="font-size:11px;color:#047857;">含 ¥${formatPosAmount(o.paid_amount_cny)} (1¥=${o.fx_rate || getPosCnyToRubRate()}₽)</div>` : ""}`
      }</td>
      <td>
        <div class="pos-status-tags">
          <span class="pos-tag ${o.synced ? "online" : "offline"}">
            ${o.synced ? "已上云" : "未上传"}
          </span>
          ${o.member_deduct_offline && !o.member_deduct_synced && o.status !== "cancelled" ? '<span class="pos-tag" style="background:#FFFBEB;color:#B45309;border-color:#F59E0B;">离线扣卡·待核销</span>' : ""}
          ${o.status === "cancelled" ? '<span class="pos-tag offline">已取消</span>' : ""}
          ${Number(o.recheckout_count || 0) > 0 ? '<span class="pos-tag" style="background:#FFF7ED;color:#C2410C;border-color:#FDBA74;">已反结账</span>' : ""}
          ${printedBadge}
          ${isOlderPending ? '<span class="pos-tag" style="background:#FEF3C7;color:#B45309;border-color:#F59E0B;">往日未传</span>' : ""}
          ${o.is_test ? '<span class="pos-tag" style="background:#EDE9FE;color:#6D28D9;border-color:#C4B5FD;">调试单</span>' : ""}
        </div>
      </td>
      <td style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">
        <button type="button" class="pos-btn-top" style="padding:4px 8px;font-size:11.5px;background:#EFF6FF;color:#1D4ED8;border-color:#93C5FD;" data-order-no="${escHtml(o.order_no)}" onclick="reprintLocalOrder(this.dataset.orderNo)">${printBtnLabel}</button>
        ${o.status === "cancelled"
          ? `<span style="font-size:11.5px;color:#94a3b8;">已作废</span>`
          : `<button type="button" class="pos-btn-top" style="padding:4px 8px;font-size:11.5px;background:#FFF7ED;color:#C2410C;border-color:#FDBA74;" data-order-no="${escHtml(o.order_no)}" onclick="startPosRecheckout(this.dataset.orderNo)">反结账</button><button type="button" class="pos-btn-top pos-btn-danger" style="padding:4px 8px;font-size:11.5px;" data-order-no="${escHtml(o.order_no)}" onclick="cancelPosLocalOrder(this.dataset.orderNo)">取消作废</button>`
        }
      </td>
    </tr>
  `;
  }).join("");
}

// 取消/作废 POS 本地订单（保留记录并标为 cancelled，不纳入菜品与收入统计；若扣过会员余额则先退回）
async function cancelPosLocalOrder(orderNo) {
  if (!requirePosCapability("orders_cancel", "取消/作废订单")) return;
  const all = await idbGetAllOrders();
  const target = all.find(o => o.order_no === orderNo);
  if (!target) return;
  if (target.status === "cancelled") {
    showPosToast(`订单 [${orderNo}] 已处于作废状态`, "info");
    return;
  }
  if (recheckoutState && recheckoutState.originalOrder && recheckoutState.originalOrder.order_no === orderNo) {
    alert("该订单正在点单台反结账修改中，请先完成结账或点击「放弃反结账」后再作废。");
    return;
  }

  const memDeduct = Number(target.member_deduct_amount || 0);
  const needsRealRefund = Boolean(target.member_id && memDeduct > 0);

  if (target.synced) {
    if (isPosEffectivelyOffline() || isPosOfflineAuthSession()) {
      alert("该订单已上传至云端，作废需要联网且使用在线账号操作。");
      return;
    }
    const tip = needsRealRefund
      ? `确定作废已上云订单 [${orderNo}]（${formatPosAmount(target.total_price)} ₽）吗？\n作废后记录保留可查，但不计入菜品与营业收入统计，并将自动退回会员余额 ${memDeduct.toFixed(1)} ₽。`
      : `确定作废已上云订单 [${orderNo}]（${formatPosAmount(target.total_price)} ₽）吗？\n作废后记录保留可查，但不计入菜品与营业收入统计。`;
    if (!confirm(tip)) return;

    try {
      const res = await authFetch(`${SUPABASE_URL}/rpc/pos_cancel_order`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({ p_order_no: orderNo, p_reason: "POS前台作废" })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || (data && data.ok === false)) {
        alert(`作废失败：${(data && (data.message || data.error)) || `HTTP ${res.status}`}`);
        return;
      }
      if (Number(data && data.refunded_amount) > 0) {
        await refreshMembersCache(false);
      }
    } catch (e) {
      alert(`作废失败：${(e && e.message) || "网络异常"}`);
      return;
    }
  } else {
    const isUnsyncedOfflineMem = Boolean(target.member_deduct_offline && !target.member_deduct_synced);
    if (needsRealRefund && isUnsyncedOfflineMem) {
      if (!confirm(`订单 [${orderNo}] 使用了离线会员扣卡 ${memDeduct.toFixed(1)} ₽（尚未上传云端核销）。\n\n作废该单将直接撤销本地待核销扣款并恢复可用余额，且保留作废记录（不计入统计），确定继续吗？`)) {
        return;
      }
      removeOfflineMemberDeductByOrderNo(orderNo);
      target.member_deduct_offline = false;
      target.member_deduct_synced = true;
      target.member_deduct_amount = 0;
    } else if (needsRealRefund) {
      if (isPosEffectivelyOffline() || isPosOfflineAuthSession()) {
        alert("该订单曾在线扣减云端会员余额，作废退回余额需要联网并完成云端验证。");
        return;
      }
      if (!confirm(`订单 [${orderNo}] 曾实际扣减会员「${target.member_name || target.member_id}」余额 ${memDeduct.toFixed(1)} ₽。\n\n作废该单将退回 ${memDeduct.toFixed(1)} ₽ 至会员卡，并保留作废记录（不计入统计），确定继续吗？`)) {
        return;
      }
      try {
        const res = await authFetch(`${SUPABASE_URL}/rpc/pos_refund_member_for_order`, {
          method: "POST",
          headers: HEADERS,
          body: JSON.stringify({
            p_member_id: target.member_id,
            p_amount: memDeduct,
            p_order_no: orderNo,
            p_reason: "POS作废未上传订单退回余额"
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || (data && data.ok === false)) {
          alert(`作废失败：${(data && (data.message || data.error)) || "退回会员余额失败"}\n\n为确保账目安全，订单尚未作废。`);
          return;
        }
        await refreshMembersCache(false);
      } catch (e) {
        alert(`会员余额退款异常：${(e && e.message) || "网络异常"}，订单尚未作废。`);
        return;
      }
    } else {
      if (!confirm(`确定作废本地待传订单 [${orderNo}]（${formatPosAmount(target.total_price)} ₽）吗？\n作废后订单记录将保留可查，但不计入菜品与营业收入统计。`)) {
        return;
      }
    }
  }

  target.status = "cancelled";
  target.cancelled_at = new Date().toISOString();
  target.cancelled_by = getCurrentCashierDisplayName();
  await idbSaveOrder(target);

  const remain = await idbGetPendingOrders();
  posSyncState.pending_count = remain.length;
  posSyncState.has_pending_orders = remain.length > 0;
  saveSyncState();
  await renderTodayOrdersTable();
  showPosToast(`已作废订单 [${orderNo}]（记录已保留，不计入营业统计）`, "warn", 3500);
}

const cancelLocalPendingOrder = cancelPosLocalOrder;

// 工具条「反结账」入口：直接打开今日 POS 订单列表供收银员点选反结账
async function openRecheckoutOrderPicker() {
  if (!requirePosStaffAuth("反结账")) return;
  if (recheckoutState && recheckoutState.originalOrder) {
    showPosToast(`当前正在反结账修改 [${recheckoutState.originalOrder.order_no}]，修改后直接点结账，或点「清台作废」即可放弃`, "info", 3800);
    return;
  }
  await openTodayOrdersModal("pos");
  showPosToast("请在下方 POS 订单列表中点击目标订单的「反结账」按钮", "info", 3200);
}

// 反结账 v2（延迟作废 / 只读载入）：点击反结账时不改动原单与会员余额，仅将菜品载入点单台；真正结账时才原子结算
async function startPosRecheckout(orderNo) {
  if (!requirePosStaffAuth("反结账")) return;
  if (recheckoutState) {
    alert(`当前正在反结账修改 [${recheckoutState.originalOrder.order_no}]，请先完成结账或点击「清台作废」放弃当前反结账。`);
    return;
  }
  const all = await idbGetAllOrders();
  const target = all.find(o => o.order_no === orderNo);
  if (!target) {
    showPosToast("未找到该本地订单", "warn");
    return;
  }
  if (target.status === "cancelled") {
    alert("已作废的订单不能反结账。");
    return;
  }
  if (target.synced && (isPosEffectivelyOffline() || isPosOfflineAuthSession())) {
    alert("该订单已上传至云端，反结账修改需要联网且使用在线账号操作。");
    return;
  }

  if (currentCart.length > 0) {
    if (!confirm("当前点单台还有未结账菜品，反结账将覆盖当前点单台内容，是否继续？")) {
      return;
    }
  }

  const rawItems = Array.isArray(target.items) ? target.items : [];
  const origNonFeeItems = [];
  for (const it of rawItems) {
    if (!it || it.is_fee || it.name_zh === "打包费") continue;
    const enriched = resolvePosItemWithMenuCategory(it);
    const baseItem = {
      dish_id: Number(it.id || it.dish_id || 0),
      name_zh: it.name_zh || it.name || "菜品",
      name_ru: it.name || it.name_zh || "",
      category_zh: enriched.category_zh || "",
      category: enriched.category || "",
      price: Number(it.price || 0),
      qty: Math.max(1, Number(it.qty || 1)),
      remark: String(it.spice || it.remark || "").trim()
    };
    if (isPosSplitRowDish(baseItem) && baseItem.qty > 1) {
      const n = Math.floor(baseItem.qty);
      for (let k = 0; k < n; k++) {
        origNonFeeItems.push({ ...baseItem, qty: 1 });
      }
    } else {
      origNonFeeItems.push(baseItem);
    }
  }

  const parsedLegs = parseOriginalOrderPaymentLegs(target);

  recheckoutState = {
    originalOrder: JSON.parse(JSON.stringify(target)),
    origItems: JSON.parse(JSON.stringify(origNonFeeItems)),
    origLegs: parsedLegs,
    memberVerifyDone: false,
    memberVerifyError: "",
    origMemVerifiedPaid: 0,
    origMemLiveBalance: null,
    refundChannel: "cash"
  };

  currentCart = origNonFeeItems.map(it => ({ ...it }));
  currentSelectedCartIdx = currentCart.length ? 0 : -1;
  currentOrderDinersCount = (target.diners_count !== undefined && target.diners_count !== null && target.diners_count !== "" && Number.isInteger(Number(target.diners_count)))
    ? Number(target.diners_count)
    : null;

  // 恢复堂食/外卖与桌号
  setDiningMode(target.dining_mode === "takeaway" ? "外卖" : "堂食");
  if (target.dining_mode !== "takeaway") {
    const tblEl = document.getElementById("posTableInput");
    if (tblEl && target.table_num) {
      tblEl.value = target.table_num;
    }
  }

  // 恢复会员绑定（仅只读恢复，不退不扣）
  if (target.member_id) {
    const foundMem = (cachedMembersList || []).find(m => Number(m.id) === Number(target.member_id));
    activeMember = foundMem || {
      id: target.member_id,
      name: target.member_name || `会员#${target.member_id}`,
      phone: target.customer_phone || "",
      discount_rate: 100,
      balance: Number(target.member_balance_after || 0)
    };
  } else {
    activeMember = null;
  }

  const rcBanner = document.getElementById("posRecheckoutBanner");
  const rcText = document.getElementById("posRecheckoutBannerText");
  if (rcBanner && rcText) {
    rcText.textContent = `正在反结账修改单：${orderNo}（原金额 ${formatPosAmount(target.total_price)} ₽ · 清台即放弃，原单未改动）`;
    rcBanner.style.display = "flex";
  }

  closeTodayOrdersModal();
  updateMemberUI();
  renderCart();
  updateNextOrderPreview();
  showPosToast(`已将订单 [${orderNo}] 载入点单台，修改后点击结账核算差额；清台即可放弃`, "info", 4200);
}

async function cancelRecheckoutMode() {
  if (!recheckoutState || !recheckoutState.originalOrder) return;
  const orig = recheckoutState.originalOrder;
  if (!confirm(`确定清空点单台并放弃反结账 [${orig.order_no}] 吗？原订单与会员余额均未发生任何改动。`)) return;

  recheckoutState = null;
  const rcBanner = document.getElementById("posRecheckoutBanner");
  if (rcBanner) rcBanner.style.display = "none";
  currentCart = [];
  currentSelectedCartIdx = -1;
  activeMember = null;
  currentOrderDinersCount = null;
  updateMemberUI();
  renderCart();
  updateNextOrderPreview();
  showPosToast(`已放弃反结账，原单 [${orig.order_no}] 保持不变`, "info");
}

function closeTodayOrdersModal() {
  closePosOrderDetailModal();
  document.getElementById("todayOrdersModal").classList.remove("open");
  unreadHighlightOnlineIds.clear();
}

function acknowledgeOnlineOrderUnread(oid, rowEl = null) {
  const numId = Number(oid || 0);
  if (!numId) return;
  if (unreadHighlightOnlineIds.has(numId)) {
    unreadHighlightOnlineIds.delete(numId);
  }
  const targetRow = rowEl || document.querySelector(`#todayOrdersTableBody tr[data-order-kind="online"][data-order-id="${numId}"]`);
  if (targetRow) {
    targetRow.classList.remove("pos-online-row-unread");
    targetRow.querySelectorAll('[data-unread-badge="1"]').forEach(el => el.remove());
  }
}

async function handlePosOrderRowClick(event, kind, idOrNo) {
  if (event && event.target && event.target.closest("button, a, input, select, textarea, label")) {
    return;
  }
  const rowEl = event && event.currentTarget ? event.currentTarget : null;
  if (kind === "online") {
    acknowledgeOnlineOrderUnread(idOrNo, rowEl);
  }
  await openPosOrderDetailModal(kind, idOrNo);
}

function closePosOrderDetailModal() {
  const modal = document.getElementById("posOrderDetailModal");
  if (modal) modal.classList.remove("open");
}

async function openPosOrderDetailModal(kind, idOrNo) {
  const modal = document.getElementById("posOrderDetailModal");
  const titleEl = document.getElementById("posOrderDetailTitle");
  const bodyEl = document.getElementById("posOrderDetailBody");
  if (!modal || !titleEl || !bodyEl) return;

  let order = null;
  if (kind === "online") {
    const oid = Number(idOrNo || 0);
    order = onlineIncomingOrders.find(o => Number(o.id || 0) === oid) || null;
  } else {
    const all = await idbGetAllOrders();
    order = all.find(o => String(o.order_no || "") === String(idOrNo || "")) || null;
  }
  if (!order) {
    showPosToast("未找到该订单详情", "warn");
    return;
  }

  const orderNo = order.order_no || ("#" + order.id);
  titleEl.textContent = `订单详情 · ${orderNo}`;

  const tableText = order.dining_mode === "courier"
    ? "Yandex 速递"
    : (order.dining_mode === "takeaway"
      ? (order.table_num && order.table_num !== "外卖" ? `${order.table_num} (外卖)` : "外卖")
      : `${order.table_num || "1号桌"} (堂食)`);

  const resolvedMem = order.member_id ? resolveMemberMetaById(order.member_id) : null;
  const customerName = (resolvedMem && resolvedMem.name) || order.member_name || order.nickname || "";
  const customerPhone = order.customer_phone || (resolvedMem && resolvedMem.phone) || "";
  const items = Array.isArray(order.items) ? order.items : [];
  const hasPerItemSpice = items.some(it => Boolean(it && String(it.spice || "").trim()));

  const itemsHtml = items.length
    ? items.map(it => {
        const name = it.name_zh || it.name || it.title || "菜品";
        const qty = Number(it.qty || it.quantity || 1);
        const unitPrice = Number(it.price ?? it.unit_price ?? 0);
        const spiceText = String(it.spice || "").trim();
        const rawRemark = String(it.remark || it.note || "").trim();
        const extraRemark = rawRemark && rawRemark !== spiceText ? rawRemark : "";
        const specParts = [
          it.spec || it.variant || "",
          extraRemark,
          Array.isArray(it.options) ? it.options.join(" / ") : ""
        ].filter(Boolean).join(" · ");
        const lineTotal = unitPrice > 0 ? `${formatPosAmount(unitPrice * qty)} ₽` : "";
        return `
          <div class="pos-order-detail-item-row">
            <div style="min-width:0;">
              <div style="font-weight:700;color:#0F172A;display:flex;align-items:center;flex-wrap:wrap;gap:6px;">
                <span>${escHtml(name)} <span style="color:#EA580C;">×${qty}</span></span>
                ${spiceText ? `<span class="pos-tag" style="background:#FEF2F2;color:#B91C1C;border-color:#FECACA;">${escHtml(spiceText)}</span>` : ""}
                ${specParts ? `<span style="font-size:12px;font-weight:500;color:#64748B;">${escHtml(specParts)}</span>` : ""}
              </div>
            </div>
            <div style="font-weight:700;color:#334155;white-space:nowrap;">${lineTotal}</div>
          </div>
        `;
      }).join("")
    : `<div class="pos-order-detail-item-row"><span style="color:#64748B;">${escHtml(order.dish_summary || "暂无菜品明细")}</span></div>`;

  const pkgFee = Number(order.packaging_fee || 0);
  const discountAmt = Number(order.discount_amount || 0);
  const itemsSubtotal = Number(order.items_subtotal || 0);
  const proofSafe = safeHttpUrl(order.payment_proof_url);

  bodyEl.innerHTML = `
    <div class="pos-order-detail-meta">
      <div><b>下单时间：</b>${escHtml(formatOnlineOrderTime(order.created_at))}</div>
      <div><b>桌号/模式：</b>${escHtml(tableText)}</div>
      ${(order.diners_count !== undefined && order.diners_count !== null && order.diners_count !== "") ? `<div><b>就餐人数：</b>${Number(order.diners_count) === 0 ? "0 人（加单/添饭）" : `${Number(order.diners_count)} 人`}</div>` : ""}
      <div><b>支付方式：</b>${escHtml(order.payment_method || (kind === "online" ? "线上点单" : "-"))}</div>
      <div><b>支付状态：</b>${order.is_paid ? '<span style="color:#15803D;font-weight:700;">已支付</span>' : '<span style="color:#D97706;font-weight:700;">待收款</span>'}</div>
      ${customerName ? `<div><b>${order.member_id ? "会员" : "顾客"}：</b>${escHtml(customerName)}</div>` : ""}
      ${customerPhone ? `<div><b>电话：</b>${escHtml(customerPhone)}</div>` : ""}
      ${!hasPerItemSpice && order.spice ? `<div class="pos-order-detail-meta-full"><b>辣度：</b>${escHtml(order.spice)}</div>` : ""}
      ${order.note ? `<div class="pos-order-detail-meta-full"><b>备注：</b>${escHtml(order.note)}</div>` : ""}
      ${proofSafe ? `<div class="pos-order-detail-meta-full"><b>转账凭证：</b><a href="${proofSafe}" target="_blank" rel="noopener noreferrer" style="color:#2563EB;text-decoration:underline;">点击查看凭证</a></div>` : ""}
    </div>
    <div style="font-size:12.5px;font-weight:800;color:#475569;margin-bottom:6px;">菜品明细（共 ${items.length || 0} 项）</div>
    <div class="pos-order-detail-items">${itemsHtml}</div>
    <div class="pos-order-detail-summary">
      ${itemsSubtotal > 0 ? `<div style="display:flex;justify-content:space-between;"><span>菜品小计</span><span>${formatPosAmount(itemsSubtotal)} ₽</span></div>` : ""}
      ${pkgFee > 0 ? `<div style="display:flex;justify-content:space-between;"><span>打包费</span><span>${formatPosAmount(pkgFee)} ₽</span></div>` : ""}
      ${discountAmt > 0 ? `<div style="display:flex;justify-content:space-between;color:#15803D;"><span>优惠/折扣</span><span>-${formatPosAmount(discountAmt)} ₽</span></div>` : ""}
      <div style="display:flex;justify-content:space-between;font-weight:900;font-size:15px;color:#C86D14;padding-top:4px;border-top:1px dashed #FDBA74;">
        <span>订单总额</span>
        <span>${formatPosAmount(order.total_price)} ₽</span>
      </div>
      ${(() => {
        const pCny = Number(order.paid_amount_cny || 0);
        const pRub = Number(order.paid_amount_rub || 0);
        const fx = Number(order.fx_rate || 0) > 0 ? Number(order.fx_rate) : Number(order.pay_promo_fx_rate || 0);
        if (order.is_paid && pCny > 0) {
          const eqRub = pRub > 0 ? pRub : (fx > 0 ? roundPosMoney2(pCny * fx) : Number(order.total_price || 0));
          return `<div style="display:flex;justify-content:space-between;color:#047857;font-weight:800;margin-top:2px;"><span>实收金额（人民币）</span><span>¥ ${pCny.toFixed(2)}（折合 ${formatPosAmount(eqRub)} ₽）</span></div>`;
        }
        if (order.is_paid && pRub > 0 && Math.abs(pRub - Number(order.total_price || 0)) >= 0.01) {
          return `<div style="display:flex;justify-content:space-between;color:#047857;font-weight:800;margin-top:2px;"><span>立减后实收</span><span>${formatPosAmount(pRub)} ₽</span></div>`;
        }
        return "";
      })()}
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
      <button type="button" class="pos-btn-top" style="padding:6px 14px;" onclick="closePosOrderDetailModal()">关闭</button>
    </div>
  `;

  modal.classList.add("open");
}

// 快捷键支持 (F8 结账)
window.addEventListener("keydown", (e) => {
  if (e.key === "F8") {
    e.preventDefault();
    openCheckoutModal();
  }
});

window.addEventListener("online", () => {
  posCloudFailCount = 0;
  posCloudNextRetryAt = 0;
  posCloudReachable = true;
  posAutoSyncDeferredRetryAt = 0;
  updateNetworkStatusUI();
  updateMemberUI();
  updateAutoSyncTimeTipUI();
  showPosToast("网络已恢复连接", "success", 2200);
  runLightweightHeartbeat(true);
  if (hasCloudAuthSession()) {
    syncPosDeviceWithCloud({ mode: "auto", silent: true }).catch(() => {});
  }
  const pendingDeducts = getPendingOfflineMemberDeductsCount();
  if ((posSyncState.pending_count > 0 || pendingDeducts > 0) && !isSyncingOrders) {
    if (hasCloudAuthSession()) {
      syncPendingOrders({ isManual: false, triggerSource: "reconnect" });
    } else if (isPosOfflineAuthSession()) {
      showPosToast(`网络已恢复！本地有 ${posSyncState.pending_count} 笔待传订单${pendingDeducts > 0 ? `（含 ${pendingDeducts} 笔离线扣卡）` : ""}，请点击右上角收银员输入密码联网验证后自动上云`, "warn", 4600);
    } else {
      showPosToast(`检测到本地有 ${posSyncState.pending_count} 笔待传订单，请登录后点击「备份上云」`, "warn", 3800);
    }
  }
});
window.addEventListener("offline", () => {
  posCloudReachable = false;
  updateNetworkStatusUI();
  updateMemberUI();
  updateAutoSyncTimeTipUI();
  showPosToast("网络已断开，已切换本地离线收银（现付/刷卡/转账、会员折扣及未开线上支付会员扣卡均可用）", "warn", 4200);
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    if (posListenEnabled) requestPosWakeLock();
    runLightweightHeartbeat(true);
  } else {
    releasePosWakeLock();
  }
});

// ================= 11. POS 调试者模式（与 index.html 同步） =================
async function sha256Hex(str) {
  if (!window.crypto || !window.crypto.subtle) return "";
  const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}

function renderPosDebugBanner() {
  const banner = document.getElementById("posDebugBanner");
  if (banner) banner.style.display = isPosDebugMode ? "flex" : "none";
  const entryBtn = document.getElementById("btnPosDebugEntry");
  if (entryBtn) {
    entryBtn.style.background = isPosDebugMode ? "#6D28D9" : "";
    entryBtn.style.borderColor = isPosDebugMode ? "#A78BFA" : "";
    entryBtn.innerHTML = isPosDebugMode
      ? `<svg class="pos-ico" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg> 调试中 (点击退出)`
      : `<svg class="pos-ico" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg> 调试模式`;
  }
  updateNextOrderPreview();
}

function setPosDebugMode(enabled, opts = {}) {
  const fromSync = Boolean(opts && opts.fromSync);
  const verifiedPwd = (opts && opts.password) ? String(opts.password) : "";
  isPosDebugMode = !!enabled;
  if (!fromSync && typeof setGlobalDebugMode === "function") {
    setGlobalDebugMode(isPosDebugMode);
  }
  try {
    if (isPosDebugMode) {
      sessionStorage.setItem(DEBUG_SESSION_KEY, "1");
      if (verifiedPwd) sessionStorage.setItem("ymg_debug_pwd", verifiedPwd);
    } else {
      sessionStorage.removeItem(DEBUG_SESSION_KEY);
      sessionStorage.removeItem("ymg_debug_pwd");
    }
  } catch (e) {}
  renderPosDebugBanner();
  updateNextOrderPreview();
  if (authSession && navigator.onLine !== false) {
    fetchOnlineIncomingOrders(false).then(() => {
      if (document.getElementById("todayOrdersModal")?.classList.contains("open") && typeof renderTodayOrdersTable === "function") {
        renderTodayOrdersTable();
      }
    }).catch(() => {});
  }
}

if (typeof subscribeGlobalDebugMode === "function") {
  subscribeGlobalDebugMode((enabled) => {
    const next = Boolean(enabled);
    if (next === Boolean(isPosDebugMode)) return;
    setPosDebugMode(next, { fromSync: true });
    if (!next) {
      activeMember = null;
      updateMemberUI();
      updateCartSummary();
      refreshMembersCache(false);
      showPosToast("已同步退出 POS 调试者模式，恢复正常营业记账", "info");
    } else {
      showPosToast("已同步进入调试者模式（来自同浏览器其他标签页）", "info", 3000);
    }
  });
}

function exitPosDebugMode() {
  setPosDebugMode(false);
  try {
    const u = new URL(window.location.href);
    if (u.searchParams.has("debug")) {
      u.searchParams.delete("debug");
      window.history.replaceState({}, "", u.toString());
    }
  } catch (e) {}
  // 退出调试时恢复云端真实会员余额缓存
  activeMember = null;
  updateMemberUI();
  updateCartSummary();
  refreshMembersCache(false);
  showPosToast("已退出 POS 调试者模式，恢复正常营业记账", "info");
}

async function cleanupPosDebugData() {
  if (!isPosDebugMode) return;
  if (!confirm("确定要一键删除全部调试单及其统计数据（含本地与云端调试订单、调试记账、调试会员流水）吗？删除后将还原真实数据，无法恢复。")) return;
  try {
    // 1. 清理本地 IndexedDB 中的调试单
    let localDeleted = 0;
    try {
      const localOrders = await idbGetAllOrders();
      for (const o of (Array.isArray(localOrders) ? localOrders : [])) {
        const oid = String(o.order_no || o.id || "").trim();
        const isDbg = o.is_test === true || /^DBG/i.test(oid);
        if (isDbg && oid) {
          await idbDeleteOrder(oid);
          removeOfflineMemberDeductByOrderNo(oid);
          localDeleted += 1;
        }
      }
    } catch (e) {}

    // 1.5 重新计算待同步订单数（避免删除未上传的调试单后左上角残留 pending_count）
    try {
      const remainAfterClean = await idbGetPendingOrders();
      posSyncState.pending_count = remainAfterClean.length;
      posSyncState.has_pending_orders = remainAfterClean.length > 0;
      saveSyncState();
    } catch (e) {}

    // 2. 清理云端调试单及统计影响
    let cloudData = null;
    const pwd = (() => { try { return sessionStorage.getItem("ymg_debug_pwd") || ""; } catch (e) { return ""; } })();
    const fetchFn = (typeof hasCloudAuthSession === "function" && hasCloudAuthSession()) ? authFetch : fetch;
    const rpcRes = await fetchFn(`${SUPABASE_URL}/rpc/cleanup_all_debug_data`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_password: pwd || null })
    });
    if (rpcRes.ok) {
      cloudData = await rpcRes.json().catch(() => ({}));
      if (cloudData && cloudData.ok === false) {
        throw new Error(cloudData.error || cloudData.message || "清理失败");
      }
    } else if (rpcRes.status !== 404) {
      const errData = await rpcRes.json().catch(() => null);
      throw new Error((errData && (errData.error || errData.message)) || `HTTP ${rpcRes.status}`);
    }

    if (typeof updateTopSyncStatusUI === "function") updateTopSyncStatusUI();
    if (typeof updateNextOrderPreview === "function") updateNextOrderPreview();
    if (authSession && navigator.onLine !== false) {
      if (typeof fetchOnlineIncomingOrders === "function") fetchOnlineIncomingOrders(false);
      if (typeof refreshMembersCache === "function") refreshMembersCache(false);
    }
    const cloudOrders = Number(cloudData?.deleted_orders || 0);
    const cloudEntries = Number(cloudData?.deleted_entries || 0);
    const cloudMtx = Number(cloudData?.deleted_member_tx || 0);
    showPosToast(`已删除调试单（本地 ${localDeleted} 单 / 云端 ${cloudOrders} 单 / 记账 ${cloudEntries} 笔 / 会员流水 ${cloudMtx} 笔），真实数据已还原`, "success", 4500);
  } catch (e) {
    showPosToast("删除调试单失败：" + (e.message || "请先登录员工账号或验证调试密码"), "error", 4000);
  }
}

function handleDebugEntryClick() {
  if (isPosDebugMode) {
    exitPosDebugMode();
  } else {
    openPosDebugAuthModal();
  }
}

function openPosDebugAuthModal() {
  const modal = document.getElementById("posDebugAuthModal");
  const inp = document.getElementById("posDebugAuthInput");
  const errEl = document.getElementById("posDebugAuthErr");
  if (!modal) return;
  if (inp) inp.value = "";
  if (errEl) errEl.textContent = "";
  modal.classList.add("open");
  setTimeout(() => inp?.focus(), 60);
}

function closePosDebugAuthModal() {
  document.getElementById("posDebugAuthModal")?.classList.remove("open");
}

async function submitPosDebugAuth() {
  const inp = document.getElementById("posDebugAuthInput");
  const errEl = document.getElementById("posDebugAuthErr");
  const btn = document.getElementById("btnPosDebugSubmit");
  const pwd = (inp ? inp.value : "").trim();
  if (errEl) errEl.textContent = "";
  if (!pwd) {
    if (errEl) errEl.textContent = "请输入调试密码";
    inp?.focus();
    return;
  }

  if (btn) { btn.disabled = true; btn.textContent = "校验中..."; }
  try {
    if (navigator.onLine === false) {
      if (errEl) errEl.textContent = "调试模式需联网校验服务端调试密码，当前处于离线状态";
      return;
    }

    let passed = false;
    const res = await fetch(`${SUPABASE_URL}/rpc/verify_debug_password`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_password: pwd })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data && data.ok === true) {
      passed = true;
    }

    if (!passed) {
      if (data && data.error === "TOO_MANY_ATTEMPTS") {
        const waitSec = Number(data.retry_after || 0);
        if (errEl) errEl.textContent = waitSec > 0 ? `调试密码尝试过多，请 ${waitSec} 秒后再试` : "调试密码尝试过多，请稍后再试";
      } else {
        if (errEl) errEl.textContent = "调试密码错误，请重试";
      }
      inp?.select();
      return;
    }

    setPosDebugMode(true, { password: pwd });
    closePosDebugAuthModal();
    showPosToast("🛠️ 已进入调试者模式（测试单不计营业额、不实扣会员卡）", "info", 3500);
  } catch (e) {
    if (errEl) errEl.textContent = "校验失败，请重试";
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "验证并开启"; }
  }
}

function bindPosDebugSecretTap() {
  const target = document.getElementById("posBrandTitle");
  if (!target) return;
  let tapCount = 0;
  let tapTimer = null;
  target.addEventListener("click", () => {
    tapCount += 1;
    clearTimeout(tapTimer);
    tapTimer = setTimeout(() => { tapCount = 0; }, 1600);
    if (tapCount >= 5) {
      tapCount = 0;
      clearTimeout(tapTimer);
      handleDebugEntryClick();
    }
  });
}

// ================= 离线收银能力显性自检模块 =================
const POS_OFFLINE_CACHE_VERSION = "cod8-pos-shell-v20261213_26";
const POS_OFFLINE_CORE_ASSETS = [
  "./pos.html",
  "./assets/pos.css",
  "./assets/config.js",
  "./assets/receipt-template.js",
  "./assets/feie-wifi-guide.js",
  "./assets/pos-app.js"
];
const POS_OFFLINE_OPTIONAL_ASSETS = [
  "./mascot.png",
  "./pos-manifest.json",
  "./杨铭宇黄焖鸡吉祥鸡开场动画.webp"
];
let lastOfflineReadinessReport = null;
let lastOfflinePrecacheErrors = {};
let posOfflineAutoWarmAttempted = false;

function resolvePosAssetUrl(relPath) {
  const u = new URL(relPath, window.location.href);
  u.search = "";
  u.hash = "";
  return u.href;
}

async function warmPosOfflineShellCache(opts = {}) {
  if (!("caches" in window) || navigator.onLine === false) return { ok: false, cached: 0 };
  const forceReload = Boolean(opts && opts.forceReload);
  const errors = {};
  let cachedCount = 0;
  try {
    const cache = await window.caches.open(POS_OFFLINE_CACHE_VERSION);
    const existingKeys = (await window.caches.keys())
      .filter((k) => k.startsWith("cod8-pos-shell-"))
      .sort((a, b) => (a === POS_OFFLINE_CACHE_VERSION ? -1 : b === POS_OFFLINE_CACHE_VERSION ? 1 : b.localeCompare(a)));
    const openedCaches = await Promise.all(existingKeys.map((k) => window.caches.open(k)));

    const warmOne = async (asset, timeoutMs) => {
      const cleanHref = resolvePosAssetUrl(asset);
      if (!forceReload) {
        // 自动补全模式：已有缓存直接复用/搬运，绝不在极慢网下反复重拉全部 900KB 静态资源
        for (const c of openedCaches) {
          const hit = (await c.match(cleanHref, { ignoreSearch: true })) || (await c.match(asset, { ignoreSearch: true }));
          if (hit) {
            if (c !== cache) {
              await cache.put(cleanHref, hit.clone());
            }
            cachedCount += 1;
            return;
          }
        }
      }
      try {
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
        let res;
        try {
          res = await fetch(cleanHref, {
            cache: forceReload ? "reload" : "default",
            ...(controller ? { signal: controller.signal } : {})
          });
        } finally {
          if (timer) clearTimeout(timer);
        }
        if (!res || !res.ok) {
          errors[asset] = `HTTP ${res ? res.status : 0}`;
          return;
        }
        let storeRes = res;
        if (res.redirected) {
          const buf = await res.arrayBuffer();
          storeRes = new Response(buf, {
            status: res.status,
            statusText: res.statusText,
            headers: new Headers(res.headers)
          });
        }
        await cache.put(cleanHref, storeRes);
        cachedCount += 1;
      } catch (e) {
        errors[asset] = (e && e.name === "AbortError")
          ? "请求超时"
          : ((e && e.message) ? e.message : "网络请求失败");
      }
    };

    // 串行优先补全 6 个核心脚本/页面（30s 超时），再补可选动画/图标（15s），避免极慢网并发拥塞
    for (const asset of POS_OFFLINE_CORE_ASSETS) {
      await warmOne(asset, 30000);
    }
    for (const asset of POS_OFFLINE_OPTIONAL_ASSETS) {
      await warmOne(asset, 15000);
    }
    lastOfflinePrecacheErrors = errors;
    return { ok: true, cached: cachedCount, errors };
  } catch (e) {
    lastOfflinePrecacheErrors = { _cache: (e && e.message) ? e.message : "Cache Storage 写入失败" };
    return { ok: false, cached: cachedCount, errors: lastOfflinePrecacheErrors };
  }
}

async function runOfflineReadinessCheck() {
  const checks = [];
  const now = Date.now();

  // 1. 安全环境与本地加密 (HTTPS / localhost + WebCrypto)
  const isLocalHost = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
  const isSecure = Boolean(window.isSecureContext || window.location.protocol === "https:" || isLocalHost);
  const hasCrypto = Boolean(window.crypto && window.crypto.subtle);
  checks.push({
    key: "secure_crypto",
    title: "安全环境与本地加密 (WebCrypto)",
    status: (isSecure && hasCrypto) ? "ok" : "fail",
    critical: true,
    detail: (isSecure && hasCrypto)
      ? `当前为安全上下文（${window.location.protocol}//${window.location.host}），PBKDF2 离线密码校验可用`
      : "当前非 HTTPS 安全地址或浏览器禁用了 WebCrypto，无法启用离线登录与离线壳，请改用 HTTPS 打开"
  });

  // 2. 离线应用壳 (Service Worker + Cache Storage)
  let swStatus = "fail";
  let swDetail = "";
  let cachedAssetCount = 0;
  let cachedOptionalCount = 0;
  let missingCoreAssets = [];
  let cacheNameFound = "";
  const swState = window.__POS_SW_STATE__ || {};
  if (!("serviceWorker" in navigator) || !("caches" in window)) {
    swStatus = "fail";
    swDetail = "当前浏览器不支持 Service Worker 或 Cache Storage，断网刷新后无法打开页面";
  } else if (!isSecure) {
    swStatus = "fail";
    swDetail = "非 HTTPS 环境无法注册离线 Service Worker";
  } else {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const cacheKeys = await caches.keys();
      const posCacheKeys = cacheKeys
        .filter(k => k.startsWith("cod8-pos-shell-"))
        .sort((a, b) => (a === POS_OFFLINE_CACHE_VERSION ? -1 : b === POS_OFFLINE_CACHE_VERSION ? 1 : b.localeCompare(a)));
      const openedCaches = await Promise.all(posCacheKeys.map((key) => caches.open(key)));
      if (posCacheKeys.length > 0) {
        cacheNameFound = posCacheKeys[0];
      }
      const matchInPosCaches = async (asset) => {
        const cleanHref = resolvePosAssetUrl(asset);
        for (const c of openedCaches) {
          const hit = (await c.match(cleanHref, { ignoreSearch: true })) || (await c.match(asset, { ignoreSearch: true }));
          if (hit) return true;
        }
        return false;
      };
      const [coreResults, optResults] = await Promise.all([
        Promise.all(POS_OFFLINE_CORE_ASSETS.map(async (asset) => ({ asset, ok: await matchInPosCaches(asset) }))),
        Promise.all(POS_OFFLINE_OPTIONAL_ASSETS.map(async (optAsset) => await matchInPosCaches(optAsset)))
      ]);
      for (const r of coreResults) {
        if (r.ok) {
          cachedAssetCount += 1;
        } else {
          missingCoreAssets.push(r.asset);
        }
      }
      for (const ok of optResults) {
        if (ok) cachedOptionalCount += 1;
      }
      const hasActiveSw = Boolean(reg && reg.active);
      const isInstallingSw = Boolean(reg && reg.installing && !reg.active);
      const isControlling = Boolean(navigator.serviceWorker.controller);
      if (isControlling && cachedAssetCount === POS_OFFLINE_CORE_ASSETS.length) {
        swStatus = "ok";
        swDetail = `离线壳已接管，核心文件缓存完整（${cachedAssetCount}/${POS_OFFLINE_CORE_ASSETS.length}，图标清单 ${cachedOptionalCount}/${POS_OFFLINE_OPTIONAL_ASSETS.length}），断网刷新仍可打开`;
      } else if (hasActiveSw && cachedAssetCount === POS_OFFLINE_CORE_ASSETS.length) {
        swStatus = "warn";
        swDetail = `离线壳已安装（${cachedAssetCount}/${POS_OFFLINE_CORE_ASSETS.length}），请刷新一次页面完成接管`;
      } else if (swState.error) {
        swStatus = "fail";
        swDetail = `离线壳注册失败：${swState.error}（请确认 sw.js 已上传至网站根目录，然后点击「一键同步并重新自检」）`;
      } else if (isInstallingSw) {
        swStatus = "warn";
        swDetail = `离线壳正在后台安装缓存（${cachedAssetCount}/${POS_OFFLINE_CORE_ASSETS.length}），请稍候 2 秒或点击「一键同步并重新自检」`;
      } else {
        swStatus = "fail";
        const missingDesc = missingCoreAssets
          .map(a => {
            const shortName = a.replace(/^\.\//, "");
            const reason = lastOfflinePrecacheErrors[a];
            return reason ? `${shortName}(${reason})` : shortName;
          })
          .join("、");
        const swStateLabel = reg ? (reg.active ? "已激活" : reg.waiting ? "待激活" : "安装异常") : "未注册";
        swDetail = `离线核心缓存未完成（${cachedAssetCount}/${POS_OFFLINE_CORE_ASSETS.length}，SW状态：${swStateLabel}）${missingDesc ? `，缺失：${missingDesc}` : ""}；请联网点击「一键同步并重新自检」`;
      }
    } catch (e) {
      swStatus = "fail";
      swDetail = `读取离线缓存状态失败：${(e && e.message) || "未知错误"}`;
    }
  }
  checks.push({
    key: "sw_shell",
    title: "离线应用壳与静态缓存 (Service Worker)",
    status: swStatus,
    critical: true,
    detail: swDetail
  });

  // 3. 本机离线登录凭证库 (PBKDF2)
  const vault = loadOfflineVault();
  const validEntries = Object.values(vault).filter(
    entry => entry && entry.salt && entry.hash && (!entry.expires_at || entry.expires_at > now)
  );
  const currentEmail = normalizeVaultEmail(authSession && authSession.email);
  const currentEntry = currentEmail ? vault[currentEmail] : null;
  const currentValid = Boolean(
    currentEntry && currentEntry.salt && currentEntry.hash && (!currentEntry.expires_at || currentEntry.expires_at > now)
  );
  let vaultStatus = "fail";
  let vaultDetail = "";
  if (currentEmail && currentValid) {
    const daysLeft = currentEntry.expires_at
      ? Math.max(1, Math.ceil((currentEntry.expires_at - now) / (24 * 60 * 60 * 1000)))
      : 30;
    vaultStatus = "ok";
    vaultDetail = `当前账号（${currentEmail}）已同步离线凭证（剩余 ${daysLeft} 天）；本机共缓存 ${validEntries.length} 个可离线换班账号`;
  } else if (currentEmail && !currentValid) {
    vaultStatus = "fail";
    vaultDetail = `当前账号（${currentEmail}）尚未写入本机离线凭证或已过期，请联网重新输入密码登录一次`;
  } else if (validEntries.length > 0) {
    vaultStatus = "warn";
    vaultDetail = `当前未登录；本机已缓存 ${validEntries.length} 个可离线登录/换班账号`;
  } else {
    vaultStatus = "fail";
    vaultDetail = "本机尚未缓存任何收银员离线凭证，请先联网登录一次以写入本地凭证";
  }
  checks.push({
    key: "offline_vault",
    title: "本机离线登录与换班凭证",
    status: vaultStatus,
    critical: true,
    detail: vaultDetail
  });

  // 4. 本地菜单与会员只读缓存
  let menuCount = Array.isArray(posMenuItems) ? posMenuItems.length : 0;
  if (!menuCount) {
    try {
      const rawMenu = JSON.parse(localStorage.getItem(POS_STORAGE_KEY_MENU) || "[]");
      if (Array.isArray(rawMenu)) menuCount = rawMenu.length;
    } catch (e) {}
  }
  let memberCount = Array.isArray(cachedMembersList) ? cachedMembersList.length : 0;
  if (!memberCount) {
    try {
      const rawMem = JSON.parse(localStorage.getItem(POS_STORAGE_KEY_MEMBERS) || "[]");
      if (Array.isArray(rawMem)) memberCount = rawMem.length;
    } catch (e) {}
  }
  let cacheDataStatus = "ok";
  let cacheDataDetail = "";
  if (menuCount <= 0) {
    cacheDataStatus = "fail";
    cacheDataDetail = "本地菜单缓存为空（0 道菜），断网无法点单，请联网点击「一键同步」拉取菜单";
  } else if (memberCount <= 0) {
    cacheDataStatus = "warn";
    cacheDataDetail = `已缓存 ${menuCount} 道菜品；本地会员缓存为 0 位（若门店有会员，建议联网同步以便离线查折扣）`;
  } else {
    cacheDataStatus = "ok";
    cacheDataDetail = `已缓存 ${menuCount} 道菜品、${memberCount} 位会员（断网可点单、查会员折扣并对未开线上支付会员离线扣卡）`;
  }
  checks.push({
    key: "menu_member_cache",
    title: "本地菜单与会员只读缓存",
    status: cacheDataStatus,
    critical: menuCount <= 0,
    detail: cacheDataDetail
  });

  // 5. 本地账单数据库 (IndexedDB)
  const idbOk = Boolean(idb);
  const devCode = getOrCreatePosDeviceCode();
  checks.push({
    key: "indexeddb",
    title: "本地账单数据库 (IndexedDB)",
    status: idbOk ? "ok" : "fail",
    critical: true,
    detail: idbOk
      ? `本地账单库正常（本机设备码：${devCode}，当前待上传 ${posSyncState.pending_count || 0} 单）`
      : "IndexedDB 本地数据库未打开，断网账单无法安全保存，请退出隐私模式并刷新页面"
  });

  const blockingItems = checks.filter(c => c.critical && c.status !== "ok");
  const warnItems = checks.filter(c => c.status !== "ok");
  const ready = blockingItems.length === 0;
  const primaryHint = blockingItems.length
    ? blockingItems[0].detail
    : (warnItems.length ? warnItems[0].detail : "所有关键离线能力已就绪，断网可正常收银与换班");

  const report = {
    ready,
    checks,
    primaryHint,
    checkedAt: formatLocalDateTime(),
    deviceCode: devCode,
    cacheName: cacheNameFound,
    vaultCount: validEntries.length
  };
  lastOfflineReadinessReport = report;
  return report;
}

function renderOfflineReadinessUI(report) {
  if (!report) return;
  const badge = document.getElementById("posOfflineReadyBadge");
  if (badge) {
    if (report.ready) {
      badge.className = "pos-tag pos-tag-btn pos-offline-ready-badge is-ready";
      badge.textContent = "✓ 离线就绪";
      badge.title = `本机已完成离线收银自检（${report.checkedAt}），点击查看详情`;
    } else {
      badge.className = "pos-tag pos-tag-btn pos-offline-ready-badge is-warn";
      badge.textContent = "⚠ 离线未就绪";
      badge.title = `离线自检未完全通过：${report.primaryHint}（点击查看详情）`;
    }
  }

  const modal = document.getElementById("offlineReadinessModal");
  if (!modal || !modal.classList.contains("open")) return;

  const summaryEl = document.getElementById("offlineCheckSummaryBanner");
  const listEl = document.getElementById("offlineCheckList");
  const metaEl = document.getElementById("offlineCheckMeta");

  if (summaryEl) {
    if (report.ready) {
      summaryEl.className = "offline-check-summary is-ready";
      summaryEl.textContent = "✓ 本机离线能力已就绪：即使完全断网或重启页面，仍可离线登录/换班、点单收款（现付/刷卡/转账/微信/支付宝）及查询会员折扣；联网后自动或手动同步上云。";
    } else {
      summaryEl.className = "offline-check-summary is-warn";
      summaryEl.textContent = `⚠ 本机离线能力尚未完全就绪：${report.primaryHint}`;
    }
  }

  if (listEl) {
    const statusLabel = { ok: "✓ 正常", warn: "⚠ 提醒", fail: "✕ 未就绪" };
    listEl.innerHTML = report.checks.map(item => `
      <div class="offline-check-row st-${item.status}">
        <div class="offline-check-main">
          <div class="offline-check-title">${escHtml(item.title)}</div>
          <div class="offline-check-detail">${escHtml(item.detail)}</div>
        </div>
        <span class="offline-check-pill st-${item.status}">${statusLabel[item.status] || item.status}</span>
      </div>
    `).join("");
  }

  if (metaEl) {
    const netText = navigator.onLine === false ? "当前浏览器离线" : (posCloudReachable ? "当前在线" : "云端暂不可达");
    const meta = loadPosDeviceMeta();
    const bindLabel = meta.cloud_bound ? "已云端防撞车登记" : "待云端登记";
    metaEl.textContent = `自检时间：${report.checkedAt} ｜ 本机设备码：${report.deviceCode}（${bindLabel}）｜ 离线壳版本：${report.cacheName || "未缓存"} ｜ 网络状态：${netText}`;
  }

  renderPosDeviceBindPanel();
  renderOfflineVaultManagePanel();
}

function renderPosDeviceBindPanel() {
  const panel = document.getElementById("posDeviceBindPanel");
  if (!panel) return;
  panel.style.display = "block";

  const devCode = getOrCreatePosDeviceCode();
  const instId = getOrCreatePosInstanceId();
  const meta = loadPosDeviceMeta();
  const canManage = isCurrentPosOwner();
  const yymmdd = getMoscowCompactYYMMDD();
  const sampleOrderNo = formatPosOrderNo("POS", devCode, yymmdd, 1);

  let statusClass = "is-warn";
  let statusText = "待云端查重绑定";
  if (posDeviceCloudRuntime.status === "conflict") {
    statusClass = "is-err";
    statusText = "设备码冲突待处理";
  } else if (posDeviceCloudRuntime.status === "unmigrated") {
    statusClass = "is-warn";
    statusText = "暂未云端绑定";
  } else if (meta.cloud_bound || posDeviceCloudRuntime.status === "bound") {
    statusClass = "is-ok";
    statusText = "已云端防撞车登记";
  } else if (navigator.onLine === false) {
    statusClass = "is-warn";
    statusText = "当前离线（沿用本地绑定码）";
  }

  const devices = Array.isArray(posDeviceCloudRuntime.devices) ? posDeviceCloudRuntime.devices : [];
  const peersHtml = devices.length
    ? `<div class="pos-device-peers">
        <span style="font-size:11px;color:#475569;font-weight:700;">云端已占位设备 (${devices.length})：</span>
        ${devices.map(d => {
          const isSelf = d.instance_id === instId || d.device_code === devCode && meta.cloud_bound;
          const lbl = d.label ? ` · ${d.label}` : "";
          return `<span class="pos-device-peer-chip${isSelf ? " is-self" : ""}" title="${escHtml(d.last_operator_email || "")}">${escHtml(d.device_code)}${escHtml(lbl)}${isSelf ? "（本机）" : ""}</span>`;
        }).join("")}
      </div>`
    : `<div class="pos-device-peers"><span style="font-size:11px;color:#64748B;">联网登录或点击「一键同步并重新自检」后，可查看云端所有已占用设备码，避免多机撞车。</span></div>`;

  const editorHtml = canManage
    ? `<div class="pos-device-form">
        <input type="text" id="posDeviceCodeInput" class="pos-device-input" maxlength="4" value="${escHtml(devCode)}" placeholder="如 01" autocomplete="off" />
        <input type="text" id="posDeviceLabelInput" class="pos-device-label-input" maxlength="40" value="${escHtml(meta.label || "")}" placeholder="设备备注（如：前台主收银、二号平板）" autocomplete="off" />
        <button type="button" class="pos-device-save-btn" id="btnPosDeviceSave" onclick="submitPosDeviceBindingForm()">查重并绑定</button>
      </div>
      <label class="pos-device-takeover-row">
        <input type="checkbox" id="posDeviceTakeoverChk" />
        <span>若编号已被停用旧设备占用，强制接管并解绑旧设备</span>
      </label>`
    : `<div class="pos-device-hint">仅店主账号可修改本机设备码。</div>`;

  const msgHtml = posDeviceCloudRuntime.errorMessage
    ? `<div class="pos-device-hint is-err">${escHtml(posDeviceCloudRuntime.errorMessage)}</div>`
    : `<div class="pos-device-hint">当前单号示例：${escHtml(sampleOrderNo)}</div>`;

  panel.innerHTML = `
    <div class="pos-device-head">
      <span class="pos-device-title">
        <svg class="pos-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>
        本机设备码与云端防撞车绑定
      </span>
      <span class="pos-device-status ${statusClass}">${escHtml(statusText)}</span>
    </div>
    <div class="pos-device-summary-row">
      <div class="pos-device-code-wrap">
        <span class="pos-device-code-badge">${escHtml(devCode)}</span>
        <span class="pos-device-sample-no">示例单号：${escHtml(sampleOrderNo)}</span>
      </div>
      <button type="button" class="pos-device-link-btn" onclick="copyPosDeviceShortcutUrl()">
        <svg class="pos-ico" style="width:13px;height:13px;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
        复制 ?dev=${escHtml(devCode)} 固定链接
      </button>
    </div>
    ${editorHtml}
    ${msgHtml}
    ${peersHtml}
  `;
}

function isCurrentPosOwner() {
  return Boolean(authSession && currentPosProfile && currentPosProfile.role === "owner");
}

function renderOfflineVaultManagePanel() {
  const panel = document.getElementById("offlineVaultManagePanel");
  if (!panel) return;
  const vault = loadOfflineVault();
  const now = Date.now();
  const currentEmail = normalizeVaultEmail(authSession && authSession.email);
  const canManage = isCurrentPosOwner();
  const entries = Object.values(vault)
    .filter(e => e && e.email && e.salt && e.hash)
    .sort((a, b) => {
      if (a.email === currentEmail) return -1;
      if (b.email === currentEmail) return 1;
      return Number(b.updated_at || 0) - Number(a.updated_at || 0);
    });

  panel.style.display = "block";
  const tipText = canManage
    ? "店主权限：可随时移除离职员工的本机离线凭证"
    : "仅店主账号登录后可移除本机离线凭证";

  if (!entries.length) {
    panel.innerHTML = `
      <div class="offline-vault-head">
        <span class="offline-vault-title">本机已缓存离线账号（0）</span>
        <span class="offline-vault-hint">${escHtml(tipText)}</span>
      </div>
      <div class="offline-vault-empty">暂无已缓存的收银员离线凭证，联网登录后将自动写入。</div>
    `;
    return;
  }

  const rowsHtml = entries.map(entry => {
    const isCurrent = Boolean(currentEmail && entry.email === currentEmail);
    const isExpired = Boolean(entry.expires_at && entry.expires_at <= now);
    const daysLeft = entry.expires_at
      ? Math.max(1, Math.ceil((entry.expires_at - now) / (24 * 60 * 60 * 1000)))
      : 30;
    const roleRaw = entry.profile && entry.profile.role;
    const roleLabel = roleRaw === "owner" ? "店主" : "运营";
    const displayName = (entry.profile && entry.profile.display_name) || entry.email;
    const statusText = isExpired ? "已过期" : `剩余 ${daysLeft} 天`;
    const delBtnHtml = canManage
      ? `<button type="button" class="offline-vault-del-btn" data-vault-email="${escHtml(entry.email)}" onclick="handleRemoveOfflineVaultEntry(this.dataset.vaultEmail)">移除凭证</button>`
      : "";

    return `
      <div class="offline-vault-item${isExpired ? " is-expired" : ""}">
        <div class="offline-vault-info">
          <div class="offline-vault-name">
            <span>${escHtml(displayName)}</span>
            <span class="offline-vault-role ${roleRaw === "owner" ? "is-owner" : "is-staff"}">${escHtml(roleLabel)}</span>
            ${isCurrent ? `<span class="offline-vault-current">当前登录</span>` : ""}
          </div>
          <div class="offline-vault-sub">${escHtml(entry.email)} ｜ ${escHtml(statusText)}</div>
        </div>
        ${delBtnHtml}
      </div>
    `;
  }).join("");

  panel.innerHTML = `
    <div class="offline-vault-head">
      <span class="offline-vault-title">本机已缓存离线账号（${entries.length}）</span>
      <span class="offline-vault-hint">${escHtml(tipText)}</span>
    </div>
    <div class="offline-vault-list">${rowsHtml}</div>
  `;
}

async function handleRemoveOfflineVaultEntry(email) {
  if (!isCurrentPosOwner()) {
    showPosToast("仅店主账号可移除本机离线凭证", "warn", 3200);
    return;
  }
  const norm = normalizeVaultEmail(email);
  if (!norm) return;
  const currentEmail = normalizeVaultEmail(authSession && authSession.email);
  const confirmMsg = norm === currentEmail
    ? `确定要移除当前登录账号（${norm}）的本机离线凭证吗？\n移除后，断网时该账号将无法离线登录或换班，需重新联网登录才能恢复。`
    : `确定要移除账号（${norm}）的本机离线凭证吗？\n移除后，该账号在本机断网时将无法登录收银。`;
  if (!window.confirm(confirmMsg)) return;

  removeOfflineCredential(norm);
  showPosToast(`已移除 ${norm} 的本机离线凭证`, "success", 3200);
  await refreshOfflineReadiness();
}

async function refreshOfflineReadiness() {
  const report = await runOfflineReadinessCheck();
  renderOfflineReadinessUI(report);
  return report;
}

window.refreshOfflineReadiness = refreshOfflineReadiness;

async function openOfflineReadinessModal() {
  const modal = document.getElementById("offlineReadinessModal");
  if (!modal) return;
  modal.classList.add("open");
  const report = await runOfflineReadinessCheck();
  renderOfflineReadinessUI(report);
  if (navigator.onLine !== false && hasCloudAuthSession()) {
    fetchRegisteredPosDevices().then(() => {
      if (modal.classList.contains("open")) renderPosDeviceBindPanel();
    }).catch(() => {});
  }
}

function closeOfflineReadinessModal() {
  document.getElementById("offlineReadinessModal")?.classList.remove("open");
}

async function syncAndRecheckOfflineReadiness() {
  const btn = document.getElementById("btnOfflineRecheck");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "同步与自检中...";
  }
  try {
    if (navigator.onLine !== false) {
      const isSecureCtx = Boolean(
        window.isSecureContext ||
        window.location.protocol === "https:" ||
        window.location.hostname === "localhost" ||
        window.location.hostname === "127.0.0.1"
      );
      if ("serviceWorker" in navigator && isSecureCtx) {
        const swState = window.__POS_SW_STATE__ || (window.__POS_SW_STATE__ = {});
        try {
          let reg = await navigator.serviceWorker.getRegistration();
          if (!reg) {
            reg = await navigator.serviceWorker.register("./sw.js");
          } else {
            await reg.update().catch(() => {});
          }
          swState.registered = true;
          swState.error = "";
          if (reg && reg.waiting) {
            try { reg.waiting.postMessage({ type: "SKIP_WAITING" }); } catch (e) {}
          }
          const targetWorker = (reg && (reg.active || reg.waiting || reg.installing)) || navigator.serviceWorker.controller;
          if (targetWorker) {
            try { targetWorker.postMessage({ type: "PRECACHE_POS_SHELL" }); } catch (e) {}
          }
        } catch (e) {
          swState.registered = false;
          swState.error = (e && e.message) ? e.message : String(e || "注册失败");
        }
      }
      // 页面侧主动补全同源离线壳缓存，并同步设备防撞车登记、菜单、会员缓存
      await warmPosOfflineShellCache({ forceReload: true }).catch(() => {});
      await checkMenuVersionUpdate(false).catch(() => {});
      if (hasCloudAuthSession()) {
        await syncPosDeviceWithCloud({ mode: "auto" }).catch(() => {});
        await refreshMembersCache(false).catch(() => {});
      }
      await new Promise(r => setTimeout(r, 350));
    }
    const report = await refreshOfflineReadiness();
    if (report && report.ready) {
      showPosToast("离线能力自检全部通过，本机现在可完全断网收银与换班！", "success", 3600);
    } else if (report) {
      showPosToast(`自检完成：${report.primaryHint}`, "warn", 4200);
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "一键同步并重新自检";
    }
  }
}

// ================= 小票打印机联动模块（本机 POS58 优先 + 飞鹅云双机） =================
let posFeieConfig = {
  enabled: true,
  local_enabled: true,
  local_printer_name: "",
  feie_enabled: false,
  sn: "",
  paper_width: 58,
  times: 1,
  print_debug: false,
  pos58_primary_v1: true,
  pos58_dropdown_v1: true
};
let posFeieLiveStatus = {
  state: "unknown", // unknown | online | offline | abnormal
  status_text: "",
  checked_at: 0
};
let posFeieHealthTimer = null;
let posFeiePendingPrints = [];
let posFeiePendingRecoveryNotified = false;
let posFeieBatchReprinting = false;

function loadFeiePendingPrints() {
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY_FEIE_PENDING);
    const parsed = raw ? JSON.parse(raw) : [];
    posFeiePendingPrints = Array.isArray(parsed)
      ? parsed.filter(item => item && item.uid && item.order_payload)
      : [];
  } catch (e) {
    posFeiePendingPrints = [];
  }
  return posFeiePendingPrints;
}

function persistFeiePendingPrints() {
  try {
    localStorage.setItem(POS_STORAGE_KEY_FEIE_PENDING, JSON.stringify(posFeiePendingPrints));
  } catch (e) {}
}

function makeFeiePendingUid(source, orderNo, orderId) {
  const src = source === "online" ? "online" : "pos";
  if (src === "online" && orderId !== undefined && orderId !== null && String(orderId).trim() !== "") {
    return `online:${String(orderId).trim()}`;
  }
  const no = String(orderNo || "").trim();
  if (no) return `${src}:${no}`;
  return `${src}:${Date.now()}`;
}

function updateFeiePendingBadgeUI() {
  const count = posFeiePendingPrints.length;
  const topBadge = document.getElementById("posPrinterPendingBadge");
  if (topBadge) {
    topBadge.textContent = count > 99 ? "99+" : String(count);
    topBadge.style.display = count > 0 ? "inline-flex" : "none";
  }
  const tabBadge = document.getElementById("feieTabPendingBadge");
  if (tabBadge) {
    tabBadge.textContent = count > 99 ? "99+" : String(count);
    tabBadge.style.display = count > 0 ? "inline-flex" : "none";
  }
}

function enqueueFeiePendingPrint({ source, order_no, order_id, table_num, total_price, times, paper_width, reason, order_payload }) {
  if (!order_payload || typeof order_payload !== "object") return;
  const uid = makeFeiePendingUid(source, order_no, order_id);
  const nowStr = typeof formatLocalDateTime === "function" ? formatLocalDateTime() : new Date().toLocaleString("zh-CN");
  const item = {
    uid,
    source: source === "online" ? "online" : "pos",
    order_no: String(order_no || (order_id ? `#${order_id}` : "-")),
    order_id: order_id ?? null,
    table_num: String(table_num || order_payload.table_num || ""),
    total_price: Number(total_price ?? order_payload.total_price ?? 0) || 0,
    times: Math.max(1, Math.min(3, Math.floor(Number(times) || posFeieConfig.times || 1))),
    paper_width: Number(paper_width) === 80 ? 80 : (posFeieConfig.paper_width || 58),
    reason: String(reason || "打印机离线或网络异常").slice(0, 120),
    failed_at: nowStr,
    order_payload: { ...order_payload }
  };
  const idx = posFeiePendingPrints.findIndex(x => x.uid === uid);
  if (idx >= 0) {
    posFeiePendingPrints[idx] = item;
  } else {
    posFeiePendingPrints.unshift(item);
    if (posFeiePendingPrints.length > 50) {
      posFeiePendingPrints = posFeiePendingPrints.slice(0, 50);
    }
  }
  posFeiePendingRecoveryNotified = false;
  persistFeiePendingPrints();
  updateFeiePrinterButtonUI();
  renderFeiePendingPrintsList();
}

function removeFeiePendingPrint(uid) {
  if (!uid) return;
  const before = posFeiePendingPrints.length;
  posFeiePendingPrints = posFeiePendingPrints.filter(x => x.uid !== uid);
  if (posFeiePendingPrints.length !== before) {
    if (posFeiePendingPrints.length === 0) {
      posFeiePendingRecoveryNotified = false;
    }
    persistFeiePendingPrints();
    updateFeiePrinterButtonUI();
    renderFeiePendingPrintsList();
  }
}

function renderFeiePendingPrintsList() {
  const listEl = document.getElementById("posFeiePendingList");
  const summaryEl = document.getElementById("posFeiePendingSummary");
  const btnAll = document.getElementById("btnPosFeieReprintAll");
  const btnClear = document.getElementById("btnPosFeieClearPending");
  updateFeiePendingBadgeUI();
  const count = posFeiePendingPrints.length;
  if (summaryEl) {
    summaryEl.textContent = count > 0
      ? `当前共有 ${count} 张漏打小票待补打`
      : "当前暂无待补打小票";
  }
  if (btnAll) btnAll.disabled = count === 0 || posFeieBatchReprinting;
  if (btnClear) btnClear.disabled = count === 0 || posFeieBatchReprinting;
  if (!listEl) return;
  if (count === 0) {
    listEl.innerHTML = `<div class="feie-pending-empty">当主打印机不可用或网络波动导致未能出票时，漏打小票会自动暂存到这里；开启本机 POS58 或恢复打印机后可一键补打。</div>`;
    return;
  }
  listEl.innerHTML = posFeiePendingPrints.map(item => {
    const isOnline = item.source === "online";
    const srcLabel = isOnline ? "线上单" : "POS前台";
    const tablePart = item.table_num ? ` · ${item.table_num}` : "";
    const amtText = Number.isFinite(Number(item.total_price)) ? `${Math.round(Number(item.total_price))} ₽` : "-";
    return `
      <div class="feie-pending-item">
        <div class="feie-pending-info">
          <div class="feie-pending-title">
            <span class="feie-pending-tag${isOnline ? " is-online" : ""}">${srcLabel}</span>
            <span>${escHtml(item.order_no)}${escHtml(tablePart)}</span>
            <span>· ${escHtml(amtText)}</span>
          </div>
          <div class="feie-pending-meta">漏打时间：${escHtml(item.failed_at || "-")} · ${item.times || 1}联 (${item.paper_width || 58}mm)</div>
          <div class="feie-pending-reason">原因：${escHtml(item.reason || "打印失败")}</div>
        </div>
        <div class="feie-pending-actions">
          <button type="button" class="pos-btn-action pos-btn-green feie-mini-btn" data-feie-uid="${escHtml(item.uid)}" onclick="reprintPendingFeieTicket(this.dataset.feieUid)">补打</button>
          <button type="button" class="pos-btn-gray feie-mini-btn" data-feie-uid="${escHtml(item.uid)}" onclick="removePendingFeieTicket(this.dataset.feieUid)">移除</button>
        </div>
      </div>
    `;
  }).join("");
}

async function reprintPendingFeieTicket(uid) {
  if (!requirePosStaffAuth("补打漏票")) return;
  const item = posFeiePendingPrints.find(x => x.uid === uid);
  if (!item) return;
  setFeieModalStatus(`正在补打小票 [${item.order_no}]...`, "");
  const payload = {
    ...item.order_payload,
    is_reprint: true,
    cashier_name: item.order_payload.cashier_name || getCurrentCashierDisplayName()
  };
  const paperW = item.paper_width || posFeieConfig.paper_width || 58;
  const res = await dispatchDualPosReceipt({
    orderPayload: payload,
    paperWidth: paperW,
    times: item.times || 1
  });
  const localOn = Boolean(posFeieConfig.local_enabled);
  const localPrinted = Boolean(res.localRes && res.localRes.ok);
  const doneForPending = res.allOk || (localOn && localPrinted);
  if (res.anyOk) {
    recordOrderPrintSuccess(item.source === "online" ? "online" : "pos", item.source === "online" ? item.order_id : item.order_no);
  }
  if (doneForPending) {
    removeFeiePendingPrint(uid);
    if (res.allOk) {
      setFeieModalStatus(`✅ 补打成功 [${item.order_no}] (${res.okChannelsLabel})`, "ok");
      showPosToast(`✅ 漏票补打成功 [${item.order_no}]`, "success", 2800);
    } else {
      setFeieModalStatus(`✅ [${item.order_no}] ${res.okChannelsLabel} 已补打（${res.error}）`, "ok");
      showPosToast(`✅ [${item.order_no}] ${res.okChannelsLabel} 已补打（飞鹅未出票）`, "warn", 3500);
    }
  } else {
    item.reason = res.error || "补打失败";
    persistFeiePendingPrints();
    renderFeiePendingPrintsList();
    setFeieModalStatus(
      res.anyOk
        ? `⚠️ [${item.order_no}] ${res.okChannelsLabel} 已补打，但${res.error}`
        : `⚠️ 补打失败 [${item.order_no}]：${res.error || "请检查打印机状态"}`,
      "err"
    );
    maybeShowPrinterAlertFromChannelResult(res, item.order_no);
  }
}

function removePendingFeieTicket(uid) {
  if (!uid) return;
  removeFeiePendingPrint(uid);
  setFeieModalStatus("已从待补打列表移除该小票", "");
}

async function reprintAllPendingFeieTickets() {
  if (!requirePosStaffAuth("批量补打漏票")) return;
  if (!posFeiePendingPrints.length || posFeieBatchReprinting) return;
  const feieOn = posFeieConfig.feie_enabled !== false;
  const localOn = Boolean(posFeieConfig.local_enabled);
  if (!feieOn && !localOn) {
    setFeieModalStatus("⚠️ 未启用任何打印通道，请先在「打印设置」中开启本机 POS58 或飞鹅云", "err");
    return;
  }
  posFeieBatchReprinting = true;
  renderFeiePendingPrintsList();
  try {
    let skipFeieForBatch = false;
    if (feieOn && !localOn) {
      setFeieModalStatus("正在检测飞鹅打印机在线状态...", "");
      const st = await queryFeiePrinterLiveStatus(posFeieConfig.sn);
      if (!st.queried) {
        setFeieModalStatus(`⚠️ ${st.error || "无法连接云端，请检查网络"}`, "err");
        return;
      }
      if (st.state === "offline" || st.state === "abnormal") {
        setFeieModalStatus(`⚠️ 飞鹅打印机当前不可用（${st.status_text}），请先恢复连接或开启本机 POS58 后再补打`, "err");
        return;
      }
      skipFeieForBatch = true;
    }
    const snapshot = [...posFeiePendingPrints];
    let okCount = 0;
    let failCount = 0;
    for (let i = 0; i < snapshot.length; i++) {
      const item = snapshot[i];
      setFeieModalStatus(`正在补打第 ${i + 1}/${snapshot.length} 张 [${item.order_no}]...`, "");
      const payload = {
        ...item.order_payload,
        is_reprint: true,
        cashier_name: item.order_payload.cashier_name || getCurrentCashierDisplayName()
      };
      const paperW = item.paper_width || posFeieConfig.paper_width || 58;
      const res = await dispatchDualPosReceipt({
        orderPayload: payload,
        paperWidth: paperW,
        times: item.times || 1,
        skipFeieStatusCheck: skipFeieForBatch
      });
      const localPrinted = Boolean(res.localRes && res.localRes.ok);
      const doneForPending = res.allOk || (localOn && localPrinted);
      if (res.anyOk) {
        recordOrderPrintSuccess(item.source === "online" ? "online" : "pos", item.source === "online" ? item.order_id : item.order_no);
      }
      if (doneForPending) {
        okCount += 1;
        removeFeiePendingPrint(item.uid);
      } else {
        failCount += 1;
        const cur = posFeiePendingPrints.find(x => x.uid === item.uid);
        if (cur) cur.reason = res.error || "补打失败";
        persistFeiePendingPrints();
        renderFeiePendingPrintsList();
      }
    }
    if (failCount === 0) {
      setFeieModalStatus(`🎉 已全部补打完成（共 ${okCount} 张小票）！`, "ok");
      showPosToast(`🎉 已一键补打 ${okCount} 张小票`, "success", 3400);
    } else {
      setFeieModalStatus(`已完成 ${okCount} 张，仍有 ${failCount} 张失败，请检查打印机状态后重试`, "err");
      showPosToast(`补打完成 ${okCount} 张，失败 ${failCount} 张`, "warn", 4200);
    }
  } finally {
    posFeieBatchReprinting = false;
    renderFeiePendingPrintsList();
  }
}

function clearAllPendingFeieTickets() {
  if (!posFeiePendingPrints.length) return;
  if (!window.confirm(`确定清空全部 ${posFeiePendingPrints.length} 条待补打小票记录吗？（仅清除补打队列，不影响已保存的订单账单）`)) return;
  posFeiePendingPrints = [];
  posFeiePendingRecoveryNotified = false;
  persistFeiePendingPrints();
  updateFeiePrinterButtonUI();
  renderFeiePendingPrintsList();
  setFeieModalStatus("已清空待补打小票列表", "");
}

function parseFeieStatusText(statusText) {
  const text = String(statusText || "").trim();
  const lower = text.toLowerCase();
  if (!text) {
    return { state: "unknown", ok: true, status_text: "未知状态" };
  }
  if (text.includes("离线") || text.includes("不在线") || lower.includes("offline")) {
    return { state: "offline", ok: false, status_text: text };
  }
  if (
    text.includes("不正常") ||
    text.includes("缺纸") ||
    text.includes("开盖") ||
    text.includes("异常") ||
    text.includes("错误") ||
    text.includes("故障")
  ) {
    return { state: "abnormal", ok: false, status_text: text };
  }
  if (text.includes("在线") || text.includes("正常")) {
    return { state: "online", ok: true, status_text: text };
  }
  return { state: "unknown", ok: true, status_text: text };
}

function loadFeiePrinterConfig() {
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY_FEIE_PRINTER);
    if (!raw) {
      persistFeiePrinterConfig();
      return;
    }
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      const migratedPrimary = !parsed.pos58_primary_v1;
      const migratedDropdown = !parsed.pos58_dropdown_v1;
      posFeieConfig = {
        enabled: true,
        feie_enabled: migratedDropdown ? false : Boolean(parsed.feie_enabled),
        sn: String(parsed.sn || "").trim(),
        paper_width: Number(parsed.paper_width) === 80 ? 80 : 58,
        times: Math.max(1, Math.min(3, Math.floor(Number(parsed.times) || 1))),
        print_debug: Boolean(parsed.print_debug),
        local_enabled: (migratedPrimary || migratedDropdown) ? true : Boolean(parsed.local_enabled),
        local_printer_name: String(parsed.local_printer_name || "").trim(),
        pos58_primary_v1: true,
        pos58_dropdown_v1: true
      };
      if (migratedPrimary || migratedDropdown) {
        persistFeiePrinterConfig();
      }
    }
  } catch (e) {}
}

function getPrinterModeFromConfig(cfg = posFeieConfig) {
  const localOn = Boolean(cfg && cfg.local_enabled);
  const feieOn = Boolean(cfg && cfg.feie_enabled);
  if (localOn && feieOn) return "dual";
  if (!localOn && feieOn) return "feie";
  return "local";
}

function syncPosPrinterModalModeUI(mode) {
  const m = mode === "dual" || mode === "feie" ? mode : "local";
  const showLocal = m === "local" || m === "dual";
  const showFeie = m === "feie" || m === "dual";
  const localSec = document.getElementById("localPrinterSection");
  const feieSec = document.getElementById("feiePrinterSection");
  const btnWifi = document.getElementById("feieTabBtnWifi");
  const btnCheck = document.getElementById("btnFeieCheckStatus");
  const tipEl = document.getElementById("posPrinterModeTip");
  if (localSec) localSec.style.display = showLocal ? "block" : "none";
  if (feieSec) feieSec.style.display = showFeie ? "block" : "none";
  const tabsWrap = document.getElementById("posPrinterSettingsTabs");
  if (tabsWrap) tabsWrap.style.display = showFeie ? "" : "none";
  if (btnWifi) btnWifi.style.display = showFeie ? "" : "none";
  if (btnCheck) btnCheck.style.display = showFeie ? "" : "none";
  if (tipEl) {
    if (m === "dual") {
      tipEl.innerHTML = "POS 结账出单后自动打印小票：优先使用<b>本机 POS58 打印机</b>极速出票，同时向<b>飞鹅云 Wi-Fi 打印机</b>双机出票（飞鹅离线不会阻断 POS58）。";
    } else if (m === "feie") {
      tipEl.innerHTML = "POS 结账出单后自动打印小票：当前仅使用<b>飞鹅云 Wi-Fi 打印机</b>远程出票。";
    } else {
      tipEl.innerHTML = "POS 结账出单后默认自动打印小票；当前使用<b>本机 POS58 打印机</b>极速出票，断网可用。";
    }
  }
  if (!showFeie) {
    const paneWifi = document.getElementById("feieModalPaneWifi");
    if (paneWifi && paneWifi.style.display !== "none") {
      switchPosFeieModalTab("basic");
    }
  }
}

function onPosPrinterModeChange() {
  const modeEl = document.getElementById("posPrinterModeSelect");
  const mode = modeEl ? modeEl.value : "local";
  syncPosPrinterModalModeUI(mode);
  refreshPosFeieBridgeStatus(false);
}

function togglePosGuardSetupDetails() {
  const details = document.getElementById("posGuardSetupDetails");
  const expandBtn = document.getElementById("posGuardExpandBtn");
  if (!details) return;
  const hidden = details.style.display === "none";
  details.style.display = hidden ? "block" : "none";
  if (expandBtn) expandBtn.textContent = hidden ? "收起" : "重装守护";
}

function persistFeiePrinterConfig() {
  try {
    localStorage.setItem(POS_STORAGE_KEY_FEIE_PRINTER, JSON.stringify(posFeieConfig));
  } catch (e) {}
}

function updateFeiePrinterButtonUI() {
  const btn = document.getElementById("btnPosPrinterConfig");
  const txt = document.getElementById("posPrinterBtnText");
  updateFeiePendingBadgeUI();
  if (!btn || !txt) return;
  const isEnabled = Boolean(posFeieConfig.enabled);
  const feieOn = Boolean(posFeieConfig.feie_enabled !== false);
  const localOn = Boolean(posFeieConfig.local_enabled);
  const liveState = (isEnabled && feieOn) ? posFeieLiveStatus.state : "off";
  const pendingCount = posFeiePendingPrints.length;
  btn.classList.toggle("on", isEnabled && (localOn || (feieOn && liveState !== "offline" && liveState !== "abnormal")));
  btn.classList.toggle("off", !isEnabled || (!feieOn && !localOn));
  btn.classList.toggle("offline", isEnabled && feieOn && !localOn && liveState === "offline");
  btn.classList.toggle("abnormal", isEnabled && feieOn && !localOn && liveState === "abnormal");

  const pendingTip = pendingCount > 0 ? ` · 有 ${pendingCount} 张小票待补打` : "";
  if (!isEnabled || (!feieOn && !localOn)) {
    txt.textContent = "小票打印：关";
    btn.title = `自动打印已关闭${pendingTip}，点击开启或配置打印机`;
    return;
  }

  const localLabel = posFeieConfig.local_printer_name || "POS58";
  const snTip = posFeieConfig.sn ? ` (SN: ${posFeieConfig.sn})` : " (使用云端默认 SN)";
  if (localOn && feieOn) {
    if (liveState === "offline") {
      txt.textContent = pendingCount > 0 ? "小票待补打" : "POS58开(飞鹅离线)";
      btn.title = `优先本机 ${localLabel} 出票；飞鹅打印机当前离线${snTip}（不影响 POS58 打印）${pendingTip}`;
    } else if (liveState === "abnormal") {
      txt.textContent = pendingCount > 0 ? "小票待补打" : "POS58开(飞鹅异常)";
      btn.title = `优先本机 ${localLabel} 出票；飞鹅打印机状态异常${snTip}（不影响 POS58 打印）${pendingTip}`;
    } else {
      txt.textContent = pendingCount > 0 ? "小票待补打" : "POS58+飞鹅：双机";
      btn.title = `双机同时打印：优先本机 ${localLabel} + 飞鹅云${snTip}${pendingTip}`;
    }
  } else if (localOn) {
    txt.textContent = pendingCount > 0 ? "小票待补打" : "POS58 打印：开";
    btn.title = `本机 POS58 主打印已开启（${localLabel}）${pendingTip}，点击配置打印机`;
  } else if (liveState === "offline") {
    txt.textContent = "飞鹅离线！";
    btn.title = `警告：飞鹅打印机当前离线${snTip}（${posFeieLiveStatus.status_text || "离线"}）${pendingTip}`;
  } else if (liveState === "abnormal") {
    txt.textContent = "飞鹅异常！";
    btn.title = `警告：飞鹅打印机状态异常${snTip}（${posFeieLiveStatus.status_text || "状态不正常"}）${pendingTip}`;
  } else {
    txt.textContent = pendingCount > 0 ? "小票待补打" : "飞鹅打印：开";
    btn.title = `飞鹅自动打印已开启${snTip}${posFeieLiveStatus.status_text ? ` · ${posFeieLiveStatus.status_text}` : ""}${pendingTip}，点击设置、补打或配网`;
  }
}

function setFeieModalStatus(msg, type = "") {
  const settingsModal = document.getElementById("posPrinterSettingsModal");
  const isSettingsOpen = Boolean(settingsModal && settingsModal.classList.contains("open"));
  const box = document.getElementById(isSettingsOpen ? "posPrinterSettingsStatusBox" : "feiePrinterStatusBox");
  if (!box) return;
  if (!msg) {
    box.style.display = "none";
    box.className = "feie-status-box";
    box.textContent = "";
    return;
  }
  box.style.display = "block";
  box.className = `feie-status-box${type ? ` ${type}` : ""}`;
  box.textContent = msg;
}

function switchPosFeieModalTab(tab) {
  const mode = tab === "wifi" ? "wifi" : "basic";
  const paneBasic = document.getElementById("feieModalPaneBasic");
  const paneWifi = document.getElementById("feieModalPaneWifi");
  const btnBasic = document.getElementById("feieTabBtnBasic");
  const btnWifi = document.getElementById("feieTabBtnWifi");
  if (paneBasic) paneBasic.style.display = mode === "basic" ? "block" : "none";
  if (paneWifi) paneWifi.style.display = mode === "wifi" ? "block" : "none";
  if (btnBasic) btnBasic.classList.toggle("active", mode === "basic");
  if (btnWifi) btnWifi.classList.toggle("active", mode === "wifi");
}

function hydratePosFeieWifiFields() {
  if (!window.FeieWifiGuide) return;
  const prefs = window.FeieWifiGuide.loadPrefs();
  const ssidEl = document.getElementById("posFeieWifiSsidInput");
  const gwEl = document.getElementById("posFeieGatewayInput");
  const ipEl = document.getElementById("posFeieStaticIpInput");
  if (ssidEl) ssidEl.value = prefs.wifi_ssid || "";
  if (gwEl) gwEl.value = prefs.ap_gateway || "http://10.10.100.254";
  if (ipEl) ipEl.value = prefs.static_ip || "";
}

async function savePosFeieWifiPrefs() {
  if (!window.FeieWifiGuide) return;
  const ssidEl = document.getElementById("posFeieWifiSsidInput");
  const gwEl = document.getElementById("posFeieGatewayInput");
  const ipEl = document.getElementById("posFeieStaticIpInput");
  const rawIp = ipEl ? String(ipEl.value || "").trim() : "";
  if (rawIp && !window.FeieWifiGuide.normalizeStaticIp(rawIp)) {
    setFeieModalStatus("打印机固定内网 IP 格式不正确，请输入标准 IPv4 地址（例如 192.168.43.52）", "err");
    return;
  }
  const saved = window.FeieWifiGuide.savePrefs({
    wifi_ssid: ssidEl ? ssidEl.value : "",
    ap_gateway: gwEl ? gwEl.value : "",
    static_ip: rawIp
  });
  if (ssidEl) ssidEl.value = saved.wifi_ssid;
  if (gwEl) gwEl.value = saved.ap_gateway;
  if (ipEl) ipEl.value = saved.static_ip;
  let guardSyncNote = "";
  if (typeof window.FeieWifiGuide.syncLocalGuardConfig === "function") {
    const syncRes = await window.FeieWifiGuide.syncLocalGuardConfig(saved.static_ip, 45);
    if (syncRes.ok) {
      guardSyncNote = saved.static_ip ? `，已实时同步至本机打印守护` : `，已同步至本机打印守护`;
      refreshPosFeieBridgeStatus(true);
    }
  }
  setFeieModalStatus(`已保存本机 Wi-Fi 与固定 IP（网关：${saved.ap_gateway}${saved.static_ip ? ` · IP：${saved.static_ip}` : ""}）${guardSyncNote}`, "ok");
}

function downloadPosFeieKeepaliveBat() {
  downloadPosFeieBridgeBat();
}

async function copyPosFeieStartupCmd() {
  const cmd = (window.FeieWifiGuide && window.FeieWifiGuide.STARTUP_FOLDER_CMD) || "shell:startup";
  const ok = window.FeieWifiGuide ? await window.FeieWifiGuide.copyText(cmd) : false;
  setFeieModalStatus(
    ok
      ? `✅ 已复制 ${cmd}：按 Win+R 粘贴回车打开开机自启目录，把下载的 .bat 脚本拖进去即可开机自动防掉网。`
      : `请手动按 Win+R 输入 ${cmd} 回车打开开机自启目录`,
    ok ? "ok" : "err"
  );
}

function setPosFeieGatewayPreset(url) {
  const gwEl = document.getElementById("posFeieGatewayInput");
  if (gwEl) gwEl.value = url;
  if (window.FeieWifiGuide) {
    window.FeieWifiGuide.savePrefs({ ap_gateway: url });
  }
  setFeieModalStatus(`已切换配网网关为 ${url}`, "");
}

async function copyPosFeieWifiSsid() {
  const ssidEl = document.getElementById("posFeieWifiSsidInput");
  const val = ssidEl ? String(ssidEl.value || "").trim() : "";
  if (!val) {
    setFeieModalStatus("请先填写门店 2.4G Wi-Fi 名称再复制", "err");
    return;
  }
  const ok = window.FeieWifiGuide ? await window.FeieWifiGuide.copyText(val) : false;
  setFeieModalStatus(ok ? `✅ 已复制 Wi-Fi 名称：${val}` : "复制失败，请手动选中复制", ok ? "ok" : "err");
}

async function copyPosFeieAdminCred() {
  const ok = window.FeieWifiGuide ? await window.FeieWifiGuide.copyText("admin") : false;
  setFeieModalStatus(ok ? "✅ 已复制默认账号/密码：admin" : "复制失败，默认账号密码通常为 admin / admin", ok ? "ok" : "err");
}

function openPosFeieGateway() {
  if (!window.FeieWifiGuide) return;
  const ssidEl = document.getElementById("posFeieWifiSsidInput");
  const gwEl = document.getElementById("posFeieGatewayInput");
  const saved = window.FeieWifiGuide.savePrefs({
    wifi_ssid: ssidEl ? ssidEl.value : "",
    ap_gateway: gwEl ? gwEl.value : ""
  });
  if (gwEl) gwEl.value = saved.ap_gateway;
  const res = window.FeieWifiGuide.openGateway(saved.ap_gateway);
  if (res.ok) {
    setFeieModalStatus(`已在新窗口打开 ${res.url}。若打不开，请先确认设备已连上打印机热点（如 Printer_xxxx），或切换备用地址 192.168.4.1。`, "");
  } else {
    setFeieModalStatus(`浏览器拦截了弹窗，请手动在地址栏打开：${res.url}`, "err");
  }
}

async function verifyPosFeieOnlineAndTest() {
  const btn = document.getElementById("btnPosFeieVerifyOnline");
  const cfg = readFeieConfigFromModal();
  if (btn) btn.disabled = true;
  setFeieModalStatus("正在检测打印机是否已重新上线...");
  try {
    const st = await queryFeiePrinterLiveStatus(cfg.sn);
    if (!st.queried) {
      setFeieModalStatus(st.error || "无法连接云端，请确认本机已切回门店正常 Wi-Fi", "err");
      return;
    }
    if (st.state === "offline") {
      setFeieModalStatus(`⚠️ 打印机 ${st.sn} 仍显示离线（${st.status_text}）。刚配网重启后通常需等待 10~20 秒，请稍后再点一次验证。`, "err");
      return;
    }
    if (st.state === "abnormal") {
      setFeieModalStatus(`⚠️ 打印机 ${st.sn} 已上线但状态异常（${st.status_text}），请检查纸卷与机盖。`, "err");
      return;
    }
    setFeieModalStatus(`✅ 打印机 ${st.sn} 已上线（${st.status_text}），正在打印测试小票...`, "ok");
    const res = await callFeiePrintEdge({
      action: "test",
      sn: cfg.sn || undefined,
      paper_width: cfg.paper_width
    });
    if (res.ok) {
      setFeieModalStatus(`🎉 配网成功！打印机 ${res.sn || st.sn} 在线正常，测试小票已发出。`, "ok");
      showPosToast("✅ 打印机已上线并发送测试小票", "success", 3200);
    } else {
      setFeieModalStatus(`打印机已上线，但测试打印失败：${res.error || "未知错误"}`, "err");
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function refreshPosFeieBridgeStatus(force = false) {
  const badge = document.getElementById("posFeieBridgeBadge");
  const details = document.getElementById("posGuardSetupDetails");
  const expandBtn = document.getElementById("posGuardExpandBtn");
  if (!badge) return;
  if (!window.FeieWifiGuide || typeof window.FeieWifiGuide.checkLocalBridgeHealth !== "function") {
    badge.textContent = "不可用";
    badge.style.color = "#64748b";
    return;
  }
  const modeEl = document.getElementById("posPrinterModeSelect");
  const mode = modeEl ? modeEl.value : getPrinterModeFromConfig(posFeieConfig);
  const showFeie = mode === "dual" || mode === "feie";
  badge.textContent = "检测中...";
  badge.style.color = "#2563eb";
  const st = await window.FeieWifiGuide.checkLocalBridgeHealth(force);
  if (st.online) {
    if (st.local_print_supported) {
      const kaText = showFeie && st.keepalive_ip ? ` · 防掉网 ${st.keepalive_ip}` : "";
      badge.textContent = `已连接（约 0.5 秒极速出票${kaText}）`;
      badge.style.color = "#15803d";
      if (details) details.style.display = "none";
      if (expandBtn) {
        expandBtn.style.display = "inline-flex";
        expandBtn.textContent = "重装守护";
      }
    } else {
      badge.textContent = "旧版守护（需重装以支持本机 POS58）";
      badge.style.color = "#b45309";
      if (details) details.style.display = "block";
      if (expandBtn) expandBtn.style.display = "none";
    }
  } else {
    badge.textContent = "未安装/未运行（需先运行下方安装脚本）";
    badge.style.color = "#b45309";
    if (details) details.style.display = "block";
    if (expandBtn) expandBtn.style.display = "none";
  }
}

async function refreshPosLocalPrintersList(showTip = false) {
  const sel = document.getElementById("localPos58PrinterSelect");
  if (!sel) return;
  const currentVal = sel.value || posFeieConfig.local_printer_name || "";
  if (!window.FeieWifiGuide || typeof window.FeieWifiGuide.listLocalPrinters !== "function") return;
  const res = await window.FeieWifiGuide.listLocalPrinters();
  if (!res.ok) {
    if (showTip) setFeieModalStatus(res.error || "获取本机打印机列表失败", "err");
    return;
  }
  const printers = Array.isArray(res.printers) ? res.printers : [];
  sel.innerHTML = "";
  const autoOpt = document.createElement("option");
  autoOpt.value = "";
  autoOpt.textContent = res.default_pos58 ? `自动识别 (${res.default_pos58})` : "自动识别 POS58 打印机";
  sel.appendChild(autoOpt);
  printers.forEach((name) => {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    sel.appendChild(opt);
  });
  if (currentVal && printers.includes(currentVal)) {
    sel.value = currentVal;
  } else if (currentVal) {
    const extra = document.createElement("option");
    extra.value = currentVal;
    extra.textContent = `${currentVal} (未检测到)`;
    sel.appendChild(extra);
    sel.value = currentVal;
  } else {
    sel.value = "";
  }
  if (showTip) {
    setFeieModalStatus(
      printers.length
        ? `已检测到 ${printers.length} 台本机打印机${res.default_pos58 ? `，默认识别：${res.default_pos58}` : ""}`
        : "未检测到已安装的 Windows 打印机",
      printers.length ? "ok" : "err"
    );
  }
}

function downloadPosFeieBridgeBat() {
  if (!window.FeieWifiGuide || typeof window.FeieWifiGuide.buildUnifiedPrintGuardInstallerBat !== "function") return;
  const ipEl = document.getElementById("posFeieStaticIpInput");
  const rawIp = ipEl ? String(ipEl.value || "").trim() : "";
  const validIp = rawIp ? window.FeieWifiGuide.normalizeStaticIp(rawIp) : "";
  if (validIp) window.FeieWifiGuide.savePrefs({ static_ip: validIp });
  const built = window.FeieWifiGuide.buildUnifiedPrintGuardInstallerBat(validIp, 45);
  const ok = window.FeieWifiGuide.downloadTextFile(built.filename, built.content);
  if (ok) {
    setFeieModalStatus(`已下载一键静默安装程序 ${built.filename}。双击运行一次即可自动后台运行并开机自启（无黑框）；若 Windows 提示风险，点「更多信息 → 仍要运行」即可。`, "ok");
    showPosToast(`已下载 ${built.filename}`, "success", 3200);
  } else {
    setFeieModalStatus("浏览器拦截了下载，请允许本页面下载文件后重试", "err");
  }
}

function openFeiePrinterModal(initialTab = "") {
  if (!requirePosStaffAuth("小票待补打与打印机管理")) return;
  loadFeiePrinterConfig();
  loadFeiePendingPrints();
  renderFeiePendingPrintsList();
  const mode = getPrinterModeFromConfig(posFeieConfig);
  const showFeie = mode === "feie" || mode === "dual";
  const settingsModal = document.getElementById("posPrinterSettingsModal");
  if (settingsModal) settingsModal.classList.remove("open");
  const modal = document.getElementById("feiePrinterModal");
  if (modal) modal.classList.add("open");
  if (!posFeieConfig.local_enabled && showFeie && (posFeieLiveStatus.state === "offline" || posFeieLiveStatus.state === "abnormal")) {
    setFeieModalStatus(`最近检测状态：${posFeieLiveStatus.status_text || "飞鹅打印机异常/离线"}，可点右上角「打印机设置」切换为本机 POS58 或重新配网。`, "err");
  } else if (posFeiePendingPrints.length > 0) {
    setFeieModalStatus(`当前有 ${posFeiePendingPrints.length} 张漏打小票待补打，点击「全部一键补打」即可立即补出。`, "");
  } else if (posFeieConfig.local_enabled && showFeie && (posFeieLiveStatus.state === "offline" || posFeieLiveStatus.state === "abnormal")) {
    setFeieModalStatus(`当前优先使用本机 POS58 出票；飞鹅云打印机当前状态：${posFeieLiveStatus.status_text || "离线"}（不影响 POS58 正常打印）。`, "");
  } else {
    setFeieModalStatus("");
  }
  if (initialTab === "basic" || initialTab === "wifi") {
    openPosPrinterSettingsModal(initialTab);
  }
}

function closeFeiePrinterModal() {
  const settingsModal = document.getElementById("posPrinterSettingsModal");
  if (settingsModal) settingsModal.classList.remove("open");
  const modal = document.getElementById("feiePrinterModal");
  if (modal) modal.classList.remove("open");
}

function openPosPrinterSettingsModal(initialSubTab = "basic") {
  if (!requirePosStaffAuth("配置小票打印机")) return;
  loadFeiePrinterConfig();
  const modeEl = document.getElementById("posPrinterModeSelect");
  const localSelEl = document.getElementById("localPos58PrinterSelect");
  const snEl = document.getElementById("feiePrinterSnInput");
  const widthEl = document.getElementById("feiePaperWidthSelect");
  const timesEl = document.getElementById("feiePrintTimesSelect");
  const dbgEl = document.getElementById("feiePrintDebugToggle");
  const mode = getPrinterModeFromConfig(posFeieConfig);
  if (modeEl) modeEl.value = mode;
  syncPosPrinterModalModeUI(mode);
  if (localSelEl) {
    const curName = posFeieConfig.local_printer_name || "";
    if (curName && !Array.from(localSelEl.options).some(o => o.value === curName)) {
      const opt = document.createElement("option");
      opt.value = curName;
      opt.textContent = curName;
      localSelEl.appendChild(opt);
    }
    localSelEl.value = curName;
  }
  if (snEl) snEl.value = posFeieConfig.sn;
  if (widthEl) widthEl.value = String(posFeieConfig.paper_width);
  if (timesEl) timesEl.value = String(posFeieConfig.times);
  if (dbgEl) dbgEl.checked = posFeieConfig.print_debug;
  hydratePosFeieWifiFields();
  const showFeie = mode === "feie" || mode === "dual";
  const targetSubTab = initialSubTab === "wifi" && showFeie ? "wifi" : "basic";
  switchPosFeieModalTab(targetSubTab);
  const modal = document.getElementById("posPrinterSettingsModal");
  if (modal) modal.classList.add("open");
  if (!posFeieConfig.local_enabled && showFeie && (posFeieLiveStatus.state === "offline" || posFeieLiveStatus.state === "abnormal")) {
    setFeieModalStatus(`飞鹅当前状态：${posFeieLiveStatus.status_text || "离线"}，可切换为「本机 POS58 打印机」或前往「飞鹅 Wi-Fi 配网」。`, "err");
  } else {
    setFeieModalStatus("");
  }
  refreshPosFeieBridgeStatus(true);
  refreshPosLocalPrintersList(false);
}

function closePosPrinterSettingsModal() {
  const modal = document.getElementById("posPrinterSettingsModal");
  if (modal) modal.classList.remove("open");
}

function readFeieConfigFromModal() {
  const modeEl = document.getElementById("posPrinterModeSelect");
  const mode = modeEl ? modeEl.value : getPrinterModeFromConfig(posFeieConfig);
  const localSelEl = document.getElementById("localPos58PrinterSelect");
  const snEl = document.getElementById("feiePrinterSnInput");
  const widthEl = document.getElementById("feiePaperWidthSelect");
  const timesEl = document.getElementById("feiePrintTimesSelect");
  const dbgEl = document.getElementById("feiePrintDebugToggle");
  return {
    enabled: true,
    feie_enabled: mode === "feie" || mode === "dual",
    sn: snEl ? String(snEl.value || "").trim() : posFeieConfig.sn,
    paper_width: widthEl && Number(widthEl.value) === 80 ? 80 : 58,
    times: timesEl ? Math.max(1, Math.min(3, Math.floor(Number(timesEl.value) || 1))) : 1,
    print_debug: dbgEl ? dbgEl.checked : posFeieConfig.print_debug,
    local_enabled: mode === "local" || mode === "dual",
    local_printer_name: localSelEl ? String(localSelEl.value || "").trim() : String(posFeieConfig.local_printer_name || ""),
    pos58_primary_v1: true,
    pos58_dropdown_v1: true
  };
}

function saveFeiePrinterConfig() {
  const nextCfg = readFeieConfigFromModal();
  if (nextCfg.enabled && !nextCfg.feie_enabled && !nextCfg.local_enabled) {
    setFeieModalStatus("请至少启用「本机主打印机（POS58）」或「飞鹅云 Wi-Fi 打印机」中的一项", "err");
    return;
  }
  posFeieConfig = nextCfg;
  persistFeiePrinterConfig();
  posFeieLiveStatus = { state: "unknown", status_text: "", checked_at: 0 };
  updateFeiePrinterButtonUI();
  closePosPrinterSettingsModal();
  const channels = [
    posFeieConfig.local_enabled ? `本机(${posFeieConfig.local_printer_name || "POS58"})` : "",
    posFeieConfig.feie_enabled ? "飞鹅云" : ""
  ].filter(Boolean).join(" + ");
  showPosToast(
    posFeieConfig.enabled
      ? `已保存打印设置：${channels} · 自动打印 ${posFeieConfig.times} 联 (${posFeieConfig.paper_width}mm)`
      : "已保存打印设置：已暂停下单自动打印",
    "success",
    3000
  );
  if (posFeieConfig.enabled && posFeieConfig.feie_enabled) {
    pollFeiePrinterHealth(false);
  }
}

function getCurrentCashierDisplayName() {
  if (currentPosProfile && currentPosProfile.display_name) return currentPosProfile.display_name;
  if (authSession && authSession.email) return authSession.email.split("@")[0];
  return "";
}

async function callFeiePrintEdge(payload) {
  if (isPosEffectivelyOffline()) {
    return { ok: false, error: "当前网络离线，无法连接飞鹅云打印服务" };
  }
  if (!hasCloudAuthSession()) {
    return { ok: false, error: "当前为离线登录态，请联网重新登录后使用云打印" };
  }
  if (window.FeieWifiGuide && typeof window.FeieWifiGuide.invokeFeiePrint === "function") {
    return await window.FeieWifiGuide.invokeFeiePrint(authFetch, SUPABASE_ORIGIN, payload, {
      fetchExtra: { skipOfflineMark: true }
    });
  }
  try {
    const res = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/feie-print`, {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: 30000,
      skipOfflineMark: true
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        code: data.code || "",
        error: data.error || `飞鹅云打印调用失败 (HTTP ${res.status})`
      };
    }
    return data;
  } catch (e) {
    const rawMsg = (e && e.message) ? String(e.message) : "";
    const friendlyErr = (e && (e.isTimeout || e.code === "REQUEST_TIMEOUT" || e.name === "AbortError")) || /aborted/i.test(rawMsg)
      ? "飞鹅云打印请求超时（超过 30 秒），请稍后重试"
      : (rawMsg || "飞鹅云打印请求超时或网络异常");
    return {
      ok: false,
      code: (e && e.isTimeout) ? "REQUEST_TIMEOUT" : "",
      error: friendlyErr
    };
  }
}

async function queryFeiePrinterLiveStatus(snOverride) {
  const targetSn = typeof snOverride === "string" ? snOverride.trim() : posFeieConfig.sn;
  const res = await callFeiePrintEdge({
    action: "status",
    sn: targetSn || undefined
  });
  if (!res.ok) {
    return {
      queried: false,
      ok: false,
      code: res.code || "",
      error: res.error || "查询打印机状态失败"
    };
  }
  const parsed = parseFeieStatusText(res.status_text);
  const isDefaultPrinter = !snOverride || targetSn === posFeieConfig.sn;
  if (isDefaultPrinter) {
    posFeieLiveStatus = {
      state: parsed.state,
      status_text: parsed.status_text,
      checked_at: Date.now()
    };
    updateFeiePrinterButtonUI();
  }
  return {
    queried: true,
    ok: parsed.ok,
    state: parsed.state,
    sn: res.sn || targetSn,
    status_text: parsed.status_text
  };
}

async function pollLocalPrinterHealth() {
  if (!posFeieConfig.enabled || !posFeieConfig.local_enabled) return null;
  if (!window.FeieWifiGuide || typeof window.FeieWifiGuide.listLocalPrinters !== "function") return null;
  const listRes = await window.FeieWifiGuide.listLocalPrinters();
  if (!listRes || !listRes.ok || !listRes.statuses) return null;
  const targetName = String(posFeieConfig.local_printer_name || listRes.default_pos58 || "").trim();
  if (!targetName) return null;
  const st = listRes.statuses[targetName] ||
    (Object.entries(listRes.statuses).find(([k]) => k.toLowerCase() === targetName.toLowerCase()) || [])[1] ||
    null;
  if (!st) return null;
  if (!st.ok && (st.state === "abnormal" || st.code === "PRINTER_OUT_OF_PAPER")) {
    maybeShowPrinterAlertModal({
      channel: `本机 POS58 (${targetName})`,
      statusText: st.status_text || "状态异常",
      code: st.code || "PRINTER_ABNORMAL",
      force: false
    });
  } else if (st.ok && posPrinterAlertDismissKey && posPrinterAlertDismissKey.startsWith(`local:${targetName}:`)) {
    posPrinterAlertDismissKey = "";
  }
  return { printer_name: targetName, ...st };
}

let posPrinterAlertDismissKey = "";

function isPrinterPaperOrCoverIssue(code, statusText, errText) {
  const c = String(code || "").toUpperCase();
  if (c === "PRINTER_OUT_OF_PAPER" || c === "PRINTER_ABNORMAL") return true;
  const combined = `${statusText || ""} ${errText || ""}`;
  return /缺纸|没纸|纸尽|out\s*of\s*paper|paper\s*out|卡纸|未合盖|开盖|door\s*open|不正常/i.test(combined);
}

function showPosPrinterAlertModal({ channel = "打印机", statusText = "", code = "", orderNo = "", force = false } = {}) {
  const modal = document.getElementById("posPrinterAlertModal");
  if (!modal) return;
  const statusStr = String(statusText || "状态异常").trim();
  const isPaper = /缺纸|没纸|纸尽|out\s*of\s*paper|paper\s*out/i.test(statusStr) || String(code || "").toUpperCase() === "PRINTER_OUT_OF_PAPER";
  const dedupKey = `${channel.startsWith("本机") ? "local" : "feie"}:${channel}:${statusStr}`;
  if (!force && posPrinterAlertDismissKey === dedupKey) return;
  posPrinterAlertDismissKey = dedupKey;

  const titleEl = document.getElementById("posPrinterAlertTitle");
  const chEl = document.getElementById("posPrinterAlertChannel");
  const msgEl = document.getElementById("posPrinterAlertMessage");
  const pendingEl = document.getElementById("posPrinterAlertPendingHint");
  const checkEl = document.getElementById("posPrinterAlertCheckMsg");
  const pendingBtn = document.getElementById("btnPosPrinterAlertPending");

  if (titleEl) {
    titleEl.textContent = isPaper ? "打印机缺纸提醒" : "打印机状态异常提醒";
  }
  if (chEl) {
    chEl.textContent = channel;
  }
  if (msgEl) {
    const orderTip = orderNo ? `订单 [${orderNo}] 暂未出票。` : "";
    msgEl.textContent = isPaper
      ? `${orderTip}检测到打印机缺纸（${statusStr}），请立即更换热敏纸卷并合紧机盖！`
      : `${orderTip}检测到打印机异常（${statusStr}），请检查纸卷、纸仓盖及电源连接！`;
  }
  const pendingCount = Array.isArray(posFeiePendingPrints) ? posFeiePendingPrints.length : 0;
  if (pendingEl) {
    if (pendingCount > 0) {
      pendingEl.style.display = "block";
      pendingEl.textContent = `当前共有 ${pendingCount} 张漏打小票已暂存到「小票待补打」，装好纸后可一键补打。`;
    } else {
      pendingEl.style.display = "none";
    }
  }
  if (pendingBtn) {
    pendingBtn.style.display = pendingCount > 0 ? "inline-flex" : "none";
  }
  if (checkEl) {
    checkEl.style.display = "none";
    checkEl.className = "pos-printer-alert-check";
    checkEl.textContent = "";
  }
  modal.classList.add("open");
  if (typeof speakPosVoice === "function") {
    speakPosVoice(isPaper ? "打印机缺纸，请及时换纸" : "打印机状态异常，请检查");
  }
}

function maybeShowPrinterAlertModal(opts) {
  showPosPrinterAlertModal(opts);
}

function maybeShowPrinterAlertFromChannelResult(res, orderNo = "") {
  if (!res || res.ok) return false;
  if (res.localRes && !res.localRes.ok) {
    const lr = res.localRes;
    if (isPrinterPaperOrCoverIssue(lr.code, lr.status_text, lr.error)) {
      showPosPrinterAlertModal({
        channel: `本机 POS58${lr.printer_name ? ` (${lr.printer_name})` : ""}`,
        statusText: lr.status_text || lr.error || "缺纸/异常",
        code: lr.code || "PRINTER_ABNORMAL",
        orderNo,
        force: true
      });
      return true;
    }
  }
  if (res.feieRes && !res.feieRes.ok) {
    const fr = res.feieRes;
    if (isPrinterPaperOrCoverIssue(fr.code, fr.status_text, fr.error)) {
      showPosPrinterAlertModal({
        channel: "飞鹅云打印机",
        statusText: fr.status_text || fr.error || "缺纸/异常",
        code: fr.code || "PRINTER_ABNORMAL",
        orderNo,
        force: true
      });
      return true;
    }
  }
  return false;
}

function closePosPrinterAlertModal() {
  const modal = document.getElementById("posPrinterAlertModal");
  if (modal) modal.classList.remove("open");
}

function openPendingFromPrinterAlertModal() {
  closePosPrinterAlertModal();
  openFeiePrinterModal();
}

async function recheckPrinterFromAlertModal() {
  const btn = document.getElementById("btnPosPrinterAlertRecheck");
  const checkEl = document.getElementById("posPrinterAlertCheckMsg");
  if (btn) btn.disabled = true;
  if (checkEl) {
    checkEl.style.display = "block";
    checkEl.className = "pos-printer-alert-check";
    checkEl.textContent = "正在重新检测打印机状态...";
  }
  try {
    const issues = [];
    if (posFeieConfig.local_enabled && window.FeieWifiGuide && typeof window.FeieWifiGuide.listLocalPrinters === "function") {
      const listRes = await window.FeieWifiGuide.listLocalPrinters();
      if (!listRes || !listRes.ok) {
        issues.push(`本机打印守护未连接或版本过旧（${(listRes && listRes.error) || "请运行一键安装-收银打印守护.bat"}）`);
      } else if (listRes.statuses) {
        const targetName = String(posFeieConfig.local_printer_name || listRes.default_pos58 || "").trim();
        const st = targetName
          ? (listRes.statuses[targetName] || (Object.entries(listRes.statuses).find(([k]) => k.toLowerCase() === targetName.toLowerCase()) || [])[1] || null)
          : null;
        if (st && !st.ok) {
          issues.push(`本机 POS58 (${targetName})：${st.status_text || "异常"}`);
        }
      }
    }
    if (posFeieConfig.feie_enabled !== false) {
      if (isPosEffectivelyOffline() || !hasCloudAuthSession()) {
        if (!posFeieConfig.local_enabled) {
          issues.push("当前处于离线或未登录状态，无法检测飞鹅云打印机");
        }
      } else {
        const st = await queryFeiePrinterLiveStatus();
        if (!st || !st.queried) {
          issues.push(`飞鹅云打印机状态查询失败（${(st && st.error) || "请检查网络"}）`);
        } else if (!st.ok) {
          issues.push(`飞鹅云打印机：${st.status_text || "异常"}`);
        }
      }
    }
    if (issues.length > 0) {
      if (checkEl) {
        checkEl.className = "pos-printer-alert-check err";
        checkEl.textContent = `仍未恢复：${issues.join("；")}，请确认已装好纸并合紧机盖`;
      }
      return;
    }
    posPrinterAlertDismissKey = "";
    closePosPrinterAlertModal();
    const pendingCount = Array.isArray(posFeiePendingPrints) ? posFeiePendingPrints.length : 0;
    if (pendingCount > 0) {
      showPosToast(`✅ 打印机已恢复正常！有 ${pendingCount} 张待补打小票，已打开补打列表`, "success", 4200);
      openFeiePrinterModal();
    } else {
      showPosToast("✅ 打印机已恢复正常，可正常出票", "success", 3000);
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function pollFeiePrinterHealth(notifyOnDrop = true) {
  await pollLocalPrinterHealth().catch(() => {});
  if (!posFeieConfig.enabled || posFeieConfig.feie_enabled === false || isPosEffectivelyOffline() || !hasCloudAuthSession()) return;
  const prevState = posFeieLiveStatus.state;
  const st = await queryFeiePrinterLiveStatus();
  if (!st.queried) return;
  if (st.state === "offline" || st.state === "abnormal") {
    posFeiePendingRecoveryNotified = false;
  }
  if (notifyOnDrop && st.state === "offline" && prevState !== "offline") {
    if (posFeieConfig.local_enabled) {
      showPosToast("ℹ️ 飞鹅云打印机离线，当前继续由本机 POS58 优先出票", "warn", 4200);
    } else {
      showPosToast("⚠️ 飞鹅打印机已掉网（离线）！请检查打印机电源与 Wi-Fi，漏打小票会自动暂存待补打", "error", 8500);
    }
  } else if (st.state === "abnormal") {
    maybeShowPrinterAlertModal({
      channel: "飞鹅云打印机",
      statusText: st.status_text || "状态异常",
      code: "PRINTER_ABNORMAL",
      force: false
    });
    if (notifyOnDrop && prevState !== "abnormal") {
      if (posFeieConfig.local_enabled) {
        showPosToast(`ℹ️ 飞鹅云打印机异常（${st.status_text}），当前继续由本机 POS58 优先出票`, "warn", 4200);
      } else {
        showPosToast(`⚠️ 飞鹅打印机状态异常（${st.status_text}），请检查是否缺纸或未合盖！`, "error", 8000);
      }
    }
  } else if (st.state === "online") {
    if (posPrinterAlertDismissKey && posPrinterAlertDismissKey.startsWith("feie:")) {
      posPrinterAlertDismissKey = "";
    }
    const pendingCount = posFeiePendingPrints.length;
    if (pendingCount > 0 && (prevState === "offline" || prevState === "abnormal" || !posFeiePendingRecoveryNotified)) {
      posFeiePendingRecoveryNotified = true;
      showPosToast(`✅ 打印机已恢复在线！有 ${pendingCount} 张漏打小票待补打，请点右上角「小票待补打」一键补打`, "success", 9000);
      if (typeof speakPosVoice === "function") {
        speakPosVoice(`打印机已恢复在线，有${pendingCount}张小票待补打`);
      }
    } else if (prevState === "offline" || prevState === "abnormal") {
      showPosToast("✅ 飞鹅打印机已恢复在线，可正常出票", "success", 3600);
    }
  }
}

function startFeiePrinterHealthMonitor() {
  if (posFeieHealthTimer) clearInterval(posFeieHealthTimer);
  pollFeiePrinterHealth(true);
  // 维持原 90 秒巡检周期（后台标签页自动跳过），不增加任何额外云端/数据库请求
  posFeieHealthTimer = setInterval(() => {
    if (document.visibilityState === "visible") {
      pollFeiePrinterHealth(true);
    }
  }, 90000);
}

async function sendFeiePrintWithStatusCheck({ action = "print", sn, paper_width, times, raw_content, order }) {
  const targetSn = typeof sn === "string" ? sn.trim() : posFeieConfig.sn;
  const isDefaultPrinter = !targetSn || targetSn === posFeieConfig.sn;
  const ageMs = Date.now() - (posFeieLiveStatus.checked_at || 0);
  const canFastPath =
    action === "print" &&
    isDefaultPrinter &&
    posFeieLiveStatus.state === "online" &&
    ageMs >= 0 &&
    ageMs < 105000;

  if (canFastPath) {
    // 极速单请求通道：90 秒巡检周期内已确认在线，直接只发 1 次打印请求（省去二次往返与额外鉴权查库）
    return await callFeiePrintEdge({
      action,
      sn: sn || undefined,
      paper_width,
      times,
      raw_content: (typeof raw_content === "string" && raw_content.trim()) ? raw_content : undefined,
      order
    });
  }

  const st = await queryFeiePrinterLiveStatus(sn);
  if (!st.queried) {
    return {
      ok: false,
      code: st.code || "STATUS_CHECK_FAILED",
      error: st.error || "无法查询飞鹅打印机状态"
    };
  }
  if (st.state === "offline") {
    return {
      ok: false,
      code: "PRINTER_OFFLINE",
      sn: st.sn,
      status_text: st.status_text,
      error: `飞鹅打印机当前已离线（${st.status_text}），小票未打印`
    };
  }
  if (st.state === "abnormal") {
    return {
      ok: false,
      code: "PRINTER_ABNORMAL",
      sn: st.sn,
      status_text: st.status_text,
      error: `飞鹅打印机状态异常（${st.status_text}），请检查是否缺纸或未合盖`
    };
  }
  return await callFeiePrintEdge({
    action,
    sn: sn || undefined,
    paper_width,
    times,
    raw_content: (typeof raw_content === "string" && raw_content.trim()) ? raw_content : undefined,
    order
  });
}

async function checkFeiePrinterStatus() {
  const btn = document.getElementById("btnFeieCheckStatus");
  const cfg = readFeieConfigFromModal();
  if (btn) btn.disabled = true;
  setFeieModalStatus("正在向飞鹅云查询打印机状态...");
  try {
    const st = await queryFeiePrinterLiveStatus(cfg.sn);
    if (!st.queried) {
      setFeieModalStatus(st.error || "查询失败", "err");
    } else if (st.state === "offline") {
      setFeieModalStatus(`⚠️ 打印机 ${st.sn} 当前离线：${st.status_text}（请检查电源与 Wi-Fi 网络）`, "err");
    } else if (st.state === "abnormal") {
      setFeieModalStatus(`⚠️ 打印机 ${st.sn} 状态异常：${st.status_text}（请检查纸卷或机盖）`, "err");
    } else {
      setFeieModalStatus(`✅ 打印机 ${st.sn} 状态：${st.status_text}`, "ok");
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function sendFeieTestPrint() {
  const btn = document.getElementById("btnFeieTestPrint");
  const cfg = readFeieConfigFromModal();
  if (!cfg.feie_enabled && !cfg.local_enabled) {
    setFeieModalStatus("请先勾选至少一个打印通道（本机 POS58 或飞鹅云）", "err");
    return;
  }
  // 测试打印时同步保存弹窗中的通道与纸宽设置，避免测试通过但实际下单仍沿用旧开关
  posFeieConfig = { ...cfg, pos58_primary_v1: true };
  persistFeiePrinterConfig();
  updateFeiePrinterButtonUI();

  if (btn) btn.disabled = true;
  setFeieModalStatus("正在向已启用的打印机发送测试小票...");
  try {
    const tasks = [];
    if (cfg.local_enabled) {
      const sample = (window.ReceiptTemplate && window.ReceiptTemplate.SAMPLE_ORDERS && window.ReceiptTemplate.SAMPLE_ORDERS.walkin) || {
        order_no: "TEST-POS58",
        table_num: "测试",
        dining_mode: "dinein",
        items: [{ name_zh: "POS58 本机测试小票", qty: 1, price: 0 }],
        total_price: 0,
        payment_method: "测试",
        created_at: new Date().toISOString()
      };
      const testPayload = { ...sample, is_test: true, cashier_name: getCurrentCashierDisplayName() };
      const raw58 = buildPosReceiptRawContent(testPayload, 58) || "<CB>POS58 测试小票</CB><BR><C>本机打印连接正常</C><BR><BR>";
      if (window.FeieWifiGuide && typeof window.FeieWifiGuide.invokeLocalPrint === "function") {
        tasks.push(
          window.FeieWifiGuide.invokeLocalPrint({
            printer_name: cfg.local_printer_name || "",
            raw_content: raw58,
            times: 1,
            paper_width: 58
          }).then(r => ({ ch: `本机(${r.printer_name || cfg.local_printer_name || "POS58"})`, r }))
        );
      } else {
        tasks.push(Promise.resolve({ ch: "本机POS58", r: { ok: false, error: "本机打印模块未加载" } }));
      }
    }
    if (cfg.feie_enabled) {
      tasks.push(
        sendFeiePrintWithStatusCheck({
          action: "test",
          sn: cfg.sn || undefined,
          paper_width: cfg.paper_width
        }).then(r => ({ ch: "飞鹅云", r }))
      );
    }
    const results = await Promise.all(tasks);
    const okList = results.filter(x => x.r && x.r.ok);
    const errList = results.filter(x => !x.r || !x.r.ok);
    if (errList.length === 0) {
      const msg = `✅ 测试小票已发送（${okList.map(x => x.ch).join(" + ")}），请检查出纸情况！`;
      setFeieModalStatus(msg, "ok");
      showPosToast(msg, "success", 3000);
    } else if (okList.length > 0) {
      const msg = `⚠️ ${okList.map(x => x.ch).join("、")} 已出票；${errList.map(x => `${x.ch}失败(${x.r.error || "未知"})`).join("；")}`;
      setFeieModalStatus(msg, "err");
      showPosToast(msg, "warn", 5500);
      const ab = errList.find(x => isPrinterPaperOrCoverIssue(x.r && x.r.code, x.r && x.r.status_text, x.r && x.r.error));
      if (ab) showPosPrinterAlertModal({ channel: ab.ch, statusText: ab.r.status_text || ab.r.error, code: ab.r.code, force: true });
    } else {
      const firstErr = errList[0].r || {};
      const msg = errList.map(x => `${x.ch}：${(x.r && x.r.error) || "测试打印失败"}`).join("；");
      setFeieModalStatus(msg, "err");
      if (firstErr.code === "PRINTER_OFFLINE" || firstErr.code === "PRINTER_ABNORMAL") {
        showPosToast(`⚠️ ${msg}`, "error", 6500);
      }
      const ab = errList.find(x => isPrinterPaperOrCoverIssue(x.r && x.r.code, x.r && x.r.status_text, x.r && x.r.error));
      if (ab) showPosPrinterAlertModal({ channel: ab.ch, statusText: ab.r.status_text || ab.r.error, code: ab.r.code, force: true });
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

let posReceiptTemplateLastSyncAt = 0;

async function ensurePosReceiptTemplateSynced(force = false) {
  if (!window.ReceiptTemplate || isPosEffectivelyOffline()) return;
  // 模板已由主心跳 checkMenuVersionUpdate() 合并拉取；仅首次尚未同步或显式强制刷新时才单独请求数据库
  if (!force && posReceiptTemplateLastSyncAt > 0) return;
  try {
    const res = await posFetchWithTimeout(
      `${SUPABASE_URL}/settings?select=key,value&key=in.(receipt_shop_name,receipt_template,receipt_font_config,split_row_categories)`,
      { headers: HEADERS },
      2500
    );
    if (res.ok) {
      const rows = await res.json().catch(() => []);
      if (Array.isArray(rows)) {
        window.ReceiptTemplate.applySettingsRows(rows);
        posReceiptTemplateLastSyncAt = Date.now();
      }
    }
  } catch (e) {}
}

const POS_STORAGE_KEY_PRINT_COUNTS = "ymg_pos_print_counts_v1";

function formatReceiptCopyLabel(copyNo) {
  const n = Math.floor(Number(copyNo || 0));
  if (n < 2) return "";
  const map = { 2: "二联", 3: "三联", 4: "四联", 5: "五联", 6: "六联", 7: "七联", 8: "八联", 9: "九联", 10: "十联" };
  return map[n] || `第${n}联`;
}

function makePrintCountKey(source, idOrOrderNo) {
  const src = source === "online" ? "online" : "pos";
  const keyPart = String(idOrOrderNo ?? "").trim();
  return keyPart ? `${src}:${keyPart}` : "";
}

function loadPosPrintCountsMap() {
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY_PRINT_COUNTS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

function getOrderPrintCount(source, idOrOrderNo) {
  const key = makePrintCountKey(source, idOrOrderNo);
  if (!key) return 0;
  const map = loadPosPrintCountsMap();
  const entry = map[key];
  return Math.max(0, Math.floor(Number(entry && entry.count || 0)));
}

function recordOrderPrintSuccess(source, idOrOrderNo) {
  const key = makePrintCountKey(source, idOrOrderNo);
  if (!key) return 0;
  const map = loadPosPrintCountsMap();
  const prev = Math.max(0, Math.floor(Number(map[key] && map[key].count || 0)));
  const next = prev + 1;
  map[key] = { count: next, last_at: new Date().toISOString() };
  // 自动清理超过 7 天的旧打印计数，防止 localStorage 膨胀
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  Object.keys(map).forEach(k => {
    const ts = map[k] && map[k].last_at ? new Date(map[k].last_at).getTime() : 0;
    if (ts > 0 && ts < cutoff) delete map[k];
  });
  try {
    localStorage.setItem(POS_STORAGE_KEY_PRINT_COUNTS, JSON.stringify(map));
  } catch (e) {}
  if (document.getElementById("todayOrdersModal")?.classList.contains("open")) {
    renderTodayOrdersTable().catch(() => {});
  }
  return next;
}

function resolveMemberMetaById(memberId) {
  const mid = Number(memberId || 0);
  if (!mid || !Array.isArray(cachedMembersList) || !cachedMembersList.length) return null;
  const found = cachedMembersList.find(m => Number(m && m.id) === mid);
  if (!found) return null;
  return {
    name: String(found.name || "").trim(),
    phone: String(found.phone || "").trim()
  };
}

function enrichOnlineOrderWithMemberMeta(orderRecord) {
  if (!orderRecord || typeof orderRecord !== "object") return orderRecord;
  const out = { ...orderRecord };
  if (out.member_id) {
    const mem = resolveMemberMetaById(out.member_id);
    if (mem && mem.name) {
      out.member_name = mem.name;
    }
    if (!out.customer_phone && mem && mem.phone) {
      out.customer_phone = mem.phone;
    }
  }
  return out;
}

function enrichOrderPayloadForReceipt(orderPayload) {
  if (!orderPayload || typeof orderPayload !== "object") return orderPayload;
  if (!Array.isArray(orderPayload.items)) return orderPayload;
  if (window.ReceiptTemplate && typeof window.ReceiptTemplate.expandFreshCookedItems === "function") {
    return {
      ...orderPayload,
      items: window.ReceiptTemplate.expandFreshCookedItems(orderPayload.items, posMenuItems)
    };
  }
  return orderPayload;
}

function buildPosReceiptRawContent(orderPayload, paperWidth) {
  if (!window.ReceiptTemplate) return undefined;
  return window.ReceiptTemplate.renderFeieContent(enrichOrderPayloadForReceipt(orderPayload), paperWidth);
}

async function dispatchDualPosReceipt({ orderPayload, paperWidth, times = 1, skipFeieStatusCheck = false, rawContentOverride58 = null, rawContentOverrideEffective = null } = {}) {
  const feieOn = posFeieConfig.feie_enabled !== false;
  const localOn = Boolean(posFeieConfig.local_enabled);
  const effectiveTimes = Math.max(1, Math.min(3, Math.floor(Number(times) || 1)));
  const effectiveWidth = Number(paperWidth) === 80 ? 80 : 58;

  if (!feieOn && !localOn) {
    return { ok: false, anyOk: false, allOk: false, feieRes: null, localRes: null, error: "未启用任何打印通道" };
  }

  let localPromise = Promise.resolve(null);
  if (localOn) {
    const raw58 = rawContentOverride58 || buildPosReceiptRawContent(orderPayload, 58);
    if (window.FeieWifiGuide && typeof window.FeieWifiGuide.invokeLocalPrint === "function") {
      localPromise = window.FeieWifiGuide.invokeLocalPrint({
        printer_name: posFeieConfig.local_printer_name || "",
        raw_content: raw58,
        times: effectiveTimes,
        paper_width: 58
      });
    } else {
      localPromise = Promise.resolve({ ok: false, via: "local_pos58", error: "本机打印模块未加载" });
    }
  }

  let feiePromise = Promise.resolve(null);
  if (feieOn) {
    if (isPosEffectivelyOffline() || !hasCloudAuthSession()) {
      feiePromise = Promise.resolve({ ok: false, code: "OFFLINE", error: "收银端处于离线态" });
    } else {
      const reqPayload = {
        action: "print",
        sn: posFeieConfig.sn || undefined,
        paper_width: effectiveWidth,
        times: effectiveTimes,
        raw_content: rawContentOverrideEffective || buildPosReceiptRawContent(orderPayload, effectiveWidth),
        order: enrichOrderPayloadForReceipt(orderPayload)
      };
      feiePromise = skipFeieStatusCheck ? callFeiePrintEdge(reqPayload) : sendFeiePrintWithStatusCheck(reqPayload);
    }
  }

  const [localRes, feieRes] = await Promise.all([localPromise, feiePromise]);
  const feieOk = !feieOn || Boolean(feieRes && feieRes.ok);
  const localOk = !localOn || Boolean(localRes && localRes.ok);
  const anyOk = Boolean((localOn && localRes && localRes.ok) || (feieOn && feieRes && feieRes.ok));
  const allOk = feieOk && localOk;
  const okChannels = [];
  const errParts = [];
  if (localOn) {
    if (localRes && localRes.ok) okChannels.push(`本机(${localRes.printer_name || "POS58"})`);
    else errParts.push(`本机POS58：${(localRes && localRes.error) || "失败"}`);
  }
  if (feieOn) {
    if (feieRes && feieRes.ok) okChannels.push("飞鹅");
    else errParts.push(`飞鹅：${(feieRes && feieRes.error) || "失败"}`);
  }
  return {
    ok: allOk,
    anyOk,
    allOk,
    feieRes,
    localRes,
    okChannelsLabel: okChannels.join(" + "),
    error: errParts.join("；")
  };
}

async function printMemberRechargeReceipt(rechargeInfo) {
  if (!posFeieConfig.enabled || !rechargeInfo) return { ok: false, skipped: true };
  if (!window.ReceiptTemplate || typeof window.ReceiptTemplate.renderRechargeFeieContent !== "function") {
    return { ok: false, error: "小票模板未加载" };
  }
  const payload = {
    ...rechargeInfo,
    cashier_name: rechargeInfo.cashier_name || getCurrentCashierDisplayName()
  };
  ensurePosReceiptTemplateSynced().catch(() => {});
  const effectiveWidth = Number(posFeieConfig.paper_width) === 80 ? 80 : 58;
  const raw58 = window.ReceiptTemplate.renderRechargeFeieContent(payload, 58);
  const rawEffective = window.ReceiptTemplate.renderRechargeFeieContent(payload, effectiveWidth);
  const res = await dispatchDualPosReceipt({
    orderPayload: payload,
    paperWidth: effectiveWidth,
    times: 1,
    skipFeieStatusCheck: true,
    rawContentOverride58: raw58,
    rawContentOverrideEffective: rawEffective
  });
  if (!res.anyOk) {
    showPosToast(`会员充值已入账，但充值小票打印失败：${res.error || "请检查打印机"}`, "warning", 5000);
  }
  return res;
}

async function autoPrintPosOrder(orderRecord) {
  if (!posFeieConfig.enabled || !orderRecord) return;

  const orderPayload = {
    ...orderRecord,
    source: "pos",
    print_copy_no: 1,
    is_reprint: false,
    cashier_name: getCurrentCashierDisplayName()
  };
  const pendingUid = makeFeiePendingUid("pos", orderRecord.order_no, orderRecord.id);

  // 不阻塞出票：直接使用本地缓存的小票模板，后台异步刷新最新模板
  ensurePosReceiptTemplateSynced().catch(() => {});
  const res = await dispatchDualPosReceipt({
    orderPayload,
    paperWidth: posFeieConfig.paper_width,
    times: posFeieConfig.times
  });

  const localOn = Boolean(posFeieConfig.local_enabled);
  const localPrinted = Boolean(res.localRes && res.localRes.ok);
  const donePrimary = res.allOk || (localOn && localPrinted);
  if (res.anyOk) {
    recordOrderPrintSuccess("pos", orderRecord.order_no);
  }
  if (donePrimary) {
    removeFeiePendingPrint(pendingUid);
    if (res.allOk) {
      showPosToast(`${res.okChannelsLabel} 已出票 [${orderRecord.order_no}] (${posFeieConfig.times}联)`, "info", 2400);
    } else {
      showPosToast(`✅ ${res.okChannelsLabel} 已出票 [${orderRecord.order_no}]（飞鹅离线未出票）`, "warn", 4200);
    }
  } else {
    const feieErr = res.feieRes && !res.feieRes.ok ? res.feieRes : null;
    if (!res.anyOk || (!localOn && feieErr)) {
      enqueueFeiePendingPrint({
        source: "pos",
        order_no: orderRecord.order_no,
        order_id: orderRecord.id,
        table_num: orderRecord.table_num,
        total_price: orderRecord.total_price,
        times: posFeieConfig.times,
        paper_width: posFeieConfig.paper_width,
        reason: res.error || "打印失败",
        order_payload: orderPayload
      });
    }
    if (res.anyOk) {
      showPosToast(`⚠️ ${res.okChannelsLabel} 已出票 [${orderRecord.order_no}]，但${res.error}`, "warn", 6500);
    } else if (feieErr && feieErr.code === "PRINTER_OFFLINE") {
      showPosToast(`⚠️ 打印机已离线，小票未打印 [${orderRecord.order_no}]！已自动暂存，恢复上线后可一键补打`, "error", 8500);
    } else if (feieErr && feieErr.code === "PRINTER_ABNORMAL") {
      showPosToast(`⚠️ 打印机异常（${feieErr.status_text}），小票未打印 [${orderRecord.order_no}]！已暂存至「小票待补打」`, "error", 8500);
    } else if (feieErr && feieErr.code === "MISSING_SN") {
      showPosToast("小票未打印：请点右上角「小票打印」填写飞鹅打印机 SN 编号（已暂存待补打）", "warn", 5000);
    } else {
      showPosToast(`⚠️ 小票打印失败 [${orderRecord.order_no}]：${res.error || "请检查打印机状态"}（已暂存待补打）`, "error", 6500);
    }
    maybeShowPrinterAlertFromChannelResult(res, orderRecord.order_no);
  }
}

async function autoPrintOnlineOrder(orderRecord) {
  if (!posFeieConfig.enabled || !orderRecord) return;

  const enriched = enrichOnlineOrderWithMemberMeta(orderRecord);
  const label = enriched.order_no || `#${enriched.id}`;
  const orderPayload = {
    ...enriched,
    is_paid: true,
    source: "online",
    print_copy_no: 1,
    is_reprint: false,
    cashier_name: getCurrentCashierDisplayName()
  };
  const pendingUid = makeFeiePendingUid("online", enriched.order_no, enriched.id);

  // 不阻塞出票：直接使用本地缓存的小票模板，后台异步刷新最新模板
  ensurePosReceiptTemplateSynced().catch(() => {});
  const res = await dispatchDualPosReceipt({
    orderPayload,
    paperWidth: posFeieConfig.paper_width,
    times: posFeieConfig.times
  });

  const localOn = Boolean(posFeieConfig.local_enabled);
  const localPrinted = Boolean(res.localRes && res.localRes.ok);
  const donePrimary = res.allOk || (localOn && localPrinted);
  if (res.anyOk) {
    recordOrderPrintSuccess("online", enriched.id);
  }
  if (donePrimary) {
    removeFeiePendingPrint(pendingUid);
    if (res.allOk) {
      showPosToast(`${res.okChannelsLabel} 已出票 [${label}] (${posFeieConfig.times}联)`, "info", 2400);
    } else {
      showPosToast(`✅ ${res.okChannelsLabel} 已出票 [${label}]（飞鹅离线未出票）`, "warn", 4200);
    }
  } else {
    const feieErr = res.feieRes && !res.feieRes.ok ? res.feieRes : null;
    if (!res.anyOk || (!localOn && feieErr)) {
      enqueueFeiePendingPrint({
        source: "online",
        order_no: label,
        order_id: enriched.id,
        table_num: enriched.table_num,
        total_price: enriched.total_price,
        times: posFeieConfig.times,
        paper_width: posFeieConfig.paper_width,
        reason: res.error || "打印失败",
        order_payload: orderPayload
      });
    }
    if (res.anyOk) {
      showPosToast(`⚠️ ${res.okChannelsLabel} 已出票 [${label}]，但${res.error}`, "warn", 6500);
    } else if (feieErr && feieErr.code === "PRINTER_OFFLINE") {
      showPosToast(`⚠️ 确认收款成功，但打印机已离线未出票 [${label}]！已暂存至「小票待补打」，上线后可一键补打`, "error", 9000);
    } else if (feieErr && feieErr.code === "PRINTER_ABNORMAL") {
      showPosToast(`⚠️ 确认收款成功，但打印机异常（${feieErr.status_text}）未出票 [${label}]！已暂存至「小票待补打」`, "error", 9000);
    } else if (feieErr && feieErr.code === "MISSING_SN") {
      showPosToast("小票未打印：请点右上角「小票打印」填写飞鹅打印机 SN 编号（已暂存待补打）", "warn", 5000);
    } else {
      showPosToast(`⚠️ 线上订单小票打印失败 [${label}]：${res.error || "请检查打印机状态"}（已暂存待补打）`, "error", 6500);
    }
    maybeShowPrinterAlertFromChannelResult(res, label);
  }
}

async function reprintLocalOrder(orderNo) {
  if (!requirePosStaffAuth("补打小票")) return;
  const all = await idbGetAllOrders();
  const target = all.find(o => o.order_no === orderNo);
  if (!target) {
    showPosToast("未找到该本地订单", "warn");
    return;
  }
  const prevCount = getOrderPrintCount("pos", orderNo);
  const nextCopyNo = prevCount + 1;
  const copyLabel = formatReceiptCopyLabel(nextCopyNo);
  showPosToast(copyLabel ? `正在发送打印指令 [${orderNo} · ${copyLabel}]...` : `正在发送打印指令 [${orderNo}]...`, "info", 2000);
  ensurePosReceiptTemplateSynced().catch(() => {});
  const orderPayload = {
    ...target,
    source: "pos",
    print_copy_no: nextCopyNo,
    is_reprint: nextCopyNo >= 2,
    cashier_name: getCurrentCashierDisplayName()
  };
  const res = await dispatchDualPosReceipt({
    orderPayload,
    paperWidth: posFeieConfig.paper_width,
    times: 1
  });
  const localOn = Boolean(posFeieConfig.local_enabled);
  const localPrinted = Boolean(res.localRes && res.localRes.ok);
  if (res.anyOk) {
    recordOrderPrintSuccess("pos", orderNo);
  }
  if (res.allOk || (localOn && localPrinted)) {
    removeFeiePendingPrint(makeFeiePendingUid("pos", orderNo, target.id));
    if (res.allOk) {
      showPosToast(copyLabel ? `已重打【${copyLabel}】[${orderNo}] (${res.okChannelsLabel})` : `小票打印成功 [${orderNo}] (${res.okChannelsLabel})`, "success", 2600);
    } else {
      showPosToast(`✅ ${res.okChannelsLabel} 已补打 [${orderNo}]（飞鹅离线未出票）`, "warn", 3500);
    }
  } else if (res.anyOk) {
    showPosToast(`⚠️ ${res.okChannelsLabel} 已补打 [${orderNo}]，但${res.error}`, "warn", 5500);
  } else {
    showPosToast(`⚠️ 打印失败 [${orderNo}]：${res.error || "未知错误"}`, "error", 6000);
  }
  if (!res.allOk) maybeShowPrinterAlertFromChannelResult(res, orderNo);
}

async function reprintOnlineOrder(orderId) {
  if (!requirePosStaffAuth("打印线上订单小票")) return;
  const target = onlineIncomingOrders.find(o => Number(o.id) === Number(orderId));
  if (!target) {
    showPosToast("未找到该线上订单", "warn");
    return;
  }
  const enriched = enrichOnlineOrderWithMemberMeta(target);
  const label = enriched.order_no || `#${enriched.id}`;
  const prevCount = getOrderPrintCount("online", enriched.id);
  const nextCopyNo = prevCount + 1;
  const copyLabel = formatReceiptCopyLabel(nextCopyNo);
  showPosToast(copyLabel ? `正在发送打印指令 [${label} · ${copyLabel}]...` : `正在发送打印指令 [${label}]...`, "info", 2000);
  ensurePosReceiptTemplateSynced().catch(() => {});
  const orderPayload = {
    ...enriched,
    source: "online",
    print_copy_no: nextCopyNo,
    is_reprint: nextCopyNo >= 2,
    cashier_name: getCurrentCashierDisplayName()
  };
  const res = await dispatchDualPosReceipt({
    orderPayload,
    paperWidth: posFeieConfig.paper_width,
    times: 1
  });
  const localOn = Boolean(posFeieConfig.local_enabled);
  const localPrinted = Boolean(res.localRes && res.localRes.ok);
  if (res.anyOk) {
    recordOrderPrintSuccess("online", enriched.id);
  }
  if (res.allOk || (localOn && localPrinted)) {
    removeFeiePendingPrint(makeFeiePendingUid("online", enriched.order_no, enriched.id));
    if (res.allOk) {
      showPosToast(copyLabel ? `线上订单已重打【${copyLabel}】[${label}] (${res.okChannelsLabel})` : `线上订单小票已打印 [${label}] (${res.okChannelsLabel})`, "success", 2600);
    } else {
      showPosToast(`✅ ${res.okChannelsLabel} 已打印 [${label}]（飞鹅离线未出票）`, "warn", 3500);
    }
  } else if (res.anyOk) {
    showPosToast(`⚠️ ${res.okChannelsLabel} 已打印 [${label}]，但${res.error}`, "warn", 5500);
  } else {
    showPosToast(`⚠️ 打印失败 [${label}]：${res.error || "未知错误"}`, "error", 6000);
  }
  if (!res.allOk) maybeShowPrinterAlertFromChannelResult(res, label);
}

// ================= 系统启动入场 =================
async function initPOS() {
  // 立即在后台预热本地 IndexedDB（纯本地磁盘，~5ms），确保首单秒结绝不丢单
  ensureIdbReady().catch(() => {});
  try {
    authSession = loadStoredSession();
    currentPosProfile = authSession ? loadStoredProfile() : null;
    updateNetworkStatusUI();
  } catch (e) {
    console.warn("初始化会话状态异常:", e);
  }
  loadPersistedStates();
  // 0 毫秒优先渲染本地已保存菜单与分类，弱网/断网也能先点单收款
  loadLocalMenuAndRender();
  if (Array.isArray(window.__POS_EARLY_CLICK_QUEUE__) && window.__POS_EARLY_CLICK_QUEUE__.length) {
    const earlyClicks = window.__POS_EARLY_CLICK_QUEUE__.splice(0);
    earlyClicks.forEach((dishId) => {
      if (Number.isFinite(Number(dishId))) {
        handleDishClick(Number(dishId));
      }
    });
  }
  if (typeof window.dismissPosBootSplash === "function") {
    const elapsed = Date.now() - (Number(window.__POS_BOOT_START_TS__) || Date.now());
    const remainMs = Math.max(120, 650 - elapsed);
    setTimeout(() => {
      if (typeof window.dismissPosBootSplash === "function") {
        window.dismissPosBootSplash(false);
      }
    }, remainMs);
  }
  startClockAndAutoSyncTimer();
  loadFeiePrinterConfig();
  loadFeiePendingPrints();
  updateFeiePrinterButtonUI();
  updatePosOrderListenUI();
  updateOnlineOrderBadgeUI();
  bindPosAudioUnlockOnGesture();
  updateOperatorBadgeUI();
  applyPosAuthRestrictionsUI();
  renderPosDebugBanner();
  bindPosDebugSecretTap();

  const dishGridEl = document.getElementById("posDishGrid");
  if (dishGridEl) {
    dishGridEl.addEventListener("click", (e) => {
      if (isDishManageMode && isMenuDeleteJiggleMode && e.target === dishGridEl) {
        setMenuDeleteJiggleMode(false);
      }
    });
    initPosDishScrollbar(dishGridEl);
  }
  const remarkInpEl = document.getElementById("remarkTextInput");
  if (remarkInpEl) {
    remarkInpEl.addEventListener("input", () => {
      if (remarkReplacePending) {
        remarkReplacePending = false;
        remarkInpEl.placeholder = REMARK_DEFAULT_PLACEHOLDER;
        remarkInpEl.classList.remove("is-old-placeholder");
      }
    });
    remarkInpEl.addEventListener("keydown", (e) => {
      if ((e.key === "Backspace" || e.key === "Delete") && remarkReplacePending && !remarkInpEl.value) {
        clearRemarkInput();
      } else if (e.key === "Enter") {
        e.preventDefault();
        saveCartRemark();
      }
    });
  }
  document.addEventListener("keydown", (e) => {
    const keypadModalEl = document.getElementById("keypadModal");
    if (keypadModalEl?.classList.contains("open")) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeKeypadModal();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        submitKeypadModal();
        return;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        keypadNumPress("back");
        return;
      }
      if (/^[0-9.]$/.test(e.key)) {
        e.preventDefault();
        keypadNumPress(e.key);
        return;
      }
    }
    if (e.key === "Escape") {
      if (document.getElementById("remarkModal")?.classList.contains("open")) {
        closeRemarkModal();
        return;
      }
      if (document.getElementById("posSpicePickerModal")?.classList.contains("open")) {
        closePosSpiceModal();
        return;
      }
      if (isMenuDeleteJiggleMode) {
        setMenuDeleteJiggleMode(false);
      }
    }
  });

  const dbgParam = new URLSearchParams(window.location.search).get("debug");
  if ((dbgParam === "1" || dbgParam === "true") && !isPosDebugMode) {
    openPosDebugAuthModal();
  }

  if (!authSession) {
    openPosLoginModal(true);
  }

  // 离线自检、IndexedDB 初始化、壳缓存补全与云端同步全部放到首帧渲染后的后台并行执行，绝不阻塞本地菜单呈现与点单收银
  const scheduleBackgroundBoot = () => {
    setTimeout(() => {
      (async () => {
        try {
          await initIndexedDB();
          await Promise.all([
            restorePosDeviceIdentityOnBoot().catch(() => {}),
            syncDailySeqWithIndexedDB().catch(() => {})
          ]);
          if (navigator.storage && typeof navigator.storage.persist === "function") {
            navigator.storage.persist().catch(() => {});
          }
          const pending = await idbGetPendingOrders().catch(() => []);
          posSyncState.pending_count = Array.isArray(pending) ? pending.length : 0;
          posSyncState.has_pending_orders = posSyncState.pending_count > 0;
          saveSyncState();
        } catch (e) {
          console.warn("后台初始化本地数据库异常:", e);
        }
      })();

      // 离线自检与云端同步并行启动，互不阻塞；所有联网任务延后 1.2 秒错峰执行，确保极慢网下本地点单零卡顿
      refreshOfflineReadiness()
        .then((initReport) => {
          if (navigator.onLine !== false && !posOfflineAutoWarmAttempted && initReport && initReport.checks.some(c => c.key === "sw_shell" && c.status !== "ok")) {
            posOfflineAutoWarmAttempted = true;
            setTimeout(() => {
              warmPosOfflineShellCache({ forceReload: false })
                .then(() => refreshOfflineReadiness())
                .catch(() => {});
            }, 3000);
          }
        })
        .catch(() => {});

      // 已登录态：所有云端拉取全部放后台慢速错峰执行，任一环节超时绝不阻断本地点单与收银
      if (authSession && navigator.onLine !== false) {
        setTimeout(() => {
          (async () => {
            if (hasCloudAuthSession()) {
              await loadPosAdminProfile().catch(() => {});
              await syncPosDeviceWithCloud({ mode: "auto" }).catch(() => {});
            }
            await checkMenuVersionUpdate(false).catch(() => {});
            if (hasCloudAuthSession()) {
              if (getPendingOfflineMemberDeductsCount() > 0) {
                await syncPendingOfflineMemberDeducts({ silent: false }).catch(() => {});
              }
              await refreshMembersCache(false).catch(() => {});
              await fetchOnlineIncomingOrders(false).catch(() => {});
              startFeiePrinterHealthMonitor();
            }
            await refreshOfflineReadiness().catch(() => {});
          })();
        }, 1200);
      }
    }, 0);
  };

  if (typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(scheduleBackgroundBoot);
  } else {
    scheduleBackgroundBoot();
  }
}

function updatePosDishScrollbar() {
  const gridEl = document.getElementById("posDishGrid");
  const barEl = document.getElementById("posDishScrollBar");
  const trackEl = document.getElementById("posDishScrollTrack");
  const thumbEl = document.getElementById("posDishScrollThumb");
  const leftBtn = document.getElementById("posDishScrollLeft");
  const rightBtn = document.getElementById("posDishScrollRight");
  if (!gridEl || !barEl || !trackEl || !thumbEl) return;

  const maxScroll = Math.max(0, gridEl.scrollWidth - gridEl.clientWidth);
  if (maxScroll <= 1) {
    barEl.classList.add("is-disabled");
    thumbEl.style.width = "100%";
    thumbEl.style.transform = "translateX(0px)";
    if (leftBtn) leftBtn.disabled = true;
    if (rightBtn) rightBtn.disabled = true;
    return;
  }

  barEl.classList.remove("is-disabled");
  const trackWidth = trackEl.clientWidth;
  if (trackWidth <= 0) return;

  const ratio = gridEl.clientWidth / Math.max(1, gridEl.scrollWidth);
  const thumbWidth = Math.max(56, Math.min(trackWidth, Math.round(trackWidth * ratio)));
  const maxThumbX = Math.max(1, trackWidth - thumbWidth);
  const thumbX = Math.max(0, Math.min(maxThumbX, Math.round((gridEl.scrollLeft / maxScroll) * maxThumbX)));

  thumbEl.style.width = `${thumbWidth}px`;
  thumbEl.style.transform = `translateX(${thumbX}px)`;
  if (leftBtn) leftBtn.disabled = gridEl.scrollLeft <= 1;
  if (rightBtn) rightBtn.disabled = gridEl.scrollLeft >= maxScroll - 1;
}

function initPosDishScrollbar(gridEl) {
  if (!gridEl || gridEl.dataset.scrollbarBound === "1") return;
  gridEl.dataset.scrollbarBound = "1";

  const trackEl = document.getElementById("posDishScrollTrack");
  const thumbEl = document.getElementById("posDishScrollThumb");
  const leftBtn = document.getElementById("posDishScrollLeft");
  const rightBtn = document.getElementById("posDishScrollRight");

  gridEl.addEventListener("scroll", updatePosDishScrollbar, { passive: true });
  gridEl.addEventListener("wheel", (e) => {
    if (gridEl.scrollWidth > gridEl.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      gridEl.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  }, { passive: false });

  // 支持手指/触控板/鼠标直接在菜品区左右拖动滑动（含未满屏/边缘弹性回弹，兼容 Android 与 Windows PWA）
  let swipeState = null;
  let inertiaRafId = 0;
  let bounceTimerId = 0;
  let currentOverscrollX = 0;

  const dampOverscroll = (raw) => {
    if (!raw) return 0;
    const maxPull = 56;
    const abs = Math.abs(raw);
    const damped = maxPull * (1 - Math.exp(-abs / 140));
    return raw > 0 ? damped : -damped;
  };

  const setOverscrollVisual = (px) => {
    currentOverscrollX = px;
    if (bounceTimerId) {
      clearTimeout(bounceTimerId);
      bounceTimerId = 0;
    }
    gridEl.classList.remove("is-bouncing");
    gridEl.style.transform = Math.abs(px) < 0.2 ? "" : `translate3d(${px.toFixed(1)}px, 0, 0)`;
  };

  const springBackOverscroll = () => {
    if (Math.abs(currentOverscrollX) < 0.2) {
      setOverscrollVisual(0);
      return;
    }
    currentOverscrollX = 0;
    gridEl.classList.add("is-bouncing");
    void gridEl.offsetWidth;
    gridEl.style.transform = "translate3d(0px, 0, 0)";
    if (bounceTimerId) clearTimeout(bounceTimerId);
    bounceTimerId = setTimeout(() => {
      bounceTimerId = 0;
      gridEl.classList.remove("is-bouncing");
      gridEl.style.transform = "";
    }, 300);
  };

  const stopSwipeInertia = () => {
    if (inertiaRafId) {
      cancelAnimationFrame(inertiaRafId);
      inertiaRafId = 0;
    }
    if (bounceTimerId || Math.abs(currentOverscrollX) >= 0.2 || gridEl.classList.contains("is-bouncing")) {
      setOverscrollVisual(0);
    }
  };

  gridEl.addEventListener("pointerdown", (e) => {
    stopSwipeInertia();
    if (e.button && e.button !== 0) return;
    if (isDishManageMode && isMenuDeleteJiggleMode) return;
    if (e.target && e.target.closest(".pos-card-del-badge, .pos-cat-del-badge, .avail-toggle-btn")) return;

    const isTouch = e.pointerType === "touch";
    swipeState = {
      pointerId: e.pointerId,
      isTouch,
      startX: e.clientX,
      startY: e.clientY,
      startScrollLeft: gridEl.scrollLeft,
      startScrollTop: gridEl.scrollTop,
      lastX: e.clientX,
      lastTime: performance.now(),
      velocityX: 0,
      dragged: false,
      jsFallbackTouch: false
    };

    const onMove = (ev) => {
      if (!swipeState || ev.pointerId !== swipeState.pointerId) return;
      const dx = ev.clientX - swipeState.startX;
      const dy = ev.clientY - swipeState.startY;
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);

      if (!swipeState.dragged && (absDx > 7 || absDy > 7)) {
        if (isDishManageMode && isMenuDeleteJiggleMode) {
          cleanupSwipe();
          return;
        }
        swipeState.dragged = true;
        if (!swipeState.isTouch) {
          gridEl.classList.add("is-dragging");
        }
      }
      if (!swipeState.dragged) return;

      const now = performance.now();
      const dt = Math.max(1, now - swipeState.lastTime);
      swipeState.velocityX = (ev.clientX - swipeState.lastX) / dt;
      swipeState.lastX = ev.clientX;
      swipeState.lastTime = now;

      const maxScrollLeft = Math.max(0, gridEl.scrollWidth - gridEl.clientWidth);
      const rawTargetScroll = swipeState.startScrollLeft - dx;
      let overscrollRaw = 0;

      if (maxScrollLeft <= 1) {
        overscrollRaw = dx;
      } else if (rawTargetScroll < 0) {
        overscrollRaw = -rawTargetScroll;
      } else if (rawTargetScroll > maxScrollLeft) {
        overscrollRaw = maxScrollLeft - rawTargetScroll;
      }

      if (swipeState.isTouch) {
        // 优先让浏览器原生 touch-pan 滚动；若未溢出、到达边缘或未触发原生滚动，则启用 JS 跟随/边缘回弹
        if (
          !swipeState.jsFallbackTouch &&
          (maxScrollLeft <= 1 || overscrollRaw !== 0 || (absDx > 14 && Math.abs(gridEl.scrollLeft - swipeState.startScrollLeft) < 2))
        ) {
          swipeState.jsFallbackTouch = true;
        }
        if (swipeState.jsFallbackTouch) {
          if (maxScrollLeft > 1) {
            gridEl.scrollLeft = Math.min(maxScrollLeft, Math.max(0, rawTargetScroll));
          }
          setOverscrollVisual(dampOverscroll(overscrollRaw));
        }
      } else {
        if (maxScrollLeft > 1) {
          gridEl.scrollLeft = Math.min(maxScrollLeft, Math.max(0, rawTargetScroll));
        }
        setOverscrollVisual(dampOverscroll(overscrollRaw));
        if (gridEl.scrollHeight > gridEl.clientHeight + 2) {
          gridEl.scrollTop = swipeState.startScrollTop - dy;
        }
      }
    };

    const cleanupSwipe = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      gridEl.classList.remove("is-dragging");
      swipeState = null;
    };

    const onEnd = (ev) => {
      if (!swipeState || ev.pointerId !== swipeState.pointerId) return;
      const wasDragged = swipeState.dragged;
      const hasOverscroll = Math.abs(currentOverscrollX) >= 0.2;
      const maxScrollLeft = Math.max(0, gridEl.scrollWidth - gridEl.clientWidth);
      const shouldInertia = wasDragged && !hasOverscroll && maxScrollLeft > 1 && (!swipeState.isTouch || swipeState.jsFallbackTouch);
      let vx = swipeState.velocityX;
      cleanupSwipe();

      if (wasDragged) {
        posLongPressState.suppressClickUntil = Date.now() + 360;
      }
      if (hasOverscroll) {
        springBackOverscroll();
      }
      if (shouldInertia && Math.abs(vx) > 0.15) {
        let lastFrame = performance.now();
        const stepInertia = (now) => {
          const dt = Math.min(32, Math.max(1, now - lastFrame));
          lastFrame = now;
          const prevScroll = gridEl.scrollLeft;
          gridEl.scrollLeft -= vx * dt;
          if (Math.abs(gridEl.scrollLeft - prevScroll) < 0.1) {
            inertiaRafId = 0;
            return;
          }
          vx *= Math.pow(0.92, dt / 16);
          if (Math.abs(vx) > 0.03) {
            inertiaRafId = requestAnimationFrame(stepInertia);
          } else {
            inertiaRafId = 0;
          }
        };
        inertiaRafId = requestAnimationFrame(stepInertia);
      }
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  });

  window.addEventListener("resize", () => requestAnimationFrame(updatePosDishScrollbar), { passive: true });

  const stepScroll = (dir) => {
    const step = Math.max(220, Math.round(gridEl.clientWidth * 0.72));
    gridEl.scrollBy({ left: dir * step, behavior: "smooth" });
  };
  if (leftBtn) leftBtn.addEventListener("click", () => stepScroll(-1));
  if (rightBtn) rightBtn.addEventListener("click", () => stepScroll(1));

  if (trackEl && thumbEl) {
    let dragging = false;
    let startX = 0;
    let startScrollLeft = 0;

    thumbEl.addEventListener("pointerdown", (e) => {
      const maxScroll = gridEl.scrollWidth - gridEl.clientWidth;
      if (maxScroll <= 1) return;
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      startX = e.clientX;
      startScrollLeft = gridEl.scrollLeft;
      thumbEl.classList.add("dragging");
      try { thumbEl.setPointerCapture(e.pointerId); } catch (_) {}
    });

    thumbEl.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const maxScroll = Math.max(0, gridEl.scrollWidth - gridEl.clientWidth);
      const maxThumbX = Math.max(1, trackEl.clientWidth - thumbEl.offsetWidth);
      const deltaX = e.clientX - startX;
      gridEl.scrollLeft = startScrollLeft + (deltaX / maxThumbX) * maxScroll;
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      thumbEl.classList.remove("dragging");
    };
    thumbEl.addEventListener("pointerup", endDrag);
    thumbEl.addEventListener("pointercancel", endDrag);

    trackEl.addEventListener("pointerdown", (e) => {
      if (e.target !== trackEl) return;
      const maxScroll = Math.max(0, gridEl.scrollWidth - gridEl.clientWidth);
      if (maxScroll <= 1) return;
      const rect = trackEl.getBoundingClientRect();
      const maxThumbX = Math.max(1, rect.width - thumbEl.offsetWidth);
      const clickRatio = Math.max(0, Math.min(1, (e.clientX - rect.left - thumbEl.offsetWidth / 2) / maxThumbX));
      gridEl.scrollTo({ left: clickRatio * maxScroll, behavior: "smooth" });
    });
  }

  requestAnimationFrame(updatePosDishScrollbar);
}

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", initPOS);
} else {
  initPOS();
}
