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
      window.prompt(origLabel || copiedLabel || "复制内容", str);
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

function setPaymentMethodTab(tab) {
  activePayTab = tab;
  renderPaymentMethodBox(activeSuccessOrder ? (activeSuccessOrder.total_price || 0) : 0);
}

function renderPaymentMethodBox(totalPrice) {
  const tabsEl = document.getElementById("payMethodTabs");
  const bodyEl = document.getElementById("payMethodBody");
  if (!tabsEl || !bodyEl) return;
  const t = I18N[lang];
  const curOrderNo = activeSuccessOrder && activeSuccessOrder.order_no ? String(activeSuccessOrder.order_no) : "";
  const buildPayOrderNoteHtml = (sideMode) => {
    if (!curOrderNo) return "";
    return `
      <div class="pay-order-note-box ${sideMode ? "side" : ""}">
        <div class="pay-order-note-title">${t.payOrderNoteTip}</div>
        <div class="pay-order-note-actions">
          <span class="pay-order-no-code">${escHtml(curOrderNo)}</span>
          <button type="button" class="pay-copy-order-btn" onclick="copyPayText(this, '${escHtml(curOrderNo)}', '${escHtml(t.payCopyOrderNo)}')">${t.payCopyOrderNo}</button>
        </div>
      </div>
    `;
  };
  const rmbVal = toRmb(totalPrice);
  const tabs = [
    { id: "wechat", icon: UI_ICO.wechat, cls: "wechat", label: t.payTabWechat },
    { id: "alipay", icon: "支", cls: "alipay", label: t.payTabAlipay },
    { id: "bank", icon: UI_ICO.bank, cls: "bank", label: t.payTabBank }
  ];
  tabsEl.className = "pay-method-tabs";
  tabsEl.innerHTML = tabs.map(tb => `
    <button type="button" class="pay-method-tab ${activePayTab === tb.id ? 'active' : ''}" onclick="setPaymentMethodTab('${tb.id}')">
      <span class="pay-method-icon ${tb.cls}">${tb.icon}</span>
      <span class="pay-method-name">${tb.label}</span>
    </button>
  `).join("");

  const buildAmtBarHtml = (displayAmt, copyVal, sideMode) => `
    <div class="pay-amt-bar ${sideMode ? "side" : ""}">
      <span>${displayAmt}</span>
      <button type="button" class="pay-copy-btn" onclick="copyPayText(this, '${escHtml(String(copyVal))}', '${escHtml(t.payCopyAmt)}')">${t.payCopyAmt}</button>
    </div>
  `;
  const buildQrWithSideHtml = (qrInnerHtml, displayAmt, copyVal) => `
    <div class="pay-qr-row">
      <div class="pay-qr">${qrInnerHtml}</div>
      <div class="pay-qr-side">
        ${buildAmtBarHtml(displayAmt, copyVal, true)}
        ${buildPayOrderNoteHtml(true)}
      </div>
    </div>
  `;

  if (activePayTab === "wechat") {
    const qrSrc = escHtml(wechatPayQrUrl || "pay_qr.png");
    bodyEl.innerHTML = `
      ${buildQrWithSideHtml(
        `<img src="${qrSrc}" alt="微信收款码" onerror="this.style.display='none'; this.parentNode.innerHTML='<span style=font-size:11.5px;color:#92400e;padding:8px;>${escHtml(t.payQrPlaceholder)}</span>';" />`,
        `¥${rmbVal}`,
        rmbVal
      )}
      <div class="pay-hint-line">${t.payWechatHint}</div>
    `;
  } else if (activePayTab === "alipay") {
    const hasQr = !!alipayQrUrl;
    const hasJump = !!alipayJumpUrl;
    bodyEl.innerHTML = `
      ${hasJump ? `<a href="${escHtml(alipayJumpUrl)}" target="_blank" rel="noopener" class="pay-alipay-jump">${t.payAlipayJumpBtn}</a>` : ""}
      ${hasQr ? buildQrWithSideHtml(
        `<img src="${escHtml(alipayQrUrl)}" alt="支付宝收款码" onerror="this.style.display='none';" />`,
        `¥${rmbVal}`,
        rmbVal
      ) : (hasJump ? `
        ${buildAmtBarHtml(`¥${rmbVal}`, rmbVal, false)}
        ${buildPayOrderNoteHtml(false)}
      ` : `<div style="font-size:12.5px;color:#64748b;padding:12px 8px;">${t.payAlipayMissing}</div>`)}
      ${(hasQr || hasJump) ? `<div class="pay-hint-line">${t.payAlipayHint}</div>` : ""}
    `;
  } else {
    const phoneStr = bankPhone || shopPhone;
    const infoStr = bankTransferInfo || "";
    const bankLeftHtml = `
      <div class="pay-bank-side-card">
        <div class="pay-bank-side-title">${t.payBankTitle}</div>
        <div class="pay-bank-phone">${escHtml(phoneStr)}</div>
        <button type="button" class="pay-copy-btn" onclick="copyPayText(this, '${escHtml(phoneStr)}', '${escHtml(t.payCopyPhone)}')">${t.payCopyPhone}</button>
        ${infoStr ? `<div class="pay-bank-side-info">${escHtml(infoStr)}</div>` : ""}
      </div>
    `;
    bodyEl.innerHTML = `
      ${bankQrUrl ? `
        ${buildQrWithSideHtml(
          `<img src="${escHtml(bankQrUrl)}" alt="银行转账二维码" onerror="this.style.display='none';" />`,
          `${totalPrice} ₽`,
          totalPrice
        )}
        <div class="pay-bank-inline-strip">
          <span>${UI_ICO.phone} <b>${escHtml(phoneStr)}</b></span>
          <button type="button" class="pay-copy-btn" onclick="copyPayText(this, '${escHtml(phoneStr)}', '${escHtml(t.payCopyPhone)}')">${t.payCopyPhone}</button>
          ${infoStr ? `<span style="color:#475569;">· ${escHtml(infoStr)}</span>` : ""}
        </div>
      ` : `
        <div class="pay-qr-row">
          ${bankLeftHtml}
          <div class="pay-qr-side">
            ${buildAmtBarHtml(`${totalPrice} ₽`, totalPrice, true)}
            ${buildPayOrderNoteHtml(true)}
          </div>
        </div>
      `}
      <div class="pay-hint-line">${t.payBankHint}</div>
    `;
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
  const statusId = `proofStatus_${prefix}_${orderNo}`;
  const proofHeading = lotteryEnabled ? t.proofTitle : t.proofTitleNoLottery;
  return `
    <div class="proof-box">
      <div style="font-size:12px;font-weight:700;color:#5C432D;margin-bottom:8px;text-align:center;">${proofHeading}</div>
      <div class="proof-row">
        ${proofUrl ? `<a href="${escHtml(proofUrl)}" target="_blank" rel="noopener"><img src="${escHtml(proofUrl)}" class="proof-thumb" alt="proof" /></a>` : ""}
        <div style="display:flex;flex-direction:column;align-items:center;">
          <label class="btn-proof-upload">
            <span>${proofUrl ? t.proofReuploadBtn : t.proofUploadBtn}</span>
            <input type="file" accept="image/*" style="display:none;" onchange="handlePaymentProofUpload(this, '${escHtml(orderNo)}', '${escHtml(pin)}', '${statusId}')" />
          </label>
          <div id="${statusId}" style="font-size:11.5px;color:${proofUrl ? '#15803d' : '#786452'};margin-top:5px;font-weight:600;text-align:center;">
            ${proofUrl ? t.proofUploadedOk : ""}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderSuccessProofSlot() {
  const el = document.getElementById("successProofSlot");
  if (!el || !activeSuccessOrder) return;
  el.innerHTML = buildProofUploadHtml(
    activeSuccessOrder.order_no,
    activeSuccessOrder.claim_pin,
    activeSuccessOrder.payment_proof_url || "",
    "succ"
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
        "Content-Type": mime,
        "x-upsert": "true"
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
  const inputId = `trackInput_${prefix}_${orderNo}`;
  const msgId = `trackMsg_${prefix}_${orderNo}`;
  return `
    <div class="courier-track-box">
      <div class="courier-track-row">
        <input id="${inputId}" value="${escHtml(trackUrl || "")}" placeholder="${escHtml(t.trackInputPh)}" />
        <button type="button" class="btn-mini" style="padding:0 12px;" onclick="handleSaveCourierTrack('${escHtml(orderNo)}', '${escHtml(pin)}', '${inputId}', '${msgId}')">${t.trackSaveBtn}</button>
      </div>
      <div id="${msgId}" style="font-size:11.5px;color:#15803d;margin-top:4px;font-weight:600;">
        ${trackUrl ? `${t.trackSavedTag} · <a href="${escHtml(trackUrl)}" target="_blank" rel="noopener" style="color:#A6530A;">↗</a>` : ""}
      </div>
      <button type="button" class="btn-arriving ${arrivingAt ? 'sent' : ''}" onclick="handleNotifyCourierArriving('${escHtml(orderNo)}', '${escHtml(pin)}', this)">
        ${arrivingAt ? t.arrivingSentBtn : t.arrivingBtn}
      </button>
    </div>
  `;
}

function renderSuccessCourierSlot() {
  const el = document.getElementById("successCourierTrackSlot");
  if (!el || !activeSuccessOrder) return;
  el.innerHTML = buildCourierTrackHtml(
    activeSuccessOrder.order_no,
    activeSuccessOrder.claim_pin,
    activeSuccessOrder.courier_track_url || "",
    activeSuccessOrder.courier_arriving_at || null,
    "succ"
  );
}

async function handleSaveCourierTrack(orderNo, pin, inputId, msgId) {
  const t = I18N[lang];
  const val = (document.getElementById(inputId)?.value || "").trim();
  const msgEl = document.getElementById(msgId);
  if (!/^https?:\/\//i.test(val)) {
    if (msgEl) { msgEl.style.color = "#dc2626"; msgEl.textContent = t.trackInvalidUrl; }
    return;
  }
  const res = await callRpc("submit_courier_track", {
    p_order_no: orderNo,
    p_pin: pin,
    p_track_url: val,
    p_arriving: false
  });
  if (res && res.ok) {
    if (activeSuccessOrder && activeSuccessOrder.order_no === orderNo) {
      activeSuccessOrder.courier_track_url = val;
    }
    if (msgEl) {
      msgEl.style.color = "#15803d";
      msgEl.innerHTML = `${t.trackSavedTag} · <a href="${escHtml(val)}" target="_blank" rel="noopener" style="color:#A6530A;">↗</a>`;
    }
    syncMyOrders();
  } else if (msgEl) {
    msgEl.style.color = "#dc2626";
    msgEl.textContent = t.errGeneric;
  }
}

async function handleNotifyCourierArriving(orderNo, pin, btnEl) {
  const t = I18N[lang];
  if (btnEl) btnEl.disabled = true;
  const res = await callRpc("submit_courier_track", {
    p_order_no: orderNo,
    p_pin: pin,
    p_track_url: "",
    p_arriving: true
  });
  if (btnEl) btnEl.disabled = false;
  if (res && res.ok) {
    if (activeSuccessOrder && activeSuccessOrder.order_no === orderNo) {
      activeSuccessOrder.courier_arriving_at = res.courier_arriving_at || new Date().toISOString();
    }
    if (btnEl) {
      btnEl.classList.add("sent");
      btnEl.textContent = t.arrivingSentBtn;
    }
    syncMyOrders();
  } else {
    alert(t.errGeneric);
  }
}
