// ================= AI 双币种收支记账、月度汇率、企微拉取与经营利润总表 =================
const ACC_SVG_PATHS = {
  chartBar: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  sparkles: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 3v4"/><path d="M21 5h-4"/>',
  mic: '<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  flask: '<path d="M9 3h6"/><path d="M10 3v6.5L4.5 19a2 2 0 0 0 1.7 3h11.6a2 2 0 0 0 1.7-3L14 9.5V3"/>',
  box: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  alert: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  exchange: '<path d="M7 16V4m0 0L3 8m4-4l4 4"/><path d="M17 8v12m0 0l4-4m-4 4l-4-4"/>',
  trendDown: '<polyline points="23 18 13.5 8.5 8.5 13.5 1 6"/><polyline points="17 18 23 18 23 12"/>',
  trendUp: '<polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1-2-1z"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h5"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  card: '<rect x="1" y="4" width="22" height="16" rx="2" ry="2"/><line x1="1" y1="10" x2="23" y2="10"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  archive: '<polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/>',
  compass: '<circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
  bulb: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>',
  chevronDown: '<polyline points="6 9 12 15 18 9"/>',
  chevronUp: '<polyline points="18 15 12 9 6 15"/>'
};

function accIco(name, cls = "ui-ico") {
  const inner = ACC_SVG_PATHS[name] || "";
  if (!inner) return "";
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
}

const EXPENSE_CATEGORIES = [
  "食材采购",
  "酒水饮料",
  "水电燃气",
  "房租物业",
  "员工工资",
  "耗材包装",
  "国内采购与物流",
  "设备维修",
  "营销推广",
  "杂项支出"
];

const INCOME_CATEGORIES = [
  "会员会费/充值",
  "堂食补充/包桌",
  "外卖平台结算",
  "团餐/对公转账",
  "废油/杂项收入",
  "其他收入"
];

const PAYMENT_CHANNELS = ["Сбер", "Т-Банк", "现金", "微信", "支付宝", "对公", "其他"];

const CATEGORY_COLORS = [
  "#C86D14", "#0EA5E9", "#16A34A", "#8B5CF6", "#E11D48",
  "#F59E0B", "#0D9488", "#6366F1", "#EC4899", "#64748B"
];

let currentFinanceSubTab = "profit";
let financeGlobalRate = 12;
let financeMonthlyRates = new Map();
let accountingDrafts = [];
let wecomInboxItems = [];
let accountingEntries = [];
let latestFinanceSummary = null;
let financeWeekdayRange = "month";
let financeCrossMonthWeekdayCache = new Map();
let financeAiPerCapitaCache = new Map();
let financeAiPerCapitaLoadingKey = "";
let financeAiPerCapitaErrorMap = new Map();
let financeAiAdvisorCache = new Map();
let financeAiAdvisorLoadingKey = "";
let financeAiAdvisorErrorMap = new Map();
let financeAiAdvisorCollapsed = false;
let editingAccountingId = null;
let accCollapsedDraftBatches = new Set();
let accExpandedLedgerBatches = new Set();
let accRenderedLedgerGroupMap = new Map();
let accRetentionStatus = null;
let accRetentionCheckedAt = 0;
let accExpiredCsvExportedSig = "";
let accCurrentLedgerArchive = null;

function generateAccountingBatchId(prefix = "b") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeAccHandlerKey(handler) {
  return String(handler || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function sanitizeAccHandler(raw) {
  const s = String(raw || "").trim().replace(/^@+/, "").trim().slice(0, 30);
  if (!s) return "";
  if (/^(?:记账小珊|记账助手|记账机器人|企微成员)$/i.test(s)) return "";
  if (/^[0-9a-f]{24,64}$/i.test(s)) return "";
  if (/^(?:wo|wm|wb)[A-Za-z0-9_-]{16,}$/.test(s)) return "";
  return s;
}

function makeAccountingBatchSplitKey(row) {
  const occDate = String(row?.occurred_date || "").trim();
  const handler = normalizeAccHandlerKey(row?.handler);
  const entryType = row?.entry_type === "income" ? "income" : "expense";
  return `${occDate}|${handler}|${entryType}`;
}

function makeAccountingBatchFullKey(row) {
  return `${makeAccountingBatchSplitKey(row)}|${row?.is_test ? "1" : "0"}`;
}

function makeAccountingDraftMergeKey(row) {
  const occDate = String(row?.occurred_date || "").trim();
  const handler = normalizeAccHandlerKey(row?.handler);
  if (!occDate || !handler) return "";
  const entryType = row?.entry_type === "income" ? "income" : "expense";
  const testFlag = row?.is_test ? "1" : "0";
  return `${occDate}|${handler}|${entryType}|${testFlag}`;
}

// 待确认草稿区批次协调：
// 1) 若同一 batch_id 内出现日期/经手人/收支方向/测试标记不一致的行，自动拆离；
// 2) 若多条未入账草稿满足「同日期 + 同经手人（非空）+ 同收支方向 + 同测试标记」，在点击「确认入账」前自动合并为同一 batch_id；
// 3) 已点击「确认入账」的流水已移出 accountingDrafts，后续新增草稿不会再与已入账流水合并。
function reconcilePendingAccountingDraftBatches(shouldRender = false) {
  if (!Array.isArray(accountingDrafts) || !accountingDrafts.length) {
    if (shouldRender) renderAccountingDrafts();
    return 0;
  }

  // Step 1: 同一 batch_id 内若有字段分叉，保留行数最多的子组沿用原 batch_id，其余子组拆离
  const byBatch = new Map();
  accountingDrafts.forEach(d => {
    const bId = String(d.batch_id || "").trim();
    if (!bId) return;
    if (!byBatch.has(bId)) byBatch.set(bId, []);
    byBatch.get(bId).push(d);
  });
  byBatch.forEach(rows => {
    if (rows.length <= 1) return;
    const subGroups = new Map();
    rows.forEach(r => {
      const fk = makeAccountingBatchFullKey(r);
      if (!subGroups.has(fk)) subGroups.set(fk, []);
      subGroups.get(fk).push(r);
    });
    if (subGroups.size <= 1) return;
    const sorted = Array.from(subGroups.values()).sort((a, b) => b.length - a.length);
    sorted.slice(1).forEach(subRows => {
      const splitId = generateAccountingBatchId("sp");
      subRows.forEach(r => { r.batch_id = splitId; });
    });
  });

  // Step 2: 跨输入自动合并（仅限待确认草稿区）
  const byMergeKey = new Map();
  accountingDrafts.forEach(d => {
    const mk = makeAccountingDraftMergeKey(d);
    if (!mk) return;
    if (!byMergeKey.has(mk)) byMergeKey.set(mk, []);
    byMergeKey.get(mk).push(d);
  });

  let mergedBatchCount = 0;
  byMergeKey.forEach(rows => {
    if (rows.length < 2) return;
    const distinctIds = new Set(rows.map(r => String(r.batch_id || "").trim()));
    if (distinctIds.size === 1 && !distinctIds.has("")) return;

    // 优先沿用行数最多的已有 batch_id（行数相同时优先较早存在的批次）
    const idCounts = new Map();
    for (let i = rows.length - 1; i >= 0; i--) {
      const bId = String(rows[i].batch_id || "").trim();
      if (!bId) continue;
      idCounts.set(bId, (idCounts.get(bId) || 0) + 1);
    }
    let targetBatchId = "";
    let bestCount = -1;
    idCounts.forEach((cnt, bId) => {
      if (cnt > bestCount) {
        bestCount = cnt;
        targetBatchId = bId;
      }
    });
    if (!targetBatchId) targetBatchId = generateAccountingBatchId("mrg");

    rows.forEach(r => {
      if (r.batch_id !== targetBatchId) {
        if (r.batch_id) accCollapsedDraftBatches.delete(r.batch_id);
        r.batch_id = targetBatchId;
      }
    });
    mergedBatchCount++;
  });

  if (shouldRender) renderAccountingDrafts();
  return mergedBatchCount;
}

// 方案 A：保留每次来源/每条企微消息独立批次（baseBatchId），
// 同时按「日期 + 经手人 + 收支方向」自动拆分，防止不同日期/经手人/收支混在同一批次里
function assignSplitBatchIds(rows, baseBatchId) {
  const list = Array.isArray(rows) ? rows : [];
  const base = String(baseBatchId || "").trim();
  if (!base || !list.length) return list;

  const keyOrder = [];
  const keySeen = new Set();
  list.forEach(r => {
    const k = makeAccountingBatchSplitKey(r);
    if (!keySeen.has(k)) {
      keySeen.add(k);
      keyOrder.push(k);
    }
  });

  if (keyOrder.length <= 1) {
    list.forEach(r => { r.batch_id = base; });
    return list;
  }

  const keyToBatchId = new Map();
  keyOrder.forEach((k, idx) => {
    keyToBatchId.set(k, `${base}_${idx + 1}`);
  });
  list.forEach(r => {
    r.batch_id = keyToBatchId.get(makeAccountingBatchSplitKey(r)) || base;
  });
  return list;
}

function normalizeAccQuantity(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null;
}

function formatAccUnitPrice(amount, qty, unit, currency = "RUB") {
  const a = Number(amount || 0);
  const q = Number(qty || 0);
  if (!(a > 0 && q > 0)) return "";
  const up = a / q;
  const sym = currency === "CNY" ? "¥" : "₽";
  const numStr = up >= 100 ? up.toFixed(1).replace(/\.0$/, "") : up.toFixed(2).replace(/\.?0+$/, "");
  return `${sym}${numStr}/${unit || "单位"}`;
}

function formatAccTimingBadge(res) {
  const t = res?.timing_ms?.total;
  if (!Number.isFinite(t) || t <= 0) return "";
  const sec = (t / 1000).toFixed(1);
  const chunkNote = Number(res?.chunks || 0) > 1 ? `·${res.chunks}片并行` : "";
  return ` · 耗时 ${sec}s${chunkNote}`;
}

async function runAccPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

// 语音记账状态
let accVoiceRecognition = null;
let accVoiceRecognizing = false;
let accVoiceMediaRecorder = null;
let accVoiceMediaStream = null;
let accVoiceChunks = [];
let accVoiceUsingMedia = false;
let accLastAutoTranscript = "";

function getMoscowNowParts() {
  const mskMs = Date.now() + 3 * 3600 * 1000;
  const d = new Date(mskMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return { date: `${y}-${m}-${day}`, month: `${y}-${m}` };
}

function getRateForDate(dateStr) {
  const mKey = String(dateStr || "").slice(0, 7);
  if (/^\d{4}-\d{2}$/.test(mKey) && financeMonthlyRates.has(mKey)) {
    const row = financeMonthlyRates.get(mKey);
    if (row && Number(row.cny_to_rub) > 0) return Number(row.cny_to_rub);
  }
  return financeGlobalRate > 0 ? financeGlobalRate : 12;
}

function fmtRub(val) {
  const n = Number(val || 0);
  return `${Math.round(n).toLocaleString("zh-CN")} ₽`;
}

function fmtMoney(val, dec = 2) {
  const n = Number(val || 0);
  if (Math.abs(n - Math.round(n)) < 0.005) return String(Math.round(n));
  return n.toFixed(dec).replace(/\.?0+$/, "");
}

function buildCategoryOptionsHtml(entryType, selectedVal) {
  const list = entryType === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const all = selectedVal && !list.includes(selectedVal) ? [selectedVal, ...list] : list;
  return all.map(c => `<option value="${escHtml(c)}" ${c === selectedVal ? "selected" : ""}>${escHtml(c)}</option>`).join("");
}

function buildChannelOptionsHtml(selectedVal) {
  const opts = [`<option value="">未注明</option>`];
  const list = selectedVal && !PAYMENT_CHANNELS.includes(selectedVal) ? [selectedVal, ...PAYMENT_CHANNELS] : PAYMENT_CHANNELS;
  list.forEach(ch => {
    opts.push(`<option value="${escHtml(ch)}" ${ch === selectedVal ? "selected" : ""}>${escHtml(ch)}</option>`);
  });
  return opts.join("");
}

// ---------------- 子页面切换与初始化 ----------------
function switchFinanceSubTab(sub) {
  if (typeof resolveAllowedSub === "function") {
    sub = resolveAllowedSub(["profit", "income", "ai", "ledger"], k => ({
      profit: "subTabFinanceProfit",
      income: "subTabFinanceIncome",
      ai: "subTabFinanceAi",
      ledger: "subTabFinanceLedger"
    }[k]), sub);
  }
  currentFinanceSubTab = sub;
  const map = {
    profit: ["subTabFinanceProfit", "financeProfitSubSection"],
    income: ["subTabFinanceIncome", "financeIncomeSubSection"],
    ai: ["subTabFinanceAi", "financeAiSubSection"],
    ledger: ["subTabFinanceLedger", "financeLedgerSubSection"]
  };
  Object.entries(map).forEach(([k, [btnId, secId]]) => {
    const btn = document.getElementById(btnId);
    const sec = document.getElementById(secId);
    if (btn) btn.classList.toggle("active", k === sub);
    if (sec) sec.style.display = k === sub ? "block" : "none";
  });

  initFinanceDefaultsOnce();
  updateAiRateBadge();
  if (typeof updateAdminDebugUI === "function") updateAdminDebugUI();
  checkAccountingRetentionStatus(false);
  loadFinanceRates().then(() => {
    if (sub === "ai") {
      renderAccountingDrafts();
      loadWecomAccountingInbox(false);
    } else if (sub === "ledger") {
      loadAccountingLedger();
    } else if (sub === "income") {
      loadFinanceDailyIncome();
    } else if (sub === "profit") {
      loadFinanceProfitSummary();
    }
    updateAiRateBadge();
  });
}

let financeDefaultsInited = false;
function initFinanceDefaultsOnce() {
  if (financeDefaultsInited) return;
  financeDefaultsInited = true;
  const { date, month } = getMoscowNowParts();
  const ledgerMonthEl = document.getElementById("ledgerMonthFilter");
  if (ledgerMonthEl && !ledgerMonthEl.value) ledgerMonthEl.value = month;
  const profitMonthEl = document.getElementById("profitMonthPicker");
  if (profitMonthEl && !profitMonthEl.value) profitMonthEl.value = month;
  const incomeMonthEl = document.getElementById("incomeMonthFilter");
  if (incomeMonthEl && !incomeMonthEl.value) incomeMonthEl.value = month;
  const aiDateEl = document.getElementById("accDefaultDateInput");
  if (aiDateEl && !aiDateEl.value) aiDateEl.value = date;
}

async function loadFinanceRates() {
  try {
    const [setRes, rateRes] = await Promise.all([
      authFetch(`${SUPABASE_URL}/settings?key=eq.cny_to_rub&select=value`, { headers: HEADERS }),
      authFetch(`${SUPABASE_URL}/accounting_monthly_rates?select=month_key,cny_to_rub,note&order=month_key.desc`, { headers: HEADERS })
    ]);
    if (setRes.ok) {
      const sRows = await setRes.json();
      if (Array.isArray(sRows) && sRows[0] && Number(sRows[0].value) > 0) {
        financeGlobalRate = Number(sRows[0].value);
      }
    }
    if (rateRes.ok) {
      const rRows = await rateRes.json();
      financeMonthlyRates.clear();
      if (Array.isArray(rRows)) {
        rRows.forEach(r => {
          if (r.month_key) financeMonthlyRates.set(r.month_key, r);
        });
      }
    }
  } catch (e) {}
  updateAiRateBadge();
}

function getActiveFinanceRateMonthKey() {
  const curMonth = getMoscowNowParts().month;
  if (currentFinanceSubTab === "profit") {
    const pm = String(document.getElementById("profitMonthPicker")?.value || "").trim();
    if (/^\d{4}-\d{2}$/.test(pm)) return pm;
    if (latestFinanceSummary && /^\d{4}-\d{2}$/.test(String(latestFinanceSummary.month_key || ""))) {
      return String(latestFinanceSummary.month_key);
    }
    return curMonth;
  }
  if (currentFinanceSubTab === "income") {
    const im = String(document.getElementById("incomeMonthFilter")?.value || "").trim();
    if (/^\d{4}-\d{2}$/.test(im)) return im;
    return curMonth;
  }
  if (currentFinanceSubTab === "ledger") {
    const lm = String(document.getElementById("ledgerMonthFilter")?.value || "").trim();
    if (/^\d{4}-\d{2}$/.test(lm)) return lm;
    return curMonth;
  }
  const d = (document.getElementById("accDefaultDateInput")?.value || getMoscowNowParts().date).trim();
  const am = d.slice(0, 7);
  return /^\d{4}-\d{2}$/.test(am) ? am : curMonth;
}

function updateAiRateBadge() {
  const badge = document.getElementById("accAiRateBadge");
  if (!badge) return;
  const m = getActiveFinanceRateMonthKey();
  const rate = getRateForDate(`${m}-01`);
  const isCustom = financeMonthlyRates.has(m);
  const curMonth = getMoscowNowParts().month;
  const customLabel = m === curMonth ? "(本月专属)" : "(该月专属)";
  badge.innerHTML = `<span style="white-space:nowrap;">${escHtml(m)} 汇率：<b>1 ¥ = ${rate} ₽</b></span> ${isCustom ? `<span style="color:#15803D;font-weight:700;white-space:nowrap;">${customLabel}</span>` : '<span style="color:#64748b;white-space:nowrap;">(默认汇率)</span>'}`;
  const btn = document.getElementById("btnQuickSetMonthRate");
  if (btn) {
    btn.innerHTML = `${accIco("exchange", "ui-ico sm")} 设置 ${escHtml(m)} 汇率`;
  }
}

async function quickSetMonthRateFromAiBar() {
  if (typeof requirePerm === "function" && !requirePerm("accounting_manage_rates")) return;
  const m = getActiveFinanceRateMonthKey();
  const cur = getRateForDate(`${m}-01`);
  const valStr = prompt(`设置 ${m} 月人民币→卢布汇率（1 ¥ 兑换多少 ₽）：\n保存后会自动重算 ${m} 月所有未锁定的 CNY 账目。`, String(cur));
  if (valStr === null) return;
  const val = parseFloat(valStr);
  if (!val || val <= 0) { alert("请输入大于 0 的有效汇率"); return; }
  await saveMonthlyAccountingRate(m, val, true);
}

async function saveMonthlyAccountingRate(monthKey, rateVal, recalcEntries = true) {
  if (typeof requirePerm === "function" && !requirePerm("accounting_manage_rates")) return false;
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/set_accounting_month_rate`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_month: monthKey,
        p_rate: rateVal,
        p_recalc_entries: recalcEntries,
        p_note: ""
      })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok === false) {
      alert((data && (data.error || data.message)) || "保存月度汇率失败，请稍后重试");
      return false;
    }
    await loadFinanceRates();
    // 同步更新未锁定草稿的汇率
    accountingDrafts.forEach(d => {
      if (d.currency === "CNY" && !d.rate_locked && String(d.occurred_date || "").slice(0, 7) === monthKey) {
        d.fx_rate = Number(data.cny_to_rub || rateVal);
      }
    });
    renderAccountingDrafts();
    alert(`✅ 已保存 ${monthKey} 月汇率（1 ¥ = ${data.cny_to_rub} ₽）${recalcEntries ? `\n已同步重算当月 ${data.recalculated_count || 0} 笔人民币账目` : ""}`);
    if (currentFinanceSubTab === "profit") loadFinanceProfitSummary();
    if (currentFinanceSubTab === "income") loadFinanceDailyIncome();
    if (currentFinanceSubTab === "ledger") loadAccountingLedger();
    return true;
  } catch (e) {
    alert("网络异常：" + (e.message || ""));
    return false;
  }
}

const ACC_ASR_HOMOPHONE_FIXES = [
  [/([0-9一二两三四五六七八九十百千万零〇]+)\s*(?:路布|鲁布|路不|罗布|炉布|入部|卢步|卢部|鹿步|吕布|芦布|卤布)/g, "$1卢布"],
  [/鸡真|机珍/g, "鸡胗"],
  [/飞常|肥长/g, "肥肠"],
  [/猪啼|朱蹄|猪提/g, "猪蹄"],
  [/拍骨|排股/g, "排骨"],
  [/阳排/g, "羊排"],
  [/油鱼/g, "鱿鱼"],
  [/切子/g, "茄子"],
  [/小由菜/g, "小油菜"],
  [/条料/g, "调料"],
  [/八脚/g, "八角"],
  [/花交/g, "花椒"],
  [/大算/g, "大蒜"],
  [/香姑/g, "香菇"],
  [/打报盒|打包和/g, "打包盒"],
  [/好材/g, "耗材"],
  [/加多保/g, "加多宝"],
  [/酸美汁/g, "酸梅汁"]
];

function normalizeAccountingAsrText(rawText) {
  let s = String(rawText || "");
  for (const [re, rep] of ACC_ASR_HOMOPHONE_FIXES) {
    s = s.replace(re, rep);
  }
  return s;
}

function collectCachedMenuDishNames() {
  if (typeof adminMenuItems === "undefined" || !Array.isArray(adminMenuItems) || !adminMenuItems.length) {
    return [];
  }
  return Array.from(new Set(
    adminMenuItems
      .map(d => String(d?.name_zh || d?.name || "").trim())
      .filter(Boolean)
  )).slice(0, 60);
}

// ---------------- 调用 Edge Function: parse-accounting ----------------
async function callParseAccountingApi(payload) {
  const cleanPayload = { ...payload };
  if (typeof cleanPayload.text === "string" && cleanPayload.text.trim()) {
    cleanPayload.text = normalizeAccountingAsrText(cleanPayload.text);
  }
  const menuDishes = collectCachedMenuDishNames();
  const res = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/parse-accounting`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...cleanPayload,
      default_date: (document.getElementById("accDefaultDateInput")?.value || getMoscowNowParts().date).trim(),
      expense_categories: EXPENSE_CATEGORIES,
      income_categories: INCOME_CATEGORIES,
      menu_dishes: menuDishes
    })
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.ok) {
    throw new Error((data && (data.error || data.message)) || `AI 服务错误 HTTP ${res.status}`);
  }
  return data;
}

// ---------------- 查重与草稿管理 ----------------
async function checkDuplicateHintsForDrafts(newDrafts) {
  if (!newDrafts.length) return;
  const dates = Array.from(new Set(newDrafts.map(d => d.occurred_date).filter(Boolean)));
  if (!dates.length) return;
  let existing = [];
  try {
    const minD = dates.slice().sort()[0];
    const maxD = dates.slice().sort()[dates.length - 1];
    const res = await authFetch(
      `${SUPABASE_URL}/accounting_entries?occurred_date=gte.${minD}&occurred_date=lte.${maxD}&select=id,occurred_date,entry_type,original_amount,currency,title,proof_sha256`,
      { headers: HEADERS }
    );
    if (res.ok) existing = await res.json();
  } catch (e) {}

  newDrafts.forEach((d, idx) => {
    const warnings = [];
    if (d.proof_sha256 && existing.some(x => x.proof_sha256 && x.proof_sha256 === d.proof_sha256)) {
      warnings.push("🚫 账本中已存在完全相同的截图哈希，请勿重复报销");
      d.needs_review = true;
    }
    const amt = Number(d.original_amount || 0);
    if (amt > 0) {
      const dbMatch = existing.find(x =>
        x.occurred_date === d.occurred_date &&
        x.entry_type === d.entry_type &&
        x.currency === d.currency &&
        Math.abs(Number(x.original_amount) - amt) <= Math.max(1, amt * 0.02)
      );
      if (dbMatch) {
        warnings.push(`与库中同日账目疑似重复：${dbMatch.title} (${dbMatch.original_amount} ${dbMatch.currency})`);
      }
      const batchMatch = [...accountingDrafts, ...newDrafts.slice(0, idx)].find(x =>
        x !== d &&
        x.occurred_date === d.occurred_date &&
        x.entry_type === d.entry_type &&
        x.currency === d.currency &&
        Math.abs(Number(x.original_amount) - amt) <= Math.max(1, amt * 0.02)
      );
      if (batchMatch) {
        warnings.push(`与待确认列表中的「${batchMatch.title}」同日同金额，请确认是否重复`);
      }
    }
    d.dup_warning = warnings.join("；");
  });
}

function isAccTestModeOn() {
  return typeof isAdminDebugMode === "function" ? isAdminDebugMode() : false;
}

function appendParsedItemsToDrafts(items, source, extra = {}) {
  const defaultTest = extra.is_test !== undefined ? Boolean(extra.is_test) : isAccTestModeOn();
  const baseBatchId = extra.batch_id !== undefined
    ? String(extra.batch_id || "")
    : generateAccountingBatchId(source === "wecom_pull" ? "wc" : (source === "ai_image" ? "img" : "b"));
  const prepared = (items || []).map(it => {
    const occDate = /^\d{4}-\d{2}-\d{2}$/.test(String(it.occurred_date || "")) ? it.occurred_date : getMoscowNowParts().date;
    const currency = it.currency === "CNY" ? "CNY" : "RUB";
    const rate = currency === "CNY" ? getRateForDate(occDate) : 1;
    const qty = normalizeAccQuantity(it.quantity);
    const unit = String(it.unit || "").trim().slice(0, 16);
    return {
      _uid: "d_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7),
      batch_id: baseBatchId,
      selected: true,
      is_test: defaultTest,
      entry_type: it.entry_type === "income" ? "income" : "expense",
      category: it.category || (it.entry_type === "income" ? "其他收入" : "杂项支出"),
      title: it.title || "",
      quantity: qty,
      unit,
      note: it.note || "",
      currency,
      original_amount: Number(it.original_amount || 0),
      fx_rate: rate,
      rate_locked: false,
      occurred_date: occDate,
      payment_channel: it.payment_channel || "",
      handler: sanitizeAccHandler(it.handler) || sanitizeAccHandler(extra.handler) || "",
      source,
      raw_text: it.raw_snippet || extra.raw_text || "",
      proof_url: extra.proof_url || "",
      proof_sha256: extra.proof_sha256 || "",
      needs_review: Boolean(it.needs_review),
      review_reason: it.review_reason || "",
      wecom_inbox_id: extra.wecom_inbox_id || null,
      wecom_msg_id: extra.wecom_msg_id || "",
      dup_warning: ""
    };
  });
  // 若同批中仅识别出一个有效经手人，回填到同批空经手人行，避免被拆分成多批
  const uniqueHandlers = Array.from(new Set(prepared.map(r => r.handler).filter(Boolean)));
  if (uniqueHandlers.length === 1) {
    prepared.forEach(r => {
      if (!r.handler) r.handler = uniqueHandlers[0];
    });
  }
  return assignSplitBatchIds(prepared, baseBatchId);
}

// 1) 智能合并按钮：输入框为空（或为上次自动回填原文）时启动/停止语音；输入框有手填/粘贴文字时直接 AI 拆账
function syncAccSmartButtonLabel() {
  const btn = document.getElementById("btnAccSmartAction") || document.getElementById("btnAccVoiceMic");
  if (!btn) return;
  if (accVoiceRecognizing) {
    btn.classList.add("recording");
    btn.classList.remove("btn-amber");
    btn.classList.add("btn-blue");
    btn.innerHTML = `${accIco("stop")} 停止录音`;
    return;
  }
  btn.classList.remove("recording");
  const txt = (document.getElementById("accBatchTextInput")?.value || "").trim();
  if (txt && txt !== accLastAutoTranscript) {
    btn.classList.remove("btn-blue");
    btn.classList.add("btn-amber");
    btn.innerHTML = `${accIco("sparkles")} AI 拆账`;
  } else {
    btn.classList.remove("btn-amber");
    btn.classList.add("btn-blue");
    btn.innerHTML = `${accIco("mic")} 语音输入`;
  }
}

async function handleSmartVoiceOrTextAccounting() {
  if (typeof requirePerm === "function" && !requirePerm("accounting_submit")) return;
  if (accVoiceRecognizing) {
    toggleAccountingVoiceCapture();
    return;
  }
  const inputEl = document.getElementById("accBatchTextInput");
  const txt = (inputEl?.value || "").trim();
  if (txt && txt !== accLastAutoTranscript) {
    await parseAccountingTextBatch();
    return;
  }
  // 准备新一轮语音录音，清掉上一轮自动回填的语音原文
  if (inputEl && accLastAutoTranscript && txt === accLastAutoTranscript) {
    inputEl.value = "";
    accLastAutoTranscript = "";
  }
  toggleAccountingVoiceCapture();
}

// 1b) 文本批量解析
async function parseAccountingTextBatch() {
  if (typeof requirePerm === "function" && !requirePerm("accounting_submit")) return;
  const inputEl = document.getElementById("accBatchTextInput");
  const stEl = document.getElementById("accAiStatus");
  const btn = document.getElementById("btnAccSmartAction") || document.getElementById("btnAccParseText");
  const text = (inputEl?.value || "").trim();
  if (!text) {
    alert("请先粘贴微信/企微群聊记录或输入几笔收支");
    return;
  }
  if (btn) btn.disabled = true;
  if (stEl) { stEl.style.color = "#2563eb"; stEl.textContent = "正在解析文字..."; }
  try {
    const res = await callParseAccountingApi({ mode: "parse_text", text });
    const drafts = appendParsedItemsToDrafts(res.items || [], "ai_text");
    await checkDuplicateHintsForDrafts(drafts);
    accountingDrafts.unshift(...drafts);
    const mergedCount = reconcilePendingAccountingDraftBatches();
    renderAccountingDrafts();
    const ignoredCount = Array.isArray(res.ignored_lines) ? res.ignored_lines.length : 0;
    if (stEl) {
      stEl.style.color = "#15803D";
      stEl.textContent = `已解析 ${drafts.length} 笔（${res.provider || "AI"}${formatAccTimingBadge(res)}）` +
        (ignoredCount ? `，过滤 ${ignoredCount} 条闲聊` : "") +
        (mergedCount ? "，已合并到同日同经手人批次" : "");
    }
  } catch (e) {
    if (stEl) { stEl.style.color = "#dc2626"; stEl.textContent = "解析失败：" + (e.message || ""); }
  } finally {
    if (btn) btn.disabled = false;
    syncAccSmartButtonLabel();
  }
}

// 2) 语音一句话记账（优先 MediaRecorder 录音直传，识别后自动拆分草稿；降级浏览器 SpeechRecognition）
function setAccVoiceUiState(recording, msg = "", color = "#64748b") {
  const st = document.getElementById("accAiStatus");
  syncAccSmartButtonLabel();
  if (st && msg) {
    st.style.color = color;
    st.textContent = msg;
  }
}

function canUseAccMediaRecorder() {
  return Boolean(
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === "function" &&
    typeof MediaRecorder !== "undefined"
  );
}

function blobToBase64Pure(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const s = String(reader.result || "");
      resolve(s.includes(",") ? s.split(",")[1] : s);
    };
    reader.onerror = () => reject(new Error("读取录音/图片数据失败"));
    reader.readAsDataURL(blob);
  });
}

async function startAccVoiceMediaCapture() {
  if (accVoiceRecognizing) return;
  accVoiceUsingMedia = true;
  accVoiceChunks = [];
  setAccVoiceUiState(true, "正在启动麦克风...", "#2563eb");
  try {
    accVoiceMediaStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true }
    });
    const preferredMime = [
      "audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/ogg"
    ].find(m => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || "";
    accVoiceMediaRecorder = preferredMime
      ? new MediaRecorder(accVoiceMediaStream, { mimeType: preferredMime })
      : new MediaRecorder(accVoiceMediaStream);

    accVoiceMediaRecorder.ondataavailable = ev => {
      if (ev.data && ev.data.size > 0) accVoiceChunks.push(ev.data);
    };
    accVoiceMediaRecorder.onstop = async () => {
      const mimeType = accVoiceMediaRecorder?.mimeType || "audio/webm";
      accVoiceMediaRecorder = null;
      accVoiceRecognizing = false;
      accVoiceUsingMedia = false;
      if (accVoiceMediaStream) {
        accVoiceMediaStream.getTracks().forEach(t => t.stop());
        accVoiceMediaStream = null;
      }
      const blob = new Blob(accVoiceChunks, { type: mimeType });
      accVoiceChunks = [];
      if (!blob || blob.size < 800) {
        setAccVoiceUiState(false, "录音太短，请靠近麦克风重试", "#d97706");
        return;
      }
      setAccVoiceUiState(false, "正在识别语音并拆账...", "#2563eb");
      const smartBtn = document.getElementById("btnAccSmartAction");
      if (smartBtn) smartBtn.disabled = true;
      try {
        const audioB64 = await blobToBase64Pure(blob);
        const res = await callParseAccountingApi({ mode: "parse_audio", audio_base64: audioB64, mime_type: mimeType });
        const trEl = document.getElementById("accBatchTextInput");
        if (trEl && res.transcript) {
          trEl.value = res.transcript;
          accLastAutoTranscript = String(res.transcript || "").trim();
        }
        const drafts = appendParsedItemsToDrafts(res.items || [], "ai_voice", { raw_text: res.transcript || "" });
        await checkDuplicateHintsForDrafts(drafts);
        accountingDrafts.unshift(...drafts);
        const mergedCount = reconcilePendingAccountingDraftBatches();
        renderAccountingDrafts();
        setAccVoiceUiState(
          false,
          `语音已识别并拆账 ${drafts.length} 笔（${res.provider || "AI"}${formatAccTimingBadge(res)}）` +
            (mergedCount ? "，已合并到同日同经手人批次" : ""),
          "#15803D"
        );
      } catch (e) {
        setAccVoiceUiState(false, "语音解析失败：" + (e.message || ""), "#dc2626");
      } finally {
        if (smartBtn) smartBtn.disabled = false;
        syncAccSmartButtonLabel();
      }
    };
    accVoiceMediaRecorder.start(250);
    accVoiceRecognizing = true;
    setAccVoiceUiState(true, "正在录音，说完点击「停止录音」...", "#dc2626");
  } catch (e) {
    accVoiceUsingMedia = false;
    accVoiceRecognizing = false;
    setAccVoiceUiState(false, "无法开启麦克风权限，请检查浏览器权限或直接输入文字", "#dc2626");
  }
}

function toggleAccountingVoiceCapture() {
  if (typeof requirePerm === "function" && !requirePerm("accounting_submit")) return;
  if (accVoiceRecognizing) {
    if (accVoiceMediaRecorder && accVoiceMediaRecorder.state !== "inactive") {
      accVoiceMediaRecorder.stop();
    } else if (accVoiceRecognition) {
      try { accVoiceRecognition.stop(); } catch (e) {}
    }
    return;
  }
  if (canUseAccMediaRecorder()) {
    startAccVoiceMediaCapture();
    return;
  }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    setAccVoiceUiState(false, "当前浏览器不支持麦克风，请直接输入文字后点「AI 拆账」", "#d97706");
    return;
  }
  accVoiceRecognition = new SR();
  accVoiceRecognition.lang = "zh-CN";
  accVoiceRecognition.interimResults = true;
  accVoiceRecognition.onstart = () => {
    accVoiceRecognizing = true;
    setAccVoiceUiState(true, "正在录音...", "#dc2626");
  };
  accVoiceRecognition.onresult = ev => {
    let txt = "";
    for (let i = 0; i < ev.results.length; i++) txt += ev.results[i][0].transcript;
    const trEl = document.getElementById("accBatchTextInput");
    if (trEl) trEl.value = txt;
  };
  accVoiceRecognition.onend = () => {
    accVoiceRecognizing = false;
    setAccVoiceUiState(false, "");
    const txt = (document.getElementById("accBatchTextInput")?.value || "").trim();
    if (txt) {
      accLastAutoTranscript = txt;
      parseAccountingTextBatch();
    }
  };
  accVoiceRecognition.onerror = () => {
    accVoiceRecognizing = false;
    setAccVoiceUiState(false, "语音识别中断，请重试或直接输入文字", "#dc2626");
  };
  accVoiceRecognition.start();
}

// 3) 多图上传小票 / 转账截图识图记账（含 SHA-256 防重）
async function computeBlobSha256(blob) {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
}

async function handleAccountingImageFiles(inputEl) {
  if (typeof requirePerm === "function" && !requirePerm("accounting_submit")) {
    if (inputEl) inputEl.value = "";
    return;
  }
  const files = Array.from(inputEl?.files || []).slice(0, 12);
  if (inputEl) inputEl.value = "";
  if (!files.length) return;

  const stEl = document.getElementById("accAiStatus");
  let successDrafts = 0;
  let dupBlocked = 0;
  let completed = 0;
  let failedCount = 0;
  const tStart = Date.now();

  if (stEl) {
    stEl.style.color = "#2563eb";
    stEl.textContent = `正在处理 ${files.length} 张图片凭证...`;
  }

  await runAccPool(files, 3, async (file, i) => {
    try {
      const compressed = await compressImageFile(file, 1100, false);
      const [sha256, imgB64] = await Promise.all([
        computeBlobSha256(compressed),
        blobToBase64Pure(compressed)
      ]);

      // 查重：若账本已有同哈希图片，提醒并跳过
      let alreadyExists = false;
      try {
        const chk = await authFetch(`${SUPABASE_URL}/accounting_entries?proof_sha256=eq.${sha256}&select=id,occurred_date,title,original_amount,currency&limit=1`, { headers: HEADERS });
        if (chk.ok) {
          const rows = await chk.json();
          if (Array.isArray(rows) && rows.length > 0) {
            alreadyExists = true;
            dupBlocked++;
            const dup = rows[0];
            alert(`🚫 第 ${i + 1} 张截图（${file.name}）已在 ${dup.occurred_date} 报销过（${dup.title} ${dup.original_amount} ${dup.currency}），已自动跳过防重报！`);
          }
        }
      } catch (e) {}
      if (alreadyExists) return;

      // 上传小票与 AI 识图并行执行，省去一半等待时间
      const [proofUrl, res] = await Promise.all([
        uploadImageToSupabase(compressed, "accounting", "receipt", false),
        callParseAccountingApi({
          mode: "parse_image",
          image_base64: imgB64,
          mime_type: compressed.type || "image/jpeg"
        })
      ]);

      const imgBatchId = generateAccountingBatchId("img");
      const drafts = appendParsedItemsToDrafts(res.items || [], "ai_image", {
        batch_id: imgBatchId,
        proof_url: proofUrl,
        proof_sha256: sha256,
        raw_text: `图片凭证: ${file.name}`
      });
      if (!drafts.length) {
        drafts.push(...appendParsedItemsToDrafts([{
          entry_type: "expense",
          category: "杂项支出",
          title: file.name,
          currency: "RUB",
          original_amount: 0,
          needs_review: true,
          review_reason: "AI 未看清图片金额，请人工补全"
        }], "ai_image", { batch_id: imgBatchId, proof_url: proofUrl, proof_sha256: sha256 }));
      }
      await checkDuplicateHintsForDrafts(drafts);
      accountingDrafts.unshift(...drafts);
      reconcilePendingAccountingDraftBatches();
      successDrafts += drafts.length;
      renderAccountingDrafts();
    } catch (e) {
      failedCount++;
      if (stEl) {
        stEl.style.color = "#dc2626";
        stEl.textContent = `第 ${i + 1} 张（${file.name}）处理失败：${e.message || ""}`;
      }
    } finally {
      completed++;
      if (stEl && completed < files.length) {
        stEl.style.color = "#2563eb";
        stEl.textContent = `图片处理中（${completed}/${files.length}，已提取 ${successDrafts} 笔）...`;
      }
    }
  });

  if (stEl) {
    const sec = ((Date.now() - tStart) / 1000).toFixed(1);
    stEl.style.color = successDrafts > 0 ? "#15803D" : "#d97706";
    stEl.textContent = `识图完成（${sec}s）：提取 ${successDrafts} 笔草稿` +
      (dupBlocked ? `，跳过 ${dupBlocked} 张重复凭证` : "") +
      (failedCount ? `，${failedCount} 张失败` : "");
  }
}

// 4) 从企业微信群拉取待记账消息
function syncWecomPendingBadge(count, customText = "") {
  const badge = document.getElementById("wecomPendingCountBadge");
  if (!badge) return;
  if (customText) {
    badge.textContent = customText;
    badge.classList.remove("has-items");
    return;
  }
  const n = Number(count || 0);
  badge.textContent = String(n);
  badge.classList.toggle("has-items", n > 0);
}

async function loadWecomAccountingInbox(showToast = true) {
  const box = document.getElementById("wecomInboxList");
  const wrap = document.getElementById("wecomInboxWrap");
  if (!box) return false;
  try {
    const res = await authFetch(`${SUPABASE_URL}/wecom_accounting_inbox?status=eq.pending&order=msg_time.desc&limit=50`, {
      headers: HEADERS
    });
    if (res.status === 404) {
      syncWecomPendingBadge(0, "暂不可用");
      if (wrap) wrap.style.display = "block";
      box.innerHTML = `<div style="font-size:12.5px;color:#92400E;padding:6px 0;">企微记账服务暂不可用，请稍后重试。</div>`;
      return false;
    }
    if (!res.ok) {
      if (wrap) wrap.style.display = "block";
      box.innerHTML = `<div style="font-size:12.5px;color:#b91c1c;padding:6px 0;">拉取失败 HTTP ${res.status}</div>`;
      return false;
    }
    wecomInboxItems = await res.json();
    syncWecomPendingBadge(wecomInboxItems.length);
    renderWecomInboxList();
    if (showToast) {
      const stEl = document.getElementById("accAiStatus");
      if (stEl) {
        stEl.style.color = "#2563eb";
        stEl.textContent = `企微待处理消息：${wecomInboxItems.length} 条`;
      }
    }
    return true;
  } catch (e) {
    if (wrap) wrap.style.display = "block";
    box.innerHTML = `<div style="font-size:12.5px;color:#b91c1c;padding:6px 0;">网络异常：${escHtml(e.message || "")}</div>`;
    return false;
  }
}

function renderWecomInboxList() {
  const box = document.getElementById("wecomInboxList");
  const wrap = document.getElementById("wecomInboxWrap");
  if (!box) return;
  if (!wecomInboxItems.length) {
    box.innerHTML = "";
    if (wrap) wrap.style.display = "none";
    return;
  }
  if (wrap) wrap.style.display = "block";
  box.innerHTML = wecomInboxItems.map(it => {
    const timeStr = new Date(it.msg_time).toLocaleString("zh-CN", { timeZone: "Europe/Moscow", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    return `
      <div class="wecom-inbox-item" style="${it.is_test ? "background:#FFFBEB;border-color:#FCD34D;" : ""}">
        <label style="display:flex;align-items:flex-start;gap:8px;flex:1;cursor:pointer;">
          <input type="checkbox" class="wecom-inbox-chk" value="${it.id}" checked style="margin-top:3px;" />
          <div style="flex:1;min-width:0;">
            <div style="font-size:12px;color:#786452;margin-bottom:2px;">
              <b>${escHtml(it.sender_name || "企微成员")}</b> · ${escHtml(timeStr)} MSK ·
              <span class="ai-sketch-chip" style="padding:1px 6px;font-size:11px;">${it.msg_type === "image" ? "图片" : (it.msg_type === "mixed" ? "图文" : "文字")}</span>
              ${it.is_test ? `<span class="ai-sketch-chip" style="background:#FEF3C7;color:#92400E;border-color:#F59E0B;padding:1px 6px;font-size:11px;">${accIco("flask", "ui-ico sm")} 测试</span>` : ""}
              ${it.chat_id ? `<span style="font-size:11px;color:#94a3b8;">群ID: ${escHtml(it.chat_id)}</span>` : ""}
            </div>
            ${it.content ? `<div style="font-size:13px;color:#2C1E14;word-break:break-word;">${escHtml(it.content)}</div>` : ""}
            ${it.media_url ? `<div style="margin-top:4px;"><img src="${escHtml(safeHttpUrl(it.media_url))}" onclick="event.preventDefault();openAccImagePreview('${escHtml(safeHttpUrl(it.media_url))}')" style="max-height:64px;border-radius:6px;border:1px solid #DECBB4;cursor:zoom-in;" /></div>` : ""}
          </div>
        </label>
        <button type="button" class="btn btn-gray" style="padding:4px 8px;font-size:11.5px;" onclick="ignoreWecomInboxItem(${it.id})">忽略</button>
      </div>
    `;
  }).join("");
}

async function ignoreWecomInboxItem(id) {
  if (typeof requirePerm === "function" && !requirePerm("accounting_submit")) return;
  const res = await authFetch(`${SUPABASE_URL}/wecom_accounting_inbox?id=eq.${id}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ status: "ignored", updated_at: new Date().toISOString() })
  });
  if (res.ok) {
    wecomInboxItems = wecomInboxItems.filter(x => x.id !== id);
    syncWecomPendingBadge(wecomInboxItems.length);
    renderWecomInboxList();
  }
}

async function pullAndParseWecomInbox() {
  if (typeof requirePerm === "function" && !requirePerm("accounting_submit")) return;
  const btn = document.getElementById("btnPullAndParseWecom") || document.getElementById("btnParseWecomSelected");
  const stEl = document.getElementById("accAiStatus");
  if (btn) btn.disabled = true;
  if (stEl) {
    stEl.style.color = "#2563eb";
    stEl.textContent = "正在拉取企微消息...";
  }
  try {
    const ok = await loadWecomAccountingInbox(false);
    if (!ok) return;
    if (!wecomInboxItems.length) {
      if (stEl) {
        stEl.style.color = "#64748b";
        stEl.textContent = "暂无新的企微待处理消息";
      }
      return;
    }
    await parseSelectedWecomInbox({ skipButtonToggle: true });
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function parseSelectedWecomInbox(opts = {}) {
  if (typeof requirePerm === "function" && !requirePerm("accounting_submit")) return;
  const checkedIds = Array.from(document.querySelectorAll(".wecom-inbox-chk:checked")).map(el => Number(el.value));
  if (!checkedIds.length) { alert("请先勾选至少一条企微消息"); return; }
  const selected = wecomInboxItems.filter(x => checkedIds.includes(x.id));
  // 统一在上方文本框呈现拉取到的企微消息内容
  const previewText = selected
    .map(m => {
      const sender = sanitizeAccHandler(m.sender_name);
      const body = String(m.content || "").trim() || (m.media_url ? "[图片凭证]" : "");
      return body ? `${sender ? sender + "：" : ""}${body}` : "";
    })
    .filter(Boolean)
    .join("\n");
  const boxEl = document.getElementById("accBatchTextInput");
  if (boxEl && previewText) {
    boxEl.value = previewText;
    accLastAutoTranscript = previewText.trim();
    syncAccSmartButtonLabel();
  }
  const stEl = document.getElementById("accAiStatus");
  const btn = opts.skipButtonToggle ? null : (document.getElementById("btnPullAndParseWecom") || document.getElementById("btnParseWecomSelected"));
  if (btn) btn.disabled = true;

  let added = 0;
  let skippedInDraft = 0;
  let doneCount = 0;
  const tStart = Date.now();
  try {
    const toParse = [];
    for (const msg of selected) {
      if (accountingDrafts.some(d => d.wecom_inbox_id === msg.id)) {
        skippedInDraft++;
      } else {
        toParse.push(msg);
      }
    }

    if (toParse.length && stEl) {
      stEl.style.color = "#2563eb";
      stEl.textContent = `正在解析 ${toParse.length} 条企微消息...`;
    }

    const batchDraftGroups = await runAccPool(toParse, 3, async (msg) => {
      const msgDate = new Date(new Date(msg.msg_time).getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);
      const safeSenderName = sanitizeAccHandler(msg.sender_name);
      let res;
      if (msg.media_url) {
        res = await callParseAccountingApi({
          mode: "parse_image",
          image_url: msg.media_url,
          caption: msg.content || "",
          default_date: msgDate
        });
      } else {
        res = await callParseAccountingApi({
          mode: "parse_text",
          text: `${safeSenderName ? safeSenderName + "：" : ""}${msg.content || ""}`,
          default_date: msgDate
        });
      }
      const msgBatchId = generateAccountingBatchId("wc");
      const drafts = appendParsedItemsToDrafts(res.items || [], "wecom_pull", {
        batch_id: msgBatchId,
        handler: safeSenderName,
        raw_text: msg.content || "",
        proof_url: msg.media_url || "",
        proof_sha256: msg.media_sha256 || "",
        wecom_inbox_id: msg.id,
        wecom_msg_id: msg.msg_id || "",
        is_test: Boolean(msg.is_test) || isAccTestModeOn()
      });
      if (!drafts.length) {
        drafts.push(...appendParsedItemsToDrafts([{
          entry_type: "expense",
          category: "杂项支出",
          title: msg.content || "企微消息记账",
          currency: "RUB",
          original_amount: 0,
          occurred_date: msgDate,
          needs_review: true,
          review_reason: "未能从该企微消息识别金额，请核对或点忽略"
        }], "wecom_pull", {
          batch_id: msgBatchId,
          handler: safeSenderName,
          raw_text: msg.content || "",
          proof_url: msg.media_url || "",
          proof_sha256: msg.media_sha256 || "",
          wecom_inbox_id: msg.id,
          wecom_msg_id: msg.msg_id || "",
          is_test: Boolean(msg.is_test) || isAccTestModeOn()
        }));
      }
      doneCount++;
      if (stEl && doneCount < toParse.length) {
        stEl.style.color = "#2563eb";
        stEl.textContent = `企微消息解析中 (${doneCount}/${toParse.length})...`;
      }
      return drafts;
    });

    const allNewDrafts = batchDraftGroups.flat();
    let mergedCount = 0;
    if (allNewDrafts.length) {
      await checkDuplicateHintsForDrafts(allNewDrafts);
      accountingDrafts.unshift(...allNewDrafts);
      mergedCount = reconcilePendingAccountingDraftBatches();
      added = allNewDrafts.length;
    }
    renderAccountingDrafts();
    if (stEl) {
      const sec = ((Date.now() - tStart) / 1000).toFixed(1);
      if (added === 0 && skippedInDraft > 0) {
        stEl.style.color = "#2563eb";
        stEl.textContent = `已检查 ${selected.length} 条企微消息，均已在草稿区`;
      } else {
        stEl.style.color = "#15803D";
        stEl.textContent = `已拉取并解析 ${added} 笔企微账目（${sec}s）` +
          (mergedCount ? "，已合并到同日同经手人批次" : "") +
          (skippedInDraft ? `，跳过 ${skippedInDraft} 条重复` : "");
      }
    }
  } catch (e) {
    if (stEl) { stEl.style.color = "#dc2626"; stEl.textContent = "解析企微消息出错：" + (e.message || ""); }
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function insertSampleWecomMessage() {
  if (typeof requirePerm === "function" && !requirePerm("accounting_submit")) return;
  const sample = prompt("输入一条模拟企业微信群发来的记账消息（用于本地测试拉取流程）：", "买大米和鸡腿 4650卢布，Сбер转的，另外微信买了花椒八角 135元");
  if (!sample || !sample.trim()) return;
  const isTest = isAccTestModeOn() || confirm("是否将该模拟消息标记为【🧪 测试账目】（不计入正式利润表，回执发往调试群）？\n\n点「确定」= 标为测试；点「取消」= 按正式账目测试。");
  const res = await authFetch(`${SUPABASE_URL}/wecom_accounting_inbox`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({
      msg_id: "demo_" + Date.now(),
      sender_name: currentAdminProfile?.display_name || "测试店员",
      msg_type: "text",
      content: sample.trim(),
      status: "pending",
      is_test: isTest
    })
  });
  if (res.ok) {
    await loadWecomAccountingInbox(true);
  } else {
    alert("写入模拟消息失败，请稍后重试");
  }
}

// 5) 手工加一笔草稿 & 渲染/提交待确认区
function parseChineseSmallQty(token) {
  const s = String(token || "").trim();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const n = parseFloat(s);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) / 1000 : null;
  }
  const map = { "半": 0.5, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10 };
  if (Object.prototype.hasOwnProperty.call(map, s)) return map[s];
  if (/^十[一二三四五六七八九]$/.test(s)) return 10 + (map[s[1]] || 0);
  if (/^[二三四五六七八九]十[一二三四五六七八九]?$/.test(s)) {
    return (map[s[0]] || 0) * 10 + (s[2] ? (map[s[2]] || 0) : 0);
  }
  return null;
}

function parseLocalQuickAccountingLine(rawLine, defaultDate) {
  let work = String(rawLine || "").trim()
    .replace(/@记账小珊[ \t\u2005]*/g, "")
    .replace(/^\s*(?:@[^\s\u2005]+[ \t\u2005]*)+/, "")
    .trim();
  const rawText = String(rawLine || "").trim();
  let occDate = defaultDate;

  // 提取可选 YYYY-MM-DD 日期，避免把年份当金额
  const dateMatch = work.match(/(^|[^0-9])(20\d{2}-\d{2}-\d{2})(?=$|[^0-9])/);
  if (dateMatch) {
    occDate = dateMatch[2];
    work = work.replace(dateMatch[0], dateMatch[1] + " ");
  }

  let amount = 0;
  let currency = "RUB";
  let currencyExplicit = false;

  const isCnyUnit = u => /^(?:¥|￥|cny|rmb|人民币|元|块钱?|块)$/i.test(String(u || "").trim());

  // 1) 优先匹配「金额 + 币种单位」（如 3000rub / 3000卢布 / 185元 / 2.5万₽）
  const suffixRe = /(^|[^A-Za-z0-9.])(\d+(?:,\d{3})*(?:\.\d+)?)\s*(万)?\s*(₽|¥|￥|rubles?|rub(?=$|[^A-Za-z0-9])|руб(?:лей|ля|ль)?\.?|р\.?(?=$|[\s，,。；;、])|卢布|卢|cny(?=$|[^A-Za-z0-9])|rmb(?=$|[^A-Za-z0-9])|人民币|元|块钱?|块)/i;
  // 2) 匹配「币种符号/代码 + 金额」（如 ¥185 / ₽3000 / RUB 3000）
  const prefixRe = /(^|[^A-Za-z0-9.])(¥|￥|₽|(?:cny|rmb|rub)(?=\s*\d))\s*(\d+(?:,\d{3})*(?:\.\d+)?)\s*(万)?/i;
  // 3) 兜底匹配纯数字金额（如 买牛肉 3000 / 付房租 3万）
  const bareRe = /(^|[^A-Za-z0-9.])(\d+(?:,\d{3})*(?:\.\d+)?)\s*(万)?(?=$|[^A-Za-z0-9.])/g;

  const sm = work.match(suffixRe);
  if (sm) {
    amount = parseFloat(sm[2].replace(/,/g, "")) * (sm[3] ? 10000 : 1);
    currency = isCnyUnit(sm[4]) ? "CNY" : "RUB";
    currencyExplicit = true;
    work = work.replace(sm[0], sm[1] + " ");
  } else {
    const pm = work.match(prefixRe);
    if (pm) {
      amount = parseFloat(pm[3].replace(/,/g, "")) * (pm[4] ? 10000 : 1);
      currency = isCnyUnit(pm[2]) ? "CNY" : "RUB";
      currencyExplicit = true;
      work = work.replace(pm[0], pm[1] + " ");
    } else {
      const bareMatches = Array.from(work.matchAll(bareRe));
      if (bareMatches.length > 0) {
        const last = bareMatches[bareMatches.length - 1];
        amount = parseFloat(last[2].replace(/,/g, "")) * (last[3] ? 10000 : 1);
        const startIdx = last.index;
        work = work.slice(0, startIdx) + last[1] + " " + work.slice(startIdx + last[0].length);
      }
    }
  }

  if (!currencyExplicit && /(?:人民币|rmb|cny|¥|￥)/i.test(rawText)) {
    currency = "CNY";
  }

  const isIncome = /(?:收入|收款|转入|进账|结款|结算|团餐|包桌|退款|废油|返现)/.test(rawText) && !/(?:买|采购|付|支付|交|报销|运费)/.test(rawText);
  const entryType = isIncome ? "income" : "expense";

  // 支付渠道：仅在原文明确提及时识别，未提及留空（不默认填 Сбер 或 微信）
  let paymentChannel = "";
  if (/(?:сбер|sber|绿卡)/i.test(rawText)) paymentChannel = "Сбер";
  else if (/(?:т-банк|t-bank|tbank|тинькофф|tinkoff|黄卡)/i.test(rawText)) paymentChannel = "Т-Банк";
  else if (/(?:微信|wechat)/i.test(rawText)) paymentChannel = "微信";
  else if (/(?:支付宝|alipay)/i.test(rawText)) paymentChannel = "支付宝";
  else if (/(?:现金|cash|нал)/i.test(rawText)) paymentChannel = "现金";
  else if (/(?:对公|公户|公司账)/.test(rawText)) paymentChannel = "对公";

  // 提取经手人（显式标注优先，其次「人名 + 采购/购买动词」主语）
  let handler = "";
  const explicitHandlerRe = /(?:^|[\s，,。；;、])(?:经手人|经办人|采购人|报销人|付款人)\s*[:：]?\s*([^\s，,。；;、\d]{1,12})/;
  const explicitHandlerMatch = work.match(explicitHandlerRe);
  if (explicitHandlerMatch) {
    handler = sanitizeAccHandler(explicitHandlerMatch[1]);
    work = work.replace(explicitHandlerMatch[0], " ");
  }

  let hadPurchaseVerb = false;
  const nonHandlerSubjectRe = /^(?:今天|今日|昨天|昨日|前天|刚才|刚|又|也|另|另外|顺便|一共|总共|合计|门店|店里|厨房|后厨|前台|公司|我们|大家|微信|支付宝|现金|对公|公户|绿卡|黄卡|刷卡|转账|扫码|线上|线下|本地|国内|淘宝|拼多多|1688|sber|сбер|tbank|tinkoff)$/i;
  const subjectVerbRe = /^\s*([\u4e00-\u9fa5A-Za-z]{1,8}?)(?:[\s]*(?:今天|今日|昨天|昨日|刚才|刚|又|也|帮|去|在[\u4e00-\u9fa5A-Za-z0-9]{1,8}))*[\s]*(?:采购了|购买了|订购了|支付了|报销了|垫付了|买了|购入了|订了|付了|交了|花了|采购|购买|购入|买)\s*/;
  const leadVerbRe = /^\s*(?:今天|今日|昨天|昨日|刚才|刚|又|也|另外|顺便|微信|支付宝|现金|对公|绿卡|黄卡)?[\s]*(?:采购了|购买了|订购了|支付了|报销了|垫付了|买了|购入了|订了|付了|交了|花了|采购|购买|购入|买)\s*/;

  const lvMatch = work.match(leadVerbRe);
  if (lvMatch && lvMatch[0].trim()) {
    const restAfterLead = work.slice(lvMatch[0].length).trim();
    if (restAfterLead) {
      hadPurchaseVerb = true;
      work = restAfterLead;
    }
  } else {
    const svMatch = work.match(subjectVerbRe);
    if (svMatch) {
      const candidate = String(svMatch[1] || "").trim();
      const restAfterVerb = work.slice(svMatch[0].length).trim();
      if (candidate && restAfterVerb) {
        hadPurchaseVerb = true;
        if (!handler && !nonHandlerSubjectRe.test(candidate)) {
          handler = sanitizeAccHandler(candidate);
        }
        work = restAfterVerb;
      }
    }
  }

  // 提取数量与单位
  let quantity = null;
  let unit = "";
  const unitGroup = "公斤|千克|毫升|厘米|kg|ml|cm|斤|两|克|吨|升|箱|盒|包|袋|瓶|桶|罐|件|条|只|根|颗|粒|把|捆|打|套|台|辆|张|块|片|支|双|副|对|组|批|份|碗|盘|个|架|艘|座|棵|朵|串|排|提|板|卷|米|g|l|m";
  const qtyNumGroup = "(?:\\d+(?:\\.\\d+)?|[二三四五六七八九]?十[一二三四五六七八九]?|[半一二两三四五六七八九十])";

  // A) 前置「数量 + 单位 + 品名」（如 3箱鸡蛋 / 一条大恐龙 / 2.5公斤牛肉）
  const leadingQtyRe = new RegExp(`^\\s*(${qtyNumGroup})\\s*(${unitGroup})\\s*(.+)$`, "i");
  // B) 后置「品名 + 数量 + 单位」（如 鸡肉123公斤 / 玉米 1箱）
  const trailingQtyRe = new RegExp(`^(.+?)\\s*(${qtyNumGroup})\\s*(${unitGroup})\\s*$`, "i");
  // C) 口语省略“1”的「动词 + 量词 + 品名」（如 买了个大飞机 -> 个大飞机）
  const impliedOneRe = /^(个|条|只|箱|盒|包|袋|瓶|桶|罐|件|根|把|捆|套|台|辆|张|支|双|副|份|架|提|板|卷)\s*(.+)$/;

  work = work.replace(/\s+/g, " ").trim();
  const lqm = work.match(leadingQtyRe);
  if (lqm && lqm[3] && lqm[3].trim()) {
    const parsedQ = parseChineseSmallQty(lqm[1]);
    if (parsedQ) {
      quantity = parsedQ;
      unit = lqm[2];
      work = lqm[3].trim();
    }
  } else {
    const tqm = work.match(trailingQtyRe);
    if (tqm && tqm[1] && tqm[1].trim()) {
      const parsedQ = parseChineseSmallQty(tqm[2]);
      if (parsedQ) {
        quantity = parsedQ;
        unit = tqm[3];
        work = tqm[1].trim();
      }
    } else if (hadPurchaseVerb) {
      const iom = work.match(impliedOneRe);
      if (iom && iom[2] && iom[2].trim()) {
        quantity = 1;
        unit = iom[1];
        work = iom[2].trim();
      }
    }
  }

  const cleanTitle = work
    .replace(/\s+/g, " ")
    .replace(/^[\s:：\-—，,。；;、]+|[\s:：\-—，,。；;、]+$/g, "")
    .trim() || rawText;

  const catBasis = `${cleanTitle} ${rawText}`;
  let category = entryType === "income" ? "其他收入" : "食材采购";
  if (entryType === "income") {
    if (/(?:团餐|对公)/.test(catBasis)) category = "团餐/对公转账";
    else if (/(?:外卖|平台|yandex|яндекс)/i.test(catBasis)) category = "外卖平台结算";
    else if (/(?:包桌|堂食)/.test(catBasis)) category = "堂食补充/包桌";
    else if (/(?:废油|杂项)/.test(catBasis)) category = "废油/杂项收入";
  } else {
    if (/(?:可乐|饮料|酒|啤酒|白酒|矿泉水|茶|饮品|果汁)/.test(catBasis)) category = "酒水饮料";
    else if (/(?:水电|电费|水费|燃气|煤气|暖气|网费|话费)/.test(catBasis)) category = "水电燃气";
    else if (/(?:房租|物业|押金|租金)/.test(catBasis)) category = "房租物业";
    else if (/(?:工资|薪水|发薪|奖金|提成|社保)/.test(catBasis)) category = "员工工资";
    else if (/(?:打包盒|餐盒|筷子|勺子|纸巾|袋子|耗材|包装|手套|保鲜膜|垃圾袋)/.test(catBasis)) category = "耗材包装";
    else if (/(?:国内|运费|物流|快递|空运|海运|花椒|八角|底料|调料|清关)/.test(catBasis)) category = "国内采购与物流";
    else if (/(?:维修|修理|换件|配件|设备|冰箱|灶|油烟机)/.test(catBasis)) category = "设备维修";
    else if (/(?:广告|推广|传单|营销|活动)/.test(catBasis)) category = "营销推广";
    else if (/(?:牛肉|猪肉|羊肉|鸡|鸭|鱼|虾|肉|菜|青菜|土豆|洋葱|米|面|油|葱|姜|蒜|蛋|豆腐|菌|菇|食材|买菜|水果)/.test(catBasis)) category = "食材采购";
    else category = "杂项支出";
  }

  const rate = currency === "CNY" ? getRateForDate(occDate) : 1;
  const roundedAmt = Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : 0;

  return {
    _uid: "d_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7),
    batch_id: "",
    selected: true,
    is_test: isAccTestModeOn(),
    entry_type: entryType,
    category,
    title: cleanTitle,
    quantity,
    unit,
    note: "",
    currency,
    original_amount: roundedAmt,
    fx_rate: rate,
    rate_locked: false,
    occurred_date: occDate,
    payment_channel: paymentChannel,
    handler,
    source: "manual",
    raw_text: rawText,
    proof_url: "",
    proof_sha256: "",
    needs_review: roundedAmt <= 0,
    review_reason: roundedAmt <= 0 ? "未从文字中识别到金额，请手动补填" : "",
    wecom_inbox_id: null,
    wecom_msg_id: "",
    dup_warning: ""
  };
}

async function addBlankAccountingDraft() {
  if (typeof requirePerm === "function" && !requirePerm("accounting_submit")) return;
  const d = (document.getElementById("accDefaultDateInput")?.value || getMoscowNowParts().date).trim();
  const inputEl = document.getElementById("accBatchTextInput");
  const stEl = document.getElementById("accAiStatus");
  const rawInput = (inputEl?.value || "").trim();

  if (rawInput) {
    const lines = rawInput.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const manualBatchId = lines.length > 1 ? generateAccountingBatchId("man") : "";
    const drafts = assignSplitBatchIds(
      lines.map(line => ({ ...parseLocalQuickAccountingLine(line, d), batch_id: manualBatchId })),
      manualBatchId
    );
    await checkDuplicateHintsForDrafts(drafts);
    accountingDrafts.unshift(...drafts);
    reconcilePendingAccountingDraftBatches();
    if (inputEl) inputEl.value = "";
    renderAccountingDrafts();
    if (stEl) {
      stEl.style.color = "#15803D";
      stEl.textContent = `已填入 ${drafts.length} 笔手工草稿`;
    }
    return;
  }

  accountingDrafts.unshift({
    _uid: "d_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7),
    batch_id: "",
    selected: true,
    is_test: isAccTestModeOn(),
    entry_type: "expense",
    category: "食材采购",
    title: "",
    quantity: null,
    unit: "",
    note: "",
    currency: "RUB",
    original_amount: 0,
    fx_rate: 1,
    rate_locked: false,
    occurred_date: d,
    payment_channel: "",
    handler: "",
    source: "manual",
    raw_text: "",
    proof_url: "",
    proof_sha256: "",
    needs_review: false,
    review_reason: "",
    wecom_inbox_id: null,
    wecom_msg_id: "",
    dup_warning: ""
  });
  renderAccountingDrafts();
}

function detachDraftIfBatchSplitDiverged(d) {
  if (!d) return;
  reconcilePendingAccountingDraftBatches(false);
}

function updateAccountingDraft(uid, field, val) {
  const d = accountingDrafts.find(x => x._uid === uid);
  if (!d) return;
  if (field === "selected") {
    d.selected = Boolean(val);
    updateDraftSummaryBar();
    updateDraftBatchTotalBadge(d.batch_id);
  } else if (field === "is_test") {
    d.is_test = Boolean(val);
    reconcilePendingAccountingDraftBatches(true);
    return;
  } else if (field === "entry_type") {
    d.entry_type = val === "income" ? "income" : "expense";
    const validCats = d.entry_type === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    if (!validCats.includes(d.category)) d.category = validCats[0];
    reconcilePendingAccountingDraftBatches(true);
    return;
  } else if (field === "currency") {
    d.currency = val === "CNY" ? "CNY" : "RUB";
    d.fx_rate = d.currency === "CNY" ? getRateForDate(d.occurred_date) : 1;
    d.rate_locked = false;
    renderAccountingDrafts();
    return;
  } else if (field === "occurred_date") {
    d.occurred_date = val;
    if (d.currency === "CNY" && !d.rate_locked) {
      d.fx_rate = getRateForDate(val);
    }
    reconcilePendingAccountingDraftBatches(true);
    return;
  } else if (field === "quantity") {
    d.quantity = normalizeAccQuantity(val);
    const upEl = document.getElementById(`draftUp_${uid}`);
    if (upEl) upEl.textContent = formatAccUnitPrice(d.original_amount, d.quantity, d.unit, d.currency) || "—";
    return;
  } else if (field === "unit") {
    d.unit = String(val || "").trim().slice(0, 16);
    const upEl = document.getElementById(`draftUp_${uid}`);
    if (upEl) upEl.textContent = formatAccUnitPrice(d.original_amount, d.quantity, d.unit, d.currency) || "—";
    return;
  } else if (field === "original_amount") {
    d.original_amount = Math.max(0, Number(val || 0));
    const rubEl = document.getElementById(`draftRub_${uid}`);
    if (rubEl) rubEl.textContent = fmtRub(d.currency === "CNY" ? d.original_amount * d.fx_rate : d.original_amount);
    const upEl = document.getElementById(`draftUp_${uid}`);
    if (upEl) upEl.textContent = formatAccUnitPrice(d.original_amount, d.quantity, d.unit, d.currency) || "—";
    updateDraftBatchTotalBadge(d.batch_id);
    updateDraftSummaryBar();
    return;
  } else if (field === "fx_rate") {
    d.fx_rate = Math.max(0.01, Number(val || 1));
    d.rate_locked = true;
    const rubEl = document.getElementById(`draftRub_${uid}`);
    if (rubEl) rubEl.textContent = fmtRub(d.currency === "CNY" ? d.original_amount * d.fx_rate : d.original_amount);
    updateDraftBatchTotalBadge(d.batch_id);
    updateDraftSummaryBar();
    return;
  } else {
    d[field] = val;
  }
}

function updateDraftBatchTotalBadge(batchId) {
  if (!batchId) return;
  const el = document.getElementById(`draftBatchTotal_${batchId}`);
  if (!el) return;
  const rows = accountingDrafts.filter(x => x.batch_id === batchId && x.selected);
  let expRub = 0, incRub = 0;
  rows.forEach(d => {
    const rub = d.currency === "CNY" ? Number(d.original_amount || 0) * Number(d.fx_rate || 1) : Number(d.original_amount || 0);
    if (d.entry_type === "income") incRub += rub;
    else expRub += rub;
  });
  const parts = [];
  if (expRub > 0 || incRub === 0) parts.push(`<span style="color:#B91C1C;">总支出 ${fmtRub(expRub)}</span>`);
  if (incRub > 0) parts.push(`<span style="color:#15803D;">总收入 ${fmtRub(incRub)}</span>`);
  el.innerHTML = parts.join(" · ");
}

function toggleDraftBatchSelected(batchId, checked) {
  accountingDrafts.forEach(d => {
    if (d.batch_id === batchId) d.selected = Boolean(checked);
  });
  renderAccountingDrafts();
}

function updateDraftBatchField(batchId, field, val) {
  accountingDrafts.forEach(d => {
    if (d.batch_id !== batchId) return;
    if (field === "occurred_date") {
      d.occurred_date = val;
      if (d.currency === "CNY" && !d.rate_locked) d.fx_rate = getRateForDate(val);
    } else if (field === "is_test") {
      d.is_test = Boolean(val);
    } else {
      d[field] = val;
    }
  });
  if (field === "is_test" || field === "occurred_date") {
    reconcilePendingAccountingDraftBatches(true);
  }
}

function toggleDraftBatchExpand(batchId) {
  if (accCollapsedDraftBatches.has(batchId)) accCollapsedDraftBatches.delete(batchId);
  else accCollapsedDraftBatches.add(batchId);
  renderAccountingDrafts();
}

function removeDraftBatch(batchId) {
  accountingDrafts = accountingDrafts.filter(x => x.batch_id !== batchId);
  accCollapsedDraftBatches.delete(batchId);
  renderAccountingDrafts();
}

function addDraftRowToBatch(batchId) {
  const sample = accountingDrafts.find(x => x.batch_id === batchId);
  const sampleType = sample && sample.entry_type === "income" ? "income" : "expense";
  const newRow = {
    _uid: "d_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7),
    batch_id: batchId,
    selected: true,
    is_test: sample ? Boolean(sample.is_test) : isAccTestModeOn(),
    entry_type: sampleType,
    category: sampleType === "income" ? INCOME_CATEGORIES[0] : "食材采购",
    title: "",
    quantity: null,
    unit: "",
    note: "",
    currency: "RUB",
    original_amount: 0,
    fx_rate: 1,
    rate_locked: false,
    occurred_date: sample ? sample.occurred_date : getMoscowNowParts().date,
    payment_channel: sample ? sample.payment_channel : "",
    handler: sample ? sample.handler : "",
    source: sample ? sample.source : "manual",
    raw_text: "",
    proof_url: "",
    proof_sha256: "",
    needs_review: false,
    review_reason: "",
    wecom_inbox_id: sample ? sample.wecom_inbox_id : null,
    wecom_msg_id: sample ? sample.wecom_msg_id : "",
    dup_warning: ""
  };
  // Insert right after the last item of this batch
  let lastIdx = -1;
  accountingDrafts.forEach((x, idx) => { if (x.batch_id === batchId) lastIdx = idx; });
  if (lastIdx >= 0) accountingDrafts.splice(lastIdx + 1, 0, newRow);
  else accountingDrafts.unshift(newRow);
  accCollapsedDraftBatches.delete(batchId);
  renderAccountingDrafts();
}

function removeAccountingDraft(uid) {
  accountingDrafts = accountingDrafts.filter(x => x._uid !== uid);
  renderAccountingDrafts();
}

function clearAllAccountingDrafts() {
  if (!accountingDrafts.length) return;
  if (!confirm("确定清空当前所有待确认草稿吗？（不会删除已入账流水）")) return;
  accountingDrafts = [];
  accCollapsedDraftBatches.clear();
  renderAccountingDrafts();
}

function updateDraftSummaryBar() {
  const sumEl = document.getElementById("accDraftSummaryText");
  if (!sumEl) return;
  const active = accountingDrafts.filter(d => d.selected);
  let expRub = 0, incRub = 0;
  active.forEach(d => {
    const rub = d.currency === "CNY" ? Number(d.original_amount || 0) * Number(d.fx_rate || 1) : Number(d.original_amount || 0);
    if (d.entry_type === "income") incRub += rub;
    else expRub += rub;
  });
  sumEl.innerHTML = `已勾选 <b>${active.length}</b> / ${accountingDrafts.length} 笔 · 预计支出 <b style="color:#B91C1C;">${fmtRub(expRub)}</b> · 预计收入 <b style="color:#15803D;">${fmtRub(incRub)}</b>`;
}

function renderSingleDraftCardHtml(d, srcMap) {
  const rubVal = d.currency === "CNY" ? Number(d.original_amount || 0) * Number(d.fx_rate || 1) : Number(d.original_amount || 0);
  const isWarn = d.needs_review || Boolean(d.dup_warning);
  const upStr = formatAccUnitPrice(d.original_amount, d.quantity, d.unit, d.currency);
  return `
    <div class="acc-draft-card ${isWarn ? "warn" : ""}">
      <div class="acc-draft-top">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <label style="display:inline-flex;align-items:center;gap:6px;font-weight:800;font-size:13px;cursor:pointer;">
            <input type="checkbox" ${d.selected ? "checked" : ""} onchange="updateAccountingDraft('${d._uid}', 'selected', this.checked)" />
            <span>${srcMap[d.source] || "AI"}</span>
          </label>
          <label style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:700;color:${d.is_test ? "#5B21B6" : "#64748b"};background:${d.is_test ? "#EDE9FE" : "#F3F4F6"};padding:2px 7px;border-radius:6px;cursor:pointer;">
            <input type="checkbox" ${d.is_test ? "checked" : ""} onchange="updateAccountingDraft('${d._uid}', 'is_test', this.checked)" />
            ${accIco("flask", "ui-ico sm")} 调试
          </label>
          <span id="draftUp_${d._uid}" class="acc-unit-price">${upStr ? `单价：${escHtml(upStr)}` : ""}</span>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <span id="draftRub_${d._uid}" style="font-size:13.5px;font-weight:800;color:${d.entry_type === "income" ? "#15803D" : "#B91C1C"};">折合：${fmtRub(rubVal)}</span>
          <button type="button" class="btn btn-gray" style="padding:3px 8px;font-size:11.5px;" onclick="removeAccountingDraft('${d._uid}')">移除</button>
        </div>
      </div>
      ${(d.needs_review || d.dup_warning) ? `
        <div style="margin:6px 0;padding:6px 9px;border-radius:7px;background:#FEF3C7;color:#92400E;font-size:12px;font-weight:700;">
          ${d.review_reason ? `${accIco("alert", "ui-ico sm")} ${escHtml(d.review_reason)}` : ""} ${d.dup_warning ? escHtml(d.dup_warning) : ""}
        </div>
      ` : ""}
      <div class="acc-draft-grid">
        <div>
          <label>收 / 支</label>
          <select onchange="updateAccountingDraft('${d._uid}', 'entry_type', this.value)">
            <option value="expense" ${d.entry_type === "expense" ? "selected" : ""}>支出</option>
            <option value="income" ${d.entry_type === "income" ? "selected" : ""}>收入</option>
          </select>
        </div>
        <div>
          <label>日期 (MSK)</label>
          <input type="date" value="${escHtml(d.occurred_date)}" onchange="updateAccountingDraft('${d._uid}', 'occurred_date', this.value)" />
        </div>
        <div>
          <label>科目分类</label>
          <select onchange="updateAccountingDraft('${d._uid}', 'category', this.value)">${buildCategoryOptionsHtml(d.entry_type, d.category)}</select>
        </div>
        <div>
          <label>事由 / 品名 *</label>
          <input value="${escHtml(d.title)}" placeholder="如：鸡肉、电费" oninput="updateAccountingDraft('${d._uid}', 'title', this.value)" />
        </div>
        <div>
          <label>数量</label>
          <input type="number" step="0.001" min="0" value="${d.quantity ?? ""}" placeholder="如：123" oninput="updateAccountingDraft('${d._uid}', 'quantity', this.value)" />
        </div>
        <div>
          <label>单位</label>
          <input list="accUnitDatalist" value="${escHtml(d.unit || "")}" placeholder="公斤/斤/箱" oninput="updateAccountingDraft('${d._uid}', 'unit', this.value)" />
        </div>
        <div>
          <label>币种</label>
          <select onchange="updateAccountingDraft('${d._uid}', 'currency', this.value)">
            <option value="RUB" ${d.currency === "RUB" ? "selected" : ""}>卢布 (₽)</option>
            <option value="CNY" ${d.currency === "CNY" ? "selected" : ""}>人民币 (¥)</option>
          </select>
        </div>
        <div>
          <label>原币金额 *</label>
          <input type="number" step="0.01" min="0" value="${Number(d.original_amount || 0)}" oninput="updateAccountingDraft('${d._uid}', 'original_amount', this.value)" />
        </div>
        ${d.currency === "CNY" ? `
          <div>
            <label>折算汇率 (¥→₽)</label>
            <input type="number" step="0.01" min="0.01" value="${Number(d.fx_rate || 12)}" oninput="updateAccountingDraft('${d._uid}', 'fx_rate', this.value)" />
          </div>
        ` : ""}
        <div>
          <label>支付渠道</label>
          <select onchange="updateAccountingDraft('${d._uid}', 'payment_channel', this.value)">${buildChannelOptionsHtml(d.payment_channel)}</select>
        </div>
        <div>
          <label>经手人</label>
          <input value="${escHtml(d.handler)}" placeholder="如：老张" oninput="updateAccountingDraft('${d._uid}', 'handler', this.value)" onchange="reconcilePendingAccountingDraftBatches(true)" />
        </div>
        <div>
          <label>备注</label>
          <input value="${escHtml(d.note)}" placeholder="选填" oninput="updateAccountingDraft('${d._uid}', 'note', this.value)" />
        </div>
      </div>
      ${(d.proof_url || d.raw_text) ? `
        <div style="display:flex;gap:10px;align-items:center;margin-top:8px;font-size:12px;color:#786452;flex-wrap:wrap;">
          ${d.proof_url ? `<img src="${escHtml(safeHttpUrl(d.proof_url))}" onclick="openAccImagePreview('${escHtml(safeHttpUrl(d.proof_url))}')" style="height:42px;border-radius:6px;border:1px solid #DECBB4;cursor:zoom-in;" title="点击放大查看小票" />` : ""}
          ${d.raw_text ? `<span>原文：${escHtml(d.raw_text)}</span>` : ""}
        </div>
      ` : ""}
    </div>
  `;
}

function renderBatchDraftCardHtml(batchId, rows, srcMap) {
  const first = rows[0];
  const allSelected = rows.every(r => r.selected);
  const selectedRows = rows.filter(r => r.selected);
  const anyWarn = rows.some(r => r.needs_review || Boolean(r.dup_warning));
  const isCollapsed = accCollapsedDraftBatches.has(batchId);
  let expRub = 0, incRub = 0;
  selectedRows.forEach(d => {
    const rub = d.currency === "CNY" ? Number(d.original_amount || 0) * Number(d.fx_rate || 1) : Number(d.original_amount || 0);
    if (d.entry_type === "income") incRub += rub;
    else expRub += rub;
  });
  const totalParts = [];
  if (expRub > 0 || incRub === 0) totalParts.push(`<span style="color:#B91C1C;">总支出 ${fmtRub(expRub)}</span>`);
  if (incRub > 0) totalParts.push(`<span style="color:#15803D;">总收入 ${fmtRub(incRub)}</span>`);
  const previewTitles = rows.slice(0, 4).map(r => r.title || r.category).filter(Boolean).join("、") + (rows.length > 4 ? ` 等 ${rows.length} 项` : "");
  const proofUrl = rows.find(r => r.proof_url)?.proof_url || "";
  const isIncBatch = first.entry_type === "income" && rows.every(r => r.entry_type === "income");
  const sourceLabels = Array.from(new Set(rows.map(r => srcMap[r.source] || "AI")));
  const sourceText = sourceLabels.join(" + ");
  const batchChannel = rows.find(r => r.payment_channel)?.payment_channel || "";

  return `
    <div class="acc-batch-card ${anyWarn ? "warn" : ""}">
      <div class="acc-batch-head">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <label style="display:inline-flex;align-items:center;gap:6px;font-weight:800;font-size:13.5px;cursor:pointer;">
            <input type="checkbox" ${allSelected ? "checked" : ""} onchange="toggleDraftBatchSelected('${escHtml(batchId)}', this.checked)" />
            <span class="acc-type-pill ${isIncBatch ? "inc" : "exp"}">${isIncBatch ? "收入批次" : "支出批次"}</span>
            <span>${accIco("box", "ui-ico sm")} ${escHtml(sourceText)} · 共 ${rows.length} 项</span>
          </label>
          <span style="font-size:12px;color:#786452;">${escHtml(previewTitles)}</span>
          <label style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:700;color:${first.is_test ? "#5B21B6" : "#64748b"};background:${first.is_test ? "#EDE9FE" : "#F3F4F6"};padding:2px 7px;border-radius:6px;cursor:pointer;">
            <input type="checkbox" ${first.is_test ? "checked" : ""} onchange="updateDraftBatchField('${escHtml(batchId)}', 'is_test', this.checked)" />
            ${accIco("flask", "ui-ico sm")} 整批调试
          </label>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span id="draftBatchTotal_${escHtml(batchId)}" style="font-size:14px;font-weight:800;">${totalParts.join(" · ")}</span>
          <button type="button" class="btn btn-gray" style="padding:3px 9px;font-size:12px;" onclick="toggleDraftBatchExpand('${escHtml(batchId)}')">${isCollapsed ? `展开明细 (${rows.length})` : "收起明细"}</button>
          <button type="button" class="btn btn-gray" style="padding:3px 8px;font-size:12px;" onclick="addDraftRowToBatch('${escHtml(batchId)}')">+ 加一行</button>
          <button type="button" class="btn btn-red" style="padding:3px 8px;font-size:12px;" onclick="removeDraftBatch('${escHtml(batchId)}')">移除整批</button>
        </div>
      </div>

      <div class="acc-batch-meta">
        <div>
          <label>整批日期 (MSK)</label>
          <input type="date" value="${escHtml(first.occurred_date)}" onchange="updateDraftBatchField('${escHtml(batchId)}', 'occurred_date', this.value)" />
        </div>
        <div>
          <label>整批经手人</label>
          <input value="${escHtml(first.handler || "")}" placeholder="统一填经手人（如：老张）" oninput="updateDraftBatchField('${escHtml(batchId)}', 'handler', this.value)" onchange="reconcilePendingAccountingDraftBatches(true)" />
        </div>
        <div>
          <label>整批支付渠道</label>
          <select onchange="updateDraftBatchField('${escHtml(batchId)}', 'payment_channel', this.value)">${buildChannelOptionsHtml(batchChannel)}</select>
        </div>
        ${proofUrl ? `
          <div style="display:flex;align-items:flex-end;gap:6px;">
            <img src="${escHtml(safeHttpUrl(proofUrl))}" onclick="openAccImagePreview('${escHtml(safeHttpUrl(proofUrl))}')" style="height:34px;border-radius:6px;border:1px solid #DECBB4;cursor:zoom-in;" title="点击看凭证原图" />
            <span style="font-size:11.5px;color:#786452;">点击看小票</span>
          </div>
        ` : ""}
      </div>

      ${isCollapsed ? "" : `
        <div class="acc-batch-table-wrap">
          <table class="acc-batch-table">
            <thead>
              <tr>
                <th style="width:28px;">选</th>
                <th style="width:66px;">收/支</th>
                <th style="width:118px;">科目</th>
                <th style="min-width:110px;">品名 / 事由 *</th>
                <th style="width:74px;">数量</th>
                <th style="width:68px;">单位</th>
                <th style="width:88px;">单价</th>
                <th style="width:64px;">币种</th>
                <th style="width:94px;">金额 *</th>
                <th style="min-width:95px;">备注</th>
                <th style="width:42px;">删</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map(d => {
                const isRowWarn = d.needs_review || Boolean(d.dup_warning);
                const upStr = formatAccUnitPrice(d.original_amount, d.quantity, d.unit, d.currency) || "—";
                return `
                  <tr class="${isRowWarn ? "warn-row" : ""}">
                    <td><input type="checkbox" ${d.selected ? "checked" : ""} onchange="updateAccountingDraft('${d._uid}', 'selected', this.checked)" /></td>
                    <td>
                      <select onchange="updateAccountingDraft('${d._uid}', 'entry_type', this.value)">
                        <option value="expense" ${d.entry_type === "expense" ? "selected" : ""}>支出</option>
                        <option value="income" ${d.entry_type === "income" ? "selected" : ""}>收入</option>
                      </select>
                    </td>
                    <td><select onchange="updateAccountingDraft('${d._uid}', 'category', this.value)">${buildCategoryOptionsHtml(d.entry_type, d.category)}</select></td>
                    <td>
                      <input value="${escHtml(d.title)}" placeholder="品名" oninput="updateAccountingDraft('${d._uid}', 'title', this.value)" />
                      ${isRowWarn ? `<div style="font-size:11px;color:#92400E;margin-top:2px;">${accIco("alert", "ui-ico sm")} ${escHtml([d.review_reason, d.dup_warning].filter(Boolean).join(" "))}</div>` : ""}
                    </td>
                    <td><input type="number" step="0.001" min="0" value="${d.quantity ?? ""}" placeholder="-" oninput="updateAccountingDraft('${d._uid}', 'quantity', this.value)" /></td>
                    <td><input list="accUnitDatalist" value="${escHtml(d.unit || "")}" placeholder="公斤" oninput="updateAccountingDraft('${d._uid}', 'unit', this.value)" /></td>
                    <td><span id="draftUp_${d._uid}" class="acc-unit-price">${escHtml(upStr)}</span></td>
                    <td>
                      <select onchange="updateAccountingDraft('${d._uid}', 'currency', this.value)">
                        <option value="RUB" ${d.currency === "RUB" ? "selected" : ""}>₽</option>
                        <option value="CNY" ${d.currency === "CNY" ? "selected" : ""}>¥</option>
                      </select>
                    </td>
                    <td>
                      <input type="number" step="0.01" min="0" value="${Number(d.original_amount || 0)}" oninput="updateAccountingDraft('${d._uid}', 'original_amount', this.value)" />
                      ${d.currency === "CNY" ? `<div style="font-size:10.5px;color:#786452;">×${d.fx_rate}=<span id="draftRub_${d._uid}">${fmtRub(Number(d.original_amount || 0) * Number(d.fx_rate || 1))}</span></div>` : ""}
                    </td>
                    <td><input value="${escHtml(d.note)}" placeholder="选填" oninput="updateAccountingDraft('${d._uid}', 'note', this.value)" /></td>
                    <td><button type="button" class="btn btn-gray" style="padding:2px 6px;font-size:11px;" onclick="removeAccountingDraft('${d._uid}')">✕</button></td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
      `}
    </div>
  `;
}

function renderAccountingDrafts() {
  const wrap = document.getElementById("accDraftsContainer");
  if (!wrap) return;
  if (!accountingDrafts.length) {
    wrap.innerHTML = `<div style="text-align:center;color:#9A8470;font-size:13px;padding:22px 10px;border:1.5px dashed #DECBB4;border-radius:10px;background:#FFFDF9;">暂无待确认草稿</div>`;
    updateDraftSummaryBar();
    return;
  }
  const srcMap = { ai_text: "文本拆分", ai_image: "识图", ai_voice: "语音", wecom_pull: "企微拉取", manual: "手工" };

  // Group drafts by batch_id while preserving order
  const groups = [];
  const groupMap = new Map();
  accountingDrafts.forEach(d => {
    const key = d.batch_id ? `batch:${d.batch_id}` : `single:${d._uid}`;
    if (!groupMap.has(key)) {
      const g = { key, batchId: d.batch_id || "", rows: [] };
      groupMap.set(key, g);
      groups.push(g);
    }
    groupMap.get(key).rows.push(d);
  });

  wrap.innerHTML = groups.map(g => {
    if (g.batchId && g.rows.length >= 2) {
      return renderBatchDraftCardHtml(g.batchId, g.rows, srcMap);
    }
    return g.rows.map(d => renderSingleDraftCardHtml(d, srcMap)).join("");
  }).join("");
  updateDraftSummaryBar();
}

async function confirmAllAccountingDrafts() {
  if (typeof requirePerm === "function" && !requirePerm("accounting_submit")) return;
  let selected = accountingDrafts.filter(d => d.selected);
  if (!selected.length) { alert("请至少勾选 1 条要入账的草稿"); return; }

  const invalid = selected.find(d => !String(d.title || "").trim() || Number(d.original_amount || 0) <= 0);
  if (invalid) {
    alert(`有选中的草稿缺少事由或金额为 0（${invalid.title || "未命名"}），请先补全或取消勾选！`);
    return;
  }

  // 防重保险 3：对带有重复预警标签（dup_warning）的草稿弹出二次确认
  const dupFlagged = selected.filter(d => d.dup_warning);
  if (dupFlagged.length) {
    const preview = dupFlagged.slice(0, 5)
      .map(d => `· ${d.title}（${d.original_amount} ${d.currency}）${d.dup_warning}`)
      .join("\n");
    const more = dupFlagged.length > 5 ? `\n…等共 ${dupFlagged.length} 笔疑似重复` : "";
    if (!confirm(`⚠️ 检测到以下草稿存在重复预警：\n\n${preview}${more}\n\n确认仍要继续入账吗？（点「取消」可先核对或取消勾选）`)) {
      return;
    }
  }

  const btn = document.getElementById("btnConfirmAllDrafts");
  if (btn) { btn.disabled = true; btn.textContent = "正在入账..."; }

  try {
    // 防重保险 1：入库前实时核查 wecom_accounting_inbox.status 与 accounting_entries.wecom_msg_id，拦截多标签页/多人重复入账
    const checkInboxIds = Array.from(new Set(selected.map(d => Number(d.wecom_inbox_id)).filter(n => Number.isFinite(n) && n > 0)));
    const checkMsgIds = Array.from(new Set(selected.map(d => String(d.wecom_msg_id || "").trim()).filter(Boolean)));
    const alreadyDoneInboxIds = new Set();
    const alreadyDoneMsgIds = new Set();

    if (checkInboxIds.length) {
      const ibRes = await authFetch(
        `${SUPABASE_URL}/wecom_accounting_inbox?id=in.(${checkInboxIds.join(",")})&select=id,status`,
        { headers: HEADERS }
      );
      if (ibRes.ok) {
        const ibRows = await ibRes.json();
        (ibRows || []).forEach(r => {
          if (r.status && r.status !== "pending") alreadyDoneInboxIds.add(Number(r.id));
        });
      }
    }
    if (checkMsgIds.length) {
      const encodedIn = encodeURIComponent(checkMsgIds.map(id => `"${id.replace(/"/g, '\\"')}"`).join(","));
      const msgRes = await authFetch(
        `${SUPABASE_URL}/accounting_entries?wecom_msg_id=in.(${encodedIn})&select=wecom_msg_id`,
        { headers: HEADERS }
      );
      if (msgRes.ok) {
        const msgRows = await msgRes.json();
        (msgRows || []).forEach(r => {
          if (r.wecom_msg_id) alreadyDoneMsgIds.add(String(r.wecom_msg_id));
        });
      }
    }

    const skippedDupes = [];
    if (alreadyDoneInboxIds.size || alreadyDoneMsgIds.size) {
      const remain = [];
      selected.forEach(d => {
        const dupByInbox = d.wecom_inbox_id && alreadyDoneInboxIds.has(Number(d.wecom_inbox_id));
        const dupByMsg = d.wecom_msg_id && alreadyDoneMsgIds.has(String(d.wecom_msg_id).trim());
        if (dupByInbox || dupByMsg) skippedDupes.push(d);
        else remain.push(d);
      });
      if (skippedDupes.length) {
        const skipUidSet = new Set(skippedDupes.map(d => d._uid));
        accountingDrafts = accountingDrafts.filter(d => !skipUidSet.has(d._uid));
        renderAccountingDrafts();
        loadWecomAccountingInbox(false);
        selected = remain;
        if (!selected.length) {
          const skipList = skippedDupes.slice(0, 5).map(d => `· ${d.title}（${d.original_amount} ${d.currency}）`).join("\n");
          alert(`🚫 已拦截 ${skippedDupes.length} 笔企微重复入账（这些消息已在其他窗口或此前入账/忽略，已自动从草稿移除）：\n\n${skipList}`);
          return;
        }
      }
    }

    // 方案 A：仅对“无 batch_id 的手工单笔草稿”按 (日期 + 经手人 + 收支方向 + 测试标记) 分组，同组 >= 2 笔才赋予同一提交批次号，绝不混并不同日期/经手人/收支方向/测试状态
    const unbatchedByKey = new Map();
    selected.forEach(d => {
      if (String(d.batch_id || "").trim()) return;
      const k = makeAccountingBatchFullKey(d);
      if (!unbatchedByKey.has(k)) unbatchedByKey.set(k, []);
      unbatchedByKey.get(k).push(d);
    });
    const unbatchedSubmitIdMap = new Map();
    const baseSubBatchId = unbatchedByKey.size ? generateAccountingBatchId("sub") : "";
    let subIdx = 0;
    unbatchedByKey.forEach((groupRows, k) => {
      if (groupRows.length >= 2) {
        subIdx += 1;
        unbatchedSubmitIdMap.set(k, unbatchedByKey.size === 1 ? baseSubBatchId : `${baseSubBatchId}_${subIdx}`);
      }
    });
    const buildInsertRow = (d, includeV16) => {
      const base = {
        occurred_date: d.occurred_date,
        entry_type: d.entry_type,
        category: d.category,
        title: String(d.title).trim(),
        note: String(d.note || "").trim(),
        currency: d.currency,
        original_amount: Number(d.original_amount),
        fx_rate: d.currency === "CNY" ? Number(d.fx_rate || getRateForDate(d.occurred_date)) : 1,
        rate_locked: Boolean(d.rate_locked),
        payment_channel: d.payment_channel || "",
        handler: d.handler || "",
        source: d.source || "manual",
        raw_text: d.raw_text || "",
        proof_url: d.proof_url || "",
        proof_sha256: d.proof_sha256 || "",
        needs_review: false,
        is_test: Boolean(d.is_test) || isAccTestModeOn(),
        wecom_msg_id: d.wecom_msg_id || null
      };
      if (includeV16) {
        const ownBatchId = String(d.batch_id || "").trim();
        base.batch_id = ownBatchId || unbatchedSubmitIdMap.get(makeAccountingBatchFullKey(d)) || "";
        base.quantity = normalizeAccQuantity(d.quantity);
        base.unit = String(d.unit || "").trim().slice(0, 16);
      }
      return base;
    };

    let v16FallbackUsed = false;
    let res = await authFetch(`${SUPABASE_URL}/accounting_entries`, {
      method: "POST",
      headers: { ...HEADERS, "Prefer": "return=representation" },
      body: JSON.stringify(selected.map(d => buildInsertRow(d, true)))
    });
    if (!res.ok && res.status === 400) {
      const errTxt = await res.clone().text().catch(() => "");
      if (/batch_id|quantity|unit|schema cache|PGRST204/i.test(errTxt)) {
        v16FallbackUsed = true;
        res = await authFetch(`${SUPABASE_URL}/accounting_entries`, {
          method: "POST",
          headers: { ...HEADERS, "Prefer": "return=representation" },
          body: JSON.stringify(selected.map(d => buildInsertRow(d, false)))
        });
      }
    }
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      throw new Error(`入账失败（HTTP ${res.status}）：${errTxt.slice(0, 160)}`);
    }
    const inserted = await res.json();

    // 防重保险 2：同步把关联的企微收件箱标记为 imported，检查 res.ok 并自动重试 1 次；仍失败时显式提醒人工忽略
    const inboxIds = Array.from(new Set(selected.map(d => d.wecom_inbox_id).filter(Boolean)));
    const failedInboxIds = [];
    for (const ibId of inboxIds) {
      let markedOk = false;
      for (let attempt = 0; attempt < 2 && !markedOk; attempt++) {
        try {
          const patchRes = await authFetch(`${SUPABASE_URL}/wecom_accounting_inbox?id=eq.${ibId}`, {
            method: "PATCH",
            headers: HEADERS,
            body: JSON.stringify({
              status: "imported",
              imported_entry_ids: Array.isArray(inserted) ? inserted.map(x => x.id) : [],
              updated_at: new Date().toISOString()
            })
          });
          if (patchRes.ok) markedOk = true;
        } catch (e) {}
      }
      if (!markedOk) failedInboxIds.push(ibId);
    }

    const insertedSet = new Set(selected.map(d => d._uid));
    const committedBatchIds = new Set(selected.map(d => String(d.batch_id || "").trim()).filter(Boolean));
    accountingDrafts = accountingDrafts.filter(d => !insertedSet.has(d._uid));
    // 若同一批中有未勾选留下的草稿，已入账的那部分已锁定，剩余草稿换新批次号，避免后续再并入已确认流水
    if (committedBatchIds.size && accountingDrafts.length) {
      const remappedBatchIds = new Map();
      accountingDrafts.forEach(d => {
        const bId = String(d.batch_id || "").trim();
        if (bId && committedBatchIds.has(bId)) {
          if (!remappedBatchIds.has(bId)) {
            remappedBatchIds.set(bId, generateAccountingBatchId("rem"));
          }
          d.batch_id = remappedBatchIds.get(bId);
        }
      });
      reconcilePendingAccountingDraftBatches();
    }
    renderAccountingDrafts();
    if (inboxIds.length) loadWecomAccountingInbox(false);

    // 异步发送确认入账回执到企微群（测试账目发调试群，正式账目发采购群）
    sendAccountingEntriesReceipt(selected).catch(() => {});

    const stEl = document.getElementById("accAiStatus");
    if (stEl) {
      stEl.style.color = (failedInboxIds.length || v16FallbackUsed) ? "#d97706" : "#15803D";
      stEl.textContent = `已入账 ${selected.length} 笔` +
        (skippedDupes.length ? `（跳过 ${skippedDupes.length} 笔重复）` : "") +
        (failedInboxIds.length ? `，${failedInboxIds.length} 条企微状态回写失败` : "");
    }
    if (skippedDupes.length) {
      alert(`其余 ${selected.length} 笔已入账；另有 ${skippedDupes.length} 笔企微账目已在其他窗口入账/忽略，已自动移除。`);
    }
    if (failedInboxIds.length) {
      alert(`账目已入账，但有 ${failedInboxIds.length} 条企微消息（ID: ${failedInboxIds.join(", ")}）标记「已导入」失败，请手动忽略。`);
    }
  } catch (e) {
    alert(e.message || "入账失败");
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = `${accIco("check")} 确认全部入账`; }
  }
}

// ---------------- 1.9 支出明细 3 个整月保留提醒、CSV 备份与分类汇总归档 ----------------
function getAccRetentionCutoffInfo() {
  const mskMs = Date.now() + 3 * 3600 * 1000;
  const d = new Date(mskMs);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth(); // 0-indexed
  const pad = n => String(n).padStart(2, "0");
  const curMonth = `${y}-${pad(m + 1)}`;
  const todayStr = `${y}-${pad(m + 1)}-${pad(d.getUTCDate())}`;
  const cutoffDateObj = new Date(Date.UTC(y, m - 3, 1));
  const cutoffDate = `${cutoffDateObj.getUTCFullYear()}-${pad(cutoffDateObj.getUTCMonth() + 1)}-01`;
  const retainedFullMonths = [];
  for (let i = 3; i >= 1; i--) {
    const dt = new Date(Date.UTC(y, m - i, 1));
    retainedFullMonths.push(`${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}`);
  }
  return { today_msk: todayStr, current_month: curMonth, cutoff_date: cutoffDate, retained_full_months: retainedFullMonths };
}

function getAccExpiredSignature(status) {
  const list = Array.isArray(status?.expired_months) ? status.expired_months : [];
  return list.map(m => `${m.month_key}:${m.entry_count}`).join("|");
}

function csvEscapeCell(val) {
  let s = String(val ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

async function checkAccountingRetentionStatus(force = false) {
  const bannerEl = document.getElementById("accRetentionBanner");
  if (!bannerEl) return null;
  if (!force && accRetentionStatus && (Date.now() - accRetentionCheckedAt) < 60000) {
    renderAccRetentionBanner();
    return accRetentionStatus;
  }

  const localInfo = getAccRetentionCutoffInfo();
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/get_accounting_retention_status`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({})
    });
    if (res.ok) {
      const data = await res.json().catch(() => null);
      if (data && data.ok) {
        accRetentionStatus = data;
        accRetentionCheckedAt = Date.now();
        renderAccRetentionBanner();
        return accRetentionStatus;
      }
    } else if (res.status === 404) {
      // v19 SQL 尚未执行时的降级检测：直接轻量查询超期支出条数，仍可提前提醒导出 CSV
      const fbRes = await authFetch(
        `${SUPABASE_URL}/accounting_entries?entry_type=eq.expense&occurred_date=lt.${localInfo.cutoff_date}&is_test=eq.false&select=occurred_date,amount_rub&limit=2000`,
        { headers: HEADERS }
      );
      if (fbRes.ok) {
        const rows = await fbRes.json().catch(() => []);
        const byMonth = new Map();
        (Array.isArray(rows) ? rows : []).forEach(r => {
          const mk = String(r.occurred_date || "").slice(0, 7);
          if (!/^\d{4}-\d{2}$/.test(mk)) return;
          if (!byMonth.has(mk)) byMonth.set(mk, { month_key: mk, entry_count: 0, total_rub: 0 });
          const b = byMonth.get(mk);
          b.entry_count += 1;
          b.total_rub += Number(r.amount_rub || 0);
        });
        const expired = Array.from(byMonth.values()).sort((a, b) => a.month_key.localeCompare(b.month_key));
        accRetentionStatus = {
          ok: true,
          _fallback_v19_missing: true,
          ...localInfo,
          expired_months: expired,
          expired_total_rows: expired.reduce((s, x) => s + x.entry_count, 0),
          expired_test_rows: 0,
          archived_months: []
        };
        accRetentionCheckedAt = Date.now();
        renderAccRetentionBanner();
        return accRetentionStatus;
      }
    }
  } catch (e) {}
  return null;
}

function renderAccRetentionBanner() {
  const bannerEl = document.getElementById("accRetentionBanner");
  if (!bannerEl) return;
  const st = accRetentionStatus;
  const expired = Array.isArray(st?.expired_months) ? st.expired_months : [];
  const expiredTestRows = Number(st?.expired_test_rows || 0);

  if (!st || (!expired.length && expiredTestRows <= 0)) {
    bannerEl.style.display = "none";
    bannerEl.innerHTML = "";
    return;
  }

  const canArchive = typeof hasPerm === "function" ? hasPerm("accounting_edit_delete") : true;
  const retainedText = (st.retained_full_months || []).join("、");
  const curSig = getAccExpiredSignature(st);
  const exportedNow = Boolean(curSig && accExpiredCsvExportedSig === curSig);

  const monthChips = expired.map(m => `
    <span class="ai-sketch-chip" style="background:#FFFBEB;border-color:#F59E0B;color:#92400E;">
      <b>${escHtml(m.month_key)}</b>：${Number(m.entry_count || 0)} 笔 · ${fmtRub(m.total_rub)}
    </span>
  `).join("");

  bannerEl.style.display = "block";
  bannerEl.innerHTML = `
    <div class="panel-card" style="background:#FFFBF2;border:1.5px solid #F59E0B;padding:12px 15px;margin-bottom:0;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
        <div style="flex:1;min-width:260px;">
          <div style="display:flex;align-items:center;gap:6px;font-size:14px;font-weight:800;color:#92400E;">
            ${accIco("alert")}
            <span>支出明细超期提醒：请先导出 CSV 备份，再归档清理</span>
          </div>
          <div style="font-size:12.5px;color:#78350F;margin-top:4px;line-height:1.55;">
            按整月规则，线上仅保留过去 <b>3 个整月</b>（${escHtml(retainedText)}）及本月（${escHtml(st.current_month || "")}）的支出明细。
            当前检测到 <b>${expired.length}</b> 个超期月份（共 <b>${Number(st.expired_total_rows || 0)}</b> 笔正式支出明细${expiredTestRows > 0 ? ` + ${expiredTestRows} 笔调试明细` : ""}，早于 ${escHtml(st.cutoff_date || "")}）：
          </div>
          ${monthChips ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:7px;">${monthChips}</div>` : ""}
          <div style="font-size:12px;color:#92400E;margin-top:6px;">
            归档后，线上将<b>仅保留按分类的消费金额、支付渠道占比等分析数据，不再保留逐笔明细</b>。
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          ${expired.length > 0 ? `
            <button type="button" class="btn btn-blue" id="btnExportExpiredExpCsv" style="padding:7px 12px;font-size:12.5px;" onclick="exportExpiredExpensesCsv()">
              ${accIco("download", "ui-ico sm")} ${exportedNow ? "重新导出超期 CSV ✓" : "导出超期支出 CSV"}
            </button>
          ` : ""}
          ${canArchive ? `
            <button type="button" class="btn btn-amber" id="btnArchiveOldExpenses" style="padding:7px 12px;font-size:12.5px;" onclick="confirmAndArchiveOldExpenses()">
              ${accIco("archive", "ui-ico sm")} 归档分类汇总并清理明细
            </button>
          ` : ""}
        </div>
      </div>
    </div>
  `;
}

async function exportExpiredExpensesCsv() {
  const st = accRetentionStatus || await checkAccountingRetentionStatus(true);
  if (!st || !st.cutoff_date) {
    alert("无法获取超期截止日期，请刷新页面重试");
    return;
  }
  const btn = document.getElementById("btnExportExpiredExpCsv");
  if (btn) { btn.disabled = true; btn.textContent = "正在拉取超期明细..."; }
  try {
    const allRows = [];
    const pageSize = 1000;
    let offset = 0;
    while (offset < 20000) {
      const url = `${SUPABASE_URL}/accounting_entries?entry_type=eq.expense&occurred_date=lt.${st.cutoff_date}&is_test=eq.false&select=occurred_date,category,title,quantity,unit,currency,original_amount,fx_rate,amount_rub,payment_channel,handler,source,note&order=occurred_date.asc,id.asc&limit=${pageSize}&offset=${offset}`;
      const res = await authFetch(url, { headers: HEADERS });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const batch = await res.json();
      if (!Array.isArray(batch) || !batch.length) break;
      allRows.push(...batch);
      if (batch.length < pageSize) break;
      offset += pageSize;
    }

    if (!allRows.length) {
      alert("当前没有需要导出的超期正式支出明细。");
      return;
    }

    const headers = [
      "月份", "发生日期", "支出分类", "品名/事由", "数量", "单位",
      "原币种", "原币金额", "汇率", "折合卢布(RUB)", "支付渠道", "经手人", "来源", "备注"
    ];
    const srcMap = { ai_text: "文本", ai_image: "识图", ai_voice: "语音", wecom_pull: "企微", manual: "手工" };
    const lines = [headers.map(csvEscapeCell).join(",")];
    allRows.forEach(r => {
      const rowVals = [
        String(r.occurred_date || "").slice(0, 7),
        r.occurred_date || "",
        r.category || "",
        r.title || "",
        r.quantity ?? "",
        r.unit || "",
        r.currency || "RUB",
        r.original_amount ?? 0,
        r.fx_rate ?? 1,
        r.amount_rub ?? 0,
        r.payment_channel || "",
        r.handler || "",
        srcMap[r.source] || r.source || "",
        r.note || ""
      ];
      lines.push(rowVals.map(csvEscapeCell).join(","));
    });

    const csvContent = "\uFEFF" + lines.join("\r\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const firstMonth = String(allRows[0].occurred_date || "").slice(0, 7) || "old";
    const lastMonth = String(allRows[allRows.length - 1].occurred_date || "").slice(0, 7) || "old";
    const slug = firstMonth === lastMonth ? firstMonth : `${firstMonth}_至_${lastMonth}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `杨铭宇黄焖鸡西南店_超期支出明细_${slug}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);

    accExpiredCsvExportedSig = getAccExpiredSignature(st);
    renderAccRetentionBanner();
    alert(`已导出 ${allRows.length} 条超期支出明细 CSV（${slug}）。\n确认本地备份无误后，可点击「归档分类汇总并清理明细」。`);
  } catch (e) {
    alert("导出超期支出 CSV 失败：" + (e.message || ""));
  } finally {
    if (btn) btn.disabled = false;
    renderAccRetentionBanner();
  }
}

async function confirmAndArchiveOldExpenses() {
  if (typeof requirePerm === "function" && !requirePerm("accounting_edit_delete")) return;
  const st = accRetentionStatus || await checkAccountingRetentionStatus(true);
  if (!st) return;
  if (st._fallback_v19_missing) {
    alert("当前暂不支持归档清理，请联系系统管理员处理。");
    return;
  }
  const expired = Array.isArray(st.expired_months) ? st.expired_months : [];
  const totalRows = Number(st.expired_total_rows || 0);
  const testRows = Number(st.expired_test_rows || 0);
  if (!expired.length && testRows <= 0) {
    alert("当前没有超过 3 个整月的支出明细需要清理。");
    return;
  }

  const curSig = getAccExpiredSignature(st);
  if (expired.length > 0 && accExpiredCsvExportedSig !== curSig) {
    const proceedWithoutExport = confirm(
      `⚠️ 您尚未在本次操作中点击「导出超期支出 CSV」！\n\n` +
      `归档清理后，以下月份的逐笔支出明细将从线上永久删除，仅保留按分类的消费金额与分析数据：\n` +
      expired.map(m => `• ${m.month_key}（${m.entry_count} 笔，共 ${fmtRub(m.total_rub)}）`).join("\n") +
      `\n\n建议先点「取消」导出 CSV 备份；若您此前已导出备份，点「确定」继续。`
    );
    if (!proceedWithoutExport) return;
  }

  const monthSummaryText = expired.length
    ? expired.map(m => `• ${m.month_key}：${m.entry_count} 笔，合计 ${fmtRub(m.total_rub)}`).join("\n")
    : `• 仅包含 ${testRows} 笔超期调试支出明细`;
  const finalOk = confirm(
    `确认归档并清理以下超期支出明细（早于 ${st.cutoff_date}）？\n\n` +
    `${monthSummaryText}\n\n` +
    `• 将在「月度分类归档表」保留每个分类的消费金额、原币构成、支付渠道占比等分析数据\n` +
    `• 共将清理 ${totalRows} 笔正式支出明细${testRows > 0 ? `及 ${testRows} 笔调试明细` : ""}（近 3 个整月及本月不受影响）\n` +
    `• 此操作不可撤销，确定执行？`
  );
  if (!finalOk) return;

  const btn = document.getElementById("btnArchiveOldExpenses");
  if (btn) { btn.disabled = true; btn.textContent = "正在归档清理..."; }
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/archive_old_accounting_expenses`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_month_keys: null })
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok === false) {
      throw new Error((data && (data.error || data.message)) || `HTTP ${res.status}`);
    }
    const archivedMonths = Array.isArray(data.archived_months) ? data.archived_months : [];
    alert(
      `✅ 归档清理完成！\n` +
      `• 已归档月份：${archivedMonths.length ? archivedMonths.join("、") : "无正式月份"}\n` +
      `• 已清理正式支出明细：${Number(data.deleted_rows || 0)} 笔` +
      (Number(data.deleted_test_rows || 0) > 0 ? `\n• 已清理超期调试明细：${Number(data.deleted_test_rows || 0)} 笔` : "") +
      `\n• 线上已保留各分类消费金额与分析数据，利润总表不受影响。`
    );
    accExpiredCsvExportedSig = "";
    await checkAccountingRetentionStatus(true);
    if (currentFinanceSubTab === "ledger") loadAccountingLedger();
    if (currentFinanceSubTab === "profit") loadFinanceProfitSummary();
  } catch (e) {
    alert("归档清理失败：" + (e.message || ""));
  } finally {
    if (btn) btn.disabled = false;
    renderAccRetentionBanner();
  }
}

function renderArchivedLedgerSummaryCard(arch, catFilter = "all") {
  if (!arch) return "";
  const allCats = Array.isArray(arch.category_breakdown) ? arch.category_breakdown : [];
  const cats = catFilter && catFilter !== "all" ? allCats.filter(c => c.category === catFilter) : allCats;
  const channels = Array.isArray(arch.channel_breakdown) ? arch.channel_breakdown : [];
  const totalRub = Number(arch.total_expense_rub || 0);
  const archivedTime = arch.archived_at
    ? new Date(new Date(arch.archived_at).getTime() + 3 * 3600 * 1000).toISOString().slice(0, 16).replace("T", " ")
    : "";

  const catRowsHtml = cats.length
    ? cats.map((c, idx) => {
        const amt = Number(c.amount_rub || 0);
        const pct = totalRub > 0 ? Number(((amt / totalRub) * 100).toFixed(1)) : 0;
        const col = CATEGORY_COLORS[idx % CATEGORY_COLORS.length];
        const origParts = [];
        if (Number(c.rub_orig || 0) > 0) origParts.push(`${fmtMoney(c.rub_orig)} ₽`);
        if (Number(c.cny_orig || 0) > 0) origParts.push(`${fmtMoney(c.cny_orig)} ¥`);
        return `
          <tr>
            <td><span class="pie-dot" style="background:${col};"></span><strong>${escHtml(c.category)}</strong> <span style="font-size:11.5px;color:#786452;">(${Number(c.count || 0)}笔)</span></td>
            <td class="col-orig-desktop" style="font-size:12px;color:#786452;">${origParts.join(" + ") || "-"}</td>
            <td style="font-weight:800;color:#B91C1C;">${fmtRub(amt)}${origParts.length ? `<div class="orig-sub-mobile">${origParts.join(" + ")}</div>` : ""}</td>
            <td style="text-align:right;font-weight:700;color:#5C432D;">${pct}%</td>
          </tr>
        `;
      }).join("")
    : `<tr><td colspan="4" style="text-align:center;color:#786452;">该分类下无归档支出记录</td></tr>`;

  const channelChipsHtml = channels.length
    ? channels.map(ch => `
        <span class="ai-sketch-chip" style="background:#FFFBF4;">
          ${escHtml(ch.channel)}：<b>${fmtRub(ch.amount_rub)}</b> (${Number(ch.count || 0)}笔)
        </span>
      `).join("")
    : "";

  return `
    <div class="panel-card" style="background:#FFFBF4;border:1.5px solid #E5C9A8;margin-bottom:12px;">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
        <div>
          <div style="display:flex;align-items:center;gap:6px;font-size:14.5px;font-weight:800;color:#4A3525;">
            ${accIco("archive")}
            <span>${escHtml(arch.month_key)} 月支出已归档（仅保留分类汇总与分析数据，无逐笔明细）</span>
          </div>
          <div style="font-size:12px;color:#786452;margin-top:3px;">
            原记录 <b>${Number(arch.entry_count || 0)}</b> 笔 ·
            原币构成：${fmtMoney(arch.expense_rub_orig)} ₽ + ${fmtMoney(arch.expense_cny_orig)} ¥
            ${archivedTime ? ` · 归档时间：${escHtml(archivedTime)} (莫斯科)` : ""}
          </div>
        </div>
        <div style="font-size:16px;font-weight:800;color:#B91C1C;">归档支出合计：${fmtRub(totalRub)}</div>
      </div>
      <div style="overflow-x:auto;">
        <table class="stats-table finance-compact-table" style="margin:0;">
          <thead>
            <tr>
              <th>支出分类</th>
              <th class="col-orig-desktop">原币构成</th>
              <th>折合卢布</th>
              <th style="text-align:right;">占月总支出</th>
            </tr>
          </thead>
          <tbody>${catRowsHtml}</tbody>
        </table>
      </div>
      ${channelChipsHtml ? `
        <div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          <span style="font-size:12px;font-weight:700;color:#5C432D;">支付渠道分布：</span>
          ${channelChipsHtml}
        </div>
      ` : ""}
    </div>
  `;
}

// ---------------- 2. 收支流水台账 ----------------
async function loadAccountingLedger() {
  const listEl = document.getElementById("accLedgerList");
  if (!listEl) return;
  listEl.innerHTML = `<div style="padding:14px;color:#786452;font-size:13px;">正在加载收支流水...</div>`;

  const monthVal = (document.getElementById("ledgerMonthFilter")?.value || "").trim();
  updateAiRateBadge();
  const typeVal = document.getElementById("ledgerTypeFilter")?.value || "all";
  const curVal = document.getElementById("ledgerCurrencyFilter")?.value || "all";

  let query = `${SUPABASE_URL}/accounting_entries?select=*&order=occurred_date.desc,id.desc&limit=500`;
  if (/^\d{4}-\d{2}$/.test(monthVal)) {
    const [y, m] = monthVal.split("-").map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    query += `&occurred_date=gte.${monthVal}-01&occurred_date=lte.${monthVal}-${String(lastDay).padStart(2, "0")}`;
  }
  if (typeVal === "expense" || typeVal === "income") {
    query += `&entry_type=eq.${typeVal}`;
  }
  if (curVal === "RUB" || curVal === "CNY") {
    query += `&currency=eq.${curVal}`;
  }

  accCurrentLedgerArchive = null;
  try {
    const reqs = [authFetch(query, { headers: HEADERS })];
    if (/^\d{4}-\d{2}$/.test(monthVal) && typeVal !== "income") {
      reqs.push(
        authFetch(`${SUPABASE_URL}/accounting_expense_monthly_archives?month_key=eq.${monthVal}&select=*`, { headers: HEADERS })
          .catch(() => null)
      );
    }
    const [res, archRes] = await Promise.all(reqs);
    if (res.status === 404) {
      listEl.innerHTML = `<div class="panel-card" style="background:#FFFBEB;color:#92400E;">收支流水服务暂不可用，请刷新重试。</div>`;
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    accountingEntries = await res.json();
    if (archRes && archRes.ok) {
      const archRows = await archRes.json().catch(() => []);
      if (Array.isArray(archRows) && archRows[0]) {
        accCurrentLedgerArchive = archRows[0];
      }
    }
    renderAccountingLedger();
  } catch (e) {
    listEl.innerHTML = `<div class="panel-card" style="color:#b91c1c;">读取收支流水失败：${escHtml(e.message || "")}</div>`;
  }
}

function getFilteredLedgerRows() {
  const kw = (document.getElementById("ledgerSearchInput")?.value || "").trim().toLowerCase();
  const cat = document.getElementById("ledgerCatFilter")?.value || "all";
  const testFilter = document.getElementById("ledgerTestFilter")?.value || "all";
  return (accountingEntries || []).filter(r => {
    if (testFilter === "prod" && r.is_test === true) return false;
    if (testFilter === "test" && r.is_test !== true) return false;
    if (cat !== "all" && r.category !== cat) return false;
    if (!kw) return true;
    return [r.title, r.category, r.note, r.handler, r.payment_channel, r.raw_text]
      .some(v => String(v || "").toLowerCase().includes(kw));
  });
}

function renderAccountingLedger() {
  const catSel = document.getElementById("ledgerCatFilter");
  if (catSel) {
    const prev = catSel.value || "all";
    const archCats = Array.isArray(accCurrentLedgerArchive?.category_breakdown)
      ? accCurrentLedgerArchive.category_breakdown.map(c => c.category).filter(Boolean)
      : [];
    const cats = Array.from(new Set([...(accountingEntries || []).map(r => r.category).filter(Boolean), ...archCats]));
    catSel.innerHTML = `<option value="all">全部分类</option>` + cats.map(c => `<option value="${escHtml(c)}" ${c === prev ? "selected" : ""}>${escHtml(c)}</option>`).join("");
  }

  const debugIds = (accountingEntries || []).filter(r => r.is_test === true).map(r => r.id);
  const cleanupBar = document.getElementById("accDebugCleanupBar");
  if (cleanupBar) {
    if (debugIds.length > 0) {
      const dbgOn = isAccTestModeOn();
      cleanupBar.style.display = "block";
      cleanupBar.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;background:${dbgOn ? "#FAF5FF" : "#FFFBEB"};border:1px solid ${dbgOn ? "#C4B5FD" : "#FCD34D"};border-radius:9px;padding:9px 13px;font-size:13px;color:${dbgOn ? "#5B21B6" : "#92400E"};">
          <span>${accIco("flask", "ui-ico sm")} 当前筛选月份共有 <b>${debugIds.length}</b> 笔调试账目</span>
          <button type="button" class="btn btn-red" style="padding:5px 11px;font-size:12px;" onclick="cleanupDebugAccountingEntries()">一键清理这 ${debugIds.length} 笔调试账目</button>
        </div>
      `;
    } else {
      cleanupBar.style.display = "none";
      cleanupBar.innerHTML = "";
    }
  }

  const rows = getFilteredLedgerRows();
  const typeVal = document.getElementById("ledgerTypeFilter")?.value || "all";
  const curVal = document.getElementById("ledgerCurrencyFilter")?.value || "all";
  const catFilterVal = document.getElementById("ledgerCatFilter")?.value || "all";
  const testFilterVal = document.getElementById("ledgerTestFilter")?.value || "all";
  const kwVal = (document.getElementById("ledgerSearchInput")?.value || "").trim();
  const showArchCard = Boolean(accCurrentLedgerArchive && typeVal !== "income" && testFilterVal !== "test");

  let expRubOrig = 0, expCnyOrig = 0, incRubOrig = 0, incCnyOrig = 0;
  rows.forEach(r => {
    const isCny = String(r.currency || "RUB").toUpperCase() === "CNY";
    const origAmt = Number(r.original_amount !== undefined && r.original_amount !== null ? r.original_amount : r.amount_rub || 0);
    if (r.entry_type === "income") {
      if (isCny) incCnyOrig += origAmt;
      else incRubOrig += origAmt;
    } else {
      if (isCny) expCnyOrig += origAmt;
      else expRubOrig += origAmt;
    }
  });
  if (showArchCard && !kwVal && curVal === "all") {
    if (catFilterVal === "all") {
      expRubOrig += Number(accCurrentLedgerArchive.expense_rub_orig || 0);
      expCnyOrig += Number(accCurrentLedgerArchive.expense_cny_orig || 0);
    } else {
      const hit = (accCurrentLedgerArchive.category_breakdown || []).find(c => c.category === catFilterVal);
      if (hit) {
        expRubOrig += Number(hit.rub_orig || 0);
        expCnyOrig += Number(hit.cny_orig || 0);
      }
    }
  }
  const elExpRub = document.getElementById("ledgerKpiExpRub");
  const elExpCny = document.getElementById("ledgerKpiExpCny");
  const elIncRub = document.getElementById("ledgerKpiIncRub");
  const elIncCny = document.getElementById("ledgerKpiIncCny");
  if (elExpRub) elExpRub.textContent = fmtRub(expRubOrig);
  if (elExpCny) elExpCny.textContent = `¥ ${Number(expCnyOrig).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (elIncRub) elIncRub.textContent = fmtRub(incRubOrig);
  if (elIncCny) elIncCny.textContent = `¥ ${Number(incCnyOrig).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const listEl = document.getElementById("accLedgerList");
  if (!listEl) return;
  const archivedCardHtml = showArchCard ? renderArchivedLedgerSummaryCard(accCurrentLedgerArchive, catFilterVal) : "";
  if (!rows.length) {
    listEl.innerHTML = archivedCardHtml || `<div class="panel-card" style="text-align:center;color:#786452;">当前筛选条件下暂无收支记录。</div>`;
    return;
  }

  const canEdit = typeof hasPerm === "function" ? hasPerm("accounting_edit_delete") : true;
  const srcMap = { ai_text: "文本", ai_image: "识图", ai_voice: "语音", wecom_pull: "企微", manual: "手工" };

  // 方案 A：按「batch_id + 日期 + 经手人 + 收支方向」复合键聚合，
  // 既保留每次消息/采购单各自独立，又确保事后编辑某条日期/经手人/收支后自动拆分展示
  const groups = [];
  const batchGroupMap = new Map();
  accRenderedLedgerGroupMap = new Map();
  rows.forEach(r => {
    const bId = String(r.batch_id || "").trim();
    if (bId) {
      const gKey = `${bId}::${makeAccountingBatchSplitKey(r)}`;
      if (!batchGroupMap.has(gKey)) {
        const g = { groupKey: gKey, batchId: bId, rows: [] };
        batchGroupMap.set(gKey, g);
        groups.push(g);
      }
      batchGroupMap.get(gKey).rows.push(r);
    } else {
      groups.push({ groupKey: "", batchId: "", rows: [r] });
    }
  });

  const renderSingleLedgerRowHtml = r => {
    const isInc = r.entry_type === "income";
    const isCny = String(r.currency || "RUB").toUpperCase() === "CNY";
    const origAmt = Number(r.original_amount !== undefined && r.original_amount !== null ? r.original_amount : r.amount_rub || 0);
    const primaryAmtStr = isCny
      ? `${isInc ? "+" : "-"}¥ ${origAmt.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : `${isInc ? "+" : "-"}${fmtRub(origAmt)}`;
    const primaryColor = isCny
      ? (isInc ? "#0F766E" : "#9F1239")
      : (isInc ? "#15803D" : "#B91C1C");
    const curPill = isCny
      ? `<span class="ai-sketch-chip" style="background:#ECFDF5;color:#0F766E;border-color:#99F6E4;font-weight:700;">RMB</span>`
      : `<span class="ai-sketch-chip" style="background:#FFFBEB;color:#92400E;border-color:#FDE68A;font-weight:700;">RUB</span>`;
    const rateNote = isCny && Number(r.fx_rate || 0) > 0
      ? `<span style="font-size:11.5px;color:#786452;">记账汇率 1¥=${r.fx_rate}₽</span>`
      : "";
    const qtyVal = normalizeAccQuantity(r.quantity);
    const unitStr = String(r.unit || "").trim();
    const qtyChip = (qtyVal !== null || unitStr)
      ? `<span class="acc-qty-pill">${qtyVal !== null ? qtyVal : ""}${escHtml(unitStr)}</span>`
      : "";
    const upStr = formatAccUnitPrice(r.original_amount, qtyVal, unitStr, r.currency);
    return `
      <div class="acc-ledger-row">
        <div class="acc-ledger-main">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            ${r.is_test ? `<span class="debug-inline-badge">${accIco("flask", "ui-ico sm")} 调试</span>` : ""}
            <span class="acc-type-pill ${isInc ? "inc" : "exp"}">${isInc ? "收入" : "支出"}</span>
            ${curPill}
            <strong style="font-size:14.5px;color:#2C1E14;">${escHtml(r.title || r.category)}</strong>
            ${qtyChip}
            ${upStr ? `<span class="acc-unit-price">(${escHtml(upStr)})</span>` : ""}
            <span class="ai-sketch-chip">${escHtml(r.category)}</span>
            <span style="font-size:12px;color:#786452;">${escHtml(r.occurred_date)}</span>
            ${r.payment_channel ? `<span class="ai-sketch-chip">${escHtml(r.payment_channel)}</span>` : ""}
            ${r.handler ? `<span style="font-size:12px;color:#5C432D;">经手：${escHtml(r.handler)}</span>` : ""}
            <span style="font-size:11px;color:#9A8470;">[${srcMap[r.source] || r.source}]</span>
          </div>
          ${(r.note || r.raw_text) ? `<div style="font-size:12px;color:#786452;margin-top:4px;">${escHtml(r.note || "")}${r.raw_text ? ` · 原文：${escHtml(r.raw_text)}` : ""}</div>` : ""}
        </div>
        <div class="acc-ledger-right">
          ${r.proof_url ? `<img src="${escHtml(safeHttpUrl(r.proof_url))}" onclick="openAccImagePreview('${escHtml(safeHttpUrl(r.proof_url))}')" style="height:40px;width:40px;object-fit:cover;border-radius:6px;border:1px solid #DECBB4;cursor:zoom-in;" title="点击看原图" />` : ""}
          <div style="text-align:right;">
            <div style="font-size:16px;font-weight:800;color:${primaryColor};">${primaryAmtStr}</div>
            ${rateNote}
          </div>
          ${canEdit ? `
            <div style="display:flex;gap:5px;">
              <button type="button" class="btn btn-gray" style="padding:4px 8px;font-size:12px;" onclick="openEditAccountingModal(${r.id})">编辑</button>
              <button type="button" class="btn btn-red" style="padding:4px 8px;font-size:12px;" onclick="deleteAccountingEntry(${r.id})">删除</button>
            </div>
          ` : ""}
        </div>
      </div>
    `;
  };

  let ledgerGroupSeq = 0;
  listEl.innerHTML = archivedCardHtml + groups.map(g => {
    if (!g.batchId || g.rows.length < 2) {
      return renderSingleLedgerRowHtml(g.rows[0]);
    }
    const token = `lg_${ledgerGroupSeq++}`;
    accRenderedLedgerGroupMap.set(token, {
      groupKey: g.groupKey,
      batchId: g.batchId,
      ids: g.rows.map(r => r.id).filter(id => id !== undefined && id !== null)
    });
    const first = g.rows[0];
    const isExpanded = accExpandedLedgerBatches.has(g.groupKey);
    let bExpRub = 0, bExpCny = 0, bIncRub = 0, bIncCny = 0;
    g.rows.forEach(r => {
      const isCny = String(r.currency || "RUB").toUpperCase() === "CNY";
      const origAmt = Number(r.original_amount !== undefined && r.original_amount !== null ? r.original_amount : r.amount_rub || 0);
      if (r.entry_type === "income") {
        if (isCny) bIncCny += origAmt;
        else bIncRub += origAmt;
      } else {
        if (isCny) bExpCny += origAmt;
        else bExpRub += origAmt;
      }
    });
    const bExp = bExpRub + bExpCny;
    const bInc = bIncRub + bIncCny;
    const handlers = Array.from(new Set(g.rows.map(r => String(r.handler || "").trim()).filter(Boolean)));
    const channels = Array.from(new Set(g.rows.map(r => r.payment_channel).filter(Boolean)));
    const anyTest = g.rows.some(r => r.is_test === true);
    const preview = g.rows.slice(0, 4).map(r => r.title || r.category).filter(Boolean).join("、") + (g.rows.length > 4 ? ` 等 ${g.rows.length} 项` : "");
    const proofUrl = g.rows.find(r => r.proof_url)?.proof_url || "";
    const fmtCnyBatch = v => `¥ ${Number(v).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const totalHtml = [
      bExpRub > 0 ? `<span style="color:#B91C1C;">-${fmtRub(bExpRub)}</span>` : "",
      bExpCny > 0 ? `<span style="color:#9F1239;">-${fmtCnyBatch(bExpCny)}</span>` : "",
      bIncRub > 0 ? `<span style="color:#15803D;">+${fmtRub(bIncRub)}</span>` : "",
      bIncCny > 0 ? `<span style="color:#0F766E;">+${fmtCnyBatch(bIncCny)}</span>` : ""
    ].filter(Boolean).join(" / ") || fmtRub(0);

    return `
      <div class="acc-ledger-batch-card">
        <div class="acc-ledger-batch-head" onclick="toggleLedgerBatchExpand('${token}')">
          <div style="flex:1;min-width:220px;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              ${anyTest ? `<span class="debug-inline-badge">${accIco("flask", "ui-ico sm")} 调试</span>` : ""}
              <span class="acc-type-pill ${bInc > 0 && bExp === 0 ? "inc" : "exp"}">${bInc > 0 && bExp === 0 ? "批量收入" : "批量采购/支出"}</span>
              <strong style="font-size:14.5px;color:#2C1E14;">${escHtml(first.occurred_date)}</strong>
              ${handlers.length ? `<span style="font-size:12.5px;color:#5C432D;font-weight:700;">经手：${escHtml(handlers.join("/"))}</span>` : ""}
              ${channels.length ? `<span class="ai-sketch-chip">${escHtml(channels.join("/"))}</span>` : ""}
              <span class="ai-sketch-chip" style="background:#FEF3C7;color:#92400E;border-color:#FCD34D;">共 ${g.rows.length} 项</span>
              <span style="font-size:11px;color:#9A8470;">[${srcMap[first.source] || first.source}]</span>
            </div>
            <div style="font-size:12.5px;color:#786452;margin-top:4px;">${escHtml(preview)}</div>
          </div>
          <div class="acc-ledger-right" onclick="event.stopPropagation()">
            ${proofUrl ? `<img src="${escHtml(safeHttpUrl(proofUrl))}" onclick="openAccImagePreview('${escHtml(safeHttpUrl(proofUrl))}')" style="height:36px;width:36px;object-fit:cover;border-radius:6px;border:1px solid #DECBB4;cursor:zoom-in;" title="点击看凭证原图" />` : ""}
            <div style="font-size:16.5px;font-weight:800;text-align:right;">${totalHtml}</div>
            <button type="button" class="btn btn-gray" style="padding:4px 10px;font-size:12px;" onclick="toggleLedgerBatchExpand('${token}')">${isExpanded ? "收起明细 ▲" : `展开明细 (${g.rows.length}) ▼`}</button>
            ${canEdit ? `<button type="button" class="btn btn-red" style="padding:4px 8px;font-size:12px;" onclick="deleteAccountingBatch('${token}')">删整批</button>` : ""}
          </div>
        </div>
        ${isExpanded ? `
          <div class="acc-ledger-batch-body">
            <div class="acc-batch-table-wrap acc-batch-desktop">
              <table class="acc-batch-table">
                <thead>
                  <tr>
                    <th>品名 / 事由</th>
                    <th>数量 / 单位</th>
                    <th>单价</th>
                    <th>科目</th>
                    <th style="text-align:right;">金额 (RUB)</th>
                    <th>备注</th>
                    ${canEdit ? `<th style="width:102px;">操作</th>` : ""}
                  </tr>
                </thead>
                <tbody>
                  ${g.rows.map(r => {
                    const isInc = r.entry_type === "income";
                    const qtyVal = normalizeAccQuantity(r.quantity);
                    const unitStr = String(r.unit || "").trim();
                    const upStr = formatAccUnitPrice(r.original_amount, qtyVal, unitStr, r.currency);
                    return `
                      <tr>
                        <td><strong>${escHtml(r.title || r.category)}</strong></td>
                        <td>${(qtyVal !== null || unitStr) ? `<span class="acc-qty-pill">${qtyVal !== null ? qtyVal : ""}${escHtml(unitStr)}</span>` : `<span style="color:#94a3b8;">—</span>`}</td>
                        <td><span class="acc-unit-price">${upStr ? escHtml(upStr) : "—"}</span></td>
                        <td><span class="ai-sketch-chip">${escHtml(r.category)}</span></td>
                        <td style="text-align:right;font-weight:800;color:${isInc ? "#15803D" : "#B91C1C"};">
                          ${isInc ? "+" : "-"}${fmtRub(r.amount_rub)}
                          ${r.currency === "CNY" ? `<div style="font-size:11px;color:#786452;font-weight:400;">(${fmtMoney(r.original_amount)} ¥)</div>` : ""}
                        </td>
                        <td style="color:#786452;">${escHtml(r.note || "")}</td>
                        ${canEdit ? `
                          <td>
                            <div style="display:flex;gap:4px;">
                              <button type="button" class="btn btn-gray" style="padding:2px 7px;font-size:11.5px;" onclick="openEditAccountingModal(${r.id})">编辑</button>
                              <button type="button" class="btn btn-red" style="padding:2px 7px;font-size:11.5px;" onclick="deleteAccountingEntry(${r.id})">删</button>
                            </div>
                          </td>
                        ` : ""}
                      </tr>
                    `;
                  }).join("")}
                </tbody>
              </table>
            </div>
            <div class="acc-batch-mobile">
              ${g.rows.map(r => {
                const isInc = r.entry_type === "income";
                const qtyVal = normalizeAccQuantity(r.quantity);
                const unitStr = String(r.unit || "").trim();
                const upStr = formatAccUnitPrice(r.original_amount, qtyVal, unitStr, r.currency);
                return `
                  <div class="acc-batch-mobile-item">
                    <div class="acc-batch-mobile-top">
                      <div class="acc-batch-mobile-title">
                        <strong>${escHtml(r.title || r.category)}</strong>
                        ${(qtyVal !== null || unitStr) ? `<span class="acc-qty-pill">${qtyVal !== null ? qtyVal : ""}${escHtml(unitStr)}</span>` : ""}
                        ${upStr ? `<span class="acc-unit-price">(${escHtml(upStr)})</span>` : ""}
                      </div>
                      <div style="text-align:right;font-weight:800;color:${isInc ? "#15803D" : "#B91C1C"};white-space:nowrap;">
                        ${isInc ? "+" : "-"}${fmtRub(r.amount_rub)}
                        ${r.currency === "CNY" ? `<div style="font-size:11px;color:#786452;font-weight:500;">(${fmtMoney(r.original_amount)} ¥)</div>` : ""}
                      </div>
                    </div>
                    <div class="acc-batch-mobile-foot">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;">
                        <span class="ai-sketch-chip">${escHtml(r.category)}</span>
                        ${r.note ? `<span style="font-size:11.5px;color:#786452;word-break:break-word;">${escHtml(r.note)}</span>` : ""}
                      </div>
                      ${canEdit ? `
                        <div style="display:flex;gap:5px;flex-shrink:0;">
                          <button type="button" class="btn btn-gray" style="padding:3px 8px;font-size:11.5px;" onclick="openEditAccountingModal(${r.id})">编辑</button>
                          <button type="button" class="btn btn-red" style="padding:3px 8px;font-size:11.5px;" onclick="deleteAccountingEntry(${r.id})">删</button>
                        </div>
                      ` : ""}
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
          </div>
        ` : ""}
      </div>
    `;
  }).join("");
}

function toggleLedgerBatchExpand(token) {
  const meta = accRenderedLedgerGroupMap.get(token);
  const key = meta ? meta.groupKey : token;
  if (!key) return;
  if (accExpandedLedgerBatches.has(key)) accExpandedLedgerBatches.delete(key);
  else accExpandedLedgerBatches.add(key);
  renderAccountingLedger();
}

async function deleteAccountingBatch(token) {
  if (typeof requirePerm === "function" && !requirePerm("accounting_edit_delete")) return;
  const meta = accRenderedLedgerGroupMap.get(token);
  const ids = meta && Array.isArray(meta.ids) ? meta.ids : [];
  if (!ids.length) return;
  if (!confirm(`确定删除该批次下的全部 ${ids.length} 条收支明细吗？删除后利润总表会同步扣减。`)) return;
  const res = await authFetch(`${SUPABASE_URL}/accounting_entries?id=in.(${ids.join(",")})`, {
    method: "DELETE",
    headers: HEADERS
  });
  if (res.ok) {
    if (meta.groupKey) accExpandedLedgerBatches.delete(meta.groupKey);
    loadAccountingLedger();
  } else {
    const err = await res.json().catch(() => null);
    alert(`批量删除失败：${(err && (err.error || err.message)) || `HTTP ${res.status}`}`);
  }
}

function openEditAccountingModal(id) {
  if (typeof requirePerm === "function" && !requirePerm("accounting_edit_delete")) return;
  const r = accountingEntries.find(x => x.id === id);
  if (!r) return;
  editingAccountingId = id;
  document.getElementById("editAccType").value = r.entry_type;
  document.getElementById("editAccDate").value = r.occurred_date;
  document.getElementById("editAccCategory").innerHTML = buildCategoryOptionsHtml(r.entry_type, r.category);
  document.getElementById("editAccTitle").value = r.title || "";
  const qtyEl = document.getElementById("editAccQuantity");
  const unitEl = document.getElementById("editAccUnit");
  if (qtyEl) qtyEl.value = r.quantity ?? "";
  if (unitEl) unitEl.value = r.unit || "";
  document.getElementById("editAccCurrency").value = r.currency || "RUB";
  document.getElementById("editAccAmount").value = r.original_amount || 0;
  document.getElementById("editAccRate").value = r.fx_rate || 1;
  document.getElementById("editAccChannel").innerHTML = buildChannelOptionsHtml(r.payment_channel || "");
  document.getElementById("editAccHandler").value = r.handler || "";
  document.getElementById("editAccNote").value = r.note || "";
  onEditAccCurrencyChange();
  document.getElementById("editAccountingModal").style.display = "flex";
}

function onEditAccTypeChange() {
  const t = document.getElementById("editAccType").value;
  const cur = document.getElementById("editAccCategory").value;
  document.getElementById("editAccCategory").innerHTML = buildCategoryOptionsHtml(t, cur);
}

function onEditAccCurrencyChange() {
  const cur = document.getElementById("editAccCurrency").value;
  const rateWrap = document.getElementById("editAccRateWrap");
  if (rateWrap) rateWrap.style.display = cur === "CNY" ? "block" : "none";
  if (cur === "CNY" && Number(document.getElementById("editAccRate").value) <= 1) {
    document.getElementById("editAccRate").value = getRateForDate(document.getElementById("editAccDate").value);
  }
}

function closeEditAccountingModal() {
  editingAccountingId = null;
  document.getElementById("editAccountingModal").style.display = "none";
}

async function saveEditAccountingModal() {
  if (!editingAccountingId) return;
  const cur = document.getElementById("editAccCurrency").value;
  const occDate = document.getElementById("editAccDate").value;
  const monthRate = getRateForDate(occDate);
  const rate = cur === "CNY" ? Number(document.getElementById("editAccRate").value || monthRate) : 1;
  const basePayload = {
    entry_type: document.getElementById("editAccType").value,
    occurred_date: occDate,
    category: document.getElementById("editAccCategory").value,
    title: document.getElementById("editAccTitle").value.trim(),
    currency: cur,
    original_amount: Number(document.getElementById("editAccAmount").value || 0),
    fx_rate: rate,
    rate_locked: cur === "CNY" && Math.abs(rate - monthRate) > 0.0001,
    payment_channel: document.getElementById("editAccChannel").value,
    handler: document.getElementById("editAccHandler").value.trim(),
    note: document.getElementById("editAccNote").value.trim()
  };
  const payload = {
    ...basePayload,
    quantity: normalizeAccQuantity(document.getElementById("editAccQuantity")?.value),
    unit: String(document.getElementById("editAccUnit")?.value || "").trim().slice(0, 16)
  };
  let res = await authFetch(`${SUPABASE_URL}/accounting_entries?id=eq.${editingAccountingId}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify(payload)
  });
  if (!res.ok && res.status === 400) {
    const errTxt = await res.clone().text().catch(() => "");
    if (/quantity|unit|schema cache|PGRST204/i.test(errTxt)) {
      res = await authFetch(`${SUPABASE_URL}/accounting_entries?id=eq.${editingAccountingId}`, {
        method: "PATCH",
        headers: HEADERS,
        body: JSON.stringify(basePayload)
      });
    }
  }
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    alert(`保存失败：${(err && (err.error || err.message)) || `HTTP ${res.status}`}`);
    return;
  }
  closeEditAccountingModal();
  loadAccountingLedger();
}

async function deleteAccountingEntry(id) {
  if (typeof requirePerm === "function" && !requirePerm("accounting_edit_delete")) return;
  if (!confirm("确定删除这条收支流水吗？删除后利润总表会同步扣减。")) return;
  const res = await authFetch(`${SUPABASE_URL}/accounting_entries?id=eq.${id}`, {
    method: "DELETE",
    headers: HEADERS
  });
  if (res.ok) loadAccountingLedger();
  else {
    const err = await res.json().catch(() => null);
    alert(`删除失败：${(err && (err.error || err.message)) || `HTTP ${res.status}`}`);
  }
}

function classifyPosIncomeChannel(rawMethod) {
  const s = String(rawMethod || "").trim().toLowerCase();
  if (!s) return "other";
  if (/微信|wechat/.test(s)) return "wechat";
  if (/支付宝|alipay/.test(s)) return "alipay";
  if (/会员卡|会员余额|会员扣|member/.test(s)) return "member";
  if (/刷卡|银行卡|pos|card/.test(s)) return "card";
  if (/现金|cash|налич/.test(s)) return "cash";
  if (/转账|сбп|sbp|扫码|сбер|sber|т-банк|t-bank|tinkoff/.test(s)) return "transfer";
  return "other";
}

function classifyLedgerIncomeChannel(rawChannel) {
  const s = String(rawChannel || "").trim().toLowerCase();
  if (/微信|wechat/.test(s)) return "wechat";
  if (/支付宝|alipay/.test(s)) return "alipay";
  if (/刷卡|银行卡|pos|card/.test(s)) return "card";
  if (/现金|cash|налич/.test(s)) return "cash";
  return "transfer";
}

function classifyLedgerExpenseBucket(row) {
  const ch = String(row?.payment_channel || "").trim().toLowerCase();
  const cur = String(row?.currency || "RUB").toUpperCase();
  if (cur === "CNY") return "cny";
  if (/对公|公账|公户|公司账|corporate|bank/.test(ch)) return "public";
  return "rub_cash";
}

function resolveOrderRmbAmount(order, rubFallback, dateStr) {
  const explicitCny = Number(order?.paid_amount_cny || 0);
  if (explicitCny > 0) return Number(explicitCny.toFixed(2));
  const rawPay = String(order?.payment_method || "");
  const mPayCny = rawPay.match(/([0-9]+(?:\.[0-9]+)?)\s*[¥￥]/);
  if (mPayCny && Number(mPayCny[1]) > 0) return Number(Number(mPayCny[1]).toFixed(2));
  const rawNote = String(order?.note || "");
  const mNoteCny = rawNote.match(/[¥￥]\s*([0-9]+(?:\.[0-9]+)?)/);
  if (mNoteCny && Number(mNoteCny[1]) > 0) return Number(Number(mNoteCny[1]).toFixed(2));
  const fx = Number(order?.fx_rate || 0) > 0
    ? Number(order.fx_rate)
    : (Number(order?.pay_promo_fx_rate || 0) > 0 ? Number(order.pay_promo_fx_rate) : getRateForDate(dateStr));
  return fx > 0 ? Number((Number(rubFallback || 0) / fx).toFixed(2)) : 0;
}

function accumulateOrderIncomeByChannel(dayBucket, order, dateStr) {
  if (!order || order.is_paid !== true) return;
  const total = Number(order?.total_price || 0);
  if (total <= 0) return;
  if (typeof dayBucket.other !== "number") dayBucket.other = 0;
  const raw = String(order?.payment_method || "").trim();

  // 兼容所有多腿组合支付：
  // 1) "组合支付 (会员卡余额 200.0 ₽ + 微信 12.5 ¥)"
  // 2) "组合支付 (卢布刷卡 1000 ₽ + 卢布现金退 -200 ₽)"
  // 3) "组合支付 (会员卡余额 300 ₽ + 卢布现金 500 ₽ + 微信 16.6 ¥)"
  if (/组合支付/.test(raw)) {
    const innerMatch = raw.match(/\(([^)]+)\)/);
    const inner = innerMatch ? innerMatch[1] : raw.replace(/^组合支付\s*/, "");
    const parts = inner.split("+").map(s => s.trim()).filter(Boolean);
    let parsedAny = false;
    let memRubSum = 0;

    for (const part of parts) {
      const m = part.match(/^(.+?)\s*(-?[0-9]+(?:\.[0-9]+)?)\s*([₽¥￥])?$/);
      if (!m) continue;
      parsedAny = true;
      const labelRaw = m[1].trim();
      const amtVal = Number(m[2] || 0);
      const unit = String(m[3] || "");
      const chKey = classifyPosIncomeChannel(labelRaw);
      if (!Number.isFinite(amtVal) || amtVal === 0) continue;

      if (chKey === "member") {
        dayBucket.member += amtVal;
        memRubSum += amtVal;
      } else if (chKey === "wechat" || chKey === "alipay") {
        if (unit === "¥" || unit === "￥") {
          dayBucket[chKey] += amtVal;
        } else {
          const sign = amtVal < 0 ? -1 : 1;
          const absCny = resolveOrderRmbAmount(order, Math.abs(amtVal), dateStr);
          dayBucket[chKey] += sign * absCny;
        }
      } else if (chKey === "card" || chKey === "cash" || chKey === "transfer") {
        dayBucket[chKey] += amtVal;
      } else {
        dayBucket.other += amtVal;
      }
    }

    if (parsedAny) return;
    // 兜底：若组合支付括号内容无法解析，计入未指定渠道（不误归入「卢布转账」）
    const fallbackRub = Math.max(0, total - memRubSum);
    if (fallbackRub > 0) dayBucket.other += fallbackRub;
    return;
  }

  const key = classifyPosIncomeChannel(raw);
  const actualRub = Number(order?.paid_amount_rub || 0) > 0 ? Number(order.paid_amount_rub) : total;
  if (key === "wechat" || key === "alipay") {
    dayBucket[key] += resolveOrderRmbAmount(order, total, dateStr);
  } else if (key === "member") {
    dayBucket.member += total;
  } else if (key === "card" || key === "cash" || key === "transfer") {
    dayBucket[key] += actualRub;
  } else {
    dayBucket.other += actualRub;
  }
}

async function exportAccountingCsv() {
  const ledgerRows = getFilteredLedgerRows();
  const monthVal = (document.getElementById("ledgerMonthFilter")?.value || "").trim();
  const testFilter = document.getElementById("ledgerTestFilter")?.value || "all";
  const isMonthMode = /^\d{4}-\d{2}$/.test(monthVal);

  // 拉取同月份 POS / 系统订单以按天拆分收入（微信¥ / 支付宝¥ / 卢布刷卡₽ / 卢布现金₽ / 卢布转账₽ / 会员卡余额₽）
  let posOrders = [];
  let posFetchError = false;
  try {
    let orderQueryTail = `&order=created_at.asc&limit=5000`;
    if (isMonthMode) {
      const [y, m] = monthVal.split("-").map(Number);
      const startIso = new Date(Date.UTC(y, m - 1, 1, -3, 0, 0)).toISOString();
      const nextIso = new Date(Date.UTC(y, m, 1, -3, 0, 0)).toISOString();
      orderQueryTail += `&created_at=gte.${encodeURIComponent(startIso)}&created_at=lt.${encodeURIComponent(nextIso)}`;
    }
    let res = await authFetch(`${SUPABASE_URL}/orders?select=id,order_no,created_at,total_price,payment_method,pay_currency,paid_amount_rub,paid_amount_cny,fx_rate,pay_promo_fx_rate,status,is_paid,is_test,nickname,note${orderQueryTail}`, { headers: HEADERS });
    if (res.status === 400) {
      res = await authFetch(`${SUPABASE_URL}/orders?select=id,order_no,created_at,total_price,payment_method,pay_currency,paid_amount_cny,fx_rate,status,is_paid,is_test,nickname,note${orderQueryTail}`, { headers: HEADERS });
    }
    if (res.status === 400) {
      res = await authFetch(`${SUPABASE_URL}/orders?select=id,order_no,created_at,total_price,payment_method,status,is_paid,is_test,nickname,note${orderQueryTail}`, { headers: HEADERS });
    }
    if (res.ok) {
      const rawOrders = await res.json();
      posOrders = (Array.isArray(rawOrders) ? rawOrders : []).filter(o => {
        if (String(o.status || "new") === "cancelled") return false;
        if (o.is_paid !== true) return false;
        const nick = String(o.nickname || "").trim();
        const isDbg = o.is_test === true || /^DBG/i.test(String(o.order_no || "").trim()) || nick === "许丞" || nick === "POS · 许丞" || /会员[:：]许丞/.test(String(o.note || ""));
        if (testFilter === "prod" && isDbg) return false;
        if (testFilter === "test" && !isDbg) return false;
        return Number(o.total_price || 0) > 0;
      });
    } else {
      posFetchError = true;
    }
  } catch (e) {
    posFetchError = true;
  }

  // 按天汇总收入（POS 实收 + 记账台手工收入，微信/支付宝记为 RMB 原币，其余记为 RUB）
  const dailyIncomeMap = new Map();
  const ensureDay = dateStr => {
    if (!dailyIncomeMap.has(dateStr)) {
      dailyIncomeMap.set(dateStr, {
        date: dateStr,
        wechat: 0,
        alipay: 0,
        card: 0,
        cash: 0,
        transfer: 0,
        other: 0,
        member: 0
      });
    }
    return dailyIncomeMap.get(dateStr);
  };

  posOrders.forEach(o => {
    if (!o.created_at) return;
    const mskDate = new Date(new Date(o.created_at).getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);
    if (isMonthMode && !mskDate.startsWith(monthVal)) return;
    accumulateOrderIncomeByChannel(ensureDay(mskDate), o, mskDate);
  });

  const expenseRows = [];
  ledgerRows.forEach(r => {
    if (r.entry_type === "income") {
      const dStr = String(r.occurred_date || "").trim();
      if (!dStr) return;
      const isCny = String(r.currency || "RUB").toUpperCase() === "CNY";
      const chKey = classifyLedgerIncomeChannel(r.payment_channel);
      if (chKey === "wechat" || chKey === "alipay") {
        const cnyAmt = isCny
          ? Number(r.original_amount || 0)
          : (getRateForDate(dStr) > 0 ? Number((Number(r.amount_rub || 0) / getRateForDate(dStr)).toFixed(2)) : 0);
        if (cnyAmt > 0) ensureDay(dStr)[chKey] += cnyAmt;
      } else {
        const amtRub = Number(r.amount_rub || 0);
        if (amtRub > 0) ensureDay(dStr)[chKey] += amtRub;
      }
    } else {
      expenseRows.push(r);
    }
  });

  const sortedIncomeDays = Array.from(dailyIncomeMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  expenseRows.sort((a, b) => String(a.occurred_date || "").localeCompare(String(b.occurred_date || "")) || (Number(a.id || 0) - Number(b.id || 0)));

  if (!sortedIncomeDays.length && !expenseRows.length) {
    alert("当前无可导出记录");
    return;
  }

  // 汇总统计（微信/支付宝为 RMB 原币，cashInTotal 折合卢布供经营结余计算）
  const refRateForExport = isMonthMode ? getRateForDate(`${monthVal}-01`) : (financeGlobalRate > 0 ? financeGlobalRate : 12);
  const incSum = { wechat: 0, alipay: 0, card: 0, cash: 0, transfer: 0, other: 0, member: 0, cashInTotal: 0 };
  sortedIncomeDays.forEach(d => {
    incSum.wechat += d.wechat;
    incSum.alipay += d.alipay;
    incSum.card += d.card;
    incSum.cash += d.cash;
    incSum.transfer += d.transfer;
    incSum.other += Number(d.other || 0);
    incSum.member += d.member;
    incSum.cashInTotal += ((d.wechat + d.alipay) * refRateForExport + d.card + d.cash + d.transfer + Number(d.other || 0));
  });

  const expSum = { publicRub: 0, rubCash: 0, cnyOrig: 0, totalRub: 0 };
  const formattedExpLines = expenseRows.map(r => {
    const bucket = classifyLedgerExpenseBucket(r);
    const amtRub = Number(r.amount_rub || 0);
    const origAmt = Number(r.original_amount || 0);
    const pubVal = bucket === "public" ? amtRub : 0;
    const rubCashVal = bucket === "rub_cash" ? amtRub : 0;
    const cnyVal = bucket === "cny" ? origAmt : 0;

    expSum.publicRub += pubVal;
    expSum.rubCash += rubCashVal;
    expSum.cnyOrig += cnyVal;
    expSum.totalRub += amtRub;

    const noteParts = [];
    if (r.payment_channel) noteParts.push(`渠道:${r.payment_channel}`);
    if (r.currency === "CNY" && Number(r.fx_rate || 0) > 0) noteParts.push(`汇率:${r.fx_rate}`);
    if (r.note) noteParts.push(r.note);

    return {
      date: r.occurred_date || "",
      category: r.category || "",
      title: r.title || "",
      qty: r.quantity ?? "",
      unit: r.unit || "",
      handler: r.handler || "",
      pubVal,
      rubCashVal,
      cnyVal,
      amtRub,
      remark: noteParts.join(" | ")
    };
  });

  // 标题与元信息
  let monthLabel = "全部月份";
  let fileMonthSlug = "全部月份";
  if (isMonthMode) {
    const [y, m] = monthVal.split("-").map(Number);
    monthLabel = `${y}年${m}月`;
    fileMonthSlug = `${y}年${String(m).padStart(2, "0")}月`;
  }
  const reportTitle = `“杨铭宇黄焖鸡西南店”${monthLabel}收支表`;
  const mskNow = new Date(Date.now() + 3 * 3600 * 1000);
  const exportedAt = `${mskNow.toISOString().slice(0, 10)} ${mskNow.toISOString().slice(11, 16)} (莫斯科时间)`;
  const refRate = isMonthMode ? getRateForDate(`${monthVal}-01`) : (financeGlobalRate > 0 ? financeGlobalRate : 12);
  const netBalanceRub = incSum.cashInTotal - expSum.totalRub;

  if (!window.AdminXlsxExporter || typeof window.AdminXlsxExporter.buildAccountingReportXlsx !== "function") {
    alert("Excel 导出模块未加载，请刷新页面后重试");
    return;
  }

  const blob = window.AdminXlsxExporter.buildAccountingReportXlsx({
    reportTitle,
    monthLabel,
    exportedAt,
    refRate,
    posOrderCount: posOrders.length,
    posFetchError,
    sortedIncomeDays,
    formattedExpLines,
    incSum,
    expSum,
    netBalanceRub
  });

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `杨铭宇黄焖鸡西南店_${fileMonthSlug}收支表.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// ---------------- 2.5 每日营业额 ----------------
function getMoscowMonthKey(offsetMonths = 0) {
  const mskMs = Date.now() + 3 * 3600 * 1000;
  const d = new Date(mskMs);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offsetMonths, 1));
  return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}`;
}

function syncIncomeRangePills(monthVal) {
  const curM = getMoscowMonthKey(0);
  const prevM = getMoscowMonthKey(-1);
  const btnCur = document.getElementById("incomeRangeCur");
  const btnPrev = document.getElementById("incomeRangePrev");
  const btnAll = document.getElementById("incomeRangeAll");
  if (btnCur) btnCur.classList.toggle("active", monthVal === curM);
  if (btnPrev) btnPrev.classList.toggle("active", monthVal === prevM);
  if (btnAll) btnAll.classList.toggle("active", !monthVal);
}

function selectIncomeQuickMonth(mode) {
  const picker = document.getElementById("incomeMonthFilter");
  const mKey = mode === "all" ? "" : getMoscowMonthKey(Number(mode) || 0);
  if (picker) picker.value = mKey;
  loadFinanceDailyIncome(mKey);
}

async function loadFinanceDailyIncome(monthOverride) {
  const picker = document.getElementById("incomeMonthFilter");
  const tbody = document.getElementById("financeIncomeTableBody");
  const tfoot = document.getElementById("financeIncomeTableFoot");
  const mobileEl = document.getElementById("financeIncomeMobileList");
  if (!tbody) return;

  const monthVal = monthOverride !== undefined
    ? String(monthOverride || "").trim()
    : String(picker ? picker.value : "").trim();
  const isMonthMode = /^\d{4}-\d{2}$/.test(monthVal);
  syncIncomeRangePills(isMonthMode ? monthVal : "");
  updateAiRateBadge();

  tbody.innerHTML = "<tr><td colspan='11' style='color:#786452;text-align:center;padding:20px;'>正在加载每日收入数据...</td></tr>";
  if (tfoot) tfoot.innerHTML = "";
  if (mobileEl) mobileEl.innerHTML = "<div class='panel-card' style='color:#786452;text-align:center;padding:18px;'>正在加载每日收入数据...</div>";

  try {
    if (typeof archiveAndCleanupOldOrders === "function") {
      await archiveAndCleanupOldOrders();
    }

    const includeDebug = typeof isAdminDebugMode === "function" && isAdminDebugMode();
    let statsUrl = `${SUPABASE_URL}/daily_stats?select=*&order=stat_date.desc&limit=1000`;
    let orderQueryTail = `&order=created_at.desc&limit=5000`;
    let incUrl = `${SUPABASE_URL}/accounting_entries?select=occurred_date,currency,original_amount,fx_rate,amount_rub,payment_channel,is_test,entry_type,title,note&entry_type=eq.income&order=occurred_date.desc&limit=2000`;
    let mtxUrl = `${SUPABASE_URL}/member_transactions?select=id,created_at,amount,is_test,order_no,note&tx_type=eq.recharge&amount=gt.0&order=created_at.desc&limit=5000`;
    let mtxFallbackUrl = `${SUPABASE_URL}/member_transactions?select=id,created_at,amount,order_no,note&tx_type=eq.recharge&amount=gt.0&order=created_at.desc&limit=5000`;

    if (isMonthMode) {
      const [y, m] = monthVal.split("-").map(Number);
      const nextMonthDate = new Date(Date.UTC(y, m, 1));
      const nextMonthStr = `${nextMonthDate.getUTCFullYear()}-${String(nextMonthDate.getUTCMonth() + 1).padStart(2, "0")}-01`;
      const startIso = new Date(Date.UTC(y, m - 1, 1, -3, 0, 0)).toISOString();
      const nextIso = new Date(Date.UTC(y, m, 1, -3, 0, 0)).toISOString();

      statsUrl += `&stat_date=gte.${monthVal}-01&stat_date=lt.${nextMonthStr}`;
      orderQueryTail += `&created_at=gte.${encodeURIComponent(startIso)}&created_at=lt.${encodeURIComponent(nextIso)}`;
      incUrl += `&occurred_date=gte.${monthVal}-01&occurred_date=lt.${nextMonthStr}`;
      const mtxRange = `&created_at=gte.${encodeURIComponent(startIso)}&created_at=lt.${encodeURIComponent(nextIso)}`;
      mtxUrl += mtxRange;
      mtxFallbackUrl += mtxRange;
    }

    const orderUrlPrimary = `${SUPABASE_URL}/orders?select=id,order_no,created_at,total_price,payment_method,pay_currency,paid_amount_rub,paid_amount_cny,fx_rate,pay_promo_fx_rate,status,is_paid,is_test,nickname,note${orderQueryTail}`;
    const orderUrlPreV59 = `${SUPABASE_URL}/orders?select=id,order_no,created_at,total_price,payment_method,pay_currency,paid_amount_cny,fx_rate,status,is_paid,is_test,nickname,note${orderQueryTail}`;
    const orderUrlFallback = `${SUPABASE_URL}/orders?select=id,order_no,created_at,total_price,payment_method,status,is_paid,is_test,nickname,note${orderQueryTail}`;

    let [statsRes, orderRes, incRes, mtxRes] = await Promise.all([
      authFetch(statsUrl, { headers: HEADERS }),
      authFetch(orderUrlPrimary, { headers: HEADERS }),
      authFetch(incUrl, { headers: HEADERS }),
      authFetch(mtxUrl, { headers: HEADERS }).catch(() => null)
    ]);
    if (orderRes && orderRes.status === 400) {
      orderRes = await authFetch(orderUrlPreV59, { headers: HEADERS });
    }
    if (orderRes && orderRes.status === 400) {
      orderRes = await authFetch(orderUrlFallback, { headers: HEADERS });
    }
    if (mtxRes && mtxRes.status === 400) {
      mtxRes = await authFetch(mtxFallbackUrl, { headers: HEADERS }).catch(() => null);
    }

    const dailyStatsRows = statsRes.ok ? (await statsRes.json().catch(() => [])) : [];
    const rawOrders = orderRes.ok ? (await orderRes.json().catch(() => [])) : [];
    const rawExtraInc = incRes.ok ? (await incRes.json().catch(() => [])) : [];
    const rawMemberRecharges = (mtxRes && mtxRes.ok) ? (await mtxRes.json().catch(() => [])) : [];

    const dayMap = new Map();
    const ensureDay = dateStr => {
      if (!dayMap.has(dateStr)) {
        dayMap.set(dateStr, {
          date: dateStr,
          orderCount: 0,
          wechat: 0, // RMB (¥)
          alipay: 0, // RMB (¥)
          card: 0, // RUB (₽)
          cash: 0, // RUB (₽)
          transfer: 0, // RUB (₽)
          other: 0, // RUB (₽) 已收款但未指定支付渠道，不误归入卢布转账
          member: 0, // RUB (₽)
          extraIncomeRub: 0,
          extraIncomeCny: 0,
          cnyOrderFxWeightedSum: 0,
          cnyOrderFxWeight: 0,
          anyOrderFxRate: 0,
          cnyEntryFxWeightedSum: 0,
          cnyEntryFxWeight: 0,
          hasLiveOrders: false,
          archivedOrders: 0,
          archivedTotal: 0
        });
      }
      return dayMap.get(dateStr);
    };

    // 1. 实时已收款订单（未收款 is_paid !== true 不计入每日营业额；会员卡余额记入参考列不计入当日实收）
    (Array.isArray(rawOrders) ? rawOrders : []).forEach(o => {
      if (!o || !o.created_at) return;
      if (String(o.status || "new") === "cancelled") return;
      if (o.is_paid !== true) return;
      const nick = String(o.nickname || "").trim();
      const isDbg = o.is_test === true || /^DBG/i.test(String(o.order_no || "").trim()) || nick === "许丞" || nick === "POS · 许丞" || /会员[:：]许丞/.test(String(o.note || ""));
      if (!includeDebug && isDbg) return;
      const mskDate = new Date(new Date(o.created_at).getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);
      if (isMonthMode && !mskDate.startsWith(monthVal)) return;
      const bucket = ensureDay(mskDate);
      bucket.hasLiveOrders = true;
      bucket.orderCount += 1;
      const prevCny = bucket.wechat + bucket.alipay;
      accumulateOrderIncomeByChannel(bucket, o, mskDate);
      const addedCny = Math.max(0, (bucket.wechat + bucket.alipay) - prevCny);
      const orderFx = Number(o.fx_rate || 0) > 0 ? Number(o.fx_rate) : Number(o.pay_promo_fx_rate || 0);
      if (orderFx > 0) {
        if (!bucket.anyOrderFxRate) bucket.anyOrderFxRate = orderFx;
        if (addedCny > 0) {
          bucket.cnyOrderFxWeightedSum += orderFx * addedCny;
          bucket.cnyOrderFxWeight += addedCny;
        }
      }
    });

    // 2. 历史归档 daily_stats（30 天前订单归档后由此补齐，按充值现金流口径优先读取 cash_total_amount）
    (Array.isArray(dailyStatsRows) ? dailyStatsRows : []).forEach(r => {
      const dStr = String(r.stat_date || "").trim();
      if (!dStr) return;
      if (isMonthMode && !dStr.startsWith(monthVal)) return;
      const archOrd = Number(r.order_count || 0);
      const archTot = Number(r.cash_total_amount ?? r.total_amount ?? 0);
      if (archOrd <= 0 && archTot <= 0) return;
      const bucket = ensureDay(dStr);
      bucket.archivedOrders = archOrd;
      bucket.archivedTotal = archTot;
    });

    // 3. 记账台手工额外收入（按原币 RUB / RMB 分开累加，同时记录当日 CNY 记账汇率）
    const syncedMtxIds = new Set();
    (Array.isArray(rawExtraInc) ? rawExtraInc : []).forEach(r => {
      const m = String(r.note || "").match(/\[MTX:(\d+)\]/);
      if (m) syncedMtxIds.add(Number(m[1]));
      const isDbgEntry = r.is_test === true || /^会员充值：许丞/.test(String(r.title || "").trim()) || /会员[:：]许丞/.test(String(r.note || ""));
      if (!includeDebug && isDbgEntry) return;
      const dStr = String(r.occurred_date || "").trim();
      if (!dStr) return;
      if (isMonthMode && !dStr.startsWith(monthVal)) return;
      const isCny = String(r.currency || "RUB").toUpperCase() === "CNY";
      const origAmt = Number(r.original_amount !== undefined && r.original_amount !== null ? r.original_amount : r.amount_rub || 0);
      if (origAmt <= 0) return;
      const bucket = ensureDay(dStr);
      if (isCny) {
        bucket.extraIncomeCny += origAmt;
        const entryFx = Number(r.fx_rate || 0) > 0
          ? Number(r.fx_rate)
          : (Number(r.amount_rub || 0) > 0 ? Number(r.amount_rub) / origAmt : 0);
        if (entryFx > 0) {
          bucket.cnyEntryFxWeightedSum += entryFx * origAmt;
          bucket.cnyEntryFxWeight += origAmt;
        }
      } else {
        bucket.extraIncomeRub += origAmt;
      }
    });

    // 3.5 会员充值实收直连补齐（防止尚未执行 v34 SQL 或历史充值未同步到 accounting_entries 时漏计）
    (Array.isArray(rawMemberRecharges) ? rawMemberRecharges : []).forEach(tx => {
      if (!tx || !tx.created_at) return;
      if (syncedMtxIds.has(Number(tx.id))) return;
      const isDbg = tx.is_test === true || /^DBG/i.test(String(tx.order_no || "").trim());
      if (!includeDebug && isDbg) return;
      const amt = Number(tx.amount || 0);
      if (amt <= 0) return;
      const mskDate = new Date(new Date(tx.created_at).getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);
      if (isMonthMode && !mskDate.startsWith(monthVal)) return;
      ensureDay(mskDate).extraIncomeRub += amt;
    });

    const days = Array.from(dayMap.values()).sort((a, b) => b.date.localeCompare(a.date));

    const fmtRubCell = val => (val > 0 ? `${Math.round(val).toLocaleString()} ₽` : "<span style='color:#cbd5e1;'>-</span>");
    const fmtCnyVal = val => `¥ ${Number(val || 0).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const fmtCnyCell = val => (val > 0 ? `<span style='color:#0F766E;font-weight:700;'>${fmtCnyVal(val)}</span>` : "<span style='color:#cbd5e1;'>-</span>");
    const fmtDualCell = (rubVal, cnyVal) => {
      const parts = [];
      if (rubVal > 0) parts.push(`<span style="color:#15803D;font-weight:700;">${Math.round(rubVal).toLocaleString()} ₽</span>`);
      if (cnyVal > 0) parts.push(`<span style="color:#0F766E;font-weight:700;">${fmtCnyVal(cnyVal)}</span>`);
      return parts.length ? parts.join("<br>") : "<span style='color:#cbd5e1;'>-</span>";
    };

    const fmtFxRate = rate => {
      const n = Number(rate || 0);
      if (!Number.isFinite(n) || n <= 0) return "-";
      return n.toFixed(2).replace(/\.?0+$/, "");
    };
    const resolveDayFxRate = d => {
      if (d.cnyOrderFxWeight > 0) return d.cnyOrderFxWeightedSum / d.cnyOrderFxWeight;
      if (d.anyOrderFxRate > 0) return d.anyOrderFxRate;
      if (d.cnyEntryFxWeight > 0) return d.cnyEntryFxWeightedSum / d.cnyEntryFxWeight;
      return getRateForDate(d.date);
    };

    if (!days.length) {
      const kRub = document.getElementById("incomeKpiTotalRub");
      const kCny = document.getElementById("incomeKpiTotalCny");
      const kCombined = document.getElementById("incomeKpiTotalCombinedRub");
      const kOrd = document.getElementById("incomeKpiOrders");
      const kAvg = document.getElementById("incomeKpiDailyAvg");
      const kMem = document.getElementById("incomeKpiMember");
      if (kRub) kRub.textContent = "0 ₽";
      if (kCny) kCny.textContent = "¥ 0.00";
      if (kCombined) kCombined.textContent = "0 ₽";
      if (kOrd) kOrd.textContent = "0 单";
      if (kAvg) kAvg.textContent = "0 ₽";
      if (kMem) kMem.textContent = "0 ₽";
      tbody.innerHTML = "<tr><td colspan='11' style='color:#64748b;text-align:center;padding:22px;'>当前期间暂无收入记录</td></tr>";
      if (mobileEl) mobileEl.innerHTML = "<div class='panel-card' style='color:#64748b;text-align:center;padding:20px;'>当前期间暂无收入记录</div>";
      return;
    }

    const sum = {
      orders: 0,
      wechat: 0,
      alipay: 0,
      card: 0,
      cash: 0,
      transfer: 0,
      other: 0,
      extraIncomeRub: 0,
      extraIncomeCny: 0,
      dayTotalRub: 0,
      dayTotalCny: 0,
      dayCombinedRub: 0,
      member: 0
    };

    const mobileDayCards = [];
    tbody.innerHTML = days.map(d => {
      const ordersCnt = d.hasLiveOrders ? d.orderCount : d.archivedOrders;
      const posRubIn = d.hasLiveOrders
        ? (d.card + d.cash + d.transfer + d.other)
        : d.archivedTotal;
      const posCnyIn = d.hasLiveOrders ? (d.wechat + d.alipay) : 0;
      const dayTotalRub = posRubIn + d.extraIncomeRub;
      const dayTotalCny = posCnyIn + d.extraIncomeCny;
      const dayFxRate = resolveDayFxRate(d);
      const dayCombinedRub = dayTotalRub + dayTotalCny * dayFxRate;

      sum.orders += ordersCnt;
      sum.wechat += d.wechat;
      sum.alipay += d.alipay;
      sum.card += d.card;
      sum.cash += d.cash;
      sum.transfer += d.transfer;
      sum.other += d.other;
      sum.extraIncomeRub += d.extraIncomeRub;
      sum.extraIncomeCny += d.extraIncomeCny;
      sum.dayTotalRub += dayTotalRub;
      sum.dayTotalCny += dayTotalCny;
      sum.dayCombinedRub += dayCombinedRub;
      sum.member += d.member;

      const archiveTag = !d.hasLiveOrders && d.archivedTotal > 0
        ? " <span style='font-size:11px;color:#94a3b8;font-weight:500;'>(已归档)</span>"
        : "";
      const otherChannelNote = d.hasLiveOrders && d.other > 0
        ? `<div style="font-size:11px;color:#786452;font-weight:500;">含未指定渠道 ${Math.round(d.other).toLocaleString()} ₽</div>`
        : "";
      const combinedCellHtml = dayCombinedRub > 0
        ? `<div style="color:#C86D14;font-weight:800;">${Math.round(dayCombinedRub).toLocaleString()} ₽</div>${dayTotalCny > 0 ? `<div style="font-size:11px;color:#786452;font-weight:500;">当日汇率 1¥=${fmtFxRate(dayFxRate)}₽</div>` : ""}`
        : "<span style='color:#cbd5e1;'>-</span>";

      // 手机端全览卡片（仿近6个月经营汇总对比，零横向拖拽）
      const mChannels = [];
      if (d.hasLiveOrders) {
        if (d.cash > 0) mChannels.push({ lbl: "卢布现金", val: `${Math.round(d.cash).toLocaleString()} ₽`, color: "#2C1E14" });
        if (d.card > 0) mChannels.push({ lbl: "卢布刷卡", val: `${Math.round(d.card).toLocaleString()} ₽`, color: "#2C1E14" });
        if (d.transfer > 0) mChannels.push({ lbl: "卢布转账", val: `${Math.round(d.transfer).toLocaleString()} ₽`, color: "#2C1E14" });
        if (d.wechat > 0) mChannels.push({ lbl: "微信收款", val: fmtCnyVal(d.wechat), color: "#0F766E" });
        if (d.alipay > 0) mChannels.push({ lbl: "支付宝", val: fmtCnyVal(d.alipay), color: "#0F766E" });
        if (d.other > 0) mChannels.push({ lbl: "未指定渠道", val: `${Math.round(d.other).toLocaleString()} ₽`, color: "#786452" });
      }
      if (d.extraIncomeRub > 0 || d.extraIncomeCny > 0) {
        const extraStr = [
          d.extraIncomeRub > 0 ? `${Math.round(d.extraIncomeRub).toLocaleString()} ₽` : "",
          d.extraIncomeCny > 0 ? fmtCnyVal(d.extraIncomeCny) : ""
        ].filter(Boolean).join(" + ");
        mChannels.push({ lbl: "额外收入 / 会员充值", val: extraStr, color: "#15803D" });
      }
      if (d.hasLiveOrders && d.member > 0) {
        mChannels.push({ lbl: "会员卡扣款(参考)", val: `${Math.round(d.member).toLocaleString()} ₽`, color: "#B45309" });
      }
      const dualActualParts = [];
      if (dayTotalRub > 0) dualActualParts.push(`<span style="color:#15803D;">${Math.round(dayTotalRub).toLocaleString()} ₽</span>`);
      if (dayTotalCny > 0) dualActualParts.push(`<span style="color:#0F766E;">${fmtCnyVal(dayTotalCny)}</span>`);

      mobileDayCards.push(`
        <div class="daily-income-card">
          <div class="daily-income-head">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;">
              <strong style="font-size:14.5px;color:#2C1E14;">${escHtml(d.date)}</strong>
              <span class="tag">${ordersCnt} 单</span>
              ${!d.hasLiveOrders && d.archivedTotal > 0 ? `<span class="tag badge-muted">已归档</span>` : ""}
            </div>
            <div class="daily-income-total">
              <div style="font-size:15px;font-weight:800;color:#C86D14;">${dayCombinedRub > 0 ? `${Math.round(dayCombinedRub).toLocaleString()} ₽` : "-"}</div>
              ${dayTotalCny > 0 ? `<div style="font-size:10.5px;color:#786452;">1¥=${fmtFxRate(dayFxRate)}₽</div>` : ""}
            </div>
          </div>
          ${dualActualParts.length ? `
            <div class="daily-income-actual-bar">
              <span style="color:#786452;">当日实收</span>
              <span style="font-weight:700;">${dualActualParts.join(" + ")}</span>
            </div>
          ` : ""}
          ${mChannels.length ? `
            <div class="daily-income-grid">
              ${mChannels.map(ch => `
                <div class="daily-income-item">
                  <div class="daily-income-lbl">${escHtml(ch.lbl)}</div>
                  <div class="daily-income-val" style="color:${ch.color};">${ch.val}</div>
                </div>
              `).join("")}
            </div>
          ` : ""}
        </div>
      `);

      return `
        <tr>
          <td style="white-space:nowrap;"><b>${escHtml(d.date)}</b>${archiveTag}</td>
          <td>${ordersCnt} 单</td>
          <td>${d.hasLiveOrders ? fmtCnyCell(d.wechat) : "<span style='color:#cbd5e1;'>-</span>"}</td>
          <td>${d.hasLiveOrders ? fmtCnyCell(d.alipay) : "<span style='color:#cbd5e1;'>-</span>"}</td>
          <td>${d.hasLiveOrders ? fmtRubCell(d.card) : "<span style='color:#cbd5e1;'>-</span>"}</td>
          <td>${d.hasLiveOrders ? fmtRubCell(d.cash) : "<span style='color:#cbd5e1;'>-</span>"}</td>
          <td>${d.hasLiveOrders ? fmtRubCell(d.transfer) : "<span style='color:#cbd5e1;'>-</span>"}</td>
          <td style="white-space:nowrap;">${fmtDualCell(d.extraIncomeRub, d.extraIncomeCny)}</td>
          <td style="white-space:nowrap;">${fmtDualCell(dayTotalRub, dayTotalCny)}${otherChannelNote}</td>
          <td style="white-space:nowrap;">${combinedCellHtml}</td>
          <td style="color:#B45309;">${d.hasLiveOrders ? fmtRubCell(d.member) : "<span style='color:#cbd5e1;'>-</span>"}</td>
        </tr>
      `;
    }).join("");

    if (mobileEl) {
      const sumChannels = [
        { lbl: "卢布现金", val: `${Math.round(sum.cash).toLocaleString()} ₽`, color: "#2C1E14" },
        { lbl: "卢布刷卡", val: `${Math.round(sum.card).toLocaleString()} ₽`, color: "#2C1E14" },
        { lbl: "卢布转账", val: `${Math.round(sum.transfer).toLocaleString()} ₽`, color: "#2C1E14" },
        { lbl: "微信 + 支付宝", val: `${fmtCnyVal(sum.wechat + sum.alipay)}`, color: "#0F766E" },
        { lbl: "额外收入/充值", val: `${Math.round(sum.extraIncomeRub).toLocaleString()} ₽${sum.extraIncomeCny > 0 ? ` + ${fmtCnyVal(sum.extraIncomeCny)}` : ""}`, color: "#15803D" },
        { lbl: "会员扣卡(参考)", val: `${Math.round(sum.member).toLocaleString()} ₽`, color: "#B45309" }
      ];
      const summaryCardHtml = `
        <div class="daily-income-card is-summary">
          <div class="daily-income-head">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong style="font-size:14.5px;color:#4A3525;">期间合计（${days.length} 天）</strong>
              <span class="tag">${sum.orders} 单</span>
            </div>
            <div class="daily-income-total">
              <div style="font-size:15.5px;font-weight:800;color:#C86D14;">${Math.round(sum.dayCombinedRub).toLocaleString()} ₽</div>
              <div style="font-size:10.5px;color:#786452;">按当日汇率折合</div>
            </div>
          </div>
          <div class="daily-income-grid">
            ${sumChannels.map(ch => `
              <div class="daily-income-item">
                <div class="daily-income-lbl">${escHtml(ch.lbl)}</div>
                <div class="daily-income-val" style="color:${ch.color};">${ch.val}</div>
              </div>
            `).join("")}
          </div>
        </div>
      `;
      mobileEl.innerHTML = summaryCardHtml + mobileDayCards.join("");
    }

    if (tfoot) {
      const sumOtherNote = sum.other > 0
        ? `<div style="font-size:11px;color:#786452;font-weight:500;">含未指定渠道 ${Math.round(sum.other).toLocaleString()} ₽</div>`
        : "";
      tfoot.innerHTML = `
        <tr style="background:#FAF5EE;font-weight:800;border-top:2px solid #DECBB4;">
          <td>合计（${days.length} 天）</td>
          <td>${sum.orders} 单</td>
          <td style="color:#0F766E;">${fmtCnyVal(sum.wechat)}</td>
          <td style="color:#0F766E;">${fmtCnyVal(sum.alipay)}</td>
          <td>${Math.round(sum.card).toLocaleString()} ₽</td>
          <td>${Math.round(sum.cash).toLocaleString()} ₽</td>
          <td>${Math.round(sum.transfer).toLocaleString()} ₽</td>
          <td style="white-space:nowrap;">${fmtDualCell(sum.extraIncomeRub, sum.extraIncomeCny)}</td>
          <td style="white-space:nowrap;">
            <div style="color:#15803D;">${Math.round(sum.dayTotalRub).toLocaleString()} ₽</div>
            <div style="color:#0F766E;">${fmtCnyVal(sum.dayTotalCny)}</div>
            ${sumOtherNote}
          </td>
          <td style="white-space:nowrap;">
            <div style="color:#C86D14;">${Math.round(sum.dayCombinedRub).toLocaleString()} ₽</div>
            <div style="font-size:11px;color:#786452;font-weight:500;">按当日汇率折合</div>
          </td>
          <td style="color:#B45309;">${Math.round(sum.member).toLocaleString()} ₽</td>
        </tr>
      `;
    }

    const dailyAvgRub = days.length > 0 ? Math.round(sum.dayTotalRub / days.length) : 0;
    const dailyAvgCny = days.length > 0 ? (sum.dayTotalCny / days.length) : 0;
    const dailyAvgCombinedRub = days.length > 0 ? Math.round(sum.dayCombinedRub / days.length) : 0;
    const kRub = document.getElementById("incomeKpiTotalRub");
    const kCny = document.getElementById("incomeKpiTotalCny");
    const kCombined = document.getElementById("incomeKpiTotalCombinedRub");
    const kOrd = document.getElementById("incomeKpiOrders");
    const kAvg = document.getElementById("incomeKpiDailyAvg");
    const kMem = document.getElementById("incomeKpiMember");
    if (kRub) kRub.textContent = `${Math.round(sum.dayTotalRub).toLocaleString()} ₽`;
    if (kCny) kCny.textContent = fmtCnyVal(sum.dayTotalCny);
    if (kCombined) kCombined.textContent = `${Math.round(sum.dayCombinedRub).toLocaleString()} ₽`;
    if (kOrd) kOrd.textContent = `${sum.orders} 单`;
    if (kAvg) {
      kAvg.innerHTML = `<div style="color:#C86D14;">${dailyAvgCombinedRub.toLocaleString()} ₽</div><div style="font-size:11.5px;color:#786452;font-weight:600;margin-top:2px;">${dailyAvgRub.toLocaleString()} ₽ + ${fmtCnyVal(dailyAvgCny)}</div>`;
    }
    if (kMem) kMem.textContent = `${Math.round(sum.member).toLocaleString()} ₽`;
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan='11' style='color:#dc2626;text-align:center;padding:20px;'>加载失败：${escHtml(e.message || "网络异常")}</td></tr>`;
    if (mobileEl) mobileEl.innerHTML = `<div class='panel-card' style='color:#dc2626;text-align:center;padding:18px;'>加载失败：${escHtml(e.message || "网络异常")}</div>`;
  }
}

// ---------------- 3. 经营利润总表（全卢布呈现 + 日均营业额 + 客单价分析 + 支出/营收占比 + 调试模式支持） ----------------
function selectProfitQuickMonth(offsetMonths = 0) {
  const picker = document.getElementById("profitMonthPicker");
  const mskMs = Date.now() + 3 * 3600 * 1000;
  const d = new Date(mskMs);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offsetMonths, 1));
  const mKey = `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}`;
  if (picker) picker.value = mKey;
  loadFinanceProfitSummary(mKey);
}

async function setFinanceWeekdayRange(rangeKey) {
  financeWeekdayRange = rangeKey || "month";
  if (financeWeekdayRange !== "month") {
    const days = Number(financeWeekdayRange);
    const incTest = typeof isAccTestModeOn === "function" && isAccTestModeOn();
    const cacheKey = `${days}:${incTest ? 1 : 0}`;
    if (!financeCrossMonthWeekdayCache.has(cacheKey) && !financeCrossMonthWeekdayCache.has(days)) {
      try {
        let res = await authFetch(`${SUPABASE_URL}/rpc/get_order_analytics`, {
          method: "POST",
          headers: HEADERS,
          body: JSON.stringify({ p_days: days, p_include_test: incTest })
        });
        if (res.status === 404) {
          res = await authFetch(`${SUPABASE_URL}/rpc/get_order_analytics`, {
            method: "POST",
            headers: HEADERS,
            body: JSON.stringify({ p_days: days })
          });
        }
        const data = await res.json().catch(() => null);
        if (res.ok && data && data.ok) {
          financeCrossMonthWeekdayCache.set(cacheKey, data);
          financeCrossMonthWeekdayCache.set(days, data);
        } else {
          alert(`读取跨月周内经营表现失败：${(data && (data.error || data.message)) || `HTTP ${res.status}`}`);
        }
      } catch (e) {
        alert(`读取跨月周内经营表现失败：${(e && e.message) || "网络异常"}`);
      }
    } else if (financeCrossMonthWeekdayCache.has(cacheKey)) {
      financeCrossMonthWeekdayCache.set(days, financeCrossMonthWeekdayCache.get(cacheKey));
    }
  }
  renderFinanceProfitSummary();
}

function hydrateLegacyFinanceSummary(data, includeTest) {
  if (!data || typeof data !== "object") return data;
  const s = data.summary || {};
  const daily = Array.isArray(data.daily_series) ? data.daily_series : [];
  const activeDays = daily.filter(r => Number(r.total_income || 0) > 0 || Number(r.system_revenue || 0) > 0).length;
  const totInc = Number(s.total_income_rub || 0);
  const sysRev = Number(s.system_revenue || 0);
  const sysOrd = Number(s.system_orders || 0);
  const net = Number(s.net_profit_rub || 0);
  if (s.active_days === undefined) s.active_days = activeDays;
  if (s.elapsed_days === undefined) s.elapsed_days = daily.length;
  if (s.avg_order_value === undefined) s.avg_order_value = sysOrd > 0 ? Math.round(sysRev / sysOrd) : 0;
  data._needs_v53_per_capita = (s.ai_per_capita === undefined);
  data._needs_v54_per_capita_range = (!data._needs_v53_per_capita && s.ai_per_capita_low === undefined);
  if (s.ai_per_capita === undefined) s.ai_per_capita = null;
  if (s.ai_per_capita_low === undefined) s.ai_per_capita_low = s.ai_per_capita;
  if (s.ai_per_capita_high === undefined) s.ai_per_capita_high = s.ai_per_capita;
  if (s.prev_month_per_capita === undefined) s.prev_month_per_capita = null;
  if (s.est_diners === undefined) s.est_diners = null;
  if (s.est_diners_min === undefined) s.est_diners_min = s.est_diners;
  if (s.est_diners_max === undefined) s.est_diners_max = s.est_diners;
  if (s.addon_orders === undefined) s.addon_orders = 0;
  if (s.addon_orders_pct === undefined) s.addon_orders_pct = 0;
  if (s.merged_orders === undefined) s.merged_orders = 0;
  if (s.recorded_diners_orders === undefined) s.recorded_diners_orders = 0;
  if (s.recorded_diners_total === undefined) s.recorded_diners_total = 0;
  if (s.recorded_diners_addon_orders === undefined) s.recorded_diners_addon_orders = 0;
  if (s.recorded_diners_gmv === undefined) s.recorded_diners_gmv = 0;
  if (s.recorded_diners_per_capita === undefined) s.recorded_diners_per_capita = 0;
  if (s.avg_diners_per_order === undefined) s.avg_diners_per_order = null;
  if (s.avg_daily_revenue === undefined) s.avg_daily_revenue = activeDays > 0 ? Math.round(totInc / activeDays) : 0;
  if (s.avg_daily_orders === undefined) s.avg_daily_orders = activeDays > 0 ? Number((sysOrd / activeDays).toFixed(1)) : 0;
  if (s.avg_daily_profit === undefined) s.avg_daily_profit = activeDays > 0 ? Math.round(net / activeDays) : 0;
  if (s.food_cost_ratio_pct === undefined) {
    const foodRub = (data.expense_by_category || [])
      .filter(c => c.category === "食材采购" || c.category === "酒水饮料")
      .reduce((acc, c) => acc + Number(c.amount_rub || 0), 0);
    s.food_cost_rub = foodRub;
    s.food_cost_ratio_pct = totInc > 0 ? Number(((foodRub / totInc) * 100).toFixed(1)) : 0;
  }
  if (!data.debug_meta) {
    data.debug_meta = {
      include_test: Boolean(includeTest),
      debug_orders_count: 0,
      debug_orders_revenue: 0,
      debug_expense_count: 0,
      debug_expense_rub: 0,
      debug_income_count: 0,
      debug_income_rub: 0
    };
  }
  if (!Array.isArray(data.weekday_stats) || !data.weekday_stats.length) {
    // 降级从 daily_series 推算当月周一~周日日均
    const buckets = new Map();
    for (let i = 1; i <= 7; i++) buckets.set(i, { dow: i, days_count: 0, total_revenue: 0, total_orders: 0 });
    daily.forEach(row => {
      const rev = Number(row.total_income || 0);
      if (rev <= 0) return;
      const dt = new Date(`${row.date}T12:00:00Z`);
      const jsDow = dt.getUTCDay();
      const isoDow = jsDow === 0 ? 7 : jsDow;
      const b = buckets.get(isoDow);
      b.days_count += 1;
      b.total_revenue += rev;
      b.total_orders += Number(row.order_count || 0);
    });
    data.weekday_stats = Array.from(buckets.values()).map(b => ({
      ...b,
      avg_revenue: b.days_count > 0 ? Math.round(b.total_revenue / b.days_count) : 0,
      avg_orders: b.days_count > 0 ? Number((b.total_orders / b.days_count).toFixed(1)) : 0,
      avg_ticket: b.total_orders > 0 ? Math.round(b.total_revenue / b.total_orders) : 0
    }));
  }
  data.summary = s;
  return data;
}

async function loadFinanceProfitSummary(monthOverride) {
  const bodyEl = document.getElementById("financeProfitBody");
  const picker = document.getElementById("profitMonthPicker");
  if (!bodyEl) return;
  if (monthOverride && picker) picker.value = monthOverride;
  updateAiRateBadge();
  const monthKey = (picker?.value || getMoscowNowParts().month).trim();
  const includeTest = isAccTestModeOn();
  bodyEl.innerHTML = `<div class="panel-card" style="color:#786452;">正在汇总 ${escHtml(monthKey)} 月经营利润、客单价与支出占比${includeTest ? "（调试模式·含调试数据）" : ""}...</div>`;

  try {
    let res = await authFetch(`${SUPABASE_URL}/rpc/get_finance_summary`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_month: monthKey, p_include_test: includeTest })
    });
    let legacyFallback = false;
    if (res.status === 404 || res.status === 400) {
      const errBody = await res.clone().text().catch(() => "");
      if (errBody.includes("PGRST202") || errBody.includes("p_include_test") || res.status === 404) {
        const retryRes = await authFetch(`${SUPABASE_URL}/rpc/get_finance_summary`, {
          method: "POST",
          headers: HEADERS,
          body: JSON.stringify({ p_month: monthKey })
        });
        if (retryRes.status === 404) {
          bodyEl.innerHTML = `<div class="panel-card" style="background:#FFFBEB;color:#92400E;">经营利润汇总暂不可用，请刷新重试。</div>`;
          return;
        }
        res = retryRes;
        legacyFallback = true;
      }
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok === false) {
      const errDetail = (data && (data.error || data.message)) || `读取利润数据失败（HTTP ${res.status}）`;
      bodyEl.innerHTML = `<div class="panel-card" style="color:#b91c1c;">${escHtml(errDetail)}</div>`;
      return;
    }
    data._legacy_v14 = legacyFallback;
    latestFinanceSummary = hydrateLegacyFinanceSummary(data, includeTest);
    renderFinanceProfitSummary();
  } catch (e) {
    bodyEl.innerHTML = `<div class="panel-card" style="color:#b91c1c;">网络异常：${escHtml(e.message || "")}</div>`;
  }
}

async function applyProfitMonthRateFromBar() {
  return await quickSetMonthRateFromAiBar();
}

function renderExpenseBreakdownCard(rows, totalExpRub, totalIncRub, includeTest) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length || totalExpRub <= 0) {
    return `
      <div class="panel-card">
        <h3>${accIco("trendDown")} 各项支出占营业额 & 占总支出分析</h3>
        <p style="color:#786452;font-size:13px;padding:8px 0;">该月暂无支出记录</p>
      </div>
    `;
  }
  const barSegs = list.map((r, i) => {
    const w = Math.max(0.8, Number(r.pct_expense || 0));
    const col = CATEGORY_COLORS[i % CATEGORY_COLORS.length];
    return `<div style="width:${w}%;background:${col};" title="${escHtml(r.category)}: 占营收 ${Number(r.pct_revenue || 0)}% / 占支出 ${Number(r.pct_expense || 0)}%"></div>`;
  }).join("");

  const totalRevRatio = totalIncRub > 0 ? Number(((totalExpRub / totalIncRub) * 100).toFixed(1)) : 0;
  const profitMargin = totalIncRub > 0 ? Number((((totalIncRub - totalExpRub) / totalIncRub) * 100).toFixed(1)) : 0;

  const tableRows = list.map((r, i) => {
    const col = CATEGORY_COLORS[i % CATEGORY_COLORS.length];
    const pctExp = Number(r.pct_expense || 0);
    const pctRev = totalIncRub > 0
      ? Number(r.pct_revenue !== undefined ? r.pct_revenue : ((Number(r.amount_rub || 0) / totalIncRub) * 100).toFixed(1))
      : 0;
    const origParts = [];
    if (Number(r.rub_orig || 0) > 0) origParts.push(`${fmtMoney(r.rub_orig)} ₽`);
    if (Number(r.cny_orig || 0) > 0) origParts.push(`${fmtMoney(r.cny_orig)} ¥`);
    const dbgAmt = Number(r.debug_amount_rub || 0);
    const dbgCnt = Number(r.debug_count || 0);
    const dbgTag = (includeTest && (dbgCnt > 0 || dbgAmt > 0))
      ? `<span class="debug-inline-badge" title="含 ${dbgCnt} 笔调试支出">${accIco("flask", "ui-ico sm")} 含调试 ${fmtRub(dbgAmt)}</span>`
      : "";
    const revChipCls = pctRev >= 35 ? "high" : (pctRev >= 20 ? "warn" : "good");
    return `
      <tr>
        <td>
          <span class="pie-dot" style="background:${col};"></span>
          <strong>${escHtml(r.category)}</strong>
          ${r.count ? `<span style="font-size:11.5px;color:#786452;">(${r.count}笔)</span>` : ""}
          ${dbgTag}
        </td>
        <td class="col-orig-desktop" style="font-size:12px;color:#786452;">${origParts.join(" + ") || "-"}</td>
        <td>
          <strong>${fmtRub(r.amount_rub)}</strong>
          ${origParts.length ? `<div class="orig-sub-mobile">${origParts.join(" + ")}</div>` : ""}
        </td>
        <td class="col-ratio-bar" style="min-width:150px;">
          ${totalIncRub > 0 ? `
            <div style="display:flex;align-items:center;gap:6px;">
              <div style="flex:1;height:8px;background:#F3EAE0;border-radius:4px;overflow:hidden;">
                <div style="width:${Math.min(100, pctRev)}%;height:100%;background:${col};"></div>
              </div>
              <span class="ratio-chip ${revChipCls}">${pctRev}%</span>
            </div>
          ` : `<span style="font-size:12px;color:#94a3b8;">暂无营收</span>`}
        </td>
        <td style="text-align:right;font-weight:700;color:#5C432D;">${pctExp}%</td>
      </tr>
    `;
  }).join("");

  return `
    <div class="panel-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
        <div>
          <h3 style="margin:0;">${accIco("trendDown")} 各项支出占营业额 & 占总支出分析</h3>
          <div style="font-size:12px;color:#786452;margin-top:2px;">
            总支出占营收 <b>${totalRevRatio}%</b> · 净利率 <b style="color:${profitMargin >= 0 ? "#15803D" : "#B91C1C"};">${profitMargin}%</b>
          </div>
        </div>
        <span style="font-size:13px;font-weight:800;color:#B91C1C;">总支出：${fmtRub(totalExpRub)}</span>
      </div>
      <div class="mode-split-bar" style="margin-bottom:12px;">${barSegs}</div>
      <div style="overflow-x:auto;">
        <table class="stats-table finance-compact-table">
          <thead>
            <tr>
              <th>支出科目</th>
              <th class="col-orig-desktop">原币构成</th>
              <th>折合卢布</th>
              <th>占营收比重</th>
              <th style="text-align:right;">占支出</th>
            </tr>
          </thead>
          <tbody>
            ${tableRows}
            <tr style="background:#FFFBF4;font-weight:800;">
              <td>合计</td>
              <td class="col-orig-desktop" style="font-size:12px;color:#786452;">全科目汇总</td>
              <td style="color:#B91C1C;">${fmtRub(totalExpRub)}</td>
              <td>${totalIncRub > 0 ? `<span class="ratio-chip ${totalRevRatio >= 85 ? "high" : (totalRevRatio >= 70 ? "warn" : "good")}">${totalRevRatio}%</span> <span style="font-size:11.5px;color:#786452;margin-left:4px;">(利润率 ${profitMargin}%)</span>` : "-"}</td>
              <td style="text-align:right;">100%</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderCategoryBreakdownCard(title, rows, totalRub, pctField, colorOffset = 0, showRevPct = false, includeTest = false, iconName = "") {
  const icoHtml = iconName ? `${accIco(iconName)} ` : "";
  if (!Array.isArray(rows) || !rows.length || totalRub <= 0) {
    return `
      <div class="panel-card">
        <h3>${icoHtml}${escHtml(title)}</h3>
        <p style="color:#786452;font-size:13px;padding:8px 0;">该月暂无此类目数据</p>
      </div>
    `;
  }
  const barSegs = rows.map((r, i) => {
    const w = Math.max(0.8, Number(r[pctField] || 0));
    const col = CATEGORY_COLORS[(i + colorOffset) % CATEGORY_COLORS.length];
    return `<div style="width:${w}%;background:${col};" title="${escHtml(r.category)}: ${r[pctField]}%"></div>`;
  }).join("");

  const tableRows = rows.map((r, i) => {
    const col = CATEGORY_COLORS[(i + colorOffset) % CATEGORY_COLORS.length];
    const pct = Number(r[pctField] || 0);
    const origParts = [];
    if (Number(r.rub_orig || 0) > 0) origParts.push(`${fmtMoney(r.rub_orig)} ₽`);
    if (Number(r.cny_orig || 0) > 0) origParts.push(`${fmtMoney(r.cny_orig)} ¥`);
    const dbgAmt = Number(r.debug_amount_rub || 0);
    const dbgCnt = Number(r.debug_count || 0);
    const dbgTag = (includeTest && (dbgCnt > 0 || dbgAmt > 0))
      ? `<span class="debug-inline-badge">${accIco("flask", "ui-ico sm")} 含调试 ${fmtRub(dbgAmt)}</span>`
      : "";
    return `
      <tr>
        <td>
          <span class="pie-dot" style="background:${col};"></span>
          <strong>${escHtml(r.category)}</strong>
          ${r.count ? `<span style="font-size:11.5px;color:#786452;">(${r.count}笔)</span>` : ""}
          ${dbgTag}
        </td>
        <td class="col-orig-desktop" style="font-size:12px;color:#786452;">${origParts.join(" + ") || "-"}</td>
        <td>
          <strong>${fmtRub(r.amount_rub)}</strong>
          ${origParts.length ? `<div class="orig-sub-mobile">${origParts.join(" + ")}</div>` : ""}
        </td>
        <td class="col-ratio-bar" style="min-width:130px;">
          <div style="display:flex;align-items:center;gap:6px;">
            <div style="flex:1;height:8px;background:#F3EAE0;border-radius:4px;overflow:hidden;">
              <div style="width:${Math.min(100, pct)}%;height:100%;background:${col};"></div>
            </div>
            <b style="font-size:12px;width:40px;text-align:right;">${pct}%</b>
          </div>
        </td>
        ${showRevPct ? `<td style="font-size:12px;color:#5C432D;text-align:right;">${Number(r.pct_revenue || 0)}%</td>` : ""}
      </tr>
    `;
  }).join("");

  return `
    <div class="panel-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <h3 style="margin:0;">${icoHtml}${escHtml(title)}</h3>
        <span style="font-size:13px;font-weight:800;color:#4A3525;">合计：${fmtRub(totalRub)}</span>
      </div>
      <div class="mode-split-bar" style="margin-bottom:12px;">${barSegs}</div>
      <div style="overflow-x:auto;">
        <table class="stats-table finance-compact-table">
          <thead>
            <tr>
              <th>分类科目</th>
              <th class="col-orig-desktop">原币构成</th>
              <th>折合卢布</th>
              <th>占比</th>
              ${showRevPct ? `<th style="text-align:right;">占营收</th>` : ""}
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
    </div>
  `;
}

const AI_PER_CAPITA_STORAGE_KEY = "cod8_ai_per_capita_audit_v2";
const AI_BUSINESS_ADVISOR_STORAGE_KEY = "cod8_ai_business_advisor_v1";

function getAiBusinessAdvisorCacheKey(d) {
  if (!d || typeof d !== "object") return "";
  const s = d.summary || {};
  const incTest = isAccTestModeOn() ? 1 : 0;
  const inc = Math.round(Number(s.total_income_rub || 0));
  const exp = Math.round(Number(s.total_expense_rub || 0));
  const ord = Number(s.system_orders || 0);
  const recOrd = Number(s.recorded_diners_orders ?? d.aov_analysis?.recorded_diners_orders ?? 0);
  const recDiners = Number(s.recorded_diners_total ?? d.aov_analysis?.recorded_diners_total ?? 0);
  return `${d.month_key || ""}|${inc}|${exp}|${ord}|${recOrd}|${recDiners}|${incTest}`;
}

function getSavedAiBusinessAdvisorResult(d) {
  const key = getAiBusinessAdvisorCacheKey(d);
  if (!key) return null;
  if (financeAiAdvisorCache.has(key)) return financeAiAdvisorCache.get(key);
  try {
    const raw = localStorage.getItem(AI_BUSINESS_ADVISOR_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    if (map && typeof map === "object" && map[key]) {
      financeAiAdvisorCache.set(key, map[key]);
      return map[key];
    }
  } catch (e) {
    console.warn("读取 AI 经营参谋缓存失败:", e);
  }
  return null;
}

function saveAiBusinessAdvisorResult(key, payload) {
  if (!key || !payload) return;
  financeAiAdvisorCache.set(key, payload);
  try {
    let map = {};
    const raw = localStorage.getItem(AI_BUSINESS_ADVISOR_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") map = parsed;
    }
    map[key] = payload;
    const keys = Object.keys(map);
    if (keys.length > 10) {
      keys.sort((a, b) => Number(map[a]?.saved_at || 0) - Number(map[b]?.saved_at || 0));
      keys.slice(0, keys.length - 10).forEach(k => { delete map[k]; });
    }
    localStorage.setItem(AI_BUSINESS_ADVISOR_STORAGE_KEY, JSON.stringify(map));
  } catch (e) {
    console.warn("保存 AI 经营参谋缓存失败:", e);
  }
}

function toggleAiBusinessAdvisorCollapse() {
  financeAiAdvisorCollapsed = !financeAiAdvisorCollapsed;
  renderFinanceProfitSummary();
}

async function runAiBusinessAdvisor(forceRefresh = false) {
  if (typeof requirePerm === "function" && !requirePerm("accounting_view_profit")) return;
  if (!latestFinanceSummary) {
    alert("请先加载经营利润总表数据");
    return;
  }
  const d = latestFinanceSummary;
  const cacheKey = getAiBusinessAdvisorCacheKey(d);
  if (!forceRefresh && getSavedAiBusinessAdvisorResult(d)) {
    financeAiAdvisorCollapsed = false;
    renderFinanceProfitSummary();
    return;
  }
  if (financeAiAdvisorLoadingKey === cacheKey) return;
  financeAiAdvisorLoadingKey = cacheKey;
  financeAiAdvisorCollapsed = false;
  financeAiAdvisorErrorMap.delete(cacheKey);
  renderFinanceProfitSummary();

  try {
    const res = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/parse-accounting`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "business_advisor",
        month_key: d.month_key,
        start_date: d.start_date,
        end_date: d.end_date,
        include_test: isAccTestModeOn(),
        finance_snapshot: {
          month_key: d.month_key,
          start_date: d.start_date,
          end_date: d.end_date,
          month_rate: d.month_rate,
          summary: d.summary || {},
          aov_analysis: d.aov_analysis || {},
          expense_by_category: Array.isArray(d.expense_by_category) ? d.expense_by_category.slice(0, 12) : [],
          income_by_category: Array.isArray(d.income_by_category) ? d.income_by_category.slice(0, 10) : [],
          weekday_stats: Array.isArray(d.weekday_stats) ? d.weekday_stats : [],
          monthly_history: Array.isArray(d.monthly_history) ? d.monthly_history : []
        }
      })
    });
    const out = await res.json().catch(() => null);
    if (!res.ok || !out || out.ok === false || !out.advisor) {
      const errMsg = (out && (out.error || out.message)) || `AI 经营建议生成失败（HTTP ${res.status}）`;
      throw new Error(errMsg);
    }
    saveAiBusinessAdvisorResult(cacheKey, {
      ...out,
      saved_at: Date.now()
    });
  } catch (e) {
    const msg = (e && e.message) || "AI 服务请求失败，请检查「门店与系统 → 系统与 AI」配置或稍后重试";
    console.warn("AI 经营参谋分析失败:", e);
    financeAiAdvisorErrorMap.set(cacheKey, msg);
  } finally {
    if (financeAiAdvisorLoadingKey === cacheKey) {
      financeAiAdvisorLoadingKey = "";
    }
    renderFinanceProfitSummary();
  }
}

function renderBusinessAdvisorTopCard(d) {
  const s = d.summary || {};
  const cacheKey = getAiBusinessAdvisorCacheKey(d);
  const saved = getSavedAiBusinessAdvisorResult(d);
  const isLoading = financeAiAdvisorLoadingKey === cacheKey;
  const errMsg = financeAiAdvisorErrorMap.get(cacheKey) || "";
  const adv = saved && saved.advisor ? saved.advisor : null;
  const hasAnyData = Number(s.total_income_rub || 0) > 0 || Number(s.total_expense_rub || 0) > 0 || Number(s.system_orders || 0) > 0;

  let scoreBadgeHtml = "";
  if (adv) {
    const sc = Number(adv.health_score || 0);
    const cls = sc >= 80 ? "good" : (sc >= 65 ? "warn" : "high");
    scoreBadgeHtml = `<span class="ratio-chip ${cls}" style="font-size:12px;">经营健康度 ${sc} 分 · ${escHtml(adv.health_label || "")}</span>`;
  }

  let bodyHtml = "";
  if (isLoading) {
    bodyHtml = `
      <div class="ai-advisor-loading">
        ${accIco("sparkles", "ui-ico sm")}
        <span>正在深度分析 ${escHtml(d.month_key)} 月营收、成本、人均与菜品结构...</span>
      </div>
    `;
  } else if (errMsg) {
    bodyHtml = `
      <div class="ai-llm-audit-err" style="margin-top:10px;margin-bottom:0;">
        ${accIco("alert", "ui-ico sm")} 经营建议生成失败：${escHtml(errMsg)}
      </div>
    `;
  } else if (adv && !financeAiAdvisorCollapsed) {
    const secStr = saved.timing_ms?.total ? ` · ${(Number(saved.timing_ms.total) / 1000).toFixed(1)}s` : "";
    const savedTimeStr = saved.saved_at ? new Date(saved.saved_at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : "";
    const strengths = Array.isArray(adv.strengths) ? adv.strengths : [];
    const risks = Array.isArray(adv.risks) ? adv.risks : [];
    const actions = Array.isArray(adv.actions) ? adv.actions : [];

    const prioLabel = { high: "高优先", medium: "中优先", low: "常规" };
    const prioCls = { high: "is-high", medium: "is-med", low: "is-low" };

    bodyHtml = `
      <div class="ai-advisor-body">
        <div class="ai-advisor-meta-row">
          <span>旗舰模型：<b>${escHtml(saved.provider || "AI 旗舰模型")}</b>${escHtml(secStr)}</span>
          ${savedTimeStr ? `<span>· 生成于 ${escHtml(savedTimeStr)}</span>` : ""}
        </div>

        <div class="ai-advisor-headline">
          ${accIco("bulb", "ui-ico sm")}
          <span>${escHtml(adv.headline || "")}</span>
        </div>

        ${(adv.per_capita_verdict || adv.cost_verdict) ? `
          <div class="ai-advisor-verdict-grid">
            ${adv.per_capita_verdict ? `
              <div class="ai-advisor-verdict-box is-pc">
                <div class="ai-advisor-verdict-lbl">人均消费与客单价判断</div>
                <div class="ai-advisor-verdict-txt">${escHtml(adv.per_capita_verdict)}</div>
              </div>
            ` : ""}
            ${adv.cost_verdict ? `
              <div class="ai-advisor-verdict-box is-cost">
                <div class="ai-advisor-verdict-lbl">成本结构与利润率诊断</div>
                <div class="ai-advisor-verdict-txt">${escHtml(adv.cost_verdict)}</div>
              </div>
            ` : ""}
          </div>
        ` : ""}

        ${(strengths.length || risks.length) ? `
          <div class="ai-advisor-sw-grid">
            ${strengths.length ? `
              <div class="ai-advisor-sw-col is-good">
                <div class="ai-advisor-sw-title">经营亮点</div>
                <ul>${strengths.map(x => `<li>${escHtml(x)}</li>`).join("")}</ul>
              </div>
            ` : ""}
            ${risks.length ? `
              <div class="ai-advisor-sw-col is-risk">
                <div class="ai-advisor-sw-title">核心风险与短板</div>
                <ul>${risks.map(x => `<li>${escHtml(x)}</li>`).join("")}</ul>
              </div>
            ` : ""}
          </div>
        ` : ""}

        ${actions.length ? `
          <div class="ai-advisor-actions-wrap">
            <div class="ai-advisor-actions-title">优先落地优化动作（按收益排序）</div>
            <div class="ai-advisor-actions-list">
              ${actions.map((a, idx) => `
                <div class="ai-advisor-action-item">
                  <div class="ai-advisor-action-head">
                    <span class="ai-advisor-prio ${prioCls[a.priority] || "is-med"}">${prioLabel[a.priority] || "中优先"}</span>
                    <span class="ai-advisor-cat">${escHtml(a.category || "经营优化")}</span>
                    <strong class="ai-advisor-action-name">${idx + 1}. ${escHtml(a.title || "")}</strong>
                  </div>
                  ${a.detail ? `<div class="ai-advisor-action-detail">${escHtml(a.detail)}</div>` : ""}
                  ${a.expected_impact ? `<div class="ai-advisor-action-impact">预期收益：${escHtml(a.expected_impact)}</div>` : ""}
                </div>
              `).join("")}
            </div>
          </div>
        ` : ""}
      </div>
    `;
  }

  return `
    <div class="panel-card ai-advisor-card">
      <div class="ai-advisor-head">
        <div class="ai-advisor-head-left">
          <div class="ai-advisor-title-row">
            <span class="ai-advisor-title">${accIco("compass", "ui-ico")} AI 经营参谋</span>
            ${scoreBadgeHtml}
          </div>
          <div class="ai-advisor-sub">
            基于 ${escHtml(d.month_key)} 月营收利润、成本占比、人均消费与菜品销量，生成门店经营诊断与优化建议。
          </div>
        </div>
        <div class="ai-advisor-head-actions">
          ${adv ? `
            <button type="button" class="btn btn-gray btn-sm" onclick="toggleAiBusinessAdvisorCollapse()">
              ${accIco(financeAiAdvisorCollapsed ? "chevronDown" : "chevronUp", "ui-ico sm")}
              <span>${financeAiAdvisorCollapsed ? "展开建议" : "收起"}</span>
            </button>
          ` : ""}
          <button type="button" class="ai-advisor-run-btn" onclick="runAiBusinessAdvisor(true)" ${isLoading || !hasAnyData ? "disabled" : ""}>
            ${accIco("sparkles", "ui-ico sm")}
            <span>${isLoading ? "旗舰模型分析中..." : (adv ? "重新生成经营建议" : "点击生成 AI 经营建议")}</span>
          </button>
        </div>
      </div>
      ${bodyHtml}
    </div>
  `;
}

function formatPerCapitaRange(low, high, mid, withUnit = true) {
  const l = Math.round(Number(low || 0));
  const h = Math.round(Number(high || 0));
  const m = Math.round(Number(mid || 0));
  const suffix = withUnit ? " ₽/人" : " ₽";
  if (l > 0 && h > 0 && h > l) {
    return `${l.toLocaleString()} ~ ${h.toLocaleString()}${suffix}`;
  }
  const single = m || l || h;
  return single > 0 ? `${single.toLocaleString()}${suffix}` : "-";
}

function formatDinersRange(minVal, maxVal, midVal) {
  const lo = Math.round(Number(minVal || 0));
  const hi = Math.round(Number(maxVal || 0));
  const mid = Math.round(Number(midVal || 0));
  if (lo > 0 && hi > 0 && hi > lo) return `${lo}~${hi}`;
  const single = mid || hi || lo;
  return single > 0 ? `${single}` : "0";
}

function getPerCapitaCoverageMeta(d) {
  const s = (d && d.summary) || {};
  const aov = (d && d.aov_analysis) || {};
  const totalOrders = Number(aov.total_orders ?? s.system_orders ?? 0);
  const recOrders = Number(aov.recorded_diners_orders ?? s.recorded_diners_orders ?? 0);
  const recDiners = Number(aov.recorded_diners_total ?? s.recorded_diners_total ?? 0);
  const recAddons = Number(aov.recorded_diners_addon_orders ?? s.recorded_diners_addon_orders ?? 0);
  const recGmv = Number(aov.recorded_diners_gmv ?? s.recorded_diners_gmv ?? 0);
  const recPcRaw = Number(aov.recorded_diners_per_capita ?? s.recorded_diners_per_capita ?? 0);
  const recPerCapita = recPcRaw > 0
    ? Math.round(recPcRaw)
    : (recDiners > 0 && recGmv > 0 ? Math.round(recGmv / recDiners) : 0);
  const coveragePct = totalOrders > 0 && recOrders > 0
    ? Math.min(100, Math.round((recOrders / totalOrders) * 100))
    : 0;
  const isFull = totalOrders > 0 && recOrders >= totalOrders;
  const isPartial = recOrders > 0 && !isFull;
  return {
    totalOrders,
    recOrders,
    recDiners,
    recAddons,
    recGmv,
    recPerCapita,
    coveragePct,
    isFull,
    isPartial,
    hasRecorded: recOrders > 0
  };
}

function getAiPerCapitaCacheKey(d) {
  if (!d || typeof d !== "object") return "";
  const s = d.summary || {};
  const incTest = isAccTestModeOn() ? 1 : 0;
  const ord = Number(s.system_orders || 0);
  const gmv = Math.round(Number(s.system_gmv_revenue ?? s.system_revenue ?? 0));
  const recOrd = Number(s.recorded_diners_orders ?? d.aov_analysis?.recorded_diners_orders ?? 0);
  const recDiners = Number(s.recorded_diners_total ?? d.aov_analysis?.recorded_diners_total ?? 0);
  return `${d.month_key || ""}|${ord}|${gmv}|${recOrd}|${recDiners}|${incTest}`;
}

function getSavedAiPerCapitaResult(d) {
  const key = getAiPerCapitaCacheKey(d);
  if (!key) return null;
  if (financeAiPerCapitaCache.has(key)) return financeAiPerCapitaCache.get(key);
  try {
    const raw = localStorage.getItem(AI_PER_CAPITA_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw);
    if (map && typeof map === "object" && map[key]) {
      financeAiPerCapitaCache.set(key, map[key]);
      return map[key];
    }
  } catch (e) {
    console.warn("读取 AI 人均精算缓存失败:", e);
  }
  return null;
}

function saveAiPerCapitaResult(key, payload) {
  if (!key || !payload) return;
  financeAiPerCapitaCache.set(key, payload);
  try {
    let map = {};
    const raw = localStorage.getItem(AI_PER_CAPITA_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") map = parsed;
    }
    map[key] = payload;
    const keys = Object.keys(map);
    if (keys.length > 12) {
      keys.sort((a, b) => Number(map[a]?.saved_at || 0) - Number(map[b]?.saved_at || 0));
      keys.slice(0, keys.length - 12).forEach(k => { delete map[k]; });
    }
    localStorage.setItem(AI_PER_CAPITA_STORAGE_KEY, JSON.stringify(map));
  } catch (e) {
    console.warn("保存 AI 人均精算缓存失败:", e);
  }
}

async function runAiModelPerCapitaAudit(forceRefresh = false) {
  if (typeof requirePerm === "function" && !requirePerm("accounting_view_profit")) return;
  if (!latestFinanceSummary) {
    alert("请先加载经营利润总表数据");
    return;
  }
  const d = latestFinanceSummary;
  const s = d.summary || {};
  const cacheKey = getAiPerCapitaCacheKey(d);
  if (!forceRefresh && getSavedAiPerCapitaResult(d)) {
    renderFinanceProfitSummary();
    return;
  }
  if (financeAiPerCapitaLoadingKey === cacheKey) return;
  financeAiPerCapitaLoadingKey = cacheKey;
  financeAiPerCapitaErrorMap.delete(cacheKey);
  renderFinanceProfitSummary();

  try {
    const res = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/parse-accounting`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "estimate_per_capita",
        month_key: d.month_key,
        start_date: d.start_date,
        end_date: d.end_date,
        include_test: isAccTestModeOn(),
        rule_baseline: {
          total_orders: Number(s.system_orders || 0),
          gmv_rub: Number(s.system_gmv_revenue ?? s.system_revenue ?? 0),
          avg_order_value: Number(s.avg_order_value || 0),
          ai_per_capita: Number(s.ai_per_capita || 0),
          ai_per_capita_low: Number(s.ai_per_capita_low || 0),
          ai_per_capita_high: Number(s.ai_per_capita_high || 0),
          est_diners_min: Number(s.est_diners_min || 0),
          est_diners_max: Number(s.est_diners_max || 0),
          addon_orders: Number(s.addon_orders || 0),
          merged_orders: Number(s.merged_orders || 0)
        }
      })
    });
    const out = await res.json().catch(() => null);
    if (!res.ok || !out || out.ok === false || !out.analysis) {
      const errMsg = (out && (out.error || out.message)) || `AI 精算调用失败（HTTP ${res.status}）`;
      throw new Error(errMsg);
    }
    saveAiPerCapitaResult(cacheKey, {
      ...out,
      saved_at: Date.now()
    });
  } catch (e) {
    const msg = (e && e.message) || "AI 服务请求失败，请检查「门店与系统 → 系统与 AI」配置或稍后重试";
    console.warn("AI 人均精算失败:", e);
    financeAiPerCapitaErrorMap.set(cacheKey, msg);
  } finally {
    if (financeAiPerCapitaLoadingKey === cacheKey) {
      financeAiPerCapitaLoadingKey = "";
    }
    renderFinanceProfitSummary();
  }
}

function renderAovAnalysisCard(d) {
  const s = d.summary || {};
  const aov = d.aov_analysis || {};
  const hasPerCapita = !d._needs_v53_per_capita && s.ai_per_capita !== null && s.ai_per_capita !== undefined;
  const aiPerCapita = hasPerCapita ? Number(aov.ai_per_capita ?? s.ai_per_capita ?? 0) : null;
  const aiPerCapitaLow = hasPerCapita ? Number(aov.ai_per_capita_low ?? s.ai_per_capita_low ?? aiPerCapita ?? 0) : 0;
  const aiPerCapitaHigh = hasPerCapita ? Number(aov.ai_per_capita_high ?? s.ai_per_capita_high ?? aiPerCapita ?? 0) : 0;
  const prevPerCapita = hasPerCapita ? Number(aov.prev_month_per_capita ?? s.prev_month_per_capita ?? 0) : 0;
  const pcMom = hasPerCapita
    ? (aov.per_capita_mom_pct !== undefined && aov.per_capita_mom_pct !== null
      ? Number(aov.per_capita_mom_pct)
      : (prevPerCapita > 0 ? Number((((aiPerCapita - prevPerCapita) / prevPerCapita) * 100).toFixed(1)) : null))
    : null;
  const estDiners = hasPerCapita ? Number(aov.est_diners ?? s.est_diners ?? 0) : 0;
  const estDinersMin = hasPerCapita ? Number(aov.est_diners_min ?? s.est_diners_min ?? estDiners) : 0;
  const estDinersMax = hasPerCapita ? Number(aov.est_diners_max ?? s.est_diners_max ?? estDiners) : 0;
  const addonOrders = hasPerCapita ? Number(aov.addon_orders ?? s.addon_orders ?? 0) : 0;
  const addonOrdersPct = hasPerCapita ? Number(aov.addon_orders_pct ?? s.addon_orders_pct ?? 0) : 0;
  const mergedOrders = hasPerCapita ? Number(aov.merged_orders ?? s.merged_orders ?? 0) : 0;
  const cov = getPerCapitaCoverageMeta(d);
  const recordedDinersOrders = hasPerCapita ? cov.recOrders : 0;
  const avgDinersPerOrder = hasPerCapita ? Number(aov.avg_diners_per_order ?? s.avg_diners_per_order ?? 0) : 0;
  const multiDinerOrders = hasPerCapita ? Number(aov.multi_diner_orders || 0) : 0;
  const multiDinerPct = hasPerCapita ? Number(aov.multi_diner_pct || 0) : 0;

  const avgTicket = Number(aov.avg_ticket ?? s.avg_order_value ?? 0);
  const prevTicket = Number(aov.prev_month_avg_ticket ?? s.prev_month_aov ?? 0);
  const mom = aov.mom_change_pct !== undefined && aov.mom_change_pct !== null
    ? Number(aov.mom_change_pct)
    : (prevTicket > 0 ? Number((((avgTicket - prevTicket) / prevTicket) * 100).toFixed(1)) : null);
  const sampleOrders = Number(aov.sample_orders || 0);
  const totalOrders = Number(aov.total_orders ?? s.system_orders ?? 0);
  const byMode = Array.isArray(aov.by_mode) ? aov.by_mode : [];
  const bands = Array.isArray(aov.price_bands) ? aov.price_bands : [];

  const cacheKey = getAiPerCapitaCacheKey(d);
  const llmSaved = getSavedAiPerCapitaResult(d);
  const isLlmLoading = financeAiPerCapitaLoadingKey === cacheKey;
  const llmErr = financeAiPerCapitaErrorMap.get(cacheKey) || "";

  const pcMomBadge = hasPerCapita
    ? (pcMom === null
      ? `<span style="font-size:11.5px;color:#64748b;">人均上月暂无对比</span>`
      : `<span class="ratio-chip ${pcMom >= 0 ? "good" : "high"}">人均 ${pcMom >= 0 ? "↑ +" : "↓ "}${pcMom}% (上月 ${fmtRub(prevPerCapita)})</span>`)
    : "";

  const momBadge = mom === null
    ? `<span style="font-size:11.5px;color:#94a3b8;">客单上月暂无对比</span>`
    : `<span class="ratio-chip ${mom >= 0 ? "good" : "high"}">客单 ${mom >= 0 ? "↑ +" : "↓ "}${mom}% (上月 ${fmtRub(prevTicket)})</span>`;

  const llmBtnHtml = totalOrders > 0 ? `
    <button type="button" class="ai-percapita-btn" onclick="runAiModelPerCapitaAudit(true)" ${isLlmLoading ? "disabled" : ""}>
      ${accIco("sparkles", "ui-ico sm")}
      <span>${isLlmLoading ? "AI 大模型精算中..." : (llmSaved ? "重新 AI 大模型精算" : "调用 AI 大模型精算")}</span>
    </button>
  ` : "";

  let llmBoxHtml = "";
  if (llmErr) {
    llmBoxHtml = `<div class="ai-llm-audit-err">${accIco("alert", "ui-ico sm")} AI 大模型精算失败：${escHtml(llmErr)}</div>`;
  } else if (llmSaved && llmSaved.analysis) {
    const an = llmSaved.analysis;
    const confLabelMap = { high: "高置信度", medium: "中置信度", low: "参考区间" };
    const confClsMap = { high: "good", medium: "warn", low: "high" };
    const confKey = an.confidence || "medium";
    const secStr = llmSaved.timing_ms?.total ? ` · ${(Number(llmSaved.timing_ms.total) / 1000).toFixed(1)}s` : "";
    const insightsList = Array.isArray(an.insights) && an.insights.length
      ? `<ul class="ai-llm-audit-list">${an.insights.map(line => `<li>${escHtml(line)}</li>`).join("")}</ul>`
      : "";
    const det = llmSaved.detected_stats || {};
    const detChips = [];
    if (Number(det.pure_rice_orders || 0) > 0) detChips.push(`纯米饭单 ${Number(det.pure_rice_orders)} 笔`);
    if (Number(det.pure_drink_side_orders || 0) > 0) detChips.push(`纯饮品/配菜单 ${Number(det.pure_drink_side_orders)} 笔`);
    if (Number(det.tiny_snack_orders || 0) > 0) detChips.push(`低价单点小菜 ${Number(det.tiny_snack_orders)} 笔`);
    if (Number(det.followup_pairs || 0) > 0) detChips.push(`同餐次续单 ${Number(det.followup_pairs)} 次`);
    const structParts = [];
    if (an.solo_ratio_pct !== null && an.solo_ratio_pct !== undefined) structParts.push(`单人餐约 ${an.solo_ratio_pct}%`);
    if (an.group_ratio_pct !== null && an.group_ratio_pct !== undefined) structParts.push(`多人合付约 ${an.group_ratio_pct}%`);
    if (an.addon_ratio_pct !== null && an.addon_ratio_pct !== undefined) structParts.push(`加单/补单约 ${an.addon_ratio_pct}% (${Number(an.addon_orders_est || 0)}笔)`);

    llmBoxHtml = `
      <div class="ai-llm-audit-box">
        <div class="ai-llm-audit-head">
          <div class="ai-llm-audit-title">
            ${accIco("sparkles", "ui-ico sm")}
            <span>AI 大模型深度精算结果</span>
            <span class="ratio-chip ${confClsMap[confKey] || "warn"}">${confLabelMap[confKey] || "中置信度"}</span>
          </div>
          <div class="ai-llm-audit-meta">
            <span>模型：${escHtml(llmSaved.provider || "AI")}${escHtml(secStr)}</span>
            <span>· 样本 ${Number(llmSaved.sample_orders || 0) > 0 ? `${Number(llmSaved.sample_orders)}/${Number(llmSaved.total_orders || totalOrders)} 单` : "已归档菜品汇总"}</span>
          </div>
        </div>
        <div class="ai-llm-audit-range-row">
          <div class="ai-llm-audit-range">${formatPerCapitaRange(an.per_capita_low, an.per_capita_high, an.per_capita_mid, true)}</div>
          <div class="ai-llm-audit-sub">
            推荐中值 <b>${fmtRub(an.per_capita_mid)}/人</b> · 推算总就餐 <b>${formatDinersRange(an.est_diners_low, an.est_diners_high, 0)} 人次</b>${structParts.length ? ` · ${structParts.join(" / ")}` : ""}
          </div>
        </div>
        <div class="ai-llm-audit-summary">${escHtml(an.summary || "")}</div>
        ${detChips.length ? `<div style="font-size:11.5px;color:#0F766E;margin-bottom:6px;">识别到的加单信号：${escHtml(detChips.join(" · "))}</div>` : ""}
        ${insightsList}
      </div>
    `;
  }

  const modeRows = byMode.length > 0
    ? byMode.map(m => {
        const mMin = Number(m.est_diners_min ?? m.est_diners ?? 0);
        const mMax = Number(m.est_diners_max ?? m.est_diners ?? 0);
        const mAddon = Number(m.addon_orders || 0);
        const mHasRange = mMax > 0 && (Number(m.per_capita_low || 0) > 0 || Number(m.per_capita || 0) > 0);
        const modePerCapita = mHasRange
          ? `<strong style="color:#0F766E;">${formatPerCapitaRange(m.per_capita_low ?? m.per_capita, m.per_capita_high ?? m.per_capita, m.per_capita, false)}</strong><div style="font-size:10.5px;color:#64748b;">约${formatDinersRange(mMin, mMax, m.est_diners)}人${mAddon > 0 ? ` · 剔${mAddon}加单` : ""}</div>`
          : `<span style="color:#94a3b8;">-</span>`;
        return `
          <tr>
            <td><strong>${escHtml(m.label)}</strong></td>
            <td>${Number(m.orders || 0)} 单 <span style="font-size:11px;color:#786452;">(${Number(m.pct_orders || 0)}%)</span></td>
            <td>${modePerCapita}</td>
            <td style="color:#C86D14;font-weight:800;">${fmtRub(m.avg_ticket)}</td>
            <td style="text-align:right;">${fmtRub(m.revenue)} <span style="font-size:11px;color:#786452;">(${Number(m.pct_revenue || 0)}%)</span></td>
          </tr>
        `;
      }).join("")
    : `<tr><td colspan="5" style="text-align:center;color:#786452;">该月暂无订单明细样本</td></tr>`;

  const bandRows = bands.length > 0 && sampleOrders > 0
    ? bands.map(b => `
        <div class="aov-band-row">
          <div class="aov-band-head">
            <span><strong>${escHtml(b.label)}</strong></span>
            <span><b>${Number(b.orders || 0)} 单</b> (${Number(b.pct_orders || 0)}%) · 贡献 ${fmtRub(b.revenue)} (${Number(b.pct_revenue || 0)}%)</span>
          </div>
          <div class="aov-band-track">
            <div class="aov-band-fill" style="width:${Math.min(100, Number(b.pct_orders || 0))}%;"></div>
          </div>
        </div>
      `).join("")
    : `<p style="font-size:12.5px;color:#786452;padding:10px 0;">该月暂无可用订单明细</p>`;

  const dinersRangeLabel = formatDinersRange(estDinersMin, estDinersMax, estDiners);
  const aovCardTitle = cov.isFull
    ? "真实人均消费 & 客单价分析"
    : (cov.isPartial ? `人均消费（POS 实录 ${cov.coveragePct}%）& 客单价分析` : "AI 推算人均消费 & 客单价分析");
  const aovPcKpiLbl = cov.isFull
    ? "POS 实录真实人均"
    : (cov.isPartial ? "综合人均消费区间" : "人均消费区间");
  const aovPcKpiSub = hasPerCapita && estDinersMax > 0
    ? (cov.isFull
      ? `<div style="font-size:11px;color:#115E59;margin-top:2px;">POS 全实录 ${cov.recDiners} 人次${cov.recAddons > 0 ? ` · 含 ${cov.recAddons} 笔加单` : ""}</div>`
      : (cov.isPartial && cov.recPerCapita > 0
        ? `<div style="font-size:11px;color:#115E59;margin-top:2px;">纯实录精准人均 <b>${fmtRub(cov.recPerCapita)}/人</b>（${cov.recDiners}人次） · 综合中值 ${fmtRub(aiPerCapita)}/人</div>`
        : `<div style="font-size:11px;color:#115E59;margin-top:2px;">中值参考 ${fmtRub(aiPerCapita)}/人</div>`))
    : "";
  const modeBoxTitle = cov.isFull
    ? "按就餐方式：实录人均 & 客单价对比"
    : (cov.isPartial ? "按就餐方式：人均消费 & 客单价对比" : "按就餐方式：AI 人均区间 & 客单价对比");
  const modePcColHdr = cov.hasRecorded ? "人均消费" : "AI 人均";

  return `
    <div class="panel-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <div>
          <h3 style="margin:0;">${accIco("receipt")} ${aovCardTitle}</h3>
          <div style="font-size:12px;color:#786452;margin-top:2px;">
            有效单数 ${totalOrders} 单${hasPerCapita && estDinersMax > 0 ? ` · 就餐 <b>${dinersRangeLabel} 人次</b>（均 <b>${avgDinersPerOrder} 人/单</b>）` : ""}${recordedDinersOrders > 0 ? ` · <span style="color:#0F766E;font-weight:700;">POS 实录 ${recordedDinersOrders}/${totalOrders} 单 (${cov.coveragePct}%${cov.recDiners > 0 ? ` · ${cov.recDiners}人次` : ""})</span>` : ""}${addonOrders > 0 ? ` · 剔除加单 <b>${addonOrders} 笔</b>` : ""}${mergedOrders > 0 ? ` · 合并续单 <b>${mergedOrders} 笔</b>` : ""}${sampleOrders > 0 && sampleOrders < totalOrders ? ` · 明细样本 ${sampleOrders} 笔` : ""}
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">${pcMomBadge}${momBadge}${llmBtnHtml}</div>
      </div>

      ${llmBoxHtml}

      <div class="analytics-kpi-grid" style="margin-bottom:10px;">
        <div class="analytics-kpi" style="border-color:#99F6E4;background:#F0FDFA;">
          <div class="analytics-kpi-lbl" style="color:#0F766E;font-weight:700;">${aovPcKpiLbl}</div>
          <div class="analytics-kpi-val" style="color:#0F766E;font-size:16.5px;">${hasPerCapita && estDinersMax > 0 ? formatPerCapitaRange(aiPerCapitaLow, aiPerCapitaHigh, aiPerCapita, true) : "-"}</div>
          ${aovPcKpiSub}
        </div>
        <div class="analytics-kpi">
          <div class="analytics-kpi-lbl">本月平均客单价</div>
          <div class="analytics-kpi-val" style="color:#C86D14;">${fmtRub(avgTicket)}</div>
        </div>
        <div class="analytics-kpi">
          <div class="analytics-kpi-lbl">识别加单 / 续单合并</div>
          <div class="analytics-kpi-val" style="font-size:15.5px;">${hasPerCapita ? (addonOrders > 0 || mergedOrders > 0 ? `加单 ${addonOrders} · 合并 ${mergedOrders}` : "暂无加单") : "-"}</div>
          ${hasPerCapita && addonOrders > 0 ? `<div style="font-size:11px;color:#786452;margin-top:2px;">加单占总单量 ${addonOrdersPct}%（不重复计人）</div>` : ""}
        </div>
        <div class="analytics-kpi">
          <div class="analytics-kpi-lbl">多人合付占比 / 中位数</div>
          <div class="analytics-kpi-val" style="font-size:15px;">${sampleOrders > 0 ? `${hasPerCapita ? `${multiDinerPct}% · ` : ""}${fmtRub(aov.median_ticket)}` : "-"}</div>
          ${sampleOrders > 0 ? `<div style="font-size:11px;color:#786452;margin-top:2px;">多人 ${multiDinerOrders} 餐次 · 最高 ${fmtRub(aov.max_ticket)}</div>` : ""}
        </div>
      </div>

      <div class="aov-two-col">
        <div class="aov-mini-box">
          <div style="font-size:13px;font-weight:800;color:#2C1E14;margin-bottom:8px;">${modeBoxTitle}</div>
          <div style="overflow-x:auto;">
            <table class="stats-table finance-compact-table" style="box-shadow:none;">
              <thead>
                <tr>
                  <th>方式</th>
                  <th>单量</th>
                  <th>${modePcColHdr}</th>
                  <th>客单价</th>
                  <th style="text-align:right;">营业额</th>
                </tr>
              </thead>
              <tbody>${modeRows}</tbody>
            </table>
          </div>
        </div>
        <div class="aov-mini-box">
          <div style="font-size:13px;font-weight:800;color:#2C1E14;margin-bottom:10px;">消费金额区间分布（价格带结构）</div>
          ${bandRows}
        </div>
      </div>
    </div>
  `;
}

function renderFinanceWeekdayCard(d) {
  let stats = Array.isArray(d.weekday_stats) ? d.weekday_stats : [];
  let rangeDesc = `${escHtml(d.month_key)} 月（${escHtml(d.start_date)} ~ ${escHtml(d.end_date)}）`;
  let avgDailyVal = Number(d.summary?.avg_daily_revenue || 0);
  let avgDailyOrdersVal = Number(d.summary?.avg_daily_orders || 0);
  let daysCnt = Number(d.summary?.active_days || 0);

  if (financeWeekdayRange !== "month") {
    const cached = financeCrossMonthWeekdayCache.get(Number(financeWeekdayRange));
    if (cached && cached.ok) {
      stats = Array.isArray(cached.weekday_stats) ? cached.weekday_stats : [];
      const cs = cached.summary || {};
      avgDailyVal = Number(cs.avg_daily_revenue || 0);
      daysCnt = Number(cs.closed_days || 0);
      avgDailyOrdersVal = daysCnt > 0 ? Number((Number(cs.total_orders || 0) / daysCnt).toFixed(1)) : 0;
      rangeDesc = `${escHtml(cs.start_date || "-")} ~ ${escHtml(cs.end_date || "-")}（共 ${daysCnt} 个已关账日）`;
    } else {
      rangeDesc = "正在加载跨月日均统计...";
    }
  }

  const chartHtml = typeof renderWeekdayBarChart === "function"
    ? renderWeekdayBarChart(stats)
    : `<p style="color:#786452;font-size:13px;">图表组件未加载</p>`;

  return `
    <div class="panel-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
        <div>
          <h3 style="margin:0;">${accIco("calendar")} 日均营业额 & 周一 ~ 周日对比</h3>
          <div style="font-size:12px;color:#786452;margin-top:2px;">
            周期：${rangeDesc} · 整体日均 <b style="color:#C86D14;">${fmtRub(avgDailyVal)}</b> · 日均 <b>${avgDailyOrdersVal} 单</b>
          </div>
        </div>
        <div class="filter-pills" style="margin-bottom:0;">
          <button type="button" class="pill-btn ${financeWeekdayRange === "month" ? "active" : ""}" onclick="setFinanceWeekdayRange('month')">当前所选月</button>
          <button type="button" class="pill-btn ${financeWeekdayRange === "30" ? "active" : ""}" onclick="setFinanceWeekdayRange('30')">近 30 天</button>
          <button type="button" class="pill-btn ${financeWeekdayRange === "90" ? "active" : ""}" onclick="setFinanceWeekdayRange('90')">近 90 天</button>
          <button type="button" class="pill-btn ${financeWeekdayRange === "0" ? "active" : ""}" onclick="setFinanceWeekdayRange('0')">全部历史</button>
        </div>
      </div>
      ${chartHtml}
    </div>
  `;
}

function formatCompactAxisNum(val) {
  const n = Number(val || 0);
  if (Math.abs(n) >= 10000) {
    return `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1).replace(/\.0$/, "")}k`;
  }
  return String(Math.round(n));
}

function renderDailyProfitChart(dailySeries) {
  const list = Array.isArray(dailySeries) ? dailySeries : [];
  if (!list.length) return `<p style="color:#786452;font-size:13px;">暂无逐日趋势数据</p>`;
  const isCompactMobile = typeof window !== "undefined" && window.innerWidth <= 640;
  const maxVal = Math.max(100, ...list.map(d => Math.max(Number(d.total_income || 0), Number(d.expense || 0))));
  const W = isCompactMobile ? 340 : 680;
  const H = isCompactMobile ? 196 : 220;
  const padL = isCompactMobile ? 38 : 52;
  const padR = isCompactMobile ? 8 : 14;
  const padT = isCompactMobile ? 16 : 20;
  const padB = isCompactMobile ? 28 : 34;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const step = chartW / list.length;
  const barGap = isCompactMobile ? 0.5 : 1;
  const barW = Math.max(isCompactMobile ? 2 : 3, Math.min(isCompactMobile ? 8 : 12, step * 0.36));

  let grid = "";
  [0, 0.25, 0.5, 0.75, 1].forEach(r => {
    const y = (padT + chartH * (1 - r)).toFixed(1);
    const axisLbl = isCompactMobile ? formatCompactAxisNum(maxVal * r) : String(Math.round(maxVal * r));
    grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#F3EAE0" stroke-width="1"/>`;
    grid += `<text x="${padL - 5}" y="${Number(y) + 3.5}" text-anchor="end" font-size="${isCompactMobile ? 9.5 : 10}" fill="#9A8470">${axisLbl}</text>`;
  });

  let bars = "";
  list.forEach((d, i) => {
    const cx = padL + step * (i + 0.5);
    const inc = Number(d.total_income || 0);
    const exp = Number(d.expense || 0);
    const ord = Number(d.order_count || 0);
    const aov = Number(d.avg_ticket || 0);
    const perCapita = Number(d.ai_per_capita || 0);
    const perCapitaLow = Number(d.ai_per_capita_low || perCapita);
    const perCapitaHigh = Number(d.ai_per_capita_high || perCapita);
    const diners = Number(d.est_diners || 0);
    const dinersMin = Number(d.est_diners_min ?? diners);
    const dinersMax = Number(d.est_diners_max ?? diners);
    const dbgTxt = d.has_debug ? " [含调试]" : "";
    const pcTxt = (perCapita > 0 || perCapitaHigh > 0)
      ? `, AI人均 ${formatPerCapitaRange(perCapitaLow, perCapitaHigh, perCapita, false)} (约${formatDinersRange(dinersMin, dinersMax, diners)}人)`
      : "";
    const incH = inc > 0 ? Math.max(2, (inc / maxVal) * chartH) : 0;
    const expH = exp > 0 ? Math.max(2, (exp / maxVal) * chartH) : 0;
    bars += `<rect x="${(cx - barW - barGap).toFixed(1)}" y="${(padT + chartH - incH).toFixed(1)}" width="${barW.toFixed(1)}" height="${incH.toFixed(1)}" rx="2" fill="#16A34A"><title>${d.date}${dbgTxt} 收入: ${fmtRub(inc)} (${ord}单, 客单价 ${fmtRub(aov)}${pcTxt})</title></rect>`;
    bars += `<rect x="${(cx + barGap).toFixed(1)}" y="${(padT + chartH - expH).toFixed(1)}" width="${barW.toFixed(1)}" height="${expH.toFixed(1)}" rx="2" fill="#DC2626"><title>${d.date}${dbgTxt} 支出: ${fmtRub(exp)} · 净利: ${fmtRub(inc - exp)}</title></rect>`;
    const dayNum = Number(String(d.date).slice(-2));
    const showTick = isCompactMobile
      ? (list.length <= 10 || dayNum === 1 || dayNum % 6 === 0 || (i === list.length - 1 && dayNum % 6 >= 3))
      : (list.length <= 16 || dayNum === 1 || dayNum % 5 === 0 || i === list.length - 1);
    if (showTick) {
      bars += `<text x="${cx.toFixed(1)}" y="${padT + chartH + (isCompactMobile ? 15 : 16)}" text-anchor="middle" font-size="${isCompactMobile ? 9.5 : 10}" fill="#5C432D">${dayNum}日</text>`;
    }
  });

  return `
    <div style="display:flex;gap:14px;font-size:12px;margin-bottom:6px;flex-wrap:wrap;">
      <span><span class="pie-dot" style="background:#16A34A;"></span> 当日总收入 (₽)</span>
      <span><span class="pie-dot" style="background:#DC2626;"></span> 当日总支出 (₽)</span>
    </div>
    <div class="chart-svg-wrap">
      <svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${isCompactMobile ? "100%" : "680px"};height:auto;display:block;margin:0 auto;">
        ${grid}${bars}
      </svg>
    </div>
  `;
}

function renderFinanceProfitSummary() {
  const bodyEl = document.getElementById("financeProfitBody");
  if (!bodyEl || !latestFinanceSummary) return;
  const d = latestFinanceSummary;
  const s = d.summary || {};
  const dbg = d.debug_meta || {};
  const includeTest = isAccTestModeOn();
  const canRate = typeof hasPerm === "function" ? hasPerm("accounting_manage_rates") : true;
  const net = Number(s.net_profit_rub || 0);
  const netColor = net >= 0 ? "#15803D" : "#B91C1C";
  const marginPct = Number(s.profit_margin_pct || 0);
  const expRatioPct = Number(s.expense_ratio_pct || 0);
  const foodRatioPct = Number(s.food_cost_ratio_pct || 0);
  const hasCustomRate = financeMonthlyRates.has(d.month_key);

  const dbgOrdersCnt = Number(dbg.debug_orders_count || 0);
  const dbgOrdersRev = Number(dbg.debug_orders_revenue || 0);
  const dbgExpCnt = Number(dbg.debug_expense_count || 0);
  const dbgExpRub = Number(dbg.debug_expense_rub || 0);
  const dbgIncCnt = Number(dbg.debug_income_count || 0);
  const dbgIncRub = Number(dbg.debug_income_rub || 0);

  const legacyWarnHtml = "";

  const hasPerCapita = !d._needs_v53_per_capita && s.ai_per_capita !== null && s.ai_per_capita !== undefined;
  const aiPerCapitaVal = hasPerCapita ? Number(s.ai_per_capita || 0) : 0;
  const aiPerCapitaLowVal = hasPerCapita ? Number(s.ai_per_capita_low ?? aiPerCapitaVal) : 0;
  const aiPerCapitaHighVal = hasPerCapita ? Number(s.ai_per_capita_high ?? aiPerCapitaVal) : 0;
  const estDinersVal = hasPerCapita ? Number(s.est_diners || 0) : 0;
  const estDinersMinVal = hasPerCapita ? Number(s.est_diners_min ?? estDinersVal) : 0;
  const estDinersMaxVal = hasPerCapita ? Number(s.est_diners_max ?? estDinersVal) : 0;
  const addonOrdersVal = hasPerCapita ? Number(s.addon_orders || 0) : 0;
  const mergedOrdersVal = hasPerCapita ? Number(s.merged_orders || 0) : 0;
  const topCov = getPerCapitaCoverageMeta(d);
  const recordedDinersVal = hasPerCapita ? topCov.recOrders : 0;
  const prevPerCapitaVal = hasPerCapita ? Number(s.prev_month_per_capita || 0) : 0;
  const llmSavedTop = getSavedAiPerCapitaResult(d);
  const llmAnTop = llmSavedTop && llmSavedTop.analysis ? llmSavedTop.analysis : null;

  const topPcLabelText = topCov.isFull
    ? "真实人均消费"
    : (topCov.isPartial ? `人均消费（POS 实录 ${topCov.coveragePct}%）` : "AI 推算人均消费");
  const topPcChipClass = llmAnTop
    ? "ai-percapita-chip is-llm"
    : (topCov.hasRecorded ? "ai-percapita-chip is-recorded" : "ai-percapita-chip");
  const topPcChipText = llmAnTop
    ? "大模型精算"
    : (topCov.isFull ? "POS 全实录" : (topCov.isPartial ? "实录+推算" : "区间推算"));
  const topPcValText = llmAnTop
    ? formatPerCapitaRange(llmAnTop.per_capita_low, llmAnTop.per_capita_high, llmAnTop.per_capita_mid, true)
    : (hasPerCapita && estDinersMaxVal > 0 ? formatPerCapitaRange(aiPerCapitaLowVal, aiPerCapitaHighVal, aiPerCapitaVal, true) : "-");
  const topPcSubHtml = llmAnTop
    ? `大模型推荐 <b>${fmtRub(llmAnTop.per_capita_mid)}/人</b> · 约 ${formatDinersRange(llmAnTop.est_diners_low, llmAnTop.est_diners_high, 0)} 人次${topCov.hasRecorded ? ` · POS 实录 ${topCov.recOrders} 单${topCov.recPerCapita > 0 ? `（精准 ${fmtRub(topCov.recPerCapita)}/人）` : ""}` : ""} · 剔除约 ${Number(llmAnTop.addon_orders_est || 0)} 加单`
    : (hasPerCapita && estDinersMaxVal > 0
      ? (topCov.isFull
        ? `POS 实录 <b>${topCov.recDiners} 人次</b>（${topCov.recOrders} 单${topCov.recAddons > 0 ? ` · 含 ${topCov.recAddons} 加单` : ""}）${prevPerCapitaVal > 0 ? ` · 上月 ${fmtRub(prevPerCapitaVal)}` : ""}`
        : `${topCov.isPartial && topCov.recPerCapita > 0 ? `实录单精准人均 <b>${fmtRub(topCov.recPerCapita)}/人</b>（${topCov.recOrders}单/${topCov.recDiners}人） · ` : ""}综合中值 <b>${fmtRub(aiPerCapitaVal)}</b> · ${formatDinersRange(estDinersMinVal, estDinersMaxVal, estDinersVal)} 人次${topCov.isPartial && topCov.recPerCapita <= 0 ? ` · POS实录 ${recordedDinersVal} 单` : ""}${addonOrdersVal > 0 ? ` · 剔除 ${addonOrdersVal} 加单` : ""}${mergedOrdersVal > 0 ? ` · 合 ${mergedOrdersVal} 续单` : ""}${prevPerCapitaVal > 0 ? ` · 上月 ${fmtRub(prevPerCapitaVal)}` : ""}`)
      : "暂无有效订单样本");

  const debugNoticeHtml = includeTest ? `
    <div class="profit-debug-notice">
      <div>
        <span class="debug-pill-tag" style="margin-right:6px;">${accIco("flask", "ui-ico sm")} 调试模式</span>
        调试支出 <b>${dbgExpCnt} 笔 (${fmtRub(dbgExpRub)})</b> ·
        调试额外收入 <b>${dbgIncCnt} 笔 (${fmtRub(dbgIncRub)})</b> ·
        调试订单 <b>${dbgOrdersCnt} 单 (${fmtRub(dbgOrdersRev)})</b>
      </div>
    </div>
  ` : "";

  const monthHistoryList = Array.isArray(d.monthly_history) ? d.monthly_history : [];
  const monthRows = monthHistoryList.map(m => {
    const mNet = Number(m.net_profit || 0);
    const mMin = Number(m.est_diners_min ?? m.est_diners ?? 0);
    const mMax = Number(m.est_diners_max ?? m.est_diners ?? 0);
    const mAddon = Number(m.addon_orders || 0);
    const mHasPc = m.ai_per_capita !== undefined && m.ai_per_capita !== null && mMax > 0;
    const mPcCell = mHasPc
      ? `<strong style="color:#0F766E;">${formatPerCapitaRange(m.ai_per_capita_low ?? m.ai_per_capita, m.ai_per_capita_high ?? m.ai_per_capita, m.ai_per_capita, false)}</strong><div style="font-size:11px;color:#786452;">约${formatDinersRange(mMin, mMax, m.est_diners)}人${mAddon > 0 ? ` · 剔${mAddon}加单` : ""}</div>`
      : "-";
    return `
      <tr style="${m.month_key === d.month_key ? "background:#FDF3E1;font-weight:700;" : ""}">
        <td>
          <a href="javascript:void(0)" onclick="loadFinanceProfitSummary('${escHtml(m.month_key)}')" style="color:#C86D14;text-decoration:underline;">${escHtml(m.month_key)}</a>
          ${includeTest && m.has_debug ? ` <span class="debug-inline-badge">${accIco("flask", "ui-ico sm")} 调试</span>` : ""}
        </td>
        <td>1¥ = ${m.month_rate}₽ ${m.has_custom_rate ? '<span style="font-size:11px;color:#15803D;">(专属)</span>' : '<span style="font-size:11px;color:#94a3b8;">(默认)</span>'}</td>
        <td style="color:#15803D;">${fmtRub(m.total_income)}</td>
        <td>${m.avg_daily_revenue !== undefined ? fmtRub(m.avg_daily_revenue) : "-"}</td>
        <td>${mPcCell}</td>
        <td>${m.avg_order_value !== undefined ? fmtRub(m.avg_order_value) : "-"}</td>
        <td style="color:#B91C1C;">${fmtRub(m.expense)}${m.expense_archived ? ` <span class="ai-sketch-chip" style="font-size:10.5px;padding:1px 5px;background:#FFFBEB;border-color:#F59E0B;color:#92400E;">已归档</span>` : ""}<div style="font-size:11px;color:#786452;">${fmtMoney(m.exp_rub_orig)}₽ + ${fmtMoney(m.exp_cny_orig)}¥</div></td>
        <td>${m.expense_ratio_pct !== undefined ? `${Number(m.expense_ratio_pct)}%` : "-"}</td>
        <td style="color:${mNet >= 0 ? "#15803D" : "#B91C1C"};font-weight:800;">${mNet >= 0 ? "+" : ""}${fmtRub(mNet)}</td>
        <td style="color:${Number(m.margin_pct || 0) >= 0 ? "#15803D" : "#B91C1C"};font-weight:800;">${Number(m.margin_pct || 0)}%</td>
      </tr>
    `;
  }).join("");

  const monthCardsHtml = monthHistoryList.length > 0
    ? monthHistoryList.map(m => {
        const mNet = Number(m.net_profit || 0);
        const mMargin = Number(m.margin_pct || 0);
        const isCurrent = m.month_key === d.month_key;
        const mNetColor = mNet >= 0 ? "#15803D" : "#B91C1C";
        const mMarginColor = mMargin >= 0 ? "#15803D" : "#B91C1C";
        const mMin = Number(m.est_diners_min ?? m.est_diners ?? 0);
        const mMax = Number(m.est_diners_max ?? m.est_diners ?? 0);
        const mAddon = Number(m.addon_orders || 0);
        const mHasPc = m.ai_per_capita !== undefined && m.ai_per_capita !== null && mMax > 0;
        return `
          <div class="monthly-compare-card${isCurrent ? " is-current" : ""}">
            <div class="monthly-compare-head">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;">
                <a href="javascript:void(0)" class="monthly-compare-month" onclick="loadFinanceProfitSummary('${escHtml(m.month_key)}')">${escHtml(m.month_key)} ›</a>
                ${isCurrent ? `<span class="tag" style="font-size:10.5px;padding:1px 6px;">当前查看</span>` : ""}
                ${includeTest && m.has_debug ? `<span class="debug-inline-badge">${accIco("flask", "ui-ico sm")} 调试</span>` : ""}
                ${m.expense_archived ? `<span class="ai-sketch-chip" style="font-size:10px;padding:1px 5px;background:#FFFBEB;border-color:#F59E0B;color:#92400E;">已归档</span>` : ""}
              </div>
              <div class="monthly-compare-net">
                <div style="font-size:14px;font-weight:800;color:${mNetColor};">${mNet >= 0 ? "+" : ""}${fmtRub(mNet)}</div>
                <div style="font-size:11px;font-weight:700;color:${mMarginColor};">利润率 ${mMargin}%</div>
              </div>
            </div>
            <div class="monthly-compare-grid">
              <div class="monthly-compare-item">
                <div class="monthly-compare-lbl">总营业额</div>
                <div class="monthly-compare-val" style="color:#15803D;">${fmtRub(m.total_income)}</div>
              </div>
              <div class="monthly-compare-item">
                <div class="monthly-compare-lbl">总支出</div>
                <div class="monthly-compare-val" style="color:#B91C1C;">${fmtRub(m.expense)}</div>
                <div class="monthly-compare-sub">${fmtMoney(m.exp_rub_orig)}₽ + ${fmtMoney(m.exp_cny_orig)}¥</div>
              </div>
              <div class="monthly-compare-item">
                <div class="monthly-compare-lbl">AI 推算人均</div>
                <div class="monthly-compare-val" style="color:#0F766E;font-size:13px;">${mHasPc ? formatPerCapitaRange(m.ai_per_capita_low ?? m.ai_per_capita, m.ai_per_capita_high ?? m.ai_per_capita, m.ai_per_capita, true) : "-"}</div>
                ${mHasPc ? `<div class="monthly-compare-sub">约 ${formatDinersRange(mMin, mMax, m.est_diners)} 人次${mAddon > 0 ? ` · 剔${mAddon}加单` : ""}</div>` : ""}
              </div>
              <div class="monthly-compare-item">
                <div class="monthly-compare-lbl">平均客单价</div>
                <div class="monthly-compare-val">${m.avg_order_value !== undefined ? fmtRub(m.avg_order_value) : "-"}</div>
                <div class="monthly-compare-sub">${Number(m.order_count || 0)} 单</div>
              </div>
              <div class="monthly-compare-item">
                <div class="monthly-compare-lbl">日均营业额</div>
                <div class="monthly-compare-val">${m.avg_daily_revenue !== undefined ? fmtRub(m.avg_daily_revenue) : "-"}</div>
              </div>
              <div class="monthly-compare-item">
                <div class="monthly-compare-lbl">支出/营收 · 汇率</div>
                <div class="monthly-compare-val">${m.expense_ratio_pct !== undefined ? `${Number(m.expense_ratio_pct)}%` : "-"}</div>
                <div class="monthly-compare-sub">1¥=${m.month_rate}₽ (${m.has_custom_rate ? "专属" : "默认"})</div>
              </div>
            </div>
          </div>
        `;
      }).join("")
    : `<p style="color:#786452;font-size:13px;padding:6px 0;">暂无近 6 个月汇总数据</p>`;

  bodyEl.innerHTML = `
    ${legacyWarnHtml}
    ${debugNoticeHtml}

    <!-- 0. 经营利润总表最上方：AI 经营参谋（手动点击，调用最强旗舰模型） -->
    ${renderBusinessAdvisorTopCard(d)}

    <!-- 1. 核心经营 7 维 KPI（手机端首卡通栏 + 下方 3 组两列对称） -->
    <div class="profit-kpi-grid">
      <div class="profit-kpi-card kpi-span-mobile" style="border-left-color:#C86D14;">
        <div class="analytics-kpi-lbl">本月总营业额（卢布口径） ${includeTest && (dbgOrdersRev > 0 || dbgIncRub > 0) ? `<span class="debug-inline-badge">${accIco("flask", "ui-ico sm")} 含调试</span>` : ""}</div>
        <div class="analytics-kpi-val" style="color:#C86D14;">${fmtRub(s.total_income_rub)}</div>
        <div class="profit-kpi-sub">系统订单 ${fmtRub(s.system_revenue)} (${s.system_orders || 0}单) + 账本收入 ${fmtRub(s.extra_income_rub)}</div>
      </div>

      <div class="profit-kpi-card" style="border-left-color:#0F766E;background:#F9FEFD;">
        <div class="analytics-kpi-lbl">${topPcLabelText} <span class="${topPcChipClass}">${accIco("sparkles", "ui-ico sm")} ${topPcChipText}</span></div>
        <div class="analytics-kpi-val" style="color:#0F766E;font-size:17px;">${topPcValText}</div>
        <div class="profit-kpi-sub">${topPcSubHtml}</div>
      </div>

      <div class="profit-kpi-card" style="border-left-color:#8B5CF6;">
        <div class="analytics-kpi-lbl">平均客单价（AOV）</div>
        <div class="analytics-kpi-val" style="color:#6D28D9;">${fmtRub(s.avg_order_value)}</div>
        <div class="profit-kpi-sub">系统单量 ${s.system_orders || 0} 单${s.prev_month_aov > 0 ? ` · 上月 ${fmtRub(s.prev_month_aov)}` : ""}</div>
      </div>

      <div class="profit-kpi-card" style="border-left-color:#0EA5E9;">
        <div class="analytics-kpi-lbl">日均营业额（按有效营业日）</div>
        <div class="analytics-kpi-val" style="color:#0369A1;">${fmtRub(s.avg_daily_revenue)}</div>
        <div class="profit-kpi-sub">有效营业 <b>${s.active_days || 0}</b> 天${s.elapsed_days ? `（当月已过 ${s.elapsed_days} 天）` : ""} · 日均 <b>${Number(s.avg_daily_orders || 0)} 单</b></div>
      </div>

      <div class="profit-kpi-card" style="border-left-color:#B91C1C;">
        <div class="analytics-kpi-lbl">本月总支出（卢布口径） ${d.expense_archived ? `<span class="ai-sketch-chip" style="font-size:10.5px;padding:1px 6px;background:#FFFBEB;border-color:#F59E0B;color:#92400E;">已归档·分类汇总</span>` : ""} ${includeTest && dbgExpRub > 0 ? `<span class="debug-inline-badge">${accIco("flask", "ui-ico sm")} 含调试</span>` : ""}</div>
        <div class="analytics-kpi-val" style="color:#B91C1C;">${fmtRub(s.total_expense_rub)}</div>
        <div class="profit-kpi-sub">卢布 ${fmtMoney(s.expense_rub_orig)}₽ + 人民币 ${fmtMoney(s.expense_cny_orig)}¥ (×${d.month_rate})${includeTest && dbgExpRub > 0 ? ` · 含调试 ${fmtRub(dbgExpRub)}` : ""}</div>
      </div>

      <div class="profit-kpi-card" style="border-left-color:${netColor};">
        <div class="analytics-kpi-lbl">本月净利润（收入 - 支出）</div>
        <div class="analytics-kpi-val" style="color:${netColor};">${net >= 0 ? "+" : ""}${fmtRub(net)}</div>
        <div class="profit-kpi-sub">日均净利 <b style="color:${netColor};">${Number(s.avg_daily_profit || 0) >= 0 ? "+" : ""}${fmtRub(s.avg_daily_profit)}</b></div>
      </div>

      <div class="profit-kpi-card" style="border-left-color:${marginPct >= 20 ? "#15803D" : (marginPct >= 0 ? "#D97706" : "#B91C1C")};">
        <div class="analytics-kpi-lbl">经营利润率 & 费用率</div>
        <div class="analytics-kpi-val" style="color:${netColor};">${marginPct}%</div>
        <div class="profit-kpi-sub">总支出 ÷ 营业额：<b>${expRatioPct}%</b> · 食材酒水占营收：<b>${foodRatioPct}%</b></div>
      </div>
    </div>

    <!-- 2. 各项支出占营业额 & 占总支出分析 -->
    ${renderExpenseBreakdownCard(d.expense_by_category, Number(s.total_expense_rub || 0), Number(s.total_income_rub || 0), includeTest)}

    <!-- 3. 客单价深度分析 -->
    ${renderAovAnalysisCard(d)}

    <!-- 4. 日均营业额 & 周一~周日对比 -->
    ${renderFinanceWeekdayCard(d)}

    <!-- 5. 收入结构与支付渠道 -->
    ${renderCategoryBreakdownCard("收入分门别类统计与占比", d.income_by_category, Number(s.total_income_rub || 0), "pct_income", 2, false, includeTest, "trendUp")}
    ${renderCategoryBreakdownCard("支付渠道支出分布与占比", (d.channel_breakdown || []).map(c => ({ ...c, category: c.channel })), Number(s.total_expense_rub || 0), "pct", 4, true, includeTest, "card")}

    <!-- 6. 逐日与近 6 个月趋势 -->
    <div class="panel-card">
      <h3>${accIco("chartBar")} 本月每日收支对比趋势（卢布 ₽）</h3>
      ${d.expense_archived ? `<div style="font-size:12px;color:#92400E;background:#FFFBF2;border:1px solid #FDE68A;border-radius:7px;padding:6px 10px;margin-bottom:8px;">提示：该月支出明细已超过 3 个整月保留期并归档，线上仅保留分类与支付渠道汇总（无逐笔/逐日明细），逐日柱状图仅展示每日收入。</div>` : ""}
      ${renderDailyProfitChart(d.daily_series)}
    </div>

    <div class="panel-card">
      <h3>${accIco("calendar")} 近 6 个月经营汇总对比</h3>
      <div class="monthly-compare-desktop" style="overflow-x:auto;">
        <table class="stats-table">
          <thead>
            <tr>
              <th>月份</th>
              <th>当月汇率</th>
              <th>总营业额</th>
              <th>日均营业额</th>
              <th>AI 推算人均</th>
              <th>客单价</th>
              <th>总支出 (原币)</th>
              <th>支出/营收</th>
              <th>净利润</th>
              <th>利润率</th>
            </tr>
          </thead>
          <tbody>${monthRows}</tbody>
        </table>
      </div>
      <div class="monthly-compare-mobile">${monthCardsHtml}</div>
    </div>
  `;
}

if (typeof window !== "undefined" && !window.__financeProfitResizeBound) {
  window.__financeProfitResizeBound = true;
  let lastFinanceCompact = window.innerWidth <= 640;
  window.addEventListener("resize", () => {
    const nextCompact = window.innerWidth <= 640;
    if (nextCompact !== lastFinanceCompact) {
      lastFinanceCompact = nextCompact;
      if (latestFinanceSummary) renderFinanceProfitSummary();
    }
  });
}

// 图片大图预览
function openAccImagePreview(url) {
  if (!url) return;
  const modal = document.getElementById("accImagePreviewModal");
  const img = document.getElementById("accImagePreviewImg");
  if (img) img.src = url;
  if (modal) modal.style.display = "flex";
}

function closeAccImagePreview() {
  const modal = document.getElementById("accImagePreviewModal");
  if (modal) modal.style.display = "none";
}

// 一键清理调试账目
async function cleanupDebugAccountingEntries() {
  const debugIds = (accountingEntries || []).filter(r => r.is_test === true).map(r => r.id);
  if (!debugIds.length) return;
  if (!confirm(`确定要永久删除当前筛选月份的 ${debugIds.length} 笔调试账目吗？`)) return;
  try {
    const res = await authFetch(`${SUPABASE_URL}/accounting_entries?id=in.(${debugIds.join(",")})`, {
      method: "DELETE",
      headers: HEADERS
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await loadAccountingLedger();
  } catch (e) {
    alert("清理调试账目失败：" + (e.message || ""));
  }
}

// 推送入账回执（全局调试模式开启时，强制全部发往调试群，绝不发往企微正式群）
async function sendAccountingEntriesReceipt(entries) {
  const globalDebug = isAccTestModeOn();
  const groups = globalDebug
    ? [{ isTest: true, list: entries }]
    : [
        { isTest: false, list: entries.filter(x => !x.is_test) },
        { isTest: true, list: entries.filter(x => x.is_test) }
      ];
  for (const g of groups) {
    if (!g.list.length) continue;
    let expRub = 0, incRub = 0;
    const lines = g.list.slice(0, 8).map(d => {
      const rub = d.currency === "CNY" ? Number(d.original_amount || 0) * Number(d.fx_rate || 1) : Number(d.original_amount || 0);
      if (d.entry_type === "income") incRub += rub; else expRub += rub;
      const orig = d.currency === "CNY" ? ` (${fmtMoney(d.original_amount)}¥)` : "";
      return `> • [${d.entry_type === "income" ? "收入" : "支出"}] ${d.category} · ${d.title}：**${fmtRub(rub)}**${orig}`;
    });
    g.list.slice(8).forEach(d => {
      const rub = d.currency === "CNY" ? Number(d.original_amount || 0) * Number(d.fx_rate || 1) : Number(d.original_amount || 0);
      if (d.entry_type === "income") incRub += rub; else expRub += rub;
    });
    const head = g.isTest ? "🧪 **【调试模式 · 记账回执】**（仅发调试群，不发正式群）" : "✅ **【采购/收支入账回执】**";
    const md = [
      head,
      `> 本次入库 **${g.list.length} 笔**：支出 **${fmtRub(expRub)}** · 收入 **${fmtRub(incRub)}**`,
      ...lines,
      ...(g.list.length > 8 ? [`> ... 其余 ${g.list.length - 8} 笔请在后台流水查看`] : [])
    ].join("\n");

    await authFetch(`${SUPABASE_ORIGIN}/functions/v1/parse-accounting`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "push_wecom_report",
        report_type: "entries_receipt",
        is_test: g.isTest,
        markdown: md
      })
    }).catch(() => {});
  }
}

// 推送本月经营利润战报到企微群（全局调试模式开启时强制只推调试群，绝不推正式群）
async function pushFinanceReportToWecom(forceTest = false) {
  if (typeof requirePerm === "function" && !requirePerm("accounting_view_profit")) return;
  const effectiveIsTest = Boolean(forceTest) || isAccTestModeOn();
  if (!latestFinanceSummary) {
    await loadFinanceProfitSummary();
  }
  const d = latestFinanceSummary;
  if (!d || !d.summary) { alert("暂无可推送的利润数据"); return; }
  const s = d.summary;
  const topExps = (d.expense_by_category || []).slice(0, 6)
    .map(c => `> • ${c.category}：**${fmtRub(c.amount_rub)}**（占营收 **${c.pct_revenue}%** · 占支出 ${c.pct_expense}%）`);
  const head = effectiveIsTest
    ? `🧪 **【调试战报】${d.month_key} 月经营利润快报**（仅发调试群）`
    : `📊 **${d.month_key} 月门店经营利润快报（卢布口径）**`;
  const llmSavedRep = getSavedAiPerCapitaResult(d);
  const llmAnRep = llmSavedRep && llmSavedRep.analysis ? llmSavedRep.analysis : null;
  const repCov = getPerCapitaCoverageMeta(d);
  const aiPcReportPart = llmAnRep
    ? ` · 人均 **${formatPerCapitaRange(llmAnRep.per_capita_low, llmAnRep.per_capita_high, llmAnRep.per_capita_mid, true)}** (大模型精算${repCov.hasRecorded ? `·POS实录${repCov.coveragePct}%` : ""})`
    : (Number(s.ai_per_capita || 0) > 0
      ? (repCov.isFull
        ? ` · 实录人均 **${formatPerCapitaRange(s.ai_per_capita_low ?? s.ai_per_capita, s.ai_per_capita_high ?? s.ai_per_capita, s.ai_per_capita, true)}** (POS全实录${repCov.recDiners}人次)`
        : ` · ${repCov.isPartial ? "人均" : "AI人均"} **${formatPerCapitaRange(s.ai_per_capita_low ?? s.ai_per_capita, s.ai_per_capita_high ?? s.ai_per_capita, s.ai_per_capita, true)}** (${repCov.isPartial ? `POS实录${repCov.coveragePct}%${repCov.recPerCapita > 0 ? `/实录精准${fmtRub(repCov.recPerCapita)}` : ""}·` : ""}约${formatDinersRange(s.est_diners_min ?? s.est_diners, s.est_diners_max ?? s.est_diners, s.est_diners)}人次)`)
      : "");
  const md = [
    head,
    `> 统计区间：${d.start_date} ~ ${d.end_date} · 汇率 1¥ = ${d.month_rate}₽`,
    `> 总营业额：**${fmtRub(s.total_income_rub)}**（日均 **${fmtRub(s.avg_daily_revenue)}**${aiPcReportPart} · 客单价 **${fmtRub(s.avg_order_value)}**）`,
    `> 总支出：**${fmtRub(s.total_expense_rub)}**（占营收 **${s.expense_ratio_pct}%** · 卢布 ${fmtMoney(s.expense_rub_orig)}₽ + 人民币 ${fmtMoney(s.expense_cny_orig)}¥）`,
    `> 净利润：**${Number(s.net_profit_rub || 0) >= 0 ? "+" : ""}${fmtRub(s.net_profit_rub)}**（利润率 **${s.profit_margin_pct}%**）`,
    ...(topExps.length ? ["", "**各项支出占营业额分布：**", ...topExps] : [])
  ].join("\n");

  try {
    const res = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/parse-accounting`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "push_wecom_report",
        report_type: "finance_report",
        is_test: effectiveIsTest,
        markdown: md
      })
    });
    const out = await res.json().catch(() => null);
    if (!res.ok || !out || !out.ok) {
      throw new Error((out && out.error) || `HTTP ${res.status}`);
    }
    if (out.skipped) {
      alert(`未推送：${out.reason}\n\n暂未配置企业微信群推送地址，请联系系统管理员设置。`);
    } else {
      alert(`✅ 已成功推送到${effectiveIsTest ? "【调试测试群】" : "【采购/财务群】"}！`);
    }
  } catch (e) {
    alert("推送失败：" + (e.message || ""));
  }
}

function readOwnerSystemInitOptions() {
  return {
    clear_orders: Boolean(document.getElementById("initOptClearOrders")?.checked),
    clear_analytics: Boolean(document.getElementById("initOptClearAnalytics")?.checked),
    clear_accounting: Boolean(document.getElementById("initOptClearAccounting")?.checked),
    clear_member_history: Boolean(document.getElementById("initOptClearMemberHistory")?.checked),
    reset_member_revenue_stats: Boolean(document.getElementById("initOptResetMemberStats")?.checked),
    mark_existing_balance_as_init: Boolean(document.getElementById("initOptResetMemberStats")?.checked),
    clear_coupons: Boolean(document.getElementById("initOptClearCoupons")?.checked)
  };
}

function onOwnerInitOptionChange() {
  const box = document.getElementById("ownerInitPreviewBox");
  if (!box) return;
  const opts = readOwnerSystemInitOptions();
  const clearList = [];
  const keepList = ["全部会员账号与当前储值余额", "菜品菜单与分类", "门店与收款配置", "员工与 POS 权限配置", "奖品设置与未发券池"];

  if (opts.clear_orders) clearList.push("全部历史订单");
  else keepList.push("历史订单");

  if (opts.clear_analytics) clearList.push("每日 / 分时 / 菜品统计");
  else keepList.push("历史统计报表");

  if (opts.clear_accounting) clearList.push("收支流水、支出归档与企微待审");
  else keepList.push("收支与盈利流水");

  if (opts.clear_member_history) clearList.push("会员历史充值/消费/退款流水");
  else keepList.push("会员历史交易流水");

  if (opts.reset_member_revenue_stats) clearList.push("会员累计充值/消费统计归零（现有正余额记为期初导入，不计入营收）");
  else keepList.push("会员累计充值/消费统计数字");

  if (opts.clear_coupons) clearList.push("会员已领/已核销优惠券与抽奖记录");
  else keepList.push("顾客现有已领优惠券与抽奖记录");

  box.innerHTML =
    `<div><b>本次将清除 / 重置：</b>${clearList.length ? clearList.join("、") : '<span style="color:#B91C1C;">未勾选任何清除项</span>'}</div>` +
    `<div style="margin-top:4px;color:#14532D;"><b>本次将严格保留：</b>${keepList.join("、")}</div>`;
}

function openOwnerSystemInitModal() {
  if (typeof isOwner === "function" && !isOwner()) {
    return alert("没有权限：仅店主可执行系统初始化与历史数据清零。");
  }
  const pwdEl = document.getElementById("ownerInitPasswordInput");
  const phraseEl = document.getElementById("ownerInitConfirmPhraseInput");
  const errEl = document.getElementById("ownerInitErrorMsg");
  if (pwdEl) {
    pwdEl.value = "";
    pwdEl.type = "password";
    const eye = pwdEl.closest(".pwd-input-wrap")?.querySelector(".pwd-eye-btn");
    if (eye && typeof setEyeButtonState === "function") setEyeButtonState(eye, false);
  }
  if (phraseEl) phraseEl.value = "";
  if (errEl) errEl.textContent = "";
  onOwnerInitOptionChange();
  if (typeof initPasswordEyeButtons === "function") initPasswordEyeButtons();
  document.getElementById("ownerSystemInitModal")?.classList.add("open");
}

function closeOwnerSystemInitModal() {
  document.getElementById("ownerSystemInitModal")?.classList.remove("open");
  const pwdEl = document.getElementById("ownerInitPasswordInput");
  const phraseEl = document.getElementById("ownerInitConfirmPhraseInput");
  const errEl = document.getElementById("ownerInitErrorMsg");
  if (pwdEl) pwdEl.value = "";
  if (phraseEl) phraseEl.value = "";
  if (errEl) errEl.textContent = "";
}

async function submitOwnerSystemInit() {
  if (typeof isOwner === "function" && !isOwner()) {
    return alert("没有权限：仅店主可执行系统初始化与历史数据清零。");
  }
  const errEl = document.getElementById("ownerInitErrorMsg");
  const setErr = (txt) => {
    if (errEl) errEl.textContent = txt || "";
  };
  setErr("");

  const opts = readOwnerSystemInitOptions();
  if (
    !opts.clear_orders
    && !opts.clear_analytics
    && !opts.clear_accounting
    && !opts.clear_member_history
    && !opts.reset_member_revenue_stats
    && !opts.clear_coupons
  ) {
    setErr("请至少勾选一项需要清除或初始化的数据模块。");
    return;
  }

  const pwdEl = document.getElementById("ownerInitPasswordInput");
  const phraseEl = document.getElementById("ownerInitConfirmPhraseInput");
  const pwd = pwdEl ? pwdEl.value : "";
  const phrase = String(phraseEl ? phraseEl.value : "").trim();

  if (!pwd) {
    setErr("请输入当前店主登录密码进行二次验证。");
    if (pwdEl) pwdEl.focus();
    return;
  }
  if (phrase !== "清空历史数据") {
    setErr("请在确认框中准确输入：清空历史数据");
    if (phraseEl) phraseEl.focus();
    return;
  }

  const email = (typeof currentAdminProfile !== "undefined" && currentAdminProfile && currentAdminProfile.email)
    || (typeof authSession !== "undefined" && authSession && authSession.email)
    || "";
  if (!email) {
    setErr("无法获取当前店主登录邮箱，请刷新或重新登录后再试。");
    return;
  }

  const confirmMsg =
    "高危操作二次确认：确定立刻按勾选范围执行系统初始化吗？\n\n" +
    `• 清空历史订单：${opts.clear_orders ? "是" : "否（保留）"}\n` +
    `• 清空统计报表：${opts.clear_analytics ? "是" : "否（保留）"}\n` +
    `• 清空收支流水：${opts.clear_accounting ? "是" : "否（保留）"}\n` +
    `• 清空会员历史流水：${opts.clear_member_history ? "是" : "否（保留）"}\n` +
    `• 会员累计统计归零并转期初：${opts.reset_member_revenue_stats ? "是" : "否（保留）"}\n` +
    `• 清空已领/已核销优惠券：${opts.clear_coupons ? "是" : "否（保留）"}\n\n` +
    "全部会员账号与当前余额将始终保留，已删除的历史数据无法恢复！";
  if (!confirm(confirmMsg)) return;

  const btn = document.getElementById("btnExecuteOwnerSystemInit");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "正在验证密码...";
  }
  try {
    const verifyRes = await fetch(`${SUPABASE_ORIGIN}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ email, password: pwd })
    });
    const verifyData = await verifyRes.json().catch(() => ({}));
    if (!verifyRes.ok || !verifyData.access_token) {
      const verifyRaw = String(verifyData.error_code || verifyData.error || verifyData.msg || verifyData.error_description || "");
      setErr(/invalid|credentials|grant/i.test(verifyRaw) || verifyRes.status === 400 || verifyRes.status === 401
        ? "店主登录密码不正确，已阻止初始化操作。"
        : (`密码验证失败：${verifyRaw || `HTTP ${verifyRes.status}`}`));
      if (pwdEl) pwdEl.focus();
      return;
    }
    if (typeof saveAuthSession === "function") {
      saveAuthSession(verifyData, email);
    }

    if (btn) btn.textContent = "正在执行初始化...";
    const res = await authFetch(`${SUPABASE_URL}/rpc/owner_reset_historical_data`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_confirm_phrase: phrase,
        p_options: opts
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) {
      const errText = (data && (data.error || data.message)) || `HTTP ${res.status}`;
      setErr(`初始化执行失败：${errText}`);
      return;
    }

    closeOwnerSystemInitModal();
    alert(
      `系统初始化完成：\n` +
      `• 已清空订单 ${data.deleted_orders || 0} 条、收支流水 ${data.deleted_accounting_entries || 0} 条\n` +
      `• 已清空日/时/菜品统计 ${(data.deleted_daily_stats || 0) + (data.deleted_hourly_stats || 0) + (data.deleted_dish_stats || 0)} 条\n` +
      `• 已清空会员历史流水 ${data.deleted_member_tx || 0} 条、优惠券记录 ${data.deleted_coupons || 0} 张\n` +
      `• 已保留会员 ${data.preserved_members || 0} 人（余额不变，新登记期初余额 ${data.seeded_init_rows || 0} 人，不计入营收）`
    );
    await Promise.all([
      typeof fetchOrders === "function" ? fetchOrders(true) : Promise.resolve(),
      typeof loadFinanceProfitSummary === "function" ? loadFinanceProfitSummary() : Promise.resolve(),
      typeof loadFinanceDailyIncome === "function" ? loadFinanceDailyIncome() : Promise.resolve(),
      typeof loadAccountingLedger === "function" ? loadAccountingLedger() : Promise.resolve(),
      typeof loadMembersAdmin === "function" ? loadMembersAdmin(true) : Promise.resolve()
    ]);
  } catch (e) {
    setErr(`初始化失败：${e.message || "网络异常"}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "验证密码并执行初始化";
    }
  }
}
