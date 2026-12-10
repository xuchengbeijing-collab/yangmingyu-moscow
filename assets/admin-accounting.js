// ================= AI 双币种收支记账、月度汇率、企微拉取与经营利润总表 =================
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
let editingAccountingId = null;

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
    sub = resolveAllowedSub(["profit", "ai", "ledger"], k => ({
      profit: "subTabFinanceProfit",
      ai: "subTabFinanceAi",
      ledger: "subTabFinanceLedger"
    }[k]), sub);
  }
  currentFinanceSubTab = sub;
  const map = {
    profit: ["subTabFinanceProfit", "financeProfitSubSection"],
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
  if (typeof updateAdminDebugUI === "function") updateAdminDebugUI();
  loadFinanceRates().then(() => {
    if (sub === "ai") {
      renderAccountingDrafts();
      loadWecomAccountingInbox(false);
    } else if (sub === "ledger") {
      loadAccountingLedger();
    } else if (sub === "profit") {
      loadFinanceProfitSummary();
    }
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

function updateAiRateBadge() {
  const badge = document.getElementById("accAiRateBadge");
  if (!badge) return;
  const d = (document.getElementById("accDefaultDateInput")?.value || getMoscowNowParts().date).trim();
  const m = d.slice(0, 7);
  const rate = getRateForDate(d);
  const isCustom = financeMonthlyRates.has(m);
  badge.innerHTML = `${m} 汇率：<b>1 ¥ = ${rate} ₽</b> ${isCustom ? '<span style="color:#15803D;">(本月专属)</span>' : '<span style="color:#64748b;">(默认汇率)</span>'}`;
}

async function quickSetMonthRateFromAiBar() {
  if (typeof requirePerm === "function" && !requirePerm("accounting_manage_rates")) return;
  const d = (document.getElementById("accDefaultDateInput")?.value || getMoscowNowParts().date).trim();
  const m = d.slice(0, 7);
  const cur = getRateForDate(d);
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
      alert((data && (data.error || data.message)) || "保存月度汇率失败，请确认已执行 v14 SQL");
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
        warnings.push(`⚠️ 与库中同日账目疑似重复：${dbMatch.title} (${dbMatch.original_amount} ${dbMatch.currency})`);
      }
      const batchMatch = [...accountingDrafts, ...newDrafts.slice(0, idx)].find(x =>
        x !== d &&
        x.occurred_date === d.occurred_date &&
        x.entry_type === d.entry_type &&
        x.currency === d.currency &&
        Math.abs(Number(x.original_amount) - amt) <= Math.max(1, amt * 0.02)
      );
      if (batchMatch) {
        warnings.push(`⚠️ 与待确认列表中的「${batchMatch.title}」同日同金额，请确认是否文本+截图重复`);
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
  const prepared = (items || []).map(it => {
    const occDate = /^\d{4}-\d{2}-\d{2}$/.test(String(it.occurred_date || "")) ? it.occurred_date : getMoscowNowParts().date;
    const currency = it.currency === "CNY" ? "CNY" : "RUB";
    const rate = currency === "CNY" ? getRateForDate(occDate) : 1;
    return {
      _uid: "d_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7),
      selected: true,
      is_test: defaultTest,
      entry_type: it.entry_type === "income" ? "income" : "expense",
      category: it.category || (it.entry_type === "income" ? "其他收入" : "杂项支出"),
      title: it.title || "",
      note: it.note || "",
      currency,
      original_amount: Number(it.original_amount || 0),
      fx_rate: rate,
      rate_locked: false,
      occurred_date: occDate,
      payment_channel: it.payment_channel || "",
      handler: it.handler || extra.handler || "",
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
  return prepared;
}

// 1) 智能合并按钮：输入框为空（或为上次语音自动回填原文）时启动/停止说话并自动拆账；输入框有手填/粘贴文字时直接 AI 批量拆账
function syncAccSmartButtonLabel() {
  const btn = document.getElementById("btnAccSmartAction") || document.getElementById("btnAccVoiceMic");
  if (!btn) return;
  if (accVoiceRecognizing) {
    btn.classList.add("recording");
    btn.classList.remove("btn-amber");
    btn.classList.add("btn-blue");
    btn.textContent = "⏹️ 停止说话并自动 AI 拆账";
    return;
  }
  btn.classList.remove("recording");
  const txt = (document.getElementById("accBatchTextInput")?.value || "").trim();
  if (txt && txt !== accLastAutoTranscript) {
    btn.classList.remove("btn-blue");
    btn.classList.add("btn-amber");
    btn.textContent = "✨ AI 批量拆分文字";
  } else {
    btn.classList.remove("btn-amber");
    btn.classList.add("btn-blue");
    btn.textContent = "🎙️ 说话记账 / 粘贴文字拆账";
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
  if (stEl) { stEl.style.color = "#2563eb"; stEl.textContent = "⏳ AI 正在批量拆解群聊内容并过滤闲聊..."; }
  try {
    const res = await callParseAccountingApi({ mode: "parse_text", text });
    const drafts = appendParsedItemsToDrafts(res.items || [], "ai_text");
    await checkDuplicateHintsForDrafts(drafts);
    accountingDrafts.unshift(...drafts);
    renderAccountingDrafts();
    const ignoredCount = Array.isArray(res.ignored_lines) ? res.ignored_lines.length : 0;
    if (stEl) {
      stEl.style.color = "#15803D";
      stEl.textContent = `✅ 解析完成（${res.provider || "AI"}）：提取 ${drafts.length} 笔账目` +
        (ignoredCount ? `，已自动过滤 ${ignoredCount} 条闲聊` : "") + "，请在下方核对后入账。";
    }
  } catch (e) {
    if (stEl) { stEl.style.color = "#dc2626"; stEl.textContent = "❌ " + (e.message || "解析失败"); }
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
  setAccVoiceUiState(true, "🎙️ 正在启动麦克风...", "#2563eb");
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
      setAccVoiceUiState(false, "⏳ AI 正在识别语音并自动拆分账目...", "#2563eb");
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
        renderAccountingDrafts();
        setAccVoiceUiState(false, `✅ 语音已识别并自动拆账 ${drafts.length} 笔（${res.provider || "AI"}），请核对下方草稿（如需重拆可修改文本框文字后再点按钮）`, "#15803D");
      } catch (e) {
        setAccVoiceUiState(false, "⚠️ " + (e.message || "语音直传解析失败，可改用键盘语音输入到文本框后再点拆账"), "#dc2626");
      } finally {
        if (smartBtn) smartBtn.disabled = false;
        syncAccSmartButtonLabel();
      }
    };
    accVoiceMediaRecorder.start(250);
    accVoiceRecognizing = true;
    setAccVoiceUiState(true, "🎙️ 请开始说话（例：老张买牛肉 4200 卢布，微信买八角 160 元），说完点结束将自动拆账", "#dc2626");
  } catch (e) {
    accVoiceUsingMedia = false;
    accVoiceRecognizing = false;
    setAccVoiceUiState(false, "无法开启麦克风权限，请用手机键盘语音输入到文本框后再点「✨ AI 批量拆分文字」", "#dc2626");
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
    setAccVoiceUiState(false, "当前浏览器不支持麦克风，请用手机键盘语音听写到文本框后点「✨ AI 批量拆分」", "#d97706");
    return;
  }
  accVoiceRecognition = new SR();
  accVoiceRecognition.lang = "zh-CN";
  accVoiceRecognition.interimResults = true;
  accVoiceRecognition.onstart = () => {
    accVoiceRecognizing = true;
    setAccVoiceUiState(true, "🎙️ 正在聆听（说完自动识别）...", "#dc2626");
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

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (stEl) {
      stEl.style.color = "#2563eb";
      stEl.textContent = `⏳ 正在处理第 ${i + 1}/${files.length} 张凭证（压缩 + 哈希校验 + AI 识图）...`;
    }
    try {
      const compressed = await compressImageFile(file, 1100, false);
      const sha256 = await computeBlobSha256(compressed);

      // 查重：若账本已有同哈希图片，提醒并跳过或标记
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
      if (alreadyExists) continue;

      const proofUrl = await uploadImageToSupabase(compressed, "accounting", "receipt", false);
      const imgB64 = await blobToBase64Pure(compressed);
      const res = await callParseAccountingApi({
        mode: "parse_image",
        image_base64: imgB64,
        mime_type: compressed.type || "image/jpeg"
      });
      const drafts = appendParsedItemsToDrafts(res.items || [], "ai_image", {
        proof_url: proofUrl,
        proof_sha256: sha256,
        raw_text: `图片凭证: ${file.name}`
      });
      if (!drafts.length) {
        // 即便没识出，也建一条待完善草稿保留原图
        drafts.push(...appendParsedItemsToDrafts([{
          entry_type: "expense",
          category: "杂项支出",
          title: file.name,
          currency: "RUB",
          original_amount: 0,
          needs_review: true,
          review_reason: "AI 未看清图片金额，请人工补全"
        }], "ai_image", { proof_url: proofUrl, proof_sha256: sha256 }));
      }
      await checkDuplicateHintsForDrafts(drafts);
      accountingDrafts.unshift(...drafts);
      successDrafts += drafts.length;
      renderAccountingDrafts();
    } catch (e) {
      if (stEl) {
        stEl.style.color = "#dc2626";
        stEl.textContent = `⚠️ 第 ${i + 1} 张处理失败：${e.message || ""}`;
      }
    }
  }

  if (stEl) {
    stEl.style.color = successDrafts > 0 ? "#15803D" : "#d97706";
    stEl.textContent = `✅ 图片识图结束：共提取 ${successDrafts} 笔草稿` + (dupBlocked ? `，拦截 ${dupBlocked} 张重复凭证` : "") + "。";
  }
}

// 4) 从企业微信群拉取待记账消息
async function loadWecomAccountingInbox(showToast = true) {
  const box = document.getElementById("wecomInboxList");
  const badge = document.getElementById("wecomPendingCountBadge");
  if (!box) return false;
  try {
    const res = await authFetch(`${SUPABASE_URL}/wecom_accounting_inbox?status=eq.pending&order=msg_time.desc&limit=50`, {
      headers: HEADERS
    });
    if (res.status === 404) {
      if (badge) badge.textContent = "未建表";
      box.innerHTML = `<div style="font-size:12.5px;color:#92400E;padding:8px;">请先在 Supabase SQL Editor 执行 <code>supabase_upgrade_v14_accounting.sql</code> 以启用企业微信群拉取池。</div>`;
      return false;
    }
    if (!res.ok) {
      box.innerHTML = `<div style="font-size:12.5px;color:#b91c1c;padding:8px;">拉取失败 HTTP ${res.status}</div>`;
      return false;
    }
    wecomInboxItems = await res.json();
    if (badge) badge.textContent = `${wecomInboxItems.length} 条待拉取`;
    renderWecomInboxList();
    if (showToast) {
      const stEl = document.getElementById("accAiStatus");
      if (stEl) {
        stEl.style.color = "#2563eb";
        stEl.textContent = `🔄 已从企业微信待记账池拉取最新消息：当前共 ${wecomInboxItems.length} 条待处理。`;
      }
    }
    return true;
  } catch (e) {
    box.innerHTML = `<div style="font-size:12.5px;color:#b91c1c;padding:8px;">网络异常：${escHtml(e.message || "")}</div>`;
    return false;
  }
}

function renderWecomInboxList() {
  const box = document.getElementById("wecomInboxList");
  if (!box) return;
  if (!wecomInboxItems.length) {
    box.innerHTML = `<div style="font-size:12.5px;color:#786452;padding:8px 0;">暂无待处理的企业微信群消息。在企微内部群 <b>@记账机器人</b> 发送文字或小票图后，点右上角「🔄 拉取并 AI 解析企微消息」即可一步拉取并拆账。</div>`;
    return;
  }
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
              ${it.is_test ? `<span class="ai-sketch-chip" style="background:#FEF3C7;color:#92400E;border-color:#F59E0B;padding:1px 6px;font-size:11px;">🧪 测试</span>` : ""}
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
    const badge = document.getElementById("wecomPendingCountBadge");
    if (badge) badge.textContent = `${wecomInboxItems.length} 条待拉取`;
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
    stEl.textContent = "🔄 正在拉取企业微信待记账消息...";
  }
  try {
    const ok = await loadWecomAccountingInbox(false);
    if (!ok) return;
    if (!wecomInboxItems.length) {
      if (stEl) {
        stEl.style.color = "#64748b";
        stEl.textContent = "🔄 已检查企业微信待记账池：当前暂无新的待处理消息。";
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
  const stEl = document.getElementById("accAiStatus");
  const btn = opts.skipButtonToggle ? null : (document.getElementById("btnPullAndParseWecom") || document.getElementById("btnParseWecomSelected"));
  if (btn) btn.disabled = true;

  let added = 0;
  let skippedInDraft = 0;
  try {
    for (let i = 0; i < selected.length; i++) {
      const msg = selected[i];
      // 若已存在同 inbox_id 的草稿则跳过
      if (accountingDrafts.some(d => d.wecom_inbox_id === msg.id)) {
        skippedInDraft++;
        continue;
      }
      if (stEl) {
        stEl.style.color = "#2563eb";
        stEl.textContent = `⏳ 正在 AI 解析企微消息 (${i + 1}/${selected.length})...`;
      }
      const msgDate = new Date(new Date(msg.msg_time).getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);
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
          text: `${msg.sender_name ? msg.sender_name + "：" : ""}${msg.content || ""}`,
          default_date: msgDate
        });
      }
      const drafts = appendParsedItemsToDrafts(res.items || [], "wecom_pull", {
        handler: msg.sender_name || "",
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
          handler: msg.sender_name || "",
          raw_text: msg.content || "",
          proof_url: msg.media_url || "",
          proof_sha256: msg.media_sha256 || "",
          wecom_inbox_id: msg.id,
          wecom_msg_id: msg.msg_id || "",
          is_test: Boolean(msg.is_test) || isAccTestModeOn()
        }));
      }
      await checkDuplicateHintsForDrafts(drafts);
      accountingDrafts.unshift(...drafts);
      added += drafts.length;
    }
    renderAccountingDrafts();
    if (stEl) {
      if (added === 0 && skippedInDraft > 0) {
        stEl.style.color = "#2563eb";
        stEl.textContent = `ℹ️ 已检查 ${selected.length} 条企微消息，均已在下方草稿区中，未重复解析。`;
      } else {
        stEl.style.color = "#15803D";
        stEl.textContent = `✅ 已拉取并解析 ${added} 笔企微账目到下方待确认区` +
          (skippedInDraft ? `（跳过 ${skippedInDraft} 条已在草稿中的消息）` : "") + "！";
      }
    }
  } catch (e) {
    if (stEl) { stEl.style.color = "#dc2626"; stEl.textContent = "❌ 解析企微消息出错：" + (e.message || ""); }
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
    alert("写入测试消息失败，请确认已执行 v14 SQL");
  }
}

// 5) 手工加一笔草稿 & 渲染/提交待确认区
function parseLocalQuickAccountingLine(rawLine, defaultDate) {
  let work = String(rawLine || "").trim();
  const rawText = work;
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

  let category = entryType === "income" ? "其他收入" : "食材采购";
  if (entryType === "income") {
    if (/(?:团餐|对公)/.test(rawText)) category = "团餐/对公转账";
    else if (/(?:外卖|平台|yandex|яндекс)/i.test(rawText)) category = "外卖平台结算";
    else if (/(?:包桌|堂食)/.test(rawText)) category = "堂食补充/包桌";
    else if (/(?:废油|杂项)/.test(rawText)) category = "废油/杂项收入";
  } else {
    if (/(?:可乐|饮料|酒|啤酒|白酒|矿泉水|茶|饮品|果汁)/.test(rawText)) category = "酒水饮料";
    else if (/(?:水电|电费|水费|燃气|煤气|暖气|网费|话费)/.test(rawText)) category = "水电燃气";
    else if (/(?:房租|物业|押金|租金)/.test(rawText)) category = "房租物业";
    else if (/(?:工资|薪水|发薪|奖金|提成|社保)/.test(rawText)) category = "员工工资";
    else if (/(?:打包盒|餐盒|筷子|勺子|纸巾|袋子|耗材|包装|手套|保鲜膜|垃圾袋)/.test(rawText)) category = "耗材包装";
    else if (/(?:国内|运费|物流|快递|空运|海运|花椒|八角|底料|调料|清关)/.test(rawText)) category = "国内采购与物流";
    else if (/(?:维修|修理|换件|配件|设备|冰箱|灶|油烟机)/.test(rawText)) category = "设备维修";
    else if (/(?:广告|推广|传单|营销|活动)/.test(rawText)) category = "营销推广";
    else if (/(?:牛肉|猪肉|羊肉|鸡|鸭|鱼|虾|肉|菜|青菜|土豆|洋葱|米|面|油|葱|姜|蒜|蛋|豆腐|菌|菇|食材|买菜|水果)/.test(rawText)) category = "食材采购";
    else category = "杂项支出";
  }

  let paymentChannel = currency === "CNY" ? "微信" : "Сбер";
  if (/(?:сбер|sber|绿卡)/i.test(rawText)) paymentChannel = "Сбер";
  else if (/(?:т-банк|t-bank|tbank|тинькофф|tinkoff|黄卡)/i.test(rawText)) paymentChannel = "Т-Банк";
  else if (/(?:微信|wechat)/i.test(rawText)) paymentChannel = "微信";
  else if (/(?:支付宝|alipay)/i.test(rawText)) paymentChannel = "支付宝";
  else if (/(?:现金|cash|нал)/i.test(rawText)) paymentChannel = "现金";
  else if (/(?:对公|公户|公司账)/.test(rawText)) paymentChannel = "对公";

  const cleanTitle = work
    .replace(/\s+/g, " ")
    .replace(/^[\s:：\-—，,。；;、]+|[\s:：\-—，,。；;、]+$/g, "")
    .trim() || rawText;

  const rate = currency === "CNY" ? getRateForDate(occDate) : 1;
  const roundedAmt = Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : 0;

  return {
    _uid: "d_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7),
    selected: true,
    is_test: isAccTestModeOn(),
    entry_type: entryType,
    category,
    title: cleanTitle,
    note: "",
    currency,
    original_amount: roundedAmt,
    fx_rate: rate,
    rate_locked: false,
    occurred_date: occDate,
    payment_channel: paymentChannel,
    handler: "",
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
    const drafts = lines.map(line => parseLocalQuickAccountingLine(line, d));
    await checkDuplicateHintsForDrafts(drafts);
    accountingDrafts.unshift(...drafts);
    if (inputEl) inputEl.value = "";
    renderAccountingDrafts();
    if (stEl) {
      stEl.style.color = "#15803D";
      stEl.textContent = `✅ 已按输入内容快速填入 ${drafts.length} 笔手工草稿（本地解析，未调用 AI）。复杂多人群聊请点「✨ AI 批量拆分文字」。`;
    }
    return;
  }

  accountingDrafts.unshift({
    _uid: "d_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7),
    selected: true,
    is_test: isAccTestModeOn(),
    entry_type: "expense",
    category: "食材采购",
    title: "",
    note: "",
    currency: "RUB",
    original_amount: 0,
    fx_rate: 1,
    rate_locked: false,
    occurred_date: d,
    payment_channel: "Сбер",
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

function updateAccountingDraft(uid, field, val) {
  const d = accountingDrafts.find(x => x._uid === uid);
  if (!d) return;
  if (field === "selected") {
    d.selected = Boolean(val);
  } else if (field === "entry_type") {
    d.entry_type = val === "income" ? "income" : "expense";
    const validCats = d.entry_type === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    if (!validCats.includes(d.category)) d.category = validCats[0];
    renderAccountingDrafts();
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
    renderAccountingDrafts();
    return;
  } else if (field === "original_amount") {
    d.original_amount = Math.max(0, Number(val || 0));
    const rubEl = document.getElementById(`draftRub_${uid}`);
    if (rubEl) rubEl.textContent = fmtRub(d.currency === "CNY" ? d.original_amount * d.fx_rate : d.original_amount);
    updateDraftSummaryBar();
    return;
  } else if (field === "fx_rate") {
    d.fx_rate = Math.max(0.01, Number(val || 1));
    d.rate_locked = true;
    const rubEl = document.getElementById(`draftRub_${uid}`);
    if (rubEl) rubEl.textContent = fmtRub(d.currency === "CNY" ? d.original_amount * d.fx_rate : d.original_amount);
    updateDraftSummaryBar();
    return;
  } else {
    d[field] = val;
  }
}

function removeAccountingDraft(uid) {
  accountingDrafts = accountingDrafts.filter(x => x._uid !== uid);
  renderAccountingDrafts();
}

function clearAllAccountingDrafts() {
  if (!accountingDrafts.length) return;
  if (!confirm("确定清空当前所有待确认草稿吗？（不会删除已入账流水）")) return;
  accountingDrafts = [];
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

function renderAccountingDrafts() {
  const wrap = document.getElementById("accDraftsContainer");
  if (!wrap) return;
  if (!accountingDrafts.length) {
    wrap.innerHTML = `<div style="text-align:center;color:#9A8470;font-size:13px;padding:22px 10px;border:1.5px dashed #DECBB4;border-radius:10px;background:#FFFDF9;">暂无待确认草稿。请在上方使用「群聊文本 / 语音 / 小票图片 / 企业微信拉取」或点「+ 手工记一笔」。</div>`;
    updateDraftSummaryBar();
    return;
  }
  wrap.innerHTML = accountingDrafts.map(d => {
    const rubVal = d.currency === "CNY" ? Number(d.original_amount || 0) * Number(d.fx_rate || 1) : Number(d.original_amount || 0);
    const isWarn = d.needs_review || Boolean(d.dup_warning);
    const srcMap = { ai_text: "文本拆分", ai_image: "识图", ai_voice: "语音", wecom_pull: "企微拉取", manual: "手工" };
    return `
      <div class="acc-draft-card ${isWarn ? "warn" : ""}">
        <div class="acc-draft-top">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <label style="display:inline-flex;align-items:center;gap:6px;font-weight:800;font-size:13px;cursor:pointer;">
              <input type="checkbox" ${d.selected ? "checked" : ""} onchange="updateAccountingDraft('${d._uid}', 'selected', this.checked)" />
              <span>${srcMap[d.source] || "AI"}</span>
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:700;color:${d.is_test ? "#5B21B6" : "#64748b"};background:${d.is_test ? "#EDE9FE" : "#F3F4F6"};padding:2px 7px;border-radius:6px;cursor:pointer;">
              <input type="checkbox" ${d.is_test ? "checked" : ""} onchange="updateAccountingDraft('${d._uid}', 'is_test', this.checked);renderAccountingDrafts()" />
              🧪 调试
            </label>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <span id="draftRub_${d._uid}" style="font-size:13.5px;font-weight:800;color:${d.entry_type === "income" ? "#15803D" : "#B91C1C"};">折合：${fmtRub(rubVal)}</span>
            <button type="button" class="btn btn-gray" style="padding:3px 8px;font-size:11.5px;" onclick="removeAccountingDraft('${d._uid}')">移除</button>
          </div>
        </div>
        ${(d.needs_review || d.dup_warning) ? `
          <div style="margin:6px 0;padding:6px 9px;border-radius:7px;background:#FEF3C7;color:#92400E;font-size:12px;font-weight:700;">
            ${d.review_reason ? `⚠️ ${escHtml(d.review_reason)}` : ""} ${d.dup_warning ? escHtml(d.dup_warning) : ""}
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
            <label>事由 / 明细 *</label>
            <input value="${escHtml(d.title)}" placeholder="如：买猪肉、电费" oninput="updateAccountingDraft('${d._uid}', 'title', this.value)" />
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
            <input value="${escHtml(d.handler)}" placeholder="如：老张" oninput="updateAccountingDraft('${d._uid}', 'handler', this.value)" />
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
  if (btn) { btn.disabled = true; btn.textContent = "⏳ 正在核验并入账..."; }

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

    const payload = selected.map(d => ({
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
    }));

    const res = await authFetch(`${SUPABASE_URL}/accounting_entries`, {
      method: "POST",
      headers: { ...HEADERS, "Prefer": "return=representation" },
      body: JSON.stringify(payload)
    });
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
    accountingDrafts = accountingDrafts.filter(d => !insertedSet.has(d._uid));
    renderAccountingDrafts();
    if (inboxIds.length) loadWecomAccountingInbox(false);

    // 异步发送确认入账回执到企微群（测试账目发调试群，正式账目发采购群）
    sendAccountingEntriesReceipt(selected).catch(() => {});

    const stEl = document.getElementById("accAiStatus");
    if (stEl) {
      stEl.style.color = failedInboxIds.length ? "#d97706" : "#15803D";
      stEl.textContent = `🎉 已成功入账 ${selected.length} 笔收支流水` +
        (skippedDupes.length ? `（已自动拦截 ${skippedDupes.length} 笔重复企微消息）` : "") +
        (failedInboxIds.length ? `，但有 ${failedInboxIds.length} 条企微消息状态回写失败` : "！");
    }
    if (skippedDupes.length) {
      alert(`ℹ️ 其余 ${selected.length} 笔已成功入账；另有 ${skippedDupes.length} 笔企微账目因已在其他窗口入账/忽略，已自动拦截并移除。`);
    }
    if (failedInboxIds.length) {
      alert(`⚠️ 账目已成功入账，但有 ${failedInboxIds.length} 条企微消息（ID: ${failedInboxIds.join(", ")}）标记「已导入」失败。\n\n请在上方企微消息列表中手动点击对应消息的「忽略」，避免下次重复拉取！`);
    }
  } catch (e) {
    alert(e.message || "入账失败");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "✅ 确认全部入账"; }
  }
}

// ---------------- 2. 收支流水台账 ----------------
async function loadAccountingLedger() {
  const listEl = document.getElementById("accLedgerList");
  if (!listEl) return;
  listEl.innerHTML = `<div style="padding:14px;color:#786452;font-size:13px;">正在加载收支流水...</div>`;

  const monthVal = (document.getElementById("ledgerMonthFilter")?.value || "").trim();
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

  try {
    const res = await authFetch(query, { headers: HEADERS });
    if (res.status === 404) {
      listEl.innerHTML = `<div class="panel-card" style="background:#FFFBEB;color:#92400E;">请先在 Supabase SQL Editor 执行 <code>supabase_upgrade_v14_accounting.sql</code>。</div>`;
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    accountingEntries = await res.json();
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
    const cats = Array.from(new Set((accountingEntries || []).map(r => r.category).filter(Boolean)));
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
          <span>🧪 当前筛选月份共有 <b>${debugIds.length}</b> 笔调试账目（${dbgOn ? "调试模式下已纳入经营利润总表展示，退出调试模式后自动排除" : "正式模式下已自动从经营利润总表排除"}）</span>
          <button type="button" class="btn btn-red" style="padding:5px 11px;font-size:12px;" onclick="cleanupDebugAccountingEntries()">🧹 一键清理这 ${debugIds.length} 笔调试账目</button>
        </div>
      `;
    } else {
      cleanupBar.style.display = "none";
      cleanupBar.innerHTML = "";
    }
  }

  const rows = getFilteredLedgerRows();
  let expRub = 0, incRub = 0, cnyExpOrig = 0;
  rows.forEach(r => {
    if (r.entry_type === "income") incRub += Number(r.amount_rub || 0);
    else {
      expRub += Number(r.amount_rub || 0);
      if (r.currency === "CNY") cnyExpOrig += Number(r.original_amount || 0);
    }
  });
  const elExp = document.getElementById("ledgerKpiExp");
  const elInc = document.getElementById("ledgerKpiInc");
  const elCny = document.getElementById("ledgerKpiCny");
  if (elExp) elExp.textContent = fmtRub(expRub);
  if (elInc) elInc.textContent = fmtRub(incRub);
  if (elCny) elCny.textContent = `${fmtMoney(cnyExpOrig)} ¥`;

  const listEl = document.getElementById("accLedgerList");
  if (!listEl) return;
  if (!rows.length) {
    listEl.innerHTML = `<div class="panel-card" style="text-align:center;color:#786452;">当前筛选条件下暂无收支记录。</div>`;
    return;
  }

  const canEdit = typeof hasPerm === "function" ? hasPerm("accounting_edit_delete") : true;
  const srcMap = { ai_text: "文本", ai_image: "识图", ai_voice: "语音", wecom_pull: "企微", manual: "手工" };

  listEl.innerHTML = rows.map(r => {
    const isInc = r.entry_type === "income";
    const origBadge = r.currency === "CNY"
      ? `<span style="font-size:12px;color:#786452;">(${fmtMoney(r.original_amount)} ¥ × ${r.fx_rate})</span>`
      : "";
    return `
      <div class="acc-ledger-row">
        <div class="acc-ledger-main">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            ${r.is_test ? `<span class="debug-inline-badge">🧪 调试</span>` : ""}
            <span class="acc-type-pill ${isInc ? "inc" : "exp"}">${isInc ? "收入" : "支出"}</span>
            <strong style="font-size:14.5px;color:#2C1E14;">${escHtml(r.title || r.category)}</strong>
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
            <div style="font-size:16px;font-weight:800;color:${isInc ? "#15803D" : "#B91C1C"};">${isInc ? "+" : "-"}${fmtRub(r.amount_rub)}</div>
            ${origBadge}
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
  }).join("");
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
  const payload = {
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
  const res = await authFetch(`${SUPABASE_URL}/accounting_entries?id=eq.${editingAccountingId}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify(payload)
  });
  if (!res.ok) { alert("保存失败"); return; }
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
  else alert("删除失败");
}

function exportAccountingCsv() {
  const rows = getFilteredLedgerRows();
  if (!rows.length) { alert("当前无可导出记录"); return; }
  const header = ["日期", "类型", "科目", "事由", "币种", "原币金额", "汇率", "折合卢布(RUB)", "支付渠道", "经手人", "备注", "来源"];
  const escCsv = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [header.map(escCsv).join(",")];
  rows.forEach(r => {
    lines.push([
      r.occurred_date,
      r.entry_type === "income" ? "收入" : "支出",
      r.category,
      r.title,
      r.currency,
      r.original_amount,
      r.fx_rate,
      r.amount_rub,
      r.payment_channel,
      r.handler,
      r.note,
      r.source
    ].map(escCsv).join(","));
  });
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `财务收支明细_${document.getElementById("ledgerMonthFilter")?.value || "all"}.csv`;
  a.click();
  URL.revokeObjectURL(url);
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
    if (!financeCrossMonthWeekdayCache.has(days)) {
      try {
        const res = await authFetch(`${SUPABASE_URL}/rpc/get_order_analytics`, {
          method: "POST",
          headers: HEADERS,
          body: JSON.stringify({ p_days: days })
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          if (data && data.ok) {
            financeCrossMonthWeekdayCache.set(days, data);
          }
        }
      } catch (e) {}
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
          bodyEl.innerHTML = `<div class="panel-card" style="background:#FFFBEB;color:#92400E;">请先在 Supabase SQL Editor 执行 <code>supabase_upgrade_v14_accounting.sql</code> 及 <code>supabase_upgrade_v15_finance_debug.sql</code> 以开启经营利润总表。</div>`;
          return;
        }
        res = retryRes;
        legacyFallback = true;
      }
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.ok === false) {
      bodyEl.innerHTML = `<div class="panel-card" style="color:#b91c1c;">${escHtml((data && data.error) || "读取利润数据失败")}</div>`;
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
  if (!latestFinanceSummary) return;
  const m = latestFinanceSummary.month_key;
  const val = parseFloat(document.getElementById("profitMonthRateInput")?.value || "0");
  if (!val || val <= 0) { alert("请输入大于 0 的汇率"); return; }
  await saveMonthlyAccountingRate(m, val, true);
}

function renderExpenseBreakdownCard(rows, totalExpRub, totalIncRub, includeTest) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length || totalExpRub <= 0) {
    return `
      <div class="panel-card">
        <h3>📉 各项支出占营业额 & 占总支出分析</h3>
        <p style="color:#786452;font-size:13px;padding:8px 0;">该月暂无支出记录${includeTest ? "（当前已开启调试模式，录入调试支出后将立即在此展示并标注「调试」）" : ""}。</p>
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
      ? `<span class="debug-inline-badge" title="含 ${dbgCnt} 笔调试支出">🧪 含调试 ${fmtRub(dbgAmt)}</span>`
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
        <td style="font-size:12px;color:#786452;">${origParts.join(" + ") || "-"}</td>
        <td><strong>${fmtRub(r.amount_rub)}</strong></td>
        <td style="min-width:150px;">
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
          <h3 style="margin:0;">📉 各项支出占营业额 & 占总支出分析</h3>
          <div style="font-size:12px;color:#786452;margin-top:2px;">
            核心公式：<b>每项支出 ÷ 本月总营业额（${fmtRub(totalIncRub)}）</b>；总支出占营收 <b>${totalRevRatio}%</b>，对应净利率 <b style="color:${profitMargin >= 0 ? "#15803D" : "#B91C1C"};">${profitMargin}%</b>
          </div>
        </div>
        <span style="font-size:13px;font-weight:800;color:#B91C1C;">总支出：${fmtRub(totalExpRub)}</span>
      </div>
      <div class="mode-split-bar" style="margin-bottom:12px;">${barSegs}</div>
      <div style="overflow-x:auto;">
        <table class="stats-table">
          <thead>
            <tr>
              <th>支出科目</th>
              <th>原币构成</th>
              <th>折合卢布</th>
              <th>占营业额比重（支出 ÷ 营收）</th>
              <th style="text-align:right;">占总支出</th>
            </tr>
          </thead>
          <tbody>
            ${tableRows}
            <tr style="background:#FFFBF4;font-weight:800;">
              <td>合计</td>
              <td style="font-size:12px;color:#786452;">全科目汇总</td>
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

function renderCategoryBreakdownCard(title, rows, totalRub, pctField, colorOffset = 0, showRevPct = false, includeTest = false) {
  if (!Array.isArray(rows) || !rows.length || totalRub <= 0) {
    return `
      <div class="panel-card">
        <h3>${escHtml(title)}</h3>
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
      ? `<span class="debug-inline-badge">🧪 含调试 ${fmtRub(dbgAmt)}</span>`
      : "";
    return `
      <tr>
        <td>
          <span class="pie-dot" style="background:${col};"></span>
          <strong>${escHtml(r.category)}</strong>
          ${r.count ? `<span style="font-size:11.5px;color:#786452;">(${r.count}笔)</span>` : ""}
          ${dbgTag}
        </td>
        <td style="font-size:12px;color:#786452;">${origParts.join(" + ") || "-"}</td>
        <td><strong>${fmtRub(r.amount_rub)}</strong></td>
        <td style="min-width:130px;">
          <div style="display:flex;align-items:center;gap:6px;">
            <div style="flex:1;height:8px;background:#F3EAE0;border-radius:4px;overflow:hidden;">
              <div style="width:${Math.min(100, pct)}%;height:100%;background:${col};"></div>
            </div>
            <b style="font-size:12.5px;width:44px;text-align:right;">${pct}%</b>
          </div>
        </td>
        ${showRevPct ? `<td style="font-size:12.5px;color:#5C432D;text-align:right;">${Number(r.pct_revenue || 0)}%</td>` : ""}
      </tr>
    `;
  }).join("");

  return `
    <div class="panel-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <h3 style="margin:0;">${escHtml(title)}</h3>
        <span style="font-size:13px;font-weight:800;color:#4A3525;">合计：${fmtRub(totalRub)}</span>
      </div>
      <div class="mode-split-bar" style="margin-bottom:12px;">${barSegs}</div>
      <div style="overflow-x:auto;">
        <table class="stats-table">
          <thead>
            <tr>
              <th>分类科目</th>
              <th>原币构成</th>
              <th>折合卢布</th>
              <th>占类目比重</th>
              ${showRevPct ? `<th style="text-align:right;">占总营收</th>` : ""}
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
      </div>
    </div>
  `;
}

function renderAovAnalysisCard(d) {
  const s = d.summary || {};
  const aov = d.aov_analysis || {};
  const avgTicket = Number(aov.avg_ticket ?? s.avg_order_value ?? 0);
  const prevTicket = Number(aov.prev_month_avg_ticket ?? s.prev_month_aov ?? 0);
  const mom = aov.mom_change_pct !== undefined && aov.mom_change_pct !== null
    ? Number(aov.mom_change_pct)
    : (prevTicket > 0 ? Number((((avgTicket - prevTicket) / prevTicket) * 100).toFixed(1)) : null);
  const sampleOrders = Number(aov.sample_orders || 0);
  const totalOrders = Number(aov.total_orders ?? s.system_orders ?? 0);
  const byMode = Array.isArray(aov.by_mode) ? aov.by_mode : [];
  const bands = Array.isArray(aov.price_bands) ? aov.price_bands : [];

  const momBadge = mom === null
    ? `<span style="font-size:12px;color:#94a3b8;">上月暂无对比</span>`
    : `<span class="ratio-chip ${mom >= 0 ? "good" : "high"}">${mom >= 0 ? "↑ +" : "↓ "}${mom}% 较上月 (${fmtRub(prevTicket)})</span>`;

  const modeRows = byMode.length > 0
    ? byMode.map(m => `
        <tr>
          <td><strong>${escHtml(m.label)}</strong></td>
          <td>${Number(m.orders || 0)} 单 <span style="font-size:11px;color:#786452;">(${Number(m.pct_orders || 0)}%)</span></td>
          <td style="color:#C86D14;font-weight:800;">${fmtRub(m.avg_ticket)}</td>
          <td style="text-align:right;">${fmtRub(m.revenue)} <span style="font-size:11px;color:#786452;">(${Number(m.pct_revenue || 0)}%)</span></td>
        </tr>
      `).join("")
    : `<tr><td colspan="4" style="text-align:center;color:#786452;">${d._legacy_v14 ? "执行 v15 SQL 后可查看分就餐方式客单价明细" : "该月暂无订单明细样本"}</td></tr>`;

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
    : `<p style="font-size:12.5px;color:#786452;padding:10px 0;">${d._legacy_v14 ? "执行 v15 SQL 后可展示 4 档客单价价格带分布" : "该月暂无可用订单明细（超过 30 天的历史明细会自动归档为日汇总）"}</p>`;

  return `
    <div class="panel-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <div>
          <h3 style="margin:0;">🧾 客单价深度分析（AOV）</h3>
          <div style="font-size:12px;color:#786452;margin-top:2px;">
            系统订单均价 = 系统营业额 ÷ 有效单数（${totalOrders} 单）${sampleOrders > 0 && sampleOrders < totalOrders ? ` · 明细分布基于近 30 天保留的 ${sampleOrders} 笔订单` : ""}
          </div>
        </div>
        <div>${momBadge}</div>
      </div>

      <div class="analytics-kpi-grid" style="margin-bottom:10px;">
        <div class="analytics-kpi">
          <div class="analytics-kpi-lbl">本月平均客单价</div>
          <div class="analytics-kpi-val" style="color:#C86D14;">${fmtRub(avgTicket)}</div>
        </div>
        <div class="analytics-kpi">
          <div class="analytics-kpi-lbl">中位数客单价</div>
          <div class="analytics-kpi-val">${sampleOrders > 0 ? fmtRub(aov.median_ticket) : "-"}</div>
        </div>
        <div class="analytics-kpi">
          <div class="analytics-kpi-lbl">单笔最高 / 最低</div>
          <div class="analytics-kpi-val" style="font-size:16px;">${sampleOrders > 0 ? `${fmtRub(aov.max_ticket)} / ${fmtRub(aov.min_ticket)}` : "-"}</div>
        </div>
        <div class="analytics-kpi">
          <div class="analytics-kpi-lbl">日均单量</div>
          <div class="analytics-kpi-val">${Number(s.avg_daily_orders || 0)} 单/天</div>
        </div>
      </div>

      <div class="aov-two-col">
        <div class="aov-mini-box">
          <div style="font-size:13px;font-weight:800;color:#2C1E14;margin-bottom:8px;">按就餐方式客单价对比</div>
          <div style="overflow-x:auto;">
            <table class="stats-table" style="box-shadow:none;">
              <thead>
                <tr>
                  <th>方式</th>
                  <th>单量</th>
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
          <h3 style="margin:0;">📅 日均营业额 & 周一 ~ 周日对比（备货与排班参考）</h3>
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

function renderDailyProfitChart(dailySeries) {
  const list = Array.isArray(dailySeries) ? dailySeries : [];
  if (!list.length) return `<p style="color:#786452;font-size:13px;">暂无逐日趋势数据</p>`;
  const maxVal = Math.max(100, ...list.map(d => Math.max(Number(d.total_income || 0), Number(d.expense || 0))));
  const W = 680, H = 220, padL = 52, padR = 14, padT = 20, padB = 34;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const step = chartW / list.length;
  const barW = Math.max(3, Math.min(12, step * 0.36));

  let grid = "";
  [0, 0.25, 0.5, 0.75, 1].forEach(r => {
    const y = (padT + chartH * (1 - r)).toFixed(1);
    grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#F3EAE0" stroke-width="1"/>`;
    grid += `<text x="${padL - 6}" y="${Number(y) + 4}" text-anchor="end" font-size="10" fill="#9A8470">${Math.round(maxVal * r)}</text>`;
  });

  let bars = "";
  list.forEach((d, i) => {
    const cx = padL + step * (i + 0.5);
    const inc = Number(d.total_income || 0);
    const exp = Number(d.expense || 0);
    const ord = Number(d.order_count || 0);
    const aov = Number(d.avg_ticket || 0);
    const dbgTxt = d.has_debug ? " [含调试]" : "";
    const incH = inc > 0 ? Math.max(2, (inc / maxVal) * chartH) : 0;
    const expH = exp > 0 ? Math.max(2, (exp / maxVal) * chartH) : 0;
    bars += `<rect x="${(cx - barW - 1).toFixed(1)}" y="${(padT + chartH - incH).toFixed(1)}" width="${barW.toFixed(1)}" height="${incH.toFixed(1)}" rx="2" fill="#16A34A"><title>${d.date}${dbgTxt} 收入: ${fmtRub(inc)} (${ord}单, 客单价 ${fmtRub(aov)})</title></rect>`;
    bars += `<rect x="${(cx + 1).toFixed(1)}" y="${(padT + chartH - expH).toFixed(1)}" width="${barW.toFixed(1)}" height="${expH.toFixed(1)}" rx="2" fill="#DC2626"><title>${d.date}${dbgTxt} 支出: ${fmtRub(exp)} · 净利: ${fmtRub(inc - exp)}</title></rect>`;
    const dayNum = Number(String(d.date).slice(-2));
    if (list.length <= 16 || dayNum === 1 || dayNum % 5 === 0 || i === list.length - 1) {
      bars += `<text x="${cx.toFixed(1)}" y="${padT + chartH + 16}" text-anchor="middle" font-size="10" fill="#5C432D">${dayNum}日</text>`;
    }
  });

  return `
    <div style="display:flex;gap:14px;font-size:12px;margin-bottom:6px;">
      <span><span class="pie-dot" style="background:#16A34A;"></span> 当日总收入 (₽)</span>
      <span><span class="pie-dot" style="background:#DC2626;"></span> 当日总支出 (₽)</span>
    </div>
    <div class="chart-svg-wrap">
      <svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:680px;height:auto;display:block;margin:0 auto;">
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

  const legacyWarnHtml = d._legacy_v14 ? `
    <div class="panel-card" style="background:#FFFBEB;border-color:#F59E0B;color:#92400E;font-size:13px;padding:10px 14px;">
      ⚠️ 检测到数据库仍是 v14 旧版汇总函数：请在 Supabase SQL Editor 执行 <code>supabase_upgrade_v15_finance_debug.sql</code>，以启用<b>调试模式支出入表</b>及<b>分就餐方式/价格带客单价深度分析</b>。
    </div>
  ` : "";

  const debugNoticeHtml = includeTest ? `
    <div class="profit-debug-notice">
      <div>
        <span class="debug-pill-tag" style="margin-right:6px;">🧪 调试模式视图</span>
        <b>当前总表已自动纳入调试数据并标注：</b>
        调试支出 <b>${dbgExpCnt} 笔 (${fmtRub(dbgExpRub)})</b> ·
        调试额外收入 <b>${dbgIncCnt} 笔 (${fmtRub(dbgIncRub)})</b> ·
        调试订单 <b>${dbgOrdersCnt} 单 (${fmtRub(dbgOrdersRev)})</b>。
      </div>
      <span style="font-size:12px;color:#6D28D9;">退出顶部「调试模式」即恢复纯净正式账表</span>
    </div>
  ` : "";

  const monthRows = (d.monthly_history || []).map(m => {
    const mNet = Number(m.net_profit || 0);
    return `
      <tr style="${m.month_key === d.month_key ? "background:#FDF3E1;font-weight:700;" : ""}">
        <td>
          <a href="javascript:void(0)" onclick="loadFinanceProfitSummary('${escHtml(m.month_key)}')" style="color:#C86D14;text-decoration:underline;">${escHtml(m.month_key)}</a>
          ${includeTest && m.has_debug ? ` <span class="debug-inline-badge">🧪 调试</span>` : ""}
        </td>
        <td>1¥ = ${m.month_rate}₽ ${m.has_custom_rate ? '<span style="font-size:11px;color:#15803D;">(专属)</span>' : '<span style="font-size:11px;color:#94a3b8;">(默认)</span>'}</td>
        <td style="color:#15803D;">${fmtRub(m.total_income)}</td>
        <td>${m.avg_daily_revenue !== undefined ? fmtRub(m.avg_daily_revenue) : "-"}</td>
        <td>${m.avg_order_value !== undefined ? fmtRub(m.avg_order_value) : "-"}</td>
        <td style="color:#B91C1C;">${fmtRub(m.expense)}<div style="font-size:11px;color:#786452;">${fmtMoney(m.exp_rub_orig)}₽ + ${fmtMoney(m.exp_cny_orig)}¥</div></td>
        <td>${m.expense_ratio_pct !== undefined ? `${Number(m.expense_ratio_pct)}%` : "-"}</td>
        <td style="color:${mNet >= 0 ? "#15803D" : "#B91C1C"};font-weight:800;">${mNet >= 0 ? "+" : ""}${fmtRub(mNet)}</td>
        <td style="color:${Number(m.margin_pct || 0) >= 0 ? "#15803D" : "#B91C1C"};font-weight:800;">${Number(m.margin_pct || 0)}%</td>
      </tr>
    `;
  }).join("");

  bodyEl.innerHTML = `
    ${legacyWarnHtml}
    ${debugNoticeHtml}

    <div class="panel-card" style="background:#FFFBF4;border:1.5px solid #E5C9A8;padding:12px 16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <div>
          <strong style="font-size:14.5px;color:#4A3525;">💱 ${escHtml(d.month_key)} 月折算汇率（默认全部以卢布 ₽ 呈现）</strong>
          <div style="font-size:12px;color:#786452;margin-top:2px;">
            统计区间：${escHtml(d.start_date)} ~ ${escHtml(d.end_date)} ·
            当前生效：<b>1 ¥ = ${d.month_rate} ₽</b>（${hasCustomRate ? "已设本月专属汇率" : "沿用全局默认汇率"}）
          </div>
        </div>
        ${canRate ? `
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <span style="font-size:12.5px;font-weight:700;">1 ¥ =</span>
            <input id="profitMonthRateInput" type="number" step="0.01" min="0.1" value="${Number(d.month_rate || 12)}" style="width:86px;padding:6px 8px;border:1px solid #DECBB4;border-radius:7px;font-weight:700;" />
            <span style="font-size:12.5px;font-weight:700;">₽</span>
            <button type="button" class="btn btn-amber" style="padding:6px 12px;font-size:12.5px;" onclick="applyProfitMonthRateFromBar()">保存并重算本月人民币账目</button>
          </div>
        ` : ""}
      </div>
    </div>

    <!-- 1. 核心经营 6 维 KPI -->
    <div class="profit-kpi-grid">
      <div class="profit-kpi-card" style="border-left-color:#C86D14;">
        <div class="analytics-kpi-lbl">本月总营业额（卢布口径） ${includeTest && (dbgOrdersRev > 0 || dbgIncRub > 0) ? '<span class="debug-inline-badge">🧪 含调试</span>' : ""}</div>
        <div class="analytics-kpi-val" style="color:#C86D14;">${fmtRub(s.total_income_rub)}</div>
        <div class="profit-kpi-sub">系统订单 ${fmtRub(s.system_revenue)} (${s.system_orders || 0}单) + 账本收入 ${fmtRub(s.extra_income_rub)}</div>
      </div>

      <div class="profit-kpi-card" style="border-left-color:#0EA5E9;">
        <div class="analytics-kpi-lbl">日均营业额（按有效营业日）</div>
        <div class="analytics-kpi-val" style="color:#0369A1;">${fmtRub(s.avg_daily_revenue)}</div>
        <div class="profit-kpi-sub">有效营业 <b>${s.active_days || 0}</b> 天${s.elapsed_days ? `（当月已过 ${s.elapsed_days} 天）` : ""} · 日均 <b>${Number(s.avg_daily_orders || 0)} 单</b></div>
      </div>

      <div class="profit-kpi-card" style="border-left-color:#8B5CF6;">
        <div class="analytics-kpi-lbl">平均客单价（AOV）</div>
        <div class="analytics-kpi-val" style="color:#6D28D9;">${fmtRub(s.avg_order_value)}</div>
        <div class="profit-kpi-sub">系统单量 ${s.system_orders || 0} 单${s.prev_month_aov > 0 ? ` · 上月 ${fmtRub(s.prev_month_aov)}` : ""}</div>
      </div>

      <div class="profit-kpi-card" style="border-left-color:#B91C1C;">
        <div class="analytics-kpi-lbl">本月总支出（卢布口径） ${includeTest && dbgExpRub > 0 ? '<span class="debug-inline-badge">🧪 含调试</span>' : ""}</div>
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
    ${renderCategoryBreakdownCard("📈 收入分门别类统计与占比（系统营收 + 额外收入）", d.income_by_category, Number(s.total_income_rub || 0), "pct_income", 2, false, includeTest)}
    ${renderCategoryBreakdownCard("💳 支付渠道支出分布与占比", (d.channel_breakdown || []).map(c => ({ ...c, category: c.channel })), Number(s.total_expense_rub || 0), "pct", 4, true, includeTest)}

    <!-- 6. 逐日与近 6 个月趋势 -->
    <div class="panel-card">
      <h3>📊 本月每日收支对比趋势（卢布 ₽）</h3>
      ${renderDailyProfitChart(d.daily_series)}
    </div>

    <div class="panel-card">
      <h3>🗓️ 近 6 个月经营汇总对比（每月独立汇率 · 卢布口径）</h3>
      <div style="overflow-x:auto;">
        <table class="stats-table">
          <thead>
            <tr>
              <th>月份</th>
              <th>当月汇率</th>
              <th>总营业额</th>
              <th>日均营业额</th>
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
    </div>
  `;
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
  const md = [
    head,
    `> 统计区间：${d.start_date} ~ ${d.end_date} · 汇率 1¥ = ${d.month_rate}₽`,
    `> 总营业额：**${fmtRub(s.total_income_rub)}**（日均 **${fmtRub(s.avg_daily_revenue)}** · 客单价 **${fmtRub(s.avg_order_value)}**）`,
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
      alert(`未推送：${out.reason}\n\n请先在 Supabase Secrets 配置对应的 Webhook URL。`);
    } else {
      alert(`✅ 已成功推送到${effectiveIsTest ? "【调试测试群】" : "【采购/财务群】"}！`);
    }
  } catch (e) {
    alert("推送失败：" + (e.message || ""));
  }
}
