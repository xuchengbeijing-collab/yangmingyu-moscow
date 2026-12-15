// ================= 顾客端核心状态、菜单渲染、购物车与下单逻辑 =================
let shopAddress = "Москва, проспект Вернадского, 105, корп. 4（张亮麻辣烫旁）";
let shopLat = "55.663464";
let shopLon = "37.484221";
let shopPhone = "+79111341696";
let shopMetroZh = "西南地铁站 8 号出口";
let shopMetroRu = "м. Юго-Западная (вых.8)";

let lang = localStorage.getItem("lang") || "zh";
let menuData = [];
let cart = {};
let activeCatKey = "ALL";
let spicePickerTarget = null;
let cnyToRubRate = 13.5; // 默认 1 人民币 = 13.5 卢布，启动时从数据库同步
let shopHours = "10:30 - 22:00";
let telegramUrl = "";
let lotteryEnabled = false;
let lotteryMinAmount = 1000;
let lotteryRechargeEnabled = false;
let lotteryNewCustEnabled = false;
let packagingFee = 100;
let categoryOrder = [];
let poolSummary = [];
let dineinEnabled = false;
let userPickedDiningMode = false;
let diningMode = "takeaway";
let preorderMode = "online";
let selectedArrival = "";
let mascotUrl = "mascot.webp";
let hostQrUrl = "host.webp";
const DEFAULT_WECHAT_PAY_QR_URL = "https://cknyzylkpravkntgqcgf.supabase.co/storage/v1/object/public/shop-assets/brand/wechat-qr_1796457888386_3d2c.png";
const DEFAULT_ALIPAY_QR_URL = "https://cknyzylkpravkntgqcgf.supabase.co/storage/v1/object/public/shop-assets/brand/alipay-qr_1796457813941_ifpz.jpg";
const CUSTOMER_PAY_QR_CACHE_KEY = "cod8_customer_pay_qr_cache_v1";
let wechatPayQrUrl = DEFAULT_WECHAT_PAY_QR_URL;
let alipayQrUrl = DEFAULT_ALIPAY_QR_URL;
let alipayJumpUrl = "";
let bankPhone = shopPhone;
let bankTransferInfo = "Т-Банк / Сбербанк";
let bankQrUrl = "";
const _preloadedPayQrUrls = new Set();

(function restoreCachedPayQrSettings() {
  try {
    const raw = localStorage.getItem(CUSTOMER_PAY_QR_CACHE_KEY);
    if (!raw) return;
    const c = JSON.parse(raw);
    if (!c || typeof c !== "object") return;
    if (c.wechat_pay_qr_url) wechatPayQrUrl = String(c.wechat_pay_qr_url);
    if (c.alipay_qr_url !== undefined) alipayQrUrl = String(c.alipay_qr_url || "");
    if (c.alipay_url !== undefined) alipayJumpUrl = String(c.alipay_url || "");
    if (c.bank_qr_url !== undefined) bankQrUrl = String(c.bank_qr_url || "");
  } catch (e) {}
})();

function preloadPaymentQrAssets() {
  [wechatPayQrUrl, alipayQrUrl, bankQrUrl].forEach(u => {
    const clean = safeHttpUrl(u);
    if (!clean || _preloadedPayQrUrls.has(clean)) return;
    _preloadedPayQrUrls.add(clean);
    try {
      const img = new Image();
      img.decoding = "async";
      img.src = clean;
    } catch (e) {}
  });
}
let activePayTab = lang === "ru" ? "bank" : "wechat";
let appliedCoupon = null;
let couponUserOptedOut = false;

const urlParams = new URLSearchParams(window.location.search);
const urlTable = urlParams.get("table");
const DEBUG_SESSION_KEY = "ymg_debug_authed";
const DEBUG_PWD_KEY = "ymg_debug_pwd";

function initDebugMode() {
  try { localStorage.removeItem("ymg_debug_mode"); } catch (e) {}
  const p = urlParams.get("debug");
  if (p === "0" || p === "false") {
    if (typeof setGlobalDebugMode === "function") setGlobalDebugMode(false);
    try {
      sessionStorage.removeItem(DEBUG_SESSION_KEY);
      sessionStorage.removeItem(DEBUG_PWD_KEY);
    } catch (e) {}
    return false;
  }
  if (typeof getGlobalDebugMode === "function") {
    return getGlobalDebugMode();
  }
  return sessionStorage.getItem(DEBUG_SESSION_KEY) === "1";
}
let isDebugMode = initDebugMode();

function getDebugSessionPassword() {
  try { return sessionStorage.getItem(DEBUG_PWD_KEY) || ""; } catch (e) { return ""; }
}

function renderDebugBanner() {
  const banner = document.getElementById("debugModeBanner");
  if (!banner) return;
  const t = I18N[lang];
  document.getElementById("debugBannerText").textContent = t.debugBannerText;
  const cleanupBtn = document.getElementById("debugCleanupBtn");
  if (cleanupBtn) {
    cleanupBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg> ${t.debugCleanupBtn || "删除调试单"}`;
  }
  document.getElementById("debugExitBtn").textContent = t.debugExitBtn;
  banner.classList.toggle("show", !!isDebugMode);
}

async function cleanupCustomerDebugData() {
  if (!isDebugMode) return;
  const t = I18N[lang];
  if (!confirm(t.debugCleanupConfirm || "确定要删除全部调试单及统计数据吗？")) return;
  try {
    const pwd = getDebugSessionPassword();
    const res = await fetch(`${SUPABASE_URL}/rpc/cleanup_all_debug_data`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_password: pwd || null })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data && (data.error || data.message)) || `HTTP ${res.status}`);
    }
    if (typeof loadMyOrders === "function") loadMyOrders().catch(() => {});
    if (typeof showToast === "function") {
      showToast(`${t.debugCleanupDone || "已删除调试单"} (${Number(data.deleted_orders || 0)})`);
    } else {
      alert(`${t.debugCleanupDone || "已删除调试单"} (${Number(data.deleted_orders || 0)})`);
    }
  } catch (e) {
    alert((t.debugCleanupFail || "删除调试单失败：") + (e.message || ""));
  }
}

function setDebugMode(enabled, verifiedPwd = "", opts = {}) {
  const fromSync = Boolean(opts && opts.fromSync);
  isDebugMode = !!enabled;
  if (!fromSync && typeof setGlobalDebugMode === "function") {
    setGlobalDebugMode(isDebugMode);
  }
  try {
    if (isDebugMode) {
      sessionStorage.setItem(DEBUG_SESSION_KEY, "1");
      if (verifiedPwd) sessionStorage.setItem(DEBUG_PWD_KEY, verifiedPwd);
    } else {
      sessionStorage.removeItem(DEBUG_SESSION_KEY);
      sessionStorage.removeItem(DEBUG_PWD_KEY);
    }
  } catch (e) {}
  renderDebugBanner();
}

if (typeof subscribeGlobalDebugMode === "function") {
  subscribeGlobalDebugMode((enabled) => {
    if (Boolean(enabled) === Boolean(isDebugMode)) return;
    setDebugMode(enabled, "", { fromSync: true });
  });
}

function exitDebugMode() {
  setDebugMode(false);
  try {
    const u = new URL(window.location.href);
    if (u.searchParams.has("debug")) {
      u.searchParams.delete("debug");
      window.history.replaceState({}, "", u.toString());
    }
  } catch (e) {}
}

function openDebugAuthModal() {
  const modal = document.getElementById("debugAuthModal");
  if (!modal) return;
  const t = I18N[lang];
  document.getElementById("debugAuthTitle").textContent = t.debugAuthTitle;
  document.getElementById("debugAuthHint").textContent = t.debugAuthHint;
  const inputEl = document.getElementById("debugAuthInput");
  inputEl.placeholder = t.debugAuthPh;
  inputEl.value = "";
  document.getElementById("debugAuthErr").textContent = "";
  document.getElementById("btnDebugAuthCancel").textContent = t.spiceCancel;
  const btnEl = document.getElementById("btnDebugAuthSubmit");
  btnEl.disabled = false;
  btnEl.textContent = t.debugAuthSubmit;
  modal.classList.add("open");
  setTimeout(() => inputEl.focus(), 60);
}

function closeDebugAuthModal() {
  const modal = document.getElementById("debugAuthModal");
  if (modal) modal.classList.remove("open");
}

async function submitDebugAuth() {
  const t = I18N[lang];
  const inputEl = document.getElementById("debugAuthInput");
  const errEl = document.getElementById("debugAuthErr");
  const btnEl = document.getElementById("btnDebugAuthSubmit");
  const pwd = (inputEl ? inputEl.value : "").trim();
  errEl.textContent = "";
  if (!pwd) {
    errEl.textContent = t.debugAuthEmptyErr;
    inputEl?.focus();
    return;
  }
  btnEl.disabled = true;
  btnEl.textContent = t.debugAuthChecking;
  try {
    const res = await fetch(`${SUPABASE_URL}/rpc/verify_debug_password`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_password: pwd })
    });
    if (res.status === 404) {
      errEl.textContent = t.debugAuthSqlErr;
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || data.ok !== true) {
      if (data && data.error === "NOT_CONFIGURED") {
        errEl.textContent = t.debugAuthNotCfgErr;
      } else if (data && data.error === "TOO_MANY_ATTEMPTS") {
        const waitSec = Number(data.retry_after || 0);
        errEl.textContent = waitSec > 0
          ? `${t.debugAuthWrongErr} (${waitSec}s)`
          : t.debugAuthWrongErr;
      } else {
        errEl.textContent = t.debugAuthWrongErr;
      }
      inputEl?.select();
      return;
    }
    setDebugMode(true, pwd);
    closeDebugAuthModal();
  } catch (e) {
    errEl.textContent = t.netErr;
  } finally {
    btnEl.disabled = false;
    btnEl.textContent = t.debugAuthSubmit;
  }
}

function bindDebugSecretTap() {
  const target = document.getElementById("shopTitle");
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
      if (isDebugMode) {
        exitDebugMode();
        alert(I18N[lang].debugOffMsg);
      } else {
        openDebugAuthModal();
      }
    }
  });
}

function toRmb(rub) {
  if (!cnyToRubRate || cnyToRubRate <= 0) return "0.00";
  return (rub / cnyToRubRate).toFixed(2);
}

function getField(item, field) {
  if (lang === "zh") return item[field + "_zh"] || item[field] || "";
  return item[field] || item[field + "_zh"] || "";
}

function setLang(newLang) {
  lang = newLang;
  localStorage.setItem("lang", lang);
  applyStaticText();
  renderCategories();
  renderMenu();
  updateCartBar();
  renderPoolShowcase();
  renderFixedStoreStrip();
  renderStoreFooterCard();
  renderLotteryBanner();
  if (document.getElementById("lotteryModal").classList.contains("open")) {
    renderMyOrdersList();
  }
  if (typeof syncMemberNavUi === "function") syncMemberNavUi();
  if (document.getElementById("memberPortalModal")?.classList.contains("open") && typeof renderMemberPortal === "function") {
    renderMemberPortal();
  }
  if (document.getElementById("cartModal").classList.contains("open") &&
      document.getElementById("checkoutFormBox").style.display !== "none") {
    renderDiningModeTabs();
    onTableSelectChange();
    renderCheckoutSummary();
  }
  if (activeSuccessOrder) {
    refreshSuccessLotteryBox();
    if (document.getElementById("orderSuccessBox").style.display !== "none") {
      syncOrderDetailPayStepUi();
      if (activeSuccessOrder.is_courier && typeof renderSuccessCourierSlot === "function") {
        renderSuccessCourierSlot();
      }
      const modePillEl = document.getElementById("successOrderModePill");
      if (modePillEl) {
        const tCur = I18N[lang];
        modePillEl.textContent = activeSuccessOrder.is_courier
          ? tCur.orderModeTagCourier
          : (activeSuccessOrder.is_takeaway ? tCur.orderModeTagTakeaway : tCur.orderModeTagDinein);
      }
    }
  }
}

function setCustomerPageTab(tab) {
  const isStore = tab === "store";
  const menuPane = document.getElementById("menuTabPane");
  const storePane = document.getElementById("storeTabPane");
  const btnMenu = document.getElementById("subTabMenu");
  const btnStore = document.getElementById("subTabStore");
  if (menuPane) menuPane.style.display = isStore ? "none" : "flex";
  if (storePane) storePane.style.display = isStore ? "block" : "none";
  if (btnMenu) btnMenu.classList.toggle("active", !isStore);
  if (btnStore) btnStore.classList.toggle("active", isStore);
}

function toggleCouponDrawer() {
  const wrap = document.getElementById("couponInputWrap");
  if (!wrap) return;
  const isHidden = wrap.style.display === "none" || !wrap.style.display;
  wrap.style.display = isHidden ? "block" : "none";
  if (isHidden) {
    const pricing = getCheckoutPricing();
    if (!pricing.availCoupons.length) {
      setTimeout(() => document.getElementById("couponCodeInput")?.focus(), 40);
    }
  }
}

function applyStaticText() {
  const t = I18N[lang];
  document.documentElement.lang = lang === "ru" ? "ru" : "zh-CN";
  document.title = lotteryEnabled
    ? (lang === "ru" ? `${t.shopTitle} · Онлайн-заказ и розыгрыш` : `${t.shopTitle} · 在线点餐 & 消费抽奖`)
    : (lang === "ru" ? `${t.shopTitle} · Онлайн-заказ` : `${t.shopTitle} · 在线点餐`);
  document.getElementById("btnRu").classList.toggle("active", lang === "ru");
  document.getElementById("btnZh").classList.toggle("active", lang === "zh");
  const hdrTitle = document.getElementById("headerBrandTitle");
  if (hdrTitle) hdrTitle.textContent = t.shopTitle;
  document.getElementById("shopTitle").textContent = t.shopTitle;
  const tbEl = document.getElementById("tableBadge");
  if (tbEl) {
    const showTableBadge = Boolean(dineinEnabled && urlTable);
    tbEl.textContent = showTableBadge ? (t.tablePrefix + urlTable) : "";
    tbEl.style.display = showTableBadge ? "inline-flex" : "none";
  }
  const lotteryNavBtn = document.getElementById("btnLotteryNav");
  if (lotteryNavBtn) lotteryNavBtn.style.display = lotteryEnabled ? "" : "none";
  if (typeof syncMemberNavUi === "function") syncMemberNavUi();
  const subMenuBtn = document.getElementById("subTabMenu");
  const subStoreBtn = document.getElementById("subTabStore");
  if (subMenuBtn) subMenuBtn.textContent = t.tabMenu;
  if (subStoreBtn) subStoreBtn.textContent = lotteryEnabled ? t.tabStore : (t.tabStorePlain || t.tabStore);
  const returnMenuBtn = document.getElementById("btnSuccessReturnMenu");
  if (returnMenuBtn) {
    returnMenuBtn.textContent = lotteryEnabled ? t.closeSuccessKeepOrder : (t.closeSuccessNoLottery || t.closeSuccessKeepOrder);
  }
  const orderCardTitle = document.getElementById("checkoutOrderCardTitle");
  if (orderCardTitle) orderCardTitle.textContent = t.checkoutOrderCardTitle;
  document.getElementById("cartViewText").textContent = t.viewCart;
  document.getElementById("drawerTitle").textContent = t.viewCart;
  document.getElementById("btnClearCart").textContent = t.clearCart;
  document.getElementById("btnDrawerClose").textContent = t.back;
  document.getElementById("btnDrawerCheckout").textContent = t.checkout;
  document.getElementById("openCartBtn").textContent = t.checkout;
  document.getElementById("modalTitle").textContent = t.yourOrder;
  document.getElementById("labelTable").textContent = dineinEnabled ? t.labelDiningMode : (t.labelDiningModeNoDinein || t.labelDiningMode);
  document.getElementById("labelNick").textContent = t.labelNick;
  document.getElementById("btnRandomNick").innerHTML = t.randomNick;
  document.getElementById("nickHint").textContent = t.nickHint;
  if (typeof syncCheckoutIdentityUi === "function") syncCheckoutIdentityUi();
  updatePhoneFieldMeta();
  document.getElementById("labelNote").textContent = t.labelNote;
  document.getElementById("noteInput").placeholder = t.phNote;
  const labelCouponEl = document.getElementById("labelCoupon");
  const couponInputEl = document.getElementById("couponCodeInput");
  const btnCouponEl = document.getElementById("btnApplyCoupon");
  if (labelCouponEl) labelCouponEl.innerHTML = t.labelCoupon;
  if (couponInputEl) couponInputEl.placeholder = lotteryEnabled ? t.phCoupon : (t.phCouponNoLottery || t.phCoupon);
  if (btnCouponEl) btnCouponEl.textContent = appliedCoupon ? t.btnClearCoupon : t.btnApplyCoupon;
  updateCouponPreviewMsg();
  document.getElementById("submitBtn").textContent = t.submit;
  const lotNavText = document.getElementById("lotteryNavText");
  if (lotNavText) lotNavText.textContent = t.lotteryNav.replace(/^🎁\s*/, "");
  document.getElementById("lotteryBannerBtn").textContent = t.bannerBtn;
  document.getElementById("lotteryModalTitle").innerHTML = t.lotteryModalTitle;
  document.getElementById("btnRefreshLottery").innerHTML = t.refreshBtn;
  document.getElementById("recoveryTitle").textContent = t.recoveryTitle;
  document.getElementById("recoveryHint").textContent = t.recoveryHint;
  renderDebugBanner();
  document.getElementById("recOrderNo").placeholder = t.phOrderNo;
  document.getElementById("recPin").placeholder = t.phPin;
  document.getElementById("btnRecoverOrder").textContent = t.recoverBtn;
  document.getElementById("btnCloseLottery").textContent = t.closeBtn;
  const ordNavText = document.getElementById("ordersNavText");
  if (ordNavText) ordNavText.textContent = t.ordersNav.replace(/^📋\s*/, "");
  const ordModalTitle = document.getElementById("ordersModalTitle");
  if (ordModalTitle) ordModalTitle.innerHTML = t.ordersModalTitle;
  const ordRefreshBtn = document.getElementById("btnRefreshOrders");
  if (ordRefreshBtn) ordRefreshBtn.innerHTML = t.refreshBtn;
  const ordRecBox = document.getElementById("ordersRecoveryBox");
  if (ordRecBox) ordRecBox.style.display = lotteryEnabled ? "" : "none";
  const ordRecTitle = document.getElementById("ordersRecTitle");
  if (ordRecTitle) ordRecTitle.textContent = t.recoveryTitle;
  const ordRecHint = document.getElementById("ordersRecHint");
  if (ordRecHint) ordRecHint.textContent = t.recoveryHint;
  const ordRecNo = document.getElementById("ordersRecOrderNo");
  if (ordRecNo) ordRecNo.placeholder = t.phOrderNo;
  const ordRecPin = document.getElementById("ordersRecPin");
  if (ordRecPin) ordRecPin.placeholder = t.phPin;
  const ordRecBtn = document.getElementById("btnRecoverFromOrders");
  if (ordRecBtn) ordRecBtn.textContent = t.recoverBtn;
  const ordCloseBtn = document.getElementById("btnCloseOrders");
  if (ordCloseBtn) ordCloseBtn.textContent = t.closeBtn;
  if (typeof renderActiveOrderBanner === "function") renderActiveOrderBanner();
  renderTableSelect();
  renderDiningModeTabs();
  onTableSelectChange();
  renderStoreFooterCard();
  renderFixedStoreStrip();
  document.getElementById("storeModalTitle").innerHTML = t.storeCardTitle;
  document.getElementById("btnCloseStoreModal").textContent = t.closeBtn;
  if (spicePickerTarget && document.getElementById("spicePickerModal").classList.contains("open")) {
    renderSpicePickerModal();
  }
  if (document.getElementById("cartDrawerModal").classList.contains("open")) {
    renderCartDrawer();
  }
  if (document.getElementById("cartModal").classList.contains("open") &&
      document.getElementById("checkoutFormBox").style.display !== "none") {
    renderCheckoutSummary();
  }
}

function renderTableSelect() {
  const t = I18N[lang];
  const sel = document.getElementById("tableSelect");
  const prevVal = sel.value;
  let html = "";
  for (let i = 1; i <= 10; i++) {
    html += `<option value="${i}号桌">${t.tableOption(i)}</option>`;
  }
  sel.innerHTML = html;
  if (prevVal && prevVal.endsWith("号桌")) {
    sel.value = prevVal;
  } else if (urlTable && Number(urlTable) >= 1 && Number(urlTable) <= 10) {
    sel.value = `${urlTable}号桌`;
  }
}

function getPackagingFeeForMode(mode = diningMode) {
  return (mode === "takeaway" || mode === "courier") ? Math.max(0, Math.round(Number(packagingFee) || 0)) : 0;
}

function renderDiningModeTabs() {
  const el = document.getElementById("diningModeTabs");
  if (!el) return;
  if (!dineinEnabled && diningMode === "dinein") {
    diningMode = "takeaway";
  }
  const t = I18N[lang];
  const fee = Math.max(0, Math.round(Number(packagingFee) || 0));
  const feeTag = fee > 0 ? `<span class="mode-tab-fee">${t.modeFeeSub(fee)}</span>` : "";
  const modes = [
    ...(dineinEnabled ? [{ id: "dinein", label: t.modeDinein, feeHtml: "" }] : []),
    { id: "takeaway", label: t.modeTakeaway, feeHtml: feeTag },
    { id: "courier", label: t.modeCourier, feeHtml: feeTag }
  ];
  el.style.gridTemplateColumns = `repeat(${modes.length}, minmax(0, 1fr))`;
  el.innerHTML = modes.map(m =>
    `<button type="button" class="mode-tab ${diningMode === m.id ? 'active' : ''}" onclick="setDiningMode('${m.id}')"><span class="mode-tab-main">${m.label}</span>${m.feeHtml}</button>`
  ).join("");
}

function setDiningMode(mode) {
  if (mode === "dinein" && !dineinEnabled) {
    mode = "takeaway";
  }
  userPickedDiningMode = true;
  diningMode = mode;
  renderDiningModeTabs();
  onTableSelectChange();
  renderCheckoutSummary();
}

function dishAllowsSpice(item) {
  if (!item) return false;
  if (item.has_spice === true) return true;
  if (item.has_spice === false) return false;
  return /黄焖|Тушён/i.test(`${item.category_zh || ""} ${item.category || ""}`);
}

function getSpiceLabel(spiceKey) {
  if (!spiceKey) return "";
  const opt = SPICE_OPTIONS.find(o => o.key === spiceKey);
  if (!opt) return spiceKey;
  return lang === "zh" ? opt.zh : opt.ru;
}

function getCartKey(id, spice = "") {
  return spice ? `${id}__${spice}` : String(id);
}

function getItemEntries(id) {
  return Object.entries(cart).filter(([, e]) => e && e.id == id && e.qty > 0);
}

function getItemTotalQty(id) {
  return getItemEntries(id).reduce((sum, [, e]) => sum + (e.qty || 0), 0);
}

function refreshCartViews() {
  renderMenu();
  updateCartBar();
  if (document.getElementById("cartDrawerModal").classList.contains("open")) {
    renderCartDrawer();
  }
  if (document.getElementById("cartModal").classList.contains("open") &&
      document.getElementById("checkoutFormBox").style.display !== "none") {
    renderCheckoutSummary();
  }
}

function renderSpicePickerModal() {
  if (!spicePickerTarget) return;
  const item = menuData.find(i => i.id == spicePickerTarget.id);
  if (!item) return;
  const t = I18N[lang];
  const imgEl = document.getElementById("spicePickerDishImg");
  if (imgEl) {
    if (item.image_url) {
      imgEl.src = item.image_url;
      imgEl.style.display = "block";
    } else {
      imgEl.style.display = "none";
    }
  }
  document.getElementById("spicePickerDishName").textContent = getField(item, "name");
  document.getElementById("spicePickerTitle").textContent = spicePickerTarget.existingKey ? t.spicePickerChange : t.spicePickerTitle;
  document.getElementById("spicePortionLabel").textContent = t.specPortionLabel;
  document.getElementById("spicePortionRow").innerHTML = `
    <button type="button" class="spec-chip active">
      <span>${t.specPortionOne}</span>
      <span class="spec-chip-price">${item.price} ₽</span>
    </button>
  `;
  document.getElementById("spiceLevelLabel").textContent = t.specLevelLabel;
  const currentSpice = spicePickerTarget.selectedSpice || SPICE_OPTIONS[0].key;
  spicePickerTarget.selectedSpice = currentSpice;
  document.getElementById("spicePickerGrid").innerHTML = SPICE_OPTIONS.map(opt => `
    <button type="button" class="spec-chip ${currentSpice === opt.key ? 'active' : ''}" onclick="selectDishSpiceOption('${opt.key}')">
      ${lang === "zh" ? opt.zh : opt.ru}
    </button>
  `).join("");
  const sumEl = document.getElementById("spiceSelectedSummary");
  if (sumEl) {
    sumEl.innerHTML = `${t.specSelectedPrefix} <b>${t.specPortionOne}、${escHtml(getSpiceLabel(currentSpice))}</b>`;
  }
  document.getElementById("spicePickerPrice").textContent = `${item.price} ₽`;
  document.getElementById("spicePickerRmb").textContent = `(≈ ¥${toRmb(item.price)})`;
  document.getElementById("btnConfirmSpicePick").textContent = spicePickerTarget.existingKey ? t.specSaveChange : t.specAddToCart;
}

function openSpicePicker(id, existingKey = null) {
  const item = menuData.find(i => i.id == id);
  if (!item) return;
  const currentSpice = existingKey && cart[existingKey] ? cart[existingKey].spice : SPICE_OPTIONS[0].key;
  spicePickerTarget = { id: item.id, existingKey, selectedSpice: currentSpice };
  renderSpicePickerModal();
  document.getElementById("spicePickerModal").classList.add("open");
}

function closeSpicePicker() {
  spicePickerTarget = null;
  document.getElementById("spicePickerModal").classList.remove("open");
}

function selectDishSpiceOption(spiceKey) {
  if (!spicePickerTarget) return;
  spicePickerTarget.selectedSpice = spiceKey;
  renderSpicePickerModal();
}

function confirmDishSpicePick() {
  if (!spicePickerTarget) return;
  const { id, existingKey, selectedSpice } = spicePickerTarget;
  const spiceKey = selectedSpice || SPICE_OPTIONS[0].key;
  const newKey = getCartKey(id, spiceKey);
  if (existingKey && cart[existingKey]) {
    const moveQty = cart[existingKey].qty;
    if (existingKey !== newKey) {
      delete cart[existingKey];
      if (!cart[newKey]) cart[newKey] = { id, spice: spiceKey, qty: 0 };
      cart[newKey].qty += moveQty;
    }
  } else {
    if (!cart[newKey]) cart[newKey] = { id, spice: spiceKey, qty: 0 };
    cart[newKey].qty += 1;
  }
  closeSpicePicker();
  refreshCartViews();
}

function fillRandomNick() {
  const pool = CUTE_NICKS[lang] || CUTE_NICKS.zh;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  document.getElementById("nickInput").value = pick;
}

function applyBrandAssets() {
  const mUrl = mascotUrl || "mascot.png";
  const hImg = document.getElementById("headerMascotImg");
  const svgChick = document.getElementById("svgChick");
  if (hImg) {
    hImg.style.display = "";
    hImg.src = mUrl;
    if (svgChick) svgChick.style.display = "none";
  }
  const heroImg = document.getElementById("heroMascotImg");
  if (heroImg) heroImg.src = mUrl;
  const cartImg = document.getElementById("cartMascotImg");
  if (cartImg) cartImg.src = mUrl;
  document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach(el => {
    el.href = mUrl;
  });
}

function getCustomerCategoryKey(item) {
  const zh = String((item && item.category_zh) || "").trim();
  if (zh) return zh;
  const ru = String((item && item.category) || "").trim();
  return ru || "Другое";
}

function sortMenuData() {
  if (!Array.isArray(menuData) || menuData.length === 0) return;
  const rankMap = new Map();
  if (Array.isArray(categoryOrder)) {
    categoryOrder.forEach((cat, idx) => rankMap.set(String(cat || "").trim(), idx));
  }
  const getCatRank = (item) => {
    const key = getCustomerCategoryKey(item);
    if (rankMap.has(key)) return rankMap.get(key);
    const ru = String((item && item.category) || "").trim() || "Другое";
    if (rankMap.has(ru)) return rankMap.get(ru);
    return Number.MAX_SAFE_INTEGER;
  };
  menuData.sort((a, b) => {
    const ra = getCatRank(a);
    const rb = getCatRank(b);
    if (ra !== rb) return ra - rb;
    const sa = Number.isFinite(Number(a.sort_order)) ? Number(a.sort_order) : Number(a.id || 0);
    const sb = Number.isFinite(Number(b.sort_order)) ? Number(b.sort_order) : Number(b.id || 0);
    if (sa !== sb) return sa - sb;
    return Number(a.id || 0) - Number(b.id || 0);
  });
}

const CUSTOMER_MENU_CACHE_KEY = "cod8_customer_menu_cache_v1";
const CUSTOMER_MENU_VER_KEY = "cod8_customer_menu_ver_v1";
let remoteMenuVersion = "";

async function loadRate() {
  try {
    const keys = [
      "menu_version", "cny_to_rub", "shop_hours", "shop_address", "shop_phone",
      "shop_metro_zh", "shop_metro_ru", "shop_lat", "shop_lon", "telegram_url",
      "dinein_enabled",
      "lottery_enabled", "lottery_min_amount", "lottery_recharge_enabled", "lottery_new_customer_enabled",
      "packaging_fee", "category_order",
      "mascot_url", "host_qr_url", "wechat_pay_qr_url", "alipay_qr_url", "alipay_url",
      "bank_phone", "bank_transfer_info", "bank_qr_url"
    ];
    const res = await fetch(`${SUPABASE_URL}/settings?select=key,value&key=in.(${keys.join(",")})`, { headers: HEADERS });
    if (res.ok) {
      const rows = await res.json();
      let foundDineinSetting = false;
      rows.forEach(r => {
        if (r.key === "menu_version" && r.value) remoteMenuVersion = String(r.value);
        if (r.key === "cny_to_rub" && parseFloat(r.value) > 0) cnyToRubRate = parseFloat(r.value);
        if (r.key === "shop_hours" && r.value) shopHours = r.value;
        if (r.key === "shop_address" && r.value) shopAddress = r.value;
        if (r.key === "shop_phone" && r.value) shopPhone = r.value;
        if (r.key === "shop_metro_zh" && r.value) shopMetroZh = r.value;
        if (r.key === "shop_metro_ru" && r.value) shopMetroRu = r.value;
        if (r.key === "shop_lat" && r.value) shopLat = r.value;
        if (r.key === "shop_lon" && r.value) shopLon = r.value;
        if (r.key === "telegram_url") telegramUrl = r.value || "";
        if (r.key === "dinein_enabled") {
          foundDineinSetting = true;
          dineinEnabled = r.value === "true";
        }
        if (r.key === "lottery_enabled") lotteryEnabled = r.value === "true";
        if (r.key === "lottery_recharge_enabled") lotteryRechargeEnabled = r.value === "true";
        if (r.key === "lottery_new_customer_enabled") lotteryNewCustEnabled = r.value === "true";
        if (r.key === "lottery_min_amount" && r.value !== undefined && r.value !== "" && !isNaN(Number(r.value))) {
          lotteryMinAmount = Math.max(0, Number(r.value));
        }
        if (r.key === "packaging_fee" && r.value !== undefined && r.value !== "" && !isNaN(Number(r.value))) {
          packagingFee = Math.max(0, Math.round(Number(r.value)));
        }
        if (r.key === "category_order") {
          try {
            const parsed = JSON.parse(r.value || "[]");
            if (Array.isArray(parsed)) categoryOrder = parsed;
          } catch (e) {}
        }
        if (r.key === "mascot_url") mascotUrl = r.value || "mascot.webp";
        if (r.key === "host_qr_url") hostQrUrl = r.value || "host.webp";
        if (r.key === "wechat_pay_qr_url") wechatPayQrUrl = r.value || DEFAULT_WECHAT_PAY_QR_URL;
        if (r.key === "alipay_qr_url") alipayQrUrl = r.value || "";
        if (r.key === "alipay_url") alipayJumpUrl = r.value || "";
        if (r.key === "bank_phone" && r.value) bankPhone = r.value;
        if (r.key === "bank_transfer_info" && r.value !== undefined) bankTransferInfo = r.value;
        if (r.key === "bank_qr_url") bankQrUrl = r.value || "";
      });
      try {
        localStorage.setItem(CUSTOMER_PAY_QR_CACHE_KEY, JSON.stringify({
          wechat_pay_qr_url: wechatPayQrUrl,
          alipay_qr_url: alipayQrUrl,
          alipay_url: alipayJumpUrl,
          bank_qr_url: bankQrUrl
        }));
      } catch (e) {}
      preloadPaymentQrAssets();
      if (!foundDineinSetting) dineinEnabled = false;
      if (!dineinEnabled && diningMode === "dinein") {
        diningMode = "takeaway";
      } else if (dineinEnabled && urlTable && !userPickedDiningMode) {
        diningMode = "dinein";
      }
      applyBrandAssets();
      sortMenuData();
      renderCategories();
      renderMenu();
      updateCartBar();
      renderPoolShowcase();
      renderFixedStoreStrip();
      renderStoreFooterCard();
      applyStaticText();
      if (typeof renderLotteryBanner === "function") renderLotteryBanner();
      if (typeof maybeAutoTriggerNewCustomerLottery === "function") {
        setTimeout(() => maybeAutoTriggerNewCustomerLottery(), 650);
      }
      if (document.getElementById("storeInfoModal").classList.contains("open")) {
        document.getElementById("storeModalBody").innerHTML = buildStoreDetailsHtml(true);
      }
      if (document.getElementById("cartModal").classList.contains("open") &&
          document.getElementById("checkoutFormBox").style.display !== "none") {
        renderDiningModeTabs();
        onTableSelectChange();
        renderCheckoutSummary();
      }
      if (activeSuccessOrder && document.getElementById("orderSuccessBox").style.display !== "none") {
        syncOrderDetailPayStepUi();
        if (activeSuccessOrder.is_courier && typeof renderSuccessCourierSlot === "function") {
          renderSuccessCourierSlot();
        }
      }
    }
  } catch (e) {}
}

function buildLocalizedAddressSuffix(rawLandmark) {
  const inner = String(rawLandmark || "").replace(/^[（(]|[）)]$/g, "").trim();
  let landmarkText = inner;
  if (lang !== "zh") {
    if (/张亮麻辣烫旁/.test(inner)) landmarkText = "рядом с Чжанлян Малатан";
    else if (/张亮麻辣烫/.test(inner)) landmarkText = inner.replace(/张亮麻辣烫/g, "Чжанлян Малатан");
    else if (/[\u4e00-\u9fff]/.test(inner)) landmarkText = "";
  }
  const metroRaw = lang === "zh" ? shopMetroZh : shopMetroRu;
  const metroClean = lang === "zh"
    ? String(metroRaw || "").trim()
    : String(metroRaw || "").replace(/[()（）]/g, " ").replace(/\s+/g, " ").trim();
  const parts = [metroClean, landmarkText].filter(Boolean);
  if (parts.length === 0) return "";
  return lang === "zh" ? `（${parts.join(" · ")}）` : ` (${parts.join(" · ")})`;
}

function buildStoreDetailsHtml(largeQr) {
  const t = I18N[lang];
  const qrClass = largeQr ? "store-qr-large" : "wechat-qr-mini";
  const telHref = shopPhone.replace(/[^\d+]/g, "");
  const addrParts = splitAddressAndLandmark(shopAddress);
  const suffixText = buildLocalizedAddressSuffix(addrParts.landmark);
  const mapUrl = escHtml(getYandexMapsUrl());
  const isAndroidMap = /android/i.test(navigator.userAgent || "");
  const mapTarget = isAndroidMap ? "" : 'target="_blank" rel="noopener"';
  return `
    <div class="store-info-lines">
      <div>${t.storeAddressPrefix} <a href="${mapUrl}" ${mapTarget} onclick="return openYandexMapsApp(event)" class="store-map-link">${escHtml(addrParts.main)}</a>${suffixText ? `<span class="store-addr-landmark">${escHtml(suffixText)}</span>` : ""} <a href="${mapUrl}" ${mapTarget} onclick="return openYandexMapsApp(event)" class="store-map-pill">${t.openMapPill}</a></div>
      <div>${t.storeHoursLabel} <b>${escHtml(shopHours)}</b></div>
      <div>${t.storePhoneLabel} <a href="tel:${telHref}">${escHtml(shopPhone)}</a></div>
    </div>
    <div class="store-community-row" style="${largeQr ? 'flex-direction:column;text-align:center;' : ''}">
      <div style="text-align:center;">
        <div style="font-size:12px;font-weight:700;color:#B45309;margin-bottom:4px;">${t.hostQrTitle}</div>
        ${(() => {
          const rawQr = String(hostQrUrl || "").trim();
          const safeQr = (safeHttpUrl(rawQr) || (/^[a-z0-9_.\-/]+\.(?:png|jpe?g|webp|gif)$/i.test(rawQr) ? rawQr : "")) || "host.webp";
          return `<img src="${escHtml(safeQr)}" alt="店主微信二维码" class="${qrClass}" loading="lazy" decoding="async" onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='host.png';return;}this.style.display='none';this.nextElementSibling.style.display='block';" />`;
        })()}
        <div style="display:none;font-size:11px;color:#94a3b8;padding:6px;">(可在后台「图片与收款」上传店主微信二维码)</div>
      </div>
      <div style="flex:1;min-width:180px;">
        <div style="font-size:12px;color:#64748b;margin-bottom:6px;">${largeQr ? t.hostQrHint : (lotteryEnabled ? t.storeCommunityTip : (t.storeCommunityTipNoLottery || t.storeCommunityTip))}</div>
        ${safeHttpUrl(telegramUrl) ? `<a href="${escHtml(safeHttpUrl(telegramUrl))}" target="_blank" rel="noopener" class="btn-tg">${t.storeTgBtn}</a>` : ""}
      </div>
    </div>
  `;
}

function renderStoreFooterCard() {
  const el = document.getElementById("storeFooterCard");
  if (!el) return;
  const t = I18N[lang];
  el.innerHTML = `<h3>${t.storeCardTitle}</h3>` + buildStoreDetailsHtml(false);
}

function renderFixedStoreStrip() {
  const t = I18N[lang];
  const metroText = lang === "zh" ? shopMetroZh : shopMetroRu;
  const hrsEl = document.getElementById("heroStoreHours");
  const noticeEl = document.getElementById("heroStoreNotice");
  if (hrsEl) hrsEl.innerHTML = `${UI_ICO.clock} ${escHtml(shopHours)}`;
  if (noticeEl) {
    const addrParts = splitAddressAndLandmark(shopAddress);
    const suffixText = buildLocalizedAddressSuffix(addrParts.landmark);
    const mapUrl = escHtml(getYandexMapsUrl());
    const isAndroidMap = /android/i.test(navigator.userAgent || "");
    const mapTarget = isAndroidMap ? "" : 'target="_blank" rel="noopener"';
    noticeEl.innerHTML = `<a href="${mapUrl}" ${mapTarget} onclick="return openYandexMapsApp(event)" class="hero-addr-link">${UI_ICO.pin} ${escHtml(addrParts.main)}</a>${suffixText ? `<span class="hero-addr-landmark">${escHtml(suffixText)}</span>` : ""}`;
  }
  const el = document.getElementById("fixedStoreStrip");
  if (!el) return;
  el.innerHTML = `
    <span class="fixed-store-strip-text">${t.fixedStripText(shopHours, metroText, shopPhone)}</span>
    <button type="button" class="fixed-store-strip-btn">${t.fixedStripBtn}</button>
  `;
}

function openStoreInfoModal() {
  const t = I18N[lang];
  document.getElementById("storeModalTitle").innerHTML = t.storeCardTitle;
  document.getElementById("storeModalBody").innerHTML = buildStoreDetailsHtml(true);
  document.getElementById("btnCloseStoreModal").textContent = t.closeBtn;
  document.getElementById("storeInfoModal").classList.add("open");
}

function closeStoreInfoModal() {
  document.getElementById("storeInfoModal").classList.remove("open");
}

let activeSuccessOrder = null;
let successPollTimer = null;
let syncedOrders = [];

async function loadMenu() {
  // 1) 优先从 localStorage 0ms 秒开渲染缓存菜单
  let hasCachedMenu = false;
  let cachedVer = "";
  try {
    cachedVer = localStorage.getItem(CUSTOMER_MENU_VER_KEY) || "";
    const rawCache = localStorage.getItem(CUSTOMER_MENU_CACHE_KEY);
    if (rawCache) {
      const parsed = JSON.parse(rawCache);
      if (Array.isArray(parsed) && parsed.length > 0) {
        menuData = parsed;
        hasCachedMenu = true;
        sortMenuData();
        applyStaticText();
        renderCategories();
        renderMenu();
        updateCartBar();
      }
    }
  } catch (e) {}

  await Promise.all([loadRate(), loadPoolShowcase()]);

  // 若本地已有缓存且云端 menu_version 未变，直接跳过全量菜单拉取（0 流量）
  if (hasCachedMenu && remoteMenuVersion && cachedVer && remoteMenuVersion === cachedVer) {
    syncMyOrders();
    return;
  }

  try {
    const menuFields = "id,name,name_zh,price,category,category_zh,description,description_zh,image_url,available,is_hot,has_spice,is_addon,sort_order,visible_on_index";
    let res = await fetch(`${SUPABASE_URL}/menu?select=${menuFields}&order=sort_order.asc,id.asc`, { headers: HEADERS });
    if (!res.ok) {
      res = await fetch(`${SUPABASE_URL}/menu?select=*&order=id.asc`, { headers: HEADERS });
    }
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status} ${errBody}`);
    }
    menuData = await res.json();
    try {
      localStorage.setItem(CUSTOMER_MENU_CACHE_KEY, JSON.stringify(menuData));
      if (remoteMenuVersion) localStorage.setItem(CUSTOMER_MENU_VER_KEY, remoteMenuVersion);
    } catch (e) {}
    sortMenuData();
    applyStaticText();
    renderCategories();
    renderMenu();
    updateCartBar();
    syncMyOrders();
  } catch (e) {
    console.error("loadMenu error:", e);
    if (!hasCachedMenu) {
      document.getElementById("menuList").textContent =
        `Ошибка загрузки меню / 菜单加载失败（${e.message || "请检查网络连接后重试"}）`;
    }
  }
}

function isVisibleOnIndex(item) {
  return !!item && item.visible_on_index !== false;
}

function renderCategories() {
  const visibleMenu = menuData.filter(isVisibleOnIndex);
  const catMap = new Map();
  visibleMenu.forEach(i => {
    const catKey = getCustomerCategoryKey(i);
    const zhLabel = String(i.category_zh || "").trim() || catKey;
    const ruLabel = String(i.category || "").trim() || catKey;
    if (!catMap.has(catKey)) {
      catMap.set(catKey, { zh: zhLabel, ru: ruLabel });
    } else {
      const entry = catMap.get(catKey);
      if ((!entry.ru || entry.ru === catKey) && String(i.category || "").trim()) {
        entry.ru = String(i.category).trim();
      }
    }
  });
  const el = document.getElementById("categories");
  const hasHot = visibleMenu.some(i => i.is_hot && i.available);
  if (activeCatKey !== "ALL" && activeCatKey !== "__HOT__" && !catMap.has(activeCatKey)) {
    activeCatKey = "ALL";
  } else if (activeCatKey === "__HOT__" && !hasHot) {
    activeCatKey = "ALL";
  }
  let html = `<button class="cat-btn ${activeCatKey === 'ALL' ? 'active' : ''}" onclick="setCat('ALL')">${I18N[lang].all}</button>`;
  if (hasHot) {
    html += `<button class="cat-btn ${activeCatKey === '__HOT__' ? 'active' : ''}" onclick="setCat('__HOT__')">${I18N[lang].hotCategory}</button>`;
  }
  for (const [key, labels] of catMap.entries()) {
    const label = lang === "zh" ? labels.zh : (labels.ru || labels.zh);
    html += `<button class="cat-btn ${activeCatKey === key ? 'active' : ''}" data-cat-key="${escHtml(key)}" onclick="setCat(this.dataset.catKey)">${escHtml(label)}</button>`;
  }
  el.innerHTML = html;
}

function setCat(key) {
  activeCatKey = key;
  renderCategories();
  renderMenu();
}

function renderMenu() {
  const visibleMenu = menuData.filter(isVisibleOnIndex);
  const hotStripEl = document.getElementById("hotStripContainer");
  if (hotStripEl) {
    const hotPicks = visibleMenu.filter(i => i.is_hot && i.available && safeHttpUrl(i.image_url)).slice(0, 6);
    if (activeCatKey === "ALL" && hotPicks.length > 0) {
      hotStripEl.innerHTML = `
        <div class="hot-strip-wrap">
          <div class="hot-strip-title">${I18N[lang].hotSectionTitle}</div>
          <div class="hot-strip">
            ${hotPicks.map(item => `
              <div class="hot-mini-card">
                <img src="${escHtml(safeHttpUrl(item.image_url))}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'" />
                <div class="hot-mini-body">
                  <div class="hot-mini-name">${escHtml(getField(item, "name"))}</div>
                  <div class="hot-mini-foot">
                    <span class="hot-mini-price">${Number(item.price || 0)} ₽</span>
                    <button type="button" class="hot-mini-add" onclick="onMenuPlusClick(${Number(item.id)})">+</button>
                  </div>
                </div>
              </div>
            `).join("")}
          </div>
        </div>
      `;
    } else {
      hotStripEl.innerHTML = "";
    }
  }

  const list = activeCatKey === "ALL"
    ? visibleMenu
    : (activeCatKey === "__HOT__"
      ? visibleMenu.filter(i => i.is_hot)
      : visibleMenu.filter(i => getCustomerCategoryKey(i) === activeCatKey));
  const el = document.getElementById("menuList");
  if (list.length === 0) {
    el.innerHTML = `<div style="padding:20px;text-align:center;color:#64748b;font-size:14px;">
      ${lang === "zh"
        ? "暂无菜品数据"
        : "Меню пока пусто"}
    </div>`;
    return;
  }
  el.innerHTML = list.map(item => {
    const entries = getItemEntries(item.id);
    const qty = entries.reduce((s, [, e]) => s + e.qty, 0);
    const soldOut = !item.available;
    const allowsSpice = dishAllowsSpice(item);
    const name = getField(item, "name");
    const desc = getField(item, "description");
    const safeImg = safeHttpUrl(item.image_url);
    const imgHtml = safeImg
      ? `<img class="dish-thumb" src="${escHtml(safeImg)}" alt="" loading="lazy" decoding="async" onerror="this.style.display='none'" />`
      : "";
    const hotHtml = item.is_hot
      ? `<span class="hot-badge">${I18N[lang].hotBadge}</span>`
      : "";
    let spiceTagsHtml = "";
    if (allowsSpice) {
      if (qty > 0) {
        spiceTagsHtml = `<div class="dish-spice-tags">${entries.map(([k, e]) => {
          return `<span class="spice-tag-pill" style="cursor:pointer;" data-dish-id="${Number(item.id)}" data-cart-key="${escHtml(k)}" onclick="openSpicePicker(Number(this.dataset.dishId), this.dataset.cartKey)">${escHtml(getSpiceLabel(e.spice))}${entries.length > 1 || e.qty > 1 ? ` ×${e.qty}` : ""} ✎</span>`;
        }).join("")}</div>`;
      } else if (!soldOut) {
        spiceTagsHtml = `<div class="dish-spice-tags"><span class="spice-tag-pill">${I18N[lang].spiceSelectableTag}</span></div>`;
      }
    }
    return `
      <div class="card ${soldOut ? 'sold-out' : ''}">
        <div class="dish-left">
          ${imgHtml}
          <div class="card-info">
            <h3>${escHtml(name)}${hotHtml}</h3>
            ${desc ? `<div class="card-desc">${escHtml(desc)}</div>` : ''}
            <div class="card-price">${Number(item.price || 0)} ₽ <span class="card-price-rmb">≈ ¥${toRmb(item.price)}</span></div>
            ${spiceTagsHtml}
          </div>
        </div>
        <div>
          ${soldOut ? `<span class="sold-tag">${I18N[lang].soldOut}</span>` : (allowsSpice ? `
            <div class="qty-ctrl">
              ${qty > 0 ? `<button class="qty-btn" onclick="onMenuMinusClick(${Number(item.id)})">−</button>` : ''}
              <button type="button" class="spec-pick-pill-btn" onclick="onMenuPlusClick(${Number(item.id)})">
                ${I18N[lang].pickSpecBtn}${qty > 0 ? `<span class="spec-btn-badge">${qty}</span>` : ''}
              </button>
            </div>
          ` : `
            <div class="qty-ctrl">
              ${qty > 0 ? `<button class="qty-btn" onclick="onMenuMinusClick(${Number(item.id)})">−</button><span class="qty-num">${qty}</span>` : ''}
              <button class="qty-btn add" onclick="onMenuPlusClick(${Number(item.id)})">+</button>
            </div>
          `)}
        </div>
      </div>
    `;
  }).join("");
}

function onMenuPlusClick(id) {
  const item = menuData.find(i => i.id == id);
  if (!item || !item.available) return;
  if (dishAllowsSpice(item)) {
    openSpicePicker(item.id, null);
    return;
  }
  const key = getCartKey(item.id, "");
  if (!cart[key]) cart[key] = { id: item.id, spice: "", qty: 0 };
  cart[key].qty += 1;
  refreshCartViews();
}

function onMenuMinusClick(id) {
  const entries = getItemEntries(id);
  if (entries.length === 0) return;
  const [lastKey] = entries[entries.length - 1];
  changeCartEntry(lastKey, -1);
}

function changeCartEntry(cartKey, delta) {
  const entry = cart[cartKey];
  if (!entry) return;
  entry.qty += delta;
  if (entry.qty <= 0) delete cart[cartKey];
  refreshCartViews();
}

function clearCart() {
  cart = {};
  renderMenu();
  updateCartBar();
  closeCartDrawer();
}

function updateCartBar() {
  let total = 0, count = 0;
  for (const entry of Object.values(cart)) {
    if (!entry || !entry.qty) continue;
    const item = menuData.find(i => i.id == entry.id);
    if (item) { total += item.price * entry.qty; count += entry.qty; }
  }
  document.getElementById("totalPrice").textContent = total;
  document.getElementById("totalRmb").textContent = `(≈ ¥${toRmb(total)})`;
  document.getElementById("cartBadge").textContent = count;
  document.getElementById("openCartBtn").disabled = count === 0;

  const hintEl = document.getElementById("cartThresholdHint");
  if (hintEl) {
    if (!lotteryEnabled || lotteryMinAmount <= 0) {
      hintEl.style.display = "none";
      hintEl.innerHTML = "";
    } else {
      const t = I18N[lang];
      hintEl.style.display = "flex";
      if (total <= 0) {
        hintEl.className = "cart-threshold-bar need";
        hintEl.textContent = t.thresholdZeroTip(lotteryMinAmount);
      } else if (total < lotteryMinAmount) {
        hintEl.className = "cart-threshold-bar need";
        const diff = lotteryMinAmount - total;
        const match = findBestLotteryAddonMatch(diff);
        if (match && match.items.length) {
          const idsArg = match.items.map(x => Number(x.id)).join(",");
          const namesLabel = match.items.map(x => getField(x, "name")).join(" + ");
          hintEl.innerHTML = `<span>${escHtml(t.thresholdNeedTip(diff, lotteryMinAmount))}</span><button type="button" class="threshold-upsell-btn" onclick="applySmartLotteryUpsell([${idsArg}])">${escHtml(t.thresholdSmartBtn(namesLabel, match.totalPrice, match.unlocksFull))}</button>`;
        } else {
          hintEl.textContent = t.thresholdNeedTip(diff, lotteryMinAmount);
        }
      } else {
        hintEl.className = "cart-threshold-bar met";
        hintEl.textContent = t.thresholdMetTip(lotteryMinAmount);
      }
    }
  }
}

function openCartDrawer() {
  renderCartDrawer();
  document.getElementById("cartDrawerModal").classList.add("open");
}

function closeCartDrawer() {
  document.getElementById("cartDrawerModal").classList.remove("open");
}

function orderMeetsLotteryThreshold(ord, overrideMin) {
  const minAmt = (overrideMin !== undefined && overrideMin !== null) ? Number(overrideMin) : lotteryMinAmount;
  if (!minAmt || minAmt <= 0) return true;
  return Number((ord && ord.total_price) || 0) >= minAmt;
}

function renderThresholdTipHtml(total) {
  if (!lotteryEnabled || lotteryMinAmount <= 0 || total <= 0) return "";
  const t = I18N[lang];
  if (total < lotteryMinAmount) {
    const diff = lotteryMinAmount - total;
    const match = findBestLotteryAddonMatch(diff);
    let btnHtml = "";
    if (match && match.items.length) {
      const idsArg = match.items.map(x => Number(x.id)).join(",");
      const namesLabel = match.items.map(x => getField(x, "name")).join(" + ");
      btnHtml = `<div style="margin-top:5px;"><button type="button" class="threshold-upsell-btn" onclick="applySmartLotteryUpsell([${idsArg}])">${escHtml(t.thresholdSmartBtn(namesLabel, match.totalPrice, match.unlocksFull))}</button></div>`;
    }
    return `<div class="threshold-tip need"><div>${escHtml(t.thresholdNeedTip(diff, lotteryMinAmount))}</div>${btnHtml}</div>`;
  }
  return `<div class="threshold-tip met">${escHtml(t.thresholdMetTip(lotteryMinAmount))}</div>`;
}

function renderCartDrawer() {
  const listEl = document.getElementById("drawerItemsList");
  const entries = Object.entries(cart).filter(([, e]) => e && e.qty > 0);
  if (entries.length === 0) {
    listEl.innerHTML = `<p style="color:#64748b;padding:16px 0;text-align:center;">${I18N[lang].cartEmpty}</p>`;
    document.getElementById("btnDrawerCheckout").disabled = true;
    return;
  }
  document.getElementById("btnDrawerCheckout").disabled = false;
  let html = "", total = 0;
  for (const [cartKey, entry] of entries) {
    const item = menuData.find(i => i.id == entry.id);
    if (!item) continue;
    const qty = entry.qty;
    const spiceBtn = dishAllowsSpice(item)
      ? `<button type="button" class="spice-switch-btn" data-dish-id="${Number(item.id)}" data-cart-key="${escHtml(cartKey)}" onclick="openSpicePicker(Number(this.dataset.dishId), this.dataset.cartKey)">${escHtml(getSpiceLabel(entry.spice) || I18N[lang].spiceSelectableTag)} ✎</button>`
      : "";
    total += item.price * qty;
    html += `
      <div class="order-item-row">
        <div>
          <div style="font-weight:600;">${escHtml(getField(item, "name"))} ${spiceBtn}</div>
          <div style="font-size:12px;color:#B45309;">${item.price * qty} ₽</div>
        </div>
        <div class="qty-ctrl">
          <button class="qty-btn" data-cart-key="${escHtml(cartKey)}" onclick="changeCartEntry(this.dataset.cartKey, -1)">−</button>
          <span class="qty-num">${qty}</span>
          <button class="qty-btn add" data-cart-key="${escHtml(cartKey)}" onclick="changeCartEntry(this.dataset.cartKey, 1)">+</button>
        </div>
      </div>
    `;
  }
  html += `<div class="order-item-row" style="font-size:16px;border-bottom:none;"><b>${I18N[lang].total}</b><b style="color:#B45309;">${total} ₽ <span class="rmb-sub">(≈ ¥${toRmb(total)})</span></b></div>`;
  html += renderThresholdTipHtml(total);
  listEl.innerHTML = html;
}

function getCartItemsSubtotal() {
  let subtotal = 0;
  for (const entry of Object.values(cart)) {
    if (!entry || !entry.qty) continue;
    const item = menuData.find(i => i.id == entry.id);
    if (item && item.available) subtotal += item.price * entry.qty;
  }
  return subtotal;
}

function calcCouponDiscount(coupon, subtotal) {
  if (!coupon || subtotal <= 0) return 0;
  const val = String(coupon.prize_value || "").trim();
  if (coupon.prize_type === "cash" && /^\d+(\.\d+)?$/.test(val)) {
    return Math.min(subtotal, Math.round(Number(val)));
  }
  if (coupon.prize_type === "discount" && /^\d+(\.\d+)?%?$/.test(val)) {
    const pct = parseFloat(val.replace("%", ""));
    if (pct > 0 && pct < 100) {
      return Math.min(subtotal, Math.round(subtotal * (100 - pct) / 100));
    }
  }
  return 0;
}

function mapCouponError(errCode) {
  const t = I18N[lang];
  if (errCode === "EMPTY_CODE") return t.couponErrEmpty;
  if (errCode === "COUPON_NOT_FOUND") return t.couponErrNotFound;
  if (errCode === "COUPON_ALREADY_USED") return t.couponErrUsed;
  if (errCode === "COUPON_NOT_ACTIVE") return t.couponErrInactive;
  if (errCode === "COUPON_NOT_YET_VALID") return t.couponErrNotYet;
  if (errCode === "COUPON_EXPIRED") return t.couponErrExpired;
  if (errCode === "COUPON_MEMBER_MISMATCH") return t.couponErrMemberMismatch || t.couponErrInactive;
  return t.errGeneric;
}

function getActiveMemberDiscountRate() {
  if (typeof memberToken === "undefined" || !memberToken) return 100;
  if (typeof memberState === "undefined" || !memberState || memberState.must_change_password) return 100;
  const m = memberState.member;
  if (!m || m.status === "frozen") return 100;
  const rate = Number(m.discount_rate);
  if (Number.isFinite(rate) && rate > 0 && rate < 100) return rate;
  return 100;
}

function calcMemberDiscount(subtotal, rate) {
  if (!(rate > 0 && rate < 100) || subtotal <= 0) return 0;
  return Math.min(subtotal, Math.round(subtotal * (100 - rate) / 100));
}

function formatChineseZhe(rate) {
  const val = Number((rate / 10).toFixed(1));
  return Number.isInteger(val) ? String(val) : String(val);
}

function getAvailableCheckoutCoupons(baseSubtotal) {
  if (typeof memberToken === "undefined" || !memberToken) return [];
  if (typeof memberState === "undefined" || !memberState || memberState.must_change_password) return [];
  const coupons = Array.isArray(memberState.coupons) ? memberState.coupons : [];
  const avail = coupons
    .filter(c => typeof computeCouponEffectiveStatus === "function"
      ? computeCouponEffectiveStatus(c) === "available"
      : (c && c.status === "claimed" && !c.used_at))
    .map(c => ({
      coupon: c,
      discount: calcCouponDiscount(c, baseSubtotal)
    }));
  avail.sort((a, b) => {
    if (b.discount !== a.discount) return b.discount - a.discount;
    const aGift = a.coupon.prize_type === "item" ? 1 : 0;
    const bGift = b.coupon.prize_type === "item" ? 1 : 0;
    return bGift - aGift;
  });
  return avail;
}

function getCheckoutPricing() {
  const subtotal = getCartItemsSubtotal();
  const pkgFee = getPackagingFeeForMode(diningMode);
  const memberRate = getActiveMemberDiscountRate();
  const memberDiscount = calcMemberDiscount(subtotal, memberRate);
  const afterMemberSubtotal = Math.max(0, subtotal - memberDiscount);
  const availCoupons = getAvailableCheckoutCoupons(afterMemberSubtotal);
  const bestEntry = availCoupons.length ? availCoupons[0] : null;
  const maxCouponDiscount = bestEntry ? bestEntry.discount : 0;

  if (appliedCoupon && typeof memberState !== "undefined" && memberState && Array.isArray(memberState.coupons)) {
    const ownedMatch = memberState.coupons.find(c => c && c.code === appliedCoupon.code);
    if (ownedMatch && typeof computeCouponEffectiveStatus === "function" && computeCouponEffectiveStatus(ownedMatch) !== "available") {
      appliedCoupon = null;
    }
  }

  if (!appliedCoupon && !couponUserOptedOut && bestEntry) {
    appliedCoupon = bestEntry.coupon;
  }

  const couponDiscount = appliedCoupon ? calcCouponDiscount(appliedCoupon, afterMemberSubtotal) : 0;
  const totalDiscount = memberDiscount + couponDiscount;
  const total = Math.max(0, subtotal + pkgFee - totalDiscount);

  return {
    subtotal,
    pkgFee,
    memberRate,
    memberDiscount,
    afterMemberSubtotal,
    availCoupons,
    bestEntry,
    maxCouponDiscount,
    couponDiscount,
    totalDiscount,
    total
  };
}

function updateCouponPreviewMsg(errMsg = "") {
  const msgEl = document.getElementById("couponPreviewMsg");
  const btnEl = document.getElementById("btnApplyCoupon");
  const inputEl = document.getElementById("couponCodeInput");
  const trigEl = document.getElementById("couponTriggerStatus");
  const pricing = getCheckoutPricing();
  const t = I18N[lang];
  const chevronSvg = `<svg class="checkout-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`;

  if (trigEl) {
    if (appliedCoupon) {
      if (pricing.couponDiscount > 0) {
        trigEl.innerHTML = `<span class="coupon-status-highlight">${escHtml(t.couponInstantOff(pricing.couponDiscount))}</span>${chevronSvg}`;
      } else {
        const giftName = lang === "zh"
          ? (appliedCoupon.prize_name_zh || appliedCoupon.prize_name_ru || t.couponGiftTag)
          : (appliedCoupon.prize_name_ru || appliedCoupon.prize_name_zh || t.couponGiftTag);
        trigEl.innerHTML = `<span class="coupon-status-highlight">${escHtml(giftName)}</span>${chevronSvg}`;
      }
    } else if (pricing.availCoupons.length > 0) {
      const label = couponUserOptedOut
        ? t.couponOptOutSummary(pricing.maxCouponDiscount)
        : (pricing.maxCouponDiscount > 0 ? t.couponInstantOff(pricing.maxCouponDiscount) : t.couponGiftTag);
      const cls = couponUserOptedOut ? "coupon-status-muted" : "coupon-status-highlight";
      trigEl.innerHTML = `<span class="${cls}">${escHtml(label)}</span>${chevronSvg}`;
    } else {
      trigEl.innerHTML = `<span class="coupon-status-muted">${escHtml(t.couponNoneAvail)}</span>${chevronSvg}`;
    }
  }
  if (!msgEl) return;
  if (errMsg) {
    msgEl.style.color = "#DC2626";
    msgEl.textContent = errMsg;
    return;
  }
  if (appliedCoupon) {
    const disc = pricing.couponDiscount;
    const name = lang === "zh" ? (appliedCoupon.prize_name_zh || appliedCoupon.prize_name_ru) : (appliedCoupon.prize_name_ru || appliedCoupon.prize_name_zh);
    msgEl.style.color = "#15803D";
    msgEl.textContent = t.couponAppliedLine(name || appliedCoupon.code, disc);
    if (btnEl) btnEl.textContent = t.btnClearCoupon;
    if (inputEl) {
      inputEl.value = appliedCoupon.code || "";
      inputEl.readOnly = true;
    }
  } else {
    msgEl.textContent = "";
    if (btnEl) btnEl.textContent = t.btnApplyCoupon;
    if (inputEl) inputEl.readOnly = false;
  }
}

function clearCheckoutCoupon(isUserOptOut = false) {
  appliedCoupon = null;
  couponUserOptedOut = !!isUserOptOut;
  const inputEl = document.getElementById("couponCodeInput");
  if (inputEl) {
    inputEl.value = "";
    inputEl.readOnly = false;
  }
  renderCheckoutSummary();
}

async function toggleCheckoutCoupon() {
  if (appliedCoupon) {
    clearCheckoutCoupon(true);
    return;
  }
  const t = I18N[lang];
  const inputEl = document.getElementById("couponCodeInput");
  const btnEl = document.getElementById("btnApplyCoupon");
  const code = (inputEl ? inputEl.value : "").trim().toUpperCase();
  if (!code) {
    updateCouponPreviewMsg(t.couponErrEmpty);
    inputEl?.focus();
    return;
  }
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = t.couponChecking; }
  try {
    const pricingBefore = getCheckoutPricing();
    const res = await fetch(`${SUPABASE_URL}/rpc/preview_order_coupon`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_code: code,
        p_subtotal: pricingBefore.afterMemberSubtotal,
        p_member_token: (typeof memberToken === "string" ? memberToken : "")
      })
    });
    if (res.status === 404) {
      updateCouponPreviewMsg(t.v7SqlErr);
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) {
      updateCouponPreviewMsg(mapCouponError(data && data.error));
      return;
    }
    appliedCoupon = data;
    couponUserOptedOut = false;
    if (inputEl) inputEl.value = data.code || code;
    const wrap = document.getElementById("couponInputWrap");
    if (wrap) wrap.style.display = "none";
    renderCheckoutSummary();
  } catch (e) {
    updateCouponPreviewMsg(t.netErr);
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = appliedCoupon ? t.btnClearCoupon : t.btnApplyCoupon;
    }
  }
}

function renderCheckoutSummary() {
  const listEl = document.getElementById("cartItemsList");
  const feeEl = document.getElementById("checkoutFeeBreakdown");
  const modePillEl = document.getElementById("checkoutModePill");
  const stickyTotalEl = document.getElementById("checkoutStickyTotal");
  const stickyRmbEl = document.getElementById("checkoutStickyRmb");
  const stickyThresholdEl = document.getElementById("checkoutStickyThreshold");
  const t = I18N[lang];

  if (modePillEl) {
    modePillEl.innerHTML = diningMode === "courier"
      ? t.modeCourier
      : (diningMode === "takeaway" ? t.modeTakeaway : t.modeDinein);
  }

  let html = "", subtotal = 0;
  for (const [cartKey, entry] of Object.entries(cart)) {
    if (!entry || !entry.qty) continue;
    const item = menuData.find(i => i.id == entry.id);
    if (!item) continue;
    const qty = entry.qty;
    const spiceBtn = dishAllowsSpice(item)
      ? `<button type="button" class="spice-switch-btn" data-dish-id="${Number(item.id)}" data-cart-key="${escHtml(cartKey)}" onclick="openSpicePicker(Number(this.dataset.dishId), this.dataset.cartKey)">${escHtml(getSpiceLabel(entry.spice) || t.spiceSelectableTag)} ✎</button>`
      : "";
    const thumbSrc = safeHttpUrl(item.image_url || mascotUrl) || "mascot.png";
    subtotal += item.price * qty;
    html += `
      <div class="checkout-item-row">
        <img class="checkout-item-thumb" src="${escHtml(thumbSrc)}" alt="" onerror="this.style.display='none'" />
        <div class="checkout-item-main">
          <div class="checkout-item-name">${escHtml(getField(item, "name"))}</div>
          <div class="checkout-item-sub">
            <span>×${qty}</span>
            ${spiceBtn}
          </div>
        </div>
        <div class="checkout-item-price">${item.price * qty} ₽</div>
      </div>
    `;
  }
  listEl.innerHTML = html;

  const pricing = getCheckoutPricing();
  const { pkgFee, memberRate, memberDiscount, afterMemberSubtotal, availCoupons, totalDiscount, total } = pricing;

  if (feeEl) {
    let feeHtml = `<div class="checkout-fee-row"><span>${t.itemsSubtotalLabel}</span><b>${subtotal} ₽</b></div>`;
    if (pkgFee > 0) {
      feeHtml += `<div class="checkout-fee-row"><span>${t.packagingFeeLine}</span><b>+${pkgFee} ₽</b></div>`;
    }
    if (memberRate > 0 && memberRate < 100) {
      const memDiscLabel = lang === "zh"
        ? t.memberDiscountRow(formatChineseZhe(memberRate))
        : t.memberDiscountRow(Math.round((100 - memberRate) * 10) / 10);
      feeHtml += `<div class="checkout-fee-row member-discount"><span>${escHtml(memDiscLabel)}</span><b>-${memberDiscount} ₽</b></div>`;
    }
    feeEl.innerHTML = feeHtml;
  }

  if (stickyTotalEl) stickyTotalEl.textContent = `${total} ₽`;
  if (stickyRmbEl) stickyRmbEl.textContent = `(≈ ¥${toRmb(total)})`;
  const stickySavedEl = document.getElementById("checkoutStickySaved");
  if (stickySavedEl) {
    if (totalDiscount > 0) {
      stickySavedEl.textContent = t.checkoutSavedSummary(totalDiscount);
      stickySavedEl.style.display = "inline-block";
    } else {
      stickySavedEl.textContent = "";
      stickySavedEl.style.display = "none";
    }
  }
  if (stickyThresholdEl) {
    if (!lotteryEnabled || lotteryMinAmount <= 0 || total <= 0) {
      stickyThresholdEl.innerHTML = "";
    } else if (total < lotteryMinAmount) {
      stickyThresholdEl.innerHTML = `<div style="font-size:11px;font-weight:700;color:#D97706;">${t.thresholdNeedTip(lotteryMinAmount - total, lotteryMinAmount)}</div>`;
    } else {
      stickyThresholdEl.innerHTML = `<div style="font-size:11px;font-weight:700;color:#15803D;">${t.thresholdMetTip(lotteryMinAmount)}</div>`;
    }
  }

  updateCouponPreviewMsg();
  if (typeof renderCheckoutMemberCouponsPicker === "function") {
    renderCheckoutMemberCouponsPicker(availCoupons, afterMemberSubtotal);
  }
  renderUpsellChips();
  if (typeof renderCheckoutMemberBalanceBox === "function") {
    renderCheckoutMemberBalanceBox(total);
  }
}

function getAddonCandidates(preferUnpicked = true) {
  const available = menuData.filter(i => i && isVisibleOnIndex(i) && i.available && Number(i.price || 0) > 0);
  const hasExplicitAddons = available.some(i => i.is_addon === true);
  let pool = [];
  if (hasExplicitAddons) {
    pool = available.filter(i => i.is_addon === true);
  } else {
    const addonRegex = /配菜|加料|饮料|饮品|米饭|小菜|汤|гарнир|напит|добавк|рис|чай|кола|соус/i;
    pool = available.filter(i =>
      addonRegex.test(`${i.category || ""} ${i.category_zh || ""} ${i.name || ""} ${i.name_zh || ""}`)
    );
  }
  if (!preferUnpicked) return pool;
  const unpicked = pool.filter(i => getItemTotalQty(i.id) === 0);
  return unpicked.length ? unpicked : pool;
}

// 0ms 纯前端规则匹配：从后台标记的 is_addon 菜品中找出“以最小额外花费恰好跨过抽奖门槛”的1道或2道组合
function findBestLotteryAddonMatch(diff) {
  const need = Number(diff || 0);
  if (need <= 0) return null;
  const pool = getAddonCandidates(true);
  if (!pool.length) return null;

  const sorted = [...pool].sort((a, b) => {
    const pa = Number(a.price || 0);
    const pb = Number(b.price || 0);
    if (pa !== pb) return pa - pb;
    // 同价优先选不需要额外选辣度的品（饮料/米饭/小菜可直接1键加车）
    return (dishAllowsSpice(a) ? 1 : 0) - (dishAllowsSpice(b) ? 1 : 0);
  });

  // 1) 单品刚好达标（最小溢价）
  const bestSingle = sorted.find(it => Number(it.price || 0) >= need) || null;
  let bestMatch = bestSingle
    ? { items: [bestSingle], totalPrice: Number(bestSingle.price), unlocksFull: true }
    : null;

  // 2) 两件加购组合（仅当它比单品更省钱或单品无法独立达标时胜出）
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const sum = Number(sorted[i].price) + Number(sorted[j].price);
      if (sum >= need) {
        if (!bestMatch || sum < bestMatch.totalPrice) {
          bestMatch = { items: [sorted[i], sorted[j]], totalPrice: sum, unlocksFull: true };
        }
        break;
      }
    }
  }

  // 3) 若两件内都未满门槛，选最接近门槛的高性价比加购项（1件拉近距离）
  if (!bestMatch) {
    const biggest = sorted[sorted.length - 1];
    return { items: [biggest], totalPrice: Number(biggest.price), unlocksFull: false };
  }
  return bestMatch;
}

function applySmartLotteryUpsell(ids) {
  if (!Array.isArray(ids) || !ids.length) return;
  if (ids.length === 1) {
    addUpsellItem(ids[0]);
    return;
  }
  let openedPicker = false;
  for (const id of ids) {
    const item = menuData.find(i => i.id == id);
    if (!item || !item.available) continue;
    if (!openedPicker && dishAllowsSpice(item)) {
      openSpicePicker(item.id, null);
      openedPicker = true;
      continue;
    }
    const defaultSpice = dishAllowsSpice(item) ? "mild" : "";
    const key = getCartKey(item.id, defaultSpice);
    if (!cart[key]) cart[key] = { id: item.id, spice: defaultSpice, qty: 0 };
    cart[key].qty += 1;
  }
  refreshCartViews();
}

function renderUpsellChips() {
  const box = document.getElementById("upsellBox");
  if (!box) return;
  const picks = getAddonCandidates(true).slice(0, 6);

  const currentTotal = getCheckoutPricing().total;
  const needDiff = (lotteryEnabled && lotteryMinAmount > 0 && currentTotal < lotteryMinAmount)
    ? (lotteryMinAmount - currentTotal)
    : 0;
  const smartMatch = needDiff > 0 ? findBestLotteryAddonMatch(needDiff) : null;

  if (picks.length === 0 && !smartMatch) {
    box.style.display = "none";
    return;
  }
  const t = I18N[lang];
  let smartHtml = "";
  if (smartMatch && smartMatch.items.length) {
    const idsArg = smartMatch.items.map(x => Number(x.id)).join(",");
    const namesLabel = smartMatch.items.map(x => getField(x, "name")).join(" + ");
    smartHtml = `
      <div class="upsell-smart-banner">
        <span>${escHtml(t.thresholdSmartUnlockBanner(needDiff))}</span>
        <button type="button" class="upsell-smart-btn" onclick="applySmartLotteryUpsell([${idsArg}])">${escHtml(t.thresholdSmartBtn(namesLabel, smartMatch.totalPrice, smartMatch.unlocksFull))}</button>
      </div>
    `;
  }

  box.style.display = "block";
  box.innerHTML = `
    ${smartHtml}
    ${picks.length ? `
      <div class="upsell-inline-row">
        <div class="upsell-title">${t.upsellShortLabel || t.upsellTitle}</div>
        <div class="upsell-list">
          ${picks.map(i => `<button type="button" class="upsell-chip" onclick="addUpsellItem(${i.id})">+ ${escHtml(getField(i, "name"))} ${i.price}₽</button>`).join("")}
        </div>
      </div>
    ` : ""}
  `;
}

function addUpsellItem(id) {
  const item = menuData.find(i => i.id == id);
  if (!item || !item.available) return;
  if (dishAllowsSpice(item)) {
    openSpicePicker(item.id, null);
    return;
  }
  const key = getCartKey(item.id, "");
  if (!cart[key]) cart[key] = { id: item.id, spice: "", qty: 0 };
  cart[key].qty += 1;
  refreshCartViews();
}

function setPreorderMode() {
  preorderMode = "online";
  onTableSelectChange();
}

function selectArrivalOpt(opt) {
  selectedArrival = opt;
  onTableSelectChange();
}

function updatePhoneFieldMeta() {
  const t = I18N[lang];
  const labelEl = document.getElementById("labelPhone");
  const inputEl = document.getElementById("phoneInput");
  const hintEl = document.getElementById("phoneHint");
  if (!labelEl || !inputEl || !hintEl) return;
  const isPhoneRequired = (diningMode === "courier") || (diningMode === "takeaway");
  labelEl.innerHTML = isPhoneRequired ? t.labelPhoneReq : t.labelPhoneOpt;
  inputEl.placeholder = t.phPhone;
  hintEl.textContent = isPhoneRequired ? t.phoneHintReq : t.phoneHintOpt;
}

function onTableSelectChange() {
  if (!dineinEnabled && diningMode === "dinein") {
    diningMode = "takeaway";
  }
  preorderMode = "online";
  updatePhoneFieldMeta();
  const box = document.getElementById("takeawayHelperBox");
  const wrap = document.getElementById("tableSelectWrap");
  const modeBody = document.getElementById("checkoutModeBody");
  if (!box || !wrap) return;
  const t = I18N[lang];

  if (diningMode === "dinein" && dineinEnabled) {
    if (modeBody) modeBody.style.display = "block";
    wrap.style.display = "block";
    box.style.display = "none";
    box.innerHTML = "";
    return;
  }

  wrap.style.display = "none";

  if (diningMode === "courier") {
    box.style.display = "none";
    box.innerHTML = "";
    if (modeBody) modeBody.style.display = "none";
    return;
  }

  if (modeBody) modeBody.style.display = "block";
  box.style.display = "block";
  if (!selectedArrival || !t.arrivalOpts.includes(selectedArrival)) {
    selectedArrival = t.arrivalOpts[1] || t.arrivalOpts[0];
  }
  box.innerHTML = `
    <div class="arrival-inline-row">
      <span class="arrival-inline-lbl">${escHtml(t.arrivalLabel)}</span>
      <div class="arrival-chips">
        ${t.arrivalOpts.map(opt => `<button type="button" class="arrival-chip ${selectedArrival === opt ? 'active' : ''}" onclick="selectArrivalOpt('${opt.replace(/'/g, "\\'")}')">${escHtml(opt)}</button>`).join("")}
      </div>
    </div>
  `;
}

function getLoggedInMemberName() {
  if (
    typeof memberToken === "string" &&
    memberToken &&
    typeof memberState === "object" &&
    memberState &&
    !memberState.must_change_password &&
    memberState.member &&
    memberState.member.name
  ) {
    return String(memberState.member.name).trim();
  }
  return "";
}

function syncCheckoutIdentityUi() {
  const nickFieldBox = document.getElementById("nickFieldBox");
  const memBox = document.getElementById("memberCheckoutIdentityBox");
  const nickEl = document.getElementById("nickInput");
  if (!nickFieldBox || !memBox) return;

  const memName = getLoggedInMemberName();
  const t = I18N[lang] || I18N.zh;
  if (memName) {
    nickFieldBox.style.display = "none";
    memBox.style.display = "block";
    const prefix = t.memberCheckoutIdentityPrefix || t.memberCheckoutIdentityLabel || "尊敬的会员";
    const suffix = t.memberCheckoutIdentitySuffix !== undefined ? t.memberCheckoutIdentitySuffix : "下单";
    memBox.innerHTML = `
      <div class="member-checkout-identity">
        <div class="member-checkout-identity-main">
          <span class="member-checkout-identity-ico" aria-hidden="true">
            <svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
          </span>
          <span class="member-checkout-identity-label">${escHtml(prefix)}</span>
          <span class="member-checkout-identity-name">${escHtml(memName)}</span>
          ${suffix ? `<span class="member-checkout-identity-label">${escHtml(suffix)}</span>` : ""}
        </div>
      </div>
    `;
    if (nickEl) {
      nickEl.value = memName.slice(0, 20);
    }
  } else {
    nickFieldBox.style.display = "";
    memBox.style.display = "none";
    memBox.innerHTML = "";
  }
}

function openCheckoutModal() {
  couponUserOptedOut = false;
  preloadPaymentQrAssets();
  const couponWrap = document.getElementById("couponInputWrap");
  if (couponWrap) couponWrap.style.display = "none";
  renderCheckoutSummary();
  if (typeof ensureMemberBalanceFreshForCheckout === "function") {
    ensureMemberBalanceFreshForCheckout();
  }
  if (typeof refreshMemberCoupons === "function" && typeof memberToken === "string" && memberToken) {
    refreshMemberCoupons(true);
  }
  renderDiningModeTabs();
  onTableSelectChange();
  syncCheckoutIdentityUi();
  if (!getLoggedInMemberName() && !document.getElementById("nickInput").value.trim()) {
    fillRandomNick();
  }
  const phoneEl = document.getElementById("phoneInput");
  if (phoneEl && !phoneEl.value.trim()) {
    const memPhone = (typeof memberState === "object" && memberState && !memberState.must_change_password && memberState.member && memberState.member.phone)
      ? String(memberState.member.phone).trim()
      : "";
    phoneEl.value = memPhone || localStorage.getItem("customer_phone") || "";
  }
  document.getElementById("checkoutFormBox").style.display = "flex";
  document.getElementById("orderSuccessBox").style.display = "none";
  document.getElementById("cartModal").classList.add("open");
}

function closeModal() {
  if (successPollTimer) { clearInterval(successPollTimer); successPollTimer = null; }
  document.getElementById("cartModal").classList.remove("open");
}

function closeSuccessModal() {
  if (successPollTimer) { clearInterval(successPollTimer); successPollTimer = null; }
  activeSuccessOrder = null;
  document.getElementById("orderSuccessBox").style.display = "none";
  document.getElementById("checkoutFormBox").style.display = "flex";
  const btn = document.getElementById("submitBtn");
  btn.disabled = false;
  btn.textContent = I18N[lang].submit;
  document.getElementById("noteInput").value = "";
  clearCheckoutCoupon();
  closeModal();
  syncMyOrders();
}

async function submitOrder() {
  const t = I18N[lang];
  const lastTs = Number(localStorage.getItem("last_order_ts") || 0);
  const diff = Math.floor((Date.now() - lastTs) / 1000);
  if (diff < 20) { alert(t.cooldown(20 - diff)); return; }

  const debugPwd = isDebugMode ? getDebugSessionPassword() : "";

  if (!dineinEnabled && diningMode === "dinein") {
    diningMode = "takeaway";
    renderDiningModeTabs();
    onTableSelectChange();
    renderCheckoutSummary();
    alert(t.dineinDisabledErr);
    return;
  }

  const rawTable = diningMode === "dinein" ? document.getElementById("tableSelect").value : "";
  const memName = getLoggedInMemberName();
  const nickname = (memName || document.getElementById("nickInput").value.trim()).slice(0, 20) || CUTE_NICKS.zh[0];
  const rawPhone = (document.getElementById("phoneInput")?.value || "").trim().slice(0, 25);
  const phoneDigits = rawPhone.replace(/\D/g, "");
  const rawNote = document.getElementById("noteInput").value.trim().slice(0, 180);
  const isCourier = diningMode === "courier";
  const isStrictPreorder = diningMode === "takeaway";
  const isStrictOnlinePay = isCourier || isStrictPreorder;

  if (isStrictOnlinePay && phoneDigits.length < 7) {
    alert(t.phoneReqAlert);
    document.getElementById("phoneInput")?.focus();
    return;
  }
  if (rawPhone && phoneDigits.length < 7) {
    alert(t.phoneInvalidAlert);
    document.getElementById("phoneInput")?.focus();
    return;
  }
  if (rawPhone) {
    localStorage.setItem("customer_phone", rawPhone);
  }

  const reqItems = [];
  for (const entry of Object.values(cart)) {
    if (!entry || !entry.qty) continue;
    const item = menuData.find(i => i.id == entry.id);
    if (!item || !item.available || !isVisibleOnIndex(item)) continue;
    reqItems.push({
      id: item.id,
      qty: entry.qty,
      spice: entry.spice || ""
    });
  }
  if (reqItems.length === 0) return;

  const estTotalForPay = getCheckoutPricing().total;
  const memPay = (typeof getCheckoutMemberBalancePayState === "function")
    ? getCheckoutMemberBalancePayState(estTotalForPay)
    : { enabled: false };

  const btn = document.getElementById("submitBtn");
  btn.disabled = true;
  btn.textContent = t.sending;

  try {
    const rpcEndpoint = memPay.enabled
      ? `${SUPABASE_URL}/rpc/create_member_balance_order`
      : `${SUPABASE_URL}/rpc/create_order`;
    const rpcPayload = {
      p_items: reqItems,
      p_dining_mode: diningMode,
      p_table_num: rawTable,
      p_preorder_type: (diningMode === "takeaway" || isCourier) ? "online" : "",
      p_arrival_time: isStrictPreorder ? (selectedArrival || "") : "",
      p_nickname: nickname,
      p_phone: rawPhone,
      p_note: rawNote,
      p_coupon_code: appliedCoupon ? (appliedCoupon.code || "") : "",
      p_is_test: !!isDebugMode,
      p_debug_password: debugPwd,
      p_client_token: getOrCreateClientToken()
    };
    if (memPay.enabled) {
      rpcPayload.p_member_token = memPay.token;
    } else if (typeof memberToken === "string" && memberToken) {
      rpcPayload.p_member_token = memberToken;
    }

    const res = await fetch(rpcEndpoint, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify(rpcPayload)
    });
    if (res.status === 404) {
      alert(memPay.enabled ? (t.memSqlNotReady || t.v7SqlErr) : t.v7SqlErr);
      btn.disabled = false;
      btn.textContent = t.submit;
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) {
      const errCode = data && data.error;
      if (errCode === "RATE_LIMITED") {
        alert(t.rateLimitErr(data.retry_after || 15));
      } else if (errCode === "DINEIN_DISABLED") {
        dineinEnabled = false;
        diningMode = "takeaway";
        renderDiningModeTabs();
        onTableSelectChange();
        renderCheckoutSummary();
        alert(t.dineinDisabledErr);
      } else if (errCode === "ITEM_UNAVAILABLE") {
        alert(t.itemUnavailableErr(data.item_name));
        loadMenu();
      } else if (errCode === "PHONE_REQUIRED") {
        alert(t.phoneReqAlert);
      } else if (errCode === "INVALID_PHONE") {
        alert(t.phoneInvalidAlert);
      } else if (errCode === "INVALID_DEBUG_PASSWORD" || errCode === "DEBUG_NOT_CONFIGURED") {
        alert(t.debugSessionNeedPwd);
        openDebugAuthModal();
      } else if (errCode && errCode.startsWith("COUPON_")) {
        alert(mapCouponError(errCode));
        clearCheckoutCoupon();
      } else if (memPay.enabled && typeof mapMemberError === "function" && errCode) {
        alert(mapMemberError(errCode, data));
        if (typeof refreshMemberDashboard === "function") refreshMemberDashboard(true);
      } else {
        alert(t.netErr);
      }
      btn.disabled = false;
      btn.textContent = t.submit;
      return;
    }

    const orderNo = data.order_no;
    const claimPin = data.claim_pin;
    const totalPrice = Number(data.total_price || 0);
    const tableNum = data.table_num || (isCourier ? "速递" : (diningMode === "takeaway" ? "打包" : rawTable));
    const spiceSummary = data.spice || "";
    const isPaidNow = !!data.is_paid;

    localStorage.setItem("last_order_ts", String(Date.now()));
    saveOrderToLocal({
      order_no: orderNo,
      claim_pin: claimPin,
      nickname: nickname,
      total_price: totalPrice,
      pay_promo_rub: Number(data.pay_promo_rub || 0),
      pay_payable_rub: data.pay_payable_rub !== undefined && data.pay_payable_rub !== null ? Number(data.pay_payable_rub) : null,
      pay_promo_cny: Number(data.pay_promo_cny || 0),
      pay_payable_cny: data.pay_payable_cny !== undefined && data.pay_payable_cny !== null ? Number(data.pay_payable_cny) : null,
      pay_promo_fx_rate: data.pay_promo_fx_rate !== undefined && data.pay_promo_fx_rate !== null ? Number(data.pay_promo_fx_rate) : null,
      dining_mode: data.dining_mode || diningMode,
      table_num: tableNum,
      arrival_time: data.arrival_time || "",
      customer_phone: rawPhone || data.customer_phone || "",
      note: rawNote || "",
      items: Array.isArray(data.items) ? data.items : [],
      items_subtotal: Number(data.items_subtotal ?? totalPrice),
      packaging_fee: Number(data.packaging_fee ?? 0),
      discount_amount: Number(data.discount_amount ?? 0),
      coupon_code: data.coupon_code || "",
      is_paid: isPaidNow,
      created_at: data.created_at || new Date().toISOString()
    });

    cart = {};
    appliedCoupon = null;
    couponUserOptedOut = false;
    if (typeof resetCheckoutMemberBalanceSelection === "function") resetCheckoutMemberBalanceSelection();
    if (data.member_balance_after !== undefined && typeof applyMemberBalanceAfterOrder === "function") {
      applyMemberBalanceAfterOrder(data.member_balance_after);
    }
    if (memPay.enabled && typeof refreshMemberDashboard === "function") refreshMemberDashboard({ silent: true, includeTx: true });
    if (data.coupon_code && typeof refreshMemberCoupons === "function") refreshMemberCoupons(true);
    const couponInputEl = document.getElementById("couponCodeInput");
    if (couponInputEl) { couponInputEl.value = ""; couponInputEl.readOnly = false; }
    updateCartBar();
    renderMenu();

    openOrderDetailModal({
      order_no: orderNo,
      claim_pin: claimPin,
      nickname: nickname,
      customer_phone: rawPhone,
      total_price: totalPrice,
      pay_promo_rub: Number(data.pay_promo_rub || 0),
      pay_payable_rub: data.pay_payable_rub !== undefined && data.pay_payable_rub !== null ? Number(data.pay_payable_rub) : null,
      pay_promo_cny: Number(data.pay_promo_cny || 0),
      pay_payable_cny: data.pay_payable_cny !== undefined && data.pay_payable_cny !== null ? Number(data.pay_payable_cny) : null,
      pay_promo_fx_rate: data.pay_promo_fx_rate !== undefined && data.pay_promo_fx_rate !== null ? Number(data.pay_promo_fx_rate) : null,
      pay_match_status: "",
      table_num: tableNum,
      dining_mode: data.dining_mode || diningMode,
      is_courier: isCourier,
      is_strict_online_pay: isStrictOnlinePay,
      is_paid: isPaidNow,
      spice: spiceSummary,
      is_test: !!data.is_test,
      payment_proof_url: "",
      courier_track_url: "",
      courier_arriving_at: null
    });
    syncMyOrders();
  } catch (e) {
    alert(t.netErr);
    btn.disabled = false;
    btn.textContent = t.submit;
  }
}

function openOrderDetailModal(orderView) {
  const t = I18N[lang];
  const orderNo = orderView.order_no;
  const claimPin = orderView.claim_pin;
  const totalPrice = Number(orderView.total_price || 0);
  const isCourier = !!(orderView.is_courier || orderView.dining_mode === "courier" || orderView.table_num === "速递");
  const isTakeaway = !!(orderView.dining_mode === "takeaway" || orderView.table_num === "打包");
  const isStrictOnlinePay = orderView.is_strict_online_pay !== undefined
    ? !!orderView.is_strict_online_pay
    : (isCourier || isTakeaway);
  const tableNum = orderView.table_num || (isCourier ? "速递" : "");
  const spiceSummary = orderView.spice || "";
  const isReopen = !!orderView.is_reopen;
  const hasProof = !!orderView.payment_proof_url;
  const isPaid = !!orderView.is_paid;

  let initialPayMode = "full";
  if (isPaid) {
    initialPayMode = "paid";
  } else if (hasProof) {
    initialPayMode = "proof";
  } else if (isReopen) {
    initialPayMode = "ask";
  }

  activeSuccessOrder = {
    order_no: orderNo,
    claim_pin: claimPin,
    total_price: totalPrice,
    pay_promo_rub: Number(orderView.pay_promo_rub || 0),
    pay_payable_rub: orderView.pay_payable_rub !== undefined && orderView.pay_payable_rub !== null ? Number(orderView.pay_payable_rub) : null,
    pay_promo_cny: Number(orderView.pay_promo_cny || 0),
    pay_payable_cny: orderView.pay_payable_cny !== undefined && orderView.pay_payable_cny !== null ? Number(orderView.pay_payable_cny) : null,
    pay_promo_fx_rate: orderView.pay_promo_fx_rate !== undefined && orderView.pay_promo_fx_rate !== null ? Number(orderView.pay_promo_fx_rate) : null,
    pay_match_status: orderView.pay_match_status || "",
    is_courier: isCourier,
    is_takeaway: isTakeaway,
    is_paid: isPaid,
    is_reopen: isReopen,
    payUiMode: initialPayMode,
    payment_proof_url: orderView.payment_proof_url || "",
    courier_track_url: orderView.courier_track_url || "",
    courier_arriving_at: orderView.courier_arriving_at || null,
    lotteryStep: isCourier ? 3 : 2
  };
  activePayTab = lang === "ru" ? "bank" : "wechat";
  const modeTagLabel = isCourier
    ? t.orderModeTagCourier
    : (isTakeaway ? t.orderModeTagTakeaway : t.orderModeTagDinein);
  const modeTagCls = isCourier ? "courier" : (isTakeaway ? "takeaway" : "dinein");
  document.getElementById("checkoutFormBox").style.display = "none";
  const succBox = document.getElementById("orderSuccessBox");
  succBox.style.display = "block";
  succBox.innerHTML = `
    <div class="success-box compact-pay ${isCourier ? 'is-courier' : ''}">
      ${orderView.is_test ? `<div class="debug-order-pill">${t.debugOrderPill}</div>` : ""}
      <div class="pay-compact-top">
        <div class="pay-compact-top-left">
          <span id="successOrderModePill" class="pay-mode-pill ${modeTagCls}">${escHtml(modeTagLabel)}</span>
          <span class="pay-order-no-head">${escHtml(orderNo)}</span>
          ${lotteryEnabled && claimPin ? `<span class="pin-inline-chip pay-pin-mini">${UI_ICO.key}<span class="pin-mini-code">${escHtml(claimPin)}</span></span>` : ""}
        </div>
        <button type="button" class="checkout-close-x pay-compact-close" onclick="closeSuccessModal()" aria-label="${escHtml(t.closeBtn)}">✕</button>
      </div>

      <div id="orderPayStepCard" class="step-card ${isPaid ? 'paid-done' : (isStrictOnlinePay ? 'highlight-pay' : '')}">
        <div id="orderPaidBanner" class="paid-confirm-banner" style="display:none;"></div>
        <div id="reopenPayAskBox" class="reopen-pay-ask" style="display:none;">
          <div class="reopen-pay-ask-title">${t.reopenPayAskTitle}</div>
          <div class="reopen-pay-ask-btns">
            <button type="button" class="btn-ask-primary" onclick="chooseOrderPayAction('proof')">${t.reopenPayYesProofBtn}</button>
            <button type="button" class="btn-ask-outline" onclick="chooseOrderPayAction('full')">${t.reopenPayNoMethodBtn}</button>
          </div>
        </div>
        <div id="payMethodSection">
          <div id="payMethodTabs" class="pay-method-tabs compact-4"></div>
          <div id="payMethodBody" class="pay-panel"></div>
        </div>
        <div id="successProofSlot"></div>
        <div id="orderPayToggleRow" style="text-align:center;"></div>
      </div>

      ${isCourier ? `<div id="successCourierTrackSlot" class="step-card highlight-courier courier-compact-card"></div>` : ""}

      <div class="step-card highlight-lottery" id="successLotteryBox" style="display:none;"></div>
    </div>
  `;
  document.getElementById("cartModal").classList.add("open");
  syncOrderDetailPayStepUi();
  if (isCourier) renderSuccessCourierSlot();
  refreshSuccessLotteryBox();
  if (successPollTimer) clearInterval(successPollTimer);
  if (typeof successPollStartedAt !== "undefined") successPollStartedAt = Date.now();
  successPollTimer = setInterval(() => {
    if (!document.hidden) refreshSuccessLotteryBox();
  }, 3500);
}

function syncOrderDetailPayStepUi() {
  if (!activeSuccessOrder) return;
  const t = I18N[lang];
  const stepCard = document.getElementById("orderPayStepCard");
  const paidBanner = document.getElementById("orderPaidBanner");
  const askBox = document.getElementById("reopenPayAskBox");
  const paySec = document.getElementById("payMethodSection");
  const proofSlot = document.getElementById("successProofSlot");
  const toggleRow = document.getElementById("orderPayToggleRow");

  if (activeSuccessOrder.is_paid) {
    if (stepCard) {
      stepCard.classList.remove("highlight-pay");
      stepCard.classList.add("paid-done");
    }
    if (paidBanner) {
      paidBanner.style.display = "block";
      paidBanner.innerHTML = t.paidConfirmedDetail;
    }
    if (askBox) askBox.style.display = "none";
    if (paySec) paySec.style.display = "none";
    if (proofSlot) { proofSlot.innerHTML = ""; proofSlot.style.display = "none"; }
    if (toggleRow) toggleRow.innerHTML = "";
    return;
  }
  if (paidBanner) paidBanner.style.display = "none";

  if (activeSuccessOrder.payment_proof_url) {
    activeSuccessOrder.payUiMode = "proof";
  }

  const mode = activeSuccessOrder.payUiMode || "full";
  if (mode === "ask") {
    if (askBox) askBox.style.display = "block";
    if (paySec) paySec.style.display = "none";
    if (proofSlot) { proofSlot.innerHTML = ""; proofSlot.style.display = "none"; }
    if (toggleRow) toggleRow.innerHTML = "";
  } else if (mode === "proof") {
    if (askBox) askBox.style.display = "none";
    if (paySec) paySec.style.display = "none";
    if (proofSlot) proofSlot.style.display = "";
    renderSuccessProofSlot();
    if (toggleRow) {
      toggleRow.innerHTML = activeSuccessOrder.payment_proof_url
        ? ""
        : `<button type="button" class="btn-pay-toggle-link" onclick="chooseOrderPayAction('full')">${t.reopenPaySwitchToMethod}</button>`;
    }
  } else {
    if (askBox) askBox.style.display = "none";
    if (paySec) paySec.style.display = "block";
    if (proofSlot) proofSlot.style.display = activePayTab === "member" ? "none" : "";
    renderPaymentMethodBox(activeSuccessOrder.total_price || 0);
    renderSuccessProofSlot();
    if (toggleRow) {
      toggleRow.innerHTML = activeSuccessOrder.is_reopen
        ? `<button type="button" class="btn-pay-toggle-link" onclick="chooseOrderPayAction('ask')">${t.reopenPaySwitchToAsk}</button>`
        : "";
    }
  }
}

function chooseOrderPayAction(mode) {
  if (!activeSuccessOrder) return;
  activeSuccessOrder.payUiMode = mode;
  syncOrderDetailPayStepUi();
}

function reopenOrderByNo(orderNo) {
  const item = syncedOrders.find(x => x.remote && x.remote.order && x.remote.order.order_no === orderNo);
  if (!item) {
    openOrdersModal();
    return;
  }
  const ord = item.remote.order;
  openOrderDetailModal({
    order_no: ord.order_no,
    claim_pin: item.claim_pin,
    nickname: ord.nickname,
    customer_phone: "",
    total_price: ord.total_price,
    pay_promo_rub: Number(ord.pay_promo_rub ?? item.pay_promo_rub ?? 0),
    pay_payable_rub: ord.pay_payable_rub ?? item.pay_payable_rub ?? null,
    pay_promo_cny: Number(ord.pay_promo_cny ?? item.pay_promo_cny ?? 0),
    pay_payable_cny: ord.pay_payable_cny ?? item.pay_payable_cny ?? null,
    pay_promo_fx_rate: ord.pay_promo_fx_rate ?? item.pay_promo_fx_rate ?? null,
    pay_match_status: ord.pay_match_status || "",
    table_num: ord.table_num,
    dining_mode: ord.dining_mode,
    is_courier: ord.dining_mode === "courier" || ord.table_num === "速递",
    is_paid: !!ord.is_paid,
    is_reopen: true,
    is_test: !!ord.is_test,
    payment_proof_url: ord.payment_proof_url || "",
    courier_track_url: ord.courier_track_url || "",
    courier_arriving_at: ord.courier_arriving_at || null
  });
}

applyStaticText();
bindDebugSecretTap();
if ((urlParams.get("debug") === "1" || urlParams.get("debug") === "true") && !isDebugMode) {
  openDebugAuthModal();
}
loadMenu();
