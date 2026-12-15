// ================= 顾客端会员个人账户 + 本地持久化增量同步 + 前台确认扣款 + 线上余额支付 =================
const MEMBER_TOKEN_KEY = "cod8_member_token";
const MEMBER_CACHE_KEY = "cod8_member_cache_v1";
const MEMBER_CACHE_MAX_TX = 120;
const MEMBER_CHECKOUT_STALE_MS = 30000;

let memberToken = localStorage.getItem(MEMBER_TOKEN_KEY) || "";
let memberState = null; // { must_change_password, member, pending_request, transactions, last_tx_id, coupons, coupon_count, coupons_version, synced_at }
let memberPortalTab = "tx"; // tx | coupons
let memberTxFilter = "consume"; // consume | recharge
let memberCouponFilter = "available"; // available | pending | used
let activeCouponQrCode = "";
let memberCouponsLoading = false;
let memberPollTimer = null;
let memberDeductCountdownTimer = null;
let activeDeductConfirmKey = "";
let memberSyncInFlight = false;
let memberPendingActionBusy = false;
let memberOnlinePayToggleBusy = false;
let useMemberBalanceCheckout = false;
let showMemberChangePwdPanel = false;
let showMemberConfirmTogglePanel = false;
let showMemberOnlinePayPanel = false;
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
    // 合并式序列化：保留 memberState 上的所有字段（如 v41 pending_recharge / pending_recharge_lottery），仅对需要裁剪/规范化的字段覆盖
    const payload = {
      ...memberState,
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
  const prevName = (memberState && memberState.member && memberState.member.name) ? String(memberState.member.name).trim() : "";
  memberToken = "";
  memberState = null;
  useMemberBalanceCheckout = false;
  localStorage.removeItem(MEMBER_TOKEN_KEY);
  localStorage.removeItem(MEMBER_CACHE_KEY);
  stopMemberPolling();
  closeMemberDeductConfirmModal();
  closeMemberRechargeNoticeModal();
  closeMemberCouponQrModal();
  const nickEl = document.getElementById("nickInput");
  if (nickEl && prevName && nickEl.value.trim() === prevName.slice(0, 20)) {
    nickEl.value = "";
  }
  if (typeof syncCheckoutIdentityUi === "function") {
    syncCheckoutIdentityUi();
  }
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
    case "LOCKED":
    case "TOO_MANY_ATTEMPTS": return mt("memErrLocked", Math.ceil(Number(extra?.retry_after || 60) / 60));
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

function isMemberLoggedIn() {
  return !!(memberToken && memberState && memberState.member);
}

function openAccountHubModal() {
  if (isMemberLoggedIn()) {
    openMemberPortalModal();
  } else if (typeof openOrdersModal === "function") {
    openOrdersModal();
  } else {
    openMemberPortalModal();
  }
}

function renderGuestMemberLoginBanner() {
  const box = document.getElementById("guestMemberLoginBanner");
  if (!box) return;
  if (isMemberLoggedIn()) {
    box.style.display = "none";
    box.innerHTML = "";
    return;
  }
  const userIco = `<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;
  box.style.display = "block";
  box.innerHTML = `
    <div class="guest-member-banner" onclick="closeOrdersModal();openMemberPortalModal();">
      <span class="guest-member-ico">${userIco}</span>
      <div class="guest-member-info">
        <div class="guest-member-title">${escHtml(mt("guestMemTitle"))}</div>
        <div class="guest-member-sub">${escHtml(mt("guestMemSub"))}</div>
      </div>
      <span class="guest-member-btn">${escHtml(mt("guestMemBtn"))}</span>
    </div>
  `;
}

function syncMemberNavUi() {
  const btnEl = document.getElementById("btnMemberNav");
  const txtEl = document.getElementById("memberNavText");
  const dotEl = document.getElementById("memberPendingDot");
  const isLoggedIn = isMemberLoggedIn();
  const memberName = isLoggedIn ? String(memberState.member.name || "").trim() : "";
  if (btnEl) {
    btnEl.classList.toggle("member-vip-pill", isLoggedIn);
    btnEl.classList.toggle("guest-icon-only", !isLoggedIn);
    const labelText = isLoggedIn
      ? (memberName ? `${mt("memNavGreetingPrefix")} ${memberName}` : mt("memNav"))
      : mt("ordersNav");
    btnEl.setAttribute("aria-label", labelText);
    btnEl.title = labelText;
  }
  if (txtEl) {
    if (isLoggedIn) {
      txtEl.style.display = "";
      txtEl.textContent = memberName
        ? `${mt("memNavGreetingPrefix")} ${memberName}`
        : mt("memNav");
    } else {
      txtEl.textContent = "";
      txtEl.style.display = "none";
    }
  }
  if (dotEl) {
    const hasPending = !!(memberState && memberState.pending_request);
    dotEl.style.display = hasPending ? "inline-block" : "none";
  }
  renderGuestMemberLoginBanner();
  if (typeof activeSuccessOrder !== "undefined" && activeSuccessOrder && !activeSuccessOrder.is_paid && typeof renderPaymentMethodBox === "function") {
    const succBox = document.getElementById("orderSuccessBox");
    if (succBox && succBox.style.display !== "none") {
      renderPaymentMethodBox(activeSuccessOrder.total_price || 0);
    }
  }
  syncMemberDeductConfirmModal();
  syncMemberRechargeNoticeModal();
  if (typeof syncCheckoutIdentityUi === "function") {
    syncCheckoutIdentityUi();
  }
}

function closeMemberRechargeNoticeModal() {
  const modal = document.getElementById("memberRechargeNoticeModal");
  if (modal) modal.classList.remove("open");
}

let activeRechargeNoticeKey = "";
let memberRechargeAckBusy = false;

function syncMemberRechargeNoticeModal() {
  const modal = document.getElementById("memberRechargeNoticeModal");
  const box = document.getElementById("memberRechargeNoticeBox");
  if (!modal || !box) return;

  // 若扣款确认弹窗正在显示，优先处理扣款确认，不重叠弹出
  const deductModal = document.getElementById("memberDeductConfirmModal");
  if (deductModal && deductModal.classList.contains("open")) return;

  const rec = (memberToken && memberState && !memberState.must_change_password)
    ? (memberState.pending_recharge || null)
    : null;

  if (!rec || !rec.id) {
    activeRechargeNoticeKey = "";
    closeMemberRechargeNoticeModal();
    return;
  }

  const amt = Number(rec.amount || 0);
  const gift = Number(rec.gift_amount || 0);
  const balAfter = Number(rec.balance_after || 0);
  const rechargeLotteryOn = (typeof lotteryRechargeEnabled === "undefined") ? true : Boolean(lotteryRechargeEnabled);
  const eligible = Boolean(rec.lottery_eligible) && rechargeLotteryOn;
  const nextKey = `${rec.id}|${lang}|${amt}|${gift}|${balAfter}|${eligible ? 1 : 0}`;
  if (modal.classList.contains("open") && activeRechargeNoticeKey === nextKey) {
    return;
  }

  const eyebrow = lang === "zh" ? "会员充值到账通知" : "Пополнение баланса";
  const sub = lang === "zh" ? "您的会员储值已成功到账" : "Средства зачислены на ваш счёт";
  const giftTxt = gift > 0 ? (lang === "zh" ? `含赠送 +${gift} ₽` : `Бонус +${gift} ₽`) : "";
  const pmLabel = lang === "zh" ? "充值方式" : "Способ";
  const noteLabel = lang === "zh" ? "备注" : "Примечание";
  const balLabel = lang === "zh" ? "到账后余额" : "Текущий баланс";
  const btnOnlyAck = lang === "zh" ? "我知道了" : "Понятно";
  const btnDrawTxt = lang === "zh" ? "确认并立即抽奖" : "Подтвердить и крутить";

  const sparkSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>`;
  const checkSvg = `<svg class="ui-ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

  box.innerHTML = `
    <div class="deduct-confirm-head">
      <div class="deduct-confirm-ico">${sparkSvg}</div>
      <div class="deduct-confirm-eyebrow">${escHtml(eyebrow)}</div>
      <div class="deduct-confirm-sub">${escHtml(sub)}</div>
    </div>

    <div class="deduct-confirm-amount-block">
      <div class="deduct-confirm-amount is-recharge">+${amt}<span> ₽</span></div>
      ${giftTxt ? `<div class="deduct-confirm-timer" style="color:#F5D06F;">${escHtml(giftTxt)}</div>` : ""}
    </div>

    <div class="deduct-confirm-details">
      ${rec.payment_method ? `
      <div class="deduct-detail-row">
        <span class="deduct-detail-label">${escHtml(pmLabel)}</span>
        <span class="deduct-detail-val">${escHtml(rec.payment_method)}</span>
      </div>` : ""}
      ${rec.note ? `
      <div class="deduct-detail-row">
        <span class="deduct-detail-label">${escHtml(noteLabel)}</span>
        <span class="deduct-detail-val">${escHtml(rec.note)}</span>
      </div>` : ""}
      <div class="deduct-detail-row highlight">
        <span class="deduct-detail-label">${escHtml(balLabel)}</span>
        <span class="deduct-detail-val">${balAfter} ₽</span>
      </div>
    </div>

    <div class="deduct-confirm-actions">
      ${eligible ? `
        <button type="button" class="deduct-btn-reject" ${memberRechargeAckBusy ? "disabled" : ""} onclick="ackMemberRechargeNotice(${Number(rec.id)}, false)">
          <span>${escHtml(btnOnlyAck)}</span>
        </button>
        <button type="button" class="deduct-btn-confirm" ${memberRechargeAckBusy ? "disabled" : ""} onclick="ackMemberRechargeNotice(${Number(rec.id)}, true)">
          ${checkSvg}<span>${escHtml(btnDrawTxt)}</span>
        </button>
      ` : `
        <button type="button" class="deduct-btn-confirm" style="flex:1;" ${memberRechargeAckBusy ? "disabled" : ""} onclick="ackMemberRechargeNotice(${Number(rec.id)}, false)">
          ${checkSvg}<span>${escHtml(btnOnlyAck)}</span>
        </button>
      `}
    </div>
  `;

  activeRechargeNoticeKey = nextKey;
  modal.classList.add("open");
}

async function ackMemberRechargeNotice(txId, openLotteryAfter) {
  if (memberRechargeAckBusy || !memberToken) return;
  memberRechargeAckBusy = true;
  try {
    const ackRes = await fetch(`${SUPABASE_URL}/rpc/member_ack_recharge`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_token: memberToken, p_tx_id: Number(txId) })
    });
    const ackData = await ackRes.json().catch(() => ({}));
    if (!ackRes.ok || !ackData || ackData.ok === false) {
      const errMsg = (ackData && (ackData.error || ackData.message)) || `HTTP ${ackRes.status}`;
      console.warn("member_ack_recharge failed:", errMsg);
      if (ackRes.status === 404) {
        alert(lang === "zh"
          ? "操作暂不可用，请稍后重试"
          : "Операция временно недоступна, попробуйте позже");
        return;
      }
    }
    if (memberState) memberState.pending_recharge = null;
    closeMemberRechargeNoticeModal();
    refreshMemberDashboard({ silent: true, includeTx: true });
    if (openLotteryAfter && typeof openWheelLotteryModal === "function") {
      openWheelLotteryModal({ channel: "member_recharge", txId: Number(txId), chances: getMemberRechargeLotteryChances() || 1 });
    }
  } catch (e) {
    console.warn("ackMemberRechargeNotice failed:", (e && (e.error || e.message)) || e);
  } finally {
    memberRechargeAckBusy = false;
  }
}

// 充值抽奖剩余次数：优先使用 v42 返回的 chances；旧版 SQL 未返回时有待抽记录即视为 1 次
function getMemberRechargeLotteryChances() {
  const prl = memberState && memberState.pending_recharge_lottery;
  if (!prl || !prl.id) return 0;
  const n = Number(prl.chances);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1;
}

function stopMemberDeductCountdown() {
  if (memberDeductCountdownTimer) {
    clearInterval(memberDeductCountdownTimer);
    memberDeductCountdownTimer = null;
  }
}

function closeMemberDeductConfirmModal() {
  stopMemberDeductCountdown();
  activeDeductConfirmKey = "";
  const modal = document.getElementById("memberDeductConfirmModal");
  if (modal) modal.classList.remove("open");
}

function formatDeductRemaining(expiresAt) {
  if (!expiresAt) return "";
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (isNaN(ms)) return "";
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function syncMemberDeductConfirmModal() {
  const modal = document.getElementById("memberDeductConfirmModal");
  const box = document.getElementById("memberDeductConfirmBox");
  if (!modal || !box) return;

  const pending = (memberToken && memberState && !memberState.must_change_password)
    ? (memberState.pending_request || null)
    : null;

  if (!pending || !pending.id) {
    closeMemberDeductConfirmModal();
    return;
  }

  // 若本地已超过过期时间，自动关闭并触发一次静默同步
  if (pending.expires_at) {
    const remMs = new Date(pending.expires_at).getTime() - Date.now();
    if (!isNaN(remMs) && remMs <= 0) {
      closeMemberDeductConfirmModal();
      return;
    }
  }

  const m = memberState.member || {};
  const bal = Number(m.balance || 0);
  const amt = Number(pending.amount || 0);
  const afterBal = Math.max(0, bal - amt);
  const noteText = pending.note || mt("memPendingDefaultNote");
  const remText = formatDeductRemaining(pending.expires_at);
  const nextKey = `${pending.id}|${lang}|${bal}|${amt}|${pending.order_no || ""}|${noteText}`;

  // 同一笔待确认请求且展示信息未变时，不重建 DOM，避免 3 秒心跳轮询打断点击或闪烁
  if (modal.classList.contains("open") && activeDeductConfirmKey === nextKey) {
    return;
  }

  const shieldSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>`;
  const checkSvg = `<svg class="ui-ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
  const closeSvg = `<svg class="ui-ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
  const clockSvg = `<svg class="ui-ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 13.5"/></svg>`;

  box.innerHTML = `
    <div class="deduct-confirm-head">
      <div class="deduct-confirm-ico">${shieldSvg}</div>
      <div class="deduct-confirm-eyebrow">${escHtml(mt("memPendingEyebrow"))}</div>
      <div class="deduct-confirm-sub">${escHtml(mt("memPendingSub"))}</div>
    </div>

    <div class="deduct-confirm-amount-block">
      <div class="deduct-confirm-amount">−${amt}<span> ₽</span></div>
      ${remText ? `<div class="deduct-confirm-timer">${clockSvg}<span id="memDeductCountdownText">${escHtml(mt("memDeductCountdown", remText))}</span></div>` : ""}
    </div>

    <div class="deduct-confirm-details">
      <div class="deduct-detail-row">
        <span class="deduct-detail-label">${escHtml(mt("memDeductNoteLabel"))}</span>
        <span class="deduct-detail-val">${escHtml(noteText)}</span>
      </div>
      ${pending.order_no ? `
      <div class="deduct-detail-row">
        <span class="deduct-detail-label">${escHtml(mt("memDeductOrderLabel"))}</span>
        <span class="deduct-detail-val mono">#${escHtml(pending.order_no)}</span>
      </div>` : ""}
      <div class="deduct-detail-row">
        <span class="deduct-detail-label">${escHtml(mt("memDeductCurBalLabel"))}</span>
        <span class="deduct-detail-val">${bal} ₽</span>
      </div>
      <div class="deduct-detail-row highlight">
        <span class="deduct-detail-label">${escHtml(mt("memDeductAfterBalLabel"))}</span>
        <span class="deduct-detail-val">${afterBal} ₽</span>
      </div>
    </div>

    <div class="deduct-confirm-actions">
      <button type="button" class="deduct-btn-reject" id="btnMemRejectDeduct" ${memberPendingActionBusy ? "disabled" : ""} onclick="respondMemberDeductRequest('${escHtml(pending.id)}', 'reject')">
        ${closeSvg}<span>${escHtml(mt("memRejectBtn"))}</span>
      </button>
      <button type="button" class="deduct-btn-confirm" id="btnMemConfirmDeduct" ${memberPendingActionBusy ? "disabled" : ""} onclick="respondMemberDeductRequest('${escHtml(pending.id)}', 'confirm')">
        ${checkSvg}<span>${escHtml(mt("memConfirmBtn"))}</span>
      </button>
    </div>
  `;

  activeDeductConfirmKey = nextKey;
  modal.classList.add("open");

  stopMemberDeductCountdown();
  if (pending.expires_at) {
    const expIso = pending.expires_at;
    memberDeductCountdownTimer = setInterval(() => {
      const remMs = new Date(expIso).getTime() - Date.now();
      const el = document.getElementById("memDeductCountdownText");
      if (isNaN(remMs) || remMs <= 0) {
        stopMemberDeductCountdown();
        refreshMemberDashboard({ silent: true, includeTx: false });
        return;
      }
      if (el) {
        el.textContent = mt("memDeductCountdown", formatDeductRemaining(expIso));
      }
    }, 1000);
  }
}

function stopMemberPolling() {
  if (memberPollTimer) {
    clearInterval(memberPollTimer);
    memberPollTimer = null;
  }
}

function isMemberPortalUserEditing() {
  if (showMemberChangePwdPanel || showMemberConfirmTogglePanel) return true;
  const bodyEl = document.getElementById("memberPortalBody");
  const active = document.activeElement;
  if (bodyEl && active && bodyEl.contains(active)) {
    const tag = (active.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  }
  return false;
}

function startMemberPolling() {
  stopMemberPolling();
  if (!memberToken) return;
  // 只要会员已登录且页面可见，持续保持超轻量心跳（~250B，不拉流水），以便前台发起扣款时 index 端立刻自动弹出独立确认窗
  memberPollTimer = setInterval(() => {
    if (!memberToken) {
      stopMemberPolling();
      return;
    }
    if (document.hidden) return;
    if (memberState && memberState.must_change_password) return;
    refreshMemberDashboard({ silent: true, includeTx: false });
  }, 3000);
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && memberToken && !(memberState && memberState.must_change_password)) {
    refreshMemberDashboard({ silent: true, includeTx: false });
    if (!memberPollTimer) startMemberPolling();
  }
});

window.addEventListener("focus", () => {
  if (!document.hidden && memberToken && !(memberState && memberState.must_change_password)) {
    refreshMemberDashboard({ silent: true, includeTx: false });
  }
});

function openMemberPortalModal() {
  const modal = document.getElementById("memberPortalModal");
  if (!modal) return;
  showMemberChangePwdPanel = false;
  showMemberConfirmTogglePanel = false;
  showMemberOnlinePayPanel = false;
  modal.classList.add("open");
  // 先 0ms 渲染手机本地缓存的余额和流水，再后台增量同步（只拉新增记录）
  renderMemberPortal();
  if (memberToken) {
    refreshMemberDashboard({ silent: !!(memberState && memberState.member), includeTx: true });
    startMemberPolling();
  }
}

function closeMemberPortalModal() {
  closeMemberTxModal();
  closeMemberCouponsModal();
  const modal = document.getElementById("memberPortalModal");
  if (modal) modal.classList.remove("open");
  if (typeof renderCheckoutSummary === "function" &&
      document.getElementById("cartModal")?.classList.contains("open") &&
      document.getElementById("checkoutFormBox")?.style.display !== "none") {
    renderCheckoutSummary();
  }
}

function openMemberCouponsModal() {
  const modal = document.getElementById("memberCouponsModal");
  if (!modal) return;
  renderMemberCouponsModal();
  modal.classList.add("open");
  if (memberToken && memberState && !memberState.must_change_password) {
    refreshMemberCoupons(true);
  }
}

function closeMemberCouponsModal() {
  const modal = document.getElementById("memberCouponsModal");
  if (modal) modal.classList.remove("open");
}

function renderMemberCouponsModal() {
  const titleEl = document.getElementById("memberCouponsModalTitle");
  const bodyEl = document.getElementById("memberCouponsModalBody");
  const closeBtn = document.getElementById("btnCloseMemberCouponsModal");
  if (!bodyEl) return;
  if (titleEl) {
    titleEl.innerHTML = `${UI_ICO.ticket} ${escHtml(mt("memTabCoupons"))}`;
  }
  bodyEl.innerHTML = buildMemberCouponsSectionHtml();
  if (closeBtn) closeBtn.textContent = mt("closeBtn");
}

function openMemberTxModal(filter = "consume") {
  memberTxFilter = filter === "recharge" ? "recharge" : "consume";
  const modal = document.getElementById("memberTxModal");
  if (!modal) return;
  renderMemberTxModal();
  modal.classList.add("open");
}

function closeMemberTxModal() {
  const modal = document.getElementById("memberTxModal");
  if (modal) modal.classList.remove("open");
}

function buildMemberTxListHtml(filterType) {
  const allTxs = Array.isArray(memberState?.transactions) ? memberState.transactions : [];
  const filteredTxs = allTxs.filter(tx => {
    if (filterType === "recharge") return tx.tx_type === "recharge" || tx.tx_type === "refund" || tx.tx_type === "adjust";
    return tx.tx_type === "consume";
  });
  if (filteredTxs.length === 0) {
    return `<div class="mem-tx-empty">${mt("memTxEmpty")}</div>`;
  }
  return filteredTxs.map(tx => {
    const isConsume = tx.tx_type === "consume";
    const isRecharge = tx.tx_type === "recharge";
    const isRefund = tx.tx_type === "refund";
    const amt = Number(tx.amount || 0);
    const gift = Number(tx.gift_amount || 0);
    const isNegAmt = isConsume || amt < 0;
    const sign = isConsume ? "-" : (amt < 0 ? "" : "+");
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
          <div class="mem-tx-amt ${isNegAmt ? "neg" : "pos"}">${sign}${amt} ₽</div>
          ${gift > 0 ? `<div class="mem-tx-gift">+${mt("memTxGiftTag", gift)}</div>` : ""}
          <div class="mem-tx-bal">${mt("memTxBalAfter", Number(tx.balance_after || 0))}</div>
        </div>
      </div>
    `;
  }).join("");
}

function renderMemberTxModal() {
  const titleEl = document.getElementById("memberTxModalTitle");
  const tabsEl = document.getElementById("memberTxModalTabs");
  const bodyEl = document.getElementById("memberTxModalBody");
  const closeBtn = document.getElementById("btnCloseMemberTxModal");
  if (!bodyEl) return;

  const isRecharge = memberTxFilter === "recharge";
  const allTxs = Array.isArray(memberState?.transactions) ? memberState.transactions : [];
  const consumeCount = allTxs.filter(tx => tx.tx_type === "consume").length;
  const rechargeCount = allTxs.filter(tx => tx.tx_type === "recharge" || tx.tx_type === "refund" || tx.tx_type === "adjust").length;

  const titleIco = isRecharge
    ? `<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`
    : `<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`;

  if (titleEl) {
    titleEl.innerHTML = `${titleIco} ${escHtml(isRecharge ? mt("memTxTabRecharge") : mt("memTxTabConsume"))}`;
  }
  if (tabsEl) {
    tabsEl.innerHTML = `
      <button type="button" class="mem-tx-tab ${!isRecharge ? "active" : ""}" onclick="setMemberTxFilter('consume')">${escHtml(mt("memTxTabConsume"))} (${consumeCount})</button>
      <button type="button" class="mem-tx-tab ${isRecharge ? "active" : ""}" onclick="setMemberTxFilter('recharge')">${escHtml(mt("memTxTabRecharge"))} (${rechargeCount})</button>
    `;
  }
  bodyEl.innerHTML = buildMemberTxListHtml(memberTxFilter);
  if (closeBtn) closeBtn.textContent = mt("closeBtn");
}

function ensureMemberBalanceFreshForCheckout() {
  if (!memberToken || (memberState && memberState.must_change_password)) return;
  if (memberState && Number(memberState.coupon_count || 0) > 0 && (!Array.isArray(memberState.coupons) || memberState.coupons.length === 0)) {
    refreshMemberCoupons(true);
  }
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
    const data = await res.json().catch(() => ({}));
    if (res.status === 404) {
      if (!silent) {
        console.warn("member portal error:", data);
        renderMemberPortal(mt("memSqlNotReady"));
      }
      return;
    }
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

      // 合并式重建：先继承旧状态，再叠加服务端返回的全部业务字段（避免白名单漏掉新增字段），最后覆盖派生/规范化字段
      const { ok: _ok, is_delta: _isDelta, tx_skipped: _txSkipped, transactions: _rawTxs, latest_tx_id: _latestTxId, ...dashFields } = data;
      memberState = {
        ...(memberState || {}),
        ...dashFields,
        must_change_password: false,
        member: data.member || memberState?.member || null,
        pending_request: data.pending_request || null,
        // v41：充值到账通知与充值抽奖资格（心跳轻量模式也会返回，必须保留，否则弹窗/转盘永远不触发）
        pending_recharge: data.pending_recharge || null,
        pending_recharge_lottery: data.pending_recharge_lottery || null,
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
    if (modal && modal.classList.contains("open") && !(silent && isMemberPortalUserEditing())) {
      renderMemberPortal();
    }
    const txModal = document.getElementById("memberTxModal");
    if (txModal && txModal.classList.contains("open")) {
      renderMemberTxModal();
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
    const data = await res.json().catch(() => ({}));
    if (res.status === 404) {
      if (errEl) {
        console.warn("member auth error:", data);
        errEl.textContent = mt("memSqlNotReady");
      }
      return;
    }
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
    if (res.status === 404 && data?.code === "42883") {
      console.warn("member password error:", data);
      if (errEl) {
        errEl.textContent = mt("memSqlNotReady");
      }
      return;
    }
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
  const prevBal = Number(memberState?.member?.balance);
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
    if (memberState) {
      memberState.pending_request = null;
      saveMemberCacheToPhone();
    }
    closeMemberDeductConfirmModal();
    if (!res.ok || !data || !data.ok) {
      showCustomerToast(mapMemberError(data?.error, data), "error", 3200);
      await refreshMemberDashboard({ silent: true, includeTx: true });
    } else if (action === "confirm") {
      const rawBal = data.balance_after !== null && data.balance_after !== undefined
        ? data.balance_after
        : data.balance;
      let resolvedBal = (rawBal !== null && rawBal !== undefined && rawBal !== "" && !isNaN(Number(rawBal)))
        ? Number(rawBal)
        : null;
      if (resolvedBal === null) {
        await refreshMemberDashboard({ silent: true, includeTx: true });
        const latestBal = Number(memberState?.member?.balance);
        if (!isNaN(latestBal)) {
          resolvedBal = latestBal;
        } else if (!isNaN(prevBal)) {
          resolvedBal = Math.max(0, Math.round((prevBal - Number(data.amount || 0)) * 100) / 100);
        } else {
          resolvedBal = 0;
        }
        showCustomerToast(mt("memDeductConfirmedMsg", data.amount, resolvedBal), "success", 3200);
      } else {
        if (typeof applyMemberBalanceAfterOrder === "function") {
          applyMemberBalanceAfterOrder(resolvedBal);
        }
        showCustomerToast(mt("memDeductConfirmedMsg", data.amount, resolvedBal), "success", 3200);
        await refreshMemberDashboard({ silent: true, includeTx: true });
      }
    } else {
      showCustomerToast(mt("memDeductRejectedMsg"), "info");
      await refreshMemberDashboard({ silent: true, includeTx: true });
    }
  } catch (e) {
    showCustomerToast(mt("netErr"), "error");
    if (confirmBtn) confirmBtn.disabled = false;
    if (rejectBtn) rejectBtn.disabled = false;
  } finally {
    memberPendingActionBusy = false;
  }
}

function openMemberConfirmToggle(targetRequire) {
  if (showMemberConfirmTogglePanel) {
    showMemberConfirmTogglePanel = false;
    renderMemberPortal();
    return;
  }
  pendingToggleTargetConfirm = !!targetRequire;
  showMemberConfirmTogglePanel = true;
  showMemberChangePwdPanel = false;
  showMemberOnlinePayPanel = false;
  renderMemberPortal();
}

async function toggleMemberOnlinePay(targetEnable) {
  if (!memberToken || !memberState || !memberState.member || memberOnlinePayToggleBusy) return;
  if (targetEnable) {
    if (showMemberOnlinePayPanel) {
      showMemberOnlinePayPanel = false;
      renderMemberPortal();
      return;
    }
    showMemberOnlinePayPanel = true;
    showMemberConfirmTogglePanel = false;
    showMemberChangePwdPanel = false;
    renderMemberPortal();
    setTimeout(() => document.getElementById("memOnlinePayPwd")?.focus(), 40);
    return;
  }
  memberOnlinePayToggleBusy = true;
  showMemberOnlinePayPanel = false;
  renderMemberPortal();
  try {
    const res = await fetch(`${SUPABASE_URL}/rpc/member_toggle_online_pay`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_token: memberToken,
        p_enable: false,
        p_password: ""
      })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404) {
      showCustomerToast(mt("memOnlinePaySqlMissing"), "error", 3600);
      return;
    }
    if (!res.ok || !data || !data.ok) {
      showCustomerToast(mapMemberError(data?.error, data), "error", 3000);
      return;
    }
    const nextEnabled = !!data.online_pay_enabled;
    if (memberState && memberState.member) {
      memberState.member.online_pay_enabled = nextEnabled;
      if (!nextEnabled) useMemberBalanceCheckout = false;
      memberState.synced_at = Date.now();
      saveMemberCacheToPhone();
    }
    showCustomerToast(mt("memOnlinePayOffToast"), "info", 2800);
  } catch (e) {
    showCustomerToast(mt("netErr"), "error");
  } finally {
    memberOnlinePayToggleBusy = false;
    renderMemberPortal();
  }
}

async function submitMemberEnableOnlinePay() {
  if (!memberToken || !memberState || !memberState.member || memberOnlinePayToggleBusy) return;
  const pwd = (document.getElementById("memOnlinePayPwd")?.value || "").trim();
  const errEl = document.getElementById("memOnlinePayErr");
  const btn = document.getElementById("btnMemOnlinePaySubmit");
  if (errEl) errEl.textContent = "";
  if (!pwd) {
    if (errEl) errEl.textContent = mt("memErrWrongPwd");
    return;
  }
  memberOnlinePayToggleBusy = true;
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(`${SUPABASE_URL}/rpc/member_toggle_online_pay`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_token: memberToken,
        p_enable: true,
        p_password: pwd
      })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404) {
      if (errEl) errEl.textContent = mt("memOnlinePaySqlMissing");
      return;
    }
    if (!res.ok || !data || !data.ok) {
      if (errEl) errEl.textContent = mapMemberError(data?.error, data);
      return;
    }
    showMemberOnlinePayPanel = false;
    if (memberState && memberState.member) {
      memberState.member.online_pay_enabled = !!data.online_pay_enabled;
      memberState.synced_at = Date.now();
      saveMemberCacheToPhone();
    }
    showCustomerToast(mt("memOnlinePayOnToast"), "success", 2600);
    await refreshMemberDashboard({ silent: true, includeTx: false });
  } catch (e) {
    if (errEl) errEl.textContent = mt("netErr");
  } finally {
    memberOnlinePayToggleBusy = false;
    if (btn) btn.disabled = false;
    renderMemberPortal();
  }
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
  memberTxFilter = filter === "recharge" ? "recharge" : "consume";
  const txModal = document.getElementById("memberTxModal");
  if (txModal && txModal.classList.contains("open")) {
    renderMemberTxModal();
  } else {
    openMemberTxModal(memberTxFilter);
  }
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
  if (document.getElementById("memberCouponsModal")?.classList.contains("open")) {
    renderMemberCouponsModal();
  }
  if (document.getElementById("memberPortalModal")?.classList.contains("open")) {
    renderMemberPortal();
  }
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
      const prevQrCoupon = activeCouponQrCode && Array.isArray(memberState.coupons)
        ? memberState.coupons.find(c => c && c.code === activeCouponQrCode)
        : null;
      const prevQrStatus = prevQrCoupon ? computeCouponEffectiveStatus(prevQrCoupon) : "";

      memberState.coupons = data.coupons;
      memberState.coupon_count = data.coupons.filter(c => {
        const st = computeCouponEffectiveStatus(c);
        return st === "available" || st === "pending";
      }).length;
      saveMemberCacheToPhone();
      const modal = document.getElementById("memberPortalModal");
      if (modal && modal.classList.contains("open") && !isMemberPortalUserEditing()) renderMemberPortal();
      if (activeCouponQrCode) {
        const nextQrCoupon = data.coupons.find(c => c && c.code === activeCouponQrCode);
        const nextQrStatus = nextQrCoupon ? computeCouponEffectiveStatus(nextQrCoupon) : "";
        if (prevQrStatus === "available" && (!nextQrCoupon || nextQrStatus === "used")) {
          showCustomerToast(mt("memCouponQrRedeemedToast"), "success", 3200);
          closeMemberCouponQrModal();
        } else {
          renderMemberCouponQrModal();
        }
      }
      if (document.getElementById("memberCouponsModal")?.classList.contains("open")) {
        renderMemberCouponsModal();
      }
      if (document.getElementById("memberPortalModal")?.classList.contains("open")) {
        renderMemberPortal();
      }
      if (typeof renderCheckoutSummary === "function" &&
          document.getElementById("cartModal")?.classList.contains("open") &&
          document.getElementById("checkoutFormBox")?.style.display !== "none") {
        renderCheckoutSummary();
      } else if (typeof renderCheckoutMemberCouponsPicker === "function") {
        renderCheckoutMemberCouponsPicker();
      }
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

function buildCouponRedeemQrUrl(code) {
  const cleanCode = String(code || "").trim().toUpperCase();
  if (!cleanCode) return "";
  try {
    const u = new URL("admin.html", window.location.href);
    u.searchParams.set("redeem_coupon", cleanCode);
    return u.toString();
  } catch (e) {
    return cleanCode;
  }
}

function openMemberCouponQrModal(code) {
  const cleanCode = String(code || "").trim().toUpperCase();
  if (!cleanCode) return;
  activeCouponQrCode = cleanCode;
  renderMemberCouponQrModal();
  const modal = document.getElementById("memberCouponQrModal");
  if (modal) modal.classList.add("open");
  if (memberToken && memberState && !memberState.must_change_password) {
    refreshMemberCoupons(true);
  }
}

function closeMemberCouponQrModal() {
  activeCouponQrCode = "";
  const modal = document.getElementById("memberCouponQrModal");
  if (modal) modal.classList.remove("open");
}

function renderMemberCouponQrModal() {
  const box = document.getElementById("memberCouponQrBox");
  if (!box || !activeCouponQrCode) return;
  const allCoupons = Array.isArray(memberState?.coupons) ? memberState.coupons : [];
  const c = allCoupons.find(item => item && String(item.code || "").toUpperCase() === activeCouponQrCode);
  if (!c) {
    closeMemberCouponQrModal();
    return;
  }

  const st = computeCouponEffectiveStatus(c);
  const name = lang === "zh" ? (c.prize_name_zh || c.prize_name_ru || c.code) : (c.prize_name_ru || c.prize_name_zh || c.code);
  const stLabel = st === "available"
    ? mt("memCouponStatusAvail")
    : (st === "pending" ? mt("memCouponStatusPending") : (st === "used" ? mt("memCouponQrRedeemedTitle") : mt("memCouponStatusExpired")));
  const dateLine = st === "pending" && c.valid_from
    ? mt("memCouponValidFrom", formatCouponShortDate(c.valid_from))
    : (c.expires_at ? mt("memCouponExpires", formatCouponShortDate(c.expires_at)) : "");
  const hintText = st === "pending"
    ? mt("memCouponQrPendingHint")
    : (st === "used" ? mt("memCouponQrRedeemedToast") : mt("memCouponQrScanHint"));
  const closeSvg = `<svg class="ui-ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
  const isInactive = st === "used" || st === "expired";

  box.innerHTML = `
    <button type="button" class="coupon-qr-close" aria-label="Close" onclick="closeMemberCouponQrModal()">${closeSvg}</button>
    <div class="coupon-qr-head">
      <div class="coupon-qr-eyebrow">${escHtml(mt("memCouponQrTitle"))}</div>
      <div class="coupon-qr-title">${escHtml(name)}</div>
      <span class="coupon-qr-pill ${st}">${escHtml(stLabel)}</span>
    </div>
    <div class="coupon-qr-frame ${isInactive ? "is-inactive" : ""}" id="memberCouponQrSvgSlot">
      ${isInactive ? `<div class="coupon-qr-stamp"><span>${escHtml(stLabel)}</span></div>` : ""}
    </div>
    <div class="coupon-qr-code-text">${escHtml(c.code)}</div>
    <div class="coupon-qr-hint">${escHtml(hintText)}</div>
    <div class="coupon-qr-meta">${escHtml([dateLine, mt("memCouponQrRule")].filter(Boolean).join(" · "))}</div>
    <div class="coupon-qr-actions">
      <button type="button" class="deduct-btn-reject" onclick="closeMemberCouponQrModal()">${escHtml(mt("closeBtn"))}</button>
      ${st === "available" ? `<button type="button" class="deduct-btn-confirm" onclick="closeMemberCouponQrModal();useMemberCouponInCheckout('${escHtml(c.code)}')">${escHtml(mt("memCouponUseNow"))}</button>` : ""}
    </div>
  `;

  const slot = document.getElementById("memberCouponQrSvgSlot");
  if (slot && typeof qrcode !== "undefined") {
    try {
      const qr = qrcode(0, "M");
      qr.addData(buildCouponRedeemQrUrl(c.code));
      qr.make();
      const stampHtml = isInactive ? `<div class="coupon-qr-stamp"><span>${escHtml(stLabel)}</span></div>` : "";
      slot.innerHTML = qr.createSvgTag(4, 2) + stampHtml;
    } catch (e) {}
  }
}

function toggleMemberCouponQr(code) {
  openMemberCouponQrModal(code);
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

function renderCheckoutMemberCouponsPicker(availEntries, baseSubtotal) {
  const slot = document.getElementById("checkoutMemberCouponsSlot");
  if (!slot) return;
  if (!memberToken || !memberState || memberState.must_change_password) {
    slot.innerHTML = "";
    return;
  }
  let entries = Array.isArray(availEntries) ? availEntries : null;
  if (!entries) {
    const sub = Number.isFinite(baseSubtotal)
      ? baseSubtotal
      : (typeof getCartItemsSubtotal === "function" ? getCartItemsSubtotal() : 0);
    const coupons = Array.isArray(memberState.coupons) ? memberState.coupons : [];
    entries = coupons
      .filter(c => computeCouponEffectiveStatus(c) === "available")
      .map(c => ({
        coupon: c,
        discount: typeof calcCouponDiscount === "function" ? calcCouponDiscount(c, sub) : 0
      }))
      .sort((a, b) => b.discount - a.discount);
  }
  if (!entries.length) {
    slot.innerHTML = "";
    return;
  }
  const t = typeof I18N !== "undefined" ? I18N[lang] : null;
  const checkSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
  const selectedCode = (typeof appliedCoupon !== "undefined" && appliedCoupon && appliedCoupon.code) ? appliedCoupon.code : "";
  const noUseSelected = !selectedCode;

  slot.innerHTML = `
    <div class="checkout-coupon-picker-list">
      ${entries.map(({ coupon: c, discount }) => {
        const name = lang === "zh" ? (c.prize_name_zh || c.prize_name_ru || c.code) : (c.prize_name_ru || c.prize_name_zh || c.code);
        const isSelected = selectedCode === c.code;
        const valTag = discount > 0
          ? (t && t.couponInstantOff ? t.couponInstantOff(discount) : `-${discount} ₽`)
          : (t && t.couponGiftTag ? t.couponGiftTag : "赠品券");
        const expLine = c.expires_at ? mt("memCouponExpires", formatCouponShortDate(c.expires_at)) : "";
        return `
          <button type="button" class="checkout-coupon-option ${isSelected ? "selected" : ""}" onclick="pickMemberCouponInCheckout('${escHtml(c.code)}')">
            <div class="cco-left">
              <div class="cco-val">${escHtml(valTag)}</div>
              <div class="cco-info">
                <div class="cco-name">${escHtml(name)}</div>
                ${expLine ? `<div class="cco-meta">${escHtml(expLine)}</div>` : ""}
              </div>
            </div>
            <span class="cco-radio ${isSelected ? "checked" : ""}">${isSelected ? checkSvg : ""}</span>
          </button>
        `;
      }).join("")}
      <button type="button" class="checkout-coupon-optout ${noUseSelected ? "selected" : ""}" onclick="optOutCheckoutCoupon()">
        <span>${escHtml(t && t.couponNoUseOption ? t.couponNoUseOption : "不使用优惠券")}</span>
        <span class="cco-radio ${noUseSelected ? "checked" : ""}">${noUseSelected ? checkSvg : ""}</span>
      </button>
    </div>
  `;
}

async function pickMemberCouponInCheckout(code) {
  const coupons = Array.isArray(memberState?.coupons) ? memberState.coupons : [];
  const found = coupons.find(c => c && c.code === code && computeCouponEffectiveStatus(c) === "available");
  if (found) {
    if (typeof appliedCoupon !== "undefined") appliedCoupon = found;
    if (typeof couponUserOptedOut !== "undefined") couponUserOptedOut = false;
    const inp = document.getElementById("couponCodeInput");
    if (inp) {
      inp.value = found.code || code;
      inp.readOnly = true;
    }
    const wrap = document.getElementById("couponInputWrap");
    if (wrap) wrap.style.display = "none";
    if (typeof renderCheckoutSummary === "function") renderCheckoutSummary();
    return;
  }
  const inp = document.getElementById("couponCodeInput");
  if (typeof appliedCoupon !== "undefined" && appliedCoupon) {
    if (appliedCoupon.code === code) {
      if (typeof clearCheckoutCoupon === "function") clearCheckoutCoupon(true);
      return;
    }
    if (typeof clearCheckoutCoupon === "function") clearCheckoutCoupon(false);
  }
  if (inp) {
    inp.readOnly = false;
    inp.value = code;
  }
  if (typeof toggleCheckoutCoupon === "function") {
    await toggleCheckoutCoupon();
  }
}

function optOutCheckoutCoupon() {
  if (typeof clearCheckoutCoupon === "function") {
    clearCheckoutCoupon(true);
  }
  const wrap = document.getElementById("couponInputWrap");
  if (wrap) wrap.style.display = "none";
}

async function memberLogout() {
  const tok = memberToken;
  closeMemberTxModal();
  closeMemberCouponsModal();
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

  const activeVipNo = (memberToken && memberState && !memberState.must_change_password && memberState.member?.member_no)
    ? String(memberState.member.member_no).trim()
    : "";
  if (titleEl) {
    titleEl.innerHTML = activeVipNo
      ? `${mt("memModalTitle")} <span class="mem-title-vip">${escHtml(activeVipNo)}</span>`
      : mt("memModalTitle");
  }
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
        <div style="font-weight:800;font-size:15px;color:#F5D06F;margin-bottom:6px;">${mt("memForcePwdTitle")}</div>
        <div style="font-size:12.5px;color:#E2E8F0;line-height:1.5;margin-bottom:10px;">${mt("memForcePwdDesc", escHtml(m.name || ""))}</div>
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

  // 视图 3：正式会员中心（前台扣款确认已独立为 #memberDeductConfirmModal 单独弹出，不与会员界面共用）
  const bal = Number(m.balance || 0);
  const disc = Number(m.discount_rate || 100);
  const discText = disc < 100 ? (lang === "ru" ? `-${100 - disc}%` : `${(disc / 10).toFixed(disc % 10 === 0 ? 0 : 1)}折`) : "";
  const allTxs = Array.isArray(memberState.transactions) ? memberState.transactions : [];

  const consumeCount = allTxs.filter(tx => tx.tx_type === "consume").length;
  const rechargeCount = allTxs.filter(tx => tx.tx_type === "recharge" || tx.tx_type === "refund" || tx.tx_type === "adjust").length;
  const availCouponsCount = Array.isArray(memberState.coupons)
    ? memberState.coupons.filter(c => computeCouponEffectiveStatus(c) === "available").length
    : Number(memberState.coupon_count || 0);
  const consumeIco = `<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>`;
  const rechargeIco = `<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/></svg>`;
  const countUnit = lang === "ru" ? "оп." : "笔";

  const txEntryCardsHtml = `
    <div class="mem-control-row" style="margin-bottom:0;">
      <button type="button" class="mem-ctrl-tile" onclick="openMemberCouponsModal()">
        <span class="mem-ctrl-circle">${UI_ICO.ticket}</span>
        <span class="mem-ctrl-label">${escHtml(mt("memTabCoupons"))}</span>
        <span class="mem-ctrl-sub">${availCouponsCount} ${escHtml(mt("memCouponAvailUnit"))}</span>
      </button>
      <button type="button" class="mem-ctrl-tile" onclick="openMemberTxModal('consume')">
        <span class="mem-ctrl-circle">${consumeIco}</span>
        <span class="mem-ctrl-label">${escHtml(mt("memTxTabConsume"))}</span>
        <span class="mem-ctrl-sub">${consumeCount} ${countUnit}</span>
      </button>
      <button type="button" class="mem-ctrl-tile" onclick="openMemberTxModal('recharge')">
        <span class="mem-ctrl-circle">${rechargeIco}</span>
        <span class="mem-ctrl-label">${escHtml(mt("memTxTabRecharge"))}</span>
        <span class="mem-ctrl-sub">${rechargeCount} ${countUnit}</span>
      </button>
    </div>
  `;

  const enableOnlinePayPanelHtml = showMemberOnlinePayPanel ? `
    <div class="mem-subpanel">
      <div style="font-weight:700;font-size:13px;color:#FFF7D6;margin-bottom:6px;">
        ${mt("memEnableOnlinePayPrompt")}
      </div>
      <input type="password" id="memOnlinePayPwd" placeholder="${escHtml(mt("memEnterCurPwdPh"))}" style="width:100%;padding:8px 10px;border:1px solid rgba(212,175,55,0.32);border-radius:8px;font-size:14px;" onkeydown="if(event.key==='Enter') submitMemberEnableOnlinePay()" />
      <div id="memOnlinePayErr" class="mem-err-text"></div>
      <div style="display:flex;gap:8px;margin-top:8px;">
        <button type="button" class="btn-mini" style="flex:1;" onclick="showMemberOnlinePayPanel=false;renderMemberPortal()">${mt("spiceCancel")}</button>
        <button type="button" class="btn-primary" id="btnMemOnlinePaySubmit" style="flex:2;padding:8px 12px;font-size:13px;" onclick="submitMemberEnableOnlinePay()">${mt("memConfirmActionBtn")}</button>
      </div>
    </div>
  ` : "";

  const toggleConfirmPanelHtml = showMemberConfirmTogglePanel ? `
    <div class="mem-subpanel">
      <div style="font-weight:700;font-size:13px;color:#FFF7D6;margin-bottom:6px;">
        ${pendingToggleTargetConfirm ? mt("memEnableConfirmPrompt") : mt("memDisableConfirmPrompt")}
      </div>
      <input type="password" id="memToggleConfirmPwd" placeholder="${escHtml(mt("memEnterCurPwdPh"))}" style="width:100%;padding:8px 10px;border:1px solid rgba(212,175,55,0.32);border-radius:8px;font-size:14px;" onkeydown="if(event.key==='Enter') submitMemberToggleConfirm()" />
      <div id="memToggleConfirmErr" class="mem-err-text"></div>
      <div style="display:flex;gap:8px;margin-top:8px;">
        <button type="button" class="btn-mini" style="flex:1;" onclick="showMemberConfirmTogglePanel=false;renderMemberPortal()">${mt("spiceCancel")}</button>
        <button type="button" class="btn-primary" id="btnMemToggleConfirmSubmit" style="flex:2;padding:8px 12px;font-size:13px;" onclick="submitMemberToggleConfirm()">${mt("memConfirmActionBtn")}</button>
      </div>
    </div>
  ` : "";

  const changePwdPanelHtml = showMemberChangePwdPanel ? `
    <div class="mem-subpanel">
      <div style="font-weight:700;font-size:13px;color:#FFF7D6;margin-bottom:6px;">${mt("memChangePwdTitle")}</div>
      <div style="display:flex;flex-direction:column;gap:7px;">
        <input type="password" id="memOldPwd" placeholder="${escHtml(mt("memOldPwdPh"))}" style="width:100%;padding:8px 10px;border:1px solid rgba(212,175,55,0.32);border-radius:8px;font-size:13.5px;" />
        <input type="password" id="memNewPwd" placeholder="${escHtml(mt("memNewPwdPh"))}" style="width:100%;padding:8px 10px;border:1px solid rgba(212,175,55,0.32);border-radius:8px;font-size:13.5px;" />
        <input type="password" id="memConfirmPwd" placeholder="${escHtml(mt("memConfirmPwdPh"))}" style="width:100%;padding:8px 10px;border:1px solid rgba(212,175,55,0.32);border-radius:8px;font-size:13.5px;" onkeydown="if(event.key==='Enter') submitMemberChangePassword(false)" />
      </div>
      <div id="memPwdErr" class="mem-err-text"></div>
      <div style="display:flex;gap:8px;margin-top:8px;">
        <button type="button" class="btn-mini" style="flex:1;" onclick="showMemberChangePwdPanel=false;renderMemberPortal()">${mt("spiceCancel")}</button>
        <button type="button" class="btn-primary" id="btnMemPwdSubmit" style="flex:2;padding:8px 12px;font-size:13px;" onclick="submitMemberChangePassword(false)">${mt("memSavePwdBtn")}</button>
      </div>
    </div>
  ` : "";

  bodyEl.innerHTML = `
    ${bannerErr ? `<div class="mem-err-text" style="margin-bottom:8px;">${escHtml(bannerErr)}</div>` : ""}

    <div class="mem-balance-hero">
      <div class="mem-balance-top">
        <div>
          <div class="mem-user-name">${escHtml(lang === "ru" ? "Уважаемый(ая) " : "尊敬的 ")}${escHtml(m.name || "")} ${discText ? `<span class="mem-disc-pill">${escHtml(discText)}</span>` : ""}</div>
          <div class="mem-user-phone">${escHtml(m.phone || "")}</div>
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

    <div class="mem-control-row">
      <button type="button" class="mem-ctrl-tile ${m.online_pay_enabled ? "is-on" : ""} ${showMemberOnlinePayPanel ? "is-open" : ""}" ${memberOnlinePayToggleBusy ? "disabled" : ""} onclick="toggleMemberOnlinePay(${!m.online_pay_enabled})">
        <span class="mem-ctrl-circle">${UI_ICO.wallet}</span>
        <span class="mem-ctrl-label">${mt("memTileOnlinePay")}</span>
        <span class="mem-ctrl-sub">${m.online_pay_enabled ? mt("memTileStateOn") : mt("memTileStateOff")}</span>
      </button>
      <button type="button" class="mem-ctrl-tile ${m.require_frontdesk_confirm ? "is-on" : ""} ${showMemberConfirmTogglePanel ? "is-open" : ""}" onclick="openMemberConfirmToggle(${!m.require_frontdesk_confirm})">
        <span class="mem-ctrl-circle">${UI_ICO.shield}</span>
        <span class="mem-ctrl-label">${m.require_frontdesk_confirm ? mt("memTileFrontConfirmOn") : mt("memTileFrontConfirmOff")}</span>
        <span class="mem-ctrl-sub">${m.require_frontdesk_confirm ? mt("memTileConfirmOn") : mt("memTileConfirmOff")}</span>
      </button>
      <button type="button" class="mem-ctrl-tile ${showMemberChangePwdPanel ? "is-on is-open" : ""}" onclick="showMemberChangePwdPanel=!showMemberChangePwdPanel;showMemberConfirmTogglePanel=false;showMemberOnlinePayPanel=false;renderMemberPortal()">
        <span class="mem-ctrl-circle">${UI_ICO.key}</span>
        <span class="mem-ctrl-label">${mt("memTileChangePwd")}</span>
        <span class="mem-ctrl-sub">${mt("memTilePwdSub")}</span>
      </button>
    </div>

    ${enableOnlinePayPanelHtml}
    ${toggleConfirmPanelHtml}
    ${changePwdPanelHtml}

    ${(typeof lotteryRechargeEnabled === "undefined" || Boolean(lotteryRechargeEnabled)) && memberState?.pending_recharge_lottery?.id ? `
      <div class="mem-recharge-lottery-banner">
        <div>
          <div style="font-size:13px;font-weight:800;color:#F5D06F;">${lang === "zh" ? "VIP 会员充值专属抽奖" : "VIP Розыгрыш за пополнение"}</div>
          <div style="font-size:11.5px;color:#CBD5E1;margin-top:2px;">${lang === "zh" ? `充值 +${Number(memberState.pending_recharge_lottery.amount || 0)} ₽ 已到账，待抽奖` : `Пополнение +${Number(memberState.pending_recharge_lottery.amount || 0)} ₽ · доступно вращений: ${getMemberRechargeLotteryChances()}`}</div>
        </div>
        <button type="button" class="btn-primary" style="padding:7px 14px;font-size:12.5px;border-radius:999px;flex-shrink:0;" onclick="openWheelLotteryModal({ channel: 'member_recharge', txId: ${Number(memberState.pending_recharge_lottery.id)}, chances: ${getMemberRechargeLotteryChances()} })">
          ${lang === "zh" ? `${getMemberRechargeLotteryChances()}次抽奖机会` : `Вращений: ${getMemberRechargeLotteryChances()}`}
        </button>
      </div>
    ` : ""}

    <div class="mem-tx-section">
      ${txEntryCardsHtml}
    </div>
  `;
}

function buildMemberCouponsSectionHtml() {
  const allCoupons = Array.isArray(memberState?.coupons) ? memberState.coupons : [];
  const activeFilter = (memberCouponFilter === "pending" || memberCouponFilter === "used") ? memberCouponFilter : "available";
  const filtered = allCoupons.filter(c => {
    const st = computeCouponEffectiveStatus(c);
    if (activeFilter === "pending") return st === "pending";
    if (activeFilter === "used") return st === "used" || st === "expired";
    return st === "available";
  });

  const emptyCouponText = (typeof lotteryEnabled !== "undefined" && lotteryEnabled)
    ? mt("memCouponEmpty")
    : (mt("memCouponEmptyNoLottery") || mt("memCouponEmpty"));
  const listHtml = filtered.length === 0
    ? `<div class="mem-tx-empty">${emptyCouponText}</div>`
    : filtered.map(c => {
        const st = computeCouponEffectiveStatus(c);
        const name = lang === "zh" ? (c.prize_name_zh || c.prize_name_ru || c.code) : (c.prize_name_ru || c.prize_name_zh || c.code);
        const stLabel = st === "available"
          ? mt("memCouponStatusAvail")
          : (st === "pending" ? mt("memCouponStatusPending") : (st === "used" ? mt("memCouponStatusUsed") : mt("memCouponStatusExpired")));
        const dateLine = st === "used" && c.used_at
          ? mt("memCouponUsedAtLabel", formatCouponShortDate(c.used_at)) + (c.used_order_no ? ` · #${c.used_order_no}` : "")
          : (st === "pending" && c.valid_from
            ? mt("memCouponValidFrom", formatCouponShortDate(c.valid_from))
            : (c.expires_at ? mt("memCouponExpires", formatCouponShortDate(c.expires_at)) : ""));
        const canOpenQr = st === "available" || st === "pending";
        return `
          <div class="mem-coupon-card ${st} ${canOpenQr ? "is-clickable" : ""}" ${canOpenQr ? `onclick="openMemberCouponQrModal('${escHtml(c.code)}')"` : ""}>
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
                <button type="button" class="btn-mini" onclick="event.stopPropagation();openMemberCouponQrModal('${escHtml(c.code)}')">${UI_ICO.qr} ${mt("memCouponShowQr")}</button>
                <button type="button" class="btn-primary mem-coupon-use-btn" onclick="event.stopPropagation();useMemberCouponInCheckout('${escHtml(c.code)}')">${mt("memCouponUseNow")}</button>
              </div>
            ` : (st === "pending" ? `
              <div class="mem-coupon-actions">
                <button type="button" class="btn-mini" onclick="event.stopPropagation();openMemberCouponQrModal('${escHtml(c.code)}')">${UI_ICO.qr} ${mt("memCouponShowQr")}</button>
              </div>
            ` : "")}
          </div>
        `;
      }).join("");

  return `
    <div class="mem-tx-section">
      <div class="mem-tx-head">
        <div class="mem-tx-tabs" style="width:100%;">
          <button type="button" class="mem-tx-tab ${activeFilter === "available" ? "active" : ""}" onclick="setMemberCouponFilter('available')">${mt("memCouponFilterAvail")}</button>
          <button type="button" class="mem-tx-tab ${activeFilter === "pending" ? "active" : ""}" onclick="setMemberCouponFilter('pending')">${mt("memCouponFilterPending")}</button>
          <button type="button" class="mem-tx-tab ${activeFilter === "used" ? "active" : ""}" onclick="setMemberCouponFilter('used')">${mt("memCouponFilterUsed")}</button>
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

// ================= 第二期：结账页会员余额支付（已统一合并至支付方式选择区，与微信/支付宝/俄卡并列） =================
function toggleCheckoutMemberBalance(checked) {
  useMemberBalanceCheckout = !!checked;
  if (typeof renderCheckoutSummary === "function") renderCheckoutSummary();
}

function renderCheckoutMemberBalanceBox() {
  const box = document.getElementById("checkoutMemberBalanceBox");
  useMemberBalanceCheckout = false;
  if (!box) return;
  box.style.display = "none";
  box.innerHTML = "";
}

function getCheckoutMemberBalancePayState() {
  return { enabled: false };
}

function resetCheckoutMemberBalanceSelection() {
  useMemberBalanceCheckout = false;
}

// 启动时从手机本地缓存秒级恢复导航栏余额，并立即开启超轻量后台心跳，
// 确保会员停留在 index 任意界面时，前台一旦发起扣款即可自动弹出独立确认窗
if (memberToken) {
  if (memberState && memberState.member) {
    setTimeout(() => {
      syncMemberNavUi();
      if (!memberState.must_change_password) {
        refreshMemberDashboard({ silent: true, includeTx: false });
        startMemberPolling();
      }
    }, 80);
  } else {
    setTimeout(() => {
      refreshMemberDashboard({ silent: true, includeTx: false });
      startMemberPolling();
    }, 300);
  }
}
