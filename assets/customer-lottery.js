// ================= 顾客端奖池公示、幸运转盘、奖券生成与找回 =================
async function loadPoolShowcase() {
  try {
    const res = await fetch(`${SUPABASE_URL}/rpc/get_lottery_pool_summary`, {
      method: "POST",
      headers: HEADERS,
      body: "{}"
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        poolSummary = data;
        renderPoolShowcase();
        return;
      }
    }
  } catch (e) {}
  // 若尚未执行 v2 升级脚本，降级读取启用奖项名称
  try {
    const res2 = await fetch(`${SUPABASE_URL}/lottery_prizes?select=id,name_zh,name_ru,probability,active&active=eq.true&order=id.asc`, { headers: HEADERS });
    if (res2.ok) {
      const rows = await res2.json();
      poolSummary = rows.filter(r => parseFloat(r.probability) > 0).map(r => ({ ...r, remaining_count: null }));
      renderPoolShowcase();
    }
  } catch (e) {}
}

function renderPoolShowcase() {
  const box = document.getElementById("poolShowcase");
  const inner = document.getElementById("poolShowcaseInner");
  if (!lotteryEnabled || !poolSummary || poolSummary.length === 0) {
    box.classList.remove("show");
    return;
  }
  const t = I18N[lang];
  const availablePrizes = poolSummary.filter(p => p.remaining_count === null || p.remaining_count > 0);
  if (availablePrizes.length === 0) {
    box.classList.remove("show");
    return;
  }
  inner.innerHTML = `<span class="pool-label">${t.poolTitleWithMin(lotteryMinAmount)}</span>` + availablePrizes.map(p => {
    const name = lang === "zh" ? (p.name_zh || p.name_ru) : (p.name_ru || p.name_zh);
    const rem = p.remaining_count !== null ? ` <b>(${escHtml(t.poolLeft(p.remaining_count))})</b>` : "";
    return `<span class="pool-pill">${escHtml(name)}${rem}</span>`;
  }).join("");
  box.classList.add("show");
}

function getSavedOrders() {
  try {
    const raw = localStorage.getItem("hmj_my_orders");
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}

function saveOrderToLocal(entry) {
  const list = getSavedOrders().filter(x => x.order_no !== entry.order_no);
  list.unshift(entry);
  localStorage.setItem("hmj_my_orders", JSON.stringify(list.slice(0, 15)));
}

function formatMoscowDate(isoStr) {
  if (!isoStr) return "";
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Moscow",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date(isoStr));
  } catch (e) { return isoStr.slice(0, 10); }
}

function formatMoscowDateTime(isoStr) {
  if (!isoStr) return "";
  try {
    return new Date(isoStr).toLocaleString(lang === "zh" ? "zh-CN" : "ru-RU", {
      timeZone: "Europe/Moscow",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch (e) { return isoStr; }
}

async function callRpc(fnName, params) {
  const res = await fetch(`${SUPABASE_URL}/rpc/${fnName}`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify(params)
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error((data && (data.error || data.message)) || `RPC failed (HTTP ${res.status})`);
  }
  return data;
}

const _couponCache = {};

function makeQrObject(payloadStr) {
  if (typeof qrcode === "undefined") return null;
  if (qrcode.stringToBytesFuncs && qrcode.stringToBytesFuncs["UTF-8"]) {
    qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];
  }
  const qr = qrcode(0, "M");
  qr.addData(payloadStr, "Byte");
  qr.make();
  return qr;
}

function buildQrImgHtml(payloadStr) {
  try {
    const qr = makeQrObject(payloadStr);
    return qr ? qr.createImgTag(5, 8) : "";
  } catch (e) { return ""; }
}

function getCouponState(coupon) {
  if (!coupon) return "missing";
  if (coupon.status === "used" || coupon.used_at) return "used";
  const now = Date.now();
  if (coupon.valid_from && now < new Date(coupon.valid_from).getTime()) return "not_yet";
  if (coupon.expires_at && now > new Date(coupon.expires_at).getTime()) return "expired";
  return "active";
}

function renderCouponCardHtml(coupon) {
  const t = I18N[lang];
  const prizeLabel = lang === "zh" ? (coupon.prize_name_zh || coupon.prize_name_ru) : (coupon.prize_name_ru || coupon.prize_name_zh);
  const state = getCouponState(coupon);
  const vfDate = formatMoscowDate(coupon.valid_from);
  const exDate = formatMoscowDate(coupon.expires_at);
  const qrPayload = JSON.stringify({
    c: coupon.code,
    p: coupon.prize_name_zh || prizeLabel,
    o: coupon.order_no,
    vf: vfDate,
    ex: exDate
  });
  _couponCache[coupon.code] = { coupon, prizeLabel, qrPayload };
  const qrImg = buildQrImgHtml(qrPayload);

  let statusBadge = `<span class="status-pill ready">${t.statusActive}</span>`;
  if (state === "not_yet") statusBadge = `<span class="status-pill waiting">${t.statusNotYet}</span>`;
  if (state === "used") statusBadge = `<span class="status-pill used">${t.statusUsed(formatMoscowDateTime(coupon.used_at))}</span>`;
  if (state === "expired") statusBadge = `<span class="status-pill lost">${t.statusExpired}</span>`;

  const showSaveActions = state === "active" || state === "not_yet";

  return `
    <div class="coupon-card ${state === 'used' || state === 'expired' ? state : ''}">
      <div class="coupon-prize">${UI_ICO.ticket} ${escHtml(prizeLabel)}</div>
      ${qrImg ? `<div class="coupon-qr-box">${qrImg}</div>` : ""}
      <div class="coupon-code-pill">${escHtml(coupon.code)}</div>
      <div class="coupon-dates">
        <div>${t.orderNoLabel} ${escHtml(coupon.order_no)}</div>
        <div>${t.validFromLabel}: <b>${escHtml(formatMoscowDateTime(coupon.valid_from))}</b> (MSK)</div>
        <div>${t.expiresLabel}: <b>${escHtml(formatMoscowDateTime(coupon.expires_at))}</b> (MSK)</div>
        ${coupon.used_order_no ? `<div>${escHtml(t.memCouponUsedOrderLabel || (lang === "zh" ? "核销订单" : "Заказ оплаты"))}: <b>${escHtml(coupon.used_order_no)}</b></div>` : ""}
      </div>
      <div class="coupon-rule">${t.couponRule}</div>
      <div>${statusBadge}</div>
      ${showSaveActions ? `
        <div class="coupon-save-tip">${t.saveCouponTip}</div>
        <div class="coupon-actions">
          <button type="button" class="btn-save-coupon" data-code="${escHtml(coupon.code)}" onclick="saveCouponCardImage(this.dataset.code, this)">${t.saveCouponBtn}</button>
          <button type="button" class="btn-copy-coupon" data-code="${escHtml(coupon.code)}" onclick="copyCouponCode(this.dataset.code, this)">${t.copyCodeBtn}</button>
        </div>
        <div class="coupon-preview-slot"></div>
      ` : ""}
    </div>
  `;
}

function measureWrappedLines(ctx, text, maxWidth) {
  const lines = [];
  let line = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const testLine = line + ch;
    if (ctx.measureText(testLine).width > maxWidth && line.length > 0) {
      const lastSpace = line.lastIndexOf(" ");
      if (lastSpace > line.length * 0.45 && /[A-Za-zА-Яа-яЁё0-9]/.test(ch)) {
        lines.push(line.slice(0, lastSpace));
        line = line.slice(lastSpace + 1) + ch;
      } else {
        lines.push(line);
        line = ch === " " ? "" : ch;
      }
    } else {
      line = testLine;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function loadCanvasImage(src) {
  return new Promise(resolve => {
    if (location.protocol === "file:") { resolve(null); return; }
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = setTimeout(() => resolve(null), 3000);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = src;
  });
}

function drawMascotBadge(ctx, cx, cy, r, mascotImg) {
  ctx.save();
  // 外圆底与描边
  ctx.fillStyle = "#FEF3C7";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#B45309";
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, r - 3, 0, Math.PI * 2);
  ctx.clip();

  if (mascotImg) {
    const iw = mascotImg.naturalWidth || mascotImg.width;
    const ih = mascotImg.naturalHeight || mascotImg.height;
    const size = r * 2;
    const scale = Math.max(size / iw, size / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.drawImage(mascotImg, cx - dw / 2, cy - dh / 2, dw, dh);
  } else {
    // 参考 mascot.png 的胖嘟嘟白小鸡兜底造型
    // 黄色小脚
    ctx.fillStyle = "#EAB308";
    ctx.fillRect(cx - 14, cy + 24, 9, 12);
    ctx.fillRect(cx + 5, cy + 24, 9, 12);
    // 举起的小翅膀
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.ellipse(cx - 28, cy + 4, 9, 17, -0.45, 0, Math.PI * 2);
    ctx.fill();
    // 胖胖白色水滴身体
    ctx.beginPath();
    ctx.moveTo(cx, cy - 22);
    ctx.bezierCurveTo(cx + 28, cy - 6, cx + 34, cy + 26, cx, cy + 28);
    ctx.bezierCurveTo(cx - 34, cy + 26, cx - 28, cy - 6, cx, cy - 22);
    ctx.closePath();
    ctx.fill();
    // 红色鸡冠
    ctx.fillStyle = "#DC2626";
    ctx.beginPath();
    ctx.ellipse(cx, cy - 28, 10, 14, -0.1, 0, Math.PI * 2);
    ctx.fill();
    // 红色大肉髯
    ctx.beginPath();
    ctx.ellipse(cx, cy + 8, 9, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    // 小眼睛与黄嘴巴
    ctx.fillStyle = "#1E293B";
    ctx.beginPath();
    ctx.arc(cx - 6, cy - 11, 2.2, 0, Math.PI * 2);
    ctx.arc(cx + 6, cy - 11, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#F59E0B";
    ctx.beginPath();
    ctx.moveTo(cx, cy - 9);
    ctx.lineTo(cx - 5, cy - 3);
    ctx.lineTo(cx + 5, cy - 3);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

async function saveCouponCardImage(code, btnEl) {
  const entry = _couponCache[code];
  if (!entry) return;
  const t = I18N[lang];
  const { coupon, qrPayload } = entry;

  const mascotImg = await loadCanvasImage(mascotUrl || "mascot.png");

  const canvas = document.createElement("canvas");
  canvas.width = 900;
  const ctx = canvas.getContext("2d");

  // 先计算注意事项换行后的精确高度，避免底部出现大片空白
  const rules = [
    "① Этот купон не обменивается на наличные, не выдается сдача, не подлежит перепродаже, поврежденный, исправленный или скопированный купон недействителен, потерянный не восстанавливается（本券不兑换现金、不找零、不可转售，破损、涂改、影印无效，遗失不补）",
    "② Каждый стол и каждый заказ допускают использование только одной карты, использование вместе с другими акциями запрещено, нельзя комбинировать с другими скидками кафе（每桌每单限用1张，不可叠加使用，不与店内其他优惠同享）",
    "③ Окончательное право толкования этой акции принадлежит нашему кафе（本活动的最终解释权归本店所有）"
  ];
  ctx.font = "16px sans-serif";
  const ruleBlocks = rules.map(r => measureWrappedLines(ctx, r, 804));
  const lineH = 22;
  const ruleGap = 7;
  let rulesTotalH = 0;
  ruleBlocks.forEach(lines => { rulesTotalH += lines.length * lineH + ruleGap; });

  const rulesStartY = 604;
  const tableY = rulesStartY + rulesTotalH + 6;
  const rowH = 48;
  const storeRows = [
    "Применимо кафе (适用门店)：Магазин на юго-западе Москвы, Россия (俄罗斯莫斯科西南店)",
    `Адрес (门店地址)：${shopAddress}`,
    `метро (地铁)：${shopMetroZh || shopMetroRu}`,
    `телефон (电话)：${shopPhone}`
  ];
  const footerY = tableY + storeRows.length * rowH + 28;
  canvas.height = footerY + 26;

  // 羊皮纸质感渐变底色
  const bgGrad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  bgGrad.addColorStop(0, "#F5E9D3");
  bgGrad.addColorStop(1, "#E9D5B3");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // 极淡底纹水印
  ctx.save();
  ctx.globalAlpha = 0.06;
  ctx.fillStyle = "#7C5B36";
  ctx.font = "bold 28px sans-serif";
  ctx.translate(450, canvas.height / 2);
  ctx.rotate(-Math.PI / 8);
  for (let wy = -700; wy <= 700; wy += 120) {
    for (let wx = -700; wx <= 700; wx += 260) {
      ctx.fillText("YANGMINGYU", wx, wy);
    }
  }
  ctx.restore();

  // 双层边框
  ctx.strokeStyle = "#8B6B43";
  ctx.lineWidth = 3;
  ctx.strokeRect(16, 16, canvas.width - 32, canvas.height - 32);
  ctx.strokeStyle = "#C89B54";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

  // 顶部品牌区（使用 mascot.png 圆形徽章）
  drawMascotBadge(ctx, 94, 102, 48, mascotImg);

  ctx.textAlign = "left";
  ctx.fillStyle = "#2C1B10";
  ctx.font = "bold 35px sans-serif";
  ctx.fillText("YANGMINGYU", 158, 84);

  ctx.fillStyle = "#4A2E1B";
  ctx.font = "bold 19px sans-serif";
  ctx.fillText("CHICKEN RICE · 杨铭宇黄焖鸡", 158, 113);

  ctx.fillStyle = "#6B4C35";
  ctx.font = "12.5px sans-serif";
  ctx.fillText("THE AUTHENTIC BRAISED CHICKEN — CHOOSE YANGMINGYU.", 158, 136);

  ctx.fillStyle = "#B91C1C";
  ctx.font = "bold 16px sans-serif";
  ctx.fillText("正宗黄焖鸡 · 就选杨铭宇", 158, 160);

  // 右上角礼券徽章
  ctx.fillStyle = "#B91C1C";
  drawRoundRect(ctx, 654, 48, 200, 74, 12);
  ctx.fill();
  ctx.strokeStyle = "#FDE68A";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "bold 22px sans-serif";
  ctx.fillText("VIP 幸运礼券", 754, 81);
  ctx.fillStyle = "#FDE68A";
  ctx.font = "bold 13px sans-serif";
  ctx.fillText("ПОДАРОЧНЫЙ КУПОН", 754, 106);

  // 核心奖券框（紧凑布局）
  ctx.fillStyle = "#FFFBF2";
  ctx.fillRect(44, 182, 812, 342);
  ctx.strokeStyle = "#B45309";
  ctx.lineWidth = 2.5;
  ctx.setLineDash([10, 6]);
  ctx.strokeRect(44, 182, 812, 342);
  ctx.setLineDash([]);

  // 左侧奖项、有效期、编码
  ctx.textAlign = "left";
  ctx.fillStyle = "#B91C1C";
  ctx.font = "bold 36px sans-serif";
  ctx.fillText(coupon.prize_name_zh || "幸运优惠券", 68, 236, 480);

  ctx.fillStyle = "#5C3D24";
  ctx.font = "bold 22px sans-serif";
  ctx.fillText(coupon.prize_name_ru || "", 68, 270, 480);

  ctx.fillStyle = "#3E2718";
  ctx.font = "17.5px sans-serif";
  ctx.fillText(`生效 / Действует с:  ${formatMoscowDateTime(coupon.valid_from)} (MSK)`, 68, 314, 485);
  ctx.fillText(`失效 / Истекает:      ${formatMoscowDateTime(coupon.expires_at)} (MSK)`, 68, 344, 485);
  ctx.fillText(`来源订单 / Заказ №: ${coupon.order_no || "-"}`, 68, 374, 485);

  // 24位编码框
  ctx.fillStyle = "#FEF3C7";
  ctx.fillRect(68, 398, 484, 102);
  ctx.strokeStyle = "#D97706";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(68, 398, 484, 102);

  ctx.textAlign = "center";
  ctx.fillStyle = "#92400E";
  ctx.font = "bold 15px sans-serif";
  ctx.fillText("优惠券编码 / Код купона", 310, 423);

  ctx.fillStyle = "#1E293B";
  ctx.font = "bold 23px monospace";
  ctx.fillText(coupon.code, 310, 458, 460);

  ctx.fillStyle = "#78350F";
  ctx.font = "13px sans-serif";
  ctx.fillText("到店结账出示二维码或此编码核销 / Покажите на кассе", 310, 485, 460);

  // 右侧二维码
  const qrSize = 220;
  const qrX = 602;
  const qrY = 212;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(qrX - 12, qrY - 12, qrSize + 24, qrSize + 24);
  ctx.strokeStyle = "#D6B78B";
  ctx.lineWidth = 2;
  ctx.strokeRect(qrX - 12, qrY - 12, qrSize + 24, qrSize + 24);

  const qr = makeQrObject(qrPayload);
  if (qr) {
    const count = qr.getModuleCount();
    const cell = qrSize / count;
    ctx.fillStyle = "#1E120A";
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect(qrX + c * cell, qrY + r * cell, Math.ceil(cell), Math.ceil(cell));
        }
      }
    }
  }

  ctx.textAlign = "center";
  ctx.fillStyle = "#5C3D24";
  ctx.font = "bold 14px sans-serif";
  ctx.fillText("扫码核销 · Сканируйте на кассе", qrX + qrSize / 2, 474);
  ctx.font = "12.5px sans-serif";
  ctx.fillText("内含奖项及有效期信息", qrX + qrSize / 2, 496);

  // 注意事项胶囊标题
  ctx.fillStyle = "#F7ECD7";
  drawRoundRect(ctx, 44, 542, 374, 36, 18);
  ctx.fill();
  ctx.strokeStyle = "#3E2718";
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.fillStyle = "#2C1B10";
  ctx.font = "bold 17px sans-serif";
  ctx.fillText("Меры предосторожности  注意事项", 231, 566);

  // 中俄双语声明明细（紧接其下）
  ctx.textAlign = "left";
  ctx.fillStyle = "#3E2718";
  ctx.font = "16px sans-serif";
  let curY = rulesStartY;
  ruleBlocks.forEach(lines => {
    lines.forEach(l => {
      ctx.fillText(l, 48, curY);
      curY += lineH;
    });
    curY += ruleGap;
  });

  // 门店信息表格（紧贴注意事项下方）
  storeRows.forEach((rowText, idx) => {
    const ry = tableY + idx * rowH;
    ctx.fillStyle = idx % 2 === 0 ? "rgba(255,251,242,0.72)" : "rgba(255,251,242,0.45)";
    ctx.fillRect(44, ry, 812, rowH);
    ctx.strokeStyle = "#8B6B43";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(44, ry, 812, rowH);

    ctx.fillStyle = "#2C1B10";
    ctx.font = "bold 16px sans-serif";
    ctx.fillText(rowText, 58, ry + 30, 784);
  });

  ctx.textAlign = "center";
  ctx.fillStyle = "#6B4C35";
  ctx.font = "14px sans-serif";
  ctx.fillText("杨铭宇黄焖鸡莫斯科西南店 · 正宗黄焖鸡 就选杨铭宇 · Ждём вас снова!", 450, footerY);

  let dataUrl = "";
  try {
    dataUrl = canvas.toDataURL("image/png");
  } catch (e) {
    if (mascotImg) {
      drawMascotBadge(ctx, 94, 102, 48, null);
      dataUrl = canvas.toDataURL("image/png");
    }
  }
  if (!dataUrl) return;

  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = `yangmingyu-coupon-${coupon.code}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  const cardEl = btnEl && btnEl.closest(".coupon-card");
  const slot = cardEl && cardEl.querySelector(".coupon-preview-slot");
  if (slot) {
    slot.innerHTML = `
      <img src="${dataUrl}" alt="${escHtml(coupon.code)}" />
      <div style="font-size:12px;color:#15803D;font-weight:700;margin-top:6px;">${t.savedPreviewHint}</div>
    `;
  }
}

let successPollStartedAt = 0;
const _settledOrderLookupCache = new Map();

async function refreshSuccessLotteryBox() {
  if (!activeSuccessOrder || isDrawing) return;
  if (document.visibilityState === "hidden") return;
  if (successPollStartedAt && (Date.now() - successPollStartedAt > 12 * 60 * 1000)) {
    if (successPollTimer) { clearInterval(successPollTimer); successPollTimer = null; }
    return;
  }
  const box = document.getElementById("successLotteryBox");
  if (!box) return;
  const t = I18N[lang];
  try {
    const res = await callRpc("lookup_order_lottery", {
      p_order_no: activeSuccessOrder.order_no,
      p_pin: activeSuccessOrder.claim_pin
    });
    if (!res || !res.ok) return;
    const ord = res.order;
    let shouldReRenderPayBox = false;
    if (ord.pay_payable_cny !== undefined && ord.pay_payable_cny !== null && activeSuccessOrder.pay_payable_cny == null) {
      activeSuccessOrder.pay_promo_cny = Number(ord.pay_promo_cny || 0);
      activeSuccessOrder.pay_payable_cny = Number(ord.pay_payable_cny);
      activeSuccessOrder.pay_promo_fx_rate = ord.pay_promo_fx_rate ? Number(ord.pay_promo_fx_rate) : activeSuccessOrder.pay_promo_fx_rate;
      shouldReRenderPayBox = true;
    }
    if (ord.pay_payable_rub !== undefined && ord.pay_payable_rub !== null && activeSuccessOrder.pay_payable_rub == null) {
      activeSuccessOrder.pay_promo_rub = Number(ord.pay_promo_rub || 0);
      activeSuccessOrder.pay_payable_rub = Number(ord.pay_payable_rub);
      shouldReRenderPayBox = true;
    }
    if ((ord.pay_match_status || "") !== (activeSuccessOrder.pay_match_status || "")) {
      activeSuccessOrder.pay_match_status = ord.pay_match_status || "";
      shouldReRenderPayBox = true;
    }
    if (ord.payment_proof_url && !activeSuccessOrder.payment_proof_url) {
      activeSuccessOrder.payment_proof_url = ord.payment_proof_url;
    }
    if (ord.is_paid && !activeSuccessOrder.is_paid) {
      activeSuccessOrder.is_paid = true;
      if (typeof syncOrderDetailPayStepUi === "function") syncOrderDetailPayStepUi();
      syncMyOrders();
    } else if (shouldReRenderPayBox && !activeSuccessOrder.is_paid && typeof renderPaymentMethodBox === "function") {
      renderPaymentMethodBox(activeSuccessOrder.total_price || 0);
    }
    const minAmt = (res.lottery_min_amount !== undefined && res.lottery_min_amount !== null)
      ? Number(res.lottery_min_amount)
      : lotteryMinAmount;
    if (ord.status === "cancelled") {
      box.style.display = "block";
      box.innerHTML = `<span class="status-pill lost">${t.statusCancelled}</span>`;
      if (successPollTimer) { clearInterval(successPollTimer); successPollTimer = null; }
      return;
    }
    if (ord.lottery_status === "won") {
      if (successPollTimer) { clearInterval(successPollTimer); successPollTimer = null; }
      box.style.display = "block";
      if (res.coupon) {
        box.innerHTML = `<div style="font-weight:700;color:#16a34a;margin-bottom:8px;">${t.wonTitle}</div>` + renderCouponCardHtml(res.coupon);
      } else {
        const prizePart = ord.lottery_prize ? ` · ${escHtml(ord.lottery_prize)}` : "";
        const codePart = ord.lottery_code ? ` (${escHtml(ord.lottery_code)})` : "";
        box.innerHTML = `<div style="font-weight:700;color:#15803d;">✓ ${escHtml(t.wonCouponUsedTitle || t.wonTitle)}${prizePart}${codePart}</div>`;
      }
      return;
    }
    if (ord.lottery_status === "lost") {
      if (successPollTimer) { clearInterval(successPollTimer); successPollTimer = null; }
      box.style.display = "block";
      box.innerHTML = `<div style="font-weight:600;color:#475569;">${t.lostTitle}</div>`;
      return;
    }
    const stepNo = activeSuccessOrder.lotteryStep || 2;
    if (!lotteryEnabled || !orderMeetsLotteryThreshold(ord, minAmt)) {
      box.style.display = "none";
      box.innerHTML = "";
      // 未确认收款前保持轮询，直到商家确认收款后再停止定时器
      if (ord.is_paid && successPollTimer) {
        clearInterval(successPollTimer);
        successPollTimer = null;
      }
      return;
    }
    if (ord.is_paid) {
      box.style.display = "block";
      box.innerHTML = `
        <div class="step-head" style="justify-content:center;">
          <span>${t.readyDrawText}</span>
        </div>
        <button type="button" class="btn-draw" style="width:100%;margin-top:6px;" data-order-no="${escHtml(ord.order_no)}" data-pin="${escHtml(activeSuccessOrder.claim_pin)}" onclick="triggerDraw(this.dataset.orderNo, this.dataset.pin, this, true)">${t.drawBtn}</button>
      `;
      if (typeof maybeAutoPopOrderWheel === "function") {
        maybeAutoPopOrderWheel(ord.order_no, activeSuccessOrder.claim_pin);
      }
    } else {
      box.style.display = "none";
      box.innerHTML = "";
    }
  } catch (e) {}
}

async function syncMyOrders(showSpinner) {
  const saved = getSavedOrders();
  if (saved.length === 0) {
    syncedOrders = [];
    renderLotteryBanner();
    if (typeof renderActiveOrderBanner === "function") renderActiveOrderBanner();
    if (document.getElementById("lotteryModal").classList.contains("open")) renderMyOrdersList();
    if (document.getElementById("ordersModal").classList.contains("open")) renderOrdersModalList();
    return;
  }
  if (showSpinner) {
    const spinHtml = `<p style="color:#64748b;text-align:center;padding:12px;">...</p>`;
    if (document.getElementById("lotteryModal").classList.contains("open")) {
      document.getElementById("myOrdersList").innerHTML = spinHtml;
    }
    if (document.getElementById("ordersModal").classList.contains("open")) {
      document.getElementById("ordersModalList").innerHTML = spinHtml;
    }
  }
  const targets = saved.slice(0, 10);
  const results = await Promise.all(targets.map(async (item) => {
    const cacheKey = `${item.order_no}|${item.claim_pin}`;
    if (!showSpinner && _settledOrderLookupCache.has(cacheKey)) {
      return { ...item, remote: _settledOrderLookupCache.get(cacheKey) };
    }
    try {
      const res = await callRpc("lookup_order_lottery", {
        p_order_no: item.order_no,
        p_pin: item.claim_pin
      });
      if (res && res.ok) {
        const ord = res.order || {};
        const isTerminal = ord.status === "cancelled" ||
          (ord.status === "done" && ord.is_paid && (ord.lottery_status === "won" || ord.lottery_status === "lost"));
        if (isTerminal) {
          _settledOrderLookupCache.set(cacheKey, res);
        } else {
          _settledOrderLookupCache.delete(cacheKey);
        }
        return { ...item, remote: res };
      }
    } catch (e) {}
    return null;
  }));
  syncedOrders = results.filter(Boolean);
  renderLotteryBanner();
  if (typeof renderActiveOrderBanner === "function") renderActiveOrderBanner();
  if (document.getElementById("lotteryModal").classList.contains("open")) {
    renderMyOrdersList();
  }
  if (document.getElementById("ordersModal").classList.contains("open")) {
    renderOrdersModalList();
  }
}

function renderLotteryBanner() {
  const t = I18N[lang];
  const badge = document.getElementById("lotteryBadge");
  const banner = document.getElementById("lotteryBanner");
  if (!lotteryEnabled) {
    if (badge) {
      badge.textContent = "0";
      badge.classList.remove("show");
    }
    if (banner) banner.classList.remove("show", "urgent");
    return;
  }
  let readyCount = 0;
  let activeCouponCount = 0;
  let expiringCoupon = null;
  let minDaysLeft = Infinity;
  const nowMs = Date.now();

  syncedOrders.forEach(item => {
    const ord = item.remote.order;
    const coupon = item.remote.coupon;
    if (ord.status !== "cancelled" && ord.is_paid && ord.lottery_status === "unclaimed" && orderMeetsLotteryThreshold(ord, item.remote.lottery_min_amount)) {
      readyCount += 1;
    }
    if (coupon) {
      const st = getCouponState(coupon);
      if (st === "active" || st === "not_yet") {
        activeCouponCount += 1;
        if (coupon.expires_at) {
          const diffMs = new Date(coupon.expires_at).getTime() - nowMs;
          const daysLeft = Math.ceil(diffMs / 86400000);
          if (diffMs > 0 && daysLeft <= 3 && daysLeft < minDaysLeft) {
            minDaysLeft = daysLeft;
            expiringCoupon = coupon;
          }
        }
      }
    }
  });

  const totalAttention = readyCount + activeCouponCount;
  badge.textContent = totalAttention;
  badge.classList.toggle("show", totalAttention > 0);

  const bannerText = document.getElementById("lotteryBannerText");
  banner.classList.remove("urgent");
  if (readyCount > 0) {
    bannerText.textContent = t.bannerDraw(readyCount);
    banner.classList.add("show");
  } else if (expiringCoupon) {
    const prizeName = lang === "zh" ? (expiringCoupon.prize_name_zh || expiringCoupon.prize_name_ru) : (expiringCoupon.prize_name_ru || expiringCoupon.prize_name_zh);
    bannerText.textContent = t.bannerExpiring(prizeName, minDaysLeft);
    banner.classList.add("show", "urgent");
  } else if (activeCouponCount > 0) {
    bannerText.textContent = t.bannerCoupon(activeCouponCount);
    banner.classList.add("show");
  } else {
    banner.classList.remove("show");
  }
}

let activeShortcutOrderNo = "";

function isRecentActiveOrder(ord) {
  if (!ord || ord.status === "cancelled") return false;
  const ts = ord.created_at ? new Date(ord.created_at).getTime() : 0;
  if (ts && (Date.now() - ts) > 24 * 3600 * 1000) return false;
  const isCourier = ord.dining_mode === "courier" || ord.table_num === "速递";
  return isCourier || !ord.is_paid;
}

function renderActiveOrderBanner() {
  const t = I18N[lang];
  const badge = document.getElementById("ordersBadge");
  const banner = document.getElementById("activeOrderBanner");
  const bannerText = document.getElementById("activeOrderBannerText");
  const bannerBtn = document.getElementById("activeOrderBannerBtn");
  const activeItems = syncedOrders.filter(item => isRecentActiveOrder(item.remote && item.remote.order));

  if (badge) {
    badge.textContent = String(activeItems.length);
    badge.classList.toggle("show", activeItems.length > 0);
  }
  if (!banner || !bannerText) return;
  if (activeItems.length === 0) {
    activeShortcutOrderNo = "";
    banner.classList.remove("show");
    return;
  }

  const courierItem = activeItems.find(it => {
    const o = it.remote.order;
    return o.dining_mode === "courier" || o.table_num === "速递";
  }) || activeItems[0];
  const ord = courierItem.remote.order;
  const isCourier = ord.dining_mode === "courier" || ord.table_num === "速递";
  activeShortcutOrderNo = ord.order_no;

  if (isCourier) {
    bannerText.textContent = ord.courier_track_url
      ? t.activeCourierReadyArrive(ord.order_no)
      : t.activeCourierNeedLink(ord.order_no);
  } else {
    bannerText.textContent = t.activeOrderUnpaid(ord.order_no);
  }
  if (bannerBtn) bannerBtn.textContent = t.activeOrderBannerBtn;
  banner.classList.add("show");
}

function openActiveOrderShortcut() {
  if (activeShortcutOrderNo && typeof reopenOrderByNo === "function") {
    reopenOrderByNo(activeShortcutOrderNo);
  } else {
    openOrdersModal();
  }
}

function openOrdersModal() {
  document.getElementById("ordersRecoveryMsg").textContent = "";
  const ordRecBox = document.getElementById("ordersRecoveryBox");
  if (ordRecBox) ordRecBox.style.display = lotteryEnabled ? "" : "none";
  if (typeof renderGuestMemberLoginBanner === "function") {
    renderGuestMemberLoginBanner();
  }
  document.getElementById("ordersModal").classList.add("open");
  renderOrdersModalList();
  syncMyOrders();
}

function closeOrdersModal() {
  document.getElementById("ordersModal").classList.remove("open");
}

function buildLocalOrderDetailHtml(localEntry, ord) {
  const t = I18N[lang];
  const src = localEntry || {};
  const items = Array.isArray(src.items) ? src.items.filter(x => x && !x.is_fee) : [];
  const feeItems = Array.isArray(src.items) ? src.items.filter(x => x && x.is_fee) : [];
  const subtotal = Number(src.items_subtotal ?? ord.items_subtotal ?? ord.total_price ?? 0);
  const pkgFee = Number(src.packaging_fee ?? ord.packaging_fee ?? 0);
  const discount = Number(src.discount_amount ?? ord.discount_amount ?? 0);
  const createdIso = src.created_at || ord.created_at || "";

  let rowsHtml = "";
  if (items.length > 0) {
    rowsHtml = items.map(it => {
      const name = lang === "zh" ? (it.name_zh || it.name) : (it.name || it.name_zh);
      const qty = Number(it.qty || 1);
      const lineTotal = Number(it.price || 0) * qty;
      const spice = it.spice ? ` (${escHtml(it.spice)})` : "";
      return `<div class="local-detail-row"><span>${escHtml(name)}${spice} × ${qty}</span><b>${lineTotal} ₽</b></div>`;
    }).join("");
    feeItems.forEach(fi => {
      const fname = lang === "zh" ? (fi.name_zh || fi.name) : (fi.name || fi.name_zh);
      if (Number(fi.price || 0) > 0) {
        rowsHtml += `<div class="local-detail-row" style="color:#B45309;"><span>${escHtml(fname)}</span><b>+${Number(fi.price)} ₽</b></div>`;
      } else {
        rowsHtml += `<div class="local-detail-row" style="color:#15803D;"><span>${escHtml(fname)}</span><b>0 ₽</b></div>`;
      }
    });
  } else {
    rowsHtml = `<div style="color:#6B7280;font-size:12px;margin-bottom:4px;">${lotteryEnabled ? t.localDetailNoItems : (t.localDetailNoItemsNoLottery || t.localDetailNoItems)}</div>`;
    rowsHtml += `<div class="local-detail-row"><span>${t.itemsSubtotalLabel}</span><b>${subtotal} ₽</b></div>`;
    if (pkgFee > 0) {
      rowsHtml += `<div class="local-detail-row" style="color:#B45309;"><span>${t.packagingFeeLine}</span><b>+${pkgFee} ₽</b></div>`;
    }
  }

  if (discount > 0) {
    rowsHtml += `<div class="local-detail-row" style="color:#15803D;"><span>${t.couponDiscountRow(escHtml(src.coupon_code || ""))}</span><b>-${discount} ₽</b></div>`;
  }

  const metaParts = [];
  if (createdIso) metaParts.push(`${t.localDetailTime}: ${escHtml(formatMoscowDateTime(createdIso))}`);
  if (src.customer_phone) metaParts.push(`${UI_ICO.phone} ${escHtml(src.customer_phone)}`);
  if (src.arrival_time) metaParts.push(`${UI_ICO.clock} ${escHtml(src.arrival_time)}`);
  if (src.note) metaParts.push(`${t.localDetailNote}: ${escHtml(src.note)}`);

  return `
    ${rowsHtml}
    ${metaParts.length > 0 ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid #F3F4F6;font-size:11.5px;color:#6B7280;">${metaParts.join("<br/>")}</div>` : ""}
  `;
}

function toggleLocalOrderDetail(orderNo, btnEl) {
  const t = I18N[lang];
  const box = document.getElementById(`ordDetailBox_${orderNo}`);
  if (!box) return;
  const willOpen = !box.classList.contains("open");
  if (willOpen) {
    const localEntry = getSavedOrders().find(x => x.order_no === orderNo) || {};
    const remoteWrap = syncedOrders.find(x => x.remote && x.remote.order && x.remote.order.order_no === orderNo);
    const ord = (remoteWrap && remoteWrap.remote && remoteWrap.remote.order) || localEntry;
    box.innerHTML = buildLocalOrderDetailHtml(localEntry, ord);
  }
  box.classList.toggle("open", willOpen);
  if (btnEl) btnEl.innerHTML = willOpen ? t.btnOrderLocalHide : t.btnOrderLocalDetail;
}

function removeLocalOrder(orderNo) {
  const t = I18N[lang];
  const target = syncedOrders.find(x => x.remote && x.remote.order && x.remote.order.order_no === orderNo);
  const ord = target && target.remote ? target.remote.order : null;
  if (ord && isRecentActiveOrder(ord)) {
    if (!window.confirm(t.deleteActiveOrderConfirm)) return;
  }
  try {
    const kept = getSavedOrders().filter(x => x.order_no !== orderNo);
    localStorage.setItem("hmj_my_orders", JSON.stringify(kept));
  } catch (e) {}
  syncedOrders = syncedOrders.filter(x => !(x.remote && x.remote.order && x.remote.order.order_no === orderNo));
  renderOrdersModalList();
  renderMyOrdersList();
  renderActiveOrderBanner();
  renderLotteryBanner();
}

function renderOrdersModalList() {
  const t = I18N[lang];
  const listEl = document.getElementById("ordersModalList");
  if (!listEl) return;
  const displayList = syncedOrders.length > 0
    ? syncedOrders
    : getSavedOrders().map(s => ({ ...s, remote: { order: s } }));
  if (displayList.length === 0) {
    listEl.innerHTML = `<p style="color:#64748b;font-size:13px;text-align:center;padding:10px 0;">${lotteryEnabled ? t.noLocalOrders : (t.noLocalOrdersNoLottery || t.noLocalOrders)}</p>`;
    return;
  }
  listEl.innerHTML = displayList.map(item => {
    const ord = item.remote.order;
    const statusPill = ord.status === "cancelled"
      ? `<span class="status-pill lost">${t.statusCancelled}</span>`
      : (ord.is_paid
        ? `<span class="status-pill ready" style="background:#dcfce7;color:#15803d;border-color:#86efac;">${t.paidConfirmedBadge}</span>`
        : `<span class="status-pill waiting">${t.statusWaitingPay}</span>`);
    const safeOrderNo = escHtml(ord.order_no);
    const detailBtn = `<button type="button" class="btn-ord-act" onclick="toggleLocalOrderDetail('${safeOrderNo}', this)">${t.btnOrderLocalDetail}</button>`;
    const deleteBtn = `<button type="button" class="btn-ord-act danger" onclick="removeLocalOrder('${safeOrderNo}')">${t.btnOrderLocalDelete}</button>`;
    const actionBtn = ord.status !== "cancelled"
      ? `<button type="button" class="btn-ord-act primary" onclick="closeOrdersModal(); reopenOrderByNo('${safeOrderNo}')">${t.openOrderDetailBtn}</button>`
      : "";
    const pinHtml = (lotteryEnabled && item.claim_pin)
      ? `${ord.table_num ? " · " : ""}${t.pinLabel}: <b style="font-family:monospace;">${escHtml(item.claim_pin)}</b>`
      : "";
    const metaSubHtml = (ord.table_num || pinHtml)
      ? `<div style="font-size:12px;color:#475569;margin-top:4px;">${escHtml(ord.table_num || "")}${pinHtml}</div>`
      : "";
    return `
      <div class="order-mini-card">
        <div style="display:flex;justify-content:space-between;font-weight:700;">
          <span>${t.orderNoLabel} ${safeOrderNo} (${escHtml(ord.nickname || "")})</span>
          <span>${ord.total_price} ₽</span>
        </div>
        ${metaSubHtml}
        ${statusPill}
        <div class="order-card-actions">
          ${detailBtn}
          ${actionBtn}
          ${deleteBtn}
        </div>
        <div class="local-detail-box" id="ordDetailBox_${safeOrderNo}"></div>
      </div>
    `;
  }).join("");
}

function openLotteryModal() {
  document.getElementById("recoveryMsg").textContent = "";
  document.getElementById("lotteryModal").classList.add("open");
  renderMyOrdersList();
  syncMyOrders();
}

function closeLotteryModal() {
  document.getElementById("lotteryModal").classList.remove("open");
}

function renderMyOrdersList() {
  const t = I18N[lang];
  const listEl = document.getElementById("myOrdersList");
  let newCustHtml = "";
  try {
    const rawNc = localStorage.getItem("hmj_new_cust_coupon");
    if (rawNc) {
      const nc = JSON.parse(rawNc);
      if (nc && nc.code) {
        newCustHtml = `<div style="font-size:12px;font-weight:800;color:#B45309;margin:4px 0 6px;">${lang === "zh" ? "新客见面礼优惠券" : "Купон нового гостя"}</div>` + renderCouponCardHtml(nc);
      }
    }
  } catch (e) {}

  if (syncedOrders.length === 0) {
    listEl.innerHTML = newCustHtml || `<p style="color:#64748b;font-size:13px;text-align:center;padding:10px 0;">${t.noLocalOrders}</p>`;
    return;
  }
  listEl.innerHTML = newCustHtml + syncedOrders.map(item => {
    const ord = item.remote.order;
    const coupon = item.remote.coupon;
    const minAmt = (item.remote.lottery_min_amount !== undefined && item.remote.lottery_min_amount !== null)
      ? Number(item.remote.lottery_min_amount)
      : lotteryMinAmount;
    if (ord.lottery_status === "won") {
      if (coupon) {
        return renderCouponCardHtml(coupon);
      }
      const prizeLabel = ord.lottery_prize ? ` · ${escHtml(ord.lottery_prize)}` : "";
      const codeLabel = ord.lottery_code ? ` (${escHtml(ord.lottery_code)})` : "";
      return `
        <div class="order-mini-card">
          <div style="display:flex;justify-content:space-between;font-weight:700;">
            <span>${t.orderNoLabel} ${escHtml(ord.order_no)} (${escHtml(ord.nickname)})</span>
            <span>${escHtml(ord.total_price)} ₽</span>
          </div>
          <span class="status-pill won">✓ ${escHtml(t.wonCouponUsedTitle || t.wonTitle)}${prizeLabel}${codeLabel}</span>
        </div>
      `;
    }
    if (ord.status === "cancelled") {
      return `
        <div class="order-mini-card">
          <div style="display:flex;justify-content:space-between;font-weight:700;">
            <span>${t.orderNoLabel} ${escHtml(ord.order_no)} (${escHtml(ord.nickname)})</span>
            <span>${escHtml(ord.total_price)} ₽</span>
          </div>
          <span class="status-pill lost">${t.statusCancelled}</span>
        </div>
      `;
    }
    if (ord.lottery_status === "lost") {
      return `
        <div class="order-mini-card">
          <div style="display:flex;justify-content:space-between;font-weight:700;">
            <span>${t.orderNoLabel} ${escHtml(ord.order_no)} (${escHtml(ord.nickname)})</span>
            <span>${escHtml(ord.total_price)} ₽</span>
          </div>
          <span class="status-pill lost">${t.lostTitle}</span>
        </div>
      `;
    }
    if (ord.is_paid) {
      const canDraw = lotteryEnabled && orderMeetsLotteryThreshold(ord, minAmt);
      return `
        <div class="order-mini-card" style="${canDraw ? 'background:#FDF7EC;border-color:#C86D14;' : ''}">
          <div style="display:flex;justify-content:space-between;font-weight:700;margin-bottom:6px;">
            <span>${t.orderNoLabel} ${escHtml(ord.order_no)} (${escHtml(ord.nickname)})</span>
            <span>${escHtml(ord.total_price)} ₽</span>
          </div>
          ${canDraw ? `
            <div style="font-size:13px;color:#A6530A;margin-bottom:8px;">${t.readyDrawText}</div>
            <button type="button" class="btn-draw" style="width:100%;" data-order-no="${escHtml(ord.order_no)}" data-pin="${escHtml(item.claim_pin)}" onclick="triggerDraw(this.dataset.orderNo, this.dataset.pin, this, false)">${t.drawBtn}</button>
          ` : (lotteryEnabled ? `
            <span class="status-pill ready" style="background:#f1f5f9;color:#475569;border-color:#cbd5e1;">${t.belowThresholdText(minAmt)}</span>
          ` : `
            <span class="status-pill ready" style="background:#dcfce7;color:#15803d;border-color:#86efac;">${UI_ICO.checkCircle} ${lang === 'zh' ? '已确认收款' : 'Оплата подтверждена'}</span>
          `)}
        </div>
      `;
    }
    return `
      <div class="order-mini-card">
        <div style="display:flex;justify-content:space-between;font-weight:700;">
          <span>${t.orderNoLabel} ${escHtml(ord.order_no)} (${escHtml(ord.nickname)})</span>
          <span>${escHtml(ord.total_price)} ₽</span>
        </div>
        ${lotteryEnabled && item.claim_pin ? `<div style="font-size:12px;color:#475569;margin-top:4px;">${t.pinLabel}: <b style="font-family:monospace;">${escHtml(item.claim_pin)}</b></div>` : ""}
        <span class="status-pill waiting">${t.statusWaitingPay}</span>
        ${buildProofUploadHtml(ord.order_no, item.claim_pin, ord.payment_proof_url, "modal")}
      </div>
    `;
  }).join("");
}

// ================= 幸运大转盘全屏弹窗（三渠道统一 UI + 双色系主题） =================
const DEVICE_TOKEN_KEY = "hmj_device_token";
const NEW_CUST_DRAWN_KEY = "hmj_new_cust_drawn";
const NEW_CUST_COUPON_KEY = "hmj_new_cust_coupon";
const _autoPoppedOrderWheel = new Set();
let _activeWheelCtx = null; // { channel, orderNo, pin, txId, slices, pool, lastResult }
let _wheelAnimRaf = null;
let _wheelCurRot = 0;

function getOrCreateDeviceToken() {
  try {
    let tok = localStorage.getItem(DEVICE_TOKEN_KEY);
    if (tok && tok.length >= 12) return tok;
    const arr = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    tok = "dev_" + Array.from(arr, b => b.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(DEVICE_TOKEN_KEY, tok);
    return tok;
  } catch (e) {
    return "dev_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
}

function maybeAutoPopOrderWheel(orderNo, pin) {
  if (!orderNo || !pin || _autoPoppedOrderWheel.has(orderNo)) return;
  _autoPoppedOrderWheel.add(orderNo);
  const modal = document.getElementById("wheelLotteryModal");
  if (modal && modal.classList.contains("open")) return;
  openWheelLotteryModal({ channel: "order", orderNo, pin });
}

async function maybeAutoTriggerNewCustomerLottery() {
  try {
    if (!lotteryNewCustEnabled) return;
    if (localStorage.getItem(NEW_CUST_DRAWN_KEY)) return;
    if (sessionStorage.getItem("hmj_new_cust_dismissed")) return;
    // 若当前已有其他重要弹窗打开，不打断用户
    const busyIds = ["memberDeductConfirmModal", "memberRechargeNoticeModal", "cartModal", "wheelLotteryModal"];
    if (busyIds.some(id => document.getElementById(id)?.classList.contains("open"))) return;

    const devToken = getOrCreateDeviceToken();
    const res = await callRpc("check_new_customer_lottery", { p_device_token: devToken });
    if (!res || !res.ok) return;
    if (res.already_drawn) {
      localStorage.setItem(NEW_CUST_DRAWN_KEY, "1");
      return;
    }
    if (res.enabled && res.has_pool) {
      openWheelLotteryModal({ channel: "new_customer" });
    }
  } catch (e) {}
}

function buildWheelSlicesForPool(pool, isVip) {
  const t = I18N[lang];
  const colors = isVip
    ? ["#231F1B", "#F5E9CE", "#2D2722", "#EAD49B"]
    : ["#FFFDF8", "#FDE6C4", "#FCE4D6", "#F7E2B8"];
  const raw = [];
  let probSum = 0;
  (pool || []).forEach(p => {
    const prob = parseFloat(p.probability || 0);
    if (prob > 0) probSum += prob;
    raw.push({
      key: p.name_zh || "",
      label: lang === "zh" ? (p.name_zh || p.name_ru) : (p.name_ru || p.name_zh)
    });
  });
  if (raw.length === 0) {
    raw.push({ key: "__DEMO1__", label: "100 ₽" }, { key: "__DEMO2__", label: "95%" });
  }
  if (probSum < 99.9) {
    raw.push({ key: "__LOSE__", label: t.wheelLoseLabel });
  }
  let slices = [];
  if (raw.length < 4) {
    while (slices.length < 6) slices = slices.concat(raw);
  } else {
    slices = raw;
  }
  return slices.map((s, idx) => ({
    ...s,
    color: colors[idx % colors.length],
    textColor: isVip ? (idx % 2 === 0 ? "#F5D06F" : "#241B10") : "#3E2718"
  }));
}

function drawNewWheelCanvas(canvas, slices, rotRad, isVip) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const size = canvas.width;
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 4;
  const n = slices.length;
  const step = (Math.PI * 2) / n;

  ctx.clearRect(0, 0, size, size);
  for (let i = 0; i < n; i++) {
    const a0 = rotRad + i * step;
    const a1 = a0 + step;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, a0, a1);
    ctx.closePath();
    ctx.fillStyle = slices[i].color;
    ctx.fill();
    ctx.strokeStyle = isVip ? "rgba(212,175,55,0.45)" : "#FFFFFF";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(a0 + step / 2);
    ctx.textAlign = "right";
    ctx.fillStyle = slices[i].textColor || "#3E2718";
    ctx.font = n >= 8 ? "bold 11.5px sans-serif" : "bold 13px sans-serif";
    const lbl = slices[i].label.length > 11 ? slices[i].label.slice(0, 10) + "…" : slices[i].label;
    ctx.fillText(lbl, r - 12, 4, r - 38);
    ctx.restore();
  }

  // 中心装饰星徽
  ctx.beginPath();
  ctx.arc(cx, cy, 22, 0, Math.PI * 2);
  ctx.fillStyle = isVip ? "#D4AF37" : "#D9531E";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = isVip ? "#FFF3C4" : "#FFF8E7";
  ctx.stroke();
  ctx.fillStyle = isVip ? "#14110C" : "#FFFFFF";
  ctx.font = "bold 14px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("★", cx, cy + 5);
}

async function openWheelLotteryModal(opts) {
  const modal = document.getElementById("wheelLotteryModal");
  const stage = document.getElementById("wheelLotteryStage");
  if (!modal || !stage) return;

  const channel = (opts && opts.channel) || "order";
  const isVip = channel === "member_recharge";
  let pool = [];
  try {
    const res = await callRpc("get_lottery_pool_summary", { p_lottery_type: channel });
    if (Array.isArray(res)) pool = res;
  } catch (e) {}

  const slices = buildWheelSlicesForPool(pool, isVip);
  _wheelCurRot = 0;
  // 剩余抽奖次数：会员充值按服务端 chances（v42）计算，旧版 SQL 回退为 1；下单/新客每次资格均为 1 次
  let chances = Number(opts && opts.chances);
  if (!Number.isFinite(chances) || chances <= 0) {
    chances = (channel === "member_recharge" && typeof getMemberRechargeLotteryChances === "function")
      ? (getMemberRechargeLotteryChances() || 1)
      : 1;
  }
  _activeWheelCtx = {
    channel,
    isVip,
    orderNo: opts?.orderNo || "",
    pin: opts?.pin || "",
    txId: opts?.txId || 0,
    chances: Math.floor(chances),
    usedTxIds: [],
    pool,
    slices,
    lastResult: null
  };

  const tagMap = {
    order: lang === "zh" ? "下单消费礼遇" : "Бонус за заказ",
    member_recharge: lang === "zh" ? "VIP 会员充值专享" : "VIP Бонус за пополнение",
    new_customer: lang === "zh" ? "新客见面礼" : "Приветственный подарок"
  };
  const titleText = lang === "zh" ? "幸运大转盘" : "Колесо удачи";
  const goText = "GO";
  const rulesLabel = lang === "zh" ? "规则" : "Правила";
  const myPrizeLabel = lang === "zh" ? "我的奖品" : "Призы";

  const bulbsHtml = Array.from({ length: 16 }, (_, i) => {
    const deg = i * 22.5;
    return `<span class="wheel-bulb" style="transform:rotate(${deg}deg) translateY(-136px);"></span>`;
  }).join("");

  const rulesIcon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`;
  const giftIcon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/></svg>`;
  const pointerColor = isVip ? "#F5D06F" : "#DC2626";
  const pointerStroke = isVip ? "#14110C" : "#FFFDF8";

  stage.className = `wheel-stage ${isVip ? "theme-vip" : "theme-hmj"}`;
  stage.innerHTML = `
    <button type="button" class="wheel-close-x" onclick="closeWheelLotteryModal()" aria-label="关闭">✕</button>
    <div class="wheel-header">
      <div class="wheel-channel-tag">${escHtml(tagMap[channel] || tagMap.order)}</div>
      <div class="wheel-title">${escHtml(titleText)}</div>
      <div class="wheel-chance-pill" id="wheelChancePill"></div>
    </div>

    <div class="wheel-bezel-wrap">
      <div class="wheel-bulbs">${bulbsHtml}</div>
      <svg class="wheel-top-pointer" viewBox="0 0 32 38">
        <path d="M16 36 L4 10 A12 12 0 1 1 28 10 Z" fill="${pointerColor}" stroke="${pointerStroke}" stroke-width="2.5"/>
        <circle cx="16" cy="12" r="4" fill="${pointerStroke}"/>
      </svg>
      <canvas id="wheelCanvasNew" class="wheel-canvas-new" width="260" height="260"></canvas>
    </div>
    <div class="wheel-pedestal"></div>
    <button type="button" class="wheel-go-btn" id="wheelGoBtn" onclick="spinActiveWheel()">${goText}</button>

    <div class="wheel-bottom-bar">
      <button type="button" class="wheel-dock-btn" onclick="showWheelRulesOverlay()">
        <span class="wheel-dock-ico">${rulesIcon}</span>
        <span>${escHtml(rulesLabel)}</span>
      </button>
      <button type="button" class="wheel-dock-btn" onclick="openMyPrizesFromWheel()">
        <span class="wheel-dock-ico">${giftIcon}</span>
        <span>${escHtml(myPrizeLabel)}</span>
      </button>
    </div>
    <div id="wheelOverlaySlot"></div>
  `;

  modal.classList.add("open");
  const canvas = document.getElementById("wheelCanvasNew");
  drawNewWheelCanvas(canvas, slices, 0, isVip);
  renderWheelChances();
}

function renderWheelChances() {
  const ctx = _activeWheelCtx;
  const pill = document.getElementById("wheelChancePill");
  const goBtn = document.getElementById("wheelGoBtn");
  if (!ctx) return;
  const n = Math.max(0, Number(ctx.chances || 0));
  if (pill) {
    const ticketSvg = `<svg class="wheel-chance-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9a3 3 0 0 0 0 6v3a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-3a3 3 0 0 0 0-6V6a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1z"/><line x1="13" y1="5" x2="13" y2="19" stroke-dasharray="2 2"/></svg>`;
    const txt = n > 0
      ? (lang === "zh" ? `剩余 <b>${n}</b> 次抽奖机会` : `Осталось вращений: <b>${n}</b>`)
      : (lang === "zh" ? "抽奖机会已用完" : "Вращения закончились");
    pill.innerHTML = `${ticketSvg}<span>${txt}</span>`;
    pill.classList.toggle("is-empty", n <= 0);
  }
  if (goBtn && !isDrawing) {
    goBtn.disabled = n <= 0;
    goBtn.classList.toggle("is-empty", n <= 0);
  }
}

function closeWheelLotteryModal() {
  if (isDrawing) return;
  if (_wheelAnimRaf) {
    cancelAnimationFrame(_wheelAnimRaf);
    _wheelAnimRaf = null;
  }
  if (_activeWheelCtx && _activeWheelCtx.channel === "new_customer") {
    try { sessionStorage.setItem("hmj_new_cust_dismissed", "1"); } catch (e) {}
  }
  const modal = document.getElementById("wheelLotteryModal");
  if (modal) modal.classList.remove("open");
}

function showWheelRulesOverlay() {
  const slot = document.getElementById("wheelOverlaySlot");
  if (!slot || !_activeWheelCtx) return;
  const ch = _activeWheelCtx.channel;
  let chRule = lang === "zh"
    ? "点击下方 GO 按钮即可参与抽奖，中奖券自次日起 1 个月内有效。"
    : "Нажмите GO для участия. Купон действует 1 месяц со следующего дня.";
  if (ch === "new_customer") {
    chRule = lang === "zh"
      ? "新手机首次打开点餐页可免费抽取 1 次，点击 GO 立即赢取优惠券。"
      : "Новый гость может крутить колесо 1 раз бесплатно при первом визите.";
  } else if (ch === "member_recharge") {
    chRule = lang === "zh"
      ? "VIP 会员充值到账即可获得 1 次专属黑金转盘抽奖机会。"
      : "За пополнение баланса VIP-участник получает 1 вращение чёрно-золотого колеса.";
  }
  const title = lang === "zh" ? "规则说明" : "Правила акции";
  const r2 = lang === "zh" ? "中奖优惠券可在「我的奖品 / 会员中心」随时查看核销码。" : "Выигранный купон всегда доступен в разделе «Мои призы».";
  const r3 = lang === "zh" ? "本活动最终解释权归门店所有。" : "Организатор оставляет за собой право уточнять условия.";
  const btnTxt = lang === "zh" ? "我已知晓" : "Понятно";

  slot.innerHTML = `
    <div class="wheel-overlay-backdrop" onclick="if(event.target===this) closeWheelOverlay()">
      <div class="wheel-overlay-card">
        <div class="wheel-overlay-title">${escHtml(title)}</div>
        <ul class="wheel-rules-list">
          <li>${escHtml(chRule)}</li>
          <li>${escHtml(r2)}</li>
          <li>${escHtml(r3)}</li>
        </ul>
        <button type="button" class="wheel-overlay-cta" onclick="closeWheelOverlay()">${escHtml(btnTxt)}</button>
      </div>
    </div>
  `;
}

function closeWheelOverlay() {
  const slot = document.getElementById("wheelOverlaySlot");
  if (slot) slot.innerHTML = "";
}

function openMyPrizesFromWheel() {
  if (isDrawing) return;
  const ctx = _activeWheelCtx;
  closeWheelLotteryModal();
  if (ctx && ctx.channel === "member_recharge" && typeof openMemberCouponsModal === "function") {
    openMemberCouponsModal();
  } else {
    openLotteryModal();
  }
}

function showWheelResultOverlay(res) {
  const slot = document.getElementById("wheelOverlaySlot");
  if (!slot || !_activeWheelCtx) return;
  _activeWheelCtx.lastResult = res;
  const won = res && res.lottery_status === "won" && res.coupon;
  const prizeName = won
    ? (lang === "zh" ? (res.coupon.prize_name_zh || res.coupon.prize_name_ru) : (res.coupon.prize_name_ru || res.coupon.prize_name_zh))
    : (lang === "zh" ? "谢谢参与，下次好运！" : "Удачи в следующий раз!");
  const headTxt = won
    ? (lang === "zh" ? "★ 恭喜获得 ★" : "★ Поздравляем! ★")
    : (lang === "zh" ? "差一点就中了" : "Почти получилось!");
  const ctaTxt = won
    ? (lang === "zh" ? "显示核销码" : "Показать купон")
    : (lang === "zh" ? "我知道了" : "Закрыть");
  const remain = Math.max(0, Number(_activeWheelCtx.chances || 0));
  const remainHtml = remain > 0
    ? `<div class="wheel-overlay-remain">${lang === "zh" ? `还有 <b>${remain}</b> 次抽奖机会` : `Осталось вращений: <b>${remain}</b>`}</div>
       <button type="button" class="wheel-overlay-again" onclick="closeWheelOverlay()">${escHtml(lang === "zh" ? "再抽一次" : "Крутить ещё")}</button>`
    : "";

  const giftSvg = won
    ? `<svg width="58" height="58" viewBox="0 0 24 24" fill="none" stroke="${_activeWheelCtx.isVip ? "#F5D06F" : "#EA580C"}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="margin:6px auto 10px;display:block;"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/></svg>`
    : `<svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="margin:6px auto 10px;display:block;"><circle cx="12" cy="12" r="10"/><path d="M8 15s1.5-2 4-2 4 2 4 2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>`;

  slot.innerHTML = `
    <div class="wheel-overlay-backdrop">
      <div class="wheel-overlay-card">
        <div class="wheel-overlay-title">${escHtml(headTxt)}</div>
        ${giftSvg}
        <div style="font-size:17px;font-weight:900;margin-bottom:16px;line-height:1.35;">${escHtml(prizeName)}</div>
        <button type="button" class="wheel-overlay-cta" onclick="${won ? "showWonCouponFromWheel()" : "closeWheelOverlay(); closeWheelLotteryModal();"}">${escHtml(ctaTxt)}</button>
        ${remainHtml}
      </div>
      <button type="button" class="wheel-overlay-close-circle" onclick="closeWheelOverlay(); closeWheelLotteryModal();" aria-label="关闭">✕</button>
    </div>
  `;
}

function showWonCouponFromWheel() {
  const ctx = _activeWheelCtx;
  closeWheelOverlay();
  closeWheelLotteryModal();
  if (ctx && ctx.channel === "member_recharge" && typeof openMemberCouponsModal === "function") {
    openMemberCouponsModal();
    return;
  }
  openLotteryModal();
}

async function spinActiveWheel() {
  if (isDrawing || !_activeWheelCtx) return;
  if (Number(_activeWheelCtx.chances || 0) <= 0) {
    renderWheelChances();
    return;
  }
  isDrawing = true;
  const t = I18N[lang];
  const ctx = _activeWheelCtx;
  // 会员充值多次机会：已抽过的流水不可再用，切换到服务端返回的下一条待抽流水
  if (ctx.channel === "member_recharge" && ctx.usedTxIds.includes(Number(ctx.txId))) {
    const nextId = Number((typeof memberState !== "undefined" && memberState?.pending_recharge_lottery?.id) || 0);
    if (nextId && !ctx.usedTxIds.includes(nextId)) ctx.txId = nextId;
  }
  const goBtn = document.getElementById("wheelGoBtn");
  if (goBtn) {
    goBtn.disabled = true;
    goBtn.textContent = "...";
  }

  const canvas = document.getElementById("wheelCanvasNew");
  let spinningFree = true;
  const freeLoop = () => {
    if (!spinningFree) return;
    _wheelCurRot += 0.25;
    drawNewWheelCanvas(canvas, ctx.slices, _wheelCurRot, ctx.isVip);
    _wheelAnimRaf = requestAnimationFrame(freeLoop);
  };
  if (canvas) freeLoop();

  try {
    let rpcCall;
    if (ctx.channel === "member_recharge") {
      const tok = typeof memberToken !== "undefined" ? memberToken : "";
      rpcCall = callRpc("draw_member_recharge_lottery", { p_token: tok, p_tx_id: Number(ctx.txId) });
    } else if (ctx.channel === "new_customer") {
      const tok = typeof memberToken !== "undefined" ? (memberToken || "") : "";
      rpcCall = callRpc("draw_new_customer_lottery", { p_device_token: getOrCreateDeviceToken(), p_member_token: tok });
    } else {
      rpcCall = callRpc("draw_lottery", { p_order_no: ctx.orderNo, p_pin: ctx.pin });
    }

    const [res] = await Promise.all([
      rpcCall,
      new Promise(r => setTimeout(r, 950))
    ]);

    spinningFree = false;
    if (_wheelAnimRaf) cancelAnimationFrame(_wheelAnimRaf);

    if (!res || !res.ok) {
      let msg = t.errGeneric;
      if (res && res.error === "LOTTERY_DISABLED") msg = t.errDisabled;
      if (res && res.error === "NOT_PAID") msg = t.errNotPaid;
      if (res && res.error === "INVALID_PIN") msg = t.errInvalidPin;
      if (res && res.error === "BELOW_THRESHOLD") msg = t.errBelowThreshold(res.min_amount || lotteryMinAmount);
      alert(msg);
      isDrawing = false;
      if (goBtn) { goBtn.disabled = false; goBtn.textContent = "GO"; }
      return;
    }

    if (ctx.channel === "new_customer") {
      try {
        localStorage.setItem(NEW_CUST_DRAWN_KEY, "1");
        if (res.lottery_status === "won" && res.coupon) {
          localStorage.setItem(NEW_CUST_COUPON_KEY, JSON.stringify(res.coupon));
        }
      } catch (e) {}
    }

    if (canvas) {
      const targetKey = (res.lottery_status === "won" && res.coupon) ? res.coupon.prize_name_zh : "__LOSE__";
      let targetIdx = ctx.slices.findIndex(s => s.key === targetKey);
      if (targetIdx < 0) targetIdx = 0;

      const step = (Math.PI * 2) / ctx.slices.length;
      const targetBase = -Math.PI / 2 - (targetIdx + 0.5) * step;
      const delta = ((targetBase - _wheelCurRot) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      const jitter = (Math.random() - 0.5) * step * 0.45;
      const startRot = _wheelCurRot;
      const endRot = startRot + Math.PI * 2 * 4 + delta + jitter;

      await new Promise(resolve => {
        const startTs = performance.now();
        const dur = 2500;
        const stepFn = (now) => {
          const p = Math.min(1, (now - startTs) / dur);
          const ease = 1 - Math.pow(1 - p, 3);
          _wheelCurRot = startRot + (endRot - startRot) * ease;
          drawNewWheelCanvas(canvas, ctx.slices, _wheelCurRot, ctx.isVip);
          if (p < 1) requestAnimationFrame(stepFn);
          else resolve();
        };
        requestAnimationFrame(stepFn);
      });
      await new Promise(r => setTimeout(r, 380));
    }

    isDrawing = false;
    if (goBtn) { goBtn.disabled = false; goBtn.textContent = "GO"; }

    // 抽奖成功：先本地扣减 1 次，会员充值再以服务端最新 chances 校准
    ctx.chances = Math.max(0, Number(ctx.chances || 0) - 1);
    if (ctx.channel === "member_recharge") {
      ctx.usedTxIds.push(Number(ctx.txId));
      if (typeof refreshMemberDashboard === "function") {
        try {
          await refreshMemberDashboard({ silent: true, includeTx: true });
        } catch (e) {
          console.warn("refreshMemberDashboard after draw failed:", (e && (e.error || e.message)) || e);
        }
        const prl = (typeof memberState !== "undefined" && memberState) ? memberState.pending_recharge_lottery : null;
        if (prl && prl.id && !ctx.usedTxIds.includes(Number(prl.id))) {
          ctx.txId = Number(prl.id);
          if (typeof getMemberRechargeLotteryChances === "function") ctx.chances = getMemberRechargeLotteryChances();
        } else if (!prl || !prl.id) {
          ctx.chances = 0;
        }
      }
    }
    renderWheelChances();
    showWheelResultOverlay(res);

    if (ctx.channel !== "member_recharge") {
      await Promise.all([syncMyOrders(), loadPoolShowcase()]);
      if (typeof refreshSuccessLotteryBox === "function") refreshSuccessLotteryBox();
    }
  } catch (e) {
    spinningFree = false;
    if (_wheelAnimRaf) cancelAnimationFrame(_wheelAnimRaf);
    isDrawing = false;
    if (goBtn) { goBtn.disabled = false; goBtn.textContent = "GO"; }
    alert(t.netErr);
  }
}

async function triggerDraw(orderNo, pin) {
  return openWheelLotteryModal({ channel: "order", orderNo, pin });
}

async function recoverOrderByInputs(orderInputId, pinInputId, msgElId) {
  const t = I18N[lang];
  const orderNo = document.getElementById(orderInputId).value.trim();
  const pin = document.getElementById(pinInputId).value.trim();
  const msgEl = document.getElementById(msgElId);
  if (!orderNo || !pin) return;

  msgEl.style.color = "#475569";
  msgEl.textContent = "...";
  try {
    const res = await callRpc("lookup_order_lottery", { p_order_no: orderNo, p_pin: pin });
    if (!res || !res.ok) {
      msgEl.style.color = "#DC2626";
      msgEl.textContent = (res && res.error === "INVALID_PIN") ? t.errInvalidPin : t.errNotFound;
      return;
    }
    saveOrderToLocal({
      order_no: res.order.order_no,
      claim_pin: pin,
      nickname: res.order.nickname,
      total_price: res.order.total_price,
      pay_promo_rub: Number(res.order.pay_promo_rub || 0),
      pay_payable_rub: res.order.pay_payable_rub ?? null,
      pay_promo_cny: Number(res.order.pay_promo_cny || 0),
      pay_payable_cny: res.order.pay_payable_cny ?? null,
      pay_promo_fx_rate: res.order.pay_promo_fx_rate ?? null,
      created_at: res.order.created_at
    });
    document.getElementById(orderInputId).value = "";
    document.getElementById(pinInputId).value = "";
    msgEl.style.color = "#16A34A";
    msgEl.textContent = "✓";
    await syncMyOrders();
  } catch (e) {
    msgEl.style.color = "#DC2626";
    msgEl.textContent = t.netErr;
  }
}

async function recoverOrderLottery() {
  return recoverOrderByInputs("recOrderNo", "recPin", "recoveryMsg");
}

async function recoverOrderToOrdersModal() {
  return recoverOrderByInputs("ordersRecOrderNo", "ordersRecPin", "ordersRecoveryMsg");
}
