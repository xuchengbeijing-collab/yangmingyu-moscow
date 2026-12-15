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
let latestTodayOrders = [];
let latestHistoryOrders = [];
let todayOrderSearchQuery = "";
let historyOrderSearchQuery = "";
let editingOrderId = null;
let editingOrderSnapshot = null;
const latestOrdersById = new Map();
const expandedHistoryDates = new Set();
const knownListenerMatchIds = new Set();
let lastOrdersProbeSig = "";
let lastArchiveRunDate = "";

function isOrderMemberPaid(o) {
  if (!o) return false;
  return /(会员卡|会员余额|会员扣|member)/i.test(String(o.payment_method || ""));
}

// 与 SQL public._calc_order_actual_gmv_rub / _calc_order_actual_cash_revenue_rub 保持严格一致：
// 未取消且已收款（is_paid === true）才计入；优先按实收卢布 paid_amount_rub（线上立减/手改）或 实收人民币×汇率 折算；
// 纯会员卡余额支付计 0（现金流），组合支付扣减会员卡部分（不误用组合支付中的人民币腿替代全单）
function calcOrderActualGmvRub(o) {
  if (!o) return 0;
  if (String(o.status || "new") === "cancelled") return 0;
  if (o.is_paid !== true) return 0;
  const total = Math.max(0, Number(o.total_price || 0));
  if (!Number.isFinite(total) || total <= 0) return 0;
  const pm = String(o.payment_method || "").trim().toLowerCase();
  if (pm.includes("组合支付") || pm.includes("会员卡") || pm.includes("会员余额") || pm.includes("会员扣") || pm === "member") {
    return Math.round(total * 100) / 100;
  }
  const paidRub = Number(o.paid_amount_rub || 0);
  if (Number.isFinite(paidRub) && paidRub > 0) {
    return Math.round(paidRub * 100) / 100;
  }
  const paidCny = Number(o.paid_amount_cny || 0);
  const effFx = Number(o.fx_rate || 0) > 0 ? Number(o.fx_rate) : Number(o.pay_promo_fx_rate || 0);
  if (Number.isFinite(paidCny) && paidCny > 0 && Number.isFinite(effFx) && effFx > 0) {
    return Math.round(paidCny * effFx * 100) / 100;
  }
  return Math.round(total * 100) / 100;
}

function calcOrderCashRevenueRub(o) {
  if (!o) return 0;
  if (String(o.status || "new") === "cancelled") return 0;
  if (o.is_paid !== true) return 0;
  const total = Math.max(0, Number(o.total_price || 0));
  if (!Number.isFinite(total) || total <= 0) return 0;
  const pm = String(o.payment_method || "").trim().toLowerCase();
  if (pm.includes("组合支付")) {
    const m = pm.match(/(?:会员卡余额|会员余额|会员卡支付|会员卡|会员扣)\s*([0-9]+(?:\.[0-9]+)?)/);
    if (m) {
      const memAmt = Math.min(total, Number(m[1]) || 0);
      return Math.round(Math.max(0, total - memAmt) * 100) / 100;
    }
    return Math.round(total * 100) / 100;
  }
  if (pm.includes("会员卡") || pm.includes("会员余额") || pm.includes("会员扣") || pm === "member") {
    return 0;
  }
  const paidRub = Number(o.paid_amount_rub || 0);
  if (Number.isFinite(paidRub) && paidRub > 0) {
    return Math.round(paidRub * 100) / 100;
  }
  const paidCny = Number(o.paid_amount_cny || 0);
  const effFx = Number(o.fx_rate || 0) > 0 ? Number(o.fx_rate) : Number(o.pay_promo_fx_rate || 0);
  if (Number.isFinite(paidCny) && paidCny > 0 && Number.isFinite(effFx) && effFx > 0) {
    return Math.round(paidCny * effFx * 100) / 100;
  }
  return Math.round(total * 100) / 100;
}

function calcOrderMemberDeductRub(o) {
  if (!o) return 0;
  if (String(o.status || "new") === "cancelled") return 0;
  if (o.is_paid !== true) return 0;
  const total = Math.max(0, Number(o.total_price || 0));
  if (!Number.isFinite(total) || total <= 0) return 0;
  const pm = String(o.payment_method || "").trim().toLowerCase();
  if (pm.includes("组合支付")) {
    const m = pm.match(/(?:会员卡余额|会员余额|会员卡支付|会员卡|会员扣)\s*([0-9]+(?:\.[0-9]+)?)/);
    return m ? Math.round(Math.min(total, Number(m[1]) || 0) * 100) / 100 : 0;
  }
  if (pm.includes("会员卡") || pm.includes("会员余额") || pm.includes("会员扣") || pm === "member") {
    return Math.round(total * 100) / 100;
  }
  return 0;
}

function getOrderDiningMode(o) {
  if (!o) return "dinein";
  if (o.dining_mode === "dinein" || o.dining_mode === "takeaway" || o.dining_mode === "courier") {
    return o.dining_mode;
  }
  if (o.table_num === "速递") return "courier";
  if (o.table_num === "打包") return "takeaway";
  return "dinein";
}

function buildOrderSearchHaystack(o) {
  if (!o) return "";
  const mode = getOrderDiningMode(o);
  const modeKeywords = mode === "courier"
    ? "速递 外卖 快递 courier yandex"
    : (mode === "takeaway" ? "打包 自提 takeaway" : "堂食 dinein");
  const statusKeywords = o.status === "done"
    ? "已完成 完成 done"
    : (o.status === "cancelled" ? "已取消 取消 作废 cancelled" : "待处理 新订单 未完成 new");
  const paidKeywords = o.is_paid ? "已收款 已付款 已支付 paid" : "未收款 未付款 待收款 unpaid";
  const srcKeywords = isPosOrderRecord(o) ? "pos 前台 收银" : "online 线上 扫码";
  const rawPay = String(o.payment_method || "");
  let payAliases = "";
  if (/微信|wechat/i.test(rawPay)) payAliases += " 微信 wechat 人民币 rmb cny";
  if (/支付宝|alipay/i.test(rawPay)) payAliases += " 支付宝 alipay 人民币 rmb cny";
  if (/现金|cash/i.test(rawPay)) payAliases += " 现金 cash 卢布 rub";
  if (/刷卡|银行卡|card/i.test(rawPay)) payAliases += " 刷卡 银行卡 card 卢布 rub";
  if (/转账|sbp|сбп/i.test(rawPay)) payAliases += " 转账 sbp 扫码 卢布 rub";
  if (/会员|member/i.test(rawPay)) payAliases += " 会员 会员卡 余额 member";

  const itemsText = Array.isArray(o.items)
    ? o.items.map(i => `${i.name_zh || ""} ${i.name || ""} ${i.spice || ""}`).join(" ")
    : "";
  const dateText = o.created_at ? toDateStr(new Date(o.created_at)) : "";
  return [
    o.id,
    `#${o.id}`,
    o.order_no,
    o.table_num,
    modeKeywords,
    statusKeywords,
    paidKeywords,
    srcKeywords,
    rawPay,
    o.pay_currency,
    payAliases,
    o.total_price,
    o.paid_amount_rub,
    o.paid_amount_cny,
    o.nickname,
    o.customer_phone,
    o.spice,
    o.arrival_time,
    o.note,
    (typeof adminLotteryEnabled !== "undefined" && adminLotteryEnabled) ? o.claim_pin : "",
    o.coupon_code,
    (typeof adminLotteryEnabled !== "undefined" && adminLotteryEnabled) ? o.lottery_code : "",
    (typeof adminLotteryEnabled !== "undefined" && adminLotteryEnabled) ? o.lottery_prize : "",
    dateText,
    itemsText
  ].filter(v => v !== null && v !== undefined && v !== "").join(" ").toLowerCase();
}

function matchesOrderSearch(o, rawQuery) {
  const q = String(rawQuery || "").trim().toLowerCase();
  if (!q) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  const hay = buildOrderSearchHaystack(o);
  return tokens.every(tk => hay.includes(tk));
}

function onTodayOrderSearchInput(val) {
  todayOrderSearchQuery = String(val || "");
  renderTodayOrdersList();
}

function clearTodayOrderSearch() {
  todayOrderSearchQuery = "";
  const input = document.getElementById("todayOrderSearchInput");
  if (input) {
    input.value = "";
    input.focus();
  }
  renderTodayOrdersList();
}

function onHistoryOrderSearchInput(val) {
  historyOrderSearchQuery = String(val || "");
  renderHistoryOrdersByDay();
}

function clearHistoryOrderSearch() {
  historyOrderSearchQuery = "";
  const input = document.getElementById("historyOrderSearchInput");
  if (input) {
    input.value = "";
    input.focus();
  }
  renderHistoryOrdersByDay();
}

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
    let res = await authFetch(`${SUPABASE_URL}/orders?select=id,created_at,total_price,paid_amount_rub,paid_amount_cny,fx_rate,pay_promo_fx_rate,status,is_paid,payment_method,note,is_test&order=id.desc&limit=1000`, { headers: HEADERS });
    if (res.status === 400) {
      res = await authFetch(`${SUPABASE_URL}/orders?select=id,created_at,total_price,status,is_paid,payment_method,note,is_test&order=id.desc&limit=1000`, { headers: HEADERS });
    }
    if (!res.ok) return;
    const orders = await res.json();
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 30);
    const cutoffStr = toDateStr(cutoff);

    const dayMap = {};
    const idsToDelete = [];

    orders.forEach(o => {
      const dStr = toDateStr(new Date(o.created_at));
      if (o.status !== "cancelled" && o.is_paid === true && !isDebugOrderRecord(o)) {
        if (!dayMap[dStr]) dayMap[dStr] = { order_count: 0, total_amount: 0, cash_total_amount: 0 };
        dayMap[dStr].order_count += 1;
        dayMap[dStr].total_amount += calcOrderActualGmvRub(o);
        dayMap[dStr].cash_total_amount += calcOrderCashRevenueRub(o);
      }
      if (dStr < cutoffStr) {
        idsToDelete.push(o.id);
      }
    });

    const rows = Object.entries(dayMap).map(([stat_date, val]) => ({
      stat_date,
      order_count: val.order_count,
      total_amount: val.total_amount,
      cash_total_amount: Math.round(val.cash_total_amount * 100) / 100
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

function renderOrderCard(o, options = {}) {
  const isTodayOrder = Boolean(options && options.isToday);
  const canOwnerEditToday = isTodayOrder && typeof isOwner === "function" && isOwner();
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
  const isLotteryOn = typeof adminLotteryEnabled !== "undefined" && Boolean(adminLotteryEnabled);
  const canLottery = isLotteryOn && (adminLotteryMinAmount <= 0 || Number(o.total_price || 0) >= adminLotteryMinAmount);
  const proofUrl = safeHttpUrl(o.payment_proof_url);
  const trackUrl = safeHttpUrl(o.courier_track_url);
  let lotteryBadge = "";
  if (isLotteryOn) {
    if (o.lottery_status === "won") {
      lotteryBadge = `<span class="tag badge-won">${pencilIcon('gift', true)} 已中奖：${escHtml(o.lottery_prize || '')} · 编码 ${escHtml(o.lottery_code || '')}</span>`;
    } else if (o.lottery_status === "lost") {
      lotteryBadge = `<span class="tag badge-muted">${pencilIcon('gift', true)} 已抽奖：未中奖</span>`;
    } else if (o.is_paid && o.status !== "cancelled" && canLottery) {
      lotteryBadge = `<span class="tag badge-wait">${pencilIcon('gift', true)} 已解锁待抽奖</span>`;
    } else if (adminLotteryMinAmount > 0 && o.status !== "cancelled" && !canLottery) {
      lotteryBadge = `<span class="tag badge-muted">未满 ${adminLotteryMinAmount}₽ 抽奖门槛</span>`;
    }
  }

  const fmtShortAmt = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : "";
  };
  const rawPayMethod = String(o.payment_method || "").trim();
  const isSplitPay = /组合支付/.test(rawPayMethod);
  const totalRubNum = Number(o.total_price || 0);
  const paidRubNum = Number(o.paid_amount_rub || 0);
  const paidCnyNum = Number(o.paid_amount_cny || 0);
  const fxRateNum = Number(o.fx_rate || 0) > 0 ? Number(o.fx_rate) : Number(o.pay_promo_fx_rate || 0);
  const isPureCnyOrder = (
    String(o.pay_currency || "").toUpperCase() === "CNY" ||
    /^(微信|支付宝)$/i.test(rawPayMethod)
  ) && !isSplitPay && paidCnyNum > 0;
  const actualRubEquiv = isPureCnyOrder
    ? (paidRubNum > 0 ? paidRubNum : (fxRateNum > 0 ? Math.round(paidCnyNum * fxRateNum * 100) / 100 : totalRubNum))
    : (paidRubNum > 0 ? paidRubNum : totalRubNum);
  const hasRubActualDiff = !isPureCnyOrder && !isSplitPay && !isOrderMemberPaid(o) && paidRubNum > 0 && Math.abs(paidRubNum - totalRubNum) >= 0.01;
  const rubSavedDiff = hasRubActualDiff ? Math.round((totalRubNum - paidRubNum) * 100) / 100 : 0;

  let orderHeadPriceHtml = `<span>${o.total_price} ₽</span>`;
  if (isPureCnyOrder) {
    orderHeadPriceHtml = `<span style="color:#047857;">¥ ${paidCnyNum.toFixed(2)}</span>`;
  } else if (hasRubActualDiff) {
    orderHeadPriceHtml = `<span style="color:#047857;">${fmtShortAmt(paidRubNum)} ₽</span><span style="font-size:12px;color:#94A3B8;text-decoration:line-through;font-weight:600;margin-left:5px;">${o.total_price} ₽</span>`;
  }

  let payCurrencyBadge = "";
  if (isPureCnyOrder) {
    const equivPart = fxRateNum > 0 ? `折合 ${fmtShortAmt(actualRubEquiv)}₽ · 汇率 1¥=${fxRateNum}₽，` : "";
    payCurrencyBadge = `<span class="tag" style="background:#ECFDF5;color:#047857;border:1px solid #A7F3D0;">${escHtml(rawPayMethod || "人民币")} · ${equivPart}原价 ${o.total_price}₽</span>`;
  } else if (hasRubActualDiff) {
    const diffLabel = rubSavedDiff > 0 ? `立减 ${fmtShortAmt(rubSavedDiff)}₽` : `调整 ${fmtShortAmt(Math.abs(rubSavedDiff))}₽`;
    payCurrencyBadge = `<span class="tag" style="background:#ECFDF5;color:#047857;border:1px solid #A7F3D0;">${escHtml(rawPayMethod || "卢布实收")} · 实收 ${fmtShortAmt(paidRubNum)}₽（${diffLabel}，原价 ${o.total_price}₽）</span>`;
  } else if (rawPayMethod) {
    payCurrencyBadge = `<span class="tag" style="background:#F8FAFC;color:#334155;border:1px solid #E2E8F0;">支付：${escHtml(rawPayMethod)}</span>`;
  }

  const promoCnyNum = Math.max(0, Number(o.pay_promo_cny || 0));
  const payableCnyNum = Number(o.pay_payable_cny || 0);
  const promoRubNum = Math.max(0, Number(o.pay_promo_rub || 0));
  const payableRubNum = Number(o.pay_payable_rub || 0);
  const promoParts = [];
  if (promoCnyNum > 0 && payableCnyNum > 0) {
    promoParts.push(`人民币 ¥${fmtShortAmt(payableCnyNum)}(减¥${fmtShortAmt(promoCnyNum)})`);
  }
  if (promoRubNum > 0 && payableRubNum > 0) {
    promoParts.push(`俄卡 ${fmtShortAmt(payableRubNum)}₽(减${fmtShortAmt(promoRubNum)}₽)`);
  }
  const onlinePromoBadge = (!isPosOrderRecord(o) && !o.is_paid && promoParts.length > 0)
    ? `<span class="tag tag-online-promo">${pencilIcon('ticket', true)} 线上立减应付：${escHtml(promoParts.join(" / "))}</span>`
    : "";

  const listenerSt = String(o.pay_match_status || "").trim();
  const listenerSum = String(o.pay_matched_summary || "").trim();
  let listenerMatchBoxHtml = "";
  if (listenerSt === "matched") {
    const subHint = o.is_paid
      ? "已完成收款确认"
      : "半自动模式：请点击下方「确认收款」正式入账并出餐";
    listenerMatchBoxHtml = `
      <div class="listener-match-box matched">
        <div class="listener-match-head">${pencilIcon('check-circle', true)} <span>收款机已实收核验通过</span></div>
        <div class="listener-match-body">${escHtml(listenerSum || `${o.pay_matched_channel || "收款机"}实收核验通过`)} · <span class="listener-match-sub">${subHint}</span></div>
      </div>
    `;
  } else if (listenerSt === "ambiguous") {
    listenerMatchBoxHtml = `
      <div class="listener-match-box ambiguous">
        <div class="listener-match-head">${pencilIcon('alert', true)} <span>收款机收到同金额入账（命中多单）</span></div>
        <div class="listener-match-body">${escHtml(listenerSum || "存在多笔同金额未付订单，请人工核对后确认收款")}</div>
      </div>
    `;
  }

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
        ${o.diners_count !== null && o.diners_count !== undefined ? `<span class="tag" style="background:#F0FDFA;color:#0F766E;border:1px solid #99F6E4;">就餐：${Number(o.diners_count) === 0 ? "0人(加单)" : `${Number(o.diners_count)}人`}</span>` : ""}
        ${payCurrencyBadge}
        ${onlinePromoBadge}
        ${isDebugOrd ? `<span class="tag" style="background:#EDE9FE;color:#6D28D9;border:1px solid #C4B5FD;">${pencilIcon('shield', true)} ${typeof isAdminDebugMode === "function" && isAdminDebugMode() ? "调试单（调试视图已计入）" : "调试单（正式模式不计营业额）"}</span>` : ""}
        ${o.nickname ? `<span class="tag">昵称：${escHtml(o.nickname)}</span>` : ""}
        ${customerPhone ? `<a href="tel:${customerTelHref}" class="tag" style="background:#dcfce7;color:#15803d;text-decoration:none;">${pencilIcon('phone', true)} ${escHtml(customerPhone)}</a>` : ""}
        ${o.spice ? `<span class="tag">口味：${escHtml(o.spice)}</span>` : ""}
        ${isLotteryOn && o.claim_pin ? `<span class="tag" style="background:#eff6ff;color:#1d4ed8;">${pencilIcon('key', true)} 口令：${escHtml(o.claim_pin)}</span>` : ""}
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
      ${listenerMatchBoxHtml}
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
        ${canOwnerEditToday ? `
          <button type="button" class="btn btn-edit-order" onclick="openEditOrderModal(${o.id})">${pencilIcon('edit', true)} 编辑订单</button>
        ` : ""}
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
    `${r.id}:${r.status || ""}:${r.is_paid ? 1 : 0}:${r.dining_mode || ""}:${r.table_num || ""}:${r.payment_method || ""}:${r.pay_currency || ""}:${r.paid_amount_rub || ""}:${r.paid_amount_cny || ""}:${r.payment_proof_url ? 1 : 0}:${r.proof_ai_status || ""}:${r.pay_match_status || ""}:${r.pay_matched_log_id || ""}:${r.courier_arriving_at || ""}`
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
        let probeRes = await authFetch(
          `${SUPABASE_URL}/orders?select=id,status,is_paid,dining_mode,table_num,payment_method,pay_currency,paid_amount_rub,paid_amount_cny,payment_proof_url,proof_ai_status,pay_match_status,pay_matched_log_id,courier_arriving_at&order=id.desc&limit=30`,
          { headers: HEADERS }
        );
        if (probeRes.status === 400) {
          probeRes = await authFetch(
            `${SUPABASE_URL}/orders?select=id,status,is_paid,dining_mode,table_num,payment_method,pay_currency,paid_amount_cny,payment_proof_url,proof_ai_status,pay_match_status,pay_matched_log_id,courier_arriving_at&order=id.desc&limit=30`,
            { headers: HEADERS }
          );
        }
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
        if (o.pay_match_status === "matched") knownListenerMatchIds.add(o.id);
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
        if (o.pay_match_status === "matched" && !o.is_paid && !knownListenerMatchIds.has(o.id)) {
          knownListenerMatchIds.add(o.id);
          if (!alertedNewOrder) {
            triggerCustomOrderUpdateAlert(
              "收款机已核验到账，请在后台确认收款",
              `收款机已实收 #${o.order_no || o.id}`,
              o.pay_matched_summary || "实收金额精准命中，请一键确认收款"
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
    let todayMemberSum = 0;
    let todayCount = 0;
    let todayUnpaidCount = 0;
    let todayUnpaidSum = 0;
    let todayDebugCount = 0;
    let todayRecordedOrders = 0;
    let todayRecordedDiners = 0;
    let todayRecordedAddonOrders = 0;
    let todayRecordedGmv = 0;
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
          if (o.is_paid === true) {
            todaySum += calcOrderCashRevenueRub(o);
            todayMemberSum += calcOrderMemberDeductRub(o);
            todayCount += 1;
            if (isDebugOrd) todayDebugCount += 1;
            const dcRaw = o.diners_count;
            if (dcRaw !== null && dcRaw !== undefined && dcRaw !== "" && Number.isFinite(Number(dcRaw))) {
              const dc = Math.max(0, Math.min(50, Math.floor(Number(dcRaw))));
              todayRecordedOrders += 1;
              todayRecordedGmv += calcOrderActualGmvRub(o);
              if (dc === 0) {
                todayRecordedAddonOrders += 1;
              } else {
                todayRecordedDiners += dc;
              }
            }
          } else {
            todayUnpaidCount += 1;
            todayUnpaidSum += Number(o.total_price || 0);
          }
        }
      } else {
        historyOrders.push(o);
      }
    });

    todaySum = Math.round(todaySum * 100) / 100;
    todayMemberSum = Math.round(todayMemberSum * 100) / 100;
    todayUnpaidSum = Math.round(todayUnpaidSum * 100) / 100;
    todayRecordedGmv = Math.round(todayRecordedGmv * 100) / 100;

    const amtLbl = document.getElementById("todayTotalAmountLabel");
    const cntLbl = document.getElementById("todayOrderCountLabel");
    const amtBreakdown = document.getElementById("todayAmountBreakdown");
    const cntBreakdown = document.getElementById("todayOrderCountBreakdown");
    const dinersLbl = document.getElementById("todayDinersLabel");
    const dinersVal = document.getElementById("todayDinersPerCapita");
    const dinersBreakdown = document.getElementById("todayDinersBreakdown");
    if (amtLbl) {
      amtLbl.innerHTML = dbgOn
        ? `今日实收营业额（已收款·不含会员扣卡） <span class="debug-inline-badge">调试视图${todayDebugCount > 0 ? ` · 含${todayDebugCount}单` : ""}</span>`
        : "今日实收营业额（已收款·不含会员扣卡）";
    }
    if (cntLbl) {
      cntLbl.innerHTML = dbgOn
        ? `今日已收款订单数（含会员卡） <span class="debug-inline-badge">调试视图</span>`
        : "今日已收款订单数（含会员卡）";
    }
    if (dinersLbl) {
      const recCovPct = todayCount > 0 && todayRecordedOrders > 0
        ? Math.min(100, Math.round((todayRecordedOrders / todayCount) * 100))
        : 0;
      const baseLbl = todayRecordedOrders > 0
        ? `今日实录人均消费（POS 实录 ${recCovPct}%）`
        : "今日实录人均消费（POS 实录）";
      dinersLbl.innerHTML = dbgOn
        ? `${baseLbl} <span class="debug-inline-badge">调试视图</span>`
        : baseLbl;
    }

    document.getElementById("todayTotalAmount").textContent = `${Math.round(todaySum)} ₽`;
    document.getElementById("todayOrderCount").textContent = `${todayCount} 单`;
    if (dinersVal) {
      if (todayRecordedDiners > 0) {
        const realPerCapita = Math.round(todayRecordedGmv / todayRecordedDiners);
        dinersVal.textContent = `${realPerCapita.toLocaleString()} ₽/人`;
      } else if (todayRecordedAddonOrders > 0) {
        dinersVal.textContent = `仅加单 ${todayRecordedAddonOrders} 笔`;
      } else {
        dinersVal.textContent = todayCount > 0 ? "暂未实录" : "-";
      }
    }

    if (amtBreakdown) {
      const hints = [];
      if (todayMemberSum > 0) hints.push(`会员扣卡 ${Math.round(todayMemberSum)} ₽ 不计入实收`);
      if (todayUnpaidSum > 0) hints.push(`未收款 ${Math.round(todayUnpaidSum)} ₽ 未计入`);
      if (hints.length > 0) {
        amtBreakdown.style.display = "block";
        amtBreakdown.textContent = hints.join(" · ");
      } else {
        amtBreakdown.style.display = "none";
        amtBreakdown.textContent = "";
      }
    }
    if (cntBreakdown) {
      if (todayUnpaidCount > 0) {
        cntBreakdown.style.display = "block";
        cntBreakdown.textContent = `另有 ${todayUnpaidCount} 单未收款（不计入营业额）`;
      } else {
        cntBreakdown.style.display = "none";
        cntBreakdown.textContent = "";
      }
    }
    if (dinersBreakdown) {
      if (todayRecordedOrders > 0) {
        const parts = [
          `实录 ${todayRecordedDiners} 人次`,
          `已录 ${todayRecordedOrders}/${todayCount} 单`
        ];
        if (todayRecordedAddonOrders > 0) parts.push(`含 ${todayRecordedAddonOrders} 笔老桌加菜`);
        if (todayRecordedGmv > 0) parts.push(`实录消费 ${Math.round(todayRecordedGmv).toLocaleString()} ₽`);
        dinersBreakdown.style.display = "block";
        dinersBreakdown.textContent = parts.join(" · ");
      } else if (todayCount > 0) {
        dinersBreakdown.style.display = "block";
        dinersBreakdown.textContent = `今日 ${todayCount} 单暂无 POS 就餐人数实录（线上单或未录入）`;
      } else {
        dinersBreakdown.style.display = "none";
        dinersBreakdown.textContent = "";
      }
    }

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

    latestTodayOrders = todayOrders;
    renderTodayOrdersList();

    latestHistoryOrders = historyOrders;
    renderHistoryOrdersByDay();

    const nextOrdersSig = `${todayCount}:${todaySum}:${todayMemberSum}:${todayUnpaidCount}:${todayRecordedOrders}:${todayRecordedDiners}:${todayOrders[0]?.id || 0}:${todayOrders.map(o => `${o.id}:${o.status || ""}:${o.is_paid ? 1 : 0}:${o.payment_method || ""}:${o.paid_amount_rub ?? ""}:${o.paid_amount_cny ?? ""}:${o.diners_count ?? ""}`).join(",")}`;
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

function renderTodayOrdersList() {
  const todayEl = document.getElementById("todayOrdersList");
  if (!todayEl) return;
  const q = String(todayOrderSearchQuery || "").trim();
  const clearBtn = document.getElementById("todayOrderSearchClear");
  const metaEl = document.getElementById("todayOrderSearchMeta");
  if (clearBtn) clearBtn.style.display = q ? "inline-flex" : "none";

  const filtered = q
    ? latestTodayOrders.filter(o => matchesOrderSearch(o, q))
    : latestTodayOrders;

  if (metaEl) {
    if (q) {
      const dbgOn = typeof isAdminDebugMode === "function" && isAdminDebugMode();
      let matchedSum = 0;
      filtered.forEach(o => {
        if (o.status !== "cancelled" && o.is_paid === true && (dbgOn || !isDebugOrderRecord(o))) {
          matchedSum += calcOrderCashRevenueRub(o);
        }
      });
      metaEl.style.display = "flex";
      metaEl.innerHTML = `<span>匹配今日订单：<b>${filtered.length}</b> / ${latestTodayOrders.length} 单（实收现金流合计 <b>${Math.round(matchedSum)} ₽</b>）</span>`;
    } else {
      metaEl.style.display = "none";
      metaEl.innerHTML = "";
    }
  }

  if (latestTodayOrders.length === 0) {
    todayEl.innerHTML = "<p style='color:#64748b'>今日暂无订单 / Сегодня пока нет заказов</p>";
    return;
  }

  if (filtered.length === 0) {
    todayEl.innerHTML = `
      <div class="order-search-empty">
        <div>未找到包含「<b>${escHtml(q)}</b>」的今日订单</div>
        <button type="button" class="btn btn-gray" style="margin-top:10px;padding:6px 12px;font-size:12.5px;" onclick="clearTodayOrderSearch()">清空搜索条件</button>
      </div>
    `;
    return;
  }

  todayEl.innerHTML = filtered.map(o => renderOrderCard(o, { isToday: true })).join("");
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
  const q = String(historyOrderSearchQuery || "").trim();
  const clearBtn = document.getElementById("historyOrderSearchClear");
  const metaEl = document.getElementById("historyOrderSearchMeta");
  if (clearBtn) clearBtn.style.display = q ? "inline-flex" : "none";

  if (!latestHistoryOrders || latestHistoryOrders.length === 0) {
    if (metaEl) {
      metaEl.style.display = "none";
      metaEl.innerHTML = "";
    }
    histEl.innerHTML = "<p style='color:#64748b'>近30天暂无历史订单</p>";
    return;
  }

  const filteredOrders = q
    ? latestHistoryOrders.filter(o => matchesOrderSearch(o, q))
    : latestHistoryOrders;

  const dbgOn = typeof isAdminDebugMode === "function" && isAdminDebugMode();
  const groups = new Map();
  let matchedValidSum = 0;
  filteredOrders.forEach(o => {
    const dateKey = toDateStr(new Date(o.created_at));
    if (!groups.has(dateKey)) {
      groups.set(dateKey, { orders: [], validCount: 0, validSum: 0, debugCount: 0 });
    }
    const g = groups.get(dateKey);
    const isDebugOrd = isDebugOrderRecord(o);
    g.orders.push(o);
    if (o.status !== "cancelled" && o.is_paid === true && (dbgOn || !isDebugOrd)) {
      g.validCount += 1;
      const cashAmt = calcOrderCashRevenueRub(o);
      g.validSum += cashAmt;
      matchedValidSum += cashAmt;
      if (isDebugOrd) g.debugCount += 1;
    }
  });

  if (metaEl) {
    if (q) {
      metaEl.style.display = "flex";
      metaEl.innerHTML = `<span>在 <b>${groups.size}</b> 天内找到 <b>${filteredOrders.length}</b> / ${latestHistoryOrders.length} 笔历史订单（实收现金流合计 <b>${Math.round(matchedValidSum)} ₽</b>）</span>`;
    } else {
      metaEl.style.display = "none";
      metaEl.innerHTML = "";
    }
  }

  if (filteredOrders.length === 0) {
    histEl.innerHTML = `
      <div class="order-search-empty">
        <div>未在近 30 天历史订单中找到包含「<b>${escHtml(q)}</b>」的记录</div>
        <button type="button" class="btn btn-gray" style="margin-top:10px;padding:6px 12px;font-size:12.5px;" onclick="clearHistoryOrderSearch()">清空搜索条件</button>
      </div>
    `;
    return;
  }

  const toolbar = `
    <div class="cat-toolbar">
      <div style="font-size:13px;color:#475569;font-weight:600;">
        ${q
          ? `搜索命中 ${groups.size} 天，${filteredOrders.length} 笔历史订单（已自动展开，历史订单仅供查看）`
          : `共 ${groups.size} 天，${latestHistoryOrders.length} 笔历史订单（默认按天折叠）`}
      </div>
      ${q ? "" : `
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-gray" style="padding:5px 12px;font-size:12px;" onclick="setAllHistoryDateGroups(true)">全部展开</button>
          <button type="button" class="btn btn-gray" style="padding:5px 12px;font-size:12px;" onclick="setAllHistoryDateGroups(false)">全部折叠</button>
        </div>
      `}
    </div>
  `;

  let html = toolbar;
  for (const [dateKey, grp] of groups.entries()) {
    const isExpanded = q ? true : expandedHistoryDates.has(dateKey);
    html += `
      <div class="cat-group">
        <div class="cat-group-head ${isExpanded ? '' : 'collapsed'}" onclick="toggleHistoryDateGroup('${dateKey}')">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;">
            <span>${isExpanded ? '▾' : '▸'} ${pencilIcon('calendar', true)} ${dateKey}</span>
            <span style="font-size:12px;color:#64748b;font-weight:600;">(${grp.validCount} 笔有效 / 共 ${grp.orders.length} 笔)</span>
            ${dbgOn && grp.debugCount > 0 ? `<span class="debug-inline-badge">🧪 含调试 ${grp.debugCount} 单</span>` : ""}
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
            <span style="font-size:14px;font-weight:800;color:#C86D14;">${Math.round(grp.validSum)} ₽</span>
            <span class="btn btn-gray" style="padding:4px 9px;font-size:12px;">${isExpanded ? '收起' : '展开'}</span>
          </div>
        </div>
        <div class="cat-group-body ${isExpanded ? '' : 'collapsed'}">
          ${isExpanded ? grp.orders.map(o => renderOrderCard(o, { isToday: false })).join("") : ""}
        </div>
      </div>
    `;
  }
  histEl.innerHTML = html;
}

// ================= 店主专属：编辑今日订单弹窗 =================
const EDIT_ORDER_PRESET_PAY_METHODS = new Set([
  "卢布现金",
  "卢布刷卡",
  "卢布转账",
  "微信",
  "支付宝",
  "会员卡余额",
  ""
]);

function getDefaultShopFxRate() {
  const rateEl = document.getElementById("rateInput");
  const v = rateEl ? parseFloat(rateEl.value) : NaN;
  return (Number.isFinite(v) && v > 0) ? v : 12;
}

function openEditOrderModal(orderId) {
  if (typeof isOwner !== "function" || !isOwner()) {
    alert("仅店主有权编辑今日订单");
    return;
  }
  const idNum = Number(orderId);
  const ord = latestTodayOrders.find(x => Number(x.id) === idNum) || latestOrdersById.get(idNum);
  if (!ord) {
    alert("未找到该今日订单，请刷新页面后重试");
    return;
  }
  const isInTodayList = latestTodayOrders.some(x => Number(x.id) === idNum);
  if (!isInTodayList) {
    alert("历史订单不支持编辑，仅可修改今日订单");
    return;
  }

  editingOrderId = idNum;
  editingOrderSnapshot = ord;

  const metaEl = document.getElementById("editOrderMetaBar");
  if (metaEl) {
    const srcLabel = isPosOrderRecord(ord) ? "POS 前台单" : "顾客线上单";
    metaEl.innerHTML = `
      <div><b>单号：${escHtml(ord.order_no || `#${ord.id}`)}</b> · ${escHtml(srcLabel)} · 订单总额 <b>${Number(ord.total_price || 0)} ₽</b></div>
      <div style="color:#786452;margin-top:2px;">下单时间：${escHtml(new Date(ord.created_at).toLocaleString())}</div>
    `;
  }

  const mode = getOrderDiningMode(ord);
  const modeEl = document.getElementById("eoDiningMode");
  const tableEl = document.getElementById("eoTableNum");
  const nickEl = document.getElementById("eoNickname");
  const phoneEl = document.getElementById("eoCustomerPhone");
  const spiceEl = document.getElementById("eoSpice");
  const arrivalEl = document.getElementById("eoArrivalTime");
  const dinersEl = document.getElementById("eoDinersCount");
  const statusEl = document.getElementById("eoStatus");
  const noteEl = document.getElementById("eoNote");
  const paidEl = document.getElementById("eoIsPaid");
  const payPresetEl = document.getElementById("eoPayMethodPreset");
  const payCustomEl = document.getElementById("eoPayMethodCustom");
  const paidRubEl = document.getElementById("eoPaidRub");
  const fxEl = document.getElementById("eoFxRate");
  const cnyEl = document.getElementById("eoPaidCny");
  const lockTipEl = document.getElementById("eoMemberLockTip");
  const errEl = document.getElementById("editOrderError");

  if (modeEl) modeEl.value = mode;
  if (tableEl) tableEl.value = ord.table_num || "";
  if (nickEl) nickEl.value = ord.nickname || "";
  const phoneMatch = ord.note ? ord.note.match(/\[📞\s*([^\]]+)\]/) : null;
  if (phoneEl) phoneEl.value = (ord.customer_phone || "").trim() || (phoneMatch ? phoneMatch[1].trim() : "");
  if (spiceEl) spiceEl.value = ord.spice || "";
  if (arrivalEl) arrivalEl.value = ord.arrival_time || "";
  if (dinersEl) {
    dinersEl.value = (ord.diners_count !== null && ord.diners_count !== undefined && ord.diners_count !== "")
      ? String(ord.diners_count)
      : "";
  }
  if (statusEl) statusEl.value = ord.status || "new";
  if (noteEl) noteEl.value = ord.note || "";
  if (paidEl) paidEl.value = ord.is_paid ? "true" : "false";

  const rawPay = String(ord.payment_method || "").trim();
  const isMemberPaid = isOrderMemberPaid(ord);
  if (payPresetEl) {
    if (EDIT_ORDER_PRESET_PAY_METHODS.has(rawPay)) {
      payPresetEl.value = rawPay;
      if (payCustomEl) payCustomEl.value = "";
    } else {
      payPresetEl.value = "__custom__";
      if (payCustomEl) payCustomEl.value = rawPay;
    }
  }

  if (paidRubEl) {
    if (Number(ord.paid_amount_rub || 0) > 0) {
      paidRubEl.value = String(Math.round(Number(ord.paid_amount_rub) * 100) / 100);
    } else {
      paidRubEl.value = "";
    }
  }

  const fxVal = Number(ord.fx_rate || 0) > 0
    ? Number(ord.fx_rate)
    : (Number(ord.pay_promo_fx_rate || 0) > 0 ? Number(ord.pay_promo_fx_rate) : getDefaultShopFxRate());
  if (fxEl) fxEl.value = fxVal;
  if (cnyEl) {
    if (Number(ord.paid_amount_cny || 0) > 0) {
      cnyEl.value = Number(ord.paid_amount_cny).toFixed(2);
    } else if ((rawPay === "微信" || rawPay === "支付宝") && Number(ord.pay_payable_cny || 0) > 0) {
      cnyEl.value = Number(ord.pay_payable_cny).toFixed(2);
    } else if ((rawPay === "微信" || rawPay === "支付宝") && fxVal > 0 && Number(ord.total_price || 0) > 0) {
      cnyEl.value = (Number(ord.total_price) / fxVal).toFixed(2);
    } else {
      cnyEl.value = "";
    }
  }

  if (lockTipEl) lockTipEl.style.display = isMemberPaid ? "block" : "none";
  if (paidEl) paidEl.disabled = isMemberPaid;
  if (payPresetEl) payPresetEl.disabled = isMemberPaid;
  if (payCustomEl) payCustomEl.disabled = isMemberPaid;
  if (paidRubEl) paidRubEl.disabled = isMemberPaid;
  if (fxEl) fxEl.disabled = isMemberPaid;
  if (cnyEl) cnyEl.disabled = isMemberPaid;
  if (errEl) errEl.textContent = "";

  onEditOrderPayMethodChange();

  const modal = document.getElementById("editOrderModal");
  if (modal) modal.classList.add("open");
}

function closeEditOrderModal() {
  const modal = document.getElementById("editOrderModal");
  if (modal) modal.classList.remove("open");
  editingOrderId = null;
  editingOrderSnapshot = null;
}

function onEditOrderDiningModeChange() {
  const modeEl = document.getElementById("eoDiningMode");
  const tableEl = document.getElementById("eoTableNum");
  if (!modeEl || !tableEl) return;
  const mode = modeEl.value;
  const cur = tableEl.value.trim();
  if (mode === "courier" && (!cur || cur === "打包" || /号桌$/.test(cur))) {
    tableEl.value = "速递";
  } else if (mode === "takeaway" && (!cur || cur === "速递" || /号桌$/.test(cur))) {
    tableEl.value = "打包";
  } else if (mode === "dinein" && (!cur || cur === "打包" || cur === "速递")) {
    tableEl.value = "1号桌";
  }
}

function onEditOrderIsPaidChange() {
  const paidEl = document.getElementById("eoIsPaid");
  const unpaidTip = document.getElementById("eoUnpaidTip");
  if (!unpaidTip || !paidEl) return;
  const isMemberLocked = isOrderMemberPaid(editingOrderSnapshot);
  unpaidTip.style.display = (!isMemberLocked && paidEl.value === "false") ? "flex" : "none";
}

function updateEditOrderRmbEquivHint() {
  const hintEl = document.getElementById("eoRmbEquivRubHint");
  const fxEl = document.getElementById("eoFxRate");
  const cnyEl = document.getElementById("eoPaidCny");
  if (!hintEl) return;
  const fxVal = parseFloat(fxEl ? fxEl.value : "");
  const cnyVal = parseFloat(cnyEl ? cnyEl.value : "");
  if (Number.isFinite(fxVal) && fxVal > 0 && Number.isFinite(cnyVal) && cnyVal > 0) {
    const equiv = Math.round(cnyVal * fxVal * 100) / 100;
    const orig = Number(editingOrderSnapshot?.total_price || 0);
    const diff = orig > 0 ? Math.round((orig - equiv) * 100) / 100 : 0;
    hintEl.textContent = diff > 0.01
      ? `折合实收营业额：${equiv} ₽（较原价 ${orig} ₽ 优惠 ${diff} ₽）`
      : `折合实收营业额：${equiv} ₽`;
  } else {
    hintEl.textContent = "";
  }
}

function applyEditOrderRubPreset(val) {
  const el = document.getElementById("eoPaidRub");
  if (!el) return;
  el.value = val === "" || val === null ? "" : String(Math.round(Number(val) * 100) / 100);
}

function applyEditOrderCnyPreset(mode) {
  if (!editingOrderSnapshot) return;
  const fxEl = document.getElementById("eoFxRate");
  const cnyEl = document.getElementById("eoPaidCny");
  if (!fxEl || !cnyEl) return;
  if (mode === "promo" && Number(editingOrderSnapshot.pay_payable_cny || 0) > 0) {
    if (Number(editingOrderSnapshot.pay_promo_fx_rate || 0) > 0) {
      fxEl.value = Number(editingOrderSnapshot.pay_promo_fx_rate);
    }
    cnyEl.value = Number(editingOrderSnapshot.pay_payable_cny).toFixed(2);
  } else {
    const fxVal = parseFloat(fxEl.value) || getDefaultShopFxRate();
    const totalRub = Number(editingOrderSnapshot.total_price || 0);
    if (fxVal > 0 && totalRub > 0) {
      cnyEl.value = (totalRub / fxVal).toFixed(2);
    }
  }
  updateEditOrderRmbEquivHint();
}

function onEditOrderPayMethodChange() {
  const presetEl = document.getElementById("eoPayMethodPreset");
  const customWrap = document.getElementById("eoPayMethodCustomWrap");
  const customEl = document.getElementById("eoPayMethodCustom");
  const rubWrap = document.getElementById("eoRubActualWrap");
  const rubChipsEl = document.getElementById("eoRubPromoChips");
  const rmbWrap = document.getElementById("eoRmbFieldsWrap");
  const rmbChipsEl = document.getElementById("eoRmbPromoChips");
  const memberTip = document.getElementById("eoMemberManualTip");
  const paidEl = document.getElementById("eoIsPaid");
  const fxEl = document.getElementById("eoFxRate");
  const cnyEl = document.getElementById("eoPaidCny");
  if (!presetEl) return;
  const val = presetEl.value;
  if (customWrap) customWrap.style.display = val === "__custom__" ? "block" : "none";
  const effectivePay = val === "__custom__" ? String(customEl ? customEl.value : "").trim() : val;
  const origIsMember = isOrderMemberPaid(editingOrderSnapshot);
  const targetIsMember = !origIsMember && /(会员卡|会员余额|会员扣|member)/i.test(effectivePay);
  const isCombo = /组合支付/.test(effectivePay);

  // 选择会员卡余额时，默认确保为「已收款」，这样菜品销量可正常统计且计入会员扣卡参考列
  if (val === "会员卡余额" && !origIsMember && paidEl && paidEl.value === "false") {
    paidEl.value = "true";
  }

  if (memberTip) {
    if (targetIsMember) {
      const amt = Number(editingOrderSnapshot?.total_price || 0);
      memberTip.style.display = "flex";
      memberTip.innerHTML = `${pencilIcon("alert", true)}<span><b>手动扣卡提醒：</b>此处改为「会员卡余额」支付<b>不会自动扣减</b>会员余额，保存后请务必前往「会员与营销 → 会员储值」手动扣减 <b>${amt} ₽</b>。该笔扣费不计入今日/每日营业额与利润现金流，菜品销量仍会正常计入统计。</span>`;
    } else {
      memberTip.style.display = "none";
      memberTip.innerHTML = "";
    }
  }

  onEditOrderIsPaidChange();

  const isRmb = (val === "微信" || val === "支付宝") && !origIsMember;
  const showRubActual = !isRmb && !origIsMember && !targetIsMember && !isCombo;
  if (rubWrap) rubWrap.style.display = showRubActual ? "block" : "none";
  if (rubChipsEl && editingOrderSnapshot) {
    const pRub = Number(editingOrderSnapshot.pay_payable_rub || 0);
    const promoRub = Number(editingOrderSnapshot.pay_promo_rub || 0);
    const origRub = Number(editingOrderSnapshot.total_price || 0);
    if (showRubActual && pRub > 0 && promoRub > 0) {
      rubChipsEl.style.display = "flex";
      rubChipsEl.innerHTML = `
        <button type="button" class="eo-promo-chip" onclick="applyEditOrderRubPreset(${pRub})">填入立减实收 ${Math.round(pRub * 100) / 100} ₽ (省${Math.round(promoRub * 100) / 100}₽)</button>
        <button type="button" class="eo-promo-chip" onclick="applyEditOrderRubPreset('')">恢复原价 ${origRub} ₽</button>
      `;
    } else {
      rubChipsEl.style.display = "none";
      rubChipsEl.innerHTML = "";
    }
  }

  if (rmbWrap) rmbWrap.style.display = isRmb ? "block" : "none";
  if (isRmb && editingOrderSnapshot) {
    const pFx = Number(editingOrderSnapshot.pay_promo_fx_rate || 0);
    const fxVal = parseFloat(fxEl ? fxEl.value : "") || (pFx > 0 ? pFx : getDefaultShopFxRate());
    if (fxEl && !fxEl.value) fxEl.value = fxVal;
    const pCny = Number(editingOrderSnapshot.pay_payable_cny || 0);
    const promoCny = Number(editingOrderSnapshot.pay_promo_cny || 0);
    if (cnyEl && (!cnyEl.value || Number(cnyEl.value) <= 0)) {
      if (pCny > 0) {
        cnyEl.value = pCny.toFixed(2);
      } else if (fxVal > 0 && Number(editingOrderSnapshot.total_price || 0) > 0) {
        cnyEl.value = (Number(editingOrderSnapshot.total_price) / fxVal).toFixed(2);
      }
    }
    if (rmbChipsEl) {
      if (pCny > 0 && promoCny > 0) {
        rmbChipsEl.style.display = "flex";
        rmbChipsEl.innerHTML = `
          <button type="button" class="eo-promo-chip" onclick="applyEditOrderCnyPreset('promo')">填入立减实收 ¥${Math.round(pCny * 100) / 100} (省¥${Math.round(promoCny * 100) / 100})</button>
          <button type="button" class="eo-promo-chip" onclick="applyEditOrderCnyPreset('original')">按原价换算</button>
        `;
      } else {
        rmbChipsEl.style.display = "none";
        rmbChipsEl.innerHTML = "";
      }
    }
    updateEditOrderRmbEquivHint();
  }
}

function onEditOrderFxRateInput() {
  const fxEl = document.getElementById("eoFxRate");
  const cnyEl = document.getElementById("eoPaidCny");
  if (!fxEl || !cnyEl || !editingOrderSnapshot) return;
  const fxVal = parseFloat(fxEl.value);
  const totalRub = Number(editingOrderSnapshot.total_price || 0);
  if (Number.isFinite(fxVal) && fxVal > 0 && totalRub > 0) {
    cnyEl.value = (totalRub / fxVal).toFixed(2);
  }
  updateEditOrderRmbEquivHint();
}

async function saveEditOrder() {
  const errEl = document.getElementById("editOrderError");
  const saveBtn = document.getElementById("btnSaveEditOrder");
  if (errEl) errEl.textContent = "";

  if (typeof isOwner !== "function" || !isOwner()) {
    if (errEl) errEl.textContent = "仅店主有权编辑今日订单";
    return;
  }
  if (!editingOrderId || !editingOrderSnapshot) {
    if (errEl) errEl.textContent = "订单上下文已失效，请重新打开弹窗";
    return;
  }

  const mode = (document.getElementById("eoDiningMode")?.value || "dinein").trim();
  const tableNum = (document.getElementById("eoTableNum")?.value || "").trim();
  const nickname = (document.getElementById("eoNickname")?.value || "").trim();
  const customerPhone = (document.getElementById("eoCustomerPhone")?.value || "").trim();
  const spice = (document.getElementById("eoSpice")?.value || "").trim();
  const arrivalTime = (document.getElementById("eoArrivalTime")?.value || "").trim();
  const dinersRaw = (document.getElementById("eoDinersCount")?.value || "").trim();
  const status = (document.getElementById("eoStatus")?.value || "new").trim();
  const note = (document.getElementById("eoNote")?.value || "").trim();

  let dinersCountVal = null;
  if (dinersRaw !== "") {
    if (!/^\d+$/.test(dinersRaw)) {
      if (errEl) errEl.textContent = "就餐人数请填写 0~50 的整数（0 表示加单不计人数），或留空由系统自动推算";
      return;
    }
    const dn = parseInt(dinersRaw, 10);
    if (dn < 0 || dn > 50) {
      if (errEl) errEl.textContent = "就餐人数需在 0~50 之间";
      return;
    }
    dinersCountVal = dn;
  }

  const patch = {
    dining_mode: mode,
    table_num: tableNum,
    nickname,
    customer_phone: customerPhone,
    spice,
    arrival_time: arrivalTime,
    diners_count: dinersCountVal,
    status,
    note
  };

  const isMemberPaid = isOrderMemberPaid(editingOrderSnapshot);
  let switchingToMember = false;
  const orderAmtNum = Number(editingOrderSnapshot.total_price || 0);
  const orderLabel = editingOrderSnapshot.order_no || `#${editingOrderId}`;
  if (!isMemberPaid) {
    const isPaid = (document.getElementById("eoIsPaid")?.value || "false") === "true";
    const presetVal = document.getElementById("eoPayMethodPreset")?.value || "";
    const customVal = (document.getElementById("eoPayMethodCustom")?.value || "").trim();
    const payMethod = presetVal === "__custom__" ? customVal : presetVal;

    if (presetVal === "__custom__" && !customVal) {
      if (errEl) errEl.textContent = "请输入自定义支付方式说明，或改选预设支付方式";
      return;
    }

    switchingToMember = /(会员卡|会员余额|会员扣|member)/i.test(payMethod);
    if (switchingToMember) {
      const unpaidHint = !isPaid
        ? "\n• 注意：当前收款状态为「未收款」，未收款订单不会计入菜品销量与会员扣卡统计；如已决定改为会员卡扣款，建议将收款状态设为「已收款」。"
        : "";
      const confirmed = confirm(
        `确认将订单 ${orderLabel}（${orderAmtNum} ₽）改为「${payMethod}」吗？\n\n` +
        `请务必注意：\n` +
        `• 此操作不会自动扣减会员卡余额，保存后请务必前往「会员与营销 → 会员储值」手动扣减 ${orderAmtNum} ₽。\n` +
        `• 会员卡扣费不计入今日营业额、每日营业额与经营利润现金流，但菜品销量仍会正常计入统计。\n` +
        `• 保存为会员卡支付后，该订单支付方式将被锁定以防账实不符。` +
        unpaidHint
      );
      if (!confirmed) return;
    }

    patch.is_paid = isPaid;
    patch.payment_method = payMethod;

    if (switchingToMember && !/组合支付/.test(payMethod)) {
      patch.pay_currency = "RUB";
      patch.fx_rate = null;
      patch.paid_amount_cny = null;
      patch.paid_amount_rub = null;
    } else if (payMethod === "微信" || payMethod === "支付宝") {
      const fxRaw = (document.getElementById("eoFxRate")?.value || "").trim();
      const cnyRaw = (document.getElementById("eoPaidCny")?.value || "").trim();
      const fxNum = parseFloat(fxRaw);
      const cnyNum = parseFloat(cnyRaw);
      if (!Number.isFinite(fxNum) || fxNum <= 0) {
        if (errEl) errEl.textContent = "请填写有效的人民币结算汇率（大于 0）";
        return;
      }
      if (!Number.isFinite(cnyNum) || cnyNum <= 0) {
        if (errEl) errEl.textContent = "请填写有效的实收人民币金额（大于 0）";
        return;
      }
      patch.pay_currency = "CNY";
      patch.fx_rate = Number(fxNum.toFixed(4));
      patch.paid_amount_cny = Number(cnyNum.toFixed(2));
      patch.paid_amount_rub = Number((cnyNum * fxNum).toFixed(2));
    } else if (!/组合支付/.test(payMethod)) {
      const paidRubRaw = (document.getElementById("eoPaidRub")?.value || "").trim();
      if (paidRubRaw !== "") {
        const rubNum = parseFloat(paidRubRaw);
        if (!Number.isFinite(rubNum) || rubNum <= 0) {
          if (errEl) errEl.textContent = "请填写有效的实收卢布金额（大于 0），或留空按原价统计";
          return;
        }
        patch.paid_amount_rub = Number(rubNum.toFixed(2));
      } else {
        patch.paid_amount_rub = null;
      }
      patch.pay_currency = "RUB";
      patch.fx_rate = null;
      patch.paid_amount_cny = null;
    }
  }

  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "保存中...";
  }
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/admin_edit_today_order`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_order_id: editingOrderId,
        p_patch: patch
      })
    });
    const data = await res.json().catch(() => null);
    if (res.status === 404) {
      if (errEl) errEl.textContent = "当前暂不支持编辑订单，请联系系统管理员处理";
      return;
    }
    if (!res.ok || !data || data.ok !== true) {
      const detail = (data && (data.message || data.error)) || `HTTP ${res.status}`;
      if (errEl) errEl.textContent = `保存失败：${detail}`;
      return;
    }

    const needManualMemberDeduct = Boolean(switchingToMember || data.manual_member_deduct_required);
    closeEditOrderModal();
    if (typeof financeCrossMonthWeekdayCache !== "undefined" && financeCrossMonthWeekdayCache && typeof financeCrossMonthWeekdayCache.clear === "function") {
      financeCrossMonthWeekdayCache.clear();
    }
    await fetchOrders(true);
    if (typeof currentTab !== "undefined" && currentTab === "finance") {
      if (typeof loadFinanceDailyIncome === "function") loadFinanceDailyIncome().catch(() => {});
      if (typeof loadFinanceProfitSummary === "function") loadFinanceProfitSummary().catch(() => {});
    }
    if (needManualMemberDeduct) {
      showAdminPrintNotice(`已改为会员卡支付（${orderLabel} · ${orderAmtNum} ₽），请前往「会员储值」手动扣减余额`, "warn", 10000);
      const goMembers = confirm(
        `订单 ${orderLabel} 已改为会员卡支付（${orderAmtNum} ₽，不计入今日营业额，菜品销量仍正常计入统计）。\n\n` +
        `请务必前往「会员与营销 → 会员储值」手动扣减该会员 ${orderAmtNum} ₽！\n\n` +
        `点击「确定」立即跳转到会员管理，点击「取消」留在当前页。`
      );
      if (goMembers && typeof switchTab === "function") {
        switchTab("crm");
        if (typeof switchCrmSubTab === "function") switchCrmSubTab("members");
      }
    } else {
      showAdminPrintNotice("今日订单修改已保存", "success", 2600);
    }
  } catch (e) {
    if (errEl) errEl.textContent = `保存失败：${(e && e.message) || "网络异常"}`;
  } finally {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "保存修改";
    }
  }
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
    box.style.cssText = "position:fixed;top:14px;right:12px;left:auto;z-index:99999;display:flex;flex-direction:column;gap:8px;max-width:min(420px,calc(100vw - 24px));pointer-events:none;";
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

let confirmPaidOrderId = null;
let confirmPaidOrderSnapshot = null;
let confirmPaidPriceMode = "promo"; // "promo" | "original"
let confirmPaidSubmitting = false;

function roundAdminMoney2(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function getOrderConfirmPaidAmounts(ord, mode = "promo") {
  const origRub = Math.max(0, roundAdminMoney2(ord?.total_price || 0));
  const fx = Number(ord?.pay_promo_fx_rate || 0) > 0
    ? Number(ord.pay_promo_fx_rate)
    : (Number(ord?.fx_rate || 0) > 0 ? Number(ord.fx_rate) : getDefaultShopFxRate());
  const origCny = fx > 0 ? roundAdminMoney2(origRub / fx) : 0;
  const promoRub = Math.max(0, roundAdminMoney2(ord?.pay_promo_rub || 0));
  const payableRub = Number(ord?.pay_payable_rub || 0) > 0 ? roundAdminMoney2(ord.pay_payable_rub) : origRub;
  const promoCny = Math.max(0, roundAdminMoney2(ord?.pay_promo_cny || 0));
  const payableCny = Number(ord?.pay_payable_cny || 0) > 0 ? roundAdminMoney2(ord.pay_payable_cny) : origCny;
  const hasAnyPromo = (promoRub > 0 && payableRub > 0 && payableRub < origRub) || (promoCny > 0 && payableCny > 0);
  const usePromo = mode === "promo" && hasAnyPromo;
  const rubAmt = usePromo && promoRub > 0 && payableRub > 0 ? payableRub : origRub;
  const cnyAmt = usePromo && promoCny > 0 && payableCny > 0 ? payableCny : origCny;
  const cnyEquivRub = fx > 0 && cnyAmt > 0 ? roundAdminMoney2(cnyAmt * fx) : origRub;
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

async function executeAdminConfirmPaidPatch(id, target, patchBody) {
  let res = await authFetch(`${SUPABASE_URL}/orders?id=eq.${id}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify(patchBody)
  });
  let effectivePatch = patchBody;
  if (res.status === 400 && Object.prototype.hasOwnProperty.call(patchBody, "paid_amount_rub")) {
    effectivePatch = { ...patchBody };
    delete effectivePatch.paid_amount_rub;
    res = await authFetch(`${SUPABASE_URL}/orders?id=eq.${id}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify(effectivePatch)
    });
  }
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    return { ok: false, error: errData.message || errData.error || `HTTP ${res.status}` };
  }
  if (typeof financeCrossMonthWeekdayCache !== "undefined" && financeCrossMonthWeekdayCache && typeof financeCrossMonthWeekdayCache.clear === "function") {
    financeCrossMonthWeekdayCache.clear();
  }
  if (target) {
    autoPrintAdminOnlineOrder({ ...target, ...effectivePatch }, effectivePatch.paid_at);
  }
  await fetchOrders(true);
  if (typeof currentTab !== "undefined" && currentTab === "finance") {
    if (typeof loadFinanceDailyIncome === "function") loadFinanceDailyIncome().catch(() => {});
    if (typeof loadFinanceProfitSummary === "function") loadFinanceProfitSummary().catch(() => {});
  }
  return { ok: true };
}

function closeConfirmPaidModal() {
  const modal = document.getElementById("confirmPaidModal");
  if (modal) modal.classList.remove("open");
  confirmPaidOrderId = null;
  confirmPaidOrderSnapshot = null;
  confirmPaidSubmitting = false;
}

function setConfirmPaidPriceMode(mode) {
  confirmPaidPriceMode = mode === "original" ? "original" : "promo";
  renderConfirmPaidModalBody();
}

function toggleConfirmPaidCustom() {
  const panel = document.getElementById("cpCustomPanel");
  if (!panel) return;
  const willOpen = panel.style.display === "none";
  panel.style.display = willOpen ? "block" : "none";
  if (willOpen) onConfirmPaidCustomMethodChange();
}

function onConfirmPaidCustomMethodChange() {
  if (!confirmPaidOrderSnapshot) return;
  const method = document.getElementById("cpCustomMethod")?.value || "卢布转账";
  const lbl = document.getElementById("cpCustomAmountLabel");
  const amtEl = document.getElementById("cpCustomAmount");
  const fxWrap = document.getElementById("cpCustomFxWrap");
  const fxEl = document.getElementById("cpCustomFxRate");
  const info = getOrderConfirmPaidAmounts(confirmPaidOrderSnapshot, confirmPaidPriceMode);
  const isCny = method === "微信" || method === "支付宝";
  if (lbl) lbl.textContent = isCny ? "实际收到人民币 (¥)" : "实际收到卢布 (₽)";
  if (fxWrap) fxWrap.style.display = isCny ? "block" : "none";
  if (fxEl && (!fxEl.value || Number(fxEl.value) <= 0)) fxEl.value = info.fx;
  if (amtEl) amtEl.value = isCny ? String(info.cnyAmt) : String(info.rubAmt);
}

function renderConfirmPaidModalBody() {
  const ord = confirmPaidOrderSnapshot;
  if (!ord) return;
  const info = getOrderConfirmPaidAmounts(ord, confirmPaidPriceMode);
  const metaEl = document.getElementById("cpOrderMeta");
  const hintEl = document.getElementById("cpPromoHint");
  const toggleWrap = document.getElementById("cpModeToggleWrap");
  const promoBtn = document.getElementById("cpModePromoBtn");
  const origBtn = document.getElementById("cpModeOrigBtn");
  const gridEl = document.getElementById("cpChannelGrid");
  const errEl = document.getElementById("cpErrorMsg");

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
      hintEl.innerHTML = `该线上单已生成随机立减：${parts.join("；")}。入账后营业额将严格按实收金额统计。`;
    } else {
      hintEl.style.display = "none";
      hintEl.innerHTML = "";
    }
  }
  if (toggleWrap) {
    toggleWrap.style.display = info.hasAnyPromo ? "grid" : "none";
  }
  if (promoBtn) promoBtn.classList.toggle("active", confirmPaidPriceMode === "promo");
  if (origBtn) origBtn.classList.toggle("active", confirmPaidPriceMode === "original");

  const rubSaveTxt = (info.usePromo && info.promoRub > 0) ? `立减 ${info.promoRub} ₽` : "按原价入账";
  const cnySaveTxt = (info.usePromo && info.promoCny > 0)
    ? `立减 ¥${info.promoCny} · 折合 ${info.cnyEquivRub} ₽`
    : `折合 ${info.cnyEquivRub} ₽`;
  const rubIco = `<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>`;
  const wechatIco = `<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`;
  const alipayIco = `<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 8h10"/><path d="M12 6v5"/><path d="M8 15c2.2-2.2 5.6-2.2 8 0"/><path d="M15 11c-1.5 3.2-4.2 5.2-7.5 5.5"/></svg>`;

  if (gridEl) {
    gridEl.innerHTML = `
      <button type="button" class="cp-channel-btn is-rub" onclick="submitConfirmPaidQuick('卢布转账')">
        <span class="cp-channel-left">
          <span class="cp-channel-ico">${rubIco}</span>
          <span>
            <div class="cp-channel-title">俄卡转账 / SBP（卢布）</div>
            <div class="cp-channel-sub">记入「卢布转账」实收营业额</div>
          </span>
        </span>
        <span class="cp-channel-right">
          <div class="cp-channel-amt">${info.rubAmt} ₽</div>
          <div class="cp-channel-save">${rubSaveTxt}</div>
        </span>
      </button>
      <button type="button" class="cp-channel-btn is-wechat" onclick="submitConfirmPaidQuick('微信')">
        <span class="cp-channel-left">
          <span class="cp-channel-ico">${wechatIco}</span>
          <span>
            <div class="cp-channel-title">微信支付（人民币）</div>
            <div class="cp-channel-sub">记入「微信」原币 ¥，并按汇率 ${info.fx} 折算入账</div>
          </span>
        </span>
        <span class="cp-channel-right">
          <div class="cp-channel-amt">¥ ${info.cnyAmt}</div>
          <div class="cp-channel-save">${cnySaveTxt}</div>
        </span>
      </button>
      <button type="button" class="cp-channel-btn is-alipay" onclick="submitConfirmPaidQuick('支付宝')">
        <span class="cp-channel-left">
          <span class="cp-channel-ico">${alipayIco}</span>
          <span>
            <div class="cp-channel-title">支付宝（人民币）</div>
            <div class="cp-channel-sub">记入「支付宝」原币 ¥，并按汇率 ${info.fx} 折算入账</div>
          </span>
        </span>
        <span class="cp-channel-right">
          <div class="cp-channel-amt">¥ ${info.cnyAmt}</div>
          <div class="cp-channel-save">${cnySaveTxt}</div>
        </span>
      </button>
    `;
  }

  const customPanel = document.getElementById("cpCustomPanel");
  if (customPanel && customPanel.style.display !== "none") {
    onConfirmPaidCustomMethodChange();
  }
}

function openConfirmPaidModal(id) {
  const target = latestOrdersById.get(Number(id)) || null;
  if (!target) {
    alert("未找到该订单，请刷新页面后重试");
    return;
  }
  confirmPaidOrderId = Number(id);
  confirmPaidOrderSnapshot = target;
  const info = getOrderConfirmPaidAmounts(target, "promo");
  confirmPaidPriceMode = info.hasAnyPromo ? "promo" : "original";
  confirmPaidSubmitting = false;

  const customPanel = document.getElementById("cpCustomPanel");
  if (customPanel) customPanel.style.display = "none";
  renderConfirmPaidModalBody();

  const modal = document.getElementById("confirmPaidModal");
  if (modal) modal.classList.add("open");
}

async function submitConfirmPaidQuick(channel) {
  if (confirmPaidSubmitting || !confirmPaidOrderId || !confirmPaidOrderSnapshot) return;
  const errEl = document.getElementById("cpErrorMsg");
  if (errEl) errEl.textContent = "";
  confirmPaidSubmitting = true;
  document.querySelectorAll("#cpChannelGrid .cp-channel-btn").forEach(b => { b.disabled = true; });
  try {
    const info = getOrderConfirmPaidAmounts(confirmPaidOrderSnapshot, confirmPaidPriceMode);
    const paidAtIso = new Date().toISOString();
    const patchBody = { is_paid: true, paid_at: paidAtIso };
    if (channel === "微信" || channel === "支付宝") {
      patchBody.payment_method = channel;
      patchBody.pay_currency = "CNY";
      patchBody.paid_amount_cny = info.cnyAmt;
      patchBody.fx_rate = info.fx;
      patchBody.paid_amount_rub = roundAdminMoney2(info.cnyAmt * info.fx);
    } else {
      patchBody.payment_method = channel || "卢布转账";
      patchBody.pay_currency = "RUB";
      patchBody.paid_amount_rub = info.rubAmt;
      patchBody.paid_amount_cny = null;
      patchBody.fx_rate = null;
    }
    const r = await executeAdminConfirmPaidPatch(confirmPaidOrderId, confirmPaidOrderSnapshot, patchBody);
    if (!r.ok) {
      if (errEl) errEl.textContent = `确认收款失败：${r.error}`;
      return;
    }
    closeConfirmPaidModal();
  } finally {
    confirmPaidSubmitting = false;
    document.querySelectorAll("#cpChannelGrid .cp-channel-btn").forEach(b => { b.disabled = false; });
  }
}

async function submitConfirmPaidCustom() {
  if (confirmPaidSubmitting || !confirmPaidOrderId || !confirmPaidOrderSnapshot) return;
  const errEl = document.getElementById("cpErrorMsg");
  const btn = document.getElementById("btnCpCustomSubmit");
  if (errEl) errEl.textContent = "";

  const method = (document.getElementById("cpCustomMethod")?.value || "卢布转账").trim();
  const amtNum = parseFloat(document.getElementById("cpCustomAmount")?.value || "");
  const isCny = method === "微信" || method === "支付宝";
  if (!Number.isFinite(amtNum) || amtNum <= 0) {
    if (errEl) errEl.textContent = "请填写有效的实际收款金额（大于 0）";
    return;
  }
  let fxNum = 0;
  if (isCny) {
    fxNum = parseFloat(document.getElementById("cpCustomFxRate")?.value || "");
    if (!Number.isFinite(fxNum) || fxNum <= 0) {
      if (errEl) errEl.textContent = "请填写有效的人民币结算汇率（大于 0）";
      return;
    }
  }

  confirmPaidSubmitting = true;
  if (btn) {
    btn.disabled = true;
    btn.textContent = "提交中...";
  }
  try {
    const paidAtIso = new Date().toISOString();
    const patchBody = { is_paid: true, paid_at: paidAtIso, payment_method: method };
    if (isCny) {
      patchBody.pay_currency = "CNY";
      patchBody.paid_amount_cny = roundAdminMoney2(amtNum);
      patchBody.fx_rate = Number(fxNum.toFixed(4));
      patchBody.paid_amount_rub = roundAdminMoney2(amtNum * fxNum);
    } else {
      patchBody.pay_currency = "RUB";
      patchBody.paid_amount_rub = roundAdminMoney2(amtNum);
      patchBody.paid_amount_cny = null;
      patchBody.fx_rate = null;
    }
    const r = await executeAdminConfirmPaidPatch(confirmPaidOrderId, confirmPaidOrderSnapshot, patchBody);
    if (!r.ok) {
      if (errEl) errEl.textContent = `确认收款失败：${r.error}`;
      return;
    }
    closeConfirmPaidModal();
  } finally {
    confirmPaidSubmitting = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = "按此金额确认收款";
    }
  }
}

async function confirmOrderPaid(id) {
  const paidAtIso = new Date().toISOString();
  const target = latestOrdersById.get(Number(id)) || null;
  const existingMethod = String(target?.payment_method || "").trim();

  // 1) 半自动模式下，收款机已精准核验到账：一键直通确认，自动落库渠道与实收卢布/人民币金额，无需弹窗
  if (target && target.pay_match_status === "matched") {
    const patchBody = { is_paid: true, paid_at: paidAtIso };
    if (!existingMethod) {
      const ch = String(target.pay_matched_channel || "").trim();
      const cur = String(target.pay_matched_currency || "").toUpperCase();
      const amt = roundAdminMoney2(target.pay_matched_amount || 0);
      if (cur === "CNY" && amt > 0) {
        const usedFx = Number(target.pay_promo_fx_rate || 0) > 0 ? Number(target.pay_promo_fx_rate) : getDefaultShopFxRate();
        patchBody.payment_method = ch === "微信" ? "微信" : "支付宝";
        patchBody.pay_currency = "CNY";
        patchBody.paid_amount_cny = amt;
        patchBody.fx_rate = usedFx;
        patchBody.paid_amount_rub = roundAdminMoney2(amt * usedFx);
      } else if (cur === "RUB" && amt > 0) {
        patchBody.payment_method = "卢布转账";
        patchBody.pay_currency = "RUB";
        patchBody.paid_amount_rub = amt;
      }
    }
    const r = await executeAdminConfirmPaidPatch(id, target, patchBody);
    if (!r.ok) alert(`操作失败：${r.error}`);
    return;
  }

  // 2) 线上订单或尚未指定支付渠道的未付单：弹出一步选渠道弹窗，自动带入立减后实收金额
  const modalEl = document.getElementById("confirmPaidModal");
  const needChannelModal = Boolean(target && modalEl && (!isPosOrderRecord(target) || !existingMethod));
  if (needChannelModal) {
    openConfirmPaidModal(id);
    return;
  }

  // 3) 已有明确支付方式的 POS 未付单：直接确认收款
  const r = await executeAdminConfirmPaidPatch(id, target, { is_paid: true, paid_at: paidAtIso });
  if (!r.ok) alert(`操作失败：${r.error}`);
}

// ================= 统计分析（周内均值 / 时段波峰波谷 / 菜品饼图与 Top5 & Bottom5） =================
let analyticsDays = 30;
let analyticsHourMetric = "orders";
const ANALYTICS_WEEKDAY_LABELS = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
let analyticsSelectedWeekdays = null; // null = 周一~周日全选；否则为 Set<number>(1..7)
let analyticsWeekdayDropdownOpen = false;
let analyticsSelectedCategories = null; // null = 全选；否则为 Set<string>
let analyticsCatDropdownOpen = false;
let analyticsAvailableCategoryKeys = [];
const ANALYTICS_CAT_PIE_DEFAULT_NAMES = ["黄焖", "炒菜/凉菜"];
let analyticsCatPieSelected = null; // null = 默认仅分析「黄焖」「炒菜/凉菜」；否则为 Set<string>
let analyticsCatPieDropdownOpen = false;
let analyticsCatPieAvailableCategories = [];
let analyticsCatPieExcludedDishes = new Map(); // catKey -> Set<dishKey>（该菜系饼图中排除不参与分析的单品）
let analyticsCatPieDishDropdownKey = null; // 当前展开单品筛选下拉框的 catKey
let latestAnalyticsData = null;
let lastAnalyticsOrdersSig = "";
let isLoadingOrderAnalytics = false;

const ANALYTICS_PIE_PALETTE = [
  "#C86D14", "#EA580C", "#F59E0B", "#16A34A", "#0EA5E9", "#8B5CF6",
  "#EC4899", "#14B8A6", "#E11D48", "#2563EB", "#65A30D", "#D97706",
  "#7C3AED", "#0891B2", "#DC2626", "#059669", "#4F46E5", "#94A3B8"
];

function getStatDishKey(d) {
  if (d && d.dish_key) return String(d.dish_key);
  if (d && Number(d.dish_id || 0) > 0) return `id:${Number(d.dish_id)}`;
  return `name:${String(d && (d.name_zh || d.name_ru) || "unknown").trim().toLowerCase()}`;
}

function getAnalyticsWeekdaySelectedSet() {
  if (analyticsSelectedWeekdays === null) {
    return new Set([1, 2, 3, 4, 5, 6, 7]);
  }
  const next = new Set();
  analyticsSelectedWeekdays.forEach(d => {
    const n = Number(d);
    if (n >= 1 && n <= 7) next.add(n);
  });
  return next;
}

function getAnalyticsCatPieExcludedSet(catKey) {
  const existing = analyticsCatPieExcludedDishes.get(catKey);
  return existing ? new Set(existing) : new Set();
}

function getStatDishCategoryKey(d) {
  return String(d.category_zh || "").trim() || String(d.category_ru || "").trim() || "Другое";
}

function isDefaultCatPieCategory(cat) {
  if (!cat) return false;
  const norm = (s) => String(s || "").replace(/\s+/g, "").trim();
  const targets = new Set(ANALYTICS_CAT_PIE_DEFAULT_NAMES.map(norm));
  return targets.has(norm(cat.shortLabel)) || targets.has(norm(cat.key));
}

const HARD_EXCLUDED_MISC_EXACT_NAMES = new Set([
  "其他", "其它", "杂项", "其他项", "其它项", "其他项目", "其它项目",
  "其他费用", "其它费用", "其他金额", "其它金额", "其他补差", "其它补差",
  "补差", "补差价", "差价", "自定义", "自定义金额", "临时加价", "临时项",
  "другое", "прочее", "разное", "other", "others", "misc", "miscellaneous"
]);

function normalizeAnalyticsMiscName(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[\(\（\[\【].*?[\)\）\]\】]/g, "")
    .replace(/\b1\s*(?:rub|₽|р|r|руб|руб\.|卢布|元|块)\b/gi, "")
    .replace(/1\s*(?:rub|₽|р|руб|卢布|元|块)/gi, "")
    .replace(/[\s\-_·.,:：/\\]+/g, "")
    .trim();
}

function isHardExcludedMiscAnalyticsDish(d) {
  if (!d) return false;
  const rawNames = [d.name_zh, d.name_ru].map(x => String(x || "").trim()).filter(Boolean);
  if (rawNames.length === 0 && d.dish_key && String(d.dish_key).startsWith("name:")) {
    rawNames.push(String(d.dish_key).slice(5).trim());
  }
  const qty = Number(d.qty || 0);
  const revenue = Number(d.revenue || 0);
  const unitPrice = qty > 0 ? (revenue / qty) : (d.price != null ? Number(d.price) : null);
  const isOneRubUnit = unitPrice !== null && Number.isFinite(unitPrice) && unitPrice > 0 && unitPrice <= 1.05;

  for (const raw of rawNames) {
    const lower = raw.toLowerCase();
    const cleaned = normalizeAnalyticsMiscName(raw);
    if (cleaned && HARD_EXCLUDED_MISC_EXACT_NAMES.has(cleaned)) {
      return true;
    }
    const hasMiscKeyword = /(?:其他|其它|杂项|补差|自定义金额|другое|прочее|разное|\bother\b|\bmisc\b)/i.test(lower);
    const mentionsOneRub = /(?:^|[^\d])1\s*(?:rub|₽|р|руб|卢布|元|块)/i.test(lower);
    if (hasMiscKeyword && (isOneRubUnit || mentionsOneRub)) {
      return true;
    }
  }
  return false;
}

function buildAnalyticsDishCategories(dishStats) {
  const rawDishes = Array.isArray(dishStats) ? dishStats : [];
  const hardExcludedCount = rawDishes.filter(d => isHardExcludedMiscAnalyticsDish(d)).length;
  const eligibleDishes = rawDishes.filter(d => !isHardExcludedMiscAnalyticsDish(d));
  const excludedCount = eligibleDishes.filter(d => d.include_in_stats === false).length;
  const allDishes = eligibleDishes.filter(d => d.include_in_stats !== false);
  const catMap = new Map();
  allDishes.forEach(d => {
    const key = getStatDishCategoryKey(d);
    if (!catMap.has(key)) {
      const ru = String(d.category_ru || "").trim();
      const shortLabel = String(d.category_zh || "").trim() || key;
      catMap.set(key, {
        key,
        shortLabel,
        label: d.category_zh ? (ru && ru !== key ? `${d.category_zh} / ${ru}` : d.category_zh) : key,
        qty: 0,
        revenue: 0
      });
    }
    const row = catMap.get(key);
    row.qty += Number(d.qty || 0);
    row.revenue += Number(d.revenue || 0);
  });
  const categories = Array.from(catMap.values()).sort((a, b) => (b.qty - a.qty) || a.label.localeCompare(b.label, "zh-CN"));
  const allCatKeys = categories.map(c => c.key);
  return { rawDishes, hardExcludedCount, excludedCount, allDishes, catMap, categories, allCatKeys };
}

function buildDonutPieSvg(slices, totalSoldQty, palette, opts = {}) {
  const cx = opts.cx || 104;
  const cy = opts.cy || 104;
  const r = opts.r || 86;
  const innerR = opts.innerR || 46;
  const emptyText = opts.emptyText || "暂无销量";
  const centerTitle = opts.centerTitle || "总销量";
  if (opts.forceEmptyText) {
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#F3EAE0"/><circle cx="${cx}" cy="${cy}" r="${innerR}" fill="#fff"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="12" fill="#9A8470">${escHtml(opts.forceEmptyText)}</text>`;
  }
  if (totalSoldQty <= 0 || !slices || slices.length === 0) {
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#F3EAE0"/><circle cx="${cx}" cy="${cy}" r="${innerR}" fill="#fff"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="12" fill="#9A8470">${escHtml(emptyText)}</text>`;
  }
  if (slices.length === 1) {
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${palette[0]}"/><circle cx="${cx}" cy="${cy}" r="${innerR}" fill="#fff"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="13" font-weight="800" fill="#2C1E14">${totalSoldQty}份</text>`;
  }
  let svg = "";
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
    svg += `<path d="${d}" fill="${palette[idx % palette.length]}" stroke="#fff" stroke-width="1.5"/>`;
    angle = nextAngle;
  });
  svg += `<text x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="11" fill="#786452">${escHtml(centerTitle)}</text>`;
  svg += `<text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="14" font-weight="800" fill="#2C1E14">${totalSoldQty} 份</text>`;
  return svg;
}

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

function getAnalyticsCatPieSelectedSet(categories) {
  const list = Array.isArray(categories) ? categories : [];
  if (analyticsCatPieSelected === null) {
    return new Set(list.filter(isDefaultCatPieCategory).map(c => c.key));
  }
  const keySet = new Set(list.map(c => c.key));
  const next = new Set();
  analyticsCatPieSelected.forEach(k => {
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

function positionAnalyticsDropdownMenu(wrap) {
  if (!wrap || typeof window === "undefined") return;
  const menu = wrap.querySelector(".analytics-cat-menu");
  if (!menu) return;
  menu.style.position = "";
  menu.style.left = "";
  menu.style.right = "";
  menu.style.top = "";
  menu.style.bottom = "";
  menu.style.width = "";
  if (!wrap.classList.contains("open")) return;

  const winW = Number(window.innerWidth) || 0;
  const docW = (document.documentElement && Number(document.documentElement.clientWidth)) || 0;
  const vw = (winW && docW) ? Math.min(winW, docW) : (docW || winW || 375);
  // 手机与窄屏（<= 768px）：完全交由 CSS fixed 底部抽屉渲染，杜绝任何左右截断
  if (vw <= 768) return;

  const vh = (document.documentElement && Number(document.documentElement.clientHeight)) || Number(window.innerHeight) || 700;
  const margin = 12;
  const trigger = wrap.querySelector(".analytics-cat-trigger") || wrap;
  const triggerRect = trigger.getBoundingClientRect();

  menu.style.position = "fixed";
  menu.style.right = "auto";
  menu.style.bottom = "auto";
  menu.style.left = `${margin}px`;
  menu.style.top = `${margin}px`;

  const menuRect = menu.getBoundingClientRect();
  const maxAllowedW = Math.max(200, vw - margin * 2);
  const menuW = Math.min(menuRect.width || 280, maxAllowedW);
  const menuH = menuRect.height || 260;

  let targetLeft = (triggerRect.right - menuW >= margin)
    ? (triggerRect.right - menuW)
    : triggerRect.left;
  targetLeft = Math.max(margin, Math.min(targetLeft, vw - margin - menuW));

  let targetTop = triggerRect.bottom + 6;
  if (targetTop + menuH > vh - margin && triggerRect.top - menuH - 6 >= margin) {
    targetTop = triggerRect.top - menuH - 6;
  }
  targetTop = Math.max(margin, Math.min(targetTop, vh - margin - Math.min(menuH, vh - margin * 2)));

  menu.style.left = `${Math.round(targetLeft)}px`;
  menu.style.top = `${Math.round(targetTop)}px`;
}

function positionOpenAnalyticsDropdowns() {
  if (typeof document === "undefined" || !document.querySelectorAll) return;
  const run = () => {
    document.querySelectorAll(".analytics-cat-dropdown.open").forEach(wrap => {
      positionAnalyticsDropdownMenu(wrap);
    });
  };
  run();
  if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(run);
  }
}

function syncDropdownOpenDom(wrapId, isOpen) {
  const wrap = document.getElementById(wrapId);
  if (wrap) {
    wrap.classList.toggle("open", isOpen);
    const btn = wrap.querySelector(".analytics-cat-trigger");
    if (btn) btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    positionAnalyticsDropdownMenu(wrap);
  }
}

function syncAllCatPieDishDropdownsDom() {
  if (typeof document === "undefined" || !document.querySelectorAll) return;
  document.querySelectorAll(".cat-pie-dish-dropdown").forEach(wrap => {
    const key = wrap.dataset ? wrap.dataset.catKey : "";
    const isOpen = analyticsCatPieDishDropdownKey !== null && key === analyticsCatPieDishDropdownKey;
    wrap.classList.toggle("open", isOpen);
    const btn = wrap.querySelector(".analytics-cat-trigger");
    if (btn) btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    positionAnalyticsDropdownMenu(wrap);
  });
}

function closeAllAnalyticsDropdowns(except) {
  if (except !== "cat" && analyticsCatDropdownOpen) {
    analyticsCatDropdownOpen = false;
    syncDropdownOpenDom("analyticsCatDropdownWrap", false);
  }
  if (except !== "catPie" && analyticsCatPieDropdownOpen) {
    analyticsCatPieDropdownOpen = false;
    syncDropdownOpenDom("analyticsCatPieDropdownWrap", false);
  }
  if (except !== "weekday" && analyticsWeekdayDropdownOpen) {
    analyticsWeekdayDropdownOpen = false;
    syncDropdownOpenDom("analyticsWeekdayDropdownWrap", false);
  }
  if (except !== "catPieDish" && analyticsCatPieDishDropdownKey !== null) {
    analyticsCatPieDishDropdownKey = null;
    syncAllCatPieDishDropdownsDom();
  }
}

function toggleAnalyticsCatDropdown(ev) {
  if (ev) ev.stopPropagation();
  const nextOpen = !analyticsCatDropdownOpen;
  closeAllAnalyticsDropdowns("cat");
  analyticsCatDropdownOpen = nextOpen;
  syncDropdownOpenDom("analyticsCatDropdownWrap", analyticsCatDropdownOpen);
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

function toggleAnalyticsCatPieDropdown(ev) {
  if (ev) ev.stopPropagation();
  const nextOpen = !analyticsCatPieDropdownOpen;
  closeAllAnalyticsDropdowns("catPie");
  analyticsCatPieDropdownOpen = nextOpen;
  syncDropdownOpenDom("analyticsCatPieDropdownWrap", analyticsCatPieDropdownOpen);
}

function toggleAnalyticsCatPieItem(catKey, checked) {
  const list = analyticsCatPieAvailableCategories || [];
  const next = getAnalyticsCatPieSelectedSet(list);
  if (checked) {
    next.add(catKey);
  } else {
    next.delete(catKey);
  }
  analyticsCatPieSelected = next;
  analyticsCatPieDropdownOpen = true;
  const listEl = document.getElementById("analyticsCatPieMenuList");
  const prevScrollTop = listEl ? listEl.scrollTop : 0;
  if (latestAnalyticsData) renderOrderAnalytics();
  const nextListEl = document.getElementById("analyticsCatPieMenuList");
  if (nextListEl && prevScrollTop > 0) nextListEl.scrollTop = prevScrollTop;
}

function selectAllAnalyticsCatPie(selectAll) {
  const list = analyticsCatPieAvailableCategories || [];
  analyticsCatPieSelected = selectAll ? new Set(list.map(c => c.key)) : new Set();
  analyticsCatPieDropdownOpen = true;
  const listEl = document.getElementById("analyticsCatPieMenuList");
  const prevScrollTop = listEl ? listEl.scrollTop : 0;
  if (latestAnalyticsData) renderOrderAnalytics();
  const nextListEl = document.getElementById("analyticsCatPieMenuList");
  if (nextListEl && prevScrollTop > 0) nextListEl.scrollTop = prevScrollTop;
}

function resetDefaultAnalyticsCatPie() {
  analyticsCatPieSelected = null;
  analyticsCatPieDropdownOpen = true;
  const listEl = document.getElementById("analyticsCatPieMenuList");
  const prevScrollTop = listEl ? listEl.scrollTop : 0;
  if (latestAnalyticsData) renderOrderAnalytics();
  const nextListEl = document.getElementById("analyticsCatPieMenuList");
  if (nextListEl && prevScrollTop > 0) nextListEl.scrollTop = prevScrollTop;
}

function toggleAnalyticsWeekdayDropdown(ev) {
  if (ev) ev.stopPropagation();
  const nextOpen = !analyticsWeekdayDropdownOpen;
  closeAllAnalyticsDropdowns("weekday");
  analyticsWeekdayDropdownOpen = nextOpen;
  syncDropdownOpenDom("analyticsWeekdayDropdownWrap", analyticsWeekdayDropdownOpen);
}

function toggleAnalyticsWeekdayItem(dow, checked) {
  const d = Number(dow);
  if (!(d >= 1 && d <= 7)) return;
  const next = getAnalyticsWeekdaySelectedSet();
  if (checked) {
    next.add(d);
  } else {
    next.delete(d);
  }
  analyticsSelectedWeekdays = next.size === 7 ? null : next;
  analyticsWeekdayDropdownOpen = true;
  if (latestAnalyticsData) renderOrderAnalytics();
}

function selectAnalyticsWeekdaysPreset(mode) {
  if (mode === "all") {
    analyticsSelectedWeekdays = null;
  } else if (mode === "workday") {
    analyticsSelectedWeekdays = new Set([1, 2, 3, 4, 5]);
  } else if (mode === "weekend") {
    analyticsSelectedWeekdays = new Set([6, 7]);
  } else {
    analyticsSelectedWeekdays = new Set();
  }
  analyticsWeekdayDropdownOpen = true;
  if (latestAnalyticsData) renderOrderAnalytics();
}

function toggleAnalyticsCatPieDishDropdown(ev, catKey) {
  if (ev) ev.stopPropagation();
  const key = String(catKey || "");
  const nextKey = analyticsCatPieDishDropdownKey === key ? null : key;
  closeAllAnalyticsDropdowns("catPieDish");
  analyticsCatPieDishDropdownKey = nextKey;
  syncAllCatPieDishDropdownsDom();
}

function findCatPieDishListEl(catKey) {
  if (typeof document === "undefined" || !document.querySelectorAll) return null;
  const wraps = document.querySelectorAll(".cat-pie-dish-dropdown");
  for (let i = 0; i < wraps.length; i++) {
    if (wraps[i].dataset && wraps[i].dataset.catKey === catKey) {
      return wraps[i].querySelector(".analytics-cat-list");
    }
  }
  return null;
}

function toggleAnalyticsCatPieDishItem(catKey, dishKey, checked) {
  const key = String(catKey || "");
  const dKey = String(dishKey || "");
  if (!key || !dKey) return;
  const excluded = getAnalyticsCatPieExcludedSet(key);
  if (checked) {
    excluded.delete(dKey);
  } else {
    excluded.add(dKey);
  }
  if (excluded.size === 0) {
    analyticsCatPieExcludedDishes.delete(key);
  } else {
    analyticsCatPieExcludedDishes.set(key, excluded);
  }
  analyticsCatPieDishDropdownKey = key;
  const prevList = findCatPieDishListEl(key);
  const prevScrollTop = prevList ? prevList.scrollTop : 0;
  if (latestAnalyticsData) renderOrderAnalytics();
  const nextList = findCatPieDishListEl(key);
  if (nextList && prevScrollTop > 0) nextList.scrollTop = prevScrollTop;
}

function selectAllAnalyticsCatPieDishes(catKey, includeAll) {
  const key = String(catKey || "");
  if (!key) return;
  if (includeAll) {
    analyticsCatPieExcludedDishes.delete(key);
  } else {
    const rawDishes = latestAnalyticsData && Array.isArray(latestAnalyticsData.dish_stats) ? latestAnalyticsData.dish_stats : [];
    const { allDishes } = buildAnalyticsDishCategories(rawDishes);
    const allKeys = allDishes
      .filter(d => getStatDishCategoryKey(d) === key && Number(d.qty || 0) > 0)
      .map(getStatDishKey);
    analyticsCatPieExcludedDishes.set(key, new Set(allKeys));
  }
  analyticsCatPieDishDropdownKey = key;
  const prevList = findCatPieDishListEl(key);
  const prevScrollTop = prevList ? prevList.scrollTop : 0;
  if (latestAnalyticsData) renderOrderAnalytics();
  const nextList = findCatPieDishListEl(key);
  if (nextList && prevScrollTop > 0) nextList.scrollTop = prevScrollTop;
}

if (typeof document !== "undefined" && !window.__analyticsCatDropdownOutsideBound) {
  window.__analyticsCatDropdownOutsideBound = true;
  let lastAnalyticsCompact = typeof window !== "undefined" && window.innerWidth <= 640;
  window.addEventListener("resize", () => {
    const nextCompact = window.innerWidth <= 640;
    if (nextCompact !== lastAnalyticsCompact) {
      lastAnalyticsCompact = nextCompact;
      if (latestAnalyticsData) renderOrderAnalytics();
    }
    positionOpenAnalyticsDropdowns();
  });
  window.addEventListener("scroll", () => {
    if (analyticsCatDropdownOpen || analyticsCatPieDropdownOpen || analyticsWeekdayDropdownOpen || analyticsCatPieDishDropdownKey !== null) {
      document.querySelectorAll(".analytics-cat-dropdown.open").forEach(positionAnalyticsDropdownMenu);
    }
  }, { passive: true });
  document.addEventListener("click", (ev) => {
    if (analyticsCatDropdownOpen) {
      const wrap = document.getElementById("analyticsCatDropdownWrap");
      if (!wrap || !wrap.contains(ev.target)) {
        analyticsCatDropdownOpen = false;
        syncDropdownOpenDom("analyticsCatDropdownWrap", false);
      }
    }
    if (analyticsCatPieDropdownOpen) {
      const wrap = document.getElementById("analyticsCatPieDropdownWrap");
      if (!wrap || !wrap.contains(ev.target)) {
        analyticsCatPieDropdownOpen = false;
        syncDropdownOpenDom("analyticsCatPieDropdownWrap", false);
      }
    }
    if (analyticsWeekdayDropdownOpen) {
      const wrap = document.getElementById("analyticsWeekdayDropdownWrap");
      if (!wrap || !wrap.contains(ev.target)) {
        analyticsWeekdayDropdownOpen = false;
        syncDropdownOpenDom("analyticsWeekdayDropdownWrap", false);
      }
    }
    if (analyticsCatPieDishDropdownKey !== null) {
      let insideOpen = false;
      if (document.querySelectorAll) {
        document.querySelectorAll(".cat-pie-dish-dropdown.open").forEach(w => {
          if (w.contains(ev.target)) insideOpen = true;
        });
      }
      if (!insideOpen) {
        analyticsCatPieDishDropdownKey = null;
        syncAllCatPieDishDropdownsDom();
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
            <h3>${pencilIcon('chart-bar')} 统计分析服务暂不可用</h3>
            <p style="font-size:13px;color:#78350F;line-height:1.6;">请刷新页面重试，如持续异常请联系系统管理员。</p>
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

function formatCompactChartVal(val) {
  const n = Number(val || 0);
  if (Math.abs(n) >= 10000) {
    return `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(n));
}

function renderWeekdayBarChart(weekdayStats) {
  const dayNames = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
  const list = Array.isArray(weekdayStats) && weekdayStats.length === 7
    ? weekdayStats
    : [1, 2, 3, 4, 5, 6, 7].map(d => ({ dow: d, days_count: 0, avg_revenue: 0, avg_orders: 0 }));

  const isCompactMobile = typeof window !== "undefined" && window.innerWidth <= 640;
  const vals = list.map(x => Number(x.avg_revenue || 0));
  const maxVal = Math.max(100, ...vals);
  const nonZeroVals = vals.filter(v => v > 0);
  const peakVal = nonZeroVals.length ? Math.max(...nonZeroVals) : -1;
  const lowVal = nonZeroVals.length > 1 ? Math.min(...nonZeroVals) : -1;

  const W = isCompactMobile ? 340 : 640;
  const H = isCompactMobile ? 212 : 228;
  const padL = isCompactMobile ? 36 : 48;
  const padR = isCompactMobile ? 8 : 16;
  const padT = isCompactMobile ? 24 : 26;
  const padB = isCompactMobile ? 42 : 46;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const step = chartW / 7;
  const barW = isCompactMobile ? Math.min(26, step * 0.6) : Math.min(44, step * 0.56);

  let gridSvg = "";
  [0, 0.25, 0.5, 0.75, 1].forEach(ratio => {
    const y = (padT + chartH * (1 - ratio)).toFixed(1);
    const labelVal = isCompactMobile ? formatCompactChartVal(maxVal * ratio) : String(Math.round(maxVal * ratio));
    gridSvg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#F3EAE0" stroke-width="1"/>`;
    gridSvg += `<text x="${padL - 5}" y="${Number(y) + 3.5}" text-anchor="end" font-size="${isCompactMobile ? 9.5 : 10.5}" fill="#9A8470">${labelVal}</text>`;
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
    barsSvg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="${isCompactMobile ? 4 : 6}" fill="${fill}"/>`;
    if (val > 0) {
      const valText = isCompactMobile
        ? `${formatCompactChartVal(val)}₽`
        : `${isPeak ? '🔥' : ''}${val}₽`;
      barsSvg += `<text x="${cx.toFixed(1)}" y="${Math.max(13, y - 5).toFixed(1)}" text-anchor="middle" font-size="${isCompactMobile ? 9.5 : 11}" font-weight="800" fill="${isPeak ? '#A6530A' : '#5C432D'}">${valText}</text>`;
    }
    barsSvg += `<text x="${cx.toFixed(1)}" y="${padT + chartH + (isCompactMobile ? 16 : 17)}" text-anchor="middle" font-size="${isCompactMobile ? 10.5 : 12}" font-weight="700" fill="#2C1E14">${dayNames[item.dow] || ""}</text>`;
    barsSvg += `<text x="${cx.toFixed(1)}" y="${padT + chartH + (isCompactMobile ? 30 : 33)}" text-anchor="middle" font-size="${isCompactMobile ? 9 : 10.5}" fill="#786452">${Number(item.avg_orders || 0)}${isCompactMobile ? "单" : "单/天"}</text>`;
  });

  return `
    <div class="chart-svg-wrap">
      <svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${isCompactMobile ? "100%" : "640px"};height:auto;display:block;margin:0 auto;">
        ${gridSvg}
        ${barsSvg}
      </svg>
    </div>
  `;
}

function formatAnalyticsWeekdayLabel(selectedSet) {
  const arr = [1, 2, 3, 4, 5, 6, 7].filter(d => selectedSet.has(d));
  if (arr.length === 7) return "全部星期（周一~周日）";
  if (arr.length === 0) return "未选择星期（0/7）";
  if (arr.length === 5 && arr.every((d, i) => d === i + 1)) return "工作日（周一~周五）";
  if (arr.length === 2 && arr[0] === 6 && arr[1] === 7) return "周末（周六、周日）";
  if (arr.length <= 3) return `已选：${arr.map(d => ANALYTICS_WEEKDAY_LABELS[d]).join("、")}`;
  return `已选 ${arr.length}/7 天（${arr.slice(0, 2).map(d => ANALYTICS_WEEKDAY_LABELS[d]).join("、")}等）`;
}

function renderHourlyWaveChart(hourlyStats, hourlyByDow) {
  const hasDowData = Array.isArray(hourlyByDow) && hourlyByDow.length > 0;
  const selectedSet = getAnalyticsWeekdaySelectedSet();
  const selectedArr = [1, 2, 3, 4, 5, 6, 7].filter(d => selectedSet.has(d));
  let list = [];
  let scopeNoteHtml = "";

  if (hasDowData) {
    if (selectedArr.length === 0) {
      return `<p style="color:#64748b;font-size:13px;padding:14px 0;text-align:center;">请在右上角勾选至少一个星期（周一~周日）以查看对应时段的波峰波谷</p>`;
    }
    const dowMap = new Map();
    hourlyByDow.forEach(item => {
      const dow = Number(item && item.dow);
      if (dow >= 1 && dow <= 7) dowMap.set(dow, item);
    });
    let selectedDaysCount = 0;
    const hourAggMap = new Map();
    selectedArr.forEach(dow => {
      const row = dowMap.get(dow);
      if (!row) return;
      selectedDaysCount += Number(row.days_count || 0);
      const hours = Array.isArray(row.hours) ? row.hours : [];
      hours.forEach(h => {
        const hr = Number(h.hour);
        if (!Number.isFinite(hr)) return;
        if (!hourAggMap.has(hr)) hourAggMap.set(hr, { hour: hr, total_orders: 0, total_revenue: 0 });
        const acc = hourAggMap.get(hr);
        acc.total_orders += Number(h.total_orders || 0);
        acc.total_revenue += Number(h.total_revenue || 0);
      });
    });

    const scopeNames = selectedArr.length === 7
      ? "周一~周日"
      : selectedArr.map(d => ANALYTICS_WEEKDAY_LABELS[d]).join("、");

    if (selectedDaysCount <= 0) {
      return `<p style="color:#64748b;font-size:13px;padding:14px 0;text-align:center;">所选星期（${escHtml(scopeNames)}）在当前统计周期内暂无营业数据</p>`;
    }

    list = Array.from(hourAggMap.values())
      .sort((a, b) => a.hour - b.hour)
      .map(x => ({
        hour: x.hour,
        total_orders: x.total_orders,
        total_revenue: x.total_revenue,
        avg_orders: Number((x.total_orders / selectedDaysCount).toFixed(2)),
        avg_revenue: Math.round(x.total_revenue / selectedDaysCount)
      }));

    scopeNoteHtml = `<div class="hourly-scope-note">当前展示：<b>${escHtml(scopeNames)}</b>（共 <b>${selectedDaysCount}</b> 个有效营业日均值，按莫斯科时间 MSK 分时统计）</div>`;
  } else {
    list = Array.isArray(hourlyStats) && hourlyStats.length > 0 ? hourlyStats : [];
    scopeNoteHtml = "";
  }

  if (list.length === 0) {
    return `${scopeNoteHtml}<p style="color:#64748b;font-size:13px;padding:12px 0;">暂无时段分布数据</p>`;
  }
  const isCompactMobile = typeof window !== "undefined" && window.innerWidth <= 640;
  const isRev = analyticsHourMetric === "revenue";
  const vals = list.map(x => Number(isRev ? (x.avg_revenue || 0) : (x.avg_orders || 0)));
  const maxVal = Math.max(isRev ? 100 : 1, ...vals);
  const peakVal = Math.max(...vals);

  const W = isCompactMobile ? 340 : 640;
  const H = isCompactMobile ? 204 : 220;
  const padL = isCompactMobile ? 36 : 44;
  const padR = isCompactMobile ? 12 : 16;
  const padT = isCompactMobile ? 24 : 26;
  const padB = isCompactMobile ? 30 : 34;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const n = list.length;

  let gridSvg = "";
  [0, 0.25, 0.5, 0.75, 1].forEach(ratio => {
    const y = (padT + chartH * (1 - ratio)).toFixed(1);
    const rawVal = maxVal * ratio;
    const lbl = isRev
      ? (isCompactMobile ? formatCompactChartVal(rawVal) : String(Math.round(rawVal)))
      : rawVal.toFixed(1).replace(/\.0$/, "");
    gridSvg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#F3EAE0" stroke-width="1"/>`;
    gridSvg += `<text x="${padL - 5}" y="${Number(y) + 3.5}" text-anchor="end" font-size="${isCompactMobile ? 9.5 : 10.5}" fill="#9A8470">${lbl}</text>`;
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

  const mobileTickStep = n <= 6 ? 1 : (n <= 12 ? 2 : (n <= 18 ? 3 : 4));
  let dotsAndLabels = "";
  let peakLabelRendered = false;
  pts.forEach((p, idx) => {
    const isPeak = peakVal > 0 && p.v === peakVal;
    dotsAndLabels += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isPeak ? (isCompactMobile ? 4.5 : 5) : (isCompactMobile ? 3 : 3.5)}" fill="${isPeak ? '#DC2626' : '#C86D14'}" stroke="#fff" stroke-width="1.5"/>`;
    if (isPeak && p.v > 0 && !peakLabelRendered) {
      peakLabelRendered = true;
      const peakX = Math.max(padL + (isCompactMobile ? 34 : 32), Math.min(W - padR - (isCompactMobile ? 36 : 36), p.x));
      const peakText = isCompactMobile && isRev
        ? `峰值 ${formatCompactChartVal(p.v)}₽`
        : `峰值 ${p.v}${isRev ? '₽' : '单'}`;
      dotsAndLabels += `<text x="${peakX.toFixed(1)}" y="${Math.max(13, p.y - 8).toFixed(1)}" text-anchor="middle" font-size="${isCompactMobile ? 10 : 11}" font-weight="800" fill="#DC2626">${peakText}</text>`;
    }
    const showXLabel = isCompactMobile
      ? (idx === 0 || idx === n - 1 || (idx % mobileTickStep === 0 && (n - 1 - idx) >= Math.ceil(mobileTickStep / 2)))
      : (n <= 15 || idx % 2 === 0 || idx === n - 1);
    if (showXLabel) {
      dotsAndLabels += `<text x="${p.x.toFixed(1)}" y="${padT + chartH + (isCompactMobile ? 16 : 18)}" text-anchor="middle" font-size="${isCompactMobile ? 9.5 : 11}" fill="#5C432D">${p.hour}时</text>`;
    }
  });

  return `
    ${scopeNoteHtml}
    <div class="chart-svg-wrap">
      <svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${isCompactMobile ? "100%" : "640px"};height:auto;display:block;margin:0 auto;">
        ${gridSvg}
        ${areaPath ? `<path d="${areaPath}" fill="rgba(200,109,20,0.14)"/>` : ""}
        ${pts.length > 1 ? `<path d="${linePath}" fill="none" stroke="#C86D14" stroke-width="${isCompactMobile ? 2.2 : 2.6}" stroke-linejoin="round" stroke-linecap="round"/>` : ""}
        ${dotsAndLabels}
      </svg>
    </div>
  `;
}

function renderDishPieAndRankings(dishStats) {
  const { hardExcludedCount, excludedCount, allDishes, catMap, categories, allCatKeys } = buildAnalyticsDishCategories(dishStats);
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
    : allDishes.filter(d => selectedSet.has(getStatDishCategoryKey(d)));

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
      const key = getStatDishCategoryKey(d);
      const label = String(d.category_zh || "").trim() || key;
      if (!catTotals.has(key)) catTotals.set(key, { label, qty: 0, revenue: 0 });
      const row = catTotals.get(key);
      row.qty += Number(d.qty || 0);
      row.revenue += Number(d.revenue || 0);
    });
    rawSlices = Array.from(catTotals.values()).sort((a, b) => b.qty - a.qty);
  }

  const totalSoldQty = rawSlices.reduce((s, x) => s + x.qty, 0);
  const slices = rawSlices;

  const palette = ANALYTICS_PIE_PALETTE;
  const pieSvg = buildDonutPieSvg(slices, totalSoldQty, palette, {
    cx: 104,
    cy: 104,
    r: 86,
    innerR: 46,
    forceEmptyText: selectedCount === 0 ? "未选系列" : "",
    emptyText: "暂无销量",
    centerTitle: "总销量"
  });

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
        ${excludedCount > 0 ? `<div style="font-size:12px;color:#786452;margin-top:3px;">已按后台设置排除 <b>${excludedCount}</b> 道不参与菜品统计的项目，且系统永久排除「其他/其它」等 1₽ 杂项 <button type="button" class="btn btn-gray" style="padding:2px 8px;font-size:11px;margin-left:4px;" onclick="switchTab('menu')">去菜单调整 ›</button></div>` : `<div style="font-size:12px;color:#786452;margin-top:3px;">系统已永久排除「其他/其它」等 1₽ 杂项；可在「菜单管理」按单品或整系列排除其他项目</div>`}
      </div>
      <div id="analyticsCatDropdownWrap" class="analytics-cat-dropdown${analyticsCatDropdownOpen ? " open" : ""}">
        <button type="button" class="analytics-cat-trigger" aria-haspopup="true" aria-expanded="${analyticsCatDropdownOpen ? "true" : "false"}" onclick="toggleAnalyticsCatDropdown(event)">
          <span class="analytics-cat-trigger-text">${escHtml(triggerLabel)}</span>
          ${chevronSvg}
        </button>
        <div class="analytics-cat-backdrop" onclick="event.stopPropagation();closeAllAnalyticsDropdowns()"></div>
        <div class="analytics-cat-menu" onclick="event.stopPropagation()">
          <div class="analytics-cat-menu-head">
            <span>已选 <b>${selectedCount}</b> / ${totalCatCount} 项</span>
            <div class="analytics-cat-menu-actions">
              <button type="button" class="analytics-cat-action-btn" onclick="selectAllAnalyticsCategories(true)">全选</button>
              <button type="button" class="analytics-cat-action-btn" onclick="selectAllAnalyticsCategories(false)">清空</button>
              <button type="button" class="analytics-cat-done-btn" onclick="closeAllAnalyticsDropdowns()">完成</button>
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
        <div class="table-scroll-x">
          <table class="stats-table finance-compact-table" style="box-shadow:none;border-radius:0;">
            <thead><tr><th>菜品</th><th>销量</th><th>销售额</th></tr></thead>
            <tbody>${renderRankRows(top5, selectedCount === 0 ? "请先在右上角勾选菜品系列" : "暂无热销记录")}</tbody>
          </table>
        </div>
      </div>
      <div class="rank-box">
        <div class="rank-box-title cold">${pencilIcon('snowflake', true)} 销量最少前五名（仅在售菜品）</div>
        <div class="table-scroll-x">
          <table class="stats-table finance-compact-table" style="box-shadow:none;border-radius:0;">
            <thead><tr><th>菜品</th><th>销量</th><th>销售额</th></tr></thead>
            <tbody>${renderRankRows(bottom5, selectedCount === 0 ? "请先在右上角勾选菜品系列" : "暂无在售菜品")}</tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

function renderCategoryBreakdownPies(dishStats) {
  const { allDishes, categories } = buildAnalyticsDishCategories(dishStats);
  analyticsCatPieAvailableCategories = categories.map(c => ({ key: c.key, shortLabel: c.shortLabel }));

  const selectedSet = getAnalyticsCatPieSelectedSet(categories);
  if (analyticsCatPieSelected !== null) {
    analyticsCatPieSelected = selectedSet;
  }

  const totalCatCount = categories.length;
  const selectedCategories = categories.filter(c => selectedSet.has(c.key));
  const selectedCount = selectedCategories.length;
  const isAllSelected = totalCatCount > 0 && selectedCount === totalCatCount;

  let triggerLabel = "默认：黄焖、炒菜/凉菜";
  if (totalCatCount === 0) {
    triggerLabel = "暂无可选系列";
  } else if (isAllSelected) {
    triggerLabel = `全部系列（已选 ${totalCatCount}/${totalCatCount}）`;
  } else if (selectedCount === 0) {
    triggerLabel = `未选择系列（0/${totalCatCount}）`;
  } else if (selectedCount <= 2) {
    triggerLabel = `已选：${selectedCategories.map(c => c.shortLabel).join("、")}`;
  } else {
    triggerLabel = `已选 ${selectedCount}/${totalCatCount} 个系列`;
  }

  const chevronSvg = `<svg class="ui-ico sm analytics-cat-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
  const dropdownItemsHtml = categories.length > 0
    ? categories.map(c => {
        const checked = selectedSet.has(c.key);
        return `
          <label class="analytics-cat-item${checked ? " is-checked" : ""}">
            <input type="checkbox" data-cat-key="${escHtml(c.key)}" ${checked ? "checked" : ""} onchange="toggleAnalyticsCatPieItem(this.dataset.catKey, this.checked)" />
            <span class="analytics-cat-item-name">${escHtml(c.label)}</span>
            <span class="analytics-cat-item-qty">${c.qty}份</span>
          </label>
        `;
      }).join("")
    : `<div style="padding:12px;text-align:center;color:#9A8470;font-size:12.5px;">暂无可选系列</div>`;

  const palette = ANALYTICS_PIE_PALETTE;
  const cardsHtml = selectedCount === 0
    ? `<div class="cat-pie-empty">请在右上角下拉菜单勾选需要进行单品销量饼图分析的菜品系列</div>`
    : `<div class="cat-pie-grid">${selectedCategories.map(cat => {
        const allCatDishes = allDishes
          .filter(d => getStatDishCategoryKey(d) === cat.key && Number(d.qty || 0) > 0)
          .map(d => ({
            dishKey: getStatDishKey(d),
            label: d.name_zh || d.name_ru || "菜品",
            qty: Number(d.qty || 0),
            revenue: Number(d.revenue || 0)
          }))
          .sort((a, b) => (b.qty - a.qty) || (b.revenue - a.revenue));

        const excludedSet = getAnalyticsCatPieExcludedSet(cat.key);
        const activeCatDishes = allCatDishes.filter(d => !excludedSet.has(d.dishKey));
        const totalDishCount = allCatDishes.length;
        const includedDishCount = activeCatDishes.length;
        const excludedDishCount = totalDishCount - includedDishCount;
        const isDishMenuOpen = analyticsCatPieDishDropdownKey === cat.key;

        const catTotalQty = activeCatDishes.reduce((s, x) => s + x.qty, 0);
        const catTotalRev = activeCatDishes.reduce((s, x) => s + x.revenue, 0);
        const slices = activeCatDishes;

        const pieSvg = buildDonutPieSvg(slices, catTotalQty, palette, {
          cx: 90,
          cy: 90,
          r: 74,
          innerR: 40,
          forceEmptyText: totalDishCount > 0 && includedDishCount === 0 ? "已全部排除" : "",
          emptyText: "暂无销量",
          centerTitle: "系列销量"
        });

        const legendHtml = slices.length > 0
          ? slices.map((sl, idx) => {
              const pct = catTotalQty > 0 ? ((sl.qty / catTotalQty) * 100).toFixed(1) : "0.0";
              return `
                <div class="pie-legend-row">
                  <div style="display:flex;align-items:center;gap:7px;min-width:0;">
                    <span class="pie-dot" style="background:${palette[idx % palette.length]};"></span>
                    <span style="font-weight:700;color:#2C1E14;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escHtml(sl.label)}">${escHtml(sl.label)}</span>
                  </div>
                  <div style="white-space:nowrap;font-weight:700;color:#5C432D;">${sl.qty}份 (${pct}%) · ${Math.round(sl.revenue)}₽</div>
                </div>
              `;
            }).join("")
          : `<div style="color:#64748b;font-size:12.5px;">${totalDishCount > 0 && includedDishCount === 0 ? "已排除本系列全部菜品，请在上方下拉菜单重新勾选参与分析的菜品" : "该系列在当前统计周期内暂无已售菜品"}</div>`;

        let dishFilterBtnLabel = "筛选菜品（全部参与）";
        if (totalDishCount === 0) {
          dishFilterBtnLabel = "暂无已售菜品";
        } else if (includedDishCount === 0) {
          dishFilterBtnLabel = `已全部排除（0/${totalDishCount}）`;
        } else if (excludedDishCount > 0) {
          dishFilterBtnLabel = `已排除 ${excludedDishCount} 道菜`;
        }

        const dishFilterItemsHtml = totalDishCount > 0
          ? allCatDishes.map(d => {
              const checked = !excludedSet.has(d.dishKey);
              return `
                <label class="analytics-cat-item${checked ? " is-checked" : ""}">
                  <input type="checkbox" data-cat-key="${escHtml(cat.key)}" data-dish-key="${escHtml(d.dishKey)}" ${checked ? "checked" : ""} onchange="toggleAnalyticsCatPieDishItem(this.dataset.catKey, this.dataset.dishKey, this.checked)" />
                  <span class="analytics-cat-item-name">${escHtml(d.label)}</span>
                  <span class="analytics-cat-item-qty">${d.qty}份</span>
                </label>
              `;
            }).join("")
          : `<div style="padding:12px;text-align:center;color:#9A8470;font-size:12px;">暂无已售菜品</div>`;

        return `
          <div class="cat-pie-card" data-cat-pie-key="${escHtml(cat.key)}">
            <div class="cat-pie-card-head">
              <div class="cat-pie-card-title">${escHtml(cat.label)}</div>
              <div class="cat-pie-card-controls">
                <span class="cat-pie-card-meta">${catTotalQty} 份 · ${Math.round(catTotalRev)} ₽</span>
                ${totalDishCount > 0 ? `
                  <div class="analytics-cat-dropdown cat-pie-dish-dropdown${isDishMenuOpen ? " open" : ""}" data-cat-key="${escHtml(cat.key)}">
                    <button type="button" class="analytics-cat-trigger cat-pie-dish-trigger${excludedDishCount > 0 ? " has-excluded" : ""}" data-cat-key="${escHtml(cat.key)}" aria-haspopup="true" aria-expanded="${isDishMenuOpen ? "true" : "false"}" onclick="toggleAnalyticsCatPieDishDropdown(event, this.dataset.catKey)">
                      <span class="analytics-cat-trigger-text">${escHtml(dishFilterBtnLabel)}</span>
                      ${chevronSvg}
                    </button>
                    <div class="analytics-cat-backdrop" onclick="event.stopPropagation();closeAllAnalyticsDropdowns()"></div>
                    <div class="analytics-cat-menu" onclick="event.stopPropagation()">
                      <div class="analytics-cat-menu-head">
                        <span>参与 <b>${includedDishCount}</b> / ${totalDishCount} 道</span>
                        <div class="analytics-cat-menu-actions">
                          <button type="button" class="analytics-cat-action-btn" data-cat-key="${escHtml(cat.key)}" onclick="selectAllAnalyticsCatPieDishes(this.dataset.catKey, true)">全部参与</button>
                          <button type="button" class="analytics-cat-action-btn" data-cat-key="${escHtml(cat.key)}" onclick="selectAllAnalyticsCatPieDishes(this.dataset.catKey, false)">清空</button>
                          <button type="button" class="analytics-cat-done-btn" onclick="closeAllAnalyticsDropdowns()">完成</button>
                        </div>
                      </div>
                      <div class="analytics-cat-list">
                        ${dishFilterItemsHtml}
                      </div>
                      <div class="analytics-cat-menu-foot">取消勾选某道菜即可将其排除出本系列饼图分析</div>
                    </div>
                  </div>
                ` : ""}
              </div>
            </div>
            <div class="cat-pie-card-body">
              <svg viewBox="0 0 180 180" width="164" height="164" style="flex-shrink:0;">${pieSvg}</svg>
              <div class="cat-pie-legend">${legendHtml}</div>
            </div>
          </div>
        `;
      }).join("")}</div>`;

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:4px;">
      <div>
        <h3 style="margin:0;">${pencilIcon('pie-chart')} 各菜品系列单品销量占比</h3>
        <div style="font-size:12px;color:#786452;margin-top:3px;">针对勾选的系列各自生成独立饼图，直观查看系列内每道菜的销量分布（默认仅分析「黄焖」「炒菜/凉菜」）</div>
      </div>
      <div id="analyticsCatPieDropdownWrap" class="analytics-cat-dropdown${analyticsCatPieDropdownOpen ? " open" : ""}">
        <button type="button" class="analytics-cat-trigger" aria-haspopup="true" aria-expanded="${analyticsCatPieDropdownOpen ? "true" : "false"}" onclick="toggleAnalyticsCatPieDropdown(event)">
          <span class="analytics-cat-trigger-text">${escHtml(triggerLabel)}</span>
          ${chevronSvg}
        </button>
        <div class="analytics-cat-backdrop" onclick="event.stopPropagation();closeAllAnalyticsDropdowns()"></div>
        <div class="analytics-cat-menu" onclick="event.stopPropagation()">
          <div class="analytics-cat-menu-head">
            <span>已选 <b>${selectedCount}</b> / ${totalCatCount} 项</span>
            <div class="analytics-cat-menu-actions">
              <button type="button" class="analytics-cat-action-btn" onclick="resetDefaultAnalyticsCatPie()">默认</button>
              <button type="button" class="analytics-cat-action-btn" onclick="selectAllAnalyticsCatPie(true)">全选</button>
              <button type="button" class="analytics-cat-action-btn" onclick="selectAllAnalyticsCatPie(false)">清空</button>
              <button type="button" class="analytics-cat-done-btn" onclick="closeAllAnalyticsDropdowns()">完成</button>
            </div>
          </div>
          <div id="analyticsCatPieMenuList" class="analytics-cat-list">
            ${dropdownItemsHtml}
          </div>
          <div class="analytics-cat-menu-foot">勾选的系列将在下方各自生成独立饼图；默认仅分析「黄焖」「炒菜/凉菜」</div>
        </div>
      </div>
    </div>
    ${cardsHtml}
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
  const emptyDayNote = closedDays === 0
    ? `<div style="margin-top:8px;font-size:12px;color:#B45309;font-weight:600;">当前统计周期内暂无有效订单，产生新订单后将自动更新。</div>`
    : `<div style="margin-top:6px;font-size:12px;color:#786452;">统计周期：${escHtml(s.start_date || "-")} ~ ${escHtml(s.end_date || "-")}（共 ${closedDays} 天${includesToday ? "，含今日实时订单" : ""}，已排除取消单）</div>`;

  const selectedWeekdays = getAnalyticsWeekdaySelectedSet();
  const weekdayTriggerLabel = formatAnalyticsWeekdayLabel(selectedWeekdays);
  const dowDaysMap = new Map();
  const dowSource = Array.isArray(latestAnalyticsData.hourly_by_dow) && latestAnalyticsData.hourly_by_dow.length > 0
    ? latestAnalyticsData.hourly_by_dow
    : (Array.isArray(latestAnalyticsData.weekday_stats) ? latestAnalyticsData.weekday_stats : []);
  dowSource.forEach(item => {
    const dow = Number(item && item.dow);
    if (dow >= 1 && dow <= 7) dowDaysMap.set(dow, Number(item.days_count || 0));
  });
  const chevronSvg = `<svg class="ui-ico sm analytics-cat-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
  const weekdayDropdownItemsHtml = [1, 2, 3, 4, 5, 6, 7].map(d => {
    const checked = selectedWeekdays.has(d);
    const daysCnt = dowDaysMap.has(d) ? dowDaysMap.get(d) : 0;
    return `
      <label class="analytics-cat-item${checked ? " is-checked" : ""}">
        <input type="checkbox" ${checked ? "checked" : ""} onchange="toggleAnalyticsWeekdayItem(${d}, this.checked)" />
        <span class="analytics-cat-item-name">${ANALYTICS_WEEKDAY_LABELS[d]}</span>
        <span class="analytics-cat-item-qty">${daysCnt}天</span>
      </label>
    `;
  }).join("");

  bodyEl.innerHTML = `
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
        <div class="hourly-header-controls">
          <div id="analyticsWeekdayDropdownWrap" class="analytics-cat-dropdown analytics-weekday-dropdown${analyticsWeekdayDropdownOpen ? " open" : ""}">
            <button type="button" class="analytics-cat-trigger" aria-haspopup="true" aria-expanded="${analyticsWeekdayDropdownOpen ? "true" : "false"}" onclick="toggleAnalyticsWeekdayDropdown(event)">
              <span class="analytics-cat-trigger-text">${escHtml(weekdayTriggerLabel)}</span>
              ${chevronSvg}
            </button>
            <div class="analytics-cat-backdrop" onclick="event.stopPropagation();closeAllAnalyticsDropdowns()"></div>
            <div class="analytics-cat-menu" onclick="event.stopPropagation()">
              <div class="analytics-cat-menu-head">
                <span>已选 <b>${selectedWeekdays.size}</b> / 7 天</span>
                <div class="analytics-cat-menu-actions">
                  <button type="button" class="analytics-cat-action-btn" onclick="selectAnalyticsWeekdaysPreset('all')">全选</button>
                  <button type="button" class="analytics-cat-action-btn" onclick="selectAnalyticsWeekdaysPreset('workday')">工作日</button>
                  <button type="button" class="analytics-cat-action-btn" onclick="selectAnalyticsWeekdaysPreset('weekend')">周末</button>
                  <button type="button" class="analytics-cat-action-btn" onclick="selectAnalyticsWeekdaysPreset('none')">清空</button>
                  <button type="button" class="analytics-cat-done-btn" onclick="closeAllAnalyticsDropdowns()">完成</button>
                </div>
              </div>
              <div id="analyticsWeekdayMenuList" class="analytics-cat-list">
                ${weekdayDropdownItemsHtml}
              </div>
              <div class="analytics-cat-menu-foot">支持多选周一~周日，自动按所选星期的有效营业天数重算各时段日均值</div>
            </div>
          </div>
          <div class="filter-pills" style="margin-bottom:0;">
            <button type="button" class="pill-btn ${analyticsHourMetric === 'orders' ? 'active' : ''}" onclick="setAnalyticsHourMetric('orders')">按日均单量</button>
            <button type="button" class="pill-btn ${analyticsHourMetric === 'revenue' ? 'active' : ''}" onclick="setAnalyticsHourMetric('revenue')">按日均营业额</button>
          </div>
        </div>
      </div>
      ${renderHourlyWaveChart(latestAnalyticsData.hourly_stats, latestAnalyticsData.hourly_by_dow)}
    </div>

    <div class="panel-card">
      ${renderDishPieAndRankings(latestAnalyticsData.dish_stats)}
    </div>

    <div class="panel-card">
      ${renderCategoryBreakdownPies(latestAnalyticsData.dish_stats)}
    </div>
  `;
  positionOpenAnalyticsDropdowns();
}
