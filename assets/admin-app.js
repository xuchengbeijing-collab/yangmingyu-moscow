// ================= 商家端 Auth 登录、全局参数设置、图片存储与页面启动 =================
const AUTH_SESSION_KEY = "ymg_admin_session";
const AUTH_EMAIL_KEY = "ymg_admin_email";
let authSession = null;
let refreshPromise = null;
const ORDER_MONITOR_KEY = "ymg_order_monitor_enabled";
const ADMIN_DEBUG_MODE_KEY = "ymg_admin_debug_mode";
let orderMonitorEnabled = localStorage.getItem(ORDER_MONITOR_KEY) !== "off";
let adminDebugModeEnabled = typeof getGlobalDebugMode === "function"
  ? getGlobalDebugMode()
  : localStorage.getItem(ADMIN_DEBUG_MODE_KEY) === "on";
let voiceEnabled = orderMonitorEnabled;
let audioGestureArmed = false;
let lastMaxOrderId = 0;
let hasLoadedInitialOrders = false;
let isFetchingOrders = false;
let adminLotteryMinAmount = 1000;
const knownArrivingIds = new Set();
const knownProofIds = new Set();
const knownMismatchIds = new Set();
let pollTimer = null;
let rateTimer = null;
let currentTab = "orders";
let pendingRedeemCouponCode = (() => {
  try {
    const params = new URLSearchParams(window.location.search || "");
    return String(params.get("redeem_coupon") || "").trim().toUpperCase();
  } catch (e) {
    return "";
  }
})();
let currentOrdersSubTab = "today";
let currentMenuSubTab = "existing";
let currentCrmSubTab = "members";
let currentSettingsSubTab = "storeInfo";
let adminMenuItems = [];
let editingMenuId = null;

function isAdminDebugMode() {
  return Boolean(adminDebugModeEnabled);
}

function updateAdminDebugUI() {
  const on = isAdminDebugMode();
  document.body.classList.toggle("admin-debug-mode", on);
  const sysBtn = document.getElementById("systemAiDebugToggleBtn");
  if (sysBtn) {
    sysBtn.classList.toggle("btn-debug-on", on);
    sysBtn.classList.toggle("btn-debug-off", !on);
    sysBtn.innerHTML = `<svg class="ui-ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6"/><path d="M10 3v5l-4.5 8.5A2 2 0 0 0 7.25 19h9.5a2 2 0 0 0 1.75-2.5L14 8V3"/></svg><span>${on ? "调试模式：开（点击关闭）" : "调试模式：关（点击开启）"}</span>`;
  }
  const sysBadge = document.getElementById("sysAiDebugStatusBadge");
  if (sysBadge) {
    sysBadge.classList.toggle("debug-on", on);
    sysBadge.textContent = on ? "调试模式已开启" : "正式模式";
  }
  const banner = document.getElementById("adminDebugBanner");
  if (banner) {
    banner.style.display = on ? "flex" : "none";
  }
  const accPill = document.getElementById("accDebugModePill");
  if (accPill) {
    accPill.style.display = on ? "inline-flex" : "none";
  }
  const pushBtn = document.getElementById("btnPushFinanceReport");
  if (pushBtn) {
    pushBtn.innerHTML = on
      ? `<svg class="ui-ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6"/><path d="M10 3v5l-4.5 8.5A2 2 0 0 0 7.25 19h9.5a2 2 0 0 0 1.75-2.5L14 8V3"/></svg> 推送调试战报到调试群`
      : `<svg class="ui-ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg> 推送战报到采购群`;
    pushBtn.className = on ? "btn btn-debug-on" : "btn btn-amber";
  }
  const ledgerTestSel = document.getElementById("ledgerTestFilter");
  if (ledgerTestSel && !ledgerTestSel.dataset.userTouched) {
    ledgerTestSel.value = on ? "all" : "prod";
  }
}

function applyAdminDebugMode(enabled, opts = {}) {
  const fromSync = Boolean(opts && opts.fromSync);
  adminDebugModeEnabled = Boolean(enabled);
  if (!fromSync && typeof setGlobalDebugMode === "function") {
    setGlobalDebugMode(adminDebugModeEnabled);
    if (typeof pushGlobalDebugModeToCloud === "function" && authSession) {
      pushGlobalDebugModeToCloud(adminDebugModeEnabled, { fetchFn: authFetch });
    }
  } else {
    try {
      localStorage.setItem(ADMIN_DEBUG_MODE_KEY, adminDebugModeEnabled ? "on" : "off");
    } catch (e) {}
  }
  const ledgerTestSel = document.getElementById("ledgerTestFilter");
  if (ledgerTestSel) {
    delete ledgerTestSel.dataset.userTouched;
    ledgerTestSel.value = adminDebugModeEnabled ? "all" : "prod";
  }
  updateAdminDebugUI();
  if (typeof fetchOrders === "function") fetchOrders(true);
  if (currentTab === "orders" && currentOrdersSubTab === "analytics" && typeof loadOrderAnalytics === "function") {
    loadOrderAnalytics();
  }
  if (currentTab === "finance") {
    if (typeof currentFinanceSubTab !== "undefined") {
      if (currentFinanceSubTab === "profit" && typeof loadFinanceProfitSummary === "function") {
        loadFinanceProfitSummary();
      } else if (currentFinanceSubTab === "income" && typeof loadFinanceDailyIncome === "function") {
        loadFinanceDailyIncome();
      } else if (currentFinanceSubTab === "ledger" && typeof renderAccountingLedger === "function") {
        renderAccountingLedger();
      } else if (currentFinanceSubTab === "ai" && typeof renderAccountingDrafts === "function") {
        renderAccountingDrafts();
      }
    }
  }
}

function toggleAdminDebugMode() {
  applyAdminDebugMode(!adminDebugModeEnabled, { fromSync: false });
}

if (typeof subscribeGlobalDebugMode === "function") {
  subscribeGlobalDebugMode((enabled) => {
    const next = Boolean(enabled);
    if (next === Boolean(adminDebugModeEnabled)) return;
    applyAdminDebugMode(next, { fromSync: true });
  }, { syncCloudOnFocus: true });
}

function toDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function loadStoredSession() {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (s && s.access_token && s.refresh_token) return s;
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
    email
  };
  localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(authSession));
  if (email) localStorage.setItem(AUTH_EMAIL_KEY, email);
  return authSession;
}

function clearAuthSession() {
  authSession = null;
  localStorage.removeItem(AUTH_SESSION_KEY);
  localStorage.removeItem("admin_ok");
}

async function refreshAuthSession() {
  if (!authSession || !authSession.refresh_token) return null;
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch(`${SUPABASE_ORIGIN}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({ refresh_token: authSession.refresh_token })
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || !data.access_token) return null;
      saveAuthSession(data);
      return authSession.access_token;
    } catch (e) {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function ensureValidAccessToken(forceRefresh = false) {
  if (!authSession) return null;
  if (!forceRefresh && authSession.expires_at && Date.now() < authSession.expires_at - 90000) {
    return authSession.access_token;
  }
  return await refreshAuthSession();
}

function stopAdminTimers() {
  clearInterval(pollTimer);
  clearInterval(rateTimer);
  clearTimeout(speechTimer);
  pollTimer = null;
  rateTimer = null;
  hasLoadedInitialOrders = false;
  isFetchingOrders = false;
  lastMaxOrderId = 0;
  knownArrivingIds.clear();
  knownProofIds.clear();
  knownMismatchIds.clear();
  releaseWakeLock();
  stopKeepAliveAudio();
  stopQrScanner();
}

function handleSessionExpired(msg = "登录状态已过期，请重新登录") {
  const hadSession = !!authSession;
  clearAuthSession();
  stopAdminTimers();
  if (typeof closeMyPasswordModal === "function") closeMyPasswordModal();
  if (typeof resetMyPasswordForm === "function") resetMyPasswordForm();
  document.getElementById("appView").style.display = "none";
  document.getElementById("loginView").style.display = "block";
  if (typeof initPasswordEyeButtons === "function") initPasswordEyeButtons();
  const errEl = document.getElementById("loginError");
  if (errEl && hadSession) errEl.textContent = msg;
}

async function authFetch(url, options = {}) {
  let token = await ensureValidAccessToken(false);
  if (!token) {
    handleSessionExpired();
    throw new Error("登录已过期，请重新登录");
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
  let res = await fetch(url, { ...options, headers: makeHeaders(token) });
  if (res.status === 401) {
    const newToken = await ensureValidAccessToken(true);
    if (!newToken) {
      handleSessionExpired();
      return res;
    }
    res = await fetch(url, { ...options, headers: makeHeaders(newToken) });
  }
  return res;
}

async function init() {
  if (typeof initPasswordEyeButtons === "function") initPasswordEyeButtons();
  if (!authSession) {
    authSession = loadStoredSession();
  }
  if (!authSession) {
    document.getElementById("loginView").style.display = "block";
    document.getElementById("appView").style.display = "none";
    const emailEl = document.getElementById("loginEmail");
    const savedEmail = localStorage.getItem(AUTH_EMAIL_KEY) || "";
    if (emailEl && !emailEl.value && savedEmail) emailEl.value = savedEmail;
    return;
  }

  const token = await ensureValidAccessToken(false);
  if (!token) {
    handleSessionExpired("登录已失效，请重新登录");
    return;
  }

  document.getElementById("loginView").style.display = "none";
  document.getElementById("appView").style.display = "block";
  const badgeEl = document.getElementById("adminUserEmail");
  if (badgeEl) badgeEl.textContent = authSession.email || "";
  updateNotifyUI();
  updateAdminDebugUI();

  if (typeof loadMyAdminProfile === "function") {
    const profRes = await loadMyAdminProfile();
    if (!profRes.ok) {
      handleSessionExpired(profRes.error || "该账号未开通后台权限，请联系店主处理");
      return;
    }
    if (typeof applyAdminPermissionsUI === "function") {
      applyAdminPermissionsUI();
    }
    // 落到该账号第一个有权限的页面（运营可能没有订单权限）；若带 ?redeem_coupon=CODE 则直达扫码核销
    if (pendingRedeemCouponCode) {
      const codeToInspect = pendingRedeemCouponCode;
      pendingRedeemCouponCode = "";
      try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("redeem_coupon");
        window.history.replaceState({}, "", cleanUrl.toString());
      } catch (e) {}
      switchTab("scan");
      if (typeof inspectCouponRaw === "function") {
        setTimeout(() => inspectCouponRaw(codeToInspect), 80);
      }
    } else {
      switchTab(currentTab || "orders");
    }
  }

  if (orderMonitorEnabled) {
    startMonitorCapabilities(false);
  }
  fetchRate();
  archiveAndCleanupOldOrders();
  fetchOrders(true);
  if (!pollTimer) pollTimer = setInterval(() => fetchOrders(false), 5000);
  if (!rateTimer) rateTimer = setInterval(checkMoscowRateReminder, 20000);
  scheduleMidnightRefresh();
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && authSession) {
    fetchOrders(false);
  }
});

function scheduleMidnightRefresh() {
  const now = new Date();
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
  setTimeout(() => {
    if (!authSession) return;
    archiveAndCleanupOldOrders().then(fetchOrders);
    scheduleMidnightRefresh();
  }, nextMidnight - now);
}

async function doLogin() {
  const email = document.getElementById("loginEmail").value.trim();
  const password = document.getElementById("loginPwd").value;
  const errEl = document.getElementById("loginError");
  const btn = document.getElementById("btnLogin");
  errEl.textContent = "";

  if (!email || !password) {
    errEl.textContent = "请输入管理员邮箱和密码";
    return;
  }

  btn.disabled = true;
  btn.textContent = "登录中...";
  try {
    const res = await fetch(`${SUPABASE_ORIGIN}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ email, password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      errEl.textContent = data.error_description || data.msg || "账号或密码错误，请检查 Supabase 用户设置";
      return;
    }
    saveAuthSession(data, email);
    document.getElementById("loginPwd").value = "";
    await init();
  } catch (e) {
    errEl.textContent = "网络错误，无法连接 Supabase 登录服务";
  } finally {
    btn.disabled = false;
    btn.textContent = "Войти / 登录";
  }
}

async function logout() {
  const token = authSession && authSession.access_token;
  clearAuthSession();
  stopAdminTimers();
  if (typeof closeMyPasswordModal === "function") closeMyPasswordModal();
  if (typeof resetMyPasswordForm === "function") resetMyPasswordForm();
  document.getElementById("loginError").textContent = "";
  document.getElementById("appView").style.display = "none";
  document.getElementById("loginView").style.display = "block";
  if (typeof initPasswordEyeButtons === "function") initPasswordEyeButtons();
  if (token) {
    fetch(`${SUPABASE_ORIGIN}/auth/v1/logout`, {
      method: "POST",
      headers: { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${token}` }
    }).catch(() => {});
  }
}

function syncAdminMascotIcon(url) {
  const mUrl = url || "mascot.png";
  document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach(el => {
    el.href = mUrl;
  });
  const hImg = document.getElementById("adminHeaderMascot");
  if (hImg) {
    hImg.style.display = "";
    hImg.src = mUrl;
  }
}

async function fetchRate() {
  try {
    const res = await authFetch(`${SUPABASE_URL}/settings?select=key,value`, { headers: HEADERS });
    if (res.ok) {
      const rows = await res.json();
      if (typeof applyGlobalDebugModeFromSettingsRows === "function") {
        applyGlobalDebugModeFromSettingsRows(rows);
      }
      rows.forEach(r => {
        if (r.key === "cny_to_rub" && r.value) document.getElementById("rateInput").value = r.value;
        if (r.key === "packaging_fee" && r.value !== undefined && r.value !== "" && !isNaN(Number(r.value))) {
          document.getElementById("packagingFeeInput").value = Math.max(0, Math.round(Number(r.value)));
        }
        if (r.key === "mascot_url" && r.value) syncAdminMascotIcon(r.value);
        if (r.key === "lottery_min_amount" && r.value !== undefined && r.value !== "" && !isNaN(Number(r.value))) {
          adminLotteryMinAmount = Math.max(0, Number(r.value));
        }
      });
    }
  } catch (e) {}
}

async function saveRate() {
  const val = parseFloat(document.getElementById("rateInput").value);
  if (!val || val <= 0) { alert("请输入有效的汇率数字"); return; }
  const res = await authFetch(`${SUPABASE_URL}/settings?on_conflict=key`, {
    method: "POST",
    headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
    body: JSON.stringify({ key: "cny_to_rub", value: String(val) })
  });
  const tip = document.getElementById("rateStatus");
  if (res.ok) {
    tip.textContent = "已保存 ✓";
    setTimeout(() => tip.textContent = "", 2500);
  } else {
    alert("保存失败，请检查 settings 表是否已创建");
  }
}

async function savePackagingFee() {
  const raw = document.getElementById("packagingFeeInput").value.trim();
  const val = Number(raw);
  if (raw === "" || isNaN(val) || val < 0) { alert("请输入有效的打包费金额（≥ 0）"); return; }
  const fee = Math.round(val);
  const res = await authFetch(`${SUPABASE_URL}/settings?on_conflict=key`, {
    method: "POST",
    headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
    body: JSON.stringify({ key: "packaging_fee", value: String(fee) })
  });
  const tip = document.getElementById("packagingFeeStatus");
  if (res.ok) {
    document.getElementById("packagingFeeInput").value = fee;
    tip.textContent = "已保存 ✓";
    setTimeout(() => tip.textContent = "", 2500);
  } else {
    alert("保存失败，请检查 settings 表是否已创建");
  }
}

function capFirst(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function switchOrdersSubTab(sub) {
  if (typeof resolveAllowedSub === "function") {
    sub = resolveAllowedSub(["today", "history", "analytics"], k => "subTab" + capFirst(k), sub);
  }
  currentOrdersSubTab = sub;
  ["today", "history", "analytics"].forEach(k => {
    const sec = document.getElementById(k + "Section");
    const btn = document.getElementById("subTab" + k.charAt(0).toUpperCase() + k.slice(1));
    if (sec) sec.style.display = k === sub ? "block" : "none";
    if (btn) btn.classList.toggle("active", k === sub);
  });
  if (sub === "analytics") loadOrderAnalytics();
  else fetchOrders();
}

function switchMenuSubTab(sub) {
  currentMenuSubTab = sub === "add" ? "add" : "existing";
  if (typeof resolveAllowedSub === "function") {
    currentMenuSubTab = resolveAllowedSub(["existing", "add"], k => (k === "add" ? "subTabAddMenu" : "subTabExistingMenu"), currentMenuSubTab);
  }
  const exSec = document.getElementById("existingMenuSubSection");
  const addSec = document.getElementById("addMenuSubSection");
  const exBtn = document.getElementById("subTabExistingMenu");
  const addBtn = document.getElementById("subTabAddMenu");
  if (exSec) exSec.style.display = currentMenuSubTab === "existing" ? "block" : "none";
  if (addSec) addSec.style.display = currentMenuSubTab === "add" ? "block" : "none";
  if (exBtn) exBtn.classList.toggle("active", currentMenuSubTab === "existing");
  if (addBtn) addBtn.classList.toggle("active", currentMenuSubTab === "add");
}

function switchCrmSubTab(sub) {
  if (typeof resolveAllowedSub === "function") {
    sub = resolveAllowedSub(["members", "scan", "lottery"], k => "subTab" + capFirst(k), sub);
  }
  currentCrmSubTab = sub;
  if (sub !== "scan") stopQrScanner();
  ["members", "scan", "lottery"].forEach(k => {
    const sec = document.getElementById(k + "Section");
    const btn = document.getElementById("subTab" + capFirst(k));
    if (sec) sec.style.display = k === sub ? "block" : "none";
    if (btn) btn.classList.toggle("active", k === sub);
  });
  if (sub === "members" && typeof loadMembersAdmin === "function") loadMembersAdmin(false);
  if (sub === "lottery" && typeof loadLotteryAdmin === "function") loadLotteryAdmin();
}

function switchPromoSubTab(sub) {
  switchCrmSubTab(sub);
}

let currentReceiptPrintPane = "template";

function switchReceiptPrintPane(pane) {
  const target = pane === "printer" ? "printer" : "template";
  currentReceiptPrintPane = target;
  const tplCard = document.getElementById("receiptTemplateCard");
  const wifiCard = document.getElementById("feieWifiSetupCard");
  const btnTpl = document.getElementById("btnReceiptSubTemplate");
  const btnPrt = document.getElementById("btnReceiptSubPrinter");
  if (tplCard) tplCard.style.display = target === "template" ? "block" : "none";
  if (wifiCard) wifiCard.style.display = target === "printer" ? "block" : "none";
  if (btnTpl) {
    btnTpl.classList.toggle("active", target === "template");
    btnTpl.setAttribute("aria-selected", target === "template" ? "true" : "false");
  }
  if (btnPrt) {
    btnPrt.classList.toggle("active", target === "printer");
    btnPrt.setAttribute("aria-selected", target === "printer" ? "true" : "false");
  }
  if (target === "template") {
    if (typeof syncReceiptEditorInputsFromCache === "function") syncReceiptEditorInputsFromCache();
    if (typeof renderReceiptTemplatePreview === "function") renderReceiptTemplatePreview();
  }
}

function toggleSystemAiModule(modName, forceOpen) {
  const map = {
    debug: { headId: "sysAiDebugHead", bodyId: "sysAiDebugBody", ownerOnly: false },
    ai: { headId: "sysAiAiHead", bodyId: "sysAiAiBody", ownerOnly: true },
    init: { headId: "sysAiInitHead", bodyId: "sysAiInitBody", ownerOnly: true }
  };
  const cfg = map[modName];
  if (!cfg) return;
  if (cfg.ownerOnly && typeof isOwner === "function" && !isOwner()) {
    return alert("没有权限：仅店主可展开此系统模块。");
  }
  const headEl = document.getElementById(cfg.headId);
  const bodyEl = document.getElementById(cfg.bodyId);
  if (!bodyEl) return;
  const open = forceOpen !== undefined ? Boolean(forceOpen) : (bodyEl.style.display === "none");
  bodyEl.style.display = open ? "block" : "none";
  if (headEl) headEl.classList.toggle("open", open);
  if (open && modName === "ai" && typeof isOwner === "function" && isOwner() && typeof loadAiProvidersAdmin === "function") {
    loadAiProvidersAdmin();
  }
}

function switchSettingsSubTab(sub) {
  if (typeof resolveAllowedSub === "function") {
    sub = resolveAllowedSub(["storeInfo", "payConfig", "receiptPrint", "staffPerms", "systemAi"], k => "subTab" + capFirst(k), sub);
  }
  if (sub === "staffPerms" && typeof isOwner === "function" && !isOwner()) {
    sub = "storeInfo";
  }
  currentSettingsSubTab = sub;
  ["storeInfo", "payConfig", "receiptPrint", "staffPerms", "systemAi"].forEach(k => {
    const sec = document.getElementById(k + "SubSection");
    const btn = document.getElementById("subTab" + capFirst(k));
    if (sec) sec.style.display = k === sub ? "block" : "none";
    if (btn) btn.classList.toggle("active", k === sub);
  });
  if (sub === "receiptPrint") {
    switchReceiptPrintPane(currentReceiptPrintPane || "template");
  } else if (sub === "staffPerms") {
    if (typeof loadOperatorsAdmin === "function") loadOperatorsAdmin();
    if (typeof loadPosOfflinePermsAdmin === "function") loadPosOfflinePermsAdmin();
  } else if (sub === "systemAi") {
    updateAdminDebugUI();
    checkDebugPasswordStatus();
    const aiBody = document.getElementById("sysAiAiBody");
    if (aiBody && aiBody.style.display !== "none" && typeof isOwner === "function" && isOwner() && typeof loadAiProvidersAdmin === "function") {
      loadAiProvidersAdmin();
    }
  }
}

function switchTab(tab) {
  let mainTab = tab;
  if (tab === "today" || tab === "history" || tab === "analytics") {
    mainTab = "orders";
    currentOrdersSubTab = tab;
  } else if (tab === "daily") {
    mainTab = "finance";
    if (typeof currentFinanceSubTab !== "undefined") currentFinanceSubTab = "income";
  } else if (tab === "members" || tab === "promo" || tab === "scan" || tab === "lottery") {
    mainTab = "crm";
    currentCrmSubTab = (tab === "scan" || tab === "lottery") ? tab : "members";
  } else if (tab === "assets") {
    mainTab = "settings";
  } else if (tab === "operators" || tab === "accounts") {
    if (typeof isOwner === "function" && isOwner()) {
      mainTab = "settings";
      currentSettingsSubTab = "staffPerms";
    } else {
      if (typeof openMyPasswordModal === "function") openMyPasswordModal();
      return;
    }
  }

  if (typeof resolveAllowedMainTab === "function") {
    const allowed = resolveAllowedMainTab(mainTab);
    if (!allowed) {
      // 账号未激活或无任何可访问入口：隐藏所有区域
      ["orders", "finance", "menu", "crm", "settings"].forEach(k => {
        const sec = document.getElementById(k + "Section");
        if (sec) sec.style.display = "none";
      });
      stopQrScanner();
      return;
    }
    mainTab = allowed;
  }

  currentTab = mainTab;
  if (mainTab !== "crm") stopQrScanner();

  ["orders", "finance", "menu", "crm", "settings"].forEach(k => {
    const sec = document.getElementById(k + "Section");
    const btn = document.getElementById("tab" + capFirst(k));
    if (sec) sec.style.display = k === mainTab ? "block" : "none";
    if (btn) btn.classList.toggle("active", k === mainTab);
  });

  if (mainTab === "orders") switchOrdersSubTab(currentOrdersSubTab);
  if (mainTab === "finance" && typeof switchFinanceSubTab === "function") {
    switchFinanceSubTab(typeof currentFinanceSubTab !== "undefined" ? currentFinanceSubTab : "profit");
  }
  if (mainTab === "menu") {
    switchMenuSubTab(currentMenuSubTab);
    fetchAdminMenu(false);
  }
  if (mainTab === "crm") switchCrmSubTab(currentCrmSubTab);
  if (mainTab === "settings") {
    switchSettingsSubTab(currentSettingsSubTab);
    loadAssetsAdmin();
  }
}

// ================= 图片上传（Supabase Storage）与收款/品牌图配置 =================
function syncImgPreview(urlInputId, previewId) {
  const val = (document.getElementById(urlInputId)?.value || "").trim();
  const img = document.getElementById(previewId);
  if (!img) return;
  if (val) {
    img.src = val;
    img.style.display = "block";
  } else {
    img.removeAttribute("src");
    img.style.display = "none";
  }
}

function clearDishImg(urlInputId, previewId, statusId) {
  const urlEl = document.getElementById(urlInputId);
  if (urlEl) urlEl.value = "";
  syncImgPreview(urlInputId, previewId);
  const stEl = document.getElementById(statusId);
  if (stEl) stEl.textContent = "已清除图片";
}

function compressImageFile(file, maxWidth = 640, preservePng = false) {
  return new Promise((resolve, reject) => {
    if (preservePng && file.size <= 450 * 1024 && (file.type === "image/png" || file.type === "image/jpeg" || file.type === "image/webp")) {
      resolve(file);
      return;
    }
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
      const mime = preservePng ? "image/png" : "image/webp";
      const quality = preservePng ? 0.9 : 0.78;
      canvas.toBlob(blob => {
        if (blob && (preservePng || blob.type === "image/webp")) {
          resolve(blob);
          return;
        }
        canvas.toBlob(jpgBlob => {
          if (jpgBlob) resolve(jpgBlob);
          else reject(new Error("图片压缩失败"));
        }, "image/jpeg", 0.8);
      }, mime, quality);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error("无法读取该图片文件"));
    };
    img.src = objUrl;
  });
}

async function uploadImageToSupabase(file, folder, prefix = "img", preservePng = false) {
  const blob = await compressImageFile(file, preservePng ? 1000 : 640, preservePng);
  const ext = blob.type === "image/png" ? "png" : (blob.type === "image/webp" ? "webp" : "jpg");
  const objectPath = `${folder}/${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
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
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = err.message || err.error || detail;
    } catch (e) {}
    throw new Error(`上传失败（${detail}），请先在 Supabase SQL Editor 执行最新 supabase_upgrade_v2.sql 创建 shop-assets 存储桶与权限`);
  }
  return `${SUPABASE_ORIGIN}/storage/v1/object/public/${SUPABASE_STORAGE_BUCKET}/${objectPath}`;
}

async function handleDishFileUpload(inputEl, urlInputId, previewId, statusId) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  const stEl = document.getElementById(statusId);
  if (stEl) { stEl.style.color = "#2563eb"; stEl.textContent = "正在压缩并上传..."; }
  try {
    const publicUrl = await uploadImageToSupabase(file, "dishes", "dish", false);
    document.getElementById(urlInputId).value = publicUrl;
    syncImgPreview(urlInputId, previewId);
    if (stEl) { stEl.style.color = "#16a34a"; stEl.textContent = "已上传至 Supabase ✓（记得点添加/保存）"; }
  } catch (e) {
    if (stEl) { stEl.style.color = "#dc2626"; stEl.textContent = e.message || "上传失败"; }
    alert(e.message || "上传失败");
  } finally {
    inputEl.value = "";
  }
}

function applyPreviewAsset(previewId, statusId, urlVal, defaultLocal, emptyHint) {
  const img = document.getElementById(previewId);
  const st = document.getElementById(statusId);
  if (!img || !st) return;
  const effectiveUrl = urlVal || defaultLocal;
  if (effectiveUrl) {
    img.src = effectiveUrl;
    img.style.display = "block";
    img.style.opacity = "1";
  } else {
    img.removeAttribute("src");
    img.style.display = "none";
  }
  if (urlVal) {
    st.style.color = "#16a34a";
    st.textContent = "已使用 Supabase 云端图片 ✓";
  } else {
    st.style.color = "#64748b";
    st.textContent = emptyHint;
  }
}

async function loadAssetsAdmin() {
  try {
    const res = await authFetch(`${SUPABASE_URL}/settings?select=key,value`, { headers: HEADERS });
    if (!res.ok) return;
    const rows = await res.json();
    const map = {};
    rows.forEach(r => map[r.key] = r.value || "");

    applyPreviewAsset("previewWechatQr", "statusWechatQr", map.wechat_pay_qr_url, "pay_qr.png", "当前默认使用同目录 pay_qr.png，建议上传至 Supabase");
    applyPreviewAsset("previewAlipayQr", "statusAlipayQr", map.alipay_qr_url, "", "尚未上传支付宝收款码");
    applyPreviewAsset("previewBankQr", "statusBankQr", map.bank_qr_url, "", "可选：不传时默认显示大号手机号复制卡片");
    applyPreviewAsset("previewHostQr", "statusHostQr", map.host_qr_url, "host.png", "当前默认使用同目录 host.png，建议上传至 Supabase");
    applyPreviewAsset("previewMascot", "statusMascot", map.mascot_url, "mascot.png", "当前默认使用同目录 mascot.png，建议上传至 Supabase");

    document.getElementById("shopAddressInput").value = map.shop_address || "Москва, проспект Вернадского, 105, корп. 4（张亮麻辣烫旁）";
    document.getElementById("shopPhoneInput").value = map.shop_phone || "+79111341696";
    document.getElementById("shopHoursInput").value = map.shop_hours || "10:30 - 22:00";
    document.getElementById("telegramUrlInput").value = map.telegram_url || "";
    document.getElementById("shopMetroZhInput").value = map.shop_metro_zh || "西南地铁站 8 号出口";
    document.getElementById("shopMetroRuInput").value = map.shop_metro_ru || "м. Юго-Западная (вых.8)";
    const dispLat = (map.shop_lat || "55.663464").trim();
    const dispLon = (map.shop_lon || "37.484221").trim();
    const dispEl = document.getElementById("courierDispatchInput");
    if (dispEl) dispEl.value = `${dispLat}, ${dispLon}`;

    document.getElementById("alipayUrlInput").value = map.alipay_url || "";
    document.getElementById("bankPhoneInput").value = map.bank_phone || "+79111341696";
    document.getElementById("bankInfoInput").value = map.bank_transfer_info !== undefined ? map.bank_transfer_info : "Т-Банк / Сбербанк";
    document.getElementById("proofAiRecipientsInput").value = map.proof_ai_recipients || "";

    if (window.ReceiptTemplate) {
      const rcptCfg = window.ReceiptTemplate.applySettingsRows(rows);
      const shopNameEl = document.getElementById("receiptShopNameInput");
      const tplEl = document.getElementById("receiptTemplateInput");
      if (shopNameEl) shopNameEl.value = rcptCfg.shop_name;
      if (tplEl) tplEl.value = rcptCfg.template;
      renderReceiptTemplatePreview();
    }

    if (window.FeieWifiGuide) {
      const wifiPrefs = window.FeieWifiGuide.applySettingsRows(rows);
      const ssidEl = document.getElementById("adminFeieWifiSsidInput");
      const gwEl = document.getElementById("adminFeieGatewayInput");
      const ipEl = document.getElementById("adminFeieStaticIpInput");
      if (ssidEl) ssidEl.value = wifiPrefs.wifi_ssid || "";
      if (gwEl) gwEl.value = wifiPrefs.ap_gateway || "http://10.10.100.254";
      if (ipEl) ipEl.value = wifiPrefs.static_ip || "";
    }

    await checkDebugPasswordStatus();
  } catch (e) {}
}

async function checkDebugPasswordStatus() {
  const stEl = document.getElementById("debugPwdStatusText");
  if (!stEl) return;
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/has_debug_password`, {
      method: "POST",
      headers: HEADERS,
      body: "{}"
    });
    if (!res.ok) {
      stEl.style.display = "block";
      stEl.style.color = "#b45309";
      stEl.textContent = "⚠️ 请先在 Supabase SQL Editor 执行 supabase_upgrade_v6_debug_auth.sql";
      return;
    }
    const configured = await res.json();
    if (configured === true) {
      stEl.style.display = "none";
      stEl.textContent = "";
    } else {
      stEl.style.display = "block";
      stEl.style.color = "#dc2626";
      stEl.textContent = "⚠️ 尚未设置调试密码，当前顾客端无法进入调试者模式";
    }
  } catch (e) {
    stEl.style.display = "block";
    stEl.style.color = "#64748b";
    stEl.textContent = "状态检查失败，请确认已执行 supabase_upgrade_v6_debug_auth.sql";
  }
}

async function saveDebugPassword() {
  const inputEl = document.getElementById("debugPwdInput");
  const msgEl = document.getElementById("debugPwdSaveMsg");
  const pwd = (inputEl ? inputEl.value : "").trim();
  if (pwd.length < 4) {
    alert("调试密码至少需要 4 位字符");
    return;
  }
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/set_debug_password`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_new_password: pwd })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || data.ok !== true) {
      alert(res.status === 404
        ? "请先在 Supabase SQL Editor 执行 supabase_upgrade_v6_debug_auth.sql"
        : ("保存失败：" + ((data && data.error) || `HTTP ${res.status}`)));
      return;
    }
    inputEl.value = "";
    if (msgEl) {
      msgEl.textContent = "已更新 ✓";
      setTimeout(() => msgEl.textContent = "", 3000);
    }
    await checkDebugPasswordStatus();
  } catch (e) {
    alert("保存失败：" + (e.message || ""));
  }
}

async function saveSettingsBatch(rows, msgElId, successText = "已保存 ✓（点餐页实时生效）") {
  const res = await authFetch(`${SUPABASE_URL}/settings?on_conflict=key`, {
    method: "POST",
    headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
    body: JSON.stringify(rows)
  });
  const msg = document.getElementById(msgElId);
  if (res.ok) {
    if (msg) {
      msg.textContent = successText;
      setTimeout(() => msg.textContent = "", 3000);
    }
  } else {
    alert("保存失败");
  }
}

async function saveStoreBasicSettings() {
  const shop_address = document.getElementById("shopAddressInput").value.trim() || "Москва, проспект Вернадского, 105, корп. 4（张亮麻辣烫旁）";
  const shop_phone = document.getElementById("shopPhoneInput").value.trim() || "+79111341696";
  const shop_hours = document.getElementById("shopHoursInput").value.trim() || "10:30 - 22:00";
  const telegram_url = document.getElementById("telegramUrlInput").value.trim();
  const shop_metro_zh = document.getElementById("shopMetroZhInput").value.trim() || "西南地铁站 8 号出口";
  const shop_metro_ru = document.getElementById("shopMetroRuInput").value.trim() || "м. Юго-Западная (вых.8)";
  const rawDispatch = (document.getElementById("courierDispatchInput")?.value || "").trim();
  let shop_lat = "55.663464";
  let shop_lon = "37.484221";
  if (rawDispatch) {
    const parts = rawDispatch.split(/[\s,，]+/).map(s => s.trim()).filter(Boolean);
    const latNum = Number(parts[0]);
    const lonNum = Number(parts[1]);
    if (parts.length !== 2 || !Number.isFinite(latNum) || !Number.isFinite(lonNum) || Math.abs(latNum) > 90 || Math.abs(lonNum) > 180) {
      alert("Yandex 速递发货点格式应为「纬度, 经度」，例如：55.663464, 37.484221");
      return;
    }
    shop_lat = String(latNum);
    shop_lon = String(lonNum);
  }
  await saveSettingsBatch([
    { key: "shop_address", value: shop_address },
    { key: "shop_phone", value: shop_phone },
    { key: "shop_hours", value: shop_hours },
    { key: "telegram_url", value: telegram_url },
    { key: "shop_metro_zh", value: shop_metro_zh },
    { key: "shop_metro_ru", value: shop_metro_ru },
    { key: "shop_lat", value: shop_lat },
    { key: "shop_lon", value: shop_lon }
  ], "storeBasicSaveMsg");
}

async function saveSingleSetting(key, value) {
  const res = await authFetch(`${SUPABASE_URL}/settings?on_conflict=key`, {
    method: "POST",
    headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
    body: JSON.stringify({ key, value })
  });
  if (!res.ok) throw new Error("写入 settings 表失败");
}

async function uploadStaticSettingImage(inputEl, settingKey, prefix, previewId, statusId, preservePng = true) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  const st = document.getElementById(statusId);
  if (st) { st.style.color = "#2563eb"; st.textContent = "正在上传至 Supabase..."; }
  try {
    const publicUrl = await uploadImageToSupabase(file, "brand", prefix, preservePng);
    await saveSingleSetting(settingKey, publicUrl);
    applyPreviewAsset(previewId, statusId, publicUrl, "", "");
  } catch (e) {
    if (st) { st.style.color = "#dc2626"; st.textContent = e.message || "上传失败"; }
    alert(e.message || "上传失败");
  } finally {
    inputEl.value = "";
  }
}

async function resetStaticSettingImage(settingKey, defaultLocal, previewId, statusId) {
  const actionDesc = defaultLocal ? `恢复默认 ${defaultLocal}` : "清除当前图片";
  if (!doubleConfirmDelete(`确定要${actionDesc}吗？原设置图片将永久清除，点餐页同步生效。`)) return;
  try {
    await saveSingleSetting(settingKey, "");
    const hint = defaultLocal ? `已恢复默认 ${defaultLocal}` : "已清除图片";
    applyPreviewAsset(previewId, statusId, "", defaultLocal, hint);
  } catch (e) {
    alert("操作失败：" + (e.message || ""));
  }
}

async function saveAssetsTextSettings() {
  const alipay_url = document.getElementById("alipayUrlInput").value.trim();
  const bank_phone = document.getElementById("bankPhoneInput").value.trim() || "+79111341696";
  const bank_transfer_info = document.getElementById("bankInfoInput").value.trim();
  const proof_ai_recipients = document.getElementById("proofAiRecipientsInput").value.trim();
  await saveSettingsBatch([
    { key: "alipay_url", value: alipay_url },
    { key: "bank_phone", value: bank_phone },
    { key: "bank_transfer_info", value: bank_transfer_info },
    { key: "proof_ai_recipients", value: proof_ai_recipients }
  ], "assetsTextSaveMsg");
}

// ================= 小票模板可视化编辑、实时预览与测试打印 =================
let receiptPreviewSampleKey = "walkin";
let receiptPreviewPaperWidth = 58;

function syncReceiptEditorInputsFromCache() {
  if (!window.ReceiptTemplate) return;
  const cfg = window.ReceiptTemplate.loadConfig();
  const shopNameEl = document.getElementById("receiptShopNameInput");
  const tplEl = document.getElementById("receiptTemplateInput");
  if (shopNameEl && !shopNameEl.value.trim()) shopNameEl.value = cfg.shop_name;
  if (tplEl && !tplEl.value.trim()) tplEl.value = cfg.template;
}

function getDraftReceiptTemplateConfig() {
  const fallback = window.ReceiptTemplate
    ? window.ReceiptTemplate.loadConfig()
    : { shop_name: "杨铭宇黄焖鸡莫斯科西南店", template: "" };
  const shopNameEl = document.getElementById("receiptShopNameInput");
  const tplEl = document.getElementById("receiptTemplateInput");
  return {
    shop_name: (shopNameEl && shopNameEl.value.trim()) || fallback.shop_name,
    template: (tplEl && tplEl.value.trim()) ? tplEl.value : fallback.template
  };
}

function setReceiptPreviewSample(sampleKey) {
  receiptPreviewSampleKey = sampleKey || "walkin";
  [
    ["rcptSampleWalkin", "walkin"],
    ["rcptSampleMember", "member"],
    ["rcptSampleOnline", "online"]
  ].forEach(([id, key]) => {
    const btn = document.getElementById(id);
    if (btn) btn.classList.toggle("active", key === receiptPreviewSampleKey);
  });
  renderReceiptTemplatePreview();
}

function setReceiptPreviewWidth(width) {
  receiptPreviewPaperWidth = Number(width) === 80 ? 80 : 58;
  const b58 = document.getElementById("rcptWidth58");
  const b80 = document.getElementById("rcptWidth80");
  if (b58) b58.classList.toggle("active", receiptPreviewPaperWidth === 58);
  if (b80) b80.classList.toggle("active", receiptPreviewPaperWidth === 80);
  renderReceiptTemplatePreview();
}

function renderReceiptTemplatePreview() {
  if (!window.ReceiptTemplate) return;
  const paperEl = document.getElementById("receiptTemplatePreviewPaper");
  if (!paperEl) return;
  const draft = getDraftReceiptTemplateConfig();
  const samples = window.ReceiptTemplate.SAMPLE_ORDERS || {};
  const sampleOrder = samples[receiptPreviewSampleKey] || samples.walkin || {};
  paperEl.classList.toggle("w58", receiptPreviewPaperWidth === 58);
  paperEl.classList.toggle("w80", receiptPreviewPaperWidth === 80);
  paperEl.innerHTML = window.ReceiptTemplate.renderPreviewHtml(
    sampleOrder,
    receiptPreviewPaperWidth,
    draft
  );
}

function insertReceiptTemplateToken(token) {
  const tplEl = document.getElementById("receiptTemplateInput");
  if (!tplEl) return;
  const start = typeof tplEl.selectionStart === "number" ? tplEl.selectionStart : tplEl.value.length;
  const end = typeof tplEl.selectionEnd === "number" ? tplEl.selectionEnd : tplEl.value.length;
  const before = tplEl.value.slice(0, start);
  const after = tplEl.value.slice(end);
  tplEl.value = before + token + after;
  const nextPos = start + token.length;
  tplEl.focus();
  try {
    tplEl.setSelectionRange(nextPos, nextPos);
  } catch (e) {}
  renderReceiptTemplatePreview();
}

async function saveReceiptTemplateSettings() {
  if (!window.ReceiptTemplate) return;
  const shopNameEl = document.getElementById("receiptShopNameInput");
  const tplEl = document.getElementById("receiptTemplateInput");
  const shopName = (shopNameEl ? shopNameEl.value : "").trim() || window.ReceiptTemplate.DEFAULT_SHOP_NAME;
  const template = (tplEl ? tplEl.value : "").trim();
  if (!template) {
    alert("小票模板内容不能为空");
    return;
  }
  if (shopNameEl) shopNameEl.value = shopName;
  window.ReceiptTemplate.saveConfig({ shop_name: shopName, template });
  await saveSettingsBatch([
    { key: "receipt_shop_name", value: shopName },
    { key: "receipt_template", value: template }
  ], "receiptTemplateSaveMsg", "已保存 ✓（POS 与后台打印实时生效）");
  renderReceiptTemplatePreview();
}

function resetReceiptTemplateToDefault() {
  if (!window.ReceiptTemplate) return;
  if (!confirm("确定要恢复为系统默认小票模板吗？（恢复后请点击「保存小票模板」同步到云端）")) return;
  const shopNameEl = document.getElementById("receiptShopNameInput");
  const tplEl = document.getElementById("receiptTemplateInput");
  if (shopNameEl) shopNameEl.value = window.ReceiptTemplate.DEFAULT_SHOP_NAME;
  if (tplEl) tplEl.value = window.ReceiptTemplate.DEFAULT_TEMPLATE;
  renderReceiptTemplatePreview();
  const msg = document.getElementById("receiptTemplateSaveMsg");
  if (msg) {
    msg.style.color = "#b45309";
    msg.textContent = "已填充默认模板，请点击「保存小票模板」生效";
  }
}

async function callAdminFeiePrint(payload) {
  if (window.FeieWifiGuide && typeof window.FeieWifiGuide.invokeFeiePrint === "function") {
    return await window.FeieWifiGuide.invokeFeiePrint(authFetch, SUPABASE_ORIGIN, payload);
  }
  const res = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/feie-print`, {
    method: "POST",
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    return { ok: false, error: data.error || `HTTP ${res.status}` };
  }
  return data;
}

async function refreshAdminFeieBridgeStatus(force = false) {
  const badge = document.getElementById("adminFeieBridgeBadge");
  if (!badge) return;
  if (!window.FeieWifiGuide || typeof window.FeieWifiGuide.checkLocalBridgeHealth !== "function") {
    badge.textContent = "不可用";
    badge.style.color = "#64748b";
    return;
  }
  badge.textContent = "检测中...";
  badge.style.color = "#2563eb";
  const st = await window.FeieWifiGuide.checkLocalBridgeHealth(force);
  if (st.online) {
    const kaText = st.keepalive_ip ? ` + 防掉网 ${st.keepalive_ip}` : "";
    badge.textContent = `已运行（3秒极速通道${kaText}）`;
    badge.style.color = "#15803d";
  } else {
    badge.textContent = "未安装/未运行（将走海外云端，可能超时）";
    badge.style.color = "#b45309";
  }
}

function downloadAdminFeieBridgeBat() {
  if (!window.FeieWifiGuide || typeof window.FeieWifiGuide.buildUnifiedPrintGuardInstallerBat !== "function") return;
  const ipEl = document.getElementById("adminFeieStaticIpInput");
  const rawIp = ipEl ? String(ipEl.value || "").trim() : "";
  const validIp = rawIp ? window.FeieWifiGuide.normalizeStaticIp(rawIp) : "";
  if (validIp) window.FeieWifiGuide.savePrefs({ static_ip: validIp });
  const built = window.FeieWifiGuide.buildUnifiedPrintGuardInstallerBat(validIp, 45);
  const ok = window.FeieWifiGuide.downloadTextFile(built.filename, built.content);
  if (ok) {
    setAdminFeieWifiStatus(`已生成并下载一键静默安装程序 ${built.filename}。在 Windows 收银电脑双击运行一次即可自动后台运行并开机自启（无黑框）；若 Windows 提示风险，点「更多信息 → 仍要运行」即可。`, "ok");
  } else {
    setAdminFeieWifiStatus("浏览器拦截了下载，请允许本页面下载文件后重试", "err");
  }
}

async function testPrintReceiptTemplate() {
  if (!window.ReceiptTemplate) return;
  const btn = document.getElementById("btnTestPrintReceiptTemplate");
  const msg = document.getElementById("receiptTemplateSaveMsg");
  const cfg = typeof loadAdminFeiePrinterConfig === "function"
    ? loadAdminFeiePrinterConfig()
    : { sn: "", paper_width: 58 };
  const draft = getDraftReceiptTemplateConfig();
  const samples = window.ReceiptTemplate.SAMPLE_ORDERS || {};
  const sampleOrder = {
    ...(samples[receiptPreviewSampleKey] || samples.walkin || {}),
    is_test: true
  };
  const paperWidth = receiptPreviewPaperWidth || cfg.paper_width || 58;
  const rawContent = window.ReceiptTemplate.renderFeieContent(sampleOrder, paperWidth, draft);

  if (btn) btn.disabled = true;
  if (msg) {
    msg.style.color = "#2563eb";
    msg.textContent = "正在检测打印机状态并发送样例小票...";
  }
  try {
    const statusData = await callAdminFeiePrint({
      action: "status",
      sn: cfg.sn || undefined
    });
    if (!statusData.ok) {
      throw new Error(statusData.error || "无法连接飞鹅打印机");
    }
    const statusText = String(statusData.status_text || "").trim();
    if (statusText.includes("离线") || statusText.includes("不在线") || statusText.toLowerCase().includes("offline")) {
      throw new Error(`打印机当前离线（${statusText}），请检查电源/Wi-Fi`);
    }
    if (statusText.includes("不正常") || statusText.includes("缺纸") || statusText.includes("开盖") || statusText.includes("异常")) {
      throw new Error(`打印机状态异常（${statusText}），请检查纸卷/合盖`);
    }

    const data = await callAdminFeiePrint({
      action: "print",
      sn: cfg.sn || undefined,
      paper_width: paperWidth,
      times: 1,
      raw_content: rawContent
    });
    if (!data.ok) {
      throw new Error(data.error || "测试打印失败");
    }
    if (msg) {
      msg.style.color = "#16a34a";
      msg.textContent = "已发送测试样例小票到飞鹅打印机！";
    }
  } catch (e) {
    const errText = (e && e.message) ? e.message : "测试打印失败";
    if (msg) {
      msg.style.color = "#dc2626";
      msg.textContent = errText;
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function setAdminFeieWifiStatus(msg, type = "") {
  const box = document.getElementById("adminFeieWifiStatusBox");
  if (!box) return;
  if (!msg) {
    box.style.display = "none";
    box.className = "feie-admin-status-box";
    box.textContent = "";
    return;
  }
  box.style.display = "block";
  box.className = `feie-admin-status-box${type ? ` ${type}` : ""}`;
  box.textContent = msg;
}

function setAdminFeieGatewayPreset(url) {
  const gwEl = document.getElementById("adminFeieGatewayInput");
  if (gwEl) gwEl.value = url;
  if (window.FeieWifiGuide) {
    window.FeieWifiGuide.savePrefs({ ap_gateway: url });
  }
  setAdminFeieWifiStatus(`已切换配网网页地址为 ${url}（点击「保存并同步」可同步至 POS 端）`, "");
}

async function copyAdminFeieWifiSsid() {
  const ssidEl = document.getElementById("adminFeieWifiSsidInput");
  const val = ssidEl ? String(ssidEl.value || "").trim() : "";
  if (!val) {
    setAdminFeieWifiStatus("请先填写门店 2.4G Wi-Fi 名称再复制", "err");
    return;
  }
  const ok = window.FeieWifiGuide ? await window.FeieWifiGuide.copyText(val) : false;
  setAdminFeieWifiStatus(ok ? `✅ 已复制 Wi-Fi 名称：${val}` : "复制失败，请手动选中复制", ok ? "ok" : "err");
}

async function copyAdminFeieAdminCred() {
  const ok = window.FeieWifiGuide ? await window.FeieWifiGuide.copyText("admin") : false;
  setAdminFeieWifiStatus(ok ? "✅ 已复制默认账号/密码：admin" : "复制失败，默认账号密码通常为 admin / admin", ok ? "ok" : "err");
}

async function saveAdminFeieWifiPrefs() {
  if (!window.FeieWifiGuide) return;
  const ssidEl = document.getElementById("adminFeieWifiSsidInput");
  const gwEl = document.getElementById("adminFeieGatewayInput");
  const ipEl = document.getElementById("adminFeieStaticIpInput");
  const rawIp = ipEl ? String(ipEl.value || "").trim() : "";
  if (rawIp && !window.FeieWifiGuide.normalizeStaticIp(rawIp)) {
    setAdminFeieWifiStatus("⚠️ 打印机固定内网 IP 格式不正确，请输入标准 IPv4 地址（例如 192.168.1.200）", "err");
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
  setAdminFeieWifiStatus("正在保存并同步到云端...", "");
  try {
    const res = await authFetch(`${SUPABASE_URL}/settings?on_conflict=key`, {
      method: "POST",
      headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify([
        { key: "feie_wifi_ssid", value: saved.wifi_ssid },
        { key: "feie_ap_gateway", value: saved.ap_gateway },
        { key: "feie_static_ip", value: saved.static_ip }
      ])
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let guardSyncNote = "";
    if (typeof window.FeieWifiGuide.syncLocalGuardConfig === "function") {
      const syncRes = await window.FeieWifiGuide.syncLocalGuardConfig(saved.static_ip, 45);
      if (syncRes.ok) {
        guardSyncNote = "，并已实时同步至本机打印守护";
        refreshAdminFeieBridgeStatus(true);
      }
    }
    setAdminFeieWifiStatus(`已保存并同步至云端（2.4G Wi-Fi：${saved.wifi_ssid || "未填"} · 网关：${saved.ap_gateway} · 固定 IP：${saved.static_ip || "未填"}），POS 端将自动同步${guardSyncNote}。`, "ok");
  } catch (e) {
    setAdminFeieWifiStatus(`已保存到本机，但云端同步失败：${(e && e.message) || "网络异常"}`, "err");
  }
}

function downloadAdminFeieKeepaliveBat() {
  downloadAdminFeieBridgeBat();
}

async function copyAdminFeieStartupCmd() {
  const cmd = (window.FeieWifiGuide && window.FeieWifiGuide.STARTUP_FOLDER_CMD) || "shell:startup";
  const ok = window.FeieWifiGuide ? await window.FeieWifiGuide.copyText(cmd) : false;
  setAdminFeieWifiStatus(
    ok
      ? `✅ 已复制 ${cmd}：在 Windows 收银电脑上按 Win+R 粘贴回车，将下载的 .bat 脚本拖入打开的文件夹即可开机自动保活。`
      : `请手动按 Win+R 输入 ${cmd} 回车打开开机自启目录`,
    ok ? "ok" : "err"
  );
}

function openAdminFeieGateway() {
  if (!window.FeieWifiGuide) return;
  const ssidEl = document.getElementById("adminFeieWifiSsidInput");
  const gwEl = document.getElementById("adminFeieGatewayInput");
  const saved = window.FeieWifiGuide.savePrefs({
    wifi_ssid: ssidEl ? ssidEl.value : "",
    ap_gateway: gwEl ? gwEl.value : ""
  });
  if (gwEl) gwEl.value = saved.ap_gateway;
  const res = window.FeieWifiGuide.openGateway(saved.ap_gateway);
  if (res.ok) {
    setAdminFeieWifiStatus(`已在新窗口打开 ${res.url}。若打不开，请先确认设备已连上打印机热点（如 Printer_xxxx），或切换备用地址 192.168.4.1。`, "");
  } else {
    setAdminFeieWifiStatus(`浏览器拦截了弹窗，请手动在地址栏打开：${res.url}`, "err");
  }
}

async function checkAdminFeiePrinterStatus() {
  const btn = document.getElementById("btnAdminFeieCheckStatus");
  const cfg = typeof loadAdminFeiePrinterConfig === "function"
    ? loadAdminFeiePrinterConfig()
    : { sn: "", paper_width: 58 };
  if (btn) btn.disabled = true;
  setAdminFeieWifiStatus("正在向飞鹅云查询打印机在线状态...", "");
  try {
    const data = await callAdminFeiePrint({
      action: "status",
      sn: cfg.sn || undefined
    });
    if (!data.ok) {
      throw new Error(data.error || "查询失败");
    }
    const parsed = window.FeieWifiGuide
      ? window.FeieWifiGuide.parseStatus(data.status_text)
      : { state: "unknown", status_text: String(data.status_text || "") };
    const snLabel = data.sn || cfg.sn || "云端默认 SN";
    if (parsed.state === "offline") {
      setAdminFeieWifiStatus(`打印机 ${snLabel} 当前离线（${parsed.status_text}），请按上方步骤重新配置 2.4G Wi-Fi。`, "err");
    } else if (parsed.state === "abnormal") {
      setAdminFeieWifiStatus(`打印机 ${snLabel} 状态异常（${parsed.status_text}），请检查纸卷或机盖。`, "err");
    } else {
      setAdminFeieWifiStatus(`打印机 ${snLabel} 在线正常：${parsed.status_text}`, "ok");
    }
  } catch (e) {
    setAdminFeieWifiStatus(`${(e && e.message) || "查询打印机状态失败"}`, "err");
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function verifyAdminFeieOnlineAndTest() {
  const btn = document.getElementById("btnAdminFeieVerifyOnline");
  const cfg = typeof loadAdminFeiePrinterConfig === "function"
    ? loadAdminFeiePrinterConfig()
    : { sn: "", paper_width: 58 };
  if (btn) btn.disabled = true;
  setAdminFeieWifiStatus("正在检测打印机是否已重新上线...", "");
  try {
    const statusData = await callAdminFeiePrint({
      action: "status",
      sn: cfg.sn || undefined
    });
    if (!statusData.ok) {
      throw new Error(statusData.error || "无法连接云端，请确认当前设备已切回门店正常 Wi-Fi");
    }
    const parsed = window.FeieWifiGuide
      ? window.FeieWifiGuide.parseStatus(statusData.status_text)
      : { state: "unknown", status_text: String(statusData.status_text || "") };
    const snLabel = statusData.sn || cfg.sn || "云端默认 SN";
    if (parsed.state === "offline") {
      setAdminFeieWifiStatus(`打印机 ${snLabel} 仍显示离线（${parsed.status_text}）。刚配网重启后通常需等待 10~20 秒，请稍后再点一次验证。`, "err");
      return;
    }
    if (parsed.state === "abnormal") {
      setAdminFeieWifiStatus(`打印机 ${snLabel} 已上线但状态异常（${parsed.status_text}），请检查纸卷或机盖。`, "err");
      return;
    }
    setAdminFeieWifiStatus(`打印机 ${snLabel} 已上线（${parsed.status_text}），正在打印测试小票...`, "ok");
    const testData = await callAdminFeiePrint({
      action: "test",
      sn: cfg.sn || undefined,
      paper_width: cfg.paper_width || 58
    });
    if (!testData.ok) {
      throw new Error(testData.error || "测试打印失败");
    }
    setAdminFeieWifiStatus(`配网成功！打印机 ${testData.sn || snLabel} 在线正常，测试小票已发送。`, "ok");
  } catch (e) {
    setAdminFeieWifiStatus(`${(e && e.message) || "验证失败"}`, "err");
  } finally {
    if (btn) btn.disabled = false;
  }
}

init();
