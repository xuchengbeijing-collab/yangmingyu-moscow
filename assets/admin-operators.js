// ================= 店主 & 运营账户权限管理 (RBAC) =================
//
// 设计原则（前端只负责“体验”，真正的拦截在数据库 v11 脚本里）：
//   1. 整个模块一项权限都没有         → 主标签页直接隐藏
//   2. “查看类”权限（营业额、历史单等）→ 没权限就隐藏对应子页 / 数据块（保护隐私，也不加载数据）
//   3. “操作类”权限（在能看到的页面里） → 按钮保留但置灰带锁，点击提示“没有权限，请联系店主处理”
//   4. 运营账户管理                   → 只有店主看得到，不可下放
//
// 权限等级：view 查看 / operate 日常操作 / config 配置 / money 涉及资金 / danger 删除作废

const PERM_LEVELS = {
  view: { label: "查看", cls: "lv-view" },
  operate: { label: "日常操作", cls: "lv-operate" },
  config: { label: "配置", cls: "lv-config" },
  money: { label: "涉及资金", cls: "lv-money" },
  danger: { label: "高危", cls: "lv-danger" }
};

const ADMIN_PERMISSION_GROUPS = [
  {
    group: "订单与客流",
    items: [
      { key: "orders_view_today", label: "查看今日订单", level: "view", hint: "含顾客电话与送餐地址" },
      { key: "orders_view_today_sum", label: "查看今日营业额汇总", level: "view", deps: ["orders_view_today"] },
      { key: "orders_complete", label: "完成订单（出餐）", level: "operate", deps: ["orders_view_today"] },
      { key: "orders_confirm_pay", label: "确认收款 / 解锁抽奖", level: "money", deps: ["orders_view_today"] },
      { key: "orders_cancel", label: "取消 / 作废订单", level: "danger", deps: ["orders_view_today"] },
      { key: "orders_view_history", label: "查看历史订单（近30天）", level: "view" },
      { key: "orders_view_analytics", label: "查看统计分析与红黑榜", level: "view" },
      { key: "orders_cleanup_debug", label: "清理调试测试单", level: "danger", deps: ["orders_view_today"] }
    ]
  },
  {
    group: "收支与利润",
    items: [
      { key: "orders_view_daily", label: "查看每日营业额", level: "view" },
      { key: "accounting_submit", label: "使用 AI 记账台（文本/语音/识图/企微拉取）并提交入账", level: "operate" },
      { key: "accounting_view_list", label: "查看全店收支流水台账与导出 Excel", level: "view" },
      { key: "accounting_edit_delete", label: "修改或删除已入账的收支流水", level: "danger" },
      { key: "accounting_view_profit", label: "查看经营利润总表与各项支出占比", level: "view", hint: "含全店营收与净利润" },
      { key: "accounting_manage_rates", label: "设置每月记账汇率并重算当月账目", level: "money" }
    ]
  },
  {
    group: "菜单管理",
    items: [
      { key: "menu_view", label: "查看已有菜品", level: "view" },
      { key: "menu_toggle_avail", label: "切换在售 / 售罄（沽清）", level: "operate", deps: ["menu_view"] },
      { key: "menu_sort", label: "调整分类与菜品排序", level: "operate", deps: ["menu_view"] },
      { key: "menu_edit", label: "编辑菜品（名称、图片、简介、标签、分类）", level: "config", deps: ["menu_view"] },
      { key: "menu_edit_price", label: "修改菜品价格 / 新增菜品", level: "money", deps: ["menu_edit"], hint: "新增菜品也会设定价格，需同时开通" },
      { key: "menu_delete", label: "删除菜品", level: "danger", deps: ["menu_view"] }
    ]
  },
  {
    group: "会员与营销 · 会员储值",
    items: [
      { key: "members_view", label: "查看与搜索会员（含手机号、余额）", level: "view" },
      { key: "members_view_kpi", label: "查看顶部总储值 / 实充 / 消费统计", level: "view", deps: ["members_view"] },
      { key: "members_view_tx", label: "查看会员消费记录", level: "view", deps: ["members_view"] },
      { key: "members_consume", label: "会员消费扣款", level: "money", deps: ["members_view"] },
      { key: "members_add_edit", label: "新增会员、编辑资料与折扣", level: "config", deps: ["members_view"] },
      { key: "members_recharge", label: "会员充值（实收金额）", level: "money", deps: ["members_view"] },
      { key: "members_gift", label: "赠送金额（充送活动）", level: "danger", deps: ["members_view"], hint: "赠送 = 凭空增加余额，建议只给店长" },
      { key: "members_delete", label: "删除会员（含余额与流水）", level: "danger", deps: ["members_view"] }
    ]
  },
  {
    group: "会员与营销 · 抽奖与验券",
    items: [
      { key: "promo_scan", label: "扫码 / 输入券码核销", level: "operate", hint: "看不到奖池里未发出的券码" },
      { key: "promo_toggle_lottery", label: "开关抽奖活动、设置抽奖门槛", level: "config" },
      { key: "promo_manage_prizes", label: "新增 / 修改奖项与中奖概率", level: "money" },
      { key: "promo_generate_coupons", label: "预生成奖券放入奖池", level: "money" },
      { key: "promo_delete", label: "删除奖项 / 移除奖池券", level: "danger" }
    ]
  },
  {
    group: "门店与系统设置",
    items: [
      { key: "settings_store_info", label: "修改门店信息、速递坐标、店主微信码", level: "config" },
      { key: "settings_brand_icon", label: "上传 / 恢复品牌吉祥物图标", level: "config" },
      { key: "settings_rate_fee", label: "修改点餐实时汇率与打包费", level: "money" },
      { key: "settings_pay_config", label: "修改收款码、收款账户与 AI 核验收款人", level: "danger", hint: "可被用来把顾客付款转到别人账户，务必谨慎" },
      { key: "settings_debug_pwd", label: "修改顾客端调试者模式密码", level: "config" }
    ]
  }
];

// 店主专属、不可下放的能力（仅展示说明，不提供勾选）
const OWNER_ONLY_ABILITIES = [
  "运营账户的新增、删除、停用、重置密码与权限分配",
  "会员退款 / 手工调账",
  "修改订单内容（金额、菜品等）与删除正式订单",
  "未在上方列出的其他系统配置"
];

const ALL_PERM_ITEMS = ADMIN_PERMISSION_GROUPS.flatMap(g => g.items);
const ALL_PERM_KEYS = ALL_PERM_ITEMS.map(i => i.key);
const PERM_ITEM_MAP = new Map(ALL_PERM_ITEMS.map(i => [i.key, i]));

// 常用岗位模板（套用后仍可逐项微调）
const PERM_PRESETS = [
  {
    id: "kitchen",
    label: "后厨 / 出餐",
    desc: "看今日订单、出餐完成、沽清菜品",
    keys: ["orders_view_today", "orders_complete", "menu_view", "menu_toggle_avail"]
  },
  {
    id: "cashier",
    label: "收银 / 前台",
    desc: "接单收款、核销奖券、会员扣款",
    keys: [
      "orders_view_today", "orders_complete", "orders_confirm_pay",
      "menu_view", "menu_toggle_avail",
      "promo_scan",
      "members_view", "members_view_tx", "members_consume"
    ]
  },
  {
    id: "manager",
    label: "店长",
    desc: "除删除类、赠送、收款码与调试密码外的全部权限",
    keys: ALL_PERM_KEYS.filter(k => ![
      "orders_cleanup_debug", "menu_delete", "promo_delete", "members_delete",
      "members_gift", "settings_pay_config", "settings_debug_pwd"
    ].includes(k))
  },
  {
    id: "auditor",
    label: "查账（只读）",
    desc: "只能看订单、营业额、统计与会员，不能做任何修改",
    keys: ALL_PERM_ITEMS.filter(i => i.level === "view").map(i => i.key)
  }
];

let currentAdminProfile = { role: "operator", display_name: "", email: "", permissions: {}, is_active: false, rbac_ready: false };
let adminOperatorsList = [];
let editingOperatorId = null;
let editingOperatorOriginalPerms = {};

// ---------------- 基础判断 ----------------
function isOwner() {
  return Boolean(currentAdminProfile && currentAdminProfile.role === "owner" && currentAdminProfile.is_active !== false);
}

function hasPerm(permKey) {
  if (permKey === "__owner__") return isOwner();
  if (isOwner()) return true;
  if (!currentAdminProfile || !currentAdminProfile.is_active) return false;
  return Boolean(currentAdminProfile.permissions && currentAdminProfile.permissions[permKey] === true);
}

// spec 支持："a"、"a|b"（任一）、"a&b"（全部）
function hasPermSpec(spec) {
  if (!spec) return true;
  if (spec.includes("&")) return spec.split("&").every(k => hasPerm(k.trim()));
  return spec.split("|").some(k => hasPerm(k.trim()));
}

function getPermLabel(permKey) {
  if (permKey === "__owner__") return "运营账户管理（仅店主）";
  const it = PERM_ITEM_MAP.get(permKey);
  return it ? it.label : permKey;
}

function getPermSpecLabel(spec) {
  const keys = spec.split(/[|&]/).map(s => s.trim()).filter(Boolean);
  const missing = keys.filter(k => !hasPerm(k));
  return (missing.length ? missing : keys).map(getPermLabel).join("、");
}

function showPermDenied(label) {
  alert(`没有权限：${label}\n\n请联系店主开通后再操作。`);
}

function requirePerm(permKey, label) {
  if (hasPermSpec(permKey)) return true;
  showPermDenied(label || getPermSpecLabel(permKey));
  return false;
}

// ---------------- 登录后读取本账号角色与权限 ----------------
async function loadMyAdminProfile() {
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/get_my_admin_profile`, {
      method: "POST",
      headers: HEADERS,
      body: "{}"
    });
    if (res.status === 404) {
      // 尚未执行 v10 权限脚本：沿用旧版“单店主”模式
      currentAdminProfile = { role: "owner", display_name: "店主", email: (authSession && authSession.email) || "", permissions: {}, is_active: true, rbac_ready: false };
      return { ok: true, profile: currentAdminProfile };
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) {
      return { ok: false, error: (data && (data.error || data.message)) || "该账号未开通后台权限，请联系店主处理" };
    }
    currentAdminProfile = {
      user_id: data.user_id,
      email: data.email || (authSession && authSession.email) || "",
      display_name: data.display_name || "",
      role: data.role === "owner" ? "owner" : "operator",
      is_active: data.is_active !== false,
      permissions: (data.permissions && typeof data.permissions === "object") ? data.permissions : {},
      rbac_ready: true
    };
    return { ok: true, profile: currentAdminProfile };
  } catch (e) {
    // 网络异常时不能“默认当成店主”，宁可让对方稍后重试
    return { ok: false, error: "网络异常，暂时无法校验账号权限，请稍后重新登录" };
  }
}

// ---------------- 页面可见性（看不到的部分） ----------------
function setShown(id, show) {
  const el = document.getElementById(id);
  if (el) el.style.display = show ? "" : "none";
}

function isShown(id) {
  const el = document.getElementById(id);
  return Boolean(el) && el.style.display !== "none";
}

// 子页切换时，若目标子页无权限，自动落到第一个可见子页
function resolveAllowedSub(keys, idOf, requested) {
  if (isShown(idOf(requested))) return requested;
  return keys.find(k => isShown(idOf(k))) || requested;
}

const MAIN_TABS = ["orders", "finance", "menu", "crm", "settings"];
const BUSINESS_TABS = ["orders", "finance", "menu", "crm", "settings"];

function resolveAllowedMainTab(requested) {
  const idOf = k => "tab" + k.charAt(0).toUpperCase() + k.slice(1);
  if (isShown(idOf(requested))) return requested;
  return MAIN_TABS.find(k => isShown(idOf(k))) || null;
}

function showNoPermNotice(show) {
  let el = document.getElementById("noPermNotice");
  if (!el && show) {
    const wrap = document.querySelector("#appView .wrap");
    if (!wrap) return;
    el = document.createElement("div");
    el.id = "noPermNotice";
    el.className = "panel-card";
    el.style.cssText = "text-align:center;color:#786452;padding:24px 16px;";
    el.innerHTML = `<h3 style="margin-bottom:6px;">${pencilIcon("shield")} 当前账号还没有任何业务权限</h3><p style="font-size:13px;">请联系店主在「门店与系统 → 员工与权限」中为你勾选需要的权限，开通后重新登录即可；你仍可点击右上角账号修改登录密码。</p>`;
    wrap.prepend(el);
  }
  if (el) el.style.display = show ? "block" : "none";
}

function applyAdminPermissionsUI() {
  const activeUser = Boolean(currentAdminProfile && currentAdminProfile.is_active !== false);
  const emailEl = document.getElementById("adminUserEmail");
  const roleBadge = document.getElementById("adminRoleBadge");
  if (emailEl) {
    emailEl.textContent = currentAdminProfile.display_name
      ? `${currentAdminProfile.display_name} (${currentAdminProfile.email || ""})`
      : (currentAdminProfile.email || "");
  }
  if (roleBadge) {
    roleBadge.className = `role-badge ${isOwner() ? "owner" : "operator"}`;
    roleBadge.textContent = isOwner() ? "店主" : "运营";
  }

  setShown("adminAccountChipBtn", activeUser);

  // 1. 订单与客流
  const canToday = hasPermSpec("orders_view_today|orders_confirm_pay|orders_complete|orders_cancel");
  setShown("subTabToday", canToday);
  setShown("subTabHistory", hasPerm("orders_view_history"));
  setShown("subTabAnalytics", hasPerm("orders_view_analytics"));
  setShown("todayStatsBar", hasPerm("orders_view_today_sum"));
  setShown("tabOrders", canToday || hasPermSpec("orders_view_history|orders_view_analytics"));

  // 2. 收支与利润
  setShown("subTabFinanceProfit", hasPerm("accounting_view_profit"));
  setShown("subTabFinanceIncome", hasPermSpec("orders_view_daily|accounting_view_profit|accounting_view_list"));
  setShown("subTabFinanceAi", hasPerm("accounting_submit"));
  setShown("subTabFinanceLedger", hasPermSpec("accounting_view_list|accounting_submit|accounting_edit_delete"));
  setShown("btnQuickSetMonthRate", hasPerm("accounting_manage_rates"));
  setShown("tabFinance", hasPermSpec("orders_view_daily|accounting_submit|accounting_view_list|accounting_edit_delete|accounting_view_profit"));

  // 3. 菜单管理
  setShown("subTabExistingMenu", hasPermSpec("menu_view|menu_toggle_avail|menu_sort|menu_edit|menu_delete"));
  setShown("subTabAddMenu", hasPermSpec("menu_edit&menu_edit_price"));
  setShown("tabMenu", hasPermSpec("menu_view|menu_toggle_avail|menu_sort|menu_edit|menu_delete"));

  // 4. 会员与营销
  const canMembers = hasPermSpec("members_view|members_consume|members_recharge|members_gift|members_add_edit");
  const canScan = hasPerm("promo_scan");
  const canLottery = hasPermSpec("promo_toggle_lottery|promo_manage_prizes|promo_generate_coupons|promo_delete");
  setShown("membersKpiBar", hasPerm("members_view_kpi"));
  setShown("btnMemberOwnerTools", isOwner());
  if (!isOwner()) {
    const memDrawer = document.getElementById("memberOwnerToolsDrawer");
    if (memDrawer) memDrawer.style.display = "none";
  }
  setShown("subTabMembers", canMembers);
  setShown("subTabScan", canScan);
  setShown("topScanShortcutBtn", canScan);
  setShown("subTabLottery", canLottery);
  setShown("tabCrm", canMembers || canScan || canLottery);

  // 5. 门店与系统
  const canStoreInfo = hasPerm("settings_store_info");
  const canBrandIcon = hasPerm("settings_brand_icon");
  const canPayConfig = hasPermSpec("settings_pay_config|settings_rate_fee");
  const canDebugPwd = hasPerm("settings_debug_pwd");
  const canDebugToggle = isOwner() || canDebugPwd || hasPerm("orders_cleanup_debug");
  setShown("storeBasicInfoCard", canStoreInfo);
  setShown("brandIconCard", canBrandIcon);
  setShown("subTabStoreInfo", canStoreInfo || canBrandIcon);
  setShown("subTabPayConfig", canPayConfig);
  setShown("subTabReceiptPrint", isOwner() || canStoreInfo);
  setShown("subTabStaffPerms", isOwner());
  setShown("sysAiDebugModule", canDebugToggle);
  setShown("sysAiDebugToggleRow", canDebugToggle);
  setShown("securityDebugSubSection", canDebugPwd);
  setShown("aiModelsSubSection", isOwner());
  setShown("systemInitSubSection", isOwner());
  if (!isOwner()) {
    ["sysAiAiBody", "sysAiInitBody"].forEach(id => {
      const b = document.getElementById(id);
      if (b) b.style.display = "none";
    });
  }
  setShown("subTabSystemAi", isOwner() || canDebugToggle);
  setShown("tabSettings", isOwner() || canStoreInfo || canBrandIcon || canPayConfig || canDebugToggle);

  const hasAnyBusinessTab = BUSINESS_TABS.some(k => isShown("tab" + k.charAt(0).toUpperCase() + k.slice(1)));
  showNoPermNotice(activeUser && !isOwner() && !hasAnyBusinessTab);
  refreshPermLocks();
  renderAccountProfileCard();
  initPasswordEyeButtons();
}

// ---------------- 操作类权限：置灰 + 点击提示 ----------------
// 根据内联事件里调用的函数名推断所需权限，集中维护，无需改动各处按钮模板
const SETTING_KEY_PERM = {
  host_qr_url: "settings_store_info",
  mascot_url: "settings_brand_icon",
  wechat_pay_qr_url: "settings_pay_config",
  alipay_qr_url: "settings_pay_config",
  bank_qr_url: "settings_pay_config"
};

const HANDLER_PERM_RULES = [
  // 订单
  [/\bconfirmOrderPaid\(/, "orders_confirm_pay"],
  [/\bsetOrderStatus\([^)]*'cancelled'/, "orders_cancel"],
  [/\bsetOrderStatus\(/, "orders_complete"],
  [/\bcleanupDebugOrders\(/, "orders_cleanup_debug"],
  [/\btoggleAdminDebugMode\(/, "orders_cleanup_debug|settings_debug_pwd"],
  // 菜单
  [/\btoggleMenu\(/, "menu_toggle_avail"],
  [/\bnudgeDomItem\(/, "menu_sort"],
  [/\bdeleteMenu\(/, "menu_delete"],
  [/\baddMenuItem\(/, "menu_edit&menu_edit_price"],
  [/\b(openEditMenu|saveEditMenu|copyMenuToForm|toggleMenuField|toggleCategoryStats|openRenameCatModal|saveRenameCategory|aiTranslateMenuForm|aiTranslateRenameCategory|handleDishFileUpload|toggleVoiceDishCapture|parseVoiceDishText|batchGenerateMissingDescriptions)\(/, "menu_edit"],
  [/\bbumpAdminMenuVersion\(/, "menu_view|menu_toggle_avail|menu_sort|menu_edit"],
  // 抽奖与验券
  [/\b(confirmRedeemCoupon|startQrScanner|verifyCouponInput)\(/, "promo_scan"],
  [/\b(toggleLotteryEnabled|saveShopPromoSettings)\(/, "promo_toggle_lottery"],
  [/\b(savePrizeProb|togglePrizeActive|addPrizeTier|fillPresetPrize)\(/, "promo_manage_prizes"],
  [/\bgenerateCouponBatch\(/, "promo_generate_coupons"],
  [/\b(deletePrizeTier|deletePoolCoupon)\(/, "promo_delete"],
  // 会员
  [/\bopenMemberAdjustModal\([^)]*'adjust'/, "__owner__"],
  [/\bopenMemberAdjustModal\([^)]*'recharge'/, "members_recharge|members_gift"],
  [/\b(openMemberCouponModal|grantCouponToMember)\(/, "promo_generate_coupons|members_gift|members_add_edit|members_recharge"],
  [/\b(openMemberAdjustModal|quickMemberConsume)\(/, "members_consume"],
  [/\bopenMemberTxModal\(/, "members_view_tx"],
  [/\b(openAddMemberModal|openEditMemberModal|saveMemberForm)\(/, "members_add_edit"],
  [/\bdeleteMember\(/, "members_delete"],
  // 运营账户、POS 离线端权限、期初初始化/历史清零与 AI 模型配置（仅店主）
  [/\b(toggleMemberOwnerTools|submitBatchMemberInit|openOwnerSystemInitModal|submitOwnerSystemInit)\(/, "__owner__"],
  // 收支记账与利润
  [/\b(handleSmartVoiceOrTextAccounting|parseAccountingTextBatch|toggleAccountingVoiceCapture|pullAndParseWecomInbox|parseSelectedWecomInbox|ignoreWecomInboxItem|insertSampleWecomMessage|confirmAllAccountingDrafts)\(/, "accounting_submit"],
  [/\bcleanupDebugAccountingEntries\(/, "accounting_submit|accounting_edit_delete"],
  [/\b(openEditAccountingModal|saveEditAccountingModal|deleteAccountingEntry)\(/, "accounting_edit_delete"],
  [/\b(quickSetMonthRateFromAiBar|applyProfitMonthRateFromBar|saveMonthlyAccountingRate)\(/, "accounting_manage_rates"],
  [/\b(loadFinanceProfitSummary|selectProfitQuickMonth|setFinanceWeekdayRange|pushFinanceReportToWecom)\(/, "accounting_view_profit"],
  // 设置
  [/\b(?:uploadStaticSettingImage|resetStaticSettingImage)\((?:this,\s*)?'(\w+)'/, m => SETTING_KEY_PERM[m[1]] || "__owner__"],
  [/\b(saveStoreBasicSettings|saveReceiptTemplateSettings)\(/, "settings_store_info"],
  [/\b(saveRate|savePackagingFee)\(/, "settings_rate_fee"],
  [/\bsaveAssetsTextSettings\(/, "settings_pay_config"],
  [/\bsaveDebugPassword\(/, "settings_debug_pwd"],
  // 运营账户、POS 离线端权限与 AI 模型配置（仅店主）
  [/\b(openCreateOperatorModal|openEditOperatorModal|openOwnerSelfEditModal|saveOwnerSelfEdit|saveOperatorForm|toggleOperatorActive|resetOperatorPassword|deleteOperatorAccount|loadPosOfflinePermsAdmin|applyPosOfflinePreset|savePosOfflinePerms|loadAiProvidersAdmin|openAiProviderModal|saveAiProviderForm|toggleAiProviderEnabled|moveAiProvider|deleteAiProvider|testAiProviderCard|discoverModelsInModal|testAiProviderInModal)\(/, "__owner__"]
];

function permSpecForCode(code) {
  if (!code) return null;
  for (const [re, perm] of HANDLER_PERM_RULES) {
    const m = code.match(re);
    if (m) return typeof perm === "function" ? perm(m) : perm;
  }
  return null;
}

// 返回元素对应的权限要求（只看最内层带事件的元素）
function permSpecForElement(el, eventType) {
  if (!el || el.nodeType !== 1) return null;
  if (el.matches(".dish-drag-handle, .cat-drag-handle")) return "menu_sort";
  if (eventType === "keydown") return permSpecForCode(el.getAttribute("onkeydown"));
  if (el.tagName === "LABEL") {
    const fileInput = el.querySelector("input[type=file][onchange]");
    if (fileInput) return permSpecForCode(fileInput.getAttribute("onchange"));
  }
  if (el.tagName === "INPUT" && el.type === "file" && el.hasAttribute("onchange")) {
    return permSpecForCode(el.getAttribute("onchange"));
  }
  return permSpecForCode(el.getAttribute("onclick"));
}

function findGatedElement(target, eventType) {
  let el = target && target.nodeType === 1 ? target : (target && target.parentElement);
  while (el && el !== document.body) {
    if (el.matches(".dish-drag-handle, .cat-drag-handle")) return el;
    if (eventType === "keydown") {
      if (el.hasAttribute("onkeydown")) return el;
    } else if (el.hasAttribute("onclick") || el.tagName === "LABEL") {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

function permGateHandler(e) {
  if (!currentAdminProfile || isOwner()) return;
  if (e.type === "keydown" && e.key !== "Enter") return;
  const el = findGatedElement(e.target, e.type);
  if (!el) return;
  const spec = permSpecForElement(el, e.type);
  if (!spec || hasPermSpec(spec)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.type !== "pointerdown") showPermDenied(getPermSpecLabel(spec));
}

["click", "pointerdown", "keydown"].forEach(type => {
  document.addEventListener(type, permGateHandler, true);
});

// 给受限按钮加锁样式（列表经常重新渲染，用 MutationObserver 统一处理）
let permLockScheduled = false;

function refreshPermLocks() {
  permLockScheduled = false;
  const root = document.getElementById("appView");
  if (!root) return;
  const owner = isOwner();
  root.querySelectorAll("[onclick], label.upload-btn, .dish-drag-handle, .cat-drag-handle").forEach(el => {
    const spec = owner ? null : permSpecForElement(el, "click");
    const locked = Boolean(spec) && !hasPermSpec(spec);
    if (el.classList.contains("perm-locked") !== locked) el.classList.toggle("perm-locked", locked);
    if (locked) {
      const tip = `没有权限：${getPermSpecLabel(spec)}（请联系店主开通）`;
      if (el.title !== tip) el.title = tip;
    } else if (el.title && el.title.startsWith("没有权限：")) {
      el.title = "";
    }
  });
  root.querySelectorAll("input[type=file][onchange]").forEach(inp => {
    const spec = owner ? null : permSpecForCode(inp.getAttribute("onchange"));
    inp.disabled = Boolean(spec) && !hasPermSpec(spec);
  });
  // 没有改价权限：价格输入框只读
  const canPrice = hasPerm("menu_edit_price");
  ["ePrice", "mPrice"].forEach(id => {
    const inp = document.getElementById(id);
    if (!inp) return;
    inp.readOnly = !canPrice;
    inp.classList.toggle("perm-locked-input", !canPrice);
    inp.title = canPrice ? "" : "没有权限：修改菜品价格（请联系店主开通）";
  });
}

function schedulePermLocks() {
  if (permLockScheduled) return;
  permLockScheduled = true;
  requestAnimationFrame(refreshPermLocks);
}

if (typeof MutationObserver === "function") {
  const startObserver = () => {
    const root = document.getElementById("appView");
    if (!root) return;
    new MutationObserver(schedulePermLocks).observe(root, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startObserver);
  else startObserver();
}

// ---------------- 权限依赖（勾选子项自动勾上前置项） ----------------
function permDependents(key) {
  return ALL_PERM_ITEMS.filter(i => (i.deps || []).includes(key)).map(i => i.key);
}

function normalizePerms(perms) {
  const out = {};
  ALL_PERM_KEYS.forEach(k => { out[k] = perms[k] === true; });
  let changed = true;
  while (changed) {
    changed = false;
    ALL_PERM_ITEMS.forEach(it => {
      if (out[it.key]) {
        (it.deps || []).forEach(d => {
          if (!out[d]) { out[d] = true; changed = true; }
        });
      }
    });
  }
  return out;
}

function onPermCheckboxChange(cb) {
  const key = cb.dataset.perm;
  if (cb.checked) {
    const stack = [...((PERM_ITEM_MAP.get(key) || {}).deps || [])];
    while (stack.length) {
      const d = stack.pop();
      const el = document.querySelector(`.op-perm-cb[data-perm="${d}"]`);
      if (el && !el.checked) {
        el.checked = true;
        stack.push(...((PERM_ITEM_MAP.get(d) || {}).deps || []));
      }
    }
  } else {
    const stack = permDependents(key);
    while (stack.length) {
      const d = stack.pop();
      const el = document.querySelector(`.op-perm-cb[data-perm="${d}"]`);
      if (el && el.checked) {
        el.checked = false;
        stack.push(...permDependents(d));
      }
    }
  }
  updatePermSummary();
}

function updatePermSummary() {
  const el = document.getElementById("opPermSummary");
  if (!el) return;
  const perms = collectOperatorPermissionsFromModal();
  const on = ALL_PERM_KEYS.filter(k => perms[k]);
  const risky = on.filter(k => ["money", "danger"].includes((PERM_ITEM_MAP.get(k) || {}).level));
  el.innerHTML = `已勾选 <b>${on.length}</b> / ${ALL_PERM_KEYS.length} 项${risky.length ? `，其中 <b style="color:#B91C1C;">${risky.length}</b> 项涉及资金或高危` : ""}`;
}

// ---------------- 运营账户列表 ----------------
function countEnabledPerms(perms) {
  if (!perms || typeof perms !== "object") return 0;
  return ALL_PERM_KEYS.filter(k => perms[k] === true).length;
}

// 若权限组合恰好等于某个岗位模板，列表里显示模板名，方便店主一眼看懂
function matchPresetLabel(perms) {
  const on = ALL_PERM_KEYS.filter(k => perms && perms[k] === true);
  const preset = PERM_PRESETS.find(p => {
    const full = normalizePerms(Object.fromEntries(p.keys.map(k => [k, true])));
    const fullOn = ALL_PERM_KEYS.filter(k => full[k]);
    return fullOn.length === on.length && fullOn.every(k => on.includes(k));
  });
  return preset ? preset.label : "";
}

async function loadOperatorsAdmin() {
  if (!isOwner()) return;
  const listEl = document.getElementById("operatorsListContainer");
  if (!listEl) return;
  listEl.innerHTML = `<div class="panel-card" style="color:#64748b;">正在加载运营账户列表...</div>`;

  try {
    const res = await authFetch(`${SUPABASE_URL}/admin_accounts?select=*&order=created_at.asc`, { headers: HEADERS });
    if (res.status === 404 || res.status === 400) {
      listEl.innerHTML = `
        <div class="panel-card" style="border-color:#F59E0B;background:#FFFBEB;">
          <h3>${pencilIcon("alert")} 尚未开启运营账户权限管理</h3>
          <p style="font-size:13px;color:#78350F;line-height:1.7;">
            1. 在 Supabase Dashboard → <b>SQL Editor</b> 依次执行 <code>supabase_upgrade_v10_rbac.sql</code> 与 <code>supabase_upgrade_v11_rbac_hardening.sql</code>（v11 里先把 <code>v_owner_emails</code> 改成店主邮箱列表）；<br/>
            2. 在 Supabase Dashboard → <b>Edge Functions</b> 部署 <code>manage-operators</code>（代码位于 <code>supabase/functions/manage-operators/index.ts</code>），即可在后台直接新增 / 删除运营账号。
          </p>
        </div>
      `;
      return;
    }
    const rows = await res.json();
    if (!Array.isArray(rows)) {
      listEl.innerHTML = `<div class="panel-card" style="color:#b91c1c;">加载失败：${escHtml(rows?.message || "未知错误")}</div>`;
      return;
    }
    adminOperatorsList = rows;
    renderOperatorsList();
  } catch (e) {
    listEl.innerHTML = `<div class="panel-card" style="color:#b91c1c;">网络异常，无法读取运营账户。</div>`;
  }
}

function renderOperatorsList() {
  const listEl = document.getElementById("operatorsListContainer");
  if (!listEl) return;
  if (!adminOperatorsList.length) {
    listEl.innerHTML = `<div class="panel-card" style="color:#64748b;">暂无账户记录</div>`;
    return;
  }

  listEl.innerHTML = adminOperatorsList.map(acc => {
    const isOwnerRow = acc.role === "owner";
    const perms = acc.permissions || {};
    const enabledCount = isOwnerRow ? ALL_PERM_KEYS.length : countEnabledPerms(perms);
    const presetName = isOwnerRow ? "" : matchPresetLabel(perms);
    const activeBadge = acc.is_active
      ? `<span class="tag" style="background:#DCFCE7;color:#15803D;">正常启用</span>`
      : `<span class="tag" style="background:#FEE2E2;color:#B91C1C;">已停用</span>`;
    const roleTag = isOwnerRow
      ? `<span class="tag" style="background:#FEF3C7;color:#92400E;">店主（全部权限）</span>`
      : `<span class="tag" style="background:#E0F2FE;color:#0369A1;">运营 · ${presetName ? `${escHtml(presetName)} · ` : ""}${enabledCount}/${ALL_PERM_KEYS.length} 项</span>`;

    const groupChips = isOwnerRow ? "" : ADMIN_PERMISSION_GROUPS.map(g => {
      const on = g.items.filter(i => perms[i.key] === true).length;
      if (!on) return "";
      return `<span class="perm-chip">${escHtml(g.group)} ${on}/${g.items.length}</span>`;
    }).join("");

    return `
      <div class="order-card" style="border-left-color:${isOwnerRow ? '#C86D14' : (acc.is_active ? '#0EA5E9' : '#94A3B8')};${acc.is_active ? '' : 'opacity:0.75;'}">
        <div class="order-head">
          <span style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span>${escHtml(acc.display_name || acc.email)}</span>
            ${roleTag}
            ${activeBadge}
          </span>
          <span style="font-size:13px;color:#64748b;font-weight:600;">${escHtml(acc.email)}</span>
        </div>
        ${isOwnerRow ? `
          <div style="font-size:12.5px;color:#786452;margin-top:6px;">店主账户拥有后台全部权限，不可停用、降级或删除。</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
            <button type="button" class="btn btn-blue" style="padding:6px 12px;font-size:12.5px;" onclick="openOwnerSelfEditModal()">${pencilIcon("settings", true)} 编辑账户</button>
          </div>
        ` : `
          ${groupChips ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">${groupChips}</div>` : `<div style="font-size:12.5px;color:#B45309;margin-top:6px;">尚未开通任何权限，登录后将看不到任何功能。</div>`}
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;">
            <button type="button" class="btn btn-blue" style="padding:6px 12px;font-size:12.5px;" onclick="openEditOperatorModal('${acc.user_id}')">${pencilIcon("settings", true)} 设置</button>
          </div>
        `}
      </div>
    `;
  }).join("");
}

// ---------------- 新增 / 编辑弹窗 ----------------
function renderOperatorPresetButtons() {
  const box = document.getElementById("opPresetButtons");
  if (!box) return;
  box.innerHTML = PERM_PRESETS.map(p => `
    <button type="button" class="btn btn-gray perm-preset-btn" title="${escHtml(p.desc)}" onclick="applyPermPreset('${p.id}')">${escHtml(p.label)}</button>
  `).join("") + `
    <button type="button" class="btn btn-gray perm-preset-btn" onclick="applyPermPreset('all')">全部勾选</button>
    <button type="button" class="btn btn-gray perm-preset-btn" onclick="applyPermPreset('none')">全部清空</button>
  `;
}

function renderOperatorPermCheckboxes(permsObj) {
  const container = document.getElementById("opPermGroupsContainer");
  if (!container) return;
  const p = normalizePerms(permsObj || {});
  container.innerHTML = ADMIN_PERMISSION_GROUPS.map((g, gIdx) => `
    <div class="perm-group-card">
      <div class="perm-group-head">
        <span>${escHtml(g.group)}</span>
        <span style="display:flex;gap:6px;">
          <button type="button" class="sort-step-btn" onclick="togglePermGroup(${gIdx}, true)">全选</button>
          <button type="button" class="sort-step-btn" onclick="togglePermGroup(${gIdx}, false)">清空</button>
        </span>
      </div>
      <div class="perm-grid">
        ${g.items.map(item => {
          const lv = PERM_LEVELS[item.level] || PERM_LEVELS.operate;
          const depText = (item.deps || []).length ? `需先开通：${item.deps.map(getPermLabel).join("、")}` : "";
          const tip = [item.hint, depText].filter(Boolean).join("；");
          return `
            <label class="perm-item" title="${escHtml(tip)}">
              <input type="checkbox" class="op-perm-cb" data-perm="${item.key}" data-group="${gIdx}" ${p[item.key] ? "checked" : ""} onchange="onPermCheckboxChange(this)" />
              <span class="perm-item-text">
                <span>${escHtml(item.label)} <span class="perm-lv ${lv.cls}">${lv.label}</span></span>
                ${item.hint ? `<small>${escHtml(item.hint)}</small>` : ""}
              </span>
            </label>
          `;
        }).join("")}
      </div>
    </div>
  `).join("") + `
    <div class="perm-group-card perm-owner-only">
      <div class="perm-group-head"><span>${pencilIcon("shield", true)} 店主专属（不可下放）</span></div>
      <ul>${OWNER_ONLY_ABILITIES.map(t => `<li>${escHtml(t)}</li>`).join("")}</ul>
    </div>
  `;
  updatePermSummary();
}

function togglePermGroup(gIdx, checked) {
  document.querySelectorAll(`.op-perm-cb[data-group="${gIdx}"]`).forEach(cb => {
    if (cb.checked !== checked) {
      cb.checked = checked;
      onPermCheckboxChange(cb);
    }
  });
  updatePermSummary();
}

function applyPermPreset(mode) {
  let keys;
  if (mode === "all") keys = ALL_PERM_KEYS;
  else if (mode === "none") keys = [];
  else keys = (PERM_PRESETS.find(p => p.id === mode) || { keys: [] }).keys;
  const full = normalizePerms(Object.fromEntries(keys.map(k => [k, true])));
  document.querySelectorAll(".op-perm-cb").forEach(cb => {
    cb.checked = Boolean(full[cb.dataset.perm]);
  });
  updatePermSummary();
}

function collectOperatorPermissionsFromModal() {
  const perms = {};
  document.querySelectorAll(".op-perm-cb").forEach(cb => {
    perms[cb.dataset.perm] = Boolean(cb.checked);
  });
  return normalizePerms(perms);
}

function renderOperatorModalActions(acc) {
  const wrap = document.getElementById("opAccountActionsWrap");
  const box = document.getElementById("opAccountActionsBtns");
  if (!wrap || !box) return;
  if (!acc) {
    wrap.style.display = "none";
    box.innerHTML = "";
    return;
  }
  wrap.style.display = "block";
  box.innerHTML = `
    <button type="button" class="btn ${acc.is_active ? 'btn-amber' : 'btn-green'}" style="padding:6px 12px;font-size:12.5px;" onclick="toggleOperatorActive('${acc.user_id}', ${!acc.is_active})">${acc.is_active ? `${pencilIcon("pause", true)} 停用账号` : `${pencilIcon("check-circle", true)} 恢复启用`}</button>
    <button type="button" class="btn btn-gray" style="padding:6px 12px;font-size:12.5px;" onclick="resetOperatorPassword('${acc.user_id}')">${pencilIcon("key", true)} 重置密码</button>
    <button type="button" class="btn btn-red" style="padding:6px 12px;font-size:12.5px;" onclick="deleteOperatorAccount('${acc.user_id}')">${pencilIcon("trash", true)} 删除账号</button>
  `;
}

function openOperatorModalCommon(title, emailVal, emailEditable, nameVal, perms, accObj = null) {
  document.getElementById("operatorModalTitle").textContent = title;
  const emailEl = document.getElementById("opEmailInput");
  emailEl.value = emailVal;
  emailEl.disabled = !emailEditable;
  document.getElementById("opPasswordWrap").style.display = emailEditable ? "block" : "none";
  document.getElementById("opPasswordInput").value = "";
  document.getElementById("opNameInput").value = nameVal;
  renderOperatorPresetButtons();
  renderOperatorPermCheckboxes(perms);
  renderOperatorModalActions(accObj);
  document.getElementById("operatorFormModal").classList.add("open");
}

function openCreateOperatorModal() {
  if (!isOwner()) return;
  editingOperatorId = null;
  editingOperatorOriginalPerms = {};
  const cashier = PERM_PRESETS.find(p => p.id === "cashier");
  openOperatorModalCommon("新增运营账户", "", true, "", Object.fromEntries(cashier.keys.map(k => [k, true])), null);
}

function openEditOperatorModal(userId) {
  if (!isOwner()) return;
  const acc = adminOperatorsList.find(x => x.user_id === userId);
  if (!acc || acc.role === "owner") return;
  editingOperatorId = userId;
  editingOperatorOriginalPerms = normalizePerms(acc.permissions || {});
  openOperatorModalCommon(`账号设置 · ${acc.display_name || acc.email}`, acc.email || "", false, acc.display_name || "", acc.permissions || {}, acc);
}

function closeOperatorFormModal() {
  document.getElementById("operatorFormModal").classList.remove("open");
  editingOperatorId = null;
}

function openOwnerSelfEditModal() {
  if (!isOwner() || !currentAdminProfile) return;
  const nameEl = document.getElementById("ownerSelfNameInput");
  const newPwdEl = document.getElementById("ownerSelfNewPwdInput");
  const confirmEl = document.getElementById("ownerSelfConfirmPwdInput");
  const msgEl = document.getElementById("ownerSelfEditMsg");
  if (nameEl) nameEl.value = currentAdminProfile.display_name || "店主";
  if (newPwdEl) {
    newPwdEl.value = "";
    newPwdEl.type = "password";
  }
  if (confirmEl) {
    confirmEl.value = "";
    confirmEl.type = "password";
  }
  if (msgEl) {
    msgEl.textContent = "";
    msgEl.style.color = "#64748b";
  }
  document.getElementById("ownerSelfEditModal")?.classList.add("open");
  initPasswordEyeButtons();
}

function closeOwnerSelfEditModal() {
  document.getElementById("ownerSelfEditModal")?.classList.remove("open");
}

async function saveOwnerSelfEdit() {
  if (!isOwner() || !currentAdminProfile) return;
  const nameEl = document.getElementById("ownerSelfNameInput");
  const newPwdEl = document.getElementById("ownerSelfNewPwdInput");
  const confirmEl = document.getElementById("ownerSelfConfirmPwdInput");
  const msgEl = document.getElementById("ownerSelfEditMsg");
  const btn = document.getElementById("btnSaveOwnerSelfEdit");

  const newName = String((nameEl && nameEl.value) || "").trim();
  const newPwd = String((newPwdEl && newPwdEl.value) || "");
  const confirmPwd = String((confirmEl && confirmEl.value) || "");

  if (!newName) {
    if (msgEl) {
      msgEl.style.color = "#dc2626";
      msgEl.textContent = "账号名称不能为空";
    }
    nameEl?.focus();
    return;
  }
  if (newPwd || confirmPwd) {
    if (newPwd.length < 6) {
      if (msgEl) {
        msgEl.style.color = "#dc2626";
        msgEl.textContent = "新密码长度至少需要 6 位";
      }
      newPwdEl?.focus();
      return;
    }
    if (newPwd !== confirmPwd) {
      if (msgEl) {
        msgEl.style.color = "#dc2626";
        msgEl.textContent = "两次输入的新密码不一致";
      }
      confirmEl?.focus();
      return;
    }
  }

  const targetUserId = currentAdminProfile.user_id || (typeof authSession !== "undefined" && authSession && authSession.user && authSession.user.id) || "";
  if (!targetUserId) {
    if (msgEl) {
      msgEl.style.color = "#dc2626";
      msgEl.textContent = "无法识别当前店主账号 ID，请刷新页面重试";
    }
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = "保存中...";
  }
  if (msgEl) {
    msgEl.style.color = "#2563eb";
    msgEl.textContent = "正在保存店主账户信息...";
  }

  try {
    const res = await authFetch(`${SUPABASE_URL}/admin_accounts?user_id=eq.${encodeURIComponent(targetUserId)}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ display_name: newName })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || err.error || `更新账号名称失败（HTTP ${res.status}）`);
    }

    if (newPwd) {
      const pwdRes = await authFetch(`${SUPABASE_ORIGIN}/auth/v1/user`, {
        method: "PUT",
        headers: HEADERS,
        body: JSON.stringify({ password: newPwd })
      });
      const pwdData = await pwdRes.json().catch(() => ({}));
      if (!pwdRes.ok) {
        const raw = String(pwdData.error_code || pwdData.msg || pwdData.message || pwdData.error_description || "");
        if (/same_password|different from the old/i.test(raw)) {
          throw new Error("新密码不能与当前密码相同，请更换新密码");
        }
        throw new Error(raw || `修改密码失败（HTTP ${pwdRes.status}）`);
      }
    }

    currentAdminProfile.display_name = newName;
    applyAdminPermissionsUI();
    await loadOperatorsAdmin();
    closeOwnerSelfEditModal();
    alert(newPwd ? "店主账号名称与登录密码已更新！" : "店主账号名称已更新！");
  } catch (e) {
    if (msgEl) {
      msgEl.style.color = "#dc2626";
      msgEl.textContent = (e && e.message) || "保存失败";
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "保存修改";
    }
  }
}

async function callManageOperatorsEdge(payload) {
  const token = await ensureValidAccessToken(false);
  if (!token) throw new Error("登录已过期，请重新登录");
  const res = await fetch(`${SUPABASE_ORIGIN}/functions/v1/manage-operators`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "apikey": SUPABASE_KEY,
      "Authorization": `Bearer ${token}`
    },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `请求失败（HTTP ${res.status}），请确认已部署 manage-operators Edge Function`);
  }
  return data;
}

// 新开通资金类 / 高危权限时二次确认
function confirmRiskyGrants(perms, before) {
  const newly = ALL_PERM_ITEMS.filter(it =>
    ["money", "danger"].includes(it.level) && perms[it.key] && !(before && before[it.key])
  );
  if (!newly.length) return true;
  return confirm(`即将为该账号开通以下涉及资金或高危的权限：\n\n${newly.map(i => `· ${i.label}`).join("\n")}\n\n确定开通吗？`);
}

async function saveOperatorForm() {
  if (!isOwner()) return;
  const displayName = String(document.getElementById("opNameInput").value || "").trim();
  const permissions = collectOperatorPermissionsFromModal();
  if (!confirmRiskyGrants(permissions, editingOperatorOriginalPerms)) return;

  const btn = document.getElementById("btnSaveOperator");
  const resetBtn = () => { if (btn) { btn.disabled = false; btn.textContent = "保存运营账户"; } };

  if (editingOperatorId) {
    if (btn) { btn.disabled = true; btn.textContent = "保存中..."; }
    try {
      const res = await authFetch(`${SUPABASE_URL}/admin_accounts?user_id=eq.${encodeURIComponent(editingOperatorId)}`, {
        method: "PATCH",
        headers: HEADERS,
        body: JSON.stringify({ display_name: displayName, permissions })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        alert(`保存权限失败：${err.message || res.status}`);
        return;
      }
      closeOperatorFormModal();
      await loadOperatorsAdmin();
    } finally {
      resetBtn();
    }
    return;
  }

  const email = String(document.getElementById("opEmailInput").value || "").trim().toLowerCase();
  const password = String(document.getElementById("opPasswordInput").value || "");
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return alert("请输入有效的运营登录邮箱");
  if (password.length < 8) return alert("初始密码至少需要 8 位");

  if (btn) { btn.disabled = true; btn.textContent = "创建中..."; }
  try {
    await callManageOperatorsEdge({
      action: "create",
      email,
      password,
      display_name: displayName || email.split("@")[0],
      permissions
    });
    closeOperatorFormModal();
    await loadOperatorsAdmin();
    alert(`运营账户已创建。\n\n登录邮箱：${email}\n请把初始密码当面告知员工，并提醒其妥善保管。`);
  } catch (e) {
    alert(e.message || "新增运营账户失败");
  } finally {
    resetBtn();
  }
}

async function toggleOperatorActive(userId, nextActive) {
  if (!isOwner()) return;
  const acc = adminOperatorsList.find(x => x.user_id === userId);
  if (!nextActive && !confirm(`确定停用「${acc ? (acc.display_name || acc.email) : ""}」吗？停用后该账号将无法使用后台任何功能。`)) return;
  const res = await authFetch(`${SUPABASE_URL}/admin_accounts?user_id=eq.${encodeURIComponent(userId)}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ is_active: nextActive })
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return alert(`更新状态失败：${err.message || res.status}`);
  }
  await loadOperatorsAdmin();
  if (editingOperatorId === userId) {
    const updatedAcc = adminOperatorsList.find(x => x.user_id === userId);
    if (updatedAcc) renderOperatorModalActions(updatedAcc);
  }
}

async function resetOperatorPassword(userId) {
  if (!isOwner()) return;
  const acc = adminOperatorsList.find(x => x.user_id === userId);
  const newPwd = prompt(`为运营「${acc ? (acc.display_name || acc.email) : ""}」设置新密码（至少 8 位）：`);
  if (newPwd === null) return;
  if (newPwd.length < 8) return alert("新密码至少需要 8 位");
  try {
    await callManageOperatorsEdge({ action: "reset_password", user_id: userId, password: newPwd });
    alert("密码已重置，请当面告知员工。");
  } catch (e) {
    alert(e.message || "重置密码失败");
  }
}

async function deleteOperatorAccount(userId) {
  if (!isOwner()) return;
  const acc = adminOperatorsList.find(x => x.user_id === userId);
  const label = acc ? `「${acc.display_name || acc.email}」` : "该运营账户";
  if (!doubleConfirmDelete(`确定删除运营账户${label}吗？删除后该账号将永久删除，无法再登录后台。\n\n（如果只是员工暂时休假，建议用“停用账号”。）`)) return;
  try {
    await callManageOperatorsEdge({ action: "delete", user_id: userId });
    if (editingOperatorId === userId) closeOperatorFormModal();
    await loadOperatorsAdmin();
  } catch (e) {
    alert(e.message || "删除运营账户失败");
  }
}

// ---------------- 账号管理：当前账号信息 & 修改密码 ----------------
const EYE_OPEN_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/></svg>`;

function setEyeButtonState(btn, visible) {
  if (!btn) return;
  btn.innerHTML = visible ? EYE_OFF_SVG : EYE_OPEN_SVG;
  btn.setAttribute("aria-pressed", visible ? "true" : "false");
  btn.title = visible ? "隐藏密码" : "显示密码";
}

function initPasswordEyeButtons() {
  document.querySelectorAll(".pwd-eye-btn").forEach(btn => {
    const wrap = btn.closest(".pwd-input-wrap");
    const inp = wrap ? wrap.querySelector("input") : null;
    const isText = Boolean(inp && inp.type === "text");
    if (!btn.innerHTML.trim() || !isText) {
      setEyeButtonState(btn, isText);
    }
  });
}

function togglePasswordVisibility(inputId, btn) {
  const inp = document.getElementById(inputId);
  if (!inp) return;
  const show = inp.type === "password";
  inp.type = show ? "text" : "password";
  setEyeButtonState(btn, show);
}

function openMyPasswordModal() {
  renderAccountProfileCard();
  resetMyPasswordForm();
  initPasswordEyeButtons();
  const modal = document.getElementById("myAccountPasswordModal");
  if (modal) modal.classList.add("open");
}

function closeMyPasswordModal() {
  const modal = document.getElementById("myAccountPasswordModal");
  if (modal) modal.classList.remove("open");
  resetMyPasswordForm();
}

function renderAccountProfileCard() {
  const box = document.getElementById("myAccountInfoBox");
  if (!box) return;
  if (!currentAdminProfile) {
    box.textContent = "暂未获取到当前账号信息。";
    return;
  }
  const ownerFlag = isOwner();
  const displayName = escHtml(currentAdminProfile.display_name || (ownerFlag ? "店主" : "运营人员"));
  const email = escHtml(currentAdminProfile.email || (typeof authSession !== "undefined" && authSession && authSession.email) || "-");
  const roleHtml = `<span class="role-badge ${ownerFlag ? "owner" : "operator"}">${ownerFlag ? "店主账号" : "运营账号"}</span>`;
  const ownerPermHtml = ownerFlag ? `<div><b>权限范围：</b>全部后台权限 + 运营管理</div>` : "";

  box.innerHTML = `
    <div><b>姓名 / 称呼：</b>${displayName}</div>
    <div><b>登录邮箱：</b>${email}</div>
    <div><b>账号角色：</b>${roleHtml}</div>
    ${ownerPermHtml}
  `;
}

function resetMyPasswordForm() {
  ["myOldPwdInput", "myNewPwdInput", "myConfirmPwdInput"].forEach(id => {
    const inp = document.getElementById(id);
    if (!inp) return;
    inp.value = "";
    inp.type = "password";
    const wrap = inp.closest(".pwd-input-wrap");
    const eye = wrap ? wrap.querySelector(".pwd-eye-btn") : null;
    if (eye) setEyeButtonState(eye, false);
  });
  const msgEl = document.getElementById("myPwdMsg");
  if (msgEl) msgEl.textContent = "";
}

function onMyPasswordInput() {
  const oldPwd = (document.getElementById("myOldPwdInput") || {}).value || "";
  const newPwd = (document.getElementById("myNewPwdInput") || {}).value || "";
  const confirmPwd = (document.getElementById("myConfirmPwdInput") || {}).value || "";
  const msgEl = document.getElementById("myPwdMsg");
  if (!msgEl) return;
  if (!oldPwd && !newPwd && !confirmPwd) {
    msgEl.textContent = "";
    return;
  }
  if (confirmPwd && newPwd !== confirmPwd) {
    msgEl.style.color = "#dc2626";
    msgEl.textContent = "两次输入的新密码不一致";
  } else if (newPwd && newPwd.length < 6) {
    msgEl.style.color = "#d97706";
    msgEl.textContent = "新密码长度至少需要 6 位";
  } else if (oldPwd && newPwd && oldPwd === newPwd) {
    msgEl.style.color = "#dc2626";
    msgEl.textContent = "新密码不能与当前密码相同";
  } else if (oldPwd && newPwd && confirmPwd && newPwd === confirmPwd) {
    msgEl.style.color = "#15803d";
    msgEl.textContent = "密码校验通过，可以保存";
  } else {
    msgEl.textContent = "";
  }
}

async function changeMyPassword() {
  const oldEl = document.getElementById("myOldPwdInput");
  const newEl = document.getElementById("myNewPwdInput");
  const confirmEl = document.getElementById("myConfirmPwdInput");
  const msgEl = document.getElementById("myPwdMsg");
  const btn = document.getElementById("btnChangeMyPwd");
  if (!oldEl || !newEl || !confirmEl || !msgEl) return;

  const oldPwd = oldEl.value;
  const newPwd = newEl.value;
  const confirmPwd = confirmEl.value;
  if (!oldPwd) {
    msgEl.style.color = "#dc2626";
    msgEl.textContent = "请输入当前密码（老密码）";
    oldEl.focus();
    return;
  }
  if (!newPwd) {
    msgEl.style.color = "#dc2626";
    msgEl.textContent = "请输入新密码";
    newEl.focus();
    return;
  }
  if (newPwd.length < 6) {
    msgEl.style.color = "#dc2626";
    msgEl.textContent = "新密码至少需要 6 位";
    newEl.focus();
    return;
  }
  if (newPwd === oldPwd) {
    msgEl.style.color = "#dc2626";
    msgEl.textContent = "新密码不能与当前密码相同，请更换一个新密码";
    newEl.focus();
    return;
  }
  if (newPwd !== confirmPwd) {
    msgEl.style.color = "#dc2626";
    msgEl.textContent = "两次输入的新密码不一致，请核对后再保存";
    confirmEl.focus();
    return;
  }

  const email = (currentAdminProfile && currentAdminProfile.email)
    || (typeof authSession !== "undefined" && authSession && authSession.email)
    || "";
  if (!email) {
    msgEl.style.color = "#dc2626";
    msgEl.textContent = "无法获取当前登录邮箱，请重新登录后再试";
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = "验证中...";
  }
  msgEl.style.color = "#2563eb";
  msgEl.textContent = "正在验证当前密码...";

  try {
    const verifyRes = await fetch(`${SUPABASE_ORIGIN}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ email, password: oldPwd })
    });
    const verifyData = await verifyRes.json().catch(() => ({}));
    if (!verifyRes.ok || !verifyData.access_token) {
      const verifyRaw = String(verifyData.error_code || verifyData.error || verifyData.msg || verifyData.error_description || "");
      msgEl.style.color = "#dc2626";
      msgEl.textContent = /invalid|credentials|grant/i.test(verifyRaw) || verifyRes.status === 400 || verifyRes.status === 401
        ? "当前密码（老密码）不正确，请重新输入"
        : (verifyRaw || `验证当前密码失败（HTTP ${verifyRes.status}）`);
      oldEl.focus();
      return;
    }

    if (typeof saveAuthSession === "function") {
      saveAuthSession(verifyData, email);
    }

    if (btn) btn.textContent = "保存中...";
    msgEl.textContent = "正在更新密码...";

    const res = await authFetch(`${SUPABASE_ORIGIN}/auth/v1/user`, {
      method: "PUT",
      headers: HEADERS,
      body: JSON.stringify({ password: newPwd })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const raw = String(data.error_code || data.msg || data.message || data.error_description || "");
      let errText = raw || `修改失败（HTTP ${res.status}）`;
      if (/same_password|different from the old/i.test(raw)) {
        errText = "新密码不能与当前密码相同，请更换一个新密码";
      } else if (/reauthentication|nonce/i.test(raw)) {
        errText = "当前登录会话需要重新验证，请退出后重新登录再修改密码";
      } else if (/weak_password|at least|length/i.test(raw)) {
        errText = "密码长度或复杂度不符合 Supabase 安全要求，请至少输入 6~8 位密码";
      }
      msgEl.style.color = "#dc2626";
      msgEl.textContent = errText;
      return;
    }

    resetMyPasswordForm();
    msgEl.style.color = "#15803d";
    msgEl.textContent = "密码已修改成功！下次登录请使用新密码。";
  } catch (e) {
    msgEl.style.color = "#dc2626";
    msgEl.textContent = "网络异常，无法修改密码，请稍后重试";
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "确认修改密码";
    }
  }
}

// ---------------- POS 离线 / 未登录用户权限管理（仅店主） ----------------
const DEFAULT_POS_OFFLINE_PERMS = {
  online_orders_listen: true,
  online_orders_operate: false,
  members_lookup_consume: true,
  members_recharge: false,
  local_orders_view: false,
  cart_price_edit: false,
  dish_manage: false,
  sync_upload: false
};

const POS_OFFLINE_PERM_ITEMS = [
  { key: "online_orders_listen", label: "线上来单接收与声音听单播报", level: "operate", desc: "允许查看今日顾客线上来单，并默认开启语音播报提示" },
  { key: "online_orders_operate", label: "处理线上来单（确认收款 / 完成出餐）", level: "money", desc: "允许未登录终端直接对线上来单执行收款与出餐核销" },
  { key: "members_lookup_consume", label: "会员查询、绑定折扣与余额扣款", level: "money", desc: "允许搜索会员手机号/姓名、应用会员折扣并使用余额结账扣款" },
  { key: "members_recharge", label: "会员开卡与现场充值", level: "danger", desc: "高风险：允许未登录终端直接开卡或往会员卡充值入账" },
  { key: "local_orders_view", label: "查看本地账单流水与未上传订单", level: "view", desc: "允许点开本地营业流水和未上传订单明细（含营业额）" },
  { key: "cart_price_edit", label: "点单单品改价", level: "money", desc: "允许未登录收银时临时修改菜品单价" },
  { key: "dish_manage", label: "菜品沽清管理与快捷加菜", level: "config", desc: "允许切换菜品沽清/恢复在售及新增菜品" },
  { key: "sync_upload", label: "手动备份上云与菜单同步", level: "operate", desc: "允许未登录终端触发订单上传云端和菜单双向同步" }
];

let posOfflinePermsState = { ...DEFAULT_POS_OFFLINE_PERMS };

function renderPosOfflinePermsUI() {
  const grid = document.getElementById("posOfflinePermsGrid");
  if (!grid) return;
  grid.innerHTML = POS_OFFLINE_PERM_ITEMS.map(item => {
    const lv = PERM_LEVELS[item.level] || PERM_LEVELS.operate;
    const checked = posOfflinePermsState[item.key] === true;
    return `
      <label style="display:flex;align-items:flex-start;gap:10px;padding:12px;border:1px solid ${checked ? "#C86D14" : "#E5D7C5"};border-radius:10px;background:${checked ? "#FFFDF9" : "#F8FAFC"};cursor:pointer;">
        <input type="checkbox" data-pos-perm-key="${item.key}" ${checked ? "checked" : ""} onchange="onPosOfflinePermCheckChange('${item.key}', this.checked)" style="margin-top:3px;width:16px;height:16px;cursor:pointer;" />
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span style="font-size:13.5px;font-weight:700;color:#2C1E12;">${escHtml(item.label)}</span>
            <span class="perm-lv ${lv.cls}">${lv.label}</span>
          </div>
          <div style="font-size:12px;color:#64748b;margin-top:4px;line-height:1.45;">${escHtml(item.desc)}</div>
        </div>
      </label>
    `;
  }).join("");
}

function onPosOfflinePermCheckChange(key, checked) {
  posOfflinePermsState[key] = !!checked;
  renderPosOfflinePermsUI();
  const msgEl = document.getElementById("posOfflinePermsMsg");
  if (msgEl) {
    msgEl.style.color = "#d97706";
    msgEl.textContent = "有未保存的修改，请点击右侧「保存 POS 离线端权限」生效";
  }
}

function applyPosOfflinePreset(mode) {
  if (mode === "strict") {
    Object.keys(DEFAULT_POS_OFFLINE_PERMS).forEach(k => { posOfflinePermsState[k] = false; });
  } else if (mode === "all") {
    Object.keys(DEFAULT_POS_OFFLINE_PERMS).forEach(k => { posOfflinePermsState[k] = true; });
  } else {
    posOfflinePermsState = { ...DEFAULT_POS_OFFLINE_PERMS };
  }
  renderPosOfflinePermsUI();
  const msgEl = document.getElementById("posOfflinePermsMsg");
  if (msgEl) {
    msgEl.style.color = "#d97706";
    msgEl.textContent = "已套用快捷策略，请点击「保存 POS 离线端权限」同步至云端";
  }
}

async function loadPosOfflinePermsAdmin() {
  if (!isOwner()) return;
  const msgEl = document.getElementById("posOfflinePermsMsg");
  renderPosOfflinePermsUI();
  try {
    const res = await authFetch(`${SUPABASE_URL}/settings?select=key,value&key=eq.pos_offline_perms`, { headers: HEADERS });
    if (!res.ok) return;
    const rows = await res.json().catch(() => []);
    const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
    if (row && row.value) {
      const parsed = JSON.parse(row.value);
      if (parsed && typeof parsed === "object") {
        posOfflinePermsState = { ...DEFAULT_POS_OFFLINE_PERMS, ...parsed };
      }
    } else {
      posOfflinePermsState = { ...DEFAULT_POS_OFFLINE_PERMS };
    }
    renderPosOfflinePermsUI();
    if (msgEl) {
      msgEl.style.color = "#64748b";
      msgEl.textContent = "已加载当前云端配置";
    }
  } catch (e) {
    if (msgEl) {
      msgEl.style.color = "#dc2626";
      msgEl.textContent = "读取配置失败，当前显示本地默认策略";
    }
  }
}

async function savePosOfflinePerms() {
  if (!isOwner()) return;
  const btn = document.getElementById("btnSavePosOfflinePerms");
  const msgEl = document.getElementById("posOfflinePermsMsg");
  if (btn) { btn.disabled = true; btn.textContent = "保存中..."; }
  try {
    const res = await authFetch(`${SUPABASE_URL}/settings?on_conflict=key`, {
      method: "POST",
      headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify([{ key: "pos_offline_perms", value: JSON.stringify(posOfflinePermsState) }])
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `HTTP ${res.status}`);
    }
    if (msgEl) {
      msgEl.style.color = "#15803d";
      msgEl.textContent = "已保存并下发！POS 端将在数秒内自动同步最新离线权限 ✓";
    }
  } catch (e) {
    if (msgEl) {
      msgEl.style.color = "#dc2626";
      msgEl.textContent = `保存失败：${e.message || "网络异常"}`;
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "保存 POS 离线端权限"; }
  }
}
