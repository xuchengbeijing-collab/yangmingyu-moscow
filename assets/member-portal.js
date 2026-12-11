// ================= 顾客端会员个人账户 + 本地持久化增量同步 + 前台确认扣款 + 线上余额支付 =================
const MEMBER_TOKEN_KEY = "cod8_member_token";
const MEMBER_CACHE_KEY = "cod8_member_cache_v1";
const MEMBER_CACHE_MAX_TX = 120;
const MEMBER_CHECKOUT_STALE_MS = 30000;

let memberToken = localStorage.getItem(MEMBER_TOKEN_KEY) || "";
let memberState = null; // { must_change_password, member, pending_request, transactions, last_tx_id, coupons, coupon_count, coupons_version, synced_at }
let memberPortalTab = "tx"; // tx | coupons
let memberTxFilter = "all"; // all | consume | recharge
let memberCouponFilter = "available"; // available | pending | used
let expandedCouponQrCode = "";
let memberCouponsLoading = false;
let memberPollTimer = null;
let memberSyncInFlight = false;
let memberPendingActionBusy = false;
let useMemberBalanceCheckout = false;
let showMemberChangePwdPanel = false;
let showMemberConfirmTogglePanel = false;
let pendingToggleTargetConfirm = true;

let customerToastTimer = null;
function showCustomerToast(msg, type = "info", duration = 2600) {
  if (!msg) return;
  let el = document.getElementById("ymgCustomerToast");
  if (!el) {
    el = document.createElement("div");
    el.id = "ymgCustomerToast";
    el.className = "ymg-toast";
    document.body.appendChild(el);
  }
  el.textContent = String(msg);
  el.className = `ymg-toast show ${type || "info"}`;
  clearTimeout(customerToastTimer);
  customerToastTimer = setTimeout(() => {
    el.classList.remove("show");
  }, duration);
}

function loadMemberCacheFromPhone() {
  if (!memberToken) return null;
  try {
    const raw = localStorage.getItem(MEMBER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.member) return null;
    if (!Array.isArray(parsed.transactions)) parsed.transactions = [];
    if (!Array.isArray(parsed.coupons)) parsed.coupons = [];
    parsed.coupon_count = Number(parsed.coupon_count || 0);
    parsed.coupons_version = String(parsed.coupons_version || "");
    parsed.last_tx_id = Number(parsed.last_tx_id || 0);
    parsed.synced_at = Number(parsed.synced_at || 0);
    return parsed;
  } catch (e) {
    return null;
  }
}

function saveMemberCacheToPhone() {
  if (!memberToken || !memberState || !memberState.member) {
    localStorage.removeItem(MEMBER_CACHE_KEY);
    return;
  }
  try {
    const txs = Array.isArray(memberState.transactions)
      ? memberState.transactions.slice(0, MEMBER_CACHE_MAX_TX)
      : [];
    const payload = {
      must_change_password: !!memberState.must_change_password,
      member: memberState.member,
      pending_request: memberState.pending_request || null,
      transactions: txs,
      coupons: Array.isArray(memberState.coupons) ? memberState.coupons.slice(0, 80) : [],
      coupon_count: Number(memberState.coupon_count || 0),
      coupons_version: String(memberState.coupons_version || ""),
      last_tx_id: Number(memberState.last_tx_id || 0),
      synced_at: Number(memberState.synced_at || Date.now())
    };
    localStorage.setItem(MEMBER_CACHE_KEY, JSON.stringify(payload));
  } catch (e) {
    // 忽略隐私模式下 localStorage 配额错误
  }
}

function applyMemberBalanceAfterOrder(newBal) {
  if (newBal === undefined || newBal === null || isNaN(Number(newBal))) return;
  if (memberState && memberState.member) {
    memberState.member.balance = Number(newBal);
    memberState.synced_at = Date.now();
    saveMemberCacheToPhone();
    syncMemberNavUi();
  }
}

function clearMemberLocalSession() {
  memberToken = "";
  memberState = null;
  useMemberBalanceCheckout = false;
  localStorage.removeItem(MEMBER_TOKEN_KEY);
  localStorage.removeItem(MEMBER_CACHE_KEY);
  stopMemberPolling();
}

function mergeMemberTransactions(existingTxs, incomingTxs, isDelta) {
  const incoming = Array.isArray(incomingTxs) ? incomingTxs : [];
  if (!isDelta) {
    return incoming.slice(0, MEMBER_CACHE_MAX_TX);
  }
  const existing = Array.isArray(existingTxs) ? existingTxs : [];
  if (!incoming.length) return existing.slice(0, MEMBER_CACHE_MAX_TX);
  const byId = new Map();
  for (const tx of incoming) {
    if (tx && tx.id != null) byId.set(Number(tx.id), tx);
  }
  for (const tx of existing) {
    if (tx && tx.id != null && !byId.has(Number(tx.id))) {
      byId.set(Number(tx.id), tx);
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => Number(b.id || 0) - Number(a.id || 0))
    .slice(0, MEMBER_CACHE_MAX_TX);
}

// 启动时立刻从手机本地缓存秒级恢复会员信息（0 次 Supabase 请求）
if (memberToken) {
  memberState = loadMemberCacheFromPhone();
}

function mt(key, ...args) {
  const dict = (typeof I18N !== "undefined" && I18N[lang]) ? I18N[lang] : {};
  const val = dict[key];
  if (typeof val === "function") return val(...args);
  if (val !== undefined) return val;
  return key;
}

function formatMemberTxTime(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleString(lang === "ru" ? "ru-RU" : "zh-CN", {
      timeZone: "Europe/Moscow",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch (e) {
    return String(iso).slice(0, 16).replace("T", " ");
  }
}

function mapMemberError(code, extra) {
  switch (code) {
    case "INVALID_INPUT": return mt("memErrInvalidInput");
    case "INVALID_CREDENTIALS": return mt("memErrInvalidCredentials");
    case "NOT_FOUND": return mt("memErrNotFound");
    case "DUPLICATE_PHONE": return mt("memErrDuplicatePhone");
    case "FROZEN":
    case "MEMBER_FROZEN": return mt("memErrFrozen");
    case "LOCKED": return mt("memErrLocked", Math.ceil(Number(extra?.retry_after || 60) / 60));
    case "FIRST_LOGIN_WINDOW_CLOSED": return mt("memErrWindowClosed");
    case "WRONG_PASSWORD": return mt("memErrWrongPwd");
    case "WRONG_OLD_PASSWORD": return mt("memErrWrongOldPwd");
    case "PASSWORD_LENGTH": return mt("memErrPwdLen");
    case "PASSWORD_SAME_AS_DEFAULT": return mt("memErrPwdSameDefault");
    case "UNAUTHORIZED":
    case "MEMBER_UNAUTHORIZED": return mt("memErrUnauthorized");
    case "MUST_CHANGE_PASSWORD":
    case "MEMBER_MUST_CHANGE_PASSWORD": return mt("memErrMustChangePwd");
    case "ONLINE_PAY_NOT_ENABLED": return mt("memErrOnlinePayOff");
    case "INSUFFICIENT_BALANCE": return mt("memErrInsufficientBal", extra?.balance ?? "", extra?.required ?? "");
    case "REQUEST_EXPIRED": return mt("memErrReqExpired");
    case "REQUEST_ALREADY_RESOLVED": return mt("memErrReqResolved");
    case "TEST_ORDER_NO_MEMBER_BALANCE": return mt("memErrTestNoBalance");
    default: return mt("errGeneric");
  }
}

function syncMemberNavUi() {
  const txtEl = document.getElementById("memberNavText");
  const dotEl = document.getElementById("memberPendingDot");
  const isLoggedIn = !!(memberToken && memberState && memberState.member);
  if (txtEl) {
    if (isLoggedIn && !memberState.must_change_password) {
      const bal = Math.round(Number(memberState.member.balance || 0));
      txtEl.textContent = `${bal} ₽`;
    } else {
      txtEl.textContent = mt("memNav");
    }
  }
  if (dotEl) {
    const hasPending = !!(memberState && memberState.pending_request);
    dotEl.style.display = hasPending ? "inline-block" : "none";
  }
}

function stopMemberPolling() {
  if (memberPollTimer) {
    clearInterval(memberPollTimer);
    memberPollTimer = null;
  }
}

function startMemberPolling() {
  stopMemberPolling();
  if (!memberToken) return;
  memberPollTimer = setInterval(() => {
    if (document.hidden) return;
    const modal = document.getElementById("memberPortalModal");
    if (!modal || !modal.classList.contains("open")) {
      stopMemberPolling();
      return;
    }
    if (memberState && memberState.must_change_password) return;
    // 3 秒轮询走超轻量心跳（不查流水明细，仅 ~250B）；仅当数据库 latest_tx_id 变大时才自动增量拉取新流水
    refreshMemberDashboard({ silent: true, includeTx: false });
  }, 3000);
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && memberToken) {
    const modal = document.getElementById("memberPortalModal");
    if (modal && modal.classList.contains("open") && !(memberState && memberState.must_change_password)) {
      refreshMemberDashboard({ silent: true, includeTx: false });
    }
  }
});

function openMemberPortalModal() {
  const modal = document.getElementById("memberPortalModal");
  if (!modal) return;
  showMemberChangePwdPanel = false;
  showMemberConfirmTogglePanel = false;
  modal.classList.add("open");
  // 先 0ms 渲染手机本地缓存的余额和流水，再后台增量同步（只拉新增记录）
  renderMemberPortal();
  if (memberToken) {
    refreshMemberDashboard({ silent: !!(memberState && memberState.member), includeTx: true });
    startMemberPolling();
  }
}

function closeMemberPortalModal() {
  stopMemberPolling();
  const modal = document.getElementById("memberPortalModal");
  if (modal) modal.classList.remove("open");
  if (typeof renderCheckoutSummary === "function" &&
      document.getElementById("cartModal")?.classList.contains("open") &&
      document.getElementById("checkoutFormBox")?.style.display !== "none") {
    renderCheckoutSummary();
  }
}

function ensureMemberBalanceFreshForCheckout() {
  if (!memberToken || (memberState && memberState.must_change_password)) return;
  const lastSync = Number(memberState?.synced_at || 0);
  if (memberState && memberState.member && (Date.now() - lastSync) < MEMBER_CHECKOUT_STALE_MS) {
    return; // 30 秒内已同步过，0 请求直接复用本地缓存
  }
  refreshMemberDashboard({ silent: true, includeTx: false });
}

async function refreshMemberDashboard(opts = false) {
  // 兼容旧调用 refreshMemberDashboard(true/false) 与对象参数 { silent, includeTx, forceFull }
  const options = (typeof opts === "object" && opts !== null)
    ? opts
    : { silent: !!opts, includeTx: true, forceFull: false };
  const silent = !!options.silent;
  const includeTx = options.includeTx !== false;
  const forceFull = !!options.forceFull;

  if (!memberToken) {
    memberState = null;
    syncMemberNavUi();
    if (!silent) renderMemberPortal();
    return;
  }
  if (memberSyncInFlight) return;
  memberSyncInFlight = true;

  const localLastTxId = (!forceFull && memberState && Array.isArray(memberState.transactions) && memberState.transactions.length > 0)
    ? Number(memberState.last_tx_id || 0)
    : 0;
  let needFollowupDelta = false;

  try {
    const res = await fetch(`${SUPABASE_URL}/rpc/member_get_dashboard`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_token: memberToken,
        p_tx_limit: 60,
        p_since_tx_id: includeTx ? localLastTxId : 0,
        p_include_tx: includeTx
      })
    });
    if (res.status === 404) {
      if (!silent) renderMemberPortal(mt("memSqlNotReady"));
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) {
      if (data && data.error === "UNAUTHORIZED") {
        clearMemberLocalSession();
      }
      syncMemberNavUi();
      if (!silent) renderMemberPortal(data?.error === "UNAUTHORIZED" ? mt("memErrUnauthorized") : "");
      return;
    }

    if (data.must_change_password) {
      memberState = {
        must_change_password: true,
        member: data.member || null,
        pending_request: null,
        transactions: [],
        last_tx_id: 0,
        synced_at: Date.now()
      };
      saveMemberCacheToPhone();
    } else {
      const serverLatestTxId = Number(data.latest_tx_id || 0);
      const prevTxs = Array.isArray(memberState?.transactions) ? memberState.transactions : [];
      const prevLastId = Number(memberState?.last_tx_id || 0);

      let mergedTxs = prevTxs;
      let nextLastId = prevLastId;

      if (includeTx) {
        mergedTxs = mergeMemberTransactions(prevTxs, data.transactions, !!data.is_delta);
        const maxInMerged = mergedTxs.reduce((m, tx) => Math.max(m, Number(tx?.id || 0)), 0);
        nextLastId = Math.max(prevLastId, serverLatestTxId, maxInMerged);
      } else if (serverLatestTxId > prevLastId) {
        // 心跳检测到数据库产生了新流水（如前台刚扣款或充值），紧接着只拉取增量那 1~2 条
        needFollowupDelta = true;
      }

      const prevCoupons = Array.isArray(memberState?.coupons) ? memberState.coupons : [];
      const prevCouponsVer = String(memberState?.coupons_version || "");
      const serverCouponsVer = data.coupons_version !== undefined ? String(data.coupons_version || "") : prevCouponsVer;
      const serverCouponCount = data.coupon_count !== undefined ? Number(data.coupon_count || 0) : Number(memberState?.coupon_count || 0);
      const couponsVersionChanged = Boolean(serverCouponsVer && serverCouponsVer !== prevCouponsVer);

      memberState = {
        must_change_password: false,
        member: data.member || memberState?.member || null,
        pending_request: data.pending_request || null,
        transactions: mergedTxs,
        coupons: prevCoupons,
        coupon_count: serverCouponCount,
        coupons_version: serverCouponsVer,
        last_tx_id: nextLastId,
        synced_at: Date.now()
      };
      saveMemberCacheToPhone();

      if ((couponsVersionChanged || (memberPortalTab === "coupons" && !prevCoupons.length)) && memberToken) {
        setTimeout(() => refreshMemberCoupons(true), 60);
      }
    }

    syncMemberNavUi();
    const modal = document.getElementById("memberPortalModal");
    if (modal && modal.classList.contains("open")) {
      renderMemberPortal();
    }
    if (typeof renderCheckoutSummary === "function" &&
        document.getElementById("cartModal")?.classList.contains("open") &&
        document.getElementById("checkoutFormBox")?.style.display !== "none") {
      renderCheckoutSummary();
    }
  } catch (e) {
    if (!silent) renderMemberPortal(mt("netErr"));
  } finally {
    memberSyncInFlight = false;
  }

  if (needFollowupDelta && memberToken) {
    await refreshMemberDashboard({ silent: true, includeTx: true });
  }
}

async function submitMemberLogin() {
  const phoneEl = document.getElementById("memLoginPhone");
  const pwdEl = document.getElementById("memLoginPwd");
  const errEl = document.getElementById("memLoginErr");
  const btn = document.getElementById("btnMemLoginSubmit");
  const phone = (phoneEl?.value || "").trim();
  const pwd = (pwdEl?.value || "").trim();
  if (errEl) errEl.textContent = "";
  if (!phone || !pwd) {
    if (errEl) errEl.textContent = mt("memErrInvalidInput");
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = mt("sending"); }
  try {
    const res = await fetch(`${SUPABASE_URL}/rpc/member_login`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_phone: phone, p_password: pwd })
    });
    if (res.status === 404) {
      if (errEl) errEl.textContent = mt("memSqlNotReady");
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) {
      if (errEl) errEl.textContent = mapMemberError(data?.error, data);
      return;
    }
    memberToken = data.token || "";
    localStorage.setItem(MEMBER_TOKEN_KEY, memberToken);
    if (phone) localStorage.setItem("customer_phone", phone);
    memberState = {
      must_change_password: !!data.must_change_password,
      member: data.member || null,
      pending_request: null,
      transactions: [],
      last_tx_id: 0,
      synced_at: Date.now()
    };
    saveMemberCacheToPhone();
    syncMemberNavUi();
    if (data.must_change_password) {
      renderMemberPortal();
    } else {
      await refreshMemberDashboard({ silent: false, includeTx: true, forceFull: true });
      startMemberPolling();
    }
  } catch (e) {
    if (errEl) errEl.textContent = mt("netErr");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = mt("memLoginBtn"); }
  }
}

async function submitMemberChangePassword(isForced) {
  const oldPwd = isForced ? "" : (document.getElementById("memOldPwd")?.value || "").trim();
  const newPwd = (document.getElementById("memNewPwd")?.value || "").trim();
  const confirmPwd = (document.getElementById("memConfirmPwd")?.value || "").trim();
  const errEl = document.getElementById("memPwdErr");
  const btn = document.getElementById("btnMemPwdSubmit");
  if (errEl) errEl.textContent = "";

  if (!isForced && !oldPwd) {
    if (errEl) errEl.textContent = mt("memErrOldPwdReq");
    return;
  }
  if (newPwd.length < 6 || newPwd.length > 32) {
    if (errEl) errEl.textContent = mt("memErrPwdLen");
    return;
  }
  if (newPwd !== confirmPwd) {
    if (errEl) errEl.textContent = mt("memErrPwdMismatch");
    return;
  }

  if (btn) { btn.disabled = true; btn.textContent = mt("sending"); }
  try {
    const res = await fetch(`${SUPABASE_URL}/rpc/member_change_password`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_token: memberToken,
        p_new_password: newPwd,
        p_old_password: oldPwd
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) {
      if (errEl) errEl.textContent = mapMemberError(data?.error, data);
      return;
    }
    showMemberChangePwdPanel = false;
    showCustomerToast(mt("memPwdChangedOk"), "success");
    await refreshMemberDashboard(false);
    startMemberPolling();
  } catch (e) {
    if (errEl) errEl.textContent = mt("netErr");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = mt("memSavePwdBtn"); }
  }
}

async function respondMemberDeductRequest(reqId, action) {
  if (memberPendingActionBusy) return;
  memberPendingActionBusy = true;
  const confirmBtn = document.getElementById("btnMemConfirmDeduct");
  const rejectBtn = document.getElementById("btnMemRejectDeduct");
  if (confirmBtn) confirmBtn.disabled = true;
  if (rejectBtn) rejectBtn.disabled = true;
  try {
    const res = await fetch(`${SUPABASE_URL}/rpc/member_respond_deduct_request`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_token: memberToken,
        p_request_id: reqId,
        p_action: action
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) {
      showCustomerToast(mapMemberError(data?.error, data), "error", 3200);
    } else if (action === "confirm") {
      showCustomerToast(mt("memDeductConfirmedMsg", data.amount, data.balance_after), "success", 3200);
    } else {
      showCustomerToast(mt("memDeductRejectedMsg"), "info");
    }
    await refreshMemberDashboard(false);
  } catch (e) {
    showCustomerToast(mt("netErr"), "error");
  } finally {
    memberPendingActionBusy = false;
  }
}

function openMemberConfirmToggle(targetRequire) {
  pendingToggleTargetConfirm = !!targetRequire;
  showMemberConfirmTogglePanel = true;
  showMemberChangePwdPanel = false;
  renderMemberPortal();
}

async function submitMemberToggleConfirm() {
  const pwd = (document.getElementById("memToggleConfirmPwd")?.value || "").trim();
  const errEl = document.getElementById("memToggleConfirmErr");
  const btn = document.getElementById("btnMemToggleConfirmSubmit");
  if (errEl) errEl.textContent = "";
  if (!pwd) {
    if (errEl) errEl.textContent = mt("memErrWrongPwd");
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`${SUPABASE_URL}/rpc/member_toggle_frontdesk_confirm`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_token: memberToken,
        p_password: pwd,
        p_require_confirm: pendingToggleTargetConfirm
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) {
      if (errEl) errEl.textContent = mapMemberError(data?.error, data);
      return;
    }
    showMemberConfirmTogglePanel = false;
    await refreshMemberDashboard(false);
  } catch (e) {
    if (errEl) errEl.textContent = mt("netErr");
  } finally {
    if (btn) btn.disabled = false;
  }
}

function setMemberTxFilter(filter) {
  memberTxFilter = filter;
  renderMemberPortal();
}

function setMemberPortalTab(tab) {
  memberPortalTab = tab === "coupons" ? "coupons" : "tx";
  renderMemberPortal();
  if (memberPortalTab === "coupons" && memberToken && memberState && !memberState.must_change_password) {
    refreshMemberCoupons(false);
  }
}

function setMemberCouponFilter(filter) {
  memberCouponFilter = filter;
  renderMemberPortal();
}

function formatCouponShortDate(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString(lang === "ru" ? "ru-RU" : "zh-CN", {
      timeZone: "Europe/Moscow",
      month: "2-digit",
      day: "2-digit"
    });
  } catch (e) {
    return String(iso).slice(5, 10);
  }
}

function computeCouponEffectiveStatus(c) {
  if (!c) return "expired";
  if (c.effective_status) return c.effective_status;
  if (c.status === "used" || c.used_at) return "used";
  const now = Date.now();
  if (c.expires_at && new Date(c.expires_at).getTime() < now) return "expired";
  if (c.valid_from && new Date(c.valid_from).getTime() > now) return "pending";
  return "available";
}

async function refreshMemberCoupons(force = false) {
  if (!memberToken || !memberState || memberState.must_change_password) return;
  if (memberCouponsLoading) return;
  if (!force && Array.isArray(memberState.coupons) && memberState.coupons.length > 0 && memberState.coupons_version) {
    return;
  }
  memberCouponsLoading = true;
  try {
    const res = await fetch(`${SUPABASE_URL}/rpc/member_get_coupons`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_token: memberToken })
    });
    if (!res.ok) return;
    const data = await res.json().catch(() => ({}));
    if (data && data.ok && Array.isArray(data.coupons)) {
      memberState.coupons = data.coupons;
      memberState.coupon_count = data.coupons.filter(c => {
        const st = computeCouponEffectiveStatus(c);
        return st === "available" || st === "pending";
      }).length;
      saveMemberCacheToPhone();
      const modal = document.getElementById("memberPortalModal");
      if (modal && modal.classList.contains("open")) renderMemberPortal();
      if (typeof renderCheckoutMemberCouponsPicker === "function") renderCheckoutMemberCouponsPicker();
    }
  } catch (e) {
  } finally {
    memberCouponsLoading = false;
  }
}

async function bindMemberCoupon() {
  const inp = document.getElementById("memBindCouponInput");
  const errEl = document.getElementById("memBindCouponErr");
  const btn = document.getElementById("btnMemBindCoupon");
  const code = (inp?.value || "").trim().toUpperCase();
  if (errEl) errEl.textContent = "";
  if (!code) {
    if (errEl) errEl.textContent = typeof I18N !== "undefined" ? I18N[lang].couponErrEmpty : "请输入券码";
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`${SUPABASE_URL}/rpc/member_bind_coupon`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_token: memberToken, p_code: code })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) {
      const errCode = data?.error || "";
      if (errEl) {
        errEl.textContent = errCode === "COUPON_BOUND_OTHER"
          ? mt("memCouponBoundOther")
          : (typeof mapCouponError === "function" ? mapCouponError(errCode) : mt("errGeneric"));
      }
      return;
    }
    if (inp) inp.value = "";
    showCustomerToast(mt("memCouponBindOk"), "success");
    await refreshMemberCoupons(true);
  } catch (e) {
    if (errEl) errEl.textContent = mt("netErr");
  } finally {
    if (btn) btn.disabled = false;
  }
}

function toggleMemberCouponQr(code) {
  expandedCouponQrCode = expandedCouponQrCode === code ? "" : code;
  renderMemberPortal();
  if (expandedCouponQrCode && typeof qrcode !== "undefined") {
    const slot = document.getElementById(`memCouponQr_${expandedCouponQrCode}`);
    if (slot) {
      try {
        const qr = qrcode(0, "M");
        qr.addData(expandedCouponQrCode);
        qr.make();
        slot.innerHTML = qr.createSvgTag(3, 4);
      } catch (e) {}
    }
  }
}

async function useMemberCouponInCheckout(code) {
  if (!code) return;
  closeMemberPortalModal();
  const hasItems = typeof cart !== "undefined" && Object.values(cart).some(e => e && e.qty > 0);
  if (hasItems && typeof openCheckoutModal === "function") {
    openCheckoutModal();
    const wrap = document.getElementById("couponInputWrap");
    if (wrap) wrap.style.display = "block";
    const inp = document.getElementById("couponCodeInput");
    if (inp) {
      inp.readOnly = false;
      inp.value = code;
    }
    if (typeof appliedCoupon !== "undefined" && appliedCoupon) {
      if (typeof clearCheckoutCoupon === "function") clearCheckoutCoupon();
      if (inp) inp.value = code;
    }
    if (typeof toggleCheckoutCoupon === "function") {
      await toggleCheckoutCoupon();
    }
    showCustomerToast(mt("memCouponAppliedToast", code), "success");
  } else {
    try {
      await navigator.clipboard.writeText(code);
    } catch (e) {}
    showCustomerToast(mt("memCouponAppliedToast", code), "info");
  }
}

function renderCheckoutMemberCouponsPicker() {
  const slot = document.getElementById("checkoutMemberCouponsSlot");
  if (!slot) return;
  if (!memberToken || !memberState || memberState.must_change_password) {
    slot.innerHTML = "";
    return;
  }
  const coupons = Array.isArray(memberState.coupons) ? memberState.coupons : [];
  const avail = coupons.filter(c => computeCouponEffectiveStatus(c) === "available");
  if (!avail.length) {
    slot.innerHTML = "";
    return;
  }
  slot.innerHTML = `
    <div class="checkout-mem-coupons">
      <div class="checkout-mem-coupons-title">${UI_ICO.ticket} ${mt("memCheckoutCouponsTitle")}</div>
      <div class="checkout-mem-coupons-list">
        ${avail.map(c => {
          const name = lang === "zh" ? (c.prize_name_zh || c.prize_name_ru || c.code) : (c.prize_name_ru || c.prize_name_zh || c.code);
          const isSelected = typeof appliedCoupon !== "undefined" && appliedCoupon && appliedCoupon.code === c.code;
          return `
            <button type="button" class="checkout-mem-coupon-pill ${isSelected ? "selected" : ""}" onclick="pickMemberCouponInCheckout('${escHtml(c.code)}')">
              <span class="cmcp-name">${escHtml(name)}</span>
              <span class="cmcp-act">${isSelected ? "✓" : mt("memCheckoutCouponUse")}</span>
            </button>
          `;
        }).join("")}
      </div>
    </div>
  `;
}

async function pickMemberCouponInCheckout(code) {
  const inp = document.getElementById("couponCodeInput");
  if (typeof appliedCoupon !== "undefined" && appliedCoupon) {
    if (appliedCoupon.code === code) {
      if (typeof clearCheckoutCoupon === "function") clearCheckoutCoupon();
      return;
    }
    if (typeof clearCheckoutCoupon === "function") clearCheckoutCoupon();
  }
  if (inp) {
    inp.readOnly = false;
    inp.value = code;
  }
  if (typeof toggleCheckoutCoupon === "function") {
    await toggleCheckoutCoupon();
  }
}

async function memberLogout() {
  const tok = memberToken;
  clearMemberLocalSession();
  syncMemberNavUi();
  renderMemberPortal();
  if (tok) {
    fetch(`${SUPABASE_URL}/rpc/member_logout`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_token: tok })
    }).catch(() => {});
  }
}

function renderMemberPortal(bannerErr = "") {
  const titleEl = document.getElementById("memberPortalTitle");
  const bodyEl = document.getElementById("memberPortalBody");
  const refreshBtn = document.getElementById("btnRefreshMemberPortal");
  const closeBtn = document.getElementById("btnCloseMemberPortal");
  if (!bodyEl) return;

  if (titleEl) titleEl.innerHTML = mt("memModalTitle");
  if (refreshBtn) {
    refreshBtn.innerHTML = mt("refreshBtn");
    refreshBtn.style.display = (memberToken && memberState && !memberState.must_change_password) ? "inline-flex" : "none";
  }
  if (closeBtn) closeBtn.textContent = mt("closeBtn");

  // 视图 1：未登录
  if (!memberToken || !memberState || !memberState.member) {
    const savedPhone = localStorage.getItem("customer_phone") || "";
    bodyEl.innerHTML = `
      <div class="mem-card">
        <div class="mem-hint-banner">${mt("memLoginIntro")}</div>
        <div class="field" style="margin-top:10px;">
          <label>${mt("memPhoneLabel")}</label>
          <input type="tel" id="memLoginPhone" value="${escHtml(savedPhone)}" placeholder="${escHtml(mt("phPhone"))}" inputmode="tel" />
        </div>
        <div class="field" style="margin-top:10px;">
          <label>${mt("memPwdLabel")}</label>
          <input type="password" id="memLoginPwd" placeholder="${escHtml(mt("memPwdPh"))}" onkeydown="if(event.key==='Enter') submitMemberLogin()" />
        </div>
        <div id="memLoginErr" class="mem-err-text">${escHtml(bannerErr)}</div>
        <button type="button" class="btn-primary" id="btnMemLoginSubmit" style="width:100%;margin-top:10px;" onclick="submitMemberLogin()">${mt("memLoginBtn")}</button>
      </div>
    `;
    return;
  }

  const m = memberState.member;

  // 视图 2：首登强制改密（未改密前禁止访问余额、流水与任何设置）
  if (memberState.must_change_password) {
    bodyEl.innerHTML = `
      <div class="mem-card mem-card-warn">
        <div style="font-weight:800;font-size:15px;color:#9A3412;margin-bottom:6px;">${mt("memForcePwdTitle")}</div>
        <div style="font-size:12.5px;color:#7C2D12;line-height:1.5;margin-bottom:10px;">${mt("memForcePwdDesc", escHtml(m.name || ""))}</div>
        <div class="field" style="margin-top:8px;">
          <label>${mt("memNewPwdLabel")}</label>
          <input type="password" id="memNewPwd" placeholder="${escHtml(mt("memNewPwdPh"))}" autocomplete="new-password" />
        </div>
        <div class="field" style="margin-top:8px;">
          <label>${mt("memConfirmPwdLabel")}</label>
          <input type="password" id="memConfirmPwd" placeholder="${escHtml(mt("memConfirmPwdPh"))}" autocomplete="new-password" onkeydown="if(event.key==='Enter') submitMemberChangePassword(true)" />
        </div>
        <div id="memPwdErr" class="mem-err-text"></div>
        <div style="display:flex;gap:8px;margin-top:12px;">
          <button type="button" class="btn-secondary" style="flex:1;" onclick="memberLogout()">${mt("memLogoutBtn")}</button>
          <button type="button" class="btn-primary" id="btnMemPwdSubmit" style="flex:2;" onclick="submitMemberChangePassword(true)">${mt("memSavePwdBtn")}</button>
        </div>
      </div>
    `;
    return;
  }

  // 视图 3：正式会员中心
  const bal = Number(m.balance || 0);
  const disc = Number(m.discount_rate || 100);
  const discText = disc < 100 ? (lang === "ru" ? `-${100 - disc}%` : `${(disc / 10).toFixed(disc % 10 === 0 ? 0 : 1)}折`) : "";
  const pending = memberState.pending_request || null;
  const allTxs = Array.isArray(memberState.transactions) ? memberState.transactions : [];

  const filteredTxs = allTxs.filter(tx => {
    if (memberTxFilter === "consume") return tx.tx_type === "consume";
    if (memberTxFilter === "recharge") return tx.tx_type === "recharge" || tx.tx_type === "refund";
    return true;
  });

  const pendingHtml = pending ? `
    <div class="mem-pending-card">
      <div class="mem-pending-badge">${mt("memPendingTitle")}</div>
      <div class="mem-pending-amt">-${Number(pending.amount || 0)} ₽</div>
      <div class="mem-pending-meta">
        ${escHtml(pending.note || mt("memPendingDefaultNote"))}
        ${pending.order_no ? ` · #${escHtml(pending.order_no)}` : ""}
      </div>
      <div class="mem-pending-bal">${mt("memAfterDeductBal", Math.max(0, bal - Number(pending.amount || 0)))}</div>
      <div class="mem-pending-actions">
        <button type="button" class="mem-btn-reject" id="btnMemRejectDeduct" onclick="respondMemberDeductRequest('${escHtml(pending.id)}', 'reject')">${mt("memRejectBtn")}</button>
        <button type="button" class="mem-btn-confirm" id="btnMemConfirmDeduct" onclick="respondMemberDeductRequest('${escHtml(pending.id)}', 'confirm')">${mt("memConfirmBtn")}</button>
      </div>
    </div>
  ` : "";

  const toggleConfirmPanelHtml = showMemberConfirmTogglePanel ? `
    <div class="mem-subpanel">
      <div style="font-weight:700;font-size:13px;color:#2C1E14;margin-bottom:6px;">
        ${pendingToggleTargetConfirm ? mt("memEnableConfirmPrompt") : mt("memDisableConfirmPrompt")}
      </div>
      <input type="password" id="memToggleConfirmPwd" placeholder="${escHtml(mt("memEnterCurPwdPh"))}" style="width:100%;padding:8px 10px;border:1px solid #D1D5DB;border-radius:8px;font-size:14px;" onkeydown="if(event.key==='Enter') submitMemberToggleConfirm()" />
      <div id="memToggleConfirmErr" class="mem-err-text"></div>
      <div style="display:flex;gap:8px;margin-top:8px;">
        <button type="button" class="btn-mini" style="flex:1;" onclick="showMemberConfirmTogglePanel=false;renderMemberPortal()">${mt("spiceCancel")}</button>
        <button type="button" class="btn-primary" id="btnMemToggleConfirmSubmit" style="flex:2;padding:8px 12px;font-size:13px;" onclick="submitMemberToggleConfirm()">${mt("memConfirmActionBtn")}</button>
      </div>
    </div>
  ` : "";

  const changePwdPanelHtml = showMemberChangePwdPanel ? `
    <div class="mem-subpanel">
      <div style="font-weight:700;font-size:13px;color:#2C1E14;margin-bottom:6px;">${mt("memChangePwdTitle")}</div>
      <div style="display:flex;flex-direction:column;gap:7px;">
        <input type="password" id="memOldPwd" placeholder="${escHtml(mt("memOldPwdPh"))}" style="width:100%;padding:8px 10px;border:1px solid #D1D5DB;border-radius:8px;font-size:13.5px;" />
        <input type="password" id="memNewPwd" placeholder="${escHtml(mt("memNewPwdPh"))}" style="width:100%;padding:8px 10px;border:1px solid #D1D5DB;border-radius:8px;font-size:13.5px;" />
        <input type="password" id="memConfirmPwd" placeholder="${escHtml(mt("memConfirmPwdPh"))}" style="width:100%;padding:8px 10px;border:1px solid #D1D5DB;border-radius:8px;font-size:13.5px;" onkeydown="if(event.key==='Enter') submitMemberChangePassword(false)" />
      </div>
      <div id="memPwdErr" class="mem-err-text"></div>
      <div style="display:flex;gap:8px;margin-top:8px;">
        <button type="button" class="btn-mini" style="flex:1;" onclick="showMemberChangePwdPanel=false;renderMemberPortal()">${mt("spiceCancel")}</button>
        <button type="button" class="btn-primary" id="btnMemPwdSubmit" style="flex:2;padding:8px 12px;font-size:13px;" onclick="submitMemberChangePassword(false)">${mt("memSavePwdBtn")}</button>
      </div>
    </div>
  ` : "";

  const txListHtml = filteredTxs.length === 0
    ? `<div class="mem-tx-empty">${mt("memTxEmpty")}</div>`
    : filteredTxs.map(tx => {
        const isConsume = tx.tx_type === "consume";
        const isRecharge = tx.tx_type === "recharge";
        const isRefund = tx.tx_type === "refund";
        const amt = Number(tx.amount || 0);
        const gift = Number(tx.gift_amount || 0);
        const sign = isConsume ? "-" : "+";
        const typeText = isConsume
          ? mt("memTxTypeConsume")
          : (isRecharge ? mt("memTxTypeRecharge") : (isRefund ? mt("memTxTypeRefund") : mt("memTxTypeAdjust")));
        const typeCls = isConsume ? "consume" : (isRecharge ? "recharge" : "other");
        const metaParts = [];
        if (tx.order_no) metaParts.push(`#${tx.order_no}`);
        if (tx.note) metaParts.push(tx.note);
        if (!tx.note && tx.payment_method) metaParts.push(tx.payment_method);
        return `
          <div class="mem-tx-row ${tx.is_owner_override ? "owner-override" : ""}">
            <div class="mem-tx-left">
              <div class="mem-tx-top">
                <span class="mem-tx-tag ${typeCls}">${typeText}</span>
                ${tx.is_owner_override ? `<span class="mem-tx-tag override">${mt("memTxOwnerOverride")}</span>` : ""}
                <span class="mem-tx-time">${escHtml(formatMemberTxTime(tx.created_at))}</span>
              </div>
              ${metaParts.length ? `<div class="mem-tx-note">${escHtml(metaParts.join(" · "))}</div>` : ""}
            </div>
            <div class="mem-tx-right">
              <div class="mem-tx-amt ${isConsume ? "neg" : "pos"}">${sign}${amt} ₽</div>
              ${gift > 0 ? `<div class="mem-tx-gift">+${mt("memTxGiftTag", gift)}</div>` : ""}
              <div class="mem-tx-bal">${mt("memTxBalAfter", Number(tx.balance_after || 0))}</div>
            </div>
          </div>
        `;
      }).join("");

  bodyEl.innerHTML = `
    ${bannerErr ? `<div class="mem-err-text" style="margin-bottom:8px;">${escHtml(bannerErr)}</div>` : ""}
    ${pendingHtml}

    <div class="mem-balance-hero">
      <div class="mem-balance-top">
        <div>
          <div class="mem-user-name">${escHtml(m.name || "")} ${discText ? `<span class="mem-disc-pill">${escHtml(discText)}</span>` : ""}</div>
          <div class="mem-user-phone">${escHtml(m.phone || "")} · ${escHtml(m.member_no || "")}</div>
        </div>
        <button type="button" class="mem-logout-link" onclick="memberLogout()">${mt("memLogoutBtn")}</button>
      </div>
      <div class="mem-balance-num">${bal} <span>₽</span></div>
      <div class="mem-balance-stats">
        <span>${mt("memStatRecharged")}: <b>${Number(m.total_recharged || 0)} ₽</b></span>
        ${Number(m.total_gifted || 0) > 0 ? `<span>${mt("memStatGifted")}: <b>${Number(m.total_gifted || 0)} ₽</b></span>` : ""}
        <span>${mt("memStatSpent")}: <b>${Number(m.total_spent || 0)} ₽</b></span>
      </div>
    </div>

    <div class="mem-status-grid">
      <div class="mem-status-item">
        <div class="mem-status-label">${mt("memOnlinePayLabel")}</div>
        <div class="mem-status-val ${m.online_pay_enabled ? "on" : "off"}">
          ${m.online_pay_enabled ? mt("memOnlinePayOn") : mt("memOnlinePayOff")}
        </div>
      </div>
      <div class="mem-status-item">
        <div class="mem-status-label">${mt("memConfirmModeLabel")}</div>
        <div class="mem-status-val ${m.require_frontdesk_confirm ? "on" : "warn"}">
          ${m.require_frontdesk_confirm ? mt("memConfirmOn") : mt("memConfirmOff")}
        </div>
      </div>
    </div>

    <div class="mem-quick-actions">
      <button type="button" class="btn-mini" onclick="openMemberConfirmToggle(${!m.require_frontdesk_confirm})">
        ${m.require_frontdesk_confirm ? mt("memBtnTurnOffConfirm") : mt("memBtnTurnOnConfirm")}
      </button>
      <button type="button" class="btn-mini" onclick="showMemberChangePwdPanel=!showMemberChangePwdPanel;showMemberConfirmTogglePanel=false;renderMemberPortal()">
        ${mt("memBtnChangePwd")}
      </button>
    </div>

    ${toggleConfirmPanelHtml}
    ${changePwdPanelHtml}

    <div class="mem-portal-main-tabs">
      <button type="button" class="mem-main-tab ${memberPortalTab === "tx" ? "active" : ""}" onclick="setMemberPortalTab('tx')">${UI_ICO.file} ${mt("memTabTx")}</button>
      <button type="button" class="mem-main-tab ${memberPortalTab === "coupons" ? "active" : ""}" onclick="setMemberPortalTab('coupons')">
        ${UI_ICO.ticket} ${mt("memTabCoupons")}
        ${Number(memberState.coupon_count || 0) > 0 ? `<span class="mem-tab-badge">${Number(memberState.coupon_count)}</span>` : ""}
      </button>
    </div>

    ${memberPortalTab === "tx" ? `
      <div class="mem-tx-section">
        <div class="mem-tx-head">
          <span style="font-weight:800;font-size:14px;color:#2C1E14;">${mt("memTxSectionTitle")}</span>
          <div class="mem-tx-tabs">
            <button type="button" class="mem-tx-tab ${memberTxFilter === "all" ? "active" : ""}" onclick="setMemberTxFilter('all')">${mt("memTxTabAll")}</button>
            <button type="button" class="mem-tx-tab ${memberTxFilter === "consume" ? "active" : ""}" onclick="setMemberTxFilter('consume')">${mt("memTxTabConsume")}</button>
            <button type="button" class="mem-tx-tab ${memberTxFilter === "recharge" ? "active" : ""}" onclick="setMemberTxFilter('recharge')">${mt("memTxTabRecharge")}</button>
          </div>
        </div>
        <div class="mem-tx-list">${txListHtml}</div>
      </div>
    ` : buildMemberCouponsSectionHtml()}
  `;
}

function buildMemberCouponsSectionHtml() {
  const allCoupons = Array.isArray(memberState?.coupons) ? memberState.coupons : [];
  const filtered = allCoupons.filter(c => {
    const st = computeCouponEffectiveStatus(c);
    if (memberCouponFilter === "available") return st === "available";
    if (memberCouponFilter === "pending") return st === "pending";
    return st === "used" || st === "expired";
  });

  const listHtml = filtered.length === 0
    ? `<div class="mem-tx-empty">${mt("memCouponEmpty")}</div>`
    : filtered.map(c => {
        const st = computeCouponEffectiveStatus(c);
        const name = lang === "zh" ? (c.prize_name_zh || c.prize_name_ru || c.code) : (c.prize_name_ru || c.prize_name_zh || c.code);
        const stLabel = st === "available"
          ? mt("memCouponStatusAvail")
          : (st === "pending" ? mt("memCouponStatusPending") : (st === "used" ? mt("memCouponStatusUsed") : mt("memCouponStatusExpired")));
        const dateLine = st === "pending" && c.valid_from
          ? mt("memCouponValidFrom", formatCouponShortDate(c.valid_from))
          : (c.expires_at ? mt("memCouponExpires", formatCouponShortDate(c.expires_at)) : "");
        const isQrOpen = expandedCouponQrCode === c.code;
        return `
          <div class="mem-coupon-card ${st}">
            <div class="mem-coupon-top">
              <div class="mem-coupon-title">${UI_ICO.ticket} ${escHtml(name)}</div>
              <span class="mem-coupon-badge ${st}">${stLabel}</span>
            </div>
            <div class="mem-coupon-meta">
              <span class="mem-coupon-code">${escHtml(c.code)}</span>
              ${dateLine ? `<span>· ${escHtml(dateLine)}</span>` : ""}
            </div>
            ${st === "available" ? `
              <div class="mem-coupon-actions">
                <button type="button" class="btn-mini" onclick="toggleMemberCouponQr('${escHtml(c.code)}')">${UI_ICO.qr} ${mt("memCouponShowQr")}</button>
                <button type="button" class="btn-primary mem-coupon-use-btn" onclick="useMemberCouponInCheckout('${escHtml(c.code)}')">${mt("memCouponUseNow")}</button>
              </div>
            ` : (st === "pending" ? `
              <div class="mem-coupon-actions">
                <button type="button" class="btn-mini" onclick="toggleMemberCouponQr('${escHtml(c.code)}')">${UI_ICO.qr} ${mt("memCouponShowQr")}</button>
              </div>
            ` : "")}
            ${isQrOpen ? `<div class="mem-coupon-qr-box" id="memCouponQr_${escHtml(c.code)}"></div>` : ""}
          </div>
        `;
      }).join("");

  return `
    <div class="mem-tx-section">
      <div class="mem-tx-head">
        <div class="mem-tx-tabs" style="width:100%;">
          <button type="button" class="mem-tx-tab ${memberCouponFilter === "available" ? "active" : ""}" onclick="setMemberCouponFilter('available')">${mt("memCouponFilterAvail")}</button>
          <button type="button" class="mem-tx-tab ${memberCouponFilter === "pending" ? "active" : ""}" onclick="setMemberCouponFilter('pending')">${mt("memCouponFilterPending")}</button>
          <button type="button" class="mem-tx-tab ${memberCouponFilter === "used" ? "active" : ""}" onclick="setMemberCouponFilter('used')">${mt("memCouponFilterUsed")}</button>
        </div>
      </div>
      <div class="mem-coupon-bind-row">
        <input type="text" id="memBindCouponInput" maxlength="40" placeholder="${escHtml(mt("memCouponBindPh"))}" style="text-transform:uppercase;font-family:monospace;" onkeydown="if(event.key==='Enter') bindMemberCoupon()" />
        <button type="button" class="btn-mini" id="btnMemBindCoupon" onclick="bindMemberCoupon()">${mt("memCouponBindBtn")}</button>
      </div>
      <div id="memBindCouponErr" class="mem-err-text"></div>
      <div class="mem-coupon-list">${listHtml}</div>
    </div>
  `;
}

// ================= 第二期：结账页会员余额支付卡片 =================
function toggleCheckoutMemberBalance(checked) {
  useMemberBalanceCheckout = !!checked;
  if (typeof renderCheckoutSummary === "function") renderCheckoutSummary();
}

function renderCheckoutMemberBalanceBox(orderTotal) {
  const box = document.getElementById("checkoutMemberBalanceBox");
  if (!box) return;
  const total = Math.max(0, Number(orderTotal || 0));

  // 未登录会员：展示轻量入口
  if (!memberToken || !memberState || !memberState.member) {
    useMemberBalanceCheckout = false;
    box.style.display = "block";
    box.innerHTML = `
      <div class="checkout-mem-guest-row">
        <span>${mt("memCheckoutGuestHint")}</span>
        <button type="button" class="btn-mini" onclick="openMemberPortalModal()">${mt("memCheckoutLoginBtn")}</button>
      </div>
    `;
    return;
  }

  const m = memberState.member;
  const bal = Number(m.balance || 0);

  if (memberState.must_change_password) {
    useMemberBalanceCheckout = false;
    box.style.display = "block";
    box.innerHTML = `
      <div class="checkout-mem-card muted">
        <div class="checkout-mem-title">${mt("memCheckoutTitle")} · ${escHtml(m.name || "")}</div>
        <div class="checkout-mem-sub">${mt("memCheckoutNeedPwdChange")}</div>
        <button type="button" class="btn-mini" style="margin-top:6px;" onclick="openMemberPortalModal()">${mt("memCheckoutGoPortal")}</button>
      </div>
    `;
    return;
  }

  if (!m.online_pay_enabled) {
    useMemberBalanceCheckout = false;
    box.style.display = "block";
    box.innerHTML = `
      <div class="checkout-mem-card muted">
        <div class="checkout-mem-title">${mt("memCheckoutTitle")} · <b>${bal} ₽</b></div>
        <div class="checkout-mem-sub">${mt("memCheckoutOnlineOffHint")}</div>
      </div>
    `;
    return;
  }

  const isDebug = (typeof isDebugMode !== "undefined" && !!isDebugMode);
  const enough = bal >= total;
  if (!enough || isDebug) {
    useMemberBalanceCheckout = false;
  }

  box.style.display = "block";
  box.innerHTML = `
    <label class="checkout-mem-card ${useMemberBalanceCheckout ? "selected" : ""} ${(!enough || isDebug) ? "muted" : ""}">
      <div class="checkout-mem-check-row">
        <input type="checkbox" id="chkUseMemberBalance" ${useMemberBalanceCheckout ? "checked" : ""} ${(!enough || isDebug) ? "disabled" : ""} onchange="toggleCheckoutMemberBalance(this.checked)" />
        <div style="flex:1;">
          <div class="checkout-mem-title">${mt("memCheckoutPayOpt")} · <b style="color:#15803D;">${bal} ₽</b></div>
          <div class="checkout-mem-sub">
            ${isDebug
              ? mt("memErrTestNoBalance")
              : (enough
                ? (useMemberBalanceCheckout ? mt("memCheckoutAfterPay", bal - total) : mt("memCheckoutInstantPayHint"))
                : mt("memCheckoutNotEnough", Math.max(0, total - bal)))}
          </div>
        </div>
      </div>
    </label>
  `;
}

function getCheckoutMemberBalancePayState(orderTotal) {
  if (!useMemberBalanceCheckout || !memberToken || !memberState || !memberState.member) {
    return { enabled: false };
  }
  const m = memberState.member;
  const total = Math.max(0, Number(orderTotal || 0));
  if (memberState.must_change_password || !m.online_pay_enabled || Number(m.balance || 0) < total) {
    return { enabled: false };
  }
  return { enabled: true, token: memberToken, member: m };
}

function resetCheckoutMemberBalanceSelection() {
  useMemberBalanceCheckout = false;
}

// 启动时仅从手机本地缓存恢复导航栏余额显示（0 次 Supabase 请求）；
// 若手机本地还没有缓存但有 token（例如老版本升级过来），才做一次静默轻量恢复
if (memberToken) {
  if (memberState && memberState.member) {
    setTimeout(() => syncMemberNavUi(), 50);
  } else {
    setTimeout(() => refreshMemberDashboard({ silent: true, includeTx: false }), 400);
  }
}
