// ================= 商家端订单轮询、卡片渲染、调试单清理与统计 =================
const PENCIL_ICON_PATHS = {
  utensils: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  "chart-bar": '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  "trending-up": '<polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/>',
  "pie-chart": '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  snowflake: '<line x1="2" y1="12" x2="22" y2="12"/><line x1="12" y1="2" x2="12" y2="22"/><path d="m20 16-4-4 4-4"/><path d="m4 8 4 4-4 4"/><path d="m16 4-4 4-4-4"/><path d="m8 20 4-4 4 4"/>',
  lightbulb: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  truck: '<rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>',
  ticket: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
  key: '<path d="m21 2-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  "check-circle": '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>',
  "x-circle": '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',
  alert: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
  bot: '<path d="M12 2a4 4 0 0 1 4 4v2a4 4 0 0 1-8 0V6a4 4 0 0 1 4-4Z"/><path d="M16 14H8a4 4 0 0 0-4 4v2h16v-2a4 4 0 0 0-4-4Z"/>',
  "map-pin": '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  wallet: '<path d="M20 12V8H6a2 2 0 0 1-2-2c0-1.1.9-2 2-2h12v4"/><path d="M4 6v12c0 1.1.9 2 2 2h14v-4"/><path d="M18 12a2 2 0 0 0-2 2c0 1.1.9 2 2 2h4v-4h-4z"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  cart: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  ban: '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  "eye-off": '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>',
  pause: '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>',
  "split-rows": '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'
};
function pencilIcon(name, sm = false) {
  const path = PENCIL_ICON_PATHS[name] || "";
  return `<svg class="ui-ico${sm ? " sm" : ""}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
}
function doubleConfirmDelete(msg) {
  return confirm(msg);
}
let latestDebugOrderIds = [];
let latestHistoryOrders = [];
const latestOrdersById = new Map();
const expandedHistoryDates = new Set();
let lastOrdersProbeSig = "";
let lastArchiveRunDate = "";

function isDebugOrderRecord(o) {
  if (!o) return false;
  if (o.is_test === true) return true;
  if (typeof o.order_no === "string" && /^DBG(?:-(?:POS[A-Z0-9]{2,4}|Online)|(?:[A-Z0-9]{2,4}))?-?\d{6}-?\d+/i.test(o.order_no.trim())) return true;
  const nick = String(o.nickname || "").trim();
  if (nick === "许丞" || nick === "POS · 许丞") return true;
  if (/会员[:：]许丞/.test(String(o.note || ""))) return true;
  return false;
}

function isPosOrderRecord(o) {
  if (!o) return false;
  if (String(o.source || "").trim().toLowerCase() === "pos") return true;
  if (typeof o.order_no === "string" && (/^(?:DBG-)?POS(?:[A-Z0-9]{2,4}-)?\d{6}-?\d+/i.test(o.order_no.trim()) || /^P\d{6,}/.test(o.order_no.trim()))) return true;
  return false;
}

async function cleanupDebugOrders() {
  if (!doubleConfirmDelete("确定要一键删除全部调试单及其统计数据（含调试订单、调试记账与调试会员流水）吗？删除后将还原真实数据，无法恢复。")) return;
  try {
    let summaryText = "已清理全部调试单及统计影响";
    const rpcRes = await authFetch(`${SUPABASE_URL}/rpc/cleanup_all_debug_data`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_password: null })
    });
    if (rpcRes.ok) {
      const data = await rpcRes.json().catch(() => ({}));
      summaryText = `已清理 ${Number(data.deleted_orders || 0)} 笔调试单、${Number(data.deleted_entries || 0)} 笔调试记账、${Number(data.deleted_member_tx || 0)} 笔调试会员流水，真实数据已还原`;
    } else if (rpcRes.status === 404) {
      if (latestDebugOrderIds.length > 0) {
        const res = await authFetch(`${SUPABASE_URL}/orders?id=in.(${latestDebugOrderIds.join(",")})`, {
          method: "DELETE",
          headers: HEADERS
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      }
      await authFetch(`${SUPABASE_URL}/accounting_entries?is_test=eq.true`, {
        method: "DELETE",
        headers: HEADERS
      }).catch(() => {});
    } else {
      const errData = await rpcRes.json().catch(() => null);
      throw new Error((errData && (errData.error || errData.message)) || `HTTP ${rpcRes.status}`);
    }
    await fetchOrders();
    if (typeof loadFinanceDailyIncome === "function") loadFinanceDailyIncome().catch(() => {});
    if (typeof loadFinanceProfitSummary === "function") loadFinanceProfitSummary().catch(() => {});
    if (typeof loadMembers === "function") loadMembers().catch(() => {});
    alert(summaryText);
  } catch (e) {
    alert("清理调试单失败：" + (e.message || ""));
  }
}

async function archiveAndCleanupOldOrders() {
  const todayKey = toDateStr(new Date());
  if (lastArchiveRunDate === todayKey) return;
  try {
    const rpcRes = await authFetch(`${SUPABASE_URL}/rpc/archive_and_cleanup_orders`, {
      method: "POST",
      headers: HEADERS,
      body: "{}"
    });
    if (rpcRes.ok) {
      lastArchiveRunDate = todayKey;
      return;
    }
    if (rpcRes.status !== 404) return;
  } catch (e) {}

  // 若尚未执行 v8 升级 SQL，降级使用前端归档逻辑
  try {
    const res = await authFetch(`${SUPABASE_URL}/orders?select=id,created_at,total_price,status,note,is_test&order=id.desc&limit=1000`, { headers: HEADERS });
    if (!res.ok) return;
    const orders = await res.json();
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 30);
    const cutoffStr = toDateStr(cutoff);

    const dayMap = {};
    const idsToDelete = [];

    orders.forEach(o => {
      const dStr = toDateStr(new Date(o.created_at));
      if (o.status !== "cancelled" && !isDebugOrderRecord(o)) {
        if (!dayMap[dStr]) dayMap[dStr] = { order_count: 0, total_amount: 0 };
        dayMap[dStr].order_count += 1;
        dayMap[dStr].total_amount += (o.total_price || 0);
      }
      if (dStr < cutoffStr) {
        idsToDelete.push(o.id);
      }
    });

    const rows = Object.entries(dayMap).map(([stat_date, val]) => ({
      stat_date,
      order_count: val.order_count,
      total_amount: val.total_amount
    }));
    if (rows.length > 0) {
      await authFetch(`${SUPABASE_URL}/daily_stats?on_conflict=stat_date`, {
        method: "POST",
        headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
        body: JSON.stringify(rows)
      });
    }

    for (const id of idsToDelete) {
      await authFetch(`${SUPABASE_URL}/orders?id=eq.${id}`, { method: "DELETE", headers: HEADERS });
    }
    lastArchiveRunDate = todayKey;
  } catch (e) {}
}

function getAdminExpandedOrderItems(items) {
  const arr = Array.isArray(items) ? items : [];
  const menuList = (typeof adminMenuItems !== "undefined" && Array.isArray(adminMenuItems)) ? adminMenuItems : null;
  if (window.ReceiptTemplate && typeof window.ReceiptTemplate.expandFreshCookedItems === "function") {
    return window.ReceiptTemplate.expandFreshCookedItems(arr, menuList);
  }
  return arr;
}

function renderOrderCard(o) {
  const timeStr = new Date(o.created_at).toLocaleString();
  const displayNo = o.order_no || o.id;
  const isDebugOrd = isDebugOrderRecord(o);
  const phoneMatch = o.note ? o.note.match(/\[📞\s*([^\]]+)\]/) : null;
  const customerPhone = (o.customer_phone || "").trim() || (phoneMatch ? phoneMatch[1].trim() : "");
  const customerTelHref = customerPhone ? customerPhone.replace(/[^\d+]/g, "") : "";
  const cleanNote = o.note
    ? o.note.replace(/\[DEBUG\]\s*/g, "").replace(/\[📞\s*[^\]]+\]\s*/g, "").trim()
    : "";
  const diningMode = o.dining_mode || (o.table_num === "速递" ? "courier" : (o.table_num === "打包" ? "takeaway" : "dinein"));
  const arrivalMatch = o.note ? o.note.match(/\[提前自提·已选线上预付｜([^\]]+)\]/) : null;
  const arrivalTime = (o.arrival_time || "").trim() || (arrivalMatch ? arrivalMatch[1].trim() : "");
  const isPreorder = (diningMode === "takeaway" && o.preorder_type === "online") || !!(o.note && o.note.includes("提前自提·已选线上预付"));
  const isCourier = diningMode === "courier";
  const arrivalSuffix = arrivalTime ? ` · ${escHtml(arrivalTime)}` : "";
  let preorderBadge = "";
  if (isCourier && o.status !== "cancelled") {
    preorderBadge = o.is_paid
      ? `<span class="tag" style="background:#dcfce7;color:#15803d;">${pencilIcon('truck', true)} 速递单（已收款，可出餐等快递取件）</span>`
      : `<span class="tag" style="background:#fee2e2;color:#b91c1c;">${pencilIcon('truck', true)} 速递单（未确认收款，暂勿出餐给快递）</span>`;
  } else if (isPreorder && o.status !== "cancelled") {
    preorderBadge = o.is_paid
      ? `<span class="tag" style="background:#dcfce7;color:#15803d;">${pencilIcon('clock', true)} 提前自提${arrivalSuffix}（已付款，请立即提前备餐）</span>`
      : `<span class="tag" style="background:#fee2e2;color:#b91c1c;">${pencilIcon('clock', true)} 提前自提${arrivalSuffix}（未确认收款，暂勿提前制作）</span>`;
  }
  const discountAmt = Number(o.discount_amount || 0);
  const couponBadge = (discountAmt > 0 || o.coupon_code)
    ? `<span class="tag" style="background:#FEF3C7;color:#92400E;">${pencilIcon('ticket', true)} 已用券${o.coupon_code ? ` ${escHtml(o.coupon_code)}` : ""}${discountAmt > 0 ? ` (-${discountAmt} ₽)` : ""}</span>`
    : "";
  const canLottery = adminLotteryMinAmount <= 0 || Number(o.total_price || 0) >= adminLotteryMinAmount;
  const proofUrl = safeHttpUrl(o.payment_proof_url);
  const trackUrl = safeHttpUrl(o.courier_track_url);
  let lotteryBadge = "";
  if (o.lottery_status === "won") {
    lotteryBadge = `<span class="tag badge-won">${pencilIcon('gift', true)} 已中奖：${escHtml(o.lottery_prize || '')} · 编码 ${escHtml(o.lottery_code || '')}</span>`;
  } else if (o.lottery_status === "lost") {
    lotteryBadge = `<span class="tag badge-muted">${pencilIcon('gift', true)} 已抽奖：未中奖</span>`;
  } else if (o.is_paid && o.status !== "cancelled" && canLottery) {
    lotteryBadge = `<span class="tag badge-wait">${pencilIcon('gift', true)} 已解锁待抽奖</span>`;
  } else if (adminLotteryMinAmount > 0 && o.status !== "cancelled" && !canLottery) {
    lotteryBadge = `<span class="tag badge-muted">未满 ${adminLotteryMinAmount}₽ 抽奖门槛</span>`;
  }

  const rawPayMethod = String(o.payment_method || "").trim();
  const isSplitPay = /组合支付/.test(rawPayMethod);
  const paidCnyNum = Number(o.paid_amount_cny || 0);
  const fxRateNum = Number(o.fx_rate || 0);
  const isPureCnyOrder = (
    String(o.pay_currency || "").toUpperCase() === "CNY" ||
    /^(微信|支付宝)$/i.test(rawPayMethod)
  ) && !isSplitPay && paidCnyNum > 0;
  const orderHeadPriceHtml = isPureCnyOrder
    ? `<span style="color:#047857;">¥ ${paidCnyNum.toFixed(2)}</span>`
    : `<span>${o.total_price} ₽</span>`;
  const payCurrencyBadge = isPureCnyOrder
    ? `<span class="tag" style="background:#ECFDF5;color:#047857;border:1px solid #A7F3D0;">${escHtml(rawPayMethod || "人民币")} · 汇率 1¥=${fxRateNum || "-"}₽（原价 ${o.total_price}₽）</span>`
    : (rawPayMethod ? `<span class="tag" style="background:#F8FAFC;color:#334155;border:1px solid #E2E8F0;">支付：${escHtml(rawPayMethod)}</span>` : "");

  return `
    <div class="order-card ${o.status}${isDebugOrd ? ' debug-order' : ''}">
      <div class="order-head">
        <span>订单号：${escHtml(displayNo)}，桌号：${escHtml(o.table_num)}</span>
        ${orderHeadPriceHtml}
      </div>
      ${o.courier_arriving_at && o.status !== "cancelled" ? `
        <div style="background:#FEF2F2;border:1.5px solid #B91C1C;color:#991B1B;border-radius:8px;padding:8px 10px;margin-bottom:8px;font-size:13px;font-weight:800;">
          ${pencilIcon('megaphone', true)} 顾客提醒：速递员快到了，请出餐到门口！（${formatMoscowDT(o.courier_arriving_at)}）
        </div>
      ` : ""}
      <div class="order-meta">
        <span>时间：${timeStr}</span>
        ${payCurrencyBadge}
        ${isDebugOrd ? `<span class="tag" style="background:#EDE9FE;color:#6D28D9;border:1px solid #C4B5FD;">${pencilIcon('shield', true)} ${typeof isAdminDebugMode === "function" && isAdminDebugMode() ? "调试单（调试视图已计入）" : "调试单（正式模式不计营业额）"}</span>` : ""}
        ${o.nickname ? `<span class="tag">昵称：${escHtml(o.nickname)}</span>` : ""}
        ${customerPhone ? `<a href="tel:${customerTelHref}" class="tag" style="background:#dcfce7;color:#15803d;text-decoration:none;">${pencilIcon('phone', true)} ${escHtml(customerPhone)}</a>` : ""}
        ${o.spice ? `<span class="tag">口味：${escHtml(o.spice)}</span>` : ""}
        ${o.claim_pin ? `<span class="tag" style="background:#eff6ff;color:#1d4ed8;">${pencilIcon('key', true)} 口令：${escHtml(o.claim_pin)}</span>` : ""}
        ${o.is_paid ? `<span class="tag badge-paid">${pencilIcon('check-circle', true)} 已收款</span>` : ""}
        ${proofUrl ? `<span class="tag" style="background:#eff6ff;color:#1d4ed8;">${pencilIcon('camera', true)} 已传付款截图</span>` : ""}
        ${preorderBadge}
        ${couponBadge}
        ${lotteryBadge}
      </div>
      <div class="order-items">
        ${getAdminExpandedOrderItems(o.items).map(i => `<div><b>${escHtml(i.name_zh || i.name)}</b>${i.name_zh ? ` / ${escHtml(i.name)}` : ''}${i.spice ? ` <span class="tag" style="background:#fef2f2;color:#b91c1c;">${escHtml(i.spice)}</span>` : ''} × ${i.qty} (${i.price * i.qty} ₽)</div>`).join("")}
      </div>
      ${cleanNote ? `<div class="order-note">备注: ${escHtml(cleanNote)}</div>` : ""}
      ${proofUrl ? (() => {
        const aiSt = o.proof_ai_status || "";
        const aiSum = o.proof_ai_summary || "";
        let aiBadge = `<span style="display:inline-block;margin-top:4px;padding:2px 8px;border-radius:6px;font-size:12px;font-weight:700;background:#F1F5F9;color:#475569;">${pencilIcon('bot', true)} AI 核验中 / 未配置</span>`;
        if (aiSt === "matched") {
          aiBadge = `<span style="display:inline-block;margin-top:4px;padding:3px 8px;border-radius:6px;font-size:12px;font-weight:700;background:#DCFCE7;color:#15803D;border:1px solid #86EFAC;">${pencilIcon('check-circle', true)} ${escHtml(aiSum || "AI 核验通过")}</span>`;
        } else if (aiSt === "mismatch") {
          aiBadge = `<span style="display:inline-block;margin-top:4px;padding:3px 8px;border-radius:6px;font-size:12px;font-weight:700;background:#FEE2E2;color:#B91C1C;border:1px solid #FCA5A5;">${pencilIcon('alert', true)} ${escHtml(aiSum || "AI 发现异常，请人工仔细核对")}</span>`;
        } else if (aiSum) {
          aiBadge = `<span style="display:inline-block;margin-top:4px;padding:3px 8px;border-radius:6px;font-size:12px;font-weight:700;background:#FEF3C7;color:#92400E;border:1px solid #FDE68A;">${escHtml(aiSum)}</span>`;
        }
        return `
        <div style="display:flex;align-items:center;gap:10px;background:#F8FAFC;border:1px solid ${aiSt === 'mismatch' ? '#FCA5A5' : (aiSt === 'matched' ? '#86EFAC' : '#CBD5E1')};border-radius:8px;padding:8px 10px;margin-bottom:10px;flex-wrap:wrap;">
          <a href="${escHtml(proofUrl)}" target="_blank" rel="noopener">
            <img src="${escHtml(proofUrl)}" alt="付款截图" style="width:64px;height:64px;object-fit:cover;border-radius:6px;border:1px solid #CBD5E1;display:block;" />
          </a>
          <div style="font-size:12.5px;color:#334155;flex:1;min-width:180px;">
            <div style="font-weight:700;">${pencilIcon('camera', true)} 顾客已上传付款截图 · <a href="${escHtml(proofUrl)}" target="_blank" rel="noopener" style="color:#2563eb;font-weight:600;text-decoration:none;">查看大图 ↗</a></div>
            <div>${aiBadge}</div>
          </div>
        </div>
      `;
      })() : ""}
      <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
        ${trackUrl ? `
          <a href="${escHtml(trackUrl)}" target="_blank" rel="noopener" class="btn btn-blue" style="text-decoration:none;">${pencilIcon('map-pin', true)} 查看骑手实时位置</a>
        ` : ""}
        ${o.status !== "cancelled" && !o.is_paid ? `
          <button class="btn btn-amber" onclick="confirmOrderPaid(${o.id})">${pencilIcon('wallet', true)} ${canLottery ? "已收款 / 解锁抽奖" : "确认收款"}</button>
        ` : ""}
        ${o.status === "new" ? `
          <button class="btn btn-green" onclick="setOrderStatus(${o.id}, 'done')">✓ 完成 / Готово</button>
          <button class="btn btn-gray" onclick="setOrderStatus(${o.id}, 'cancelled')">取消 / Отмена</button>
        ` : `<span style="font-size:13px;color:#64748b;">状态: ${o.status === 'done' ? '已完成' : '已取消'}</span>`}
      </div>
    </div>
  `;
}

function triggerCustomOrderUpdateAlert(voiceText, notifTitle, notifBody) {
  if (!voiceEnabled) return;
  playChimeSound();
  try {
    if (navigator.vibrate) navigator.vibrate([320, 120, 320]);
  } catch (e) {}
  if ("Notification" in window && Notification.permission === "granted") {
    try {
      new Notification(notifTitle, { body: notifBody, icon: "mascot.png" });
    } catch (e) {}
  }
  clearTimeout(speechTimer);
  speechTimer = setTimeout(() => speakText(voiceText), 700);
}

function buildOrdersProbeSig(rows) {
  if (!Array.isArray(rows) || !rows.length) return "empty";
  return `${rows.length}:` + rows.slice(0, 30).map(r =>
    `${r.id}:${r.status || ""}:${r.is_paid ? 1 : 0}:${r.payment_proof_url ? 1 : 0}:${r.proof_ai_status || ""}:${r.courier_arriving_at || ""}`
  ).join("|");
}

let lastOrdersHeartbeatSig = "";
let ordersHeartbeatSupported = true;

async function fetchOrders(forceFull = true) {
  if (isFetchingOrders) return;
  if (!forceFull && (document.visibilityState === "hidden" || navigator.onLine === false)) return;
  isFetchingOrders = true;
  try {
    if (!forceFull && hasLoadedInitialOrders) {
      if (ordersHeartbeatSupported) {
        const hbRes = await authFetch(`${SUPABASE_URL}/rpc/admin_orders_heartbeat`, {
          method: "POST",
          headers: HEADERS,
          body: "{}"
        });
        if (hbRes.status === 404) {
          ordersHeartbeatSupported = false;
        } else if (hbRes.ok) {
          const hb = await hbRes.json().catch(() => null);
          if (hb && hb.ok && typeof hb.sig === "string") {
            if (hb.sig === lastOrdersHeartbeatSig) {
              return;
            }
            lastOrdersHeartbeatSig = hb.sig;
          } else {
            ordersHeartbeatSupported = false;
          }
        } else if (hbRes.status !== 401 && hbRes.status !== 403) {
          ordersHeartbeatSupported = false;
        }
      }
      if (!ordersHeartbeatSupported) {
        const probeRes = await authFetch(
          `${SUPABASE_URL}/orders?select=id,status,is_paid,payment_proof_url,proof_ai_status,courier_arriving_at&order=id.desc&limit=30`,
          { headers: HEADERS }
        );
        if (probeRes.ok) {
          const probeRows = await probeRes.json().catch(() => null);
          if (Array.isArray(probeRows)) {
            const probeSig = buildOrdersProbeSig(probeRows);
            if (probeSig === lastOrdersProbeSig) {
              return;
            }
            lastOrdersProbeSig = probeSig;
          }
        }
      }
    }

    const res = await authFetch(`${SUPABASE_URL}/orders?select=*&order=id.desc&limit=300`, { headers: HEADERS });
    if (!res.ok) return;
    const orders = await res.json();
    if (Array.isArray(orders)) {
      lastOrdersProbeSig = buildOrdersProbeSig(orders);
    }

    const maxId = orders.length > 0 ? Math.max(...orders.map(o => Number(o.id) || 0)) : 0;
    if (!hasLoadedInitialOrders) {
      lastMaxOrderId = maxId;
      hasLoadedInitialOrders = true;
      orders.forEach(o => {
        if (o.courier_arriving_at) knownArrivingIds.add(`${o.id}_${o.courier_arriving_at}`);
        if (o.payment_proof_url) knownProofIds.add(o.id);
        if (o.proof_ai_status === "mismatch") knownMismatchIds.add(o.id);
      });
    } else {
      const dbgAlertOn = typeof isAdminDebugMode === "function" && isAdminDebugMode();
      let alertedNewOrder = false;
      if (maxId > lastMaxOrderId) {
        const newOrders = orders.filter(o => (Number(o.id) || 0) > lastMaxOrderId);
        // 仅顾客线上订单触发语音/提示音播报；调试模式下调试单同样正常播报，正式模式下忽略调试单
        const realNewOrders = newOrders.filter(o => !isPosOrderRecord(o) && (dbgAlertOn || !isDebugOrderRecord(o)));
        lastMaxOrderId = maxId;
        if (realNewOrders.length > 0) {
          playOrderAlert(realNewOrders.length, realNewOrders[0] || null);
          alertedNewOrder = true;
        }
      }
      orders.forEach(o => {
        if (isPosOrderRecord(o) || (!dbgAlertOn && isDebugOrderRecord(o))) return;
        const arrivingKey = o.courier_arriving_at ? `${o.id}_${o.courier_arriving_at}` : "";
        if (arrivingKey && !knownArrivingIds.has(arrivingKey)) {
          knownArrivingIds.add(arrivingKey);
          if (!alertedNewOrder) {
            triggerCustomOrderUpdateAlert(
              "速递员快到门口了，请尽快出餐",
              `📣 速递出餐提醒 #${o.order_no || o.id}`,
              "顾客提醒：快递员快到门口了，请准备出餐！"
            );
            alertedNewOrder = true;
          }
        }
        if (o.payment_proof_url && !knownProofIds.has(o.id)) {
          knownProofIds.add(o.id);
          if (!alertedNewOrder) {
            triggerCustomOrderUpdateAlert(
              "顾客已上传付款截图，请核对",
              `📸 收到付款截图 #${o.order_no || o.id}`,
              `金额：${o.total_price || 0} ₽，请到后台核对确认收款`
            );
            alertedNewOrder = true;
          }
        }
        if (o.proof_ai_status === "mismatch" && !knownMismatchIds.has(o.id)) {
          knownMismatchIds.add(o.id);
          if (!alertedNewOrder) {
            triggerCustomOrderUpdateAlert(
              "注意，有一笔付款截图核验异常，请仔细核对",
              `⚠️ 付款截图异常告警 #${o.order_no || o.id}`,
              o.proof_ai_summary || "金额或收款方可能不匹配，请人工核查"
            );
            alertedNewOrder = true;
          }
        }
      });
    }

    const todayStr = toDateStr(new Date());
    const dbgOn = typeof isAdminDebugMode === "function" && isAdminDebugMode();
    const todayOrders = [];
    const historyOrders = [];
    let todaySum = 0;
    let todayCount = 0;
    let todayDebugCount = 0;
    latestDebugOrderIds = [];
    latestOrdersById.clear();

    orders.forEach(o => {
      latestOrdersById.set(Number(o.id), o);
      const isDebugOrd = isDebugOrderRecord(o);
      if (isDebugOrd) latestDebugOrderIds.push(o.id);
      const dStr = toDateStr(new Date(o.created_at));
      if (dStr === todayStr) {
        todayOrders.push(o);
        if (o.status !== "cancelled" && (dbgOn || !isDebugOrd)) {
          todaySum += (o.total_price || 0);
          todayCount += 1;
          if (isDebugOrd) todayDebugCount += 1;
        }
      } else {
        historyOrders.push(o);
      }
    });

    const amtLbl = document.getElementById("todayTotalAmountLabel");
    const cntLbl = document.getElementById("todayOrderCountLabel");
    if (amtLbl) {
      amtLbl.innerHTML = dbgOn
        ? `今日线上订单总金额（不含已取消） <span class="debug-inline-badge">🧪 调试视图${todayDebugCount > 0 ? ` · 含${todayDebugCount}单` : ""}</span>`
        : "今日线上订单总金额（不含已取消）";
    }
    if (cntLbl) {
      cntLbl.innerHTML = dbgOn
        ? `今日有效订单数 <span class="debug-inline-badge">🧪 调试视图</span>`
        : "今日有效订单数";
    }

    document.getElementById("todayTotalAmount").textContent = `${todaySum} ₽`;
    document.getElementById("todayOrderCount").textContent = `${todayCount} 单`;

    const debugBar = document.getElementById("debugCleanupBar");
    if (debugBar) {
      if (dbgOn && latestDebugOrderIds.length > 0) {
        debugBar.className = "debug-cleanup-bar";
        debugBar.style.display = "flex";
        debugBar.innerHTML = `
          <span>${pencilIcon('shield', true)} 当前共有 ${latestDebugOrderIds.length} 笔调试测试单（全站调试模式下已纳入今日/历史及利润表展示）</span>
          <button type="button" class="btn btn-gray" style="padding:5px 12px;font-size:12.5px;background:#991B1B;color:#fff;" onclick="cleanupDebugOrders()">${pencilIcon('trash', true)} 删除调试单</button>
        `;
      } else {
        debugBar.style.display = "none";
        debugBar.innerHTML = "";
      }
    }

    const todayEl = document.getElementById("todayOrdersList");
    todayEl.innerHTML = todayOrders.length > 0
      ? todayOrders.map(renderOrderCard).join("")
      : "<p style='color:#64748b'>今日暂无订单 / Сегодня пока нет заказов</p>";

    latestHistoryOrders = historyOrders;
    renderHistoryOrdersByDay();

    const nextOrdersSig = `${todayCount}:${todaySum}:${todayOrders[0]?.id || 0}:${todayOrders.map(o => `${o.id}:${o.status || ""}`).join(",")}`;
    const ordersChanged = lastAnalyticsOrdersSig && nextOrdersSig !== lastAnalyticsOrdersSig;
    lastAnalyticsOrdersSig = nextOrdersSig;
    if (
      ordersChanged &&
      typeof currentTab !== "undefined" &&
      currentTab === "orders" &&
      typeof currentOrdersSubTab !== "undefined" &&
      currentOrdersSubTab === "analytics"
    ) {
      loadOrderAnalytics(undefined, { silent: true });
    }
  } catch (e) {
  } finally {
    isFetchingOrders = false;
  }
}

function toggleHistoryDateGroup(dateKey) {
  if (expandedHistoryDates.has(dateKey)) expandedHistoryDates.delete(dateKey);
  else expandedHistoryDates.add(dateKey);
  renderHistoryOrdersByDay();
}

function setAllHistoryDateGroups(expand) {
  expandedHistoryDates.clear();
  if (expand) {
    latestHistoryOrders.forEach(o => expandedHistoryDates.add(toDateStr(new Date(o.created_at))));
  }
  renderHistoryOrdersByDay();
}

function renderHistoryOrdersByDay() {
  const histEl = document.getElementById("historyOrdersList");
  if (!histEl) return;
  if (!latestHistoryOrders || latestHistoryOrders.length === 0) {
    histEl.innerHTML = "<p style='color:#64748b'>近30天暂无历史订单</p>";
    return;
  }

  const dbgOn = typeof isAdminDebugMode === "function" && isAdminDebugMode();
  const groups = new Map();
  latestHistoryOrders.forEach(o => {
    const dateKey = toDateStr(new Date(o.created_at));
    if (!groups.has(dateKey)) {
      groups.set(dateKey, { orders: [], validCount: 0, validSum: 0, debugCount: 0 });
    }
    const g = groups.get(dateKey);
    const isDebugOrd = isDebugOrderRecord(o);
    g.orders.push(o);
    if (o.status !== "cancelled" && (dbgOn || !isDebugOrd)) {
      g.validCount += 1;
      g.validSum += (o.total_price || 0);
      if (isDebugOrd) g.debugCount += 1;
    }
  });

  const toolbar = `
    <div class="cat-toolbar">
      <div style="font-size:13px;color:#475569;font-weight:600;">
        共 ${groups.size} 天，${latestHistoryOrders.length} 笔历史订单（默认按天折叠）
      </div>
      <div style="display:flex;gap:8px;">
        <button type="button" class="btn btn-gray" style="padding:5px 12px;font-size:12px;" onclick="setAllHistoryDateGroups(true)">全部展开</button>
        <button type="button" class="btn btn-gray" style="padding:5px 12px;font-size:12px;" onclick="setAllHistoryDateGroups(false)">全部折叠</button>
      </div>
    </div>
  `;

  let html = toolbar;
  for (const [dateKey, grp] of groups.entries()) {
    const isExpanded = expandedHistoryDates.has(dateKey);
    html += `
      <div class="cat-group">
        <div class="cat-group-head ${isExpanded ? '' : 'collapsed'}" onclick="toggleHistoryDateGroup('${dateKey}')">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;">
            <span>${isExpanded ? '▾' : '▸'} ${pencilIcon('calendar', true)} ${dateKey}</span>
            <span style="font-size:12px;color:#64748b;font-weight:600;">(${grp.validCount} 笔有效 / 共 ${grp.orders.length} 笔)</span>
            ${dbgOn && grp.debugCount > 0 ? `<span class="debug-inline-badge">🧪 含调试 ${grp.debugCount} 单</span>` : ""}
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
            <span style="font-size:14px;font-weight:800;color:#C86D14;">${grp.validSum} ₽</span>
            <span class="btn btn-gray" style="padding:4px 9px;font-size:12px;">${isExpanded ? '收起' : '展开'}</span>
          </div>
        </div>
        <div class="cat-group-body ${isExpanded ? '' : 'collapsed'}">
          ${isExpanded ? grp.orders.map(renderOrderCard).join("") : ""}
        </div>
      </div>
    `;
  }
  histEl.innerHTML = html;
}

async function fetchDailyStats() {
  if (typeof loadFinanceDailyIncome === "function") {
    return loadFinanceDailyIncome();
  }
}

async function setOrderStatus(id, status) {
  try {
    const res = await authFetch(`${SUPABASE_URL}/orders?id=eq.${id}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ status })
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      const detail = (errData && (errData.error || errData.message)) || `HTTP ${res.status}`;
      alert(`更新订单状态失败：${detail}`);
      return;
    }
    fetchOrders();
  } catch (e) {
    alert(`更新订单状态失败：${(e && e.message) || "网络异常"}`);
  }
}

function loadAdminFeiePrinterConfig() {
  const def = {
    enabled: true,
    feie_enabled: false,
    sn: "",
    paper_width: 58,
    times: 1,
    print_debug: false,
    local_enabled: true,
    local_printer_name: ""
  };
  try {
    const raw = localStorage.getItem("ymg_pos_feie_printer_v1");
    if (!raw) return def;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return def;
    const migratedDropdown = !parsed.pos58_dropdown_v1;
    const localEnabled = (parsed.pos58_primary_v1 && !migratedDropdown) ? Boolean(parsed.local_enabled) : true;
    const feieEnabled = migratedDropdown ? false : Boolean(parsed.feie_enabled);
    return {
      enabled: true,
      feie_enabled: feieEnabled,
      sn: String(parsed.sn || "").trim(),
      paper_width: Number(parsed.paper_width) === 80 ? 80 : 58,
      times: Math.max(1, Math.min(3, Math.floor(Number(parsed.times) || 1))),
      print_debug: Boolean(parsed.print_debug),
      local_enabled: localEnabled,
      local_printer_name: String(parsed.local_printer_name || "").trim()
    };
  } catch (e) {
    return def;
  }
}

function showAdminPrintNotice(msg, type = "warn", durationMs = 7500) {
  let box = document.getElementById("adminFeiePrintToastBox");
  if (!box) {
    box = document.createElement("div");
    box.id = "adminFeiePrintToastBox";
    box.style.cssText = "position:fixed;top:18px;right:18px;z-index:99999;display:flex;flex-direction:column;gap:8px;max-width:420px;pointer-events:none;";
    document.body.appendChild(box);
  }
  const el = document.createElement("div");
  const bg = type === "error" ? "#FEF2F2" : type === "success" ? "#F0FDF4" : "#FFFBEB";
  const border = type === "error" ? "#EF4444" : type === "success" ? "#22C55E" : "#F59E0B";
  const color = type === "error" ? "#991B1B" : type === "success" ? "#166534" : "#92400E";
  el.style.cssText = `pointer-events:auto;background:${bg};color:${color};border:1.5px solid ${border};border-left:5px solid ${border};border-radius:10px;padding:11px 14px;font-size:13.5px;font-weight:600;line-height:1.45;box-shadow:0 8px 24px rgba(15,23,42,0.18);transition:opacity 0.25s ease;`;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 260);
  }, durationMs);
}

let adminReceiptTemplateLastSyncAt = 0;

async function ensureAdminReceiptTemplateLoaded(force = false) {
  if (!window.ReceiptTemplate) return;
  if (!force && Date.now() - adminReceiptTemplateLastSyncAt < 10000) return;
  try {
    const res = await authFetch(
      `${SUPABASE_URL}/settings?select=key,value&key=in.(receipt_shop_name,receipt_template,receipt_font_config,split_row_categories)`,
      { headers: HEADERS }
    );
    if (res.ok) {
      const rows = await res.json().catch(() => []);
      if (Array.isArray(rows)) {
        window.ReceiptTemplate.applySettingsRows(rows);
        adminReceiptTemplateLastSyncAt = Date.now();
      }
    }
  } catch (e) {}
}

async function autoPrintAdminOnlineOrder(orderRecord, paidAtIso) {
  if (!orderRecord) return;
  const cfg = loadAdminFeiePrinterConfig();
  if (!cfg.enabled || (!cfg.feie_enabled && !cfg.local_enabled)) return;
  const label = orderRecord.order_no || `#${orderRecord.id}`;
  try {
    await ensureAdminReceiptTemplateLoaded();

    let resolvedMemberName = orderRecord.member_name || "";
    if (!resolvedMemberName && orderRecord.member_id && typeof adminMembersList !== "undefined" && Array.isArray(adminMembersList)) {
      const m = adminMembersList.find(x => Number(x && x.id) === Number(orderRecord.member_id));
      if (m && m.name) resolvedMemberName = String(m.name).trim();
    }
    const orderPayload = {
      ...orderRecord,
      items: getAdminExpandedOrderItems(orderRecord.items),
      member_name: resolvedMemberName || orderRecord.member_name || "",
      is_paid: true,
      paid_at: paidAtIso || new Date().toISOString(),
      source: "online",
      is_reprint: false
    };
    const rawContent = window.ReceiptTemplate
      ? window.ReceiptTemplate.renderFeieContent(orderPayload, cfg.paper_width)
      : undefined;
    const rawContent58 = window.ReceiptTemplate
      ? window.ReceiptTemplate.renderFeieContent(orderPayload, 58)
      : undefined;

    const tasks = [];
    if (cfg.feie_enabled) {
      tasks.push((async () => {
        const invokeFn = (window.FeieWifiGuide && typeof window.FeieWifiGuide.invokeFeiePrint === "function")
          ? (p) => window.FeieWifiGuide.invokeFeiePrint(authFetch, SUPABASE_ORIGIN, p)
          : async (p) => {
              const r = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/feie-print`, { method: "POST", body: JSON.stringify(p) });
              const d = await r.json().catch(() => ({}));
              return (!r.ok || !d.ok) ? { ok: false, error: d.error || `HTTP ${r.status}` } : d;
            };
        const statusData = await invokeFn({ action: "status", sn: cfg.sn || undefined });
        if (!statusData.ok) return { ch: "飞鹅", ok: false, error: statusData.error || "无法连接飞鹅打印机" };
        const statusText = String(statusData.status_text || "").trim();
        if (statusText.includes("离线") || statusText.includes("不在线") || statusText.toLowerCase().includes("offline")) {
          return { ch: "飞鹅", ok: false, error: `打印机离线（${statusText}）` };
        }
        if (statusText.includes("不正常") || statusText.includes("缺纸") || statusText.includes("开盖") || statusText.includes("异常")) {
          return { ch: "飞鹅", ok: false, error: `打印机异常（${statusText}）` };
        }
        const res = await invokeFn({
          action: "print",
          sn: cfg.sn || undefined,
          paper_width: cfg.paper_width,
          times: cfg.times,
          raw_content: rawContent,
          order: orderPayload
        });
        return res.ok ? { ch: "飞鹅", ok: true } : { ch: "飞鹅", ok: false, error: res.error || "打印失败" };
      })());
    }

    if (cfg.local_enabled) {
      tasks.push((async () => {
        if (!window.FeieWifiGuide || typeof window.FeieWifiGuide.invokeLocalPrint !== "function") {
          return { ch: "本机POS58", ok: false, error: "本机打印模块未加载" };
        }
        const res = await window.FeieWifiGuide.invokeLocalPrint({
          printer_name: cfg.local_printer_name || "",
          raw_content: rawContent58,
          times: cfg.times,
          paper_width: 58
        });
        return res.ok
          ? { ch: `本机(${res.printer_name || "POS58"})`, ok: true }
          : { ch: "本机POS58", ok: false, error: res.error || "本机打印失败" };
      })());
    }

    const results = await Promise.all(tasks);
    const okList = results.filter(x => x.ok);
    const errList = results.filter(x => !x.ok);
    if (errList.length === 0) {
      showAdminPrintNotice(`✅ ${okList.map(x => x.ch).join(" + ")} 已出票 [${label}] (${cfg.times}联)`, "success", 2800);
    } else if (okList.length > 0) {
      showAdminPrintNotice(`⚠️ [${label}] ${okList.map(x => x.ch).join("、")} 已出票；${errList.map(x => `${x.ch}失败(${x.error})`).join("；")}`, "warn", 8000);
    } else {
      showAdminPrintNotice(`⚠️ 订单 [${label}] 小票打印失败：${errList.map(x => `${x.ch}：${x.error}`).join("；")}`, "error", 8500);
    }
  } catch (e) {
    console.warn("后台确认收款自动打印小票异常:", e);
    showAdminPrintNotice(`⚠️ 订单 [${label}] 自动打印小票异常：${(e && e.message) ? e.message : "网络或服务异常"}`, "error", 8000);
  }
}

async function confirmOrderPaid(id) {
  const paidAtIso = new Date().toISOString();
  const target = latestOrdersById.get(Number(id)) || null;
  const res = await authFetch(`${SUPABASE_URL}/orders?id=eq.${id}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ is_paid: true, paid_at: paidAtIso })
  });
  if (!res.ok) {
    alert("操作失败，请确认已在 Supabase 执行 supabase_lottery.sql");
    return;
  }
  if (target) {
    autoPrintAdminOnlineOrder(target, paidAtIso);
  }
  fetchOrders();
}

// ================= 统计分析（周内均值 / 时段波峰波谷 / 菜品饼图与 Top5 & Bottom5） =================
let analyticsDays = 30;
let analyticsHourMetric = "orders";
let analyticsSelectedCategories = null; // null = 全选；否则为 Set<string>
let analyticsCatDropdownOpen = false;
let analyticsAvailableCategoryKeys = [];
let latestAnalyticsData = null;
let lastAnalyticsOrdersSig = "";
let isLoadingOrderAnalytics = false;

function getAnalyticsSelectedSet(allKeys) {
  const keys = Array.isArray(allKeys) ? allKeys : [];
  if (analyticsSelectedCategories === null) {
    return new Set(keys);
  }
  const keySet = new Set(keys);
  const next = new Set();
  analyticsSelectedCategories.forEach(k => {
    if (keySet.has(k)) next.add(k);
  });
  return next;
}

function setAnalyticsHourMetric(metric) {
  analyticsHourMetric = metric === "revenue" ? "revenue" : "orders";
  if (latestAnalyticsData) renderOrderAnalytics();
}

function setAnalyticsCategory(catKey) {
  if (!catKey || catKey === "__ALL_CAT__") {
    analyticsSelectedCategories = null;
  } else {
    analyticsSelectedCategories = new Set([String(catKey)]);
  }
  if (latestAnalyticsData) renderOrderAnalytics();
}

function toggleAnalyticsCatDropdown(ev) {
  if (ev) ev.stopPropagation();
  analyticsCatDropdownOpen = !analyticsCatDropdownOpen;
  const wrap = document.getElementById("analyticsCatDropdownWrap");
  if (wrap) {
    wrap.classList.toggle("open", analyticsCatDropdownOpen);
    const btn = wrap.querySelector(".analytics-cat-trigger");
    if (btn) btn.setAttribute("aria-expanded", analyticsCatDropdownOpen ? "true" : "false");
  }
}

function toggleAnalyticsCategoryItem(catKey, checked) {
  const keys = analyticsAvailableCategoryKeys || [];
  const next = getAnalyticsSelectedSet(keys);
  if (checked) {
    next.add(catKey);
  } else {
    next.delete(catKey);
  }
  analyticsSelectedCategories = (keys.length > 0 && next.size === keys.length) ? null : next;
  analyticsCatDropdownOpen = true;
  const listEl = document.getElementById("analyticsCatMenuList");
  const prevScrollTop = listEl ? listEl.scrollTop : 0;
  if (latestAnalyticsData) renderOrderAnalytics();
  const nextListEl = document.getElementById("analyticsCatMenuList");
  if (nextListEl && prevScrollTop > 0) nextListEl.scrollTop = prevScrollTop;
}

function selectAllAnalyticsCategories(selectAll) {
  analyticsSelectedCategories = selectAll ? null : new Set();
  analyticsCatDropdownOpen = true;
  const listEl = document.getElementById("analyticsCatMenuList");
  const prevScrollTop = listEl ? listEl.scrollTop : 0;
  if (latestAnalyticsData) renderOrderAnalytics();
  const nextListEl = document.getElementById("analyticsCatMenuList");
  if (nextListEl && prevScrollTop > 0) nextListEl.scrollTop = prevScrollTop;
}

if (typeof document !== "undefined" && !window.__analyticsCatDropdownOutsideBound) {
  window.__analyticsCatDropdownOutsideBound = true;
  document.addEventListener("click", (ev) => {
    if (!analyticsCatDropdownOpen) return;
    const wrap = document.getElementById("analyticsCatDropdownWrap");
    if (!wrap || !wrap.contains(ev.target)) {
      analyticsCatDropdownOpen = false;
      if (wrap) {
        wrap.classList.remove("open");
        const btn = wrap.querySelector(".analytics-cat-trigger");
        if (btn) btn.setAttribute("aria-expanded", "false");
      }
    }
  });
}

async function loadOrderAnalytics(daysOverride, opts = {}) {
  const silent = Boolean(opts && opts.silent);
  if (daysOverride !== undefined) analyticsDays = daysOverride;
  [1, 7, 30, 90, 0].forEach(d => {
    const btn = document.getElementById(`anaRange${d}`);
    if (btn) btn.classList.toggle("active", analyticsDays === d);
  });

  const bodyEl = document.getElementById("analyticsBody");
  if (!bodyEl) return;
  if (silent && isLoadingOrderAnalytics) return;
  isLoadingOrderAnalytics = true;
  if (!silent) {
    bodyEl.innerHTML = `<div class="panel-card" style="text-align:center;color:#786452;padding:24px;">正在实时汇总统计数据（含今日实时订单）...</div>`;
  }

  try {
    const includeTest = typeof isAdminDebugMode === "function" && isAdminDebugMode();
    let res = await authFetch(`${SUPABASE_URL}/rpc/get_order_analytics`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_days: analyticsDays, p_include_test: includeTest })
    });
    if (res.status === 404) {
      res = await authFetch(`${SUPABASE_URL}/rpc/get_order_analytics`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({ p_days: analyticsDays })
      });
    }
    if (res.status === 404) {
      if (!silent) {
        bodyEl.innerHTML = `
          <div class="panel-card" style="border-color:#F59E0B;background:#FFFBEB;">
            <h3>${pencilIcon('chart-bar')} 尚未开启永久统计分析库表</h3>
            <p style="font-size:13px;color:#78350F;line-height:1.6;">请在 Supabase Dashboard → <b>SQL Editor</b> 执行最新升级脚本 <code>supabase_upgrade_v47_realtime_analytics.sql</code>，即可启用「含今日实时订单的菜品/客流分析」。</p>
          </div>
        `;
      }
      return;
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) {
      const errMsg = (data && (data.error || data.message)) || `HTTP ${res.status}`;
      if (!silent) {
        bodyEl.innerHTML = `<div class="panel-card" style="color:#b91c1c;">加载统计失败：${escHtml(errMsg)}</div>`;
      } else {
        console.warn("[analytics] silent refresh failed:", errMsg);
      }
      return;
    }
    latestAnalyticsData = data;
    renderOrderAnalytics();
  } catch (e) {
    if (!silent) {
      bodyEl.innerHTML = `<div class="panel-card" style="color:#b91c1c;">网络异常，无法读取统计分析数据：${escHtml((e && e.message) || "请稍后重试")}</div>`;
    } else {
      console.warn("[analytics] silent refresh error:", e);
    }
  } finally {
    isLoadingOrderAnalytics = false;
  }
}

function renderWeekdayBarChart(weekdayStats) {
  const dayNames = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
  const list = Array.isArray(weekdayStats) && weekdayStats.length === 7
    ? weekdayStats
    : [1, 2, 3, 4, 5, 6, 7].map(d => ({ dow: d, days_count: 0, avg_revenue: 0, avg_orders: 0 }));

  const vals = list.map(x => Number(x.avg_revenue || 0));
  const maxVal = Math.max(100, ...vals);
  const nonZeroVals = vals.filter(v => v > 0);
  const peakVal = nonZeroVals.length ? Math.max(...nonZeroVals) : -1;
  const lowVal = nonZeroVals.length > 1 ? Math.min(...nonZeroVals) : -1;

  const W = 640, H = 228, padL = 48, padR = 16, padT = 26, padB = 46;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const step = chartW / 7;
  const barW = Math.min(44, step * 0.56);

  let gridSvg = "";
  [0, 0.25, 0.5, 0.75, 1].forEach(ratio => {
    const y = (padT + chartH * (1 - ratio)).toFixed(1);
    const labelVal = Math.round(maxVal * ratio);
    gridSvg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#F3EAE0" stroke-width="1"/>`;
    gridSvg += `<text x="${padL - 6}" y="${Number(y) + 4}" text-anchor="end" font-size="10.5" fill="#9A8470">${labelVal}</text>`;
  });

  let barsSvg = "";
  list.forEach((item, idx) => {
    const val = Number(item.avg_revenue || 0);
    const barH = maxVal > 0 ? Math.max(val > 0 ? 4 : 0, (val / maxVal) * chartH) : 0;
    const cx = padL + step * (idx + 0.5);
    const x = cx - barW / 2;
    const y = padT + chartH - barH;
    const isPeak = peakVal > 0 && val === peakVal;
    const isLow = lowVal > 0 && val === lowVal && !isPeak;
    const fill = isPeak ? "#C86D14" : (isLow ? "#94A3B8" : "#E99B4E");
    barsSvg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="6" fill="${fill}"/>`;
    if (val > 0) {
      barsSvg += `<text x="${cx.toFixed(1)}" y="${Math.max(14, y - 6).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="800" fill="${isPeak ? '#A6530A' : '#5C432D'}">${isPeak ? '🔥' : ''}${val}₽</text>`;
    }
    barsSvg += `<text x="${cx.toFixed(1)}" y="${padT + chartH + 17}" text-anchor="middle" font-size="12" font-weight="700" fill="#2C1E14">${dayNames[item.dow] || ""}</text>`;
    barsSvg += `<text x="${cx.toFixed(1)}" y="${padT + chartH + 33}" text-anchor="middle" font-size="10.5" fill="#786452">${Number(item.avg_orders || 0)}单/天</text>`;
  });

  return `
    <div class="chart-svg-wrap">
      <svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:640px;height:auto;display:block;margin:0 auto;">
        ${gridSvg}
        ${barsSvg}
      </svg>
    </div>
  `;
}

function renderHourlyWaveChart(hourlyStats) {
  const list = Array.isArray(hourlyStats) && hourlyStats.length > 0 ? hourlyStats : [];
  if (list.length === 0) {
    return `<p style="color:#64748b;font-size:13px;padding:12px 0;">暂无时段分布数据</p>`;
  }
  const isRev = analyticsHourMetric === "revenue";
  const vals = list.map(x => Number(isRev ? (x.avg_revenue || 0) : (x.avg_orders || 0)));
  const maxVal = Math.max(isRev ? 100 : 1, ...vals);
  const peakVal = Math.max(...vals);

  const W = 640, H = 220, padL = 44, padR = 16, padT = 26, padB = 34;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const n = list.length;

  let gridSvg = "";
  [0, 0.25, 0.5, 0.75, 1].forEach(ratio => {
    const y = (padT + chartH * (1 - ratio)).toFixed(1);
    const lbl = isRev ? Math.round(maxVal * ratio) : (maxVal * ratio).toFixed(1).replace(/\.0$/, "");
    gridSvg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#F3EAE0" stroke-width="1"/>`;
    gridSvg += `<text x="${padL - 6}" y="${Number(y) + 4}" text-anchor="end" font-size="10.5" fill="#9A8470">${lbl}</text>`;
  });

  const pts = list.map((item, idx) => {
    const x = n === 1 ? padL + chartW / 2 : padL + (chartW * idx) / (n - 1);
    const v = vals[idx];
    const y = padT + chartH - (v / maxVal) * chartH;
    return { x, y, v, hour: item.hour };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const areaPath = pts.length > 1
    ? `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(padT + chartH).toFixed(1)} L${pts[0].x.toFixed(1)},${(padT + chartH).toFixed(1)} Z`
    : "";

  let dotsAndLabels = "";
  pts.forEach((p, idx) => {
    const isPeak = peakVal > 0 && p.v === peakVal;
    dotsAndLabels += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isPeak ? 5 : 3.5}" fill="${isPeak ? '#DC2626' : '#C86D14'}" stroke="#fff" stroke-width="1.5"/>`;
    if (isPeak && p.v > 0) {
      dotsAndLabels += `<text x="${p.x.toFixed(1)}" y="${Math.max(14, p.y - 9).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="800" fill="#DC2626">🔥${p.v}${isRev ? '₽' : '单'}</text>`;
    }
    if (n <= 15 || idx % 2 === 0 || idx === n - 1) {
      dotsAndLabels += `<text x="${p.x.toFixed(1)}" y="${padT + chartH + 18}" text-anchor="middle" font-size="11" fill="#5C432D">${p.hour}时</text>`;
    }
  });

  return `
    <div class="chart-svg-wrap">
      <svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:640px;height:auto;display:block;margin:0 auto;">
        ${gridSvg}
        ${areaPath ? `<path d="${areaPath}" fill="rgba(200,109,20,0.14)"/>` : ""}
        ${pts.length > 1 ? `<path d="${linePath}" fill="none" stroke="#C86D14" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>` : ""}
        ${dotsAndLabels}
      </svg>
    </div>
  `;
}

function renderDishPieAndRankings(dishStats) {
  const rawDishes = Array.isArray(dishStats) ? dishStats : [];
  const excludedCount = rawDishes.filter(d => d.include_in_stats === false).length;
  const allDishes = rawDishes.filter(d => d.include_in_stats !== false);
  const getStatCatKey = (d) => String(d.category_zh || "").trim() || String(d.category_ru || "").trim() || "Другое";
  const catMap = new Map();
  allDishes.forEach(d => {
    const key = getStatCatKey(d);
    if (!catMap.has(key)) {
      const ru = String(d.category_ru || "").trim();
      const shortLabel = String(d.category_zh || "").trim() || key;
      catMap.set(key, {
        key,
        shortLabel,
        label: d.category_zh ? (ru && ru !== key ? `${d.category_zh} / ${ru}` : d.category_zh) : key,
        qty: 0
      });
    }
    catMap.get(key).qty += Number(d.qty || 0);
  });
  const categories = Array.from(catMap.values()).sort((a, b) => (b.qty - a.qty) || a.label.localeCompare(b.label, "zh-CN"));
  const allCatKeys = categories.map(c => c.key);
  analyticsAvailableCategoryKeys = allCatKeys;

  const selectedSet = getAnalyticsSelectedSet(allCatKeys);
  if (analyticsSelectedCategories !== null) {
    analyticsSelectedCategories = (allCatKeys.length > 0 && selectedSet.size === allCatKeys.length) ? null : selectedSet;
  }
  const totalCatCount = categories.length;
  const selectedCount = selectedSet.size;
  const isAllSelected = totalCatCount > 0 && selectedCount === totalCatCount;
  const singleSelectedKey = selectedCount === 1 ? Array.from(selectedSet)[0] : null;
  const scopedDishes = selectedCount === 0
    ? []
    : allDishes.filter(d => selectedSet.has(getStatCatKey(d)));

  let rawSlices = [];
  if (selectedCount === 0) {
    rawSlices = [];
  } else if (singleSelectedKey) {
    rawSlices = scopedDishes
      .filter(d => Number(d.qty || 0) > 0)
      .map(d => ({ label: d.name_zh || d.name_ru || "菜品", qty: Number(d.qty || 0), revenue: Number(d.revenue || 0) }))
      .sort((a, b) => b.qty - a.qty);
  } else {
    const catTotals = new Map();
    scopedDishes.forEach(d => {
      if (Number(d.qty || 0) <= 0) return;
      const key = getStatCatKey(d);
      const label = String(d.category_zh || "").trim() || key;
      if (!catTotals.has(key)) catTotals.set(key, { label, qty: 0, revenue: 0 });
      const row = catTotals.get(key);
      row.qty += Number(d.qty || 0);
      row.revenue += Number(d.revenue || 0);
    });
    rawSlices = Array.from(catTotals.values()).sort((a, b) => b.qty - a.qty);
  }

  const totalSoldQty = rawSlices.reduce((s, x) => s + x.qty, 0);
  let slices = rawSlices;
  if (rawSlices.length > 7) {
    const top6 = rawSlices.slice(0, 6);
    const rest = rawSlices.slice(6);
    top6.push({
      label: `其他 (${rest.length} 项)`,
      qty: rest.reduce((s, x) => s + x.qty, 0),
      revenue: rest.reduce((s, x) => s + x.revenue, 0)
    });
    slices = top6;
  }

  const palette = ["#C86D14", "#EA580C", "#F59E0B", "#16A34A", "#0EA5E9", "#8B5CF6", "#94A3B8"];
  const cx = 104, cy = 104, r = 86, innerR = 46;
  let pieSvg = "";
  if (selectedCount === 0) {
    pieSvg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#F3EAE0"/><circle cx="${cx}" cy="${cy}" r="${innerR}" fill="#fff"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="12" fill="#9A8470">未选系列</text>`;
  } else if (totalSoldQty <= 0 || slices.length === 0) {
    pieSvg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#F3EAE0"/><circle cx="${cx}" cy="${cy}" r="${innerR}" fill="#fff"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="12" fill="#9A8470">暂无销量</text>`;
  } else if (slices.length === 1) {
    pieSvg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${palette[0]}"/><circle cx="${cx}" cy="${cy}" r="${innerR}" fill="#fff"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="13" font-weight="800" fill="#2C1E14">${totalSoldQty}份</text>`;
  } else {
    let angle = -Math.PI / 2;
    slices.forEach((sl, idx) => {
      const frac = sl.qty / totalSoldQty;
      const nextAngle = angle + frac * Math.PI * 2;
      const largeArc = frac > 0.5 ? 1 : 0;
      const x1 = cx + r * Math.cos(angle);
      const y1 = cy + r * Math.sin(angle);
      const x2 = cx + r * Math.cos(nextAngle);
      const y2 = cy + r * Math.sin(nextAngle);
      const ix1 = cx + innerR * Math.cos(nextAngle);
      const iy1 = cy + innerR * Math.sin(nextAngle);
      const ix2 = cx + innerR * Math.cos(angle);
      const iy2 = cy + innerR * Math.sin(angle);
      const d = `M${x1.toFixed(2)},${y1.toFixed(2)} A${r},${r} 0 ${largeArc},1 ${x2.toFixed(2)},${y2.toFixed(2)} L${ix1.toFixed(2)},${iy1.toFixed(2)} A${innerR},${innerR} 0 ${largeArc},0 ${ix2.toFixed(2)},${iy2.toFixed(2)} Z`;
      pieSvg += `<path d="${d}" fill="${palette[idx % palette.length]}" stroke="#fff" stroke-width="1.5"/>`;
      angle = nextAngle;
    });
    pieSvg += `<text x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="11" fill="#786452">总销量</text>`;
    pieSvg += `<text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="14" font-weight="800" fill="#2C1E14">${totalSoldQty} 份</text>`;
  }

  const legendHtml = slices.length > 0
    ? slices.map((sl, idx) => {
        const pct = totalSoldQty > 0 ? ((sl.qty / totalSoldQty) * 100).toFixed(1) : "0.0";
        return `
          <div class="pie-legend-row">
            <div style="display:flex;align-items:center;gap:7px;min-width:0;">
              <span class="pie-dot" style="background:${palette[idx % palette.length]};"></span>
              <span style="font-weight:700;color:#2C1E14;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(sl.label)}</span>
            </div>
            <div style="white-space:nowrap;font-weight:700;color:#5C432D;">${sl.qty}份 (${pct}%) · ${Math.round(sl.revenue)}₽</div>
          </div>
        `;
      }).join("")
    : `<div style="color:#64748b;font-size:13px;">${selectedCount === 0 ? "请在右上角勾选至少一个菜品系列" : "所选条件下暂无已售菜品"}</div>`;

  const top5 = scopedDishes.filter(d => Number(d.qty || 0) > 0).sort((a, b) => (b.qty - a.qty) || (b.revenue - a.revenue)).slice(0, 5);
  const bottom5 = scopedDishes.filter(d => d.available).sort((a, b) => (a.qty - b.qty) || (a.revenue - b.revenue)).slice(0, 5);

  const renderRankRows = (arr, emptyMsg) => {
    if (!arr || arr.length === 0) return `<tr><td colspan="3" style="color:#64748b;text-align:center;">${emptyMsg}</td></tr>`;
    return arr.map((d, i) => `
      <tr>
        <td><b>${i + 1}. ${escHtml(d.name_zh || d.name_ru)}</b><div style="font-size:11px;color:#786452;">${escHtml(d.category_zh || d.category_ru || "")}</div></td>
        <td><b>${Number(d.qty || 0)} 份</b></td>
        <td style="color:#C86D14;font-weight:700;">${Math.round(Number(d.revenue || 0))} ₽</td>
      </tr>
    `).join("");
  };

  let triggerLabel = "全部菜品（按系列汇总）";
  if (totalCatCount === 0) {
    triggerLabel = "暂无可选系列";
  } else if (isAllSelected) {
    triggerLabel = `全部系列（已选 ${totalCatCount}/${totalCatCount}）`;
  } else if (selectedCount === 0) {
    triggerLabel = `未选择系列（0/${totalCatCount}）`;
  } else if (selectedCount === 1) {
    const singleObj = catMap.get(singleSelectedKey);
    triggerLabel = `已选：${singleObj ? singleObj.shortLabel : singleSelectedKey}`;
  } else if (selectedCount <= 2) {
    const names = categories.filter(c => selectedSet.has(c.key)).map(c => c.shortLabel);
    triggerLabel = `已选：${names.join("、")}`;
  } else {
    triggerLabel = `已选 ${selectedCount}/${totalCatCount} 个系列`;
  }

  const chevronSvg = `<svg class="ui-ico sm analytics-cat-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
  const dropdownItemsHtml = categories.length > 0
    ? categories.map(c => {
        const checked = selectedSet.has(c.key);
        return `
          <label class="analytics-cat-item${checked ? " is-checked" : ""}">
            <input type="checkbox" data-cat-key="${escHtml(c.key)}" ${checked ? "checked" : ""} onchange="toggleAnalyticsCategoryItem(this.dataset.catKey, this.checked)" />
            <span class="analytics-cat-item-name">${escHtml(c.label)}</span>
            <span class="analytics-cat-item-qty">${c.qty}份</span>
          </label>
        `;
      }).join("")
    : `<div style="padding:12px;text-align:center;color:#9A8470;font-size:12.5px;">暂无可选系列</div>`;

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px;">
      <div>
        <h3 style="margin:0;">${pencilIcon('pie-chart')} 菜品系列售卖占比与红黑榜</h3>
        ${excludedCount > 0 ? `<div style="font-size:12px;color:#786452;margin-top:3px;">已按后台设置排除 <b>${excludedCount}</b> 道不参与菜品统计的项目 <button type="button" class="btn btn-gray" style="padding:2px 8px;font-size:11px;margin-left:4px;" onclick="switchTab('menu')">去菜单调整 ›</button></div>` : `<div style="font-size:12px;color:#786452;margin-top:3px;">可在「菜单管理」按单品或整系列排除米饭/饮料等不参与排行</div>`}
      </div>
      <div id="analyticsCatDropdownWrap" class="analytics-cat-dropdown${analyticsCatDropdownOpen ? " open" : ""}">
        <button type="button" class="analytics-cat-trigger" aria-haspopup="true" aria-expanded="${analyticsCatDropdownOpen ? "true" : "false"}" onclick="toggleAnalyticsCatDropdown(event)">
          <span class="analytics-cat-trigger-text">${escHtml(triggerLabel)}</span>
          ${chevronSvg}
        </button>
        <div class="analytics-cat-menu" onclick="event.stopPropagation()">
          <div class="analytics-cat-menu-head">
            <span>已选 <b>${selectedCount}</b> / ${totalCatCount} 项</span>
            <div class="analytics-cat-menu-actions">
              <button type="button" class="analytics-cat-action-btn" onclick="selectAllAnalyticsCategories(true)">全选</button>
              <button type="button" class="analytics-cat-action-btn" onclick="selectAllAnalyticsCategories(false)">清空</button>
            </div>
          </div>
          <div id="analyticsCatMenuList" class="analytics-cat-list">
            ${dropdownItemsHtml}
          </div>
          <div class="analytics-cat-menu-foot">${selectedCount === 1 ? "当前仅选 1 个系列，饼图已展开该系列内单品占比" : "支持多选勾选；仅勾选 1 个系列时自动展开单品占比"}</div>
        </div>
      </div>
    </div>
    <div class="pie-layout">
      <svg viewBox="0 0 208 208" width="196" height="196" style="flex-shrink:0;">${pieSvg}</svg>
      <div class="pie-legend">${legendHtml}</div>
    </div>
    <div class="rank-tables-grid">
      <div class="rank-box">
        <div class="rank-box-title">${pencilIcon('flame', true)} 热门前五名（销量最高）</div>
        <table class="stats-table" style="box-shadow:none;border-radius:0;">
          <thead><tr><th>菜品</th><th>销量</th><th>销售额</th></tr></thead>
          <tbody>${renderRankRows(top5, selectedCount === 0 ? "请先在右上角勾选菜品系列" : "暂无热销记录")}</tbody>
        </table>
      </div>
      <div class="rank-box">
        <div class="rank-box-title cold">${pencilIcon('snowflake', true)} 销量最少前五名（仅在售菜品）</div>
        <table class="stats-table" style="box-shadow:none;border-radius:0;">
          <thead><tr><th>菜品</th><th>销量</th><th>销售额</th></tr></thead>
          <tbody>${renderRankRows(bottom5, selectedCount === 0 ? "请先在右上角勾选菜品系列" : "暂无在售菜品")}</tbody>
        </table>
      </div>
    </div>
  `;
}

function renderOrderAnalytics() {
  const bodyEl = document.getElementById("analyticsBody");
  if (!bodyEl || !latestAnalyticsData) return;
  const s = latestAnalyticsData.summary || {};
  const m = latestAnalyticsData.mode_stats || {};
  const dinein = Number(m.dinein || 0);
  const takeaway = Number(m.takeaway || 0);
  const courier = Number(m.courier || 0);
  const modeSum = Math.max(0, dinein + takeaway + courier);
  const pct = (v) => (modeSum > 0 ? ((v / modeSum) * 100).toFixed(1) : "0.0");

  const closedDays = Number(s.closed_days || 0);
  const includesToday = s.includes_today === true;
  const avgDailyOrders = closedDays > 0 ? (Number(s.total_orders || 0) / closedDays).toFixed(1) : "0.0";
  const canProfit = typeof hasPerm === "function" ? hasPerm("accounting_view_profit") : true;
  const emptyDayNote = closedDays === 0
    ? `<div style="margin-top:8px;font-size:12px;color:#B45309;font-weight:600;">${pencilIcon('lightbulb', true)} 说明：当前统计周期内暂无有效订单，产生新订单后将随时实时更新${includesToday ? "" : "（如刚升级前端，请先在 Supabase SQL Editor 执行 v47 脚本以纳入今日实时数据）"}。</div>`
    : includesToday
      ? `<div style="margin-top:6px;font-size:12px;color:#786452;">统计周期：${escHtml(s.start_date || "-")} ~ ${escHtml(s.end_date || "-")}（共 ${closedDays} 天，<b>已含今日实时订单</b>，随时更新；已排除取消单与测试单）</div>`
      : `<div style="margin-top:6px;font-size:12px;color:#B45309;">统计周期：${escHtml(s.start_date || "-")} ~ ${escHtml(s.end_date || "-")}（共 ${closedDays} 天；当前数据库尚未执行 <code>supabase_upgrade_v47_realtime_analytics.sql</code>，执行后即可随时纳入今日实时订单）</div>`;

  bodyEl.innerHTML = `
    ${canProfit ? `
      <div class="panel-card" style="background:#FFFBF4;border:1.5px solid #E5C9A8;padding:10px 14px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <div style="font-size:12.5px;color:#5C432D;">
          ${pencilIcon('chart-bar', true)} <b>日均营业额（周一~周日）、客单价深度分析、各项支出占营收比与净利润率</b>已统一整合至「收支与利润 → 经营利润总表」，本页聚焦前厅时段客流与菜品表现（实时更新）。
        </div>
        <button type="button" class="btn btn-amber" style="padding:5px 11px;font-size:12px;" onclick="currentFinanceSubTab='profit';switchTab('finance')">前往经营利润总表 ›</button>
      </div>
    ` : ""}

    <div class="analytics-kpi-grid">
      <div class="analytics-kpi">
        <div class="analytics-kpi-lbl">${includesToday ? "统计营业天数（含今日实时）" : "统计营业天数"}</div>
        <div class="analytics-kpi-val">${closedDays} 天</div>
      </div>
      <div class="analytics-kpi">
        <div class="analytics-kpi-lbl">区间总有效单数</div>
        <div class="analytics-kpi-val">${Number(s.total_orders || 0)} 单</div>
      </div>
      <div class="analytics-kpi">
        <div class="analytics-kpi-lbl">日均订单量</div>
        <div class="analytics-kpi-val" style="color:#C86D14;">${avgDailyOrders} 单/天</div>
      </div>
    </div>

    <div class="panel-card">
      <h3>${pencilIcon('utensils')} 堂食 / 打包 / Yandex 速递 营业额占比</h3>
      ${emptyDayNote}
      <div class="mode-split-bar">
        ${modeSum > 0 ? `
          <div style="width:${pct(dinein)}%;background:#C86D14;"></div>
          <div style="width:${pct(takeaway)}%;background:#F59E0B;"></div>
          <div style="width:${pct(courier)}%;background:#0EA5E9;"></div>
        ` : `<div style="width:100%;background:#E5E7EB;"></div>`}
      </div>
      <div class="mode-legend">
        <span><span class="pie-dot" style="background:#C86D14;"></span> 堂食：<b>${Math.round(dinein)} ₽</b> (${pct(dinein)}%)</span>
        <span><span class="pie-dot" style="background:#F59E0B;"></span> 打包自提：<b>${Math.round(takeaway)} ₽</b> (${pct(takeaway)}%)</span>
        <span><span class="pie-dot" style="background:#0EA5E9;"></span> Yandex 速递：<b>${Math.round(courier)} ₽</b> (${pct(courier)}%)</span>
      </div>
    </div>

    <div class="panel-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
        <h3 style="margin:0;">${pencilIcon('trending-up')} 一日波峰波谷（莫斯科时间 MSK）</h3>
        <div class="filter-pills" style="margin-bottom:0;">
          <button type="button" class="pill-btn ${analyticsHourMetric === 'orders' ? 'active' : ''}" onclick="setAnalyticsHourMetric('orders')">按日均单量</button>
          <button type="button" class="pill-btn ${analyticsHourMetric === 'revenue' ? 'active' : ''}" onclick="setAnalyticsHourMetric('revenue')">按日均营业额</button>
        </div>
      </div>
      ${renderHourlyWaveChart(latestAnalyticsData.hourly_stats)}
    </div>

    <div class="panel-card">
      ${renderDishPieAndRankings(latestAnalyticsData.dish_stats)}
    </div>
  `;
}
