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
const POS_STORAGE_KEY_PROFILE = "ymg_pos_profile_v1";
const POS_STORAGE_KEY_DEVICE_ID = "ymg_pos_device_id";
const POS_OFFLINE_VAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const POS_OFFLINE_PBKDF2_ITERS = 100000;

const POS_STORAGE_KEY_MENU = "pos_cache_menu_items";
const POS_STORAGE_KEY_MENU_VER = "pos_cache_menu_version";
const POS_STORAGE_KEY_CAT_ORDER = "pos_cache_category_order";
const POS_STORAGE_KEY_PKG_FEE = "pos_cache_packaging_fee";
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
const DEBUG_PWD_KEY = "ymg_debug_pwd";
const POS_DEBUG_FALLBACK_HASH = "b861815cfebc789fa3b268b1b8e8471e2e6ceab4c190a236cc8db6a705da0e33";

function initPosDebugMode() {
  try {
    const p = new URLSearchParams(window.location.search).get("debug");
    if (p === "0" || p === "false") {
      sessionStorage.removeItem(DEBUG_SESSION_KEY);
      sessionStorage.removeItem(DEBUG_PWD_KEY);
      return false;
    }
    return sessionStorage.getItem(DEBUG_SESSION_KEY) === "1";
  } catch (e) {
    return false;
  }
}
let isPosDebugMode = initPosDebugMode();

// 数据库 IndexedDB 配置（存储本地离线账单）
const IDB_NAME = "COD8_POS_LOCAL_DB";
const IDB_VERSION = 1;
const IDB_STORE_ORDERS = "pos_local_orders";

let idb = null;

// Auth 运行时状态
let authSession = null;
let refreshPromise = null;
let currentPosProfile = null;
let posCloudReachable = navigator.onLine !== false;

// POS 运行时状态
let posMenuItems = [];
let posCategories = []; // [{ key, label }]
let posCategoryOrder = [];
let posPackagingFee = 100;
let currentCategory = "";
let currentCart = [];
let currentSelectedCartIdx = -1;
let currentDiningMode = "堂食"; // 堂食 / 外卖
let activeMember = null;
let cachedMembersList = [];
let heldOrders = [];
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
let hasLoadedOnlineOrders = false;
let isFetchingOnlineOrders = false;
let lastSeenOnlineOrderId = 0;
let lastRemoteOnlineSignal = "";
let onlineOrdersDateStr = "";
let viewedOnlineOrderIds = new Set();
let viewedOnlineInitializedDate = "";
let unreadHighlightOnlineIds = new Set();
let posOfflinePerms = { ...DEFAULT_POS_OFFLINE_PERMS };
let posAutoSyncTime = { hour: 22, minute: 30 };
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

// 软键盘弹窗状态
let currentKeypadTarget = null; // 'qty' | 'price'

// 定时器句柄
let clockTimer = null;
let menuHeartbeatTimer = null;
let heartbeatInFlight = false;
let lastMembersFetchAt = 0;
let lastPosSettingsCheckAt = 0;

async function posFetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timer = null;
  if (controller) {
    timer = setTimeout(() => {
      try { controller.abort(); } catch (e) {}
    }, timeoutMs);
  }
  try {
    return await fetch(url, controller ? { ...options, signal: controller.signal } : options);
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

// 持久化同步状态对象（严格遵循断点续传与日结防漏交规范）
let posSyncState = {
  last_uploaded_order_id: "",
  last_uploaded_at: "",
  has_pending_orders: false,
  today_date: getLocalTodayDateStr(),
  pending_count: 0,
  last_auto_sync_date: "",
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
  if (posCloudReachable !== next) {
    posCloudReachable = next;
    updateNetworkStatusUI();
    if (typeof updateMemberUI === "function") updateMemberUI();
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
  if (posSyncState.auto_sync_failed && posSyncState.pending_count > 0) {
    strip.style.display = "flex";
    if (txt) {
      const timeTag = typeof getPosAutoSyncTimeLabel === "function" ? getPosAutoSyncTimeLabel() : "22:30";
      txt.innerHTML = `<svg class="pos-ico" viewBox="0 0 24 24"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg> ${escHtml(timeTag)} 自动上传未成功：本地仍有 ${posSyncState.pending_count} 笔营业订单尚未备份至云端，请检查网络后点击“立即重传”！`;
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
        is_active: profile.is_active !== false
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

function removeOfflineCredential(email) {
  const norm = normalizeVaultEmail(email);
  if (!norm) return;
  const vault = loadOfflineVault();
  if (vault[norm]) {
    delete vault[norm];
    saveOfflineVault(vault);
  }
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
  try {
    const derived = await deriveOfflinePasswordHash(password, entry.salt, entry.iterations || POS_OFFLINE_PBKDF2_ITERS);
    if (constantTimeEqualHex(derived, entry.hash)) {
      return { ok: true, entry };
    }
    return {
      ok: false,
      reason: "BAD_PASSWORD",
      message: "离线校验失败：密码错误（若近期修改过密码，请联网登录更新本机凭证）"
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
    if (s && s.offline_mode && s.email) return s;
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
  return isPosStaffLoggedIn();
}

function requirePosCapability(capKey, actionDesc = "使用该功能") {
  if (isPosStaffLoggedIn()) return true;
  showPosToast(`请先登录店主或运营账号后再${actionDesc}`, "warn", 3200);
  openPosLoginModal(true);
  return false;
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
  setPosButtonLockedState(document.getElementById("posSyncStatus"), canLocalOrders);
  setPosButtonLockedState(document.getElementById("btnPosOnlineOrders"), canListenOnline || canLocalOrders);
  setPosButtonLockedState(document.getElementById("btnPosOrderListen"), canListenOnline);
  setPosButtonLockedState(document.getElementById("btnPosSyncBackup"), canSyncUpload);
  setPosButtonLockedState(document.getElementById("btnPosSyncMenu"), canSyncUpload);
  setPosButtonLockedState(document.getElementById("btnPosGoAdmin"), authed);

  const memBar = document.getElementById("posActiveMemberBar");
  const memBtn = document.getElementById("posBtnChangeMem");
  if (memBar) memBar.classList.toggle("pos-locked", !canMemberConsume);
  if (memBtn) memBtn.textContent = canMemberConsume ? "选择会员" : "需登录";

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
  let res;
  try {
    res = await posFetchWithTimeout(url, { ...options, headers: makeHeaders(token) }, timeoutMs);
    markPosCloudReachable(true);
  } catch (netErr) {
    markPosCloudReachable(false);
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
      res = await posFetchWithTimeout(url, { ...options, headers: makeHeaders(newToken) }, timeoutMs);
      markPosCloudReachable(true);
    } catch (netErr) {
      markPosCloudReachable(false);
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
    if (!currentPosProfile) currentPosProfile = loadStoredProfile();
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
    let shouldFallbackOffline = navigator.onLine === false;

    if (!shouldFallbackOffline) {
      try {
        const res = await posFetchWithTimeout(`${SUPABASE_ORIGIN}/auth/v1/token?grant_type=password`, {
          method: "POST",
          headers: HEADERS,
          body: JSON.stringify({ email, password: pwd })
        }, 7000);
        markPosCloudReachable(true);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.access_token) {
          if (errEl) errEl.textContent = data.error_description || data.msg || "账号或密码错误";
          return;
        }
        saveAuthSession(data, email);
        const prof = await loadPosAdminProfile();
        if (prof && prof.ok === false) {
          removeOfflineCredential(email);
          clearAuthSession();
          if (errEl) errEl.textContent = prof.error || "该账号未开通 POS 登录权限（仅限店主或运营账号）";
          return;
        }
        // 在线登录成功后，立即在本地安全缓存 PBKDF2 离线校验凭证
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
        // 后台非阻塞同步菜单、会员、线上单与本地待传订单，完成后再次刷新离线自检状态
        (async () => {
          await checkMenuVersionUpdate(false);
          await refreshMembersCache(false);
          await fetchOnlineIncomingOrders(false);
          if (posSyncState.pending_count > 0 && !isSyncingOrders) {
            syncPendingOrders({ isManual: false, triggerSource: "reconnect" });
          }
          const report = await refreshOfflineReadiness();
          if (report && !report.ready && report.primaryHint) {
            showPosToast(`离线自检提醒：${report.primaryHint}`, "warn", 4800);
          }
        })();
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
  hasLoadedOnlineOrders = false;
  lastSeenOnlineOrderId = 0;
  lastRemoteOnlineSignal = "";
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
function initIndexedDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(IDB_STORE_ORDERS)) {
        const store = db.createObjectStore(IDB_STORE_ORDERS, { keyPath: "order_no" });
        store.createIndex("created_at", "created_at", { unique: false });
        store.createIndex("synced", "synced", { unique: false });
      }
    };
    request.onsuccess = (e) => {
      idb = e.target.result;
      resolve(idb);
    };
    request.onerror = (e) => {
      console.error("IndexedDB 打开失败:", e);
      reject(e);
    };
  });
}

function idbSaveOrder(orderObj) {
  return new Promise((resolve, reject) => {
    if (!idb) return resolve(false);
    const tx = idb.transaction(IDB_STORE_ORDERS, "readwrite");
    const store = tx.objectStore(IDB_STORE_ORDERS);
    store.put(orderObj);
    tx.oncomplete = () => resolve(true);
    tx.onerror = (e) => reject(e);
  });
}

function idbGetAllOrders() {
  return new Promise((resolve, reject) => {
    if (!idb) return resolve([]);
    const tx = idb.transaction(IDB_STORE_ORDERS, "readonly");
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

// 比较两个 POS 单号大小（支持 P261211-A3-001、P261206001 与历史 20261206-0001，确保断点续传严格递增）
function parseOrderIdParts(orderNo) {
  const s = String(orderNo || "").trim();
  const mDev = s.match(/^P(\d{6})-([A-Z0-9]{2,4})-(\d+)$/i);
  if (mDev) return { date: "20" + mDev[1], device: mDev[2].toUpperCase(), seq: parseInt(mDev[3], 10) };
  const mPos = s.match(/^P(\d{6})(\d+)$/);
  if (mPos) return { date: "20" + mPos[1], device: "", seq: parseInt(mPos[2], 10) };
  const mLegacy = s.match(/^(\d{8})-(\d+)$/);
  if (mLegacy) return { date: mLegacy[1], device: "", seq: parseInt(mLegacy[2], 10) };
  return null;
}

function getOrCreatePosDeviceCode() {
  try {
    const existing = String(localStorage.getItem(POS_STORAGE_KEY_DEVICE_ID) || "").trim().toUpperCase();
    if (/^[A-Z0-9]{2,4}$/.test(existing)) return existing;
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
  try {
    localStorage.setItem(POS_STORAGE_KEY_DEVICE_ID, code);
  } catch (e) {}
  return code;
}

function compareOrderIds(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (sa === sb) return 0;
  const pa = parseOrderIdParts(sa);
  const pb = parseOrderIdParts(sb);
  if (pa && pb) {
    if (pa.date !== pb.date) return pa.date < pb.date ? -1 : 1;
    return pa.seq - pb.seq;
  }
  return sa < sb ? -1 : 1;
}

function idbDeleteOrder(orderNo) {
  return new Promise((resolve, reject) => {
    if (!idb || !orderNo) return resolve(false);
    const tx = idb.transaction(IDB_STORE_ORDERS, "readwrite");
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

function idbMarkOrdersSynced(orderNos) {
  return new Promise((resolve, reject) => {
    if (!idb || !orderNos.length) return resolve(true);
    const tx = idb.transaction(IDB_STORE_ORDERS, "readwrite");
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
      const rawSyncTime = localStorage.getItem(POS_STORAGE_KEY_AUTO_SYNC_TIME);
      if (rawSyncTime) {
        const parsedTime = JSON.parse(rawSyncTime);
        const h = Number(parsedTime?.hour);
        const m = Number(parsedTime?.minute);
        if (!isNaN(h) && h >= 0 && h <= 23 && !isNaN(m) && m >= 0 && m <= 59) {
          posAutoSyncTime = { hour: Math.floor(h), minute: Math.floor(m) };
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

function updateTopSyncStatusUI() {
  const badge = document.getElementById("posSyncStatus");
  if (!badge) return;
  if (!hasPosCapability("local_orders_view")) {
    badge.className = "pos-tag pos-tag-btn pos-auth-locked";
    badge.style.color = "#94A3B8";
    badge.style.borderColor = "rgba(148,163,184,0.35)";
    badge.textContent = posSyncState.pending_count > 0
      ? `● 待登录 (${posSyncState.pending_count} 待上传)`
      : `● 未登录`;
    return;
  }
  if (posSyncState.pending_count > 0 || posSyncState.has_pending_orders) {
    badge.className = "pos-tag pos-tag-btn";
    badge.style.color = "#F59E0B";
    badge.style.borderColor = "rgba(245,158,11,0.45)";
    badge.textContent = `● 未上传 (${posSyncState.pending_count} 单)`;
  } else {
    badge.className = "pos-tag pos-tag-btn online";
    badge.style.color = "#4ADE80";
    badge.style.borderColor = "rgba(74,222,128,0.35)";
    badge.textContent = `● 云端已对齐 (0 未上传)`;
  }
}

function getDailySeqStore() {
  const todayMsk = getMoscowTodayDateStr();
  try {
    const raw = localStorage.getItem(POS_STORAGE_KEY_DAILY_SEQ);
    if (raw) {
      const obj = JSON.parse(raw);
      if (obj && obj.date === todayMsk && typeof obj.seq === "number") {
        return obj;
      }
    }
  } catch (e) {}
  return { date: todayMsk, seq: 0 };
}

async function syncDailySeqWithIndexedDB() {
  const todayMsk = getMoscowTodayDateStr();
  const yymmdd = getMoscowCompactYYMMDD();
  const devCode = getOrCreatePosDeviceCode();
  const all = await idbGetAllOrders();
  let maxSeq = getDailySeqStore().seq;
  all.forEach(o => {
    const parts = parseOrderIdParts(o.order_no);
    if (parts && parts.date === "20" + yymmdd && (!parts.device || parts.device === devCode)) {
      if (!isNaN(parts.seq) && parts.seq > maxSeq) maxSeq = parts.seq;
    }
  });
  localStorage.setItem(POS_STORAGE_KEY_DAILY_SEQ, JSON.stringify({ date: todayMsk, seq: maxSeq }));
  updateNextOrderPreview();
}

function allocateNextOrderNo() {
  const todayMsk = getMoscowTodayDateStr();
  const yymmdd = getMoscowCompactYYMMDD();
  const devCode = getOrCreatePosDeviceCode();
  if (isPosDebugMode) {
    return `DBG-P${yymmdd}-${devCode}-${String(Date.now()).slice(-4)}`;
  }
  const store = getDailySeqStore();
  const nextSeq = (store.date === todayMsk ? store.seq : 0) + 1;
  localStorage.setItem(POS_STORAGE_KEY_DAILY_SEQ, JSON.stringify({ date: todayMsk, seq: nextSeq }));
  return `P${yymmdd}-${devCode}-${String(nextSeq).padStart(3, "0")}`;
}

function updateNextOrderPreview() {
  const el = document.getElementById("posOrderMeta");
  if (!el) return;
  if (isPosDebugMode) {
    el.textContent = "下笔单号：DBG-调试单（不计营业额）";
    el.style.color = "#6D28D9";
    return;
  }
  el.style.color = "";
  const yymmdd = getMoscowCompactYYMMDD();
  const devCode = getOrCreatePosDeviceCode();
  const store = getDailySeqStore();
  const nextNo = `P${yymmdd}-${devCode}-${String((store.seq || 0) + 1).padStart(3, "0")}`;
  el.textContent = `下笔单号：${nextNo}`;
}

// ================= 4. 菜单本地缓存与极轻量心跳检查 =================
function loadLocalMenuAndRender() {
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

function extractCategories() {
  const map = new Map();
  (posMenuItems || []).forEach(item => {
    const key = String(item.category || "Другое");
    if (!map.has(key)) {
      map.set(key, item.category_zh ? item.category_zh : key);
    }
  });
  (posCustomCategories || []).forEach(cat => {
    if (cat && cat.key && !map.has(cat.key)) {
      map.set(cat.key, cat.label || cat.key);
    }
  });

  const idxMap = new Map((posCategoryOrder || []).map((k, idx) => [String(k), idx]));
  posCategories = Array.from(map.entries())
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => {
      const ia = idxMap.has(a.key) ? idxMap.get(a.key) : 999999;
      const ib = idxMap.has(b.key) ? idxMap.get(b.key) : 999999;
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
  const txtEl = document.getElementById("posSyncMenuText");
  const btnEl = document.getElementById("btnPosSyncMenu");
  if (!txtEl) return;
  const cnt = posPendingMenuOps.length;
  if (cnt > 0) {
    txtEl.textContent = `同步菜单 (${cnt}待传)`;
    if (btnEl) {
      btnEl.style.background = "#B45309";
      btnEl.style.borderColor = "#F59E0B";
    }
  } else {
    txtEl.textContent = "同步菜单";
    if (btnEl) {
      btnEl.style.background = "";
      btnEl.style.borderColor = "";
    }
  }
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

    // 超轻量级联合心跳：一次只查 public.settings 中的几个标量键（约百字节），兼顾菜单热更新与线上来单监听
    const res = await posFetchWithTimeout(
      `${SUPABASE_URL}/settings?select=key,value&key=in.(menu_version,latest_online_order_id,packaging_fee,category_order)`,
      { headers: HEADERS },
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
      if (hasOnlineSignalKey) {
        if (!hasLoadedOnlineOrders || (remoteOnlineSignal && remoteOnlineSignal !== lastRemoteOnlineSignal)) {
          lastRemoteOnlineSignal = remoteOnlineSignal;
          await fetchOnlineIncomingOrders(false);
        }
      } else {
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
  const targets = posMenuItems.filter(d => String(d.category || "Другое") === catKey);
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
  const filtered = posMenuItems.filter(it => String(it.category || "Другое") === currentCategory);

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
    if (item.is_hot) miniTags.push(`<span class="dish-mini-tag hot">招牌</span>`);
    if (item.has_spice) miniTags.push(`<span class="dish-mini-tag spice">可选辣</span>`);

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
          ${imgUrl ? `<img class="pos-dish-card-thumb" src="${escHtml(imgUrl)}" alt="" loading="lazy" />` : ""}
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
    `<option value="${escHtml(c.key)}">${escHtml(c.label)}${c.label !== c.key ? ` (${escHtml(c.key)})` : ""}</option>`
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

  const targetCat = (editOrPrefillDish && editOrPrefillDish.category) ? String(editOrPrefillDish.category) : currentCategory;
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
    const matched = posMenuItems.find(x => String(x.category || "") === sel.value);
    const customCat = posCategories.find(c => c.key === sel.value);
    zhEl.value = (matched && matched.category_zh) ? matched.category_zh : ((customCat && customCat.label) || sel.value);
    ruEl.value = sel.value;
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
    const maxSort = posMenuItems
      .filter(i => String(i.category || "") === finalCatRu)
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
        currentCategory = finalCatRu;
        extractCategories();
        renderCategoryTabs();
        renderDishGrid();
        closePosAddDishModal();
        showPosToast(`菜品「${nameZh || finalNameRu}」已在本地更新`, "info", 2400);
        return;
      }

      if (navigator.onLine !== false && authSession) {
        const res = await authFetch(`${SUPABASE_URL}/menu?id=eq.${targetId}`, {
          method: "PATCH",
          headers: { ...HEADERS, "Prefer": "return=representation" },
          body: JSON.stringify(payload)
        });
        if (res.ok) {
          const updatedArr = await res.json().catch(() => []);
          const updated = Array.isArray(updatedArr) ? updatedArr[0] : updatedArr;
          const idx = posMenuItems.findIndex(d => d.id === targetId);
          if (idx > -1) posMenuItems[idx] = updated || { ...posMenuItems[idx], ...payload };
          sortPosMenuItemsLocal();
          localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
          currentCategory = finalCatRu;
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
      currentCategory = finalCatRu;
      extractCategories();
      renderCategoryTabs();
      renderDishGrid();
      closePosAddDishModal();
      showPosToast(`菜品「${nameZh || finalNameRu}」已本地更新，联网后点“同步菜单”上传`, "warn", 3000);
      return;
    }

    // 新增菜品
    if (navigator.onLine !== false && authSession) {
      const res = await authFetch(`${SUPABASE_URL}/menu`, {
        method: "POST",
        headers: { ...HEADERS, "Prefer": "return=representation" },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const createdArr = await res.json().catch(() => []);
        const created = Array.isArray(createdArr) ? createdArr[0] : createdArr;
        if (created) posMenuItems.push(created);
        sortPosMenuItemsLocal();
        localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));
        currentCategory = finalCatRu;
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

    currentCategory = finalCatRu;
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
    const matched = posMenuItems.find(d => String(d.category || "") === editingCatKey);
    const catObj = posCategories.find(c => c.key === editingCatKey);
    const dishCount = posMenuItems.filter(d => String(d.category || "Другое") === editingCatKey).length;
    if (titleEl) titleEl.textContent = `编辑系列：${(catObj && catObj.label) || editingCatKey}`;
    if (zhEl) zhEl.value = (matched && matched.category_zh) || (catObj && catObj.label) || editingCatKey;
    if (ruEl) ruEl.value = editingCatKey;
    if (extraPanel) extraPanel.style.display = "block";
    if (countEl) countEl.textContent = String(dishCount);
    if (delBtn) delBtn.style.display = "inline-flex";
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

    if (!editingCatKey) {
      if (!posCustomCategories.some(c => c.key === finalCatRu)) {
        posCustomCategories.push({ key: finalCatRu, label: finalCatZh });
        savePosCustomCategories();
      }
      if (!posCategoryOrder.includes(finalCatRu)) {
        posCategoryOrder = posCategories.map(c => c.key).concat([finalCatRu]);
        await savePosCategoryOrderRemote();
      }
      currentCategory = finalCatRu;
      extractCategories();
      renderCategoryTabs();
      renderDishGrid();
      closePosCategoryModal();
      showPosToast(`已新建系列「${finalCatZh}」，可直接点击下方「+ 添加」上架菜品`, "success", 2800);
      return;
    }

    // 重命名已有系列
    const oldKey = editingCatKey;
    const affectedDishes = posMenuItems.filter(d => String(d.category || "") === oldKey);
    if (affectedDishes.length > 0 && navigator.onLine !== false) {
      if (!authSession) {
        openPosLoginModal(false);
        alert("修改系列名称并同步菜单需要先登录账号！");
        return;
      }
      const res = await authFetch(`${SUPABASE_URL}/menu?category=eq.${encodeURIComponent(oldKey)}`, {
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
      if (String(d.category || "") === oldKey) {
        d.category = finalCatRu;
        d.category_zh = finalCatZh;
      }
    });
    localStorage.setItem(POS_STORAGE_KEY_MENU, JSON.stringify(posMenuItems));

    posCustomCategories = posCustomCategories.map(c => c.key === oldKey ? { key: finalCatRu, label: finalCatZh } : c);
    savePosCustomCategories();

    posCategoryOrder = posCategories.map(c => (c.key === oldKey ? finalCatRu : c.key));
    await savePosCategoryOrderRemote();

    currentCategory = finalCatRu;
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
  const affected = posMenuItems.filter(d => String(d.category || "") === catKey);
  if (!affected.length) {
    showPosToast("该系列暂无菜品", "info", 1600);
    return;
  }
  if (navigator.onLine !== false && authSession) {
    const res = await authFetch(`${SUPABASE_URL}/menu?category=eq.${encodeURIComponent(catKey)}`, {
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
  const dishes = posMenuItems.filter(d => String(d.category || "Другое") === catKey);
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
    const res = await authFetch(`${SUPABASE_URL}/menu?category=eq.${encodeURIComponent(catKey)}`, {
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

  posCustomCategories = posCustomCategories.filter(c => c.key !== catKey);
  savePosCustomCategories();
  posCategoryOrder = posCategoryOrder.filter(k => k !== catKey);
  await savePosCategoryOrderRemote();

  extractCategories();
  renderCategoryTabs();
  renderDishGrid();
  showPosToast(`已删除系列「${label}」`, "success", 2400);
  return true;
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

  const existIdx = currentCart.findIndex(i => i.dish_id === dishId && !i.remark && i.price === (Number(dish.price) || 0));
  if (existIdx > -1) {
    currentCart[existIdx].qty += 1;
    currentSelectedCartIdx = existIdx;
  } else {
    currentCart.push({
      dish_id: dish.id,
      name_zh: dish.name_zh || dish.name || "",
      name_ru: dish.name || "",
      price: Number(dish.price) || 0,
      orig_price: Number(dish.price) || 0,
      qty: 1,
      remark: ""
    });
    currentSelectedCartIdx = currentCart.length - 1;
  }
  renderCart();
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
    discountAmt = Number((subtotal * (1 - rate)).toFixed(1));
  }

  const pkgFee = (currentDiningMode === "外卖" && currentCart.length > 0) ? posPackagingFee : 0;
  const finalPayable = Math.max(0, Number((subtotal - discountAmt + pkgFee).toFixed(1)));
  return { totalQty, subtotal, discountAmt, pkgFee, finalPayable };
}

function updateCartSummary() {
  const { totalQty, subtotal, discountAmt, pkgFee, finalPayable } = computeCartTotals();
  document.getElementById("posSumTotalQty").textContent = totalQty;
  document.getElementById("posSumSubtotal").textContent = subtotal.toFixed(1);
  document.getElementById("posSumDiscount").textContent = `-${discountAmt.toFixed(1)} ₽`;
  document.getElementById("posSumPkgFee").textContent = `+${pkgFee.toFixed(1)} ₽`;
  document.getElementById("posSumPayable").textContent = finalPayable.toFixed(1);
  document.getElementById("btnCheckoutSumText").textContent = `结账收款 ₽ ${finalPayable.toFixed(1)}`;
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
  if (!currentCart.length) return;
  if (!confirm("确定要清空当前未结账单吗？")) return;
  currentCart = [];
  currentSelectedCartIdx = -1;
  activeMember = null;
  updateMemberUI();
  renderCart();
}

// 口味备注
function openRemarkModal() {
  if (currentSelectedCartIdx < 0 || currentSelectedCartIdx >= currentCart.length) {
    showPosToast("请先在左侧选择需要添加备注的菜品", "warn");
    return;
  }
  document.getElementById("remarkTextInput").value = currentCart[currentSelectedCartIdx].remark || "";
  document.getElementById("remarkModal").classList.add("open");
}

function closeRemarkModal() {
  document.getElementById("remarkModal").classList.remove("open");
}

function appendRemarkTag(tag) {
  const inp = document.getElementById("remarkTextInput");
  inp.value = inp.value ? `${inp.value} ${tag}` : tag;
}

function clearRemarkInput() {
  document.getElementById("remarkTextInput").value = "";
}

function saveCartRemark() {
  if (currentSelectedCartIdx >= 0 && currentSelectedCartIdx < currentCart.length) {
    currentCart[currentSelectedCartIdx].remark = document.getElementById("remarkTextInput").value.trim();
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
  document.getElementById("keypadModal").classList.add("open");
}

function closeKeypadModal() {
  document.getElementById("keypadModal").classList.remove("open");
}

function keypadNumPress(char) {
  const inp = document.getElementById("keypadDisplay");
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
    item.qty = Math.max(1, Math.round(val));
  } else if (currentKeypadTarget === "price") {
    item.price = Number(val.toFixed(2));
  }
  closeKeypadModal();
  renderCart();
}

// 挂单与取单
function holdCurrentOrder() {
  if (!currentCart.length) return showPosToast("当前账单为空，无需挂单", "warn");
  const table = getCurrentTableOrModeLabel();
  const holdItem = {
    id: Date.now(),
    time: new Date().toLocaleTimeString(),
    table,
    diningMode: currentDiningMode,
    cart: [...currentCart],
    member: activeMember
  };
  heldOrders.push(holdItem);
  localStorage.setItem(POS_STORAGE_KEY_HOLD_ORDERS, JSON.stringify(heldOrders));
  updateHoldBadge();

  currentCart = [];
  currentSelectedCartIdx = -1;
  activeMember = null;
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
  const now = new Date();
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const rnd = String(Math.floor(1000 + Math.random() * 9000));
  return `VIP${y}${m}${d}-${rnd}`;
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

function updateMemberUI() {
  const textEl = document.getElementById("posActiveMemberText");
  const chkInfo = document.getElementById("chkMemberInfo");
  const chkBalDesc = document.getElementById("chkMemberBalanceDesc");
  const isOffline = (isPosEffectivelyOffline() || isPosOfflineAuthSession()) && !isPosDebugMode;
  if (!hasPosCapability("members_lookup_consume")) {
    if (textEl) textEl.textContent = "会员信息已锁定（请先登录账号后查询会员）";
    if (chkInfo) chkInfo.textContent = "散客（请先登录账号）";
    if (chkBalDesc) chkBalDesc.textContent = "需登录可用";
    return;
  }
  if (activeMember) {
    const disc = Number(activeMember.discount_rate || 100);
    const discStr = disc < 100 ? `(${(disc / 10).toFixed(disc % 10 === 0 ? 0 : 1)}折)` : "";
    if (textEl) {
      textEl.textContent = isOffline
        ? `会员: ${activeMember.name} ${discStr} | 离线仅享折扣（不可扣余额）`
        : `会员: ${activeMember.name} | 余额: ${activeMember.balance} ₽ ${discStr}`;
    }
    if (chkInfo) chkInfo.textContent = `${activeMember.name} (${activeMember.phone}) 余额: ${activeMember.balance} ₽`;
    if (chkBalDesc) {
      chkBalDesc.textContent = isOffline
        ? (isPosOfflineAuthSession() && navigator.onLine !== false ? "离线登录（需联网验证后扣余额）" : "离线模式（可享折扣，不可扣余额）")
        : `余额: ${activeMember.balance} ₽`;
    }
  } else {
    if (textEl) textEl.textContent = "散客（点击绑定会员享受折扣与余额）";
    if (chkInfo) chkInfo.textContent = "散客（无会员折扣）";
    if (chkBalDesc) chkBalDesc.textContent = isOffline ? "离线模式（可查折扣，仅享现付）" : "未绑定会员";
  }
}

function openMemberSearchModal() {
  if (!requirePosCapability("members_lookup_consume", "会员查询与扣款")) return;
  document.getElementById("memSearchInput").value = "";
  const detachBtn = document.getElementById("btnMemModalDetach");
  if (detachBtn) detachBtn.style.display = activeMember ? "inline-flex" : "none";
  renderMemberSearchResults(cachedMembersList.slice(0, 20));
  document.getElementById("memberSearchModal").classList.add("open");
  if (!cachedMembersList.length && navigator.onLine !== false) {
    refreshMembersCache(false).then(() => renderMemberSearchResults(cachedMembersList.slice(0, 20)));
  }
  setTimeout(() => document.getElementById("memSearchInput")?.focus(), 50);
}

function closeMemberSearchModal() {
  document.getElementById("memberSearchModal").classList.remove("open");
  // 若从结账弹窗点“会员卡余额”跳来但未绑定会员直接返回，切回现金支付防止状态滞留
  const chkOpen = document.getElementById("checkoutModal")?.classList.contains("open");
  if (chkOpen && checkoutPayMethod === "member" && !activeMember) {
    selectPayMethod("cash");
  }
}

let memSearchTimer = null;
function searchMembersDebounced() {
  clearTimeout(memSearchTimer);
  memSearchTimer = setTimeout(searchMembersNow, 150);
}

function searchMembersNow() {
  const kw = document.getElementById("memSearchInput").value.trim().toLowerCase();
  if (!kw) {
    renderMemberSearchResults(cachedMembersList.slice(0, 20));
    return;
  }
  const filtered = cachedMembersList.filter(m =>
    (m.phone && m.phone.toLowerCase().includes(kw)) ||
    (m.name && m.name.toLowerCase().includes(kw)) ||
    (m.member_no && m.member_no.toLowerCase().includes(kw))
  );
  renderMemberSearchResults(filtered);
}

function renderMemberSearchResults(list) {
  const wrap = document.getElementById("memSearchResultList");
  if (!wrap) return;
  if (!list.length) {
    wrap.innerHTML = `<div style="text-align:center;padding:20px;color:#94a3b8;">未查询到匹配会员（可点右上角“+ 新增会员”极速开卡）</div>`;
    return;
  }
  wrap.innerHTML = list.map(m => {
    const disc = Number(m.discount_rate || 100);
    const isFrozen = m.status === "frozen";
    return `
      <div class="mem-search-item" onclick="attachMemberToCart(${m.id})">
        <div>
          <b>${escHtml(m.name)}</b> <span style="font-size:12px;color:#64748b;">(${escHtml(m.phone)})</span>
          ${disc < 100 ? `<span class="pos-tag" style="background:#FEF3C7;color:#92400E;">${(disc / 10).toFixed(disc % 10 === 0 ? 0 : 1)}折</span>` : ""}
          ${isFrozen ? `<span class="pos-tag offline">已冻结</span>` : ""}
        </div>
        <div>
          <span style="font-size:15px;font-weight:900;color:#16A34A;font-family:monospace;">${Number(m.balance || 0)} ₽</span>
        </div>
      </div>
    `;
  }).join("");
}

function attachMemberToCart(memberId) {
  const m = cachedMembersList.find(x => x.id === memberId);
  if (!m) return;
  if (m.status === "frozen") {
    alert(`会员 [${m.name}] 当前处于冻结状态，无法使用会员卡结账。`);
    return;
  }
  activeMember = m;
  updateMemberUI();
  updateCartSummary();
  closeMemberSearchModal();
}

function detachMemberFromCart() {
  activeMember = null;
  updateMemberUI();
  updateCartSummary();
  closeMemberSearchModal();
}

function openQuickCreateMember() {
  if (!requirePosCapability("members_recharge", "会员开卡与充值")) return;
  closeMemberSearchModal();
  openMemberManagerModal("create");
}

function openMemberManagerModal(initialTab = "list") {
  if (!requirePosCapability("members_recharge", "会员管理与开卡充值")) return;
  switchMgrTab(initialTab);
  renderMgrMembersTable(cachedMembersList);
  document.getElementById("memberManagerModal").classList.add("open");
  // 20秒内已成功拉取过全量会员则复用内存缓存，减少冗余查询
  if (!cachedMembersList.length || (Date.now() - lastMembersFetchAt > 20000)) {
    refreshMembersCache(false);
  }
}

function closeMemberManagerModal() {
  document.getElementById("memberManagerModal").classList.remove("open");
}

function switchMgrTab(tab) {
  document.getElementById("tabMgrList").classList.toggle("active", tab === "list");
  document.getElementById("tabMgrCreate").classList.toggle("active", tab === "create");
  document.getElementById("mgrSectionList").style.display = (tab === "list") ? "block" : "none";
  document.getElementById("mgrSectionCreate").style.display = (tab === "create") ? "block" : "none";
}

function filterMgrMembers() {
  const kw = document.getElementById("mgrFilterInput").value.trim().toLowerCase();
  const filtered = kw
    ? cachedMembersList.filter(m =>
      (m.phone && m.phone.toLowerCase().includes(kw)) ||
      (m.name && m.name.toLowerCase().includes(kw)) ||
      (m.member_no && m.member_no.toLowerCase().includes(kw)))
    : cachedMembersList;
  renderMgrMembersTable(filtered);
}

function renderMgrMembersTable(list) {
  const tbody = document.getElementById("mgrMembersTableBody");
  if (!tbody) return;
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:24px;">暂无会员数据</td></tr>`;
    return;
  }
  tbody.innerHTML = list.map(m => {
    const disc = Number(m.discount_rate || 100);
    const isActivated = m.must_change_password === false;
    const onlinePayOn = m.online_pay_enabled === true;
    const reqConfirm = m.require_frontdesk_confirm !== false;
    const isFrozen = m.status === "frozen";
    const winExpMs = m.first_login_expires_at ? new Date(m.first_login_expires_at).getTime() : 0;
    const winRemainMin = winExpMs > Date.now() ? Math.max(1, Math.ceil((winExpMs - Date.now()) / 60000)) : 0;
    const acctBadge = isActivated
      ? `<span class="pos-tag online" style="font-size:10px;">已激活</span>`
      : (winRemainMin > 0
        ? `<span class="pos-tag" style="background:#FEF3C7;color:#B45309;font-size:10px;">首登余${winRemainMin}分</span>`
        : `<span class="pos-tag" style="background:#F1F5F9;color:#64748B;font-size:10px;">未激活</span>`);
    return `
      <tr>
        <td>
          <b>${escHtml(m.name)}</b>
          <div style="font-size:11px;color:#64748b;">${escHtml(m.member_no || `#${m.id}`)}</div>
        </td>
        <td>${escHtml(m.phone)}</td>
        <td><b style="color:#16A34A;">${Number(m.balance || 0)} ₽</b></td>
        <td>${Number(m.total_recharged || 0)} ₽</td>
        <td>${disc < 100 ? `${(disc / 10).toFixed(disc % 10 === 0 ? 0 : 1)}折` : "不打折"}</td>
        <td>
          <div style="display:flex;flex-wrap:wrap;gap:3px;">
            <span class="pos-tag ${m.status === "active" ? "online" : "offline"}">${m.status === "active" ? "正常" : "冻结"}</span>
            ${acctBadge}
            <span class="pos-tag" style="font-size:10px;background:${reqConfirm ? '#FFF7ED' : '#ECFDF5'};color:${reqConfirm ? '#C2410C' : '#047857'};">${reqConfirm ? "需确认" : "免密"}</span>
          </div>
        </td>
        <td>
          <div style="display:flex;flex-wrap:wrap;gap:4px;">
            <button type="button" class="pos-btn-action" style="padding:4px 8px;font-size:11.5px;" onclick="openQuickRechargeModal(${m.id})">充值</button>
            <button type="button" class="pos-btn-action" style="padding:4px 8px;font-size:11.5px;background:#D97706;color:#fff;" onclick="posOpenMemberFirstLogin(${m.id})" ${isFrozen ? "disabled" : ""}>${isActivated ? "重置密码" : "开启首登"}</button>
            <button type="button" class="pos-btn-action" style="padding:4px 8px;font-size:11.5px;background:${onlinePayOn ? '#475569' : '#2563EB'};color:#fff;" onclick="posToggleMemberOnlinePay(${m.id}, ${!onlinePayOn})" ${(!onlinePayOn && !isActivated) || isFrozen ? 'disabled title="顾客须先完成首登并修改默认密码"' : ""}>${onlinePayOn ? "关线上付" : "开线上付"}</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

async function posOpenMemberFirstLogin(memberId) {
  if (!isPosStaffLoggedIn()) {
    return alert("开启会员首次登录窗口需要先登录 POS 员工账号。");
  }
  const m = cachedMembersList.find(x => x.id === memberId);
  if (!m) return;
  const isActivated = m.must_change_password === false;
  const tip = isActivated
    ? `确定为「${m.name}」重置密码并开启 10 分钟首次登录窗口？（临时密码为手机号后 6 位，线上消费将自动关闭直到改密后重开）`
    : `确定为「${m.name}」开启 10 分钟首次登录窗口？（临时密码为手机号后 6 位，登录后强制改密）`;
  if (!confirm(tip)) return;
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/staff_open_member_first_login`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_member_id: memberId })
    });
    if (res.status === 404) {
      return alert("请先在 Supabase SQL Editor 执行 supabase_upgrade_v17_member_accounts.sql");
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
      return alert("请先在 Supabase SQL Editor 执行 supabase_upgrade_v17_member_accounts.sql");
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
          p_operator_email: (authSession && authSession.email) || ""
        })
      });
      const adjData = await adjRes.json().catch(() => ({}));
      if (!adjRes.ok || !adjData.ok) {
        alert(`会员卡已建好，但首充入账失败：${adjData.error || adjData.message || adjRes.status}`);
      } else {
        createdMember.balance = Number(adjData.balance_after ?? (initRec + initGift));
        createdMember.total_recharged = initRec;
        createdMember.total_gifted = initGift;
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

  const btn = document.getElementById("btnNormalRecharge");
  if (btn) { btn.disabled = true; btn.textContent = "入账中..."; }

  if (!requirePosStaffAuth("会员充值")) return;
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
        p_note: "前台POS日常充值",
        p_operator_email: (authSession && authSession.email) || ""
      })
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok || (result && result.ok === false)) {
      return alert(`充值失败：${(result && (result.error || result.message)) || res.status}`);
    }
    closeMemberRechargeModal();
    await refreshMembersCache(false);
    showPosToast(`充值入账成功！余额增至 ${result.balance_after ?? ""} ₽`, "success");
  } catch (e) {
    if (e.code === "POS_NOT_AUTHENTICATED" || e.code === "POS_SESSION_EXPIRED") {
      openPosLoginModal(false);
      alert("请先登录收银员账号再操作充值！");
    } else {
      alert("充值网络异常，请重试");
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "确认充值入账"; }
  }
}

// ================= 7. 核心结账与混合/秒充支付 =================
function openCheckoutModal() {
  if (!currentCart.length) return showPosToast("请先点单再进行结账", "warn");
  const canMem = hasPosCapability("members_lookup_consume");
  if (!canMem && activeMember) {
    activeMember = null;
  }
  const chkMemBtn = document.getElementById("chkMemberPayBtn");
  if (chkMemBtn) chkMemBtn.style.display = canMem ? "" : "none";

  const table = getCurrentTableOrModeLabel();
  const payable = Number(document.getElementById("posSumPayable").textContent) || 0;

  document.getElementById("chkTableText").textContent = currentDiningMode === "外卖" ? "外卖" : `${table} (堂食)`;
  document.getElementById("chkTotalPayable").textContent = `${payable.toFixed(1)} ₽`;
  document.getElementById("cashPaidInput").value = "";
  activeCheckoutKeypadTarget = "cashPaidInput";
  splitSubMethod = "cash";
  updateMemberUI();

  if (canMem && activeMember && ((!isPosEffectivelyOffline() && hasCloudAuthSession()) || isPosDebugMode)) {
    selectPayMethod("member");
  } else {
    selectPayMethod("cash");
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
  const bal = activeMember ? Math.max(0, Number(activeMember.balance || 0)) : 0;
  return Math.max(0, Number((payable - bal).toFixed(1)));
}

const POS_PAY_METHOD_META = {
  card: { label: "卢布刷卡", btnText: "确认卢布刷卡收款" },
  cash: { label: "卢布现金", btnText: "确认卢布现金收款" },
  transfer: { label: "卢布转账", btnText: "确认卢布转账收款" },
  wechat: { label: "微信", btnText: "确认微信收款" },
  alipay: { label: "支付宝", btnText: "确认支付宝收款" },
  member: { label: "会员卡余额", btnText: "确认会员扣款" }
};

function updateConfirmPayButtonUI() {
  const payable = Number(document.getElementById("posSumPayable").textContent) || 0;
  const btn = document.getElementById("btnExecuteCheckout");
  if (!btn) return;
  if (checkoutPayMethod === "member" && activeMember && Number(activeMember.balance || 0) < payable) {
    btn.innerHTML = `进入方案 A 组合结账 →`;
  } else {
    const meta = POS_PAY_METHOD_META[checkoutPayMethod] || POS_PAY_METHOD_META.member;
    btn.innerHTML = `${meta.btnText} (₽ <span id="btnPaySum">${payable.toFixed(1)}</span>)`;
  }
}

function renderCashCalculatorBox() {
  const cashBox = document.getElementById("cashCalcBox");
  const titleEl = document.getElementById("cashCalcTitle");
  const exactBtn = document.getElementById("btnCashQuickExact");
  if (!cashBox) return;

  const needCash = Number(document.getElementById("posSumPayable").textContent) || 0;
  if (titleEl) {
    titleEl.textContent = `现金收款与找零计算（应收 ${needCash.toFixed(1)} ₽）`;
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
  if ((method === "member" || method === "split") && (isPosEffectivelyOffline() || isPosOfflineAuthSession()) && !isPosDebugMode) {
    const msg = isPosOfflineAuthSession() && navigator.onLine !== false
      ? "当前为离线登录会话，会员扣余额请先点击右上角收银员联网验证，或改用现金 / 刷卡 / 转账（仍享会员折扣）"
      : "当前处于离线状态，不可核销会员卡余额，请改用现金 / 刷卡 / 转账（仍享受会员折扣）";
    showPosToast(msg, "warn", 3600);
    method = "cash";
  }
  checkoutPayMethod = method;
  document.querySelectorAll(".pay-method-btn").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.method === method || (method === "split" && btn.dataset.method === "member"));
  });

  const payable = Number(document.getElementById("posSumPayable").textContent) || 0;
  const sufficientBox = document.getElementById("memberSufficientBox");
  const insufficientBox = document.getElementById("memberInsufficientBox");
  const cashBox = document.getElementById("cashCalcBox");

  if (method === "member") {
    if (cashBox) cashBox.style.display = "none";
    if (!activeMember) {
      if (sufficientBox) sufficientBox.style.display = "none";
      if (insufficientBox) insufficientBox.style.display = "none";
      openMemberSearchModal();
      return;
    }
    const bal = Math.max(0, Number(activeMember.balance || 0));
    if (bal < payable) {
      if (sufficientBox) sufficientBox.style.display = "none";
      const diff = Math.max(0, Number((payable - bal).toFixed(1)));
      document.getElementById("insufficientDetailText").innerHTML =
        `当前卡内余额：<b>${bal.toFixed(1)} ₽</b>，本次账单：<b>${payable.toFixed(1)} ₽</b>，尚缺：<b style="color:#DC2626;">${diff.toFixed(1)} ₽</b>`;
      document.getElementById("splitDeductBalText").textContent = `${bal.toFixed(1)} ₽`;
      document.getElementById("splitRemainText").textContent = `${diff.toFixed(1)} ₽`;
      if (insufficientBox) insufficientBox.style.display = "block";
      updateConfirmPayButtonUI();
    } else {
      if (insufficientBox) insufficientBox.style.display = "none";
      if (sufficientBox) {
        document.getElementById("sufCurBalText").textContent = `${bal.toFixed(1)} ₽`;
        document.getElementById("sufDeductText").textContent = `-${payable.toFixed(1)} ₽`;
        document.getElementById("sufRemainText").textContent = `${Math.max(0, bal - payable).toFixed(1)} ₽`;
        sufficientBox.style.display = "flex";
      }
      updateConfirmPayButtonUI();
    }
  } else if (method === "cash") {
    if (sufficientBox) sufficientBox.style.display = "none";
    if (insufficientBox) insufficientBox.style.display = "none";
    renderCashCalculatorBox();
    updateConfirmPayButtonUI();
  } else {
    if (sufficientBox) sufficientBox.style.display = "none";
    if (insufficientBox) insufficientBox.style.display = "none";
    if (cashBox) cashBox.style.display = "none";
    updateConfirmPayButtonUI();
  }
}

function setCheckoutKeypadTarget(inputId) {
  activeCheckoutKeypadTarget = inputId || "cashPaidInput";
}

function calculateCashChange() {
  const targetAmt = Number(document.getElementById("posSumPayable").textContent) || 0;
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
  const targetAmt = Number(document.getElementById("posSumPayable").textContent) || 0;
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
  const bal = Math.min(payable, Math.max(0, Number(activeMember.balance || 0)));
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
  const bal = Math.min(payable, Math.max(0, Number(activeMember ? activeMember.balance : 0)));

  const cashBox = document.getElementById("splitCashCalcBox");
  const nonCashBox = document.getElementById("splitNonCashTipBox");
  const nonCashTitle = document.getElementById("splitNonCashTipTitle");
  const exactBtn = document.getElementById("btnSplitCashExact");
  const titleEl = document.getElementById("splitCashCalcTitle");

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
      nonCashTitle.textContent = `请通过「${subMeta.label}」收取余款 ${remain.toFixed(1)} ₽`;
    }
  }

  const confirmBtn = document.getElementById("btnConfirmSplitCheckout");
  if (confirmBtn) {
    const subMeta = POS_PAY_METHOD_META[splitSubMethod] || { label: "卢布转账" };
    confirmBtn.textContent = `确认组合结账 (扣卡 ${bal.toFixed(0)} + ${subMeta.label} ${remain.toFixed(1)} ₽)`;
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
  selectQuickRecPayMethod(quickRecPayMethod || "现金");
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

  if (finalRemain < -0.001) {
    remainEl.style.color = "#DC2626";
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
    remainEl.style.color = "#15803D";
    remainEl.textContent = `${Math.max(0, finalRemain).toFixed(1)} ₽`;
    if (warnEl) warnEl.style.display = "none";
    if (submitBtn) {
      submitBtn.disabled = act <= 0 && gift <= 0;
      submitBtn.textContent = `确认充值 ${act.toFixed(0)} ₽ 并扣除本单 (余 ${Math.max(0, finalRemain).toFixed(1)} ₽)`;
    }
  }

  // 现金充值找零计算
  if (quickRecPayMethod === "卢布现金" || quickRecPayMethod === "现金") {
    const paidRaw = document.getElementById("quickRecCashPaid").value;
    const chgEl = document.getElementById("quickRecCashChangeText");
    if (chgEl) {
      if (paidRaw === "") {
        chgEl.style.color = "#16A34A";
        chgEl.textContent = "0.0 ₽";
      } else {
        const paid = Number(paidRaw) || 0;
        if (paid < act) {
          chgEl.style.color = "#DC2626";
          chgEl.textContent = `实付不足 (差 ${(act - paid).toFixed(1)} ₽)`;
        } else {
          chgEl.style.color = "#16A34A";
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

  if (!isPosDebugMode && navigator.onLine === false) {
    alert("当前处于离线状态，现场秒充需要联网入账，请改用「方案 A 现金/刷卡/СБП」收款！");
    return;
  }

  const btn = document.getElementById("btnSubmitQuickRec");
  if (btn) { btn.disabled = true; btn.textContent = "正在充值并扣款..."; }

  try {
    let newBal = origBal + act + gift;
    if (isPosDebugMode) {
      // 调试模式下仅模拟充值，不改动线上会员真实余额
      showPosToast(`🛠️ [调试模拟] 模拟充值 +${act + gift} ₽（未写入真实会员账本）`, "info");
    } else {
      if (!requirePosStaffAuth("会员现场充值")) return;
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
          p_note: `前台结账现场秒充 (${quickRecPayMethod})`,
          p_operator_email: (authSession && authSession.email) || ""
        })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || (result && result.ok === false)) {
        return alert(`秒充失败：${(result && (result.error || result.message)) || res.status}`);
      }
      newBal = Number(result.balance_after ?? newBal);
    }
    activeMember.balance = newBal;
    if (!isPosDebugMode) {
      const cached = cachedMembersList.find(x => x.id === activeMember.id);
      if (cached) {
        cached.balance = newBal;
        localStorage.setItem(POS_STORAGE_KEY_MEMBERS, JSON.stringify(cachedMembersList));
      }
    }
    updateMemberUI();
    closeCheckoutRechargeModal();
    document.getElementById("memberInsufficientBox").style.display = "none";
    checkoutPayMethod = "member";
    showPosToast(`秒充成功！当前共计 ${newBal.toFixed(1)} ₽，正在扣除本单 ${payable.toFixed(1)} ₽...`, "success");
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
  await authFetch(`${SUPABASE_URL}/rpc/staff_cancel_deduct_request`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ p_request_id: reqId })
  }).catch(() => {});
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
  if (isPosDebugMode) {
    // 调试模式下仅模拟扣款，不真实扣减云端会员余额
    if (activeMember) {
      activeMember.balance = Math.max(0, Number(activeMember.balance || 0) - amount);
      updateMemberUI();
    }
    return true;
  }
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
        alert("请先在 Supabase SQL Editor 执行 supabase_upgrade_v17_member_accounts.sql");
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

// 真正执行结账出单（纯离线方式 0 毫秒本地 IndexedDB 落盘；会员扣款先走在线 RPC 原子防双花）
async function executeCheckoutOrder() {
  if (isCheckingOut || !currentCart.length) return;
  const { subtotal, discountAmt, pkgFee, finalPayable } = computeCartTotals();
  const table = getCurrentTableOrModeLabel();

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

  isCheckingOut = true;
  const confirmBtn = document.getElementById("btnExecuteCheckout");
  const splitConfirmBtn = document.getElementById("btnConfirmSplitCheckout");
  if (confirmBtn) confirmBtn.disabled = true;
  if (splitConfirmBtn) splitConfirmBtn.disabled = true;

  try {
    const orderNo = allocateNextOrderNo();
    let finalPayMethodStr = checkoutPayMethod;
    let memberDeductedAmt = 0;

    if (checkoutPayMethod === "member") {
      if (!activeMember || Number(activeMember.balance || 0) < finalPayable) {
        openSplitCheckoutModal();
        return;
      }
      const ok = await callMemberDeductRPC(activeMember.id, finalPayable, orderNo);
      if (!ok) return;
      memberDeductedAmt = finalPayable;
      finalPayMethodStr = "会员卡余额";
    } else if (checkoutPayMethod === "split") {
      if (!activeMember) {
        alert("请先绑定会员再使用组合支付");
        return;
      }
      const memberDeductAmt = Math.min(finalPayable, Math.max(0, Number(activeMember.balance || 0)));
      const subMethodLabel = (POS_PAY_METHOD_META[splitSubMethod] || { label: "卢布转账" }).label;
      const diff = Math.max(0, finalPayable - memberDeductAmt);

      if (memberDeductAmt > 0) {
        const ok = await callMemberDeductRPC(activeMember.id, memberDeductAmt, orderNo);
        if (!ok) return;
        memberDeductedAmt = memberDeductAmt;
      }
      finalPayMethodStr = `组合支付 (会员卡余额 ${memberDeductAmt.toFixed(1)} ₽ + ${subMethodLabel} ${diff.toFixed(1)} ₽)`;
    } else if (POS_PAY_METHOD_META[checkoutPayMethod]) {
      finalPayMethodStr = POS_PAY_METHOD_META[checkoutPayMethod].label;
    } else {
      finalPayMethodStr = "卢布转账";
    }

    // 构造与后台 orders / v8 统计分析完全兼容的结构化数组
    const itemsArr = currentCart.map(c => ({
      id: c.dish_id,
      name_zh: c.name_zh,
      name: c.name_ru,
      price: c.price,
      qty: c.qty,
      spice: c.remark || ""
    }));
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
      spice: spiceSummary,
      items: itemsArr,
      dish_summary: currentCart.map(c => `${c.name_zh}x${c.qty}`).join("、"),
      items_subtotal: subtotal,
      packaging_fee: pkgFee,
      discount_amount: discountAmt,
      total_price: finalPayable,
      payment_method: finalPayMethodStr,
      member_id: activeMember ? activeMember.id : null,
      member_name: activeMember ? activeMember.name : "",
      member_deduct_amount: memberDeductedAmt,
      is_test: Boolean(isPosDebugMode),
      is_paid: true,
      status: "done",
      created_at: new Date().toISOString(),
      synced: false
    };

    // 极速落盘本地 IndexedDB（0 延迟）
    await idbSaveOrder(orderRecord);

    // 每次完成点单立即置 has_pending_orders = true
    posSyncState.pending_count += 1;
    posSyncState.has_pending_orders = true;
    posSyncState.today_date = getLocalTodayDateStr();
    saveSyncState();

    closeCheckoutModal();
    showPosToast(`出单成功 [${orderNo}] 实收 ${finalPayable.toFixed(1)} ₽ (${finalPayMethodStr})`, "success", 3500);

    currentCart = [];
    currentSelectedCartIdx = -1;
    activeMember = null;
    updateMemberUI();
    renderCart();
    updateNextOrderPreview();
  } finally {
    isCheckingOut = false;
    if (confirmBtn) confirmBtn.disabled = false;
    if (splitConfirmBtn) splitConfirmBtn.disabled = false;
  }
}

function getPosAutoSyncTimeLabel() {
  const hh = String(posAutoSyncTime.hour).padStart(2, "0");
  const mm = String(posAutoSyncTime.minute).padStart(2, "0");
  return `${hh}:${mm}`;
}

function updateAutoSyncTimeTipUI() {
  const txtEl = document.getElementById("posAutoSyncTipText");
  if (txtEl) {
    txtEl.textContent = `${getPosAutoSyncTimeLabel()} 自动批量上云`;
  }
}

function buildAutoSyncWheelsIfNeeded() {
  if (autoSyncWheelsBuilt) return;
  const hWheel = document.getElementById("autoSyncHourWheel");
  const mWheel = document.getElementById("autoSyncMinuteWheel");
  if (!hWheel || !mWheel) return;

  hWheel.innerHTML = Array.from({ length: 24 }, (_, i) =>
    `<div class="pos-wheel-item" data-val="${i}">${String(i).padStart(2, "0")}</div>`
  ).join("");
  mWheel.innerHTML = Array.from({ length: 60 }, (_, i) =>
    `<div class="pos-wheel-item" data-val="${i}">${String(i).padStart(2, "0")}</div>`
  ).join("");

  const bindWheel = (wheelEl, maxIdx, onPick) => {
    let snapTimer = null;
    const syncSelectedVisual = () => {
      const idx = Math.max(0, Math.min(maxIdx, Math.round(wheelEl.scrollTop / 44)));
      wheelEl.querySelectorAll(".pos-wheel-item").forEach((el, k) => {
        el.classList.toggle("selected", k === idx);
      });
      onPick(idx);
    };
    wheelEl.addEventListener("scroll", () => {
      syncSelectedVisual();
      clearTimeout(snapTimer);
      snapTimer = setTimeout(() => {
        const idx = Math.max(0, Math.min(maxIdx, Math.round(wheelEl.scrollTop / 44)));
        if (Math.abs(wheelEl.scrollTop - idx * 44) > 2) {
          wheelEl.scrollTo({ top: idx * 44, behavior: "smooth" });
        }
      }, 90);
    }, { passive: true });

    wheelEl.addEventListener("wheel", (e) => {
      e.preventDefault();
      const cur = Math.round(wheelEl.scrollTop / 44);
      const step = e.deltaY > 0 ? 1 : -1;
      const next = Math.max(0, Math.min(maxIdx, cur + step));
      wheelEl.scrollTo({ top: next * 44, behavior: "smooth" });
    }, { passive: false });

    wheelEl.addEventListener("click", (e) => {
      const itemEl = e.target.closest(".pos-wheel-item");
      if (!itemEl) return;
      const val = Number(itemEl.dataset.val);
      if (!isNaN(val)) {
        wheelEl.scrollTo({ top: val * 44, behavior: "smooth" });
      }
    });
  };

  bindWheel(hWheel, 23, (val) => {
    autoSyncPickerHour = val;
    updateAutoSyncWheelPreviewUI();
  });
  bindWheel(mWheel, 59, (val) => {
    autoSyncPickerMinute = val;
    updateAutoSyncWheelPreviewUI();
  });

  autoSyncWheelsBuilt = true;
}

function updateAutoSyncWheelPreviewUI() {
  const prev = document.getElementById("autoSyncWheelPreview");
  if (prev) {
    prev.textContent = `${String(autoSyncPickerHour).padStart(2, "0")}:${String(autoSyncPickerMinute).padStart(2, "0")}`;
  }
}

function scrollAutoSyncWheelsTo(hour, minute, smooth = true) {
  autoSyncPickerHour = Math.max(0, Math.min(23, Math.floor(Number(hour) || 0)));
  autoSyncPickerMinute = Math.max(0, Math.min(59, Math.floor(Number(minute) || 0)));
  const hWheel = document.getElementById("autoSyncHourWheel");
  const mWheel = document.getElementById("autoSyncMinuteWheel");
  const behavior = smooth ? "smooth" : "auto";
  if (hWheel) {
    hWheel.scrollTo({ top: autoSyncPickerHour * 44, behavior });
    hWheel.querySelectorAll(".pos-wheel-item").forEach((el, k) => el.classList.toggle("selected", k === autoSyncPickerHour));
  }
  if (mWheel) {
    mWheel.scrollTo({ top: autoSyncPickerMinute * 44, behavior });
    mWheel.querySelectorAll(".pos-wheel-item").forEach((el, k) => el.classList.toggle("selected", k === autoSyncPickerMinute));
  }
  updateAutoSyncWheelPreviewUI();
}

function openAutoSyncTimeModal() {
  buildAutoSyncWheelsIfNeeded();
  document.getElementById("autoSyncTimeModal").classList.add("open");
  requestAnimationFrame(() => {
    scrollAutoSyncWheelsTo(posAutoSyncTime.hour, posAutoSyncTime.minute, false);
  });
}

function closeAutoSyncTimeModal() {
  document.getElementById("autoSyncTimeModal").classList.remove("open");
}

function saveAutoSyncTimeSetting() {
  const prevTotal = posAutoSyncTime.hour * 60 + posAutoSyncTime.minute;
  const nextH = autoSyncPickerHour;
  const nextM = autoSyncPickerMinute;
  const nextTotal = nextH * 60 + nextM;

  posAutoSyncTime = { hour: nextH, minute: nextM };
  try {
    localStorage.setItem(POS_STORAGE_KEY_AUTO_SYNC_TIME, JSON.stringify(posAutoSyncTime));
  } catch (e) {}

  // 若把上云时间调到比当前更晚，重置今日已自动执行标记以便到点再次触发
  const now = new Date();
  const nowTotal = now.getHours() * 60 + now.getMinutes();
  const today = getLocalTodayDateStr(now);
  if (nextTotal > nowTotal && (posSyncState.last_auto_sync_date === today || prevTotal !== nextTotal)) {
    posSyncState.last_auto_sync_date = "";
    posSyncState.auto_sync_failed = false;
    saveSyncState();
  }

  updateAutoSyncTimeTipUI();
  closeAutoSyncTimeModal();
  showPosToast(`已设置每日 ${getPosAutoSyncTimeLabel()} 自动批量上云`, "success", 2400);
}

// ================= 8. 每日定时自动上云 & 断点续传 =================
function startClockAndAutoSyncTimer() {
  if (clockTimer) clearInterval(clockTimer);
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

    // 每天系统时间到达设定时间后自动触发一次批量静默上传（防止浏览器降频漏掉单秒）
    const targetH = Number(posAutoSyncTime.hour) || 0;
    const targetM = Number(posAutoSyncTime.minute) || 0;
    if ((hhNum > targetH || (hhNum === targetH && mmNum >= targetM)) && posSyncState.last_auto_sync_date !== today) {
      console.log(`⏰ ${getPosAutoSyncTimeLabel()} 日结定时器触发：开始执行今日流水批量静默上云...`);
      syncPendingOrders({ isManual: false, triggerSource: "auto_2230" });
    }
  }, 1000);

  if (menuHeartbeatTimer) clearInterval(menuHeartbeatTimer);
  menuHeartbeatTimer = setInterval(() => {
    runLightweightHeartbeat();
  }, 8000);
}

async function runLightweightHeartbeat(forceNow = false) {
  if (heartbeatInFlight || navigator.onLine === false) return;
  if (!forceNow && document.visibilityState === "hidden") return;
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
    triggerSource: isManual ? "manual" : "auto_2230"
  });
}

// 核心批量上传（按创建时间 & 单号升序，分片幂等断点续传）
async function syncPendingOrders({ isManual = true, triggerSource = "manual" } = {}) {
  if (isSyncingOrders) {
    if (isManual) showPosToast("正在上传中，请稍候...", "info");
    return false;
  }

  const today = getLocalTodayDateStr();
  // 按创建时间升序 + 单号升序获取所有未同步订单（严格从 last_uploaded_order_id 断点往后继续）
  const pendingList = await idbGetPendingOrders();

  if (!pendingList.length) {
    posSyncState.pending_count = 0;
    posSyncState.has_pending_orders = false;
    posSyncState.auto_sync_failed = false;
    if (triggerSource === "auto_2230") {
      posSyncState.last_auto_sync_date = today;
      setSyncBannerState("success", `${getPosAutoSyncTimeLabel()} 今日流水已全量备份至云端 (共0待传)`);
      setTimeout(() => setSyncBannerState(null, ""), 10000);
    } else if (isManual) {
      showPosToast("今日订单全部已在云端备份完毕，无需重复上传！", "success");
    }
    saveSyncState();
    return true;
  }

  if (navigator.onLine === false) {
    if (triggerSource === "auto_2230") {
      posSyncState.last_auto_sync_date = today;
      posSyncState.auto_sync_failed = true;
      saveSyncState();
      setSyncBannerState("error", `${getPosAutoSyncTimeLabel()} 自动上传未成功（当前离线）`);
    } else if (isManual) {
      alert("当前处于离线状态，无法连接云端。订单已安全保存在本地，可先点击「导出本地备份」，待联网后再上传！");
    }
    return false;
  }

  if (!hasCloudAuthSession()) {
    if (triggerSource === "auto_2230") {
      posSyncState.last_auto_sync_date = today;
      posSyncState.auto_sync_failed = true;
      saveSyncState();
      setSyncBannerState("error", `${getPosAutoSyncTimeLabel()} 自动上传待验证（当前为离线登录）`);
    } else if (isManual) {
      openPosLoginModal(false);
      alert("当前为离线登录会话，上传订单前请重新输入密码完成云端身份验证！");
    } else {
      showPosToast(`本地有 ${pendingList.length} 笔待传订单，请点击右上角收银员输入密码联网验证后自动上传`, "warn", 4200);
    }
    return false;
  }

  if (isManual) {
    const okConfirm = confirm(`检测到本地有 ${pendingList.length} 笔订单待上云备份，是否立即上传？`);
    if (!okConfirm) return false;
  }

  isSyncingOrders = true;
  setSyncBannerState(
    "syncing",
    triggerSource === "auto_2230" ? "正在自动上传今日流水..." : `正在上传今日流水 (${pendingList.length} 单)...`
  );

  let totalUploaded = 0;
  const CHUNK_SIZE = 50;

  try {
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
          spice: o.spice || "",
          nickname: o.member_name ? `POS · ${o.member_name}` : "POS前台",
          items: itemsArr,
          items_subtotal: o.items_subtotal ?? o.total_price,
          packaging_fee: o.packaging_fee ?? 0,
          discount_amount: o.discount_amount ?? 0,
          total_price: o.total_price,
          payment_method: o.payment_method || "",
          member_id: o.member_id || null,
          is_test: Boolean(o.is_test),
          created_at: o.created_at,
          note: `${o.is_test ? "[DEBUG] " : ""}[POS前台出单] ${o.payment_method || ""}${o.member_name ? ` · 会员:${o.member_name}` : ""}`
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
        throw new Error("请先在 Supabase SQL Editor 执行 supabase_upgrade_v12_pos.sql 后再上传订单");
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok || (data && data.ok === false)) {
        throw new Error((data && (data.error || data.message)) || `HTTP ${res.status}`);
      }

      // 立即落盘该分片断点进度，哪怕后面分片断网也不重复提交
      const chunkNos = chunk.map(o => o.order_no);
      await idbMarkOrdersSynced(chunkNos);
      totalUploaded += chunkNos.length;

      posSyncState.last_uploaded_order_id = chunkNos[chunkNos.length - 1];
      posSyncState.last_uploaded_at = formatLocalDateTime(new Date());
      const remain = await idbGetPendingOrders();
      posSyncState.pending_count = remain.length;
      posSyncState.has_pending_orders = remain.length > 0;
      saveSyncState();
    }

    posSyncState.pending_count = 0;
    posSyncState.has_pending_orders = false;
    posSyncState.auto_sync_failed = false;
    if (triggerSource === "auto_2230") {
      posSyncState.last_auto_sync_date = today;
    }
    saveSyncState();

    const timeTag = triggerSource === "auto_2230" ? getPosAutoSyncTimeLabel() : formatLocalDateTime(new Date()).slice(11, 16);
    const doneMsg = `${timeTag} 今日流水已全量备份至云端 (共${totalUploaded}单)`;
    setSyncBannerState("success", doneMsg);
    setTimeout(() => setSyncBannerState(null, ""), 15000);

    if (isManual) showPosToast(`✅ ${doneMsg}`, "success", 3800);
    return true;
  } catch (e) {
    console.error("批量上传出错:", e);
    const remain = await idbGetPendingOrders();
    posSyncState.pending_count = remain.length;
    posSyncState.has_pending_orders = remain.length > 0;
    if (triggerSource === "auto_2230") {
      posSyncState.last_auto_sync_date = today;
      posSyncState.auto_sync_failed = true;
    }
    saveSyncState();

    setSyncBannerState("error", triggerSource === "auto_2230" ? `${getPosAutoSyncTimeLabel()} 自动上传未成功` : "上传中断，断点已保存");

    if (e.code === "POS_NOT_AUTHENTICATED" || e.code === "POS_SESSION_EXPIRED") {
      if (isManual) {
        openPosLoginModal(false);
        alert("请先登录收银员账号后再备份上传订单！");
      }
    } else if (isManual) {
      alert(`备份上传中断：${e.message || "网络异常"}\n已完成部分已保存断点，下次点击将自动续传剩余 ${remain.length} 单。`);
    }
    return false;
  } finally {
    isSyncingOrders = false;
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

  if (pending.length > 0) {
    const offlineTip = (isPosEffectivelyOffline() || isPosOfflineAuthSession())
      ? `<br/>当前处于离线/未云端验证状态，可先点击「导出本地备份 (JSON)」留存文件，待联网后再一键上传至云端。`
      : "";
    bodyEl.innerHTML = `
      <div style="background:#FEF2F2;border:2px solid #F59E0B;border-radius:10px;padding:14px;margin-bottom:14px;">
        <h4 style="color:#B91C1C;font-size:16px;margin-bottom:8px;">⚠️ 警告：检测到今日还有 [ ${pending.length} ] 笔订单尚未上传至云端服务器！</h4>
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

// 浏览器原生关闭防误触拦截
window.onbeforeunload = (e) => {
  if (posSyncState.has_pending_orders || posSyncState.pending_count > 0 || currentCart.length > 0) {
    e.preventDefault();
    e.returnValue = "系统还有未上传的营业订单，确定要离开吗？请先完成日结上传！";
    return e.returnValue;
  }
};

// ================= 10. 线上来单监听、默认开启听单播报 & 今日账单流水 =================
function isPosDebugOrderRow(o) {
  return Boolean(o && (o.is_test === true || (typeof o.note === "string" && o.note.includes("[DEBUG]"))));
}

function isFromPosSelfOrder(o) {
  if (!o) return false;
  if (o.source === "pos") return true;
  if (typeof o.note === "string" && o.note.includes("[POS前台出单]")) return true;
  if (typeof o.order_no === "string" && /^P\d{6,}/.test(o.order_no.trim())) return true;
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
      if (posAudioCtx.state === "suspended") posAudioCtx.resume().catch(() => {});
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
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-CN";
    u.rate = 1.05;
    u.pitch = 1.02;
    u.volume = 1;
    window.speechSynthesis.speak(u);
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
  const latest = newOrders[0];
  const tableStr = latest.dining_mode === "takeaway"
    ? "打包取餐"
    : `${latest.table_num || "堂食"}号桌`;
  const dishList = formatOnlineOrderItemsList(latest.items).slice(0, 2).join("，");
  const totalInt = Math.round(Number(latest.total_price || 0));
  const speechText = newOrders.length > 1
    ? `有${newOrders.length}笔新线上订单，${tableStr}，共${totalInt}卢布，请注意接单`
    : `新线上订单，${tableStr}，${dishList ? dishList + "，" : ""}共${totalInt}卢布`;
  setTimeout(() => speakPosVoice(speechText), 240);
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
  const targetTab = (canOnline && (getUnreadOnlineOrderCount() > 0 || !canLocal)) ? "online" : "all";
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
      res = await authFetch(
        `${SUPABASE_URL}/orders?select=id,status,is_paid&order=id.desc&limit=1`,
        ctrl ? { headers: HEADERS, signal: ctrl.signal } : { headers: HEADERS }
      );
    } finally {
      if (tId) clearTimeout(tId);
    }
    if (!res.ok) return;
    const rows = await res.json().catch(() => []);
    const top = Array.isArray(rows) && rows[0] ? rows[0] : null;
    const sig = top ? `fb:${top.id}:${top.status || ""}:${top.is_paid ? 1 : 0}` : "fb:0";
    if (!hasLoadedOnlineOrders || sig !== lastRemoteOnlineSignal) {
      lastRemoteOnlineSignal = sig;
      await fetchOnlineIncomingOrders(false);
    }
  } catch (e) {}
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
  if (isFetchingOnlineOrders) return false;

  isFetchingOnlineOrders = true;
  try {
    const moscowToday = getMoscowTodayDateStr();
    if (onlineOrdersDateStr && onlineOrdersDateStr !== moscowToday) {
      onlineIncomingOrders = [];
      lastSeenOnlineOrderId = 0;
      hasLoadedOnlineOrders = false;
      unreadHighlightOnlineIds.clear();
    }
    onlineOrdersDateStr = moscowToday;

    let res;
    if (isPosStaffLoggedIn()) {
      // 已登录员工直接查今日非 POS 订单
      const startIso = `${moscowToday}T00:00:00+03:00`;
      const selectFields = "id,order_no,table_num,dining_mode,spice,nickname,items,total_price,note,status,is_paid,is_test,payment_proof_url,proof_ai_status,courier_arriving_at,created_at";
      res = await authFetch(
        `${SUPABASE_URL}/orders?select=${selectFields}&source=neq.pos&created_at=gte.${encodeURIComponent(startIso)}&order=created_at.desc,id.desc&limit=300`,
        { headers: HEADERS }
      );
      if (!res.ok && res.status === 400) {
        res = await authFetch(
          `${SUPABASE_URL}/orders?select=${selectFields}&created_at=gte.${encodeURIComponent(startIso)}&order=created_at.desc,id.desc&limit=300`,
          { headers: HEADERS }
        );
      }
    } else {
      return false;
    }
    if (!res.ok) {
      if (isManual) showPosToast("拉取线上来单失败，请检查账号或数据库升级", "error");
      return false;
    }

    const rows = await res.json().catch(() => []);
    if (!Array.isArray(rows)) return false;

    const filtered = rows
      .filter(o => {
        if (!isOrderInMoscowToday(o, moscowToday)) return false;
        if (isFromPosSelfOrder(o)) return false;
        if (!isPosDebugMode && isPosDebugOrderRow(o)) return false;
        return true;
      })
      .sort((a, b) => {
        const ta = new Date(a.created_at || 0).getTime();
        const tb = new Date(b.created_at || 0).getTime();
        if (tb !== ta) return tb - ta;
        return Number(b.id || 0) - Number(a.id || 0);
      });

    const maxId = filtered.reduce((m, o) => Math.max(m, Number(o.id || 0)), 0);
    const newlyArrived = hasLoadedOnlineOrders
      ? filtered.filter(o => Number(o.id || 0) > lastSeenOnlineOrderId && o.status !== "done" && o.status !== "cancelled")
      : [];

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
      const place = first.dining_mode === "takeaway" ? "打包取餐" : `${first.table_num || "堂食"}桌`;
      showPosToast(`收到新线上订单！${place} · ${first.total_price} ₽`, "info", 4200);
    } else if (isManual) {
      showPosToast(`线上来单已刷新（共 ${filtered.length} 单）`, "success", 2200);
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

async function confirmOnlineOrderPaid(orderId) {
  if (!requirePosCapability("online_orders_operate", "确认线上订单收款")) return;
  if (navigator.onLine === false) {
    showPosToast("当前离线，请联网后操作", "warn");
    return;
  }
  try {
    let ok = false;
    let errMsg = "权限不足";
    if (!isPosStaffLoggedIn()) {
      requirePosStaffAuth("确认线上订单收款");
      return;
    }
    const res = await authFetch(`${SUPABASE_URL}/orders?id=eq.${Number(orderId)}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ is_paid: true, paid_at: new Date().toISOString() })
    });
    ok = res.ok;
    if (!ok) {
      const err = await res.json().catch(() => ({}));
      errMsg = err.message || errMsg;
    }
    if (!ok) {
      showPosToast(`确认收款失败：${errMsg}`, "error");
      return;
    }
    const target = onlineIncomingOrders.find(o => Number(o.id) === Number(orderId));
    if (target) target.is_paid = true;
    updateOnlineOrderBadgeUI();
    await renderTodayOrdersTable();
    showPosToast("已确认该线上订单收款", "success");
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
      summaryEl.innerHTML = `<span>今日线上来单 · 共 <b>${todayOnline.length}</b> 单</span><span style="color:#CBD5E1;">|</span><span>待处理 <b style="color:${activeOnline > 0 ? "#DC2626" : "#16A34A"};">${activeOnline}</b> 单</span>`;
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
    if (!todayOnline.length) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#94a3b8;padding:26px;">今日暂无顾客线上来单</td></tr>`;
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
      const tableText = o.dining_mode === "takeaway"
        ? (o.table_num && o.table_num !== "外卖" ? `${escHtml(o.table_num)} (外卖)` : "外卖")
        : `${escHtml(o.table_num || "1号桌")} (堂食)`;
      const extraTags = [
        o.nickname ? `顾客:${escHtml(o.nickname)}` : "",
        o.spice ? `辣度:${escHtml(o.spice)}` : "",
        o.note ? `备注:${escHtml(o.note)}` : ""
      ].filter(Boolean).join(" · ");
      const proofSafe = safeHttpUrl(o.payment_proof_url);
      const payStatusHtml = o.is_paid
        ? `<span style="color:#15803D;font-weight:700;">已支付</span>`
        : `<span style="color:#D97706;font-weight:700;">待收款</span>`;
      const statusBadge = o.status === "done"
        ? `<span class="pos-tag online">已出餐</span>`
        : (o.status === "cancelled"
          ? `<span class="pos-tag offline">已取消</span>`
          : `<span class="pos-tag" style="background:#EFF6FF;color:#1D4ED8;border-color:#BFDBFE;">待处理</span>`);

      const actionBtns = [];
      if (hasPosCapability("online_orders_operate")) {
        if (!o.is_paid && o.status !== "cancelled") {
          actionBtns.push(`<button type="button" class="pos-btn-top" style="padding:4px 8px;font-size:11.5px;background:#FFF7ED;color:#C2410C;border-color:#FDBA74;" onclick="confirmOnlineOrderPaid(${oid})">确认收款</button>`);
        }
        if (o.status !== "done" && o.status !== "cancelled") {
          actionBtns.push(`<button type="button" class="pos-btn-top" style="padding:4px 8px;font-size:11.5px;background:#ECFDF5;color:#047857;border-color:#6EE7B7;" onclick="markOnlineOrderDone(${oid})">完成出餐</button>`);
        }
      }
      if (!actionBtns.length) {
        actionBtns.push(`<span style="font-size:11.5px;color:#94a3b8;">${hasPosCapability("online_orders_operate") ? "已处理" : "仅查看"}</span>`);
      }

      return `
        <tr class="${isUnreadFlash ? "pos-online-row-unread" : ""}">
          <td>
            <b>${escHtml(o.order_no || ("#" + o.id))}</b>
            <span class="pos-tag" style="background:#EFF6FF;color:#1D4ED8;border-color:#BFDBFE;margin-left:4px;">线上</span>
            ${isUnreadFlash ? ' <span class="pos-tag" style="background:#EA580C;color:#FFFFFF;border-color:#C2410C;">新单未读</span>' : ""}
            ${isPosDebugOrderRow(o) ? ' <span class="pos-tag" style="background:#EDE9FE;color:#6D28D9;border-color:#C4B5FD;">调试单</span>' : ""}
          </td>
          <td>${escHtml(formatOnlineOrderTime(o.created_at))}</td>
          <td>
            <div>${tableText}</div>
            ${extraTags ? `<div style="font-size:11px;color:#64748B;margin-top:2px;">${extraTags}</div>` : ""}
          </td>
          <td style="max-width:240px;">${escHtml(dishSummary)}</td>
          <td>
            <div>线上点单 · ${payStatusHtml}</div>
            ${proofSafe ? `<a href="${proofSafe}" target="_blank" rel="noopener noreferrer" style="font-size:11px;color:#2563EB;text-decoration:underline;">查看转账凭证</a>` : ""}
          </td>
          <td><b style="color:#C86D14;">${o.total_price} ₽</b></td>
          <td>${statusBadge}</td>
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
    return `
    <tr>
      <td>
        <b>${escHtml(o.order_no)}</b>
        ${isOlderPending ? ' <span class="pos-tag" style="background:#FEF3C7;color:#B45309;border-color:#F59E0B;">往日未传</span>' : ""}
        ${o.is_test ? ' <span class="pos-tag" style="background:#EDE9FE;color:#6D28D9;border-color:#C4B5FD;">调试单</span>' : ""}
      </td>
      <td>${escHtml(formatOnlineOrderTime(o.created_at))}</td>
      <td>${o.dining_mode === "takeaway" ? (o.table_num && o.table_num !== "外卖" ? `${escHtml(o.table_num)} (外卖)` : "外卖") : `${escHtml(o.table_num || "1号桌")} (堂食)`}</td>
      <td>${escHtml(o.dish_summary || "-")}</td>
      <td>${escHtml(o.payment_method)}</td>
      <td><b style="color:#C86D14;">${o.total_price} ₽</b></td>
      <td>
        <span class="pos-tag ${o.synced ? "online" : "offline"}">
          ${o.synced ? "已上云" : "未上传"}
        </span>
      </td>
      <td>
        ${!o.synced
          ? `<button type="button" class="pos-btn-top pos-btn-danger" style="padding:4px 8px;font-size:11.5px;" onclick="cancelLocalPendingOrder('${escHtml(o.order_no)}')">取消删除</button>`
          : `<span style="font-size:11.5px;color:#94a3b8;">已归档</span>`
        }
      </td>
    </tr>
  `;
  }).join("");
}

// 取消并删除本地未上传订单（若实扣过会员余额，自动先调退款 RPC 再删本地单）
async function cancelLocalPendingOrder(orderNo) {
  const all = await idbGetAllOrders();
  const target = all.find(o => o.order_no === orderNo);
  if (!target) return;
  if (target.synced) {
    alert("该订单已上传至云端，无法仅在本地删除。");
    return;
  }

  const memDeduct = Number(target.member_deduct_amount || 0);
  const needsRealRefund = !target.is_test && target.member_id && memDeduct > 0;

  if (needsRealRefund) {
    if (!confirm(`订单 [${orderNo}] 曾实际扣减会员「${target.member_name || target.member_id}」余额 ${memDeduct.toFixed(1)} ₽。\n\n取消并删除该单将尝试退回 ${memDeduct.toFixed(1)} ₽ 至会员卡，确定继续吗？`)) {
      return;
    }
    try {
      const res = await authFetch(`${SUPABASE_URL}/rpc/member_adjust_balance`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({
          p_member_id: target.member_id,
          p_tx_type: "refund",
          p_amount: memDeduct,
          p_gift_amount: 0,
          p_payment_method: "会员余额",
          p_order_no: orderNo,
          p_note: "POS取消待传订单退回余额",
          p_operator_email: (authSession && authSession.email) || ""
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || (data && data.ok === false)) {
        alert(`取消失败：${(data && (data.error || data.message)) || "会员退款需要店主权限或联网操作"}\n\n为确保资金账目安全，本地订单尚未删除。`);
        return;
      }
      await refreshMembersCache(false);
    } catch (e) {
      alert("会员余额退款需要联网且使用店主账号，当前操作未执行，订单未删除。");
      return;
    }
  } else {
    if (!confirm(`确定取消并删除本地待传订单 [${orderNo}]（${target.total_price} ₽）吗？\n删除后该单将作废，不会上传至云端。`)) {
      return;
    }
  }

  await idbDeleteOrder(orderNo);
  const remain = await idbGetPendingOrders();
  posSyncState.pending_count = remain.length;
  posSyncState.has_pending_orders = remain.length > 0;
  saveSyncState();
  await renderTodayOrdersTable();
  showPosToast(`已取消并删除待传订单 [${orderNo}]`, "warn");
}

function closeTodayOrdersModal() {
  document.getElementById("todayOrdersModal").classList.remove("open");
  unreadHighlightOnlineIds.clear();
}

// 快捷键支持 (F8 结账)
window.addEventListener("keydown", (e) => {
  if (e.key === "F8") {
    e.preventDefault();
    openCheckoutModal();
  }
});

window.addEventListener("online", () => {
  posCloudReachable = true;
  updateNetworkStatusUI();
  updateMemberUI();
  showPosToast("网络已恢复连接", "success", 2200);
  runLightweightHeartbeat(true);
  if (posSyncState.pending_count > 0 && !isSyncingOrders) {
    if (hasCloudAuthSession()) {
      syncPendingOrders({ isManual: false, triggerSource: "reconnect" });
    } else if (isPosOfflineAuthSession()) {
      showPosToast(`网络已恢复！本地有 ${posSyncState.pending_count} 笔待传订单，请点击右上角收银员输入密码联网验证后自动上云`, "warn", 4600);
    } else {
      showPosToast(`检测到本地有 ${posSyncState.pending_count} 笔待传订单，请登录后点击「备份上云」`, "warn", 3800);
    }
  }
});
window.addEventListener("offline", () => {
  posCloudReachable = false;
  updateNetworkStatusUI();
  updateMemberUI();
  showPosToast("网络已断开，已自动切换本地离线收银模式（现付/刷卡/转账与会员折扣正常可用）", "warn", 3800);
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

function setPosDebugMode(enabled, verifiedPwd = "") {
  isPosDebugMode = !!enabled;
  try {
    if (isPosDebugMode) {
      sessionStorage.setItem(DEBUG_SESSION_KEY, "1");
      if (verifiedPwd) sessionStorage.setItem(DEBUG_PWD_KEY, verifiedPwd);
    } else {
      sessionStorage.removeItem(DEBUG_SESSION_KEY);
      sessionStorage.removeItem(DEBUG_PWD_KEY);
    }
  } catch (e) {}
  renderPosDebugBanner();
  if (authSession && navigator.onLine !== false) {
    fetchOnlineIncomingOrders(false);
  }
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
    let passed = false;
    // 1. 优先校验本地加盐 SHA-256 摘要（支持离线及统一默认口令）
    const digest = await sha256Hex("cod8_pos_dbg:" + pwd);
    if (digest && digest === POS_DEBUG_FALLBACK_HASH) {
      passed = true;
    }

    // 2. 若未匹配且在线，同步请求服务端 verify_debug_password RPC（兼容后台自定义的调试密码）
    if (!passed && navigator.onLine !== false) {
      const res = await fetch(`${SUPABASE_URL}/rpc/verify_debug_password`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({ p_password: pwd })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data && data.ok === true) {
        passed = true;
      }
    }

    if (!passed) {
      if (errEl) errEl.textContent = "调试密码错误，请重试";
      inp?.select();
      return;
    }

    setPosDebugMode(true, pwd);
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
const POS_OFFLINE_CACHE_VERSION = "cod8-pos-shell-v20261211_06";
const POS_OFFLINE_CORE_ASSETS = [
  "./pos.html",
  "./assets/pos.css",
  "./assets/config.js",
  "./assets/pos-app.js"
];
const POS_OFFLINE_OPTIONAL_ASSETS = [
  "./mascot.png",
  "./pos-manifest.json"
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

async function warmPosOfflineShellCache() {
  if (!("caches" in window) || navigator.onLine === false) return { ok: false, cached: 0 };
  const allAssets = [...POS_OFFLINE_CORE_ASSETS, ...POS_OFFLINE_OPTIONAL_ASSETS];
  const errors = {};
  let cachedCount = 0;
  try {
    const cache = await window.caches.open(POS_OFFLINE_CACHE_VERSION);
    await Promise.all(allAssets.map(async (asset) => {
      const cleanHref = resolvePosAssetUrl(asset);
      try {
        const res = await fetch(cleanHref, { cache: "reload" });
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
        errors[asset] = (e && e.message) ? e.message : "网络请求失败";
      }
    }));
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
      const openedCaches = [];
      for (const key of posCacheKeys) {
        openedCaches.push(await caches.open(key));
      }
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
      for (const asset of POS_OFFLINE_CORE_ASSETS) {
        if (await matchInPosCaches(asset)) {
          cachedAssetCount += 1;
        } else {
          missingCoreAssets.push(asset);
        }
      }
      for (const optAsset of POS_OFFLINE_OPTIONAL_ASSETS) {
        if (await matchInPosCaches(optAsset)) {
          cachedOptionalCount += 1;
        }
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
    cacheDataDetail = `已缓存 ${menuCount} 道菜品、${memberCount} 位会员（断网可正常点单并查询会员折扣）`;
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
    metaEl.textContent = `自检时间：${report.checkedAt} ｜ 本机设备码：${report.deviceCode} ｜ 离线壳版本：${report.cacheName || "未缓存"} ｜ 网络状态：${netText}`;
  }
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
      // 页面侧主动补全同源离线壳缓存，并记录每个核心文件的真实 HTTP 状态
      await warmPosOfflineShellCache().catch(() => {});
      await checkMenuVersionUpdate(false).catch(() => {});
      if (hasCloudAuthSession()) {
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

// ================= 系统启动入场 =================
async function initPOS() {
  authSession = loadStoredSession();
  currentPosProfile = authSession ? loadStoredProfile() : null;
  updateNetworkStatusUI();
  loadPersistedStates();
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
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isMenuDeleteJiggleMode) {
      setMenuDeleteJiggleMode(false);
    }
  });

  await initIndexedDB();
  await syncDailySeqWithIndexedDB();

  // 刷新待上传订单数量统计
  const pending = await idbGetPendingOrders();
  posSyncState.pending_count = pending.length;
  posSyncState.has_pending_orders = pending.length > 0;
  saveSyncState();

  // 先渲染本地缓存菜单（0 毫秒开屏，绝不阻塞离线收银）
  loadLocalMenuAndRender();
  startClockAndAutoSyncTimer();
  const initReport = await refreshOfflineReadiness();
  if (navigator.onLine !== false && !posOfflineAutoWarmAttempted && initReport && initReport.checks.some(c => c.key === "sw_shell" && c.status !== "ok")) {
    posOfflineAutoWarmAttempted = true;
    warmPosOfflineShellCache()
      .then(() => refreshOfflineReadiness())
      .catch(() => {});
  }

  const dbgParam = new URLSearchParams(window.location.search).get("debug");
  if ((dbgParam === "1" || dbgParam === "true") && !isPosDebugMode) {
    openPosDebugAuthModal();
  }

  if (!authSession) {
    openPosLoginModal(true);
    return;
  }

  // 已登录态：后台非阻塞同步菜单、账号资料、会员缓存与线上来单（断网或云端不可达不卡屏）
  if (navigator.onLine !== false) {
    (async () => {
      await checkMenuVersionUpdate(false);
      if (hasCloudAuthSession()) {
        await loadPosAdminProfile();
        await refreshMembersCache(false);
        await fetchOnlineIncomingOrders(false);
      }
      await refreshOfflineReadiness();
    })();
  }
}

window.addEventListener("DOMContentLoaded", initPOS);
