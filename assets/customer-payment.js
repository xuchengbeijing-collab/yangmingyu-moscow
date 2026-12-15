// ================= 顾客端收款展示、支付截图上传与 Yandex 速递交互 =================
function copyTextToClipboard(text, btnEl, copiedLabel, origLabel, allowPrompt = true) {
  const str = String(text ?? "");
  if (btnEl && !btnEl.dataset.origHtml) {
    btnEl.dataset.origHtml = btnEl.innerHTML || origLabel || "";
  }
  const onSuccess = () => {
    if (!btnEl) return;
    const restoreHtml = btnEl.dataset.origHtml || origLabel || btnEl.innerHTML;
    btnEl.textContent = copiedLabel;
    setTimeout(() => { btnEl.innerHTML = restoreHtml; }, 2200);
  };
  const legacyCopy = () => {
    try {
      const ta = document.createElement("textarea");
      ta.value = str;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, str.length);
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      if (ok) {
        onSuccess();
        return;
      }
    } catch (e) {}
    if (allowPrompt) {
      const promptTitle = String(origLabel || copiedLabel || "复制内容").replace(/<[^>]*>/g, "").trim();
      window.prompt(promptTitle || "复制内容", str);
    }
  };

  if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(str).then(onSuccess).catch(legacyCopy);
  } else {
    legacyCopy();
  }
}

function copyCouponCode(code, btnEl) {
  const t = I18N[lang];
  copyTextToClipboard(code, btnEl, t.copiedBtn, t.copyCodeBtn, true);
}

function splitAddressAndLandmark(addr) {
  const raw = String(addr || "").trim();
  const m = raw.match(/^(.*?)\s*([（(][^）)]+[）)])\s*$/);
  if (m && m[1].trim()) {
    return { main: m[1].trim(), landmark: m[2].trim() };
  }
  return { main: raw, landmark: "" };
}

function getCleanYandexAddress(addr) {
  return splitAddressAndLandmark(addr).main
    .replace(/\s*[（(][^）)]*[）)]\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getYandexMapsWebUrl() {
  return `https://yandex.ru/maps/?text=${encodeURIComponent(getCleanYandexAddress(shopAddress))}`;
}

function getYandexMapsUrl() {
  // 店面地图跳转严格只搜干净的门牌地址，不使用速递发货点坐标，也不搜索中文指路备注
  const q = encodeURIComponent(getCleanYandexAddress(shopAddress));
  const ua = navigator.userAgent || "";
  if (/android/i.test(ua)) {
    const fallbackWeb = encodeURIComponent(getYandexMapsWebUrl());
    return `intent://maps.yandex.ru/?text=${q}#Intent;scheme=yandexmaps;package=ru.yandex.yandexmaps;S.browser_fallback_url=${fallbackWeb};end`;
  }
  if (/iphone|ipad|ipod/i.test(ua)) {
    return `yandexmaps://maps.yandex.ru/?text=${q}`;
  }
  return getYandexMapsWebUrl();
}

function openYandexMapsApp(e) {
  const ua = navigator.userAgent || "";
  if (/iphone|ipad|ipod/i.test(ua)) {
    if (e) e.preventDefault();
    const webUrl = getYandexMapsWebUrl();
    window.location.href = getYandexMapsUrl();
    setTimeout(() => {
      if (!document.hidden) window.open(webUrl, "_blank", "noopener");
    }, 1100);
    return false;
  }
  return true;
}

function copyShopPickupAddress(btnEl, orderNo, silentOnFail = false) {
  const t = I18N[lang];
  copyTextToClipboard(getCleanYandexAddress(shopAddress), btnEl, t.courierCopied, btnEl ? btnEl.textContent : t.courierCopyBtn, !silentOnFail);
}

function getYandexGoDeliveryUrl() {
  const isAndroid = /android/i.test(navigator.userAgent || "");
  if (isAndroid) {
    const fallbackWeb = encodeURIComponent("https://dostavka.yandex.ru/");
    return `intent://route?start-lat=${shopLat}&start-lon=${shopLon}&tariffClass=courier#Intent;scheme=yandextaxi;package=ru.yandex.taxi;S.browser_fallback_url=${fallbackWeb};end`;
  }
  return `https://3.redirect.appmetrica.yandex.com/route?start-lat=${shopLat}&start-lon=${shopLon}&tariffClass=courier&appmetrica_tracking_id=1178268795219780156&lang=${lang === 'ru' ? 'ru' : 'en'}`;
}

function copyPayText(btnEl, text, originalLabel) {
  const t = I18N[lang];
  copyTextToClipboard(text, btnEl, t.payCopied, originalLabel, true);
}

function getMemberPayTabState(totalPrice) {
  const t = I18N[lang];
  const total = Math.max(0, Number(totalPrice || 0));
  const hasMember = (typeof memberToken !== "undefined" && !!memberToken && typeof memberState !== "undefined" && !!memberState && !!memberState.member);
  if (!hasMember) {
    return { eligible: false, reason: "guest", balance: 0, member: null, subLabel: t.payMemberGuestTag, shortSubLabel: t.payMemberGuestShort };
  }
  const m = memberState.member;
  const bal = Number(m.balance || 0);
  if (memberState.must_change_password) {
    return { eligible: false, reason: "pwd", balance: bal, member: m, subLabel: t.payMemberNeedPwdTag, shortSubLabel: t.payMemberNeedPwdShort };
  }
  if (!m.online_pay_enabled) {
    return { eligible: false, reason: "off", balance: bal, member: m, subLabel: t.payMemberOffTag, shortSubLabel: t.payMemberOffShort };
  }
  if (bal < total) {
    return { eligible: false, reason: "low", balance: bal, member: m, subLabel: t.payMemberLowTag(bal), shortSubLabel: t.payMemberLowShort(bal) };
  }
  return { eligible: true, reason: "ok", balance: bal, member: m, subLabel: `${bal} ₽`, shortSubLabel: `${bal}₽` };
}

function setPaymentMethodTab(tab) {
  const total = activeSuccessOrder ? (activeSuccessOrder.total_price || 0) : 0;
  if (tab === "member") {
    const st = getMemberPayTabState(total);
    if (!st.eligible) return;
  }
  activePayTab = tab;
  renderPaymentMethodBox(total);
}

function fmtPayMoneyShort(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return "0";
  const r = Math.round(n * 100) / 100;
  return String(r);
}

function resolveOnlinePayPromoAmounts(totalPrice) {
  const total = Math.max(0, Number(totalPrice || 0));
  const ord = activeSuccessOrder || null;
  const lockedFx = ord && Number(ord.pay_promo_fx_rate || 0) > 0 ? Number(ord.pay_promo_fx_rate) : 0;
  const fx = lockedFx > 0 ? lockedFx : (cnyToRubRate > 0 ? cnyToRubRate : 13.5);
  const origCnyNum = fx > 0 ? Math.round((total / fx) * 100) / 100 : 0;

  const promoRub = ord ? Math.max(0, Number(ord.pay_promo_rub || 0)) : 0;
  const rawPayableRub = ord ? Number(ord.pay_payable_rub || 0) : 0;
  const payableRub = (promoRub > 0 && rawPayableRub > 0) ? Math.round(rawPayableRub * 100) / 100 : total;

  const promoCny = ord ? Math.max(0, Number(ord.pay_promo_cny || 0)) : 0;
  const rawPayableCny = ord ? Number(ord.pay_payable_cny || 0) : 0;
  const payableCny = (promoCny > 0 && rawPayableCny > 0) ? Math.round(rawPayableCny * 100) / 100 : origCnyNum;

  return {
    origRub: total,
    promoRub,
    payableRub,
    origCny: origCnyNum,
    promoCny,
    payableCny,
    origCnyStr: origCnyNum.toFixed(2),
    payableCnyStr: promoCny > 0 ? fmtPayMoneyShort(payableCny) : origCnyNum.toFixed(2),
    promoCnyStr: fmtPayMoneyShort(promoCny),
    promoRubStr: fmtPayMoneyShort(promoRub),
    payableRubStr: fmtPayMoneyShort(payableRub)
  };
}

function renderPaymentMethodBox(totalPrice) {
  const tabsEl = document.getElementById("payMethodTabs");
  const bodyEl = document.getElementById("payMethodBody");
  if (!tabsEl || !bodyEl) return;
  const t = I18N[lang];
  const total = Math.max(0, Number(totalPrice || 0));
  const promo = resolveOnlinePayPromoAmounts(total);
  const memState = getMemberPayTabState(total);
  if (activePayTab === "member" && !memState.eligible) {
    activePayTab = lang === "ru" ? "bank" : "wechat";
  }

  const cnyPromoTabSub = promo.promoCny > 0 ? t.payPromoTabShortCny(promo.promoCnyStr) : "";
  const rubPromoTabSub = promo.promoRub > 0 ? t.payPromoTabShortRub(promo.promoRubStr) : "";
  const tabs = [
    { id: "wechat", icon: UI_ICO.wechat, cls: "wechat", label: t.payTabWechatShort, fullLabel: t.payTabWechat, disabled: false, sub: cnyPromoTabSub, promoSub: !!cnyPromoTabSub },
    { id: "alipay", icon: "支", cls: "alipay", label: t.payTabAlipayShort, fullLabel: t.payTabAlipay, disabled: false, sub: cnyPromoTabSub, promoSub: !!cnyPromoTabSub },
    { id: "bank", icon: UI_ICO.bank, cls: "bank", label: t.payTabBankShort, fullLabel: t.payTabBank, disabled: false, sub: rubPromoTabSub, promoSub: !!rubPromoTabSub },
    {
      id: "member",
      icon: UI_ICO.wallet,
      cls: memState.eligible ? "member" : "member disabled",
      label: t.payTabMemberShort,
      fullLabel: t.payTabMember,
      disabled: !memState.eligible,
      sub: memState.shortSubLabel,
      promoSub: false
    }
  ];
  tabsEl.className = "pay-method-tabs compact-4";
  tabsEl.innerHTML = tabs.map(tb => `
    <button type="button" class="pay-method-tab ${activePayTab === tb.id ? 'active' : ''} ${tb.disabled ? 'disabled' : ''}" ${tb.disabled ? 'disabled aria-disabled="true"' : `onclick="setPaymentMethodTab('${tb.id}')"`} title="${escHtml(tb.sub ? `${tb.fullLabel} · ${tb.sub}` : tb.fullLabel)}">
      <span class="pay-tab-top">
        <span class="pay-method-icon ${tb.cls}">${tb.icon}</span>
        <span class="pay-method-name">${tb.label}</span>
      </span>
      ${tb.sub ? `<span class="pay-method-tab-sub ${tb.disabled ? 'muted' : (tb.promoSub ? 'promo' : 'ok')}">${escHtml(tb.sub)}</span>` : ""}
    </button>
  `).join("");

  const proofSlotEl = document.getElementById("successProofSlot");
  if (proofSlotEl) {
    proofSlotEl.style.display = activePayTab === "member" ? "none" : "";
  }

  const listenerMatchedBannerHtml = (activeSuccessOrder && !activeSuccessOrder.is_paid && activeSuccessOrder.pay_match_status === "matched")
    ? `<div class="pay-listener-matched-banner">${t.payListenerMatchedHint}</div>`
    : "";

  const buildCompactHeroBarHtml = (currencyKind) => {
    const isCny = currencyKind === "CNY";
    const hasPromo = isCny ? promo.promoCny > 0 : promo.promoRub > 0;
    const origDisplay = isCny ? `¥${promo.origCnyStr}` : `${promo.origRub} ₽`;
    const finalDisplay = isCny ? `¥${promo.payableCnyStr}` : `${promo.payableRubStr} ₽`;
    const copyVal = isCny ? promo.payableCnyStr : promo.payableRubStr;
    const promoPill = hasPromo
      ? (isCny ? t.payPromoShortCny(promo.promoCnyStr) : t.payPromoShortRub(promo.promoRubStr))
      : "";
    return `
      <div class="pay-hero-bar">
        <div class="pay-hero-left">
          <span class="pay-hero-lbl">${escHtml(t.payHeroLabel)}</span>
          <span class="pay-hero-val">${escHtml(finalDisplay)}</span>
          ${hasPromo ? `<del class="pay-hero-orig">${escHtml(origDisplay)}</del><span class="pay-hero-promo-pill">${escHtml(promoPill)}</span>` : ""}
        </div>
        <button type="button" class="pay-hero-copy-btn" onclick="copyPayText(this, '${escHtml(String(copyVal))}', '${escHtml(t.payCopyAmtShort)}')">${t.payCopyAmtShort}</button>
      </div>
    `;
  };

  if (activePayTab === "member" && memState.eligible) {
    const afterBal = Math.max(0, Number((memState.balance - total).toFixed(2)));
    bodyEl.innerHTML = `
      <div class="pay-member-panel">
        <div class="pay-member-summary">
          <div class="pay-member-row">
            <span>${t.payMemberBalLabel}</span>
            <b>${memState.balance} ₽</b>
          </div>
          <div class="pay-member-row">
            <span>${t.payMemberOrderAmtLabel}</span>
            <b style="color:#DC2626;">-${total} ₽</b>
          </div>
          <div class="pay-member-row total">
            <span>${t.payMemberAfterLabel}</span>
            <b style="color:#15803D;">${afterBal} ₽</b>
          </div>
        </div>
        <button type="button" class="pay-member-confirm-btn" id="btnPayOrderMemberBalance" onclick="payActiveOrderWithMemberBalance(this)">
          ${UI_ICO.wallet} <span>${t.payMemberConfirmBtn} (${total} ₽)</span>
        </button>
      </div>
    `;
  } else if (activePayTab === "wechat") {
    const rawWQr = String(wechatPayQrUrl || "").trim();
    const safeWQr = safeHttpUrl(rawWQr) || (/^[a-z0-9_.\-/]+\.(?:png|jpe?g|webp|gif)$/i.test(rawWQr) ? rawWQr : "") || "pay_qr.png";
    const qrSrc = escHtml(safeWQr);
    bodyEl.innerHTML = `
      ${listenerMatchedBannerHtml}
      ${buildCompactHeroBarHtml("CNY")}
      <div class="pay-qr-hero-wrap">
        <div class="pay-qr pay-qr-2x">
          <img src="${qrSrc}" alt="微信收款码" loading="eager" decoding="async" onerror="if(!this.dataset.fb && this.src.indexOf('pay_qr.png')===-1){this.dataset.fb='1';this.src='pay_qr.png';return;}this.style.display='none'; this.parentNode.innerHTML='<span style=font-size:11.5px;color:#92400e;padding:8px;>${escHtml(t.payQrPlaceholder)}</span>';" />
        </div>
      </div>
    `;
  } else if (activePayTab === "alipay") {
    const rawAQr = String(alipayQrUrl || "").trim();
    const safeAlipayQr = safeHttpUrl(rawAQr) || (/^[a-z0-9_.\-/]+\.(?:png|jpe?g|webp|gif)$/i.test(rawAQr) ? rawAQr : "");
    const safeAlipayJump = safeHttpUrl(alipayJumpUrl);
    const hasQr = !!safeAlipayQr;
    const hasJump = !!safeAlipayJump;
    if (!hasQr && typeof loadRate === "function" && !window._ymgAlipayQrRetryOnce) {
      window._ymgAlipayQrRetryOnce = true;
      loadRate();
    }
    bodyEl.innerHTML = `
      ${listenerMatchedBannerHtml}
      ${buildCompactHeroBarHtml("CNY")}
      ${hasJump ? `<a href="${escHtml(safeAlipayJump)}" target="_blank" rel="noopener" class="pay-alipay-jump pay-alipay-jump-compact">${t.payAlipayJumpBtn}</a>` : ""}
      ${hasQr ? `
        <div class="pay-qr-hero-wrap ${hasJump ? 'has-jump' : ''}">
          <div class="pay-qr pay-qr-2x">
            <img src="${escHtml(safeAlipayQr)}" alt="支付宝收款码" loading="eager" decoding="async" onerror="this.style.display='none'; this.parentNode.innerHTML='<span style=font-size:11.5px;color:#92400e;padding:8px;>${escHtml(t.payAlipayMissing)}</span>';" />
          </div>
        </div>
      ` : (!hasJump ? `<div style="font-size:12.5px;color:#64748b;padding:12px 8px;">${t.payAlipayMissing}</div>` : "")}
    `;
  } else {
    const safeBankQr = safeHttpUrl(bankQrUrl);
    const phoneStr = bankPhone || shopPhone;
    const infoStr = bankTransferInfo || "";
    bodyEl.innerHTML = `
      ${listenerMatchedBannerHtml}
      ${buildCompactHeroBarHtml("RUB")}
      ${safeBankQr ? `
        <div class="pay-qr-hero-wrap has-bank-strip">
          <div class="pay-qr pay-qr-2x">
            <img src="${escHtml(safeBankQr)}" alt="银行转账二维码" onerror="this.style.display='none';" />
          </div>
        </div>
        <div class="pay-bank-inline-strip compact">
          <span>${UI_ICO.phone} <b>${escHtml(phoneStr)}</b></span>
          <button type="button" class="pay-copy-btn" onclick="copyPayText(this, '${escHtml(phoneStr)}', '${escHtml(t.payCopyPhone)}')">${t.payCopyPhone}</button>
          ${infoStr ? `<span style="color:#475569;">· ${escHtml(infoStr)}</span>` : ""}
        </div>
      ` : `
        <div class="pay-bank-compact-card">
          <div class="pay-bank-side-title">${t.payBankTitle}</div>
          <div class="pay-bank-phone pay-bank-phone-lg">${escHtml(phoneStr)}</div>
          ${infoStr ? `<div class="pay-bank-side-info">${escHtml(infoStr)}</div>` : ""}
          <button type="button" class="pay-copy-btn pay-bank-copy-btn" onclick="copyPayText(this, '${escHtml(phoneStr)}', '${escHtml(t.payCopyPhone)}')">${t.payCopyPhone}</button>
        </div>
      `}
    `;
  }
}

async function payActiveOrderWithMemberBalance(btnEl) {
  if (!activeSuccessOrder || activeSuccessOrder.is_paid) return;
  const t = I18N[lang];
  const total = Math.max(0, Number(activeSuccessOrder.total_price || 0));
  const memState = getMemberPayTabState(total);
  if (!memState.eligible || typeof memberToken === "undefined" || !memberToken) {
    renderPaymentMethodBox(total);
    return;
  }
  const origHtml = btnEl ? btnEl.innerHTML : "";
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = t.payMemberPayingBtn;
  }
  try {
    const res = await fetch(`${SUPABASE_URL}/rpc/pay_order_with_member_balance`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_member_token: memberToken,
        p_order_no: activeSuccessOrder.order_no,
        p_pin: activeSuccessOrder.claim_pin
      })
    });
    if (res.status === 404) {
      alert(t.payMemberSqlErr);
      if (btnEl) { btnEl.disabled = false; btnEl.innerHTML = origHtml; }
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) {
      const errCode = data && data.error;
      if (errCode === "ALREADY_PAID") {
        activeSuccessOrder.is_paid = true;
        activeSuccessOrder.payUiMode = "paid";
        if (typeof syncOrderDetailPayStepUi === "function") syncOrderDetailPayStepUi();
        if (typeof syncMyOrders === "function") syncMyOrders();
        return;
      }
      if (typeof mapMemberError === "function" && errCode) {
        alert(mapMemberError(errCode, data));
      } else {
        alert(t.netErr);
      }
      if (typeof refreshMemberDashboard === "function") refreshMemberDashboard({ silent: true, includeTx: false });
      if (btnEl) { btnEl.disabled = false; btnEl.innerHTML = origHtml; }
      renderPaymentMethodBox(total);
      return;
    }

    activeSuccessOrder.is_paid = true;
    activeSuccessOrder.payUiMode = "paid";
    try {
      const saved = JSON.parse(localStorage.getItem("hmj_my_orders") || "[]");
      if (Array.isArray(saved)) {
        const hit = saved.find(o => o && o.order_no === activeSuccessOrder.order_no);
        if (hit) {
          hit.is_paid = true;
          localStorage.setItem("hmj_my_orders", JSON.stringify(saved));
        }
      }
    } catch (ignored) {}

    if (data.member_balance_after !== undefined && typeof applyMemberBalanceAfterOrder === "function") {
      applyMemberBalanceAfterOrder(data.member_balance_after);
    }
    if (typeof refreshMemberDashboard === "function") {
      refreshMemberDashboard({ silent: true, includeTx: true });
    }
    if (typeof syncOrderDetailPayStepUi === "function") {
      syncOrderDetailPayStepUi();
    }
    if (typeof refreshSuccessLotteryBox === "function") {
      refreshSuccessLotteryBox();
    }
    if (typeof syncMyOrders === "function") {
      syncMyOrders();
    }
  } catch (e) {
    alert(t.netErr);
    if (btnEl) { btnEl.disabled = false; btnEl.innerHTML = origHtml; }
  }
}

let isDrawing = false;

function compressProofImage(file, maxWidth = 1000) {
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
        else reject(new Error("compress failed"));
      }, "image/jpeg", 0.8);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error("read failed"));
    };
    img.src = objUrl;
  });
}

function buildProofUploadHtml(orderNo, pin, proofUrl, prefix) {
  const t = I18N[lang];
  const safeDomSuffix = String(orderNo || "").replace(/[^A-Za-z0-9_-]/g, "_");
  const safePrefix = String(prefix || "ord").replace(/[^A-Za-z0-9_-]/g, "_");
  const statusId = `proofStatus_${safePrefix}_${safeDomSuffix}`;
  const safeProofUrl = safeHttpUrl(proofUrl);
  const proofHeading = lotteryEnabled ? t.proofTitle : t.proofTitleNoLottery;
  return `
    <div class="proof-box">
      <div style="font-size:12px;font-weight:700;color:#5C432D;margin-bottom:8px;text-align:center;">${proofHeading}</div>
      <div class="proof-row">
        ${safeProofUrl ? `<a href="${escHtml(safeProofUrl)}" target="_blank" rel="noopener"><img src="${escHtml(safeProofUrl)}" class="proof-thumb" alt="proof" /></a>` : ""}
        <div style="display:flex;flex-direction:column;align-items:center;">
          <label class="btn-proof-upload">
            <span>${safeProofUrl ? t.proofReuploadBtn : t.proofUploadBtn}</span>
            <input type="file" accept="image/*" style="display:none;" data-order-no="${escHtml(orderNo)}" data-pin="${escHtml(pin)}" data-status-id="${escHtml(statusId)}" onchange="handlePaymentProofUpload(this, this.dataset.orderNo, this.dataset.pin, this.dataset.statusId)" />
          </label>
          <div id="${escHtml(statusId)}" style="font-size:11.5px;color:${safeProofUrl ? '#15803d' : '#786452'};margin-top:5px;font-weight:600;text-align:center;">
            ${safeProofUrl ? t.proofUploadedOk : ""}
          </div>
        </div>
      </div>
    </div>
  `;
}

function buildCompactSuccessProofHtml(orderNo, pin, proofUrl, showCopyOrderBtn) {
  const t = I18N[lang];
  const safeDomSuffix = String(orderNo || "").replace(/[^A-Za-z0-9_-]/g, "_");
  const statusId = `proofStatus_succ_${safeDomSuffix}`;
  const safeProofUrl = safeHttpUrl(proofUrl);

  if (safeProofUrl) {
    return `
      <div class="proof-box proof-box-compact">
        <div class="proof-uploaded-compact-row">
          <a href="${escHtml(safeProofUrl)}" target="_blank" rel="noopener"><img src="${escHtml(safeProofUrl)}" class="proof-thumb" alt="proof" /></a>
          <div class="proof-uploaded-compact-right">
            <label class="btn-proof-upload pay-act-upload compact-reupload">
              <span>${t.proofReuploadShort}</span>
              <input type="file" accept="image/*" style="display:none;" data-order-no="${escHtml(orderNo)}" data-pin="${escHtml(pin)}" data-status-id="${escHtml(statusId)}" onchange="handlePaymentProofUpload(this, this.dataset.orderNo, this.dataset.pin, this.dataset.statusId)" />
            </label>
            <div id="${escHtml(statusId)}" class="pay-proof-status ok">${t.proofUploadedOk}</div>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="pay-action-row">
      <label class="btn-proof-upload pay-act-upload">
        <span>${t.proofUploadShort}</span>
        <input type="file" accept="image/*" style="display:none;" data-order-no="${escHtml(orderNo)}" data-pin="${escHtml(pin)}" data-status-id="${escHtml(statusId)}" onchange="handlePaymentProofUpload(this, this.dataset.orderNo, this.dataset.pin, this.dataset.statusId)" />
      </label>
      ${showCopyOrderBtn && orderNo ? `<button type="button" class="pay-act-copy-no" onclick="copyPayText(this, '${escHtml(orderNo)}', '${escHtml(t.payCopyOrderNoteShort)}')">${t.payCopyOrderNoteShort}</button>` : ""}
    </div>
    <div id="${escHtml(statusId)}" class="pay-proof-status"></div>
  `;
}

function renderSuccessProofSlot() {
  const el = document.getElementById("successProofSlot");
  if (!el || !activeSuccessOrder) return;
  const showCopyOrderBtn = (activeSuccessOrder.payUiMode || "full") === "full";
  el.innerHTML = buildCompactSuccessProofHtml(
    activeSuccessOrder.order_no,
    activeSuccessOrder.claim_pin,
    activeSuccessOrder.payment_proof_url || "",
    showCopyOrderBtn
  );
}

async function handlePaymentProofUpload(inputEl, orderNo, pin, statusId) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  const t = I18N[lang];
  const st = document.getElementById(statusId);
  if (st) { st.style.color = "#2563eb"; st.textContent = t.proofUploading; }
  try {
    let blob = file;
    try {
      blob = await compressProofImage(file, 1000);
    } catch (compErr) {
      if (file.size > 4 * 1024 * 1024) throw compErr;
    }
    const mime = blob.type || file.type || "image/jpeg";
    const ext = mime === "image/png" ? "png" : (mime === "image/webp" ? "webp" : "jpg");
    const objectPath = `orders/${orderNo}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
    const upRes = await fetch(`${SUPABASE_ORIGIN}/storage/v1/object/payment-proofs/${objectPath}`, {
      method: "POST",
      headers: {
        "apikey": SUPABASE_KEY,
        "Content-Type": mime
      },
      body: blob
    });
    if (!upRes.ok) {
      let detail = `HTTP ${upRes.status}`;
      try {
        const errJson = await upRes.json();
        detail = errJson.message || errJson.error || detail;
      } catch (ignored) {}
      throw new Error(`存储上传失败: ${detail}`);
    }
    const publicUrl = `${SUPABASE_ORIGIN}/storage/v1/object/public/payment-proofs/${objectPath}`;
    const rpcRes = await callRpc("submit_order_payment_proof", {
      p_order_no: orderNo,
      p_pin: pin,
      p_proof_url: publicUrl
    });
    if (!rpcRes || !rpcRes.ok) throw new Error((rpcRes && rpcRes.error) || "订单绑定失败");
    if (activeSuccessOrder && activeSuccessOrder.order_no === orderNo) {
      activeSuccessOrder.payment_proof_url = publicUrl;
      if (typeof syncOrderDetailPayStepUi === "function") {
        syncOrderDetailPayStepUi();
      } else {
        renderSuccessProofSlot();
      }
    }
    await syncMyOrders();
  } catch (e) {
    if (st) {
      st.style.color = "#dc2626";
      st.textContent = `${t.proofUploadErr}${e && e.message ? `（${e.message}）` : ""}`;
    }
  } finally {
    inputEl.value = "";
  }
}

function buildCourierTrackHtml(orderNo, pin, trackUrl, arrivingAt, prefix) {
  const t = I18N[lang];
  const safeDomSuffix = String(orderNo || "").replace(/[^A-Za-z0-9_-]/g, "_");
  const safePrefix = String(prefix || "ord").replace(/[^A-Za-z0-9_-]/g, "_");
  const inputId = `trackInput_${safePrefix}_${safeDomSuffix}`;
  const msgId = `trackMsg_${safePrefix}_${safeDomSuffix}`;
  const safeTrack = safeHttpUrl(trackUrl);
  return `
    <div class="courier-track-box">
      <div class="courier-track-row">
        <input id="${escHtml(inputId)}" value="${escHtml(safeTrack)}" placeholder="${escHtml(t.trackInputPh)}" />
        <button type="button" class="btn-mini" style="padding:0 12px;" data-order-no="${escHtml(orderNo)}" data-pin="${escHtml(pin)}" data-input-id="${escHtml(inputId)}" data-msg-id="${escHtml(msgId)}" onclick="handleSaveCourierTrack(this.dataset.orderNo, this.dataset.pin, this.dataset.inputId, this.dataset.msgId)">${t.trackSaveBtn}</button>
      </div>
      <div id="${escHtml(msgId)}" style="font-size:11.5px;color:#15803d;margin-top:4px;font-weight:600;">
        ${safeTrack ? `${t.trackSavedTag} · <a href="${escHtml(safeTrack)}" target="_blank" rel="noopener" style="color:#A6530A;">↗</a>` : ""}
      </div>
      <button type="button" class="btn-arriving ${arrivingAt ? 'sent' : ''}" data-order-no="${escHtml(orderNo)}" data-pin="${escHtml(pin)}" onclick="handleNotifyCourierArriving(this.dataset.orderNo, this.dataset.pin, this)">
        ${arrivingAt ? t.arrivingSentBtn : t.arrivingBtn}
      </button>
    </div>
  `;
}

function renderSuccessCourierSlot() {
  const el = document.getElementById("successCourierTrackSlot");
  if (!el || !activeSuccessOrder) return;
  const t = I18N[lang];
  const orderNo = activeSuccessOrder.order_no;
  const pin = activeSuccessOrder.claim_pin;
  const trackUrl = activeSuccessOrder.courier_track_url || "";
  const arrivingAt = activeSuccessOrder.courier_arriving_at || null;
  const safeDomSuffix = String(orderNo || "").replace(/[^A-Za-z0-9_-]/g, "_");
  const inputId = `trackInput_succ_${safeDomSuffix}`;
  const msgId = `trackMsg_succ_${safeDomSuffix}`;
  const safeTrack = safeHttpUrl(trackUrl);
  const isAndroid = /android/i.test(navigator.userAgent || "");
  el.innerHTML = `
    <div class="courier-act-row">
      <a href="${getYandexGoDeliveryUrl()}" ${isAndroid ? "" : 'target="_blank" rel="noopener"'} class="btn-courier-go" onclick="copyShopPickupAddress(this, '${escHtml(orderNo)}', true)">${t.courierGoShort}</a>
      <button type="button" class="btn-arriving btn-arriving-compact ${arrivingAt ? 'sent' : ''}" data-compact="1" data-order-no="${escHtml(orderNo)}" data-pin="${escHtml(pin)}" onclick="handleNotifyCourierArriving(this.dataset.orderNo, this.dataset.pin, this)">${arrivingAt ? t.arrivingSentShort : t.arrivingShort}</button>
    </div>
    <div class="courier-track-row compact">
      <input id="${escHtml(inputId)}" value="${escHtml(safeTrack)}" placeholder="${escHtml(t.trackInputPhShort)}" />
      <button type="button" class="btn-track-save-compact" data-order-no="${escHtml(orderNo)}" data-pin="${escHtml(pin)}" data-input-id="${escHtml(inputId)}" data-msg-id="${escHtml(msgId)}" onclick="handleSaveCourierTrack(this.dataset.orderNo, this.dataset.pin, this.dataset.inputId, this.dataset.msgId)">${t.trackSaveShort}</button>
    </div>
    <div id="${escHtml(msgId)}" class="courier-track-msg">${safeTrack ? `${t.trackSavedTag} · <a href="${escHtml(safeTrack)}" target="_blank" rel="noopener" style="color:#A6530A;">↗</a>` : ""}</div>
  `;
}

async function handleSaveCourierTrack(orderNo, pin, inputId, msgId) {
  const t = I18N[lang];
  const val = (document.getElementById(inputId)?.value || "").trim();
  const safeVal = safeHttpUrl(val);
  const msgEl = document.getElementById(msgId);
  if (!safeVal || /[\s<>\[\]()"`]/.test(safeVal)) {
    if (msgEl) { msgEl.style.color = "#dc2626"; msgEl.textContent = t.trackInvalidUrl; }
    return;
  }
  try {
    const res = await callRpc("submit_courier_track", {
      p_order_no: orderNo,
      p_pin: pin,
      p_track_url: safeVal,
      p_arriving: false
    });
    if (res && res.ok) {
      if (activeSuccessOrder && activeSuccessOrder.order_no === orderNo) {
        activeSuccessOrder.courier_track_url = safeVal;
      }
      if (msgEl) {
        msgEl.style.color = "#15803d";
        msgEl.innerHTML = `${t.trackSavedTag} · <a href="${escHtml(safeVal)}" target="_blank" rel="noopener" style="color:#A6530A;">↗</a>`;
      }
      syncMyOrders();
    } else if (msgEl) {
      msgEl.style.color = "#dc2626";
      msgEl.textContent = `${t.errGeneric}${res && res.error ? ` (${res.error})` : ""}`;
    }
  } catch (e) {
    if (msgEl) {
      msgEl.style.color = "#dc2626";
      msgEl.textContent = `${t.errGeneric}${e && e.message ? ` (${e.message})` : ""}`;
    }
  }
}

async function handleNotifyCourierArriving(orderNo, pin, btnEl) {
  const t = I18N[lang];
  if (btnEl) btnEl.disabled = true;
  try {
    const res = await callRpc("submit_courier_track", {
      p_order_no: orderNo,
      p_pin: pin,
      p_track_url: "",
      p_arriving: true
    });
    if (res && res.ok) {
      if (activeSuccessOrder && activeSuccessOrder.order_no === orderNo) {
        activeSuccessOrder.courier_arriving_at = res.courier_arriving_at || new Date().toISOString();
      }
      if (btnEl) {
        btnEl.classList.add("sent");
        btnEl.innerHTML = btnEl.dataset.compact === "1" ? t.arrivingSentShort : t.arrivingSentBtn;
      }
      syncMyOrders();
    } else {
      alert(`${t.errGeneric}${res && res.error ? ` (${res.error})` : ""}`);
    }
  } catch (e) {
    alert(`${t.errGeneric}${e && e.message ? ` (${e.message})` : ""}`);
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}
