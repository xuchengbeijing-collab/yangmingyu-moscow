// ================= 商家端会员储值与消费管理 =================
let adminMembersList = [];
let memberFilterMode = "all"; // all | has_balance | frozen
let activeAdjustMemberId = null;
let activeAdjustTxType = "recharge"; // recharge | consume | refund | adjust
let editingMemberId = null;

function isAdminDebugMember(m) {
  if (!m) return false;
  if (m.is_test === true) return true;
  return String(m.name || "").trim() === "许丞";
}

function generateDefaultMemberNo() {
  let maxSeq = 0;
  if (Array.isArray(adminMembersList)) {
    for (const m of adminMembersList) {
      const match = /^VIP88(\d+)$/i.exec(String(m?.member_no || "").trim());
      if (match) {
        const n = parseInt(match[1], 10);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    }
  }
  return `VIP88${String(maxSeq + 1).padStart(2, "0")}`;
}

function setMemberFilter(mode) {
  memberFilterMode = mode;
  ["mFilterAll", "mFilterBal", "mFilterOverdraft", "mFilterFrozen"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.remove("active");
  });
  const map = { all: "mFilterAll", has_balance: "mFilterBal", overdraft: "mFilterOverdraft", frozen: "mFilterFrozen" };
  const activeEl = document.getElementById(map[mode]);
  if (activeEl) activeEl.classList.add("active");
  renderMembersList();
}

function renderAdminOverdraftAlertBanner(overdraftRows) {
  const banner = document.getElementById("adminOverdraftAlertBanner");
  const filterBtn = document.getElementById("mFilterOverdraft");
  const filterBadge = document.getElementById("mFilterOverdraftBadge");
  const list = (Array.isArray(overdraftRows) ? overdraftRows : []).filter(m => m && Number(m.balance || 0) < 0 && !isAdminDebugMember(m));

  if (filterBtn) {
    filterBtn.style.display = list.length > 0 ? "" : "none";
  }
  if (filterBadge) {
    filterBadge.textContent = String(list.length);
  }
  if (!banner) return;

  if (!list.length) {
    banner.style.display = "none";
    banner.innerHTML = "";
    return;
  }

  const preview = list.slice(0, 3).map(m => `${escHtml(m.name || `#${m.id}`)} (${Number(m.balance).toFixed(0)} ₽)`).join("、") +
    (list.length > 3 ? ` 等 ${list.length} 人` : "");
  banner.style.display = "flex";
  banner.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;">
      <span class="overdraft-pill-tag">${typeof pencilIcon === "function" ? pencilIcon("alert", true) : ""} 会员余额透支提醒</span>
      <span>检测到 <b>${list.length}</b> 位会员余额为负（POS 离线补扣冲突落账）：<b>${preview}</b>，请及时联系核对补缴。</span>
    </div>
    <button type="button" class="btn btn-red btn-sm" onclick="jumpToOverdraftMembers()">立即前往核查</button>
  `;
}

async function checkAdminMemberOverdraftAlert() {
  if (typeof hasPerm === "function" && !hasPerm("members_view")) return;
  try {
    const res = await authFetch(`${SUPABASE_URL}/members?balance=lt.0&select=id,name,member_no,phone,balance,is_test&order=balance.asc&limit=50`, { headers: HEADERS });
    if (!res.ok) return;
    const rows = await res.json().catch(() => []);
    renderAdminOverdraftAlertBanner(Array.isArray(rows) ? rows : []);
  } catch (e) {}
}

function jumpToOverdraftMembers() {
  if (typeof switchTab === "function") switchTab("members");
  setMemberFilter("overdraft");
  loadMembersAdmin(true);
}

let lastAdminMembersFetchAt = 0;

async function loadMembersAdmin(forceRefresh = true) {
  const listEl = document.getElementById("membersListContainer");
  if (!listEl) return;
  if (!forceRefresh && adminMembersList.length > 0 && (Date.now() - lastAdminMembersFetchAt < 15000)) {
    renderMembersSummary();
    renderMembersList();
    return;
  }
  listEl.innerHTML = `<div class="panel-card" style="color:#64748b;">正在读取会员数据...</div>`;
  try {
    const res = await authFetch(`${SUPABASE_URL}/members?select=*&order=updated_at.desc`, { headers: HEADERS });
    if (res.status === 404 || res.status === 400) {
      listEl.innerHTML = `
        <div class="panel-card" style="border-color:#F59E0B;background:#FFFBEB;">
          <h3>${pencilIcon("alert")} 尚未开启会员管理数据表</h3>
          <p style="font-size:13px;color:#78350F;line-height:1.6;">请在 Supabase Dashboard → <b>SQL Editor</b> 执行新增脚本 <code>supabase_upgrade_v9_members.sql</code>，即可启用会员储值余额、充值/消费流水与折扣管理。</p>
        </div>
      `;
      return;
    }
    const rows = await res.json();
    if (!Array.isArray(rows)) {
      listEl.innerHTML = `<div class="panel-card" style="color:#b91c1c;">加载会员失败：${escHtml(rows?.message || "未知错误")}</div>`;
      return;
    }
    adminMembersList = rows;
    lastAdminMembersFetchAt = Date.now();
    renderAdminOverdraftAlertBanner(adminMembersList.filter(m => Number(m.balance || 0) < 0));
    renderMembersSummary();
    renderMembersList();
  } catch (e) {
    listEl.innerHTML = `<div class="panel-card" style="color:#b91c1c;">网络异常，无法读取会员列表。</div>`;
  }
}

function renderMembersSummary() {
  const totalCount = adminMembersList.length;
  const totalBalance = adminMembersList.reduce((s, m) => s + Number(m.balance || 0), 0);
  const totalRecharged = adminMembersList.reduce((s, m) => s + Number(m.total_recharged || 0), 0);
  const totalSpent = adminMembersList.reduce((s, m) => s + Number(m.total_spent || 0), 0);

  const setTxt = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  };
  setTxt("memberKpiCount", `${totalCount} 人`);
  setTxt("memberKpiBalance", `${Math.round(totalBalance)} ₽`);
  setTxt("memberKpiRecharged", `${Math.round(totalRecharged)} ₽`);
  setTxt("memberKpiSpent", `${Math.round(totalSpent)} ₽`);
}

function renderMembersList() {
  const listEl = document.getElementById("membersListContainer");
  if (!listEl) return;
  const kw = String(document.getElementById("memberSearchInput")?.value || "").trim().toLowerCase();

  let filtered = adminMembersList.filter(m => {
    if (memberFilterMode === "has_balance" && Number(m.balance || 0) <= 0) return false;
    if (memberFilterMode === "overdraft" && Number(m.balance || 0) >= 0) return false;
    if (memberFilterMode === "frozen" && m.status !== "frozen") return false;
    if (!kw) return true;
    const hay = [m.member_no, m.name, m.phone, m.wechat, m.note].map(x => String(x || "").toLowerCase()).join(" ");
    return hay.includes(kw);
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="panel-card" style="color:#64748b;text-align:center;padding:28px 16px;">暂无符合条件的会员记录</div>`;
    return;
  }

  listEl.innerHTML = filtered.map(m => {
    const bal = Number(m.balance || 0);
    const disc = Number(m.discount_rate || 100);
    const isFrozen = m.status === "frozen";
    const lastRechTime = m.last_recharged_at ? formatMoscowDT(m.last_recharged_at) : "暂无充值";
    const lastRechAmt = Number(m.last_recharged_amount || 0);
    const lastSpentTime = m.last_spent_at ? formatMoscowDT(m.last_spent_at) : "暂无消费";
    const discountText = disc < 100 ? `${(disc / 10).toFixed(disc % 10 === 0 ? 0 : 1)} 折` : "无折扣";
    const isActivated = m.must_change_password === false;
    const winExpMs = m.first_login_expires_at ? new Date(m.first_login_expires_at).getTime() : 0;
    const winRemainMin = winExpMs > Date.now() ? Math.max(1, Math.ceil((winExpMs - Date.now()) / 60000)) : 0;
    const reqConfirm = m.require_frontdesk_confirm === true;
    const onlinePayOn = m.online_pay_enabled === true;

    const acctStatusTag = isActivated
      ? `<span class="tag" style="background:#DCFCE7;color:#15803D;">已激活账户</span>`
      : (winRemainMin > 0
        ? `<span class="tag" style="background:#FEF3C7;color:#B45309;">首登窗口中(余${winRemainMin}分)</span>`
        : `<span class="tag" style="background:#F1F5F9;color:#64748B;">未激活账户</span>`);
    const onlinePayTag = onlinePayOn
      ? `<span class="tag" style="background:#DBEAFE;color:#1D4ED8;">线上消费: 开</span>`
      : `<span class="tag" style="background:#F3F4F6;color:#6B7280;">线上消费: 关</span>`;
    const confirmModeTag = reqConfirm
      ? `<span class="tag" style="background:#FFF7ED;color:#C2410C;">前台需确认</span>`
      : `<span class="tag" style="background:#ECFDF5;color:#047857;">前台免密</span>`;

    const isOverdraft = bal < 0;
    const cardBorderCol = isOverdraft ? '#DC2626' : (isFrozen ? '#94A3B8' : (bal > 0 ? '#16A34A' : '#C86D14'));
    const cardExtraStyle = isOverdraft ? 'background:#FFF5F5;' : (isFrozen ? 'opacity:0.75;' : '');
    const balColor = isOverdraft ? '#DC2626' : (bal > 0 ? '#15803D' : '#64748B');
    return `
      <div class="order-card" style="border-left-color:${cardBorderCol};${cardExtraStyle}">
        <div class="order-head">
          <span style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span>${escHtml(m.name)}</span>
            <span class="tag">${escHtml(m.member_no || `#${m.id}`)}</span>
            ${isOverdraft ? `<span class="tag" style="background:#FEE2E2;color:#B91C1C;border:1px solid #FCA5A5;">${pencilIcon("alert", true)} 离线补扣透支 · 欠款 ${Math.abs(bal)} ₽</span>` : ""}
            ${isAdminDebugMember(m) ? `<span class="tag" style="background:#EDE9FE;color:#6D28D9;border:1px solid #C4B5FD;">调试会员（不计营收）</span>` : ""}
            ${disc < 100 ? `<span class="tag" style="background:#FEF3C7;color:#92400E;">${discountText}</span>` : ""}
            ${acctStatusTag}
            ${onlinePayTag}
            ${confirmModeTag}
            ${isFrozen ? `<span class="tag" style="background:#F1F5F9;color:#475569;">${pencilIcon("ban", true)} 已冻结</span>` : ""}
          </span>
          <span style="font-size:18px;font-weight:900;color:${balColor};">${isOverdraft ? `透支 ${bal} ₽` : `剩余 ${bal} ₽`}</span>
        </div>

        <div class="order-meta" style="margin-top:4px;">
          ${m.phone ? `<span>${pencilIcon("phone", true)} ${escHtml(m.phone)}</span>` : ""}
          ${m.wechat ? `<span>${pencilIcon("bot", true)} 微信/TG：${escHtml(m.wechat)}</span>` : ""}
          <span>${pencilIcon("clock", true)} 最近充值：<b>${escHtml(lastRechTime)}</b>${lastRechAmt > 0 ? `（+${lastRechAmt} ₽）` : ""}</span>
          <span>${pencilIcon("utensils", true)} 最近消费：${escHtml(lastSpentTime)}</span>
        </div>

        <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:12.5px;color:#5C432D;background:#FDF7EC;border:1px solid #EFE6DA;border-radius:8px;padding:8px 10px;margin:8px 0;">
          <span>累计充值：<b>${Number(m.total_recharged || 0)} ₽</b></span>
          <span>累计赠送：<b>${Number(m.total_gifted || 0)} ₽</b></span>
          <span>累计消费：<b>${Number(m.total_spent || 0)} ₽</b></span>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;background:#FFFBF5;border:1px solid #DECBB4;border-radius:8px;padding:8px 10px;margin-bottom:10px;">
          <span style="font-size:12.5px;font-weight:700;color:#2C1E14;">本次消费：</span>
          <input id="quickConsumeInput_${m.id}" type="number" min="1" placeholder="输入金额 (₽)" style="width:125px;padding:6px 9px;border:1px solid #DECBB4;border-radius:6px;font-size:13px;background:#fff;" onkeydown="if(event.key==='Enter') quickMemberConsume(${m.id})" />
          <button type="button" class="btn btn-amber" style="padding:6px 12px;font-size:12.5px;" onclick="quickMemberConsume(${m.id})">${pencilIcon("utensils", true)} ${reqConfirm ? "发起扣款确认" : "直接扣款"}</button>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="btn btn-green" style="padding:6px 12px;font-size:12.5px;" onclick="openMemberAdjustModal(${m.id}, 'recharge')">${pencilIcon("wallet", true)} 充值</button>
          <button type="button" class="btn btn-amber" style="padding:6px 12px;font-size:12.5px;" onclick="openMemberCouponModal(${m.id})" ${isFrozen ? "disabled" : ""}>${pencilIcon("ticket", true)} 赠送奖券</button>
          <button type="button" class="btn btn-gray" style="padding:6px 12px;font-size:12.5px;" onclick="openMemberTxModal(${m.id})">${pencilIcon("calendar", true)} 消费记录</button>
          <div class="member-more-wrap">
            <button type="button" class="btn btn-gray" style="padding:6px 12px;font-size:12.5px;" onclick="toggleMemberActionMenu(${m.id}, event)">${pencilIcon("settings", true)} 管理 ▾</button>
            <div class="member-more-backdrop" onclick="event.stopPropagation();closeAllMemberActionMenus()"></div>
            <div class="member-more-menu" id="memberMoreMenu_${m.id}" onclick="event.stopPropagation()">
              <button type="button" class="member-more-item" onclick="closeAllMemberActionMenus();openMemberFirstLoginWindow(${m.id})" ${isFrozen ? "disabled" : ""}>${pencilIcon("key", true)} ${isActivated ? "重置密码 (10分)" : "开启10分钟首登"}</button>
              <button type="button" class="member-more-item" onclick="closeAllMemberActionMenus();toggleMemberOnlinePay(${m.id}, ${!onlinePayOn})" ${(!onlinePayOn && !isActivated) || isFrozen ? 'disabled title="顾客须先完成首登并修改默认密码后才可开启线上消费"' : ""}>${pencilIcon("shield", true)} ${onlinePayOn ? "关闭线上消费" : "开启线上消费"}</button>
              <button type="button" class="member-more-item" onclick="closeAllMemberActionMenus();openEditMemberModal(${m.id})">${pencilIcon("edit", true)} 编辑信息</button>
              ${typeof isOwner === "function" && isOwner() ? `<button type="button" class="member-more-item" onclick="closeAllMemberActionMenus();openMemberAdjustModal(${m.id}, 'adjust')">${pencilIcon("wallet", true)} 期初/店主调账</button>` : ""}
              <button type="button" class="member-more-item danger" onclick="closeAllMemberActionMenus();deleteMember(${m.id})">${pencilIcon("trash", true)} 删除会员</button>
              <button type="button" class="member-more-cancel-btn" onclick="closeAllMemberActionMenus()">取消</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

function positionMemberActionMenu(menu) {
  if (!menu || typeof window === "undefined") return;
  const wrap = menu.parentElement;
  if (!wrap) return;
  menu.style.position = "";
  menu.style.left = "";
  menu.style.right = "";
  menu.style.top = "";
  menu.style.bottom = "";
  menu.classList.remove("flip-down");
  if (!menu.classList.contains("open")) return;

  const winW = Number(window.innerWidth) || 0;
  const docW = (document.documentElement && Number(document.documentElement.clientWidth)) || 0;
  const vw = (winW && docW) ? Math.min(winW, docW) : (docW || winW || 375);
  // 手机与窄屏（<= 768px）：交由 CSS fixed 底部抽屉渲染，彻底防裁切
  if (vw <= 768) return;

  const vh = (document.documentElement && Number(document.documentElement.clientHeight)) || Number(window.innerHeight) || 700;
  const margin = 12;
  const wrapRect = wrap.getBoundingClientRect();

  menu.style.position = "fixed";
  menu.style.right = "auto";
  menu.style.bottom = "auto";
  menu.style.left = `${margin}px`;
  menu.style.top = `${margin}px`;

  const menuRect = menu.getBoundingClientRect();
  const menuW = Math.min(menuRect.width || 180, Math.max(150, vw - margin * 2));
  const menuH = menuRect.height || 180;

  let targetLeft = (wrapRect.right - menuW >= margin) ? (wrapRect.right - menuW) : wrapRect.left;
  targetLeft = Math.max(margin, Math.min(targetLeft, vw - margin - menuW));

  let targetTop = wrapRect.top - menuH - 6;
  if (targetTop < margin && wrapRect.bottom + 6 + menuH <= vh - margin) {
    targetTop = wrapRect.bottom + 6;
  }
  targetTop = Math.max(margin, Math.min(targetTop, vh - margin - Math.min(menuH, vh - margin * 2)));

  menu.style.left = `${Math.round(targetLeft)}px`;
  menu.style.top = `${Math.round(targetTop)}px`;
}

function closeAllMemberActionMenus() {
  document.querySelectorAll(".member-more-wrap.open").forEach(w => w.classList.remove("open"));
  document.querySelectorAll(".member-more-menu.open").forEach(el => {
    el.classList.remove("open", "flip-down");
    el.style.position = "";
    el.style.left = "";
    el.style.right = "";
    el.style.top = "";
    el.style.bottom = "";
  });
}

function toggleMemberActionMenu(memberId, event) {
  if (event) event.stopPropagation();
  const menu = document.getElementById(`memberMoreMenu_${memberId}`);
  if (!menu) return;
  const wasOpen = menu.classList.contains("open");
  closeAllMemberActionMenus();
  if (!wasOpen) {
    menu.classList.add("open");
    if (menu.parentElement) menu.parentElement.classList.add("open");
    positionMemberActionMenu(menu);
  }
}

if (typeof document !== "undefined" && !window.__memberMoreMenuBound) {
  window.__memberMoreMenuBound = true;
  window.addEventListener("resize", () => {
    document.querySelectorAll(".member-more-menu.open").forEach(positionMemberActionMenu);
  });
  window.addEventListener("scroll", () => {
    document.querySelectorAll(".member-more-menu.open").forEach(positionMemberActionMenu);
  }, { passive: true });
  document.addEventListener("click", () => closeAllMemberActionMenus());
}

function openAddMemberModal() {
  editingMemberId = null;
  document.getElementById("memberModalTitle").textContent = "新增会员";
  document.getElementById("mFormNo").value = generateDefaultMemberNo();
  document.getElementById("mFormName").value = "";
  document.getElementById("mFormPhone").value = "";
  document.getElementById("mFormWechat").value = "";
  document.getElementById("mFormDiscount").value = "100";
  document.getElementById("mFormStatus").value = "active";

  // 开卡首充：没有充值 / 赠送权限的运营看不到对应输入框；店主可切换为“期初余额导入（不计入营收）”
  const ownerFlag = typeof isOwner === "function" && isOwner();
  const canRecharge = typeof hasPerm !== "function" || hasPerm("members_recharge");
  const canGift = typeof hasPerm !== "function" || hasPerm("members_gift");
  const initWrap = document.getElementById("mFormInitRechargeWrap");
  if (initWrap) initWrap.style.display = (ownerFlag || canRecharge || canGift) ? "block" : "none";
  const modeWrap = document.getElementById("mFormInitModeWrap");
  const modeSel = document.getElementById("mFormInitMode");
  if (modeWrap) modeWrap.style.display = ownerFlag ? "block" : "none";
  if (modeSel) modeSel.value = "recharge";
  const initAmtEl = document.getElementById("mFormInitAmount");
  const initGiftEl = document.getElementById("mFormInitGift");
  initAmtEl.value = "";
  initGiftEl.value = "";
  onMemberFormInitModeChange();
  document.getElementById("memberFormModal").classList.add("open");
}

function onMemberFormInitModeChange() {
  const modeSel = document.getElementById("mFormInitMode");
  const isInitMode = modeSel && modeSel.value === "init" && typeof isOwner === "function" && isOwner();
  const canRecharge = typeof hasPerm !== "function" || hasPerm("members_recharge");
  const canGift = typeof hasPerm !== "function" || hasPerm("members_gift");
  const lbl = document.getElementById("mFormInitAmountLabel");
  const initAmtEl = document.getElementById("mFormInitAmount");
  const initGiftEl = document.getElementById("mFormInitGift");
  if (lbl) lbl.textContent = isInitMode ? "期初导入余额 (₽)（不计营收）" : "充值金额 (₽)";
  if (initAmtEl && initAmtEl.parentElement) {
    initAmtEl.parentElement.style.display = (isInitMode || canRecharge) ? "" : "none";
  }
  if (initGiftEl && initGiftEl.parentElement) {
    initGiftEl.parentElement.style.display = (!isInitMode && canGift) ? "" : "none";
    if (isInitMode) initGiftEl.value = "";
  }
}

function openEditMemberModal(memberId) {
  const m = adminMembersList.find(x => x.id === memberId);
  if (!m) return;
  editingMemberId = memberId;
  document.getElementById("memberModalTitle").textContent = "编辑会员信息";
  document.getElementById("mFormNo").value = m.member_no || "";
  document.getElementById("mFormName").value = m.name || "";
  document.getElementById("mFormPhone").value = m.phone || "";
  document.getElementById("mFormWechat").value = m.wechat || "";
  document.getElementById("mFormDiscount").value = String(m.discount_rate ?? 100);
  document.getElementById("mFormStatus").value = m.status || "active";

  const initWrap = document.getElementById("mFormInitRechargeWrap");
  if (initWrap) initWrap.style.display = "none";
  document.getElementById("memberFormModal").classList.add("open");
}

function closeMemberFormModal() {
  document.getElementById("memberFormModal").classList.remove("open");
  editingMemberId = null;
}

async function saveMemberForm() {
  const memberNo = String(document.getElementById("mFormNo").value || "").trim() || generateDefaultMemberNo();
  const name = String(document.getElementById("mFormName").value || "").trim();
  const phone = String(document.getElementById("mFormPhone").value || "").trim();
  const wechat = String(document.getElementById("mFormWechat").value || "").trim();
  const discountRate = Math.min(100, Math.max(10, Number(document.getElementById("mFormDiscount").value || 100)));
  const note = "";
  const status = document.getElementById("mFormStatus").value === "frozen" ? "frozen" : "active";

  if (!name) return alert("请填写会员姓名或称呼");
  if (!phone) return alert("请填写会员手机号");

  if (editingMemberId) {
    const res = await authFetch(`${SUPABASE_URL}/members?id=eq.${editingMemberId}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ member_no: memberNo, name, phone, wechat, discount_rate: discountRate, note, status, updated_at: new Date().toISOString() })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return alert(`保存失败：${err.message || res.status}`);
    }
    closeMemberFormModal();
    await loadMembersAdmin();
    return;
  }

  const res = await authFetch(`${SUPABASE_URL}/members`, {
    method: "POST",
    headers: { ...HEADERS, Prefer: "return=representation" },
    body: JSON.stringify({ member_no: memberNo, name, phone, wechat, discount_rate: discountRate, note, status })
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return alert(`新增会员失败：${err.message || res.status}`);
  }
  const created = await res.json();
  const newMember = Array.isArray(created) ? created[0] : created;

  const initAmt = Number(document.getElementById("mFormInitAmount").value || 0);
  const initGift = Number(document.getElementById("mFormInitGift").value || 0);
  const initMode = document.getElementById("mFormInitMode")?.value === "init" ? "init" : "recharge";

  if (newMember && newMember.id && initMode === "init" && initAmt > 0) {
    const initRes = await authFetch(`${SUPABASE_URL}/rpc/owner_init_member_balance`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_member_id: newMember.id,
        p_amount: Math.max(0, initAmt),
        p_mode: "set",
        p_note: "老系统期初余额导入（不计入营收）"
      })
    });
    const initData = await initRes.json().catch(() => ({}));
    if (!initRes.ok || !initData.ok) {
      alert(`会员已创建，但期初余额初始化失败：${initData.error || initData.message || initRes.status}`);
    }
  } else if (newMember && newMember.id && (initAmt > 0 || initGift > 0)) {
    const adjRes = await authFetch(`${SUPABASE_URL}/rpc/member_adjust_balance`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_member_id: newMember.id,
        p_tx_type: "recharge",
        p_amount: Math.max(0, initAmt),
        p_gift_amount: Math.max(0, initGift),
        p_payment_method: "",
        p_order_no: "",
        p_note: "开卡首充",
        p_operator_email: (authSession && authSession.email) || "",
        p_is_test: (typeof isAdminDebugMode === "function" && isAdminDebugMode()) || isAdminDebugMember(newMember) || String(name || "").trim() === "许丞"
      })
    });
    const adjData = await adjRes.json().catch(() => ({}));
    if (!adjRes.ok || !adjData.ok) {
      alert(`会员已创建，但首充入账失败：${adjData.error || adjData.message || adjRes.status}`);
    }
  }

  closeMemberFormModal();
  await loadMembersAdmin();
}

function toggleMemberOwnerTools(forceOpen) {
  if (typeof isOwner === "function" && !isOwner()) {
    return alert("没有权限：仅店主可使用会员期初初始化工具。");
  }
  const drawer = document.getElementById("memberOwnerToolsDrawer");
  if (!drawer) return;
  const open = forceOpen !== undefined ? Boolean(forceOpen) : (drawer.style.display === "none");
  drawer.style.display = open ? "block" : "none";
}

function parseBatchMemberInitLines(rawText) {
  const lines = String(rawText || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const rows = [];
  const invalid = [];
  lines.forEach((line, idx) => {
    const parts = line.split(/[\t,，;；]+/).map(s => s.trim());
    if (parts.length < 3) {
      invalid.push(`第 ${idx + 1} 行列数不足（需至少：姓名,手机号,余额）`);
      return;
    }
    const [name, phone, balRaw, discRaw = "", ...noteParts] = parts;
    const balance = Number(String(balRaw || "").replace(/[^\d.-]/g, ""));
    const discountRate = discRaw ? Number(discRaw) : 100;
    const phoneDigits = String(phone || "").replace(/\D/g, "");
    if (!name || phoneDigits.length < 6 || !Number.isFinite(balance) || balance < 0) {
      invalid.push(`第 ${idx + 1} 行格式无效（姓名/手机号>=6位/余额>=0）`);
      return;
    }
    rows.push({
      name,
      phone,
      balance,
      discount_rate: Number.isFinite(discountRate) && discountRate >= 10 && discountRate <= 100 ? discountRate : 100,
      note: noteParts.join(" ").trim()
    });
  });
  return { rows, invalid };
}

async function submitBatchMemberInit() {
  if (typeof isOwner === "function" && !isOwner()) {
    return alert("没有权限：仅店主可批量初始化会员期初余额。");
  }
  const raw = document.getElementById("batchInitMemberLines")?.value || "";
  const mode = document.getElementById("batchInitMemberMode")?.value === "add" ? "add" : "set";
  const note = String(document.getElementById("batchInitMemberNote")?.value || "").trim() || "老系统期初余额导入（不计入营收）";
  const stEl = document.getElementById("batchInitMemberStatus");
  const { rows, invalid } = parseBatchMemberInitLines(raw);
  if (invalid.length) {
    return alert(`发现无效行：\n${invalid.slice(0, 6).join("\n")}`);
  }
  if (!rows.length) {
    return alert("请先粘贴至少一条会员期初数据（姓名, 手机号, 余额）。");
  }
  if (!confirm(`确定导入 ${rows.length} 条会员期初余额吗？\n\n本次仅更新会员余额并记录“期初余额导入”，绝不计入营业额与利润。`)) return;
  if (stEl) stEl.textContent = "正在写入期初余额...";
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/owner_batch_init_members`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_rows: rows, p_mode: mode, p_note: note })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      const msg = data.error || data.message || `HTTP ${res.status}`;
      if (stEl) stEl.textContent = `导入失败：${msg}`;
      return alert(`批量导入失败：${msg}`);
    }
    const summary = `完成：新建 ${data.created_count || 0} 人，更新 ${data.updated_count || 0} 人，跳过 ${data.skipped_count || 0} 人（未计入营收）`;
    if (stEl) stEl.textContent = summary;
    document.getElementById("batchInitMemberLines").value = "";
    alert(summary);
    await loadMembersAdmin(true);
  } catch (e) {
    if (stEl) stEl.textContent = "网络异常，导入失败";
    alert("网络异常，批量导入失败");
  }
}

function onMemberAdjustModeChange() {
  if (activeAdjustTxType !== "adjust") return;
  const mode = document.getElementById("adjInitModeSelect")?.value === "add" ? "add" : "set";
  const lbl = document.getElementById("adjAmountLabel");
  const inp = document.getElementById("adjAmountInput");
  if (lbl) lbl.textContent = mode === "set" ? "目标期初余额 (₽)（不计入营收）" : "增减调整金额 (₽)（正加负减，不计营收）";
  if (inp) {
    if (mode === "set") inp.setAttribute("min", "0");
    else inp.removeAttribute("min");
  }
}

function openMemberAdjustModal(memberId, txType) {
  const m = adminMembersList.find(x => x.id === memberId);
  if (!m) return;
  if (txType === "adjust" && typeof isOwner === "function" && !isOwner()) {
    return alert("没有权限：会员期初余额与调账仅限店主操作。");
  }
  activeAdjustMemberId = memberId;
  activeAdjustTxType = txType;

  const isRecharge = txType === "recharge";
  const isAdjust = txType === "adjust";
  document.getElementById("adjustModalTitle").textContent = isRecharge
    ? `会员充值 · ${m.name}`
    : (isAdjust ? `期初余额 / 店主调账 · ${m.name}` : `消费扣款 · ${m.name}`);
  document.getElementById("adjustMemberSummary").textContent = `卡号 ${m.member_no || `#${m.id}`} · 当前剩余：${Number(m.balance || 0)} ₽${Number(m.discount_rate || 100) < 100 ? ` · 专享 ${(Number(m.discount_rate) / 10).toFixed(Number(m.discount_rate) % 10 === 0 ? 0 : 1)} 折` : ""}`;

  const canRecharge = typeof hasPerm !== "function" || hasPerm("members_recharge");
  const canGift = typeof hasPerm !== "function" || hasPerm("members_gift");
  const initModeWrap = document.getElementById("adjInitModeWrap");
  if (initModeWrap) initModeWrap.style.display = isAdjust ? "block" : "none";
  const initModeSel = document.getElementById("adjInitModeSelect");
  if (initModeSel) initModeSel.value = "set";

  const adjAmountEl = document.getElementById("adjAmountInput");
  adjAmountEl.value = isAdjust ? String(Number(m.balance || 0)) : "";
  adjAmountEl.disabled = isRecharge && !canRecharge;
  if (isAdjust) {
    onMemberAdjustModeChange();
  } else {
    adjAmountEl.setAttribute("min", "0");
    document.getElementById("adjAmountLabel").textContent = isRecharge
      ? (canRecharge ? "实收充值金额 (₽)" : "实收充值金额 (₽)（无充值权限，仅可赠送）")
      : "本次扣款金额 (₽)";
  }
  document.getElementById("adjGiftWrap").style.display = (isRecharge && canGift) ? "block" : "none";
  document.getElementById("adjGiftInput").value = "";
  document.getElementById("adjOrderNoWrap").style.display = (!isRecharge && !isAdjust) ? "block" : "none";
  document.getElementById("adjOrderNoInput").value = "";
  document.getElementById("adjNoteInput").value = isAdjust ? "老系统期初余额导入（不计入营收）" : "";

  const origWrap = document.getElementById("adjOrigPriceWrap");
  if (origWrap) {
    origWrap.style.display = (!isRecharge && !isAdjust && Number(m.discount_rate || 100) < 100) ? "block" : "none";
    document.getElementById("adjOrigPriceInput").value = "";
  }

  document.getElementById("memberAdjustModal").classList.add("open");
}

let adminConfirmWaitState = null; // { requestId, memberId, memberName, amount, orderNo, note, expiresAt, pollTimer, tickTimer }

function stopAdminDeductWaitTimers() {
  if (adminConfirmWaitState) {
    if (adminConfirmWaitState.pollTimer) clearInterval(adminConfirmWaitState.pollTimer);
    if (adminConfirmWaitState.tickTimer) clearInterval(adminConfirmWaitState.tickTimer);
  }
}

function closeAdminDeductWaitModal() {
  stopAdminDeductWaitTimers();
  adminConfirmWaitState = null;
  const modal = document.getElementById("memberConfirmWaitModal");
  if (modal) modal.classList.remove("open");
}

function updateAdminWaitCountdown() {
  const el = document.getElementById("mcwCountdown");
  if (!el || !adminConfirmWaitState) return;
  const remainSec = Math.max(0, Math.ceil((new Date(adminConfirmWaitState.expiresAt).getTime() - Date.now()) / 1000));
  const mm = String(Math.floor(remainSec / 60)).padStart(2, "0");
  const ss = String(remainSec % 60).padStart(2, "0");
  el.textContent = `剩余有效期：${mm}:${ss}`;
}

async function pollAdminDeductWaitStatus() {
  if (!adminConfirmWaitState) return;
  const reqId = adminConfirmWaitState.requestId;
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/staff_get_deduct_request_status`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_request_id: reqId })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) return;
    if (!adminConfirmWaitState || adminConfirmWaitState.requestId !== reqId) return;

    if (data.status === "confirmed") {
      const mName = adminConfirmWaitState.memberName;
      const amt = adminConfirmWaitState.amount;
      closeAdminDeductWaitModal();
      alert(`✅ 顾客「${mName}」已确认扣款 ${amt} ₽（扣后余额 ${data.balance_after ?? "-"} ₽）`);
      await loadMembersAdmin(true);
    } else if (data.status === "rejected") {
      closeAdminDeductWaitModal();
      alert("❌ 顾客已拒绝本次扣款请求，余额未扣除。");
    } else if (data.status === "expired") {
      closeAdminDeductWaitModal();
      alert("⌛ 等待确认超时（3分钟），本次扣款已自动取消。");
    } else if (data.status === "cancelled") {
      closeAdminDeductWaitModal();
    }
  } catch (e) {}
}

async function cancelAdminDeductWait() {
  if (!adminConfirmWaitState) {
    closeAdminDeductWaitModal();
    return;
  }
  const reqId = adminConfirmWaitState.requestId;
  closeAdminDeductWaitModal();
  await authFetch(`${SUPABASE_URL}/rpc/staff_cancel_deduct_request`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ p_request_id: reqId })
  }).catch(() => {});
}

async function ownerForceDeductFromWait() {
  if (!adminConfirmWaitState) return;
  const reason = prompt(`【店主紧急强制扣款】\n将为「${adminConfirmWaitState.memberName}」强制扣除 ${adminConfirmWaitState.amount} ₽（顾客流水中将标红显示“店主强制扣款”）。\n\n请填写强制扣款原因（必填）：`);
  if (reason === null) return;
  const trimmed = reason.trim();
  if (!trimmed) {
    return alert("必须填写强制扣款原因！");
  }
  const { memberId, amount, orderNo } = adminConfirmWaitState;
  closeAdminDeductWaitModal();
  const res = await authFetch(`${SUPABASE_URL}/rpc/staff_create_deduct_request`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({
      p_member_id: memberId,
      p_amount: amount,
      p_order_no: orderNo || "",
      p_note: trimmed,
      p_payment_method: "会员余额",
      p_owner_override: true
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    return alert(`强制扣款失败：${data.error || data.message || res.status}`);
  }
  alert(`✅ 已完成店主强制扣款 ${amount} ₽（剩余余额 ${data.balance_after ?? "-"} ₽）`);
  await loadMembersAdmin(true);
}

async function startMemberDeductFlow(memberId, amount, orderNo, note) {
  const m = adminMembersList.find(x => x.id === memberId);
  const res = await authFetch(`${SUPABASE_URL}/rpc/staff_create_deduct_request`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({
      p_member_id: memberId,
      p_amount: amount,
      p_order_no: orderNo || "",
      p_note: note || "门店快捷消费扣款",
      p_payment_method: "会员余额",
      p_owner_override: false
    })
  });
  if (res.status === 404) {
    alert("请先在 Supabase SQL Editor 执行 supabase_upgrade_v17_member_accounts.sql");
    return false;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    alert(`扣款失败：${data.error || data.message || res.status}`);
    return false;
  }

  if (data.status === "completed") {
    alert(`✅ 免密扣款成功：已扣除 ${amount} ₽（剩余 ${data.balance_after ?? "-"} ₽）`);
    await loadMembersAdmin(true);
    return true;
  }

  if (data.status === "pending") {
    stopAdminDeductWaitTimers();
    adminConfirmWaitState = {
      requestId: data.request_id,
      memberId,
      memberName: data.member_name || (m ? m.name : `#${memberId}`),
      amount,
      orderNo: orderNo || "",
      note: note || "",
      expiresAt: data.expires_at,
      pollTimer: setInterval(pollAdminDeductWaitStatus, 2000),
      tickTimer: setInterval(updateAdminWaitCountdown, 1000)
    };
    const sumEl = document.getElementById("mcwSummary");
    if (sumEl) {
      sumEl.innerHTML = `会员：<b>${escHtml(adminConfirmWaitState.memberName)}</b><br/>本次扣款：<b style="font-size:20px;color:#B91C1C;">${amount} ₽</b>`;
    }
    const forceBtn = document.getElementById("btnMcwOwnerForce");
    if (forceBtn) {
      forceBtn.style.display = data.is_owner ? "inline-flex" : "none";
    }
    updateAdminWaitCountdown();
    document.getElementById("memberConfirmWaitModal")?.classList.add("open");
    return true;
  }
  return false;
}

async function openMemberFirstLoginWindow(memberId) {
  const m = adminMembersList.find(x => x.id === memberId);
  if (!m) return;
  const isActivated = m.must_change_password === false;
  const msg = isActivated
    ? `确定为会员「${m.name}」重置密码并开启 10 分钟首次登录窗口？\n（原密码与旧登录状态将失效，顾客需用手机号后 6 位登录并重新设置个人密码，改密完成后将自动重新开启线上消费）`
    : `确定为会员「${m.name}」开启 10 分钟首次登录窗口？\n（顾客将在 10 分钟内使用手机号 + 手机号后 6 位登录并修改个人密码，改密完成后自动开启线上消费）`;
  if (!confirm(msg)) return;

  const res = await authFetch(`${SUPABASE_URL}/rpc/staff_open_member_first_login`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ p_member_id: memberId })
  });
  if (res.status === 404) {
    return alert("请先在 Supabase SQL Editor 执行 supabase_upgrade_v17_member_accounts.sql");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    return alert(`开启失败：${data.error || data.message || res.status}`);
  }
  alert(`✅ 已为「${m.name}」开启 10 分钟首次登录窗口！\n\n请提示顾客打开点餐页顶部【会员】登录：\n账号：${data.phone || m.phone}\n临时密码：${data.default_pwd_hint || "手机号后 6 位"}\n登录后系统会强制要求修改个人密码。`);
  await loadMembersAdmin(true);
}

async function toggleMemberOnlinePay(memberId, enable) {
  const m = adminMembersList.find(x => x.id === memberId);
  if (!m) return;
  const msg = enable
    ? `确定为会员「${m.name}」开启【线上余额消费】？\n开启后，该会员在线上点餐时可直接用卡内余额付款（免扫码）。`
    : `确定为会员「${m.name}」关闭【线上余额消费】？`;
  if (!confirm(msg)) return;

  const res = await authFetch(`${SUPABASE_URL}/rpc/staff_set_member_online_pay`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ p_member_id: memberId, p_enabled: !!enable })
  });
  if (res.status === 404) {
    return alert("请先在 Supabase SQL Editor 执行 supabase_upgrade_v17_member_accounts.sql");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    return alert(`操作失败：${data.error || data.message || res.status}`);
  }
  await loadMembersAdmin(true);
}

async function quickMemberConsume(memberId) {
  const m = adminMembersList.find(x => x.id === memberId);
  const input = document.getElementById(`quickConsumeInput_${memberId}`);
  const amount = Number(input ? input.value : 0);
  if (!amount || amount <= 0) {
    return alert("请输入本次消费金额");
  }
  const bal = Number(m ? m.balance : 0);
  if (amount > bal) {
    return alert(`余额不足：当前剩余 ${bal} ₽，无法扣除 ${amount} ₽`);
  }
  const reqConfirm = Boolean(m && m.require_frontdesk_confirm === true);
  const tip = reqConfirm
    ? `确定向「${m ? m.name : memberId}」发起 ${amount} ₽ 扣款确认请求？（顾客在手机点击确认后才扣款）`
    : `确定为「${m ? m.name : memberId}」免密直接扣款 ${amount} ₽？（扣款后剩余 ${bal - amount} ₽）`;
  if (!confirm(tip)) return;
  await startMemberDeductFlow(memberId, amount, "", "门店快捷消费扣款");
}

function calcDiscountedConsume() {
  const m = adminMembersList.find(x => x.id === activeAdjustMemberId);
  if (!m) return;
  const orig = Number(document.getElementById("adjOrigPriceInput").value || 0);
  const disc = Number(m.discount_rate || 100);
  if (orig > 0) {
    document.getElementById("adjAmountInput").value = String(Math.round((orig * disc) / 100));
  }
}

function closeMemberAdjustModal() {
  document.getElementById("memberAdjustModal").classList.remove("open");
  activeAdjustMemberId = null;
}

async function submitMemberAdjust() {
  if (!activeAdjustMemberId) return;
  const amount = Number(document.getElementById("adjAmountInput").value || 0);
  const gift = activeAdjustTxType === "recharge" ? Number(document.getElementById("adjGiftInput").value || 0) : 0;
  const payMethod = "";
  const orderNo = activeAdjustTxType === "consume" ? String(document.getElementById("adjOrderNoInput").value || "").trim() : "";
  const note = String(document.getElementById("adjNoteInput").value || "").trim();

  if (activeAdjustTxType === "recharge" && amount <= 0 && gift <= 0) {
    return alert("请输入充值金额或赠送金额");
  }
  if (activeAdjustTxType === "consume" && amount <= 0) {
    return alert("请输入消费扣款金额");
  }

  if (activeAdjustTxType === "consume") {
    const mid = activeAdjustMemberId;
    closeMemberAdjustModal();
    await startMemberDeductFlow(mid, amount, orderNo, note || "门店消费扣款");
    return;
  }

  if (activeAdjustTxType === "adjust") {
    if (typeof isOwner === "function" && !isOwner()) {
      return alert("没有权限：仅店主可初始化/调整会员期初余额");
    }
    const mode = document.getElementById("adjInitModeSelect")?.value === "add" ? "add" : "set";
    if (!Number.isFinite(amount) || (mode === "set" && amount < 0) || (mode === "add" && amount === 0)) {
      return alert(mode === "set" ? "请输入有效的非负期初目标余额" : "请输入非 0 的调账金额");
    }
    const res = await authFetch(`${SUPABASE_URL}/rpc/owner_init_member_balance`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_member_id: activeAdjustMemberId,
        p_amount: amount,
        p_mode: mode,
        p_note: note || "老系统期初余额导入（不计入营收）"
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return alert(`操作失败：${data.error || data.message || res.status}`);
    }
    closeMemberAdjustModal();
    await loadMembersAdmin(true);
    return;
  }

  const targetMem = adminMembersList.find(x => x.id === activeAdjustMemberId);
  const isDbg = (typeof isAdminDebugMode === "function" && isAdminDebugMode()) || isAdminDebugMember(targetMem);
  const finalNote = note || (isDbg ? "调试充值" : "");

  const res = await authFetch(`${SUPABASE_URL}/rpc/member_adjust_balance`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({
      p_member_id: activeAdjustMemberId,
      p_tx_type: activeAdjustTxType,
      p_amount: amount,
      p_gift_amount: gift,
      p_payment_method: payMethod,
      p_order_no: orderNo,
      p_note: finalNote,
      p_operator_email: (authSession && authSession.email) || "",
      p_is_test: isDbg
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    return alert(`操作失败：${data.error || data.message || res.status}`);
  }
  closeMemberAdjustModal();
  await loadMembersAdmin();
}

async function openMemberTxModal(memberId) {
  const m = adminMembersList.find(x => x.id === memberId);
  if (!m) return;
  document.getElementById("memberTxModalTitle").textContent = `消费记录  ${m.name}`;
  const tbody = document.getElementById("memberTxTableBody");
  const mobileList = document.getElementById("memberTxMobileList");
  tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#64748b;padding:16px;">正在读取流水...</td></tr>`;
  if (mobileList) mobileList.innerHTML = `<div style="text-align:center;color:#64748b;padding:16px;font-size:13px;">正在读取流水...</div>`;
  document.getElementById("memberTxModal").classList.add("open");

  try {
    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
    const res = await authFetch(`${SUPABASE_URL}/member_transactions?member_id=eq.${memberId}&created_at=gte.${encodeURIComponent(oneYearAgo.toISOString())}&select=*&order=created_at.desc&limit=100`, { headers: HEADERS });
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#64748b;padding:16px;">暂无充值或消费记录</td></tr>`;
      if (mobileList) mobileList.innerHTML = `<div style="text-align:center;color:#64748b;padding:16px;font-size:13px;">暂无充值或消费记录</div>`;
      return;
    }
    const typeLabel = {
      recharge: `<span class="tag" style="background:#DCFCE7;color:#15803D;">充值</span>`,
      consume: `<span class="tag" style="background:#FEF3C7;color:#92400E;">消费</span>`,
      refund: `<span class="tag" style="background:#EFF6FF;color:#1D4ED8;">退款</span>`,
      adjust: `<span class="tag" style="background:#F1F5F9;color:#475569;">调账</span>`
    };
    const mobileCards = [];
    tbody.innerHTML = rows.map(tx => {
      const amt = Number(tx.amount || 0);
      const gift = Number(tx.gift_amount || 0);
      const balAfter = Number(tx.balance_after || 0);
      const isOverdraftTx = balAfter < 0 || /余额透支冲突/.test(String(tx.note || ""));
      const sign = tx.tx_type === "consume" ? "-" : (amt < 0 ? "" : "+");
      const amtColor = (tx.tx_type === "consume" || amt < 0) ? "#B91C1C" : "#15803D";
      const badgeHtml = (tx.tx_type === "adjust" && tx.payment_method === "期初余额导入")
        ? `<span class="tag" style="background:#EFF6FF;color:#1D4ED8;">期初导入</span>`
        : (typeLabel[tx.tx_type] || escHtml(tx.tx_type));
      const detailParts = [];
      if (tx.payment_method) detailParts.push(tx.payment_method);
      if (tx.order_no) detailParts.push(`单号 ${tx.order_no}`);
      if (tx.note) detailParts.push(tx.note);
      const detailText = detailParts.join(" · ") || "-";
      const opShort = (tx.operator_email || "-").split("@")[0];
      const timeStr = formatMoscowDT(tx.created_at);

      mobileCards.push(`
        <div class="member-tx-card${isOverdraftTx ? " is-overdraft" : ""}">
          <div class="member-tx-card-head">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              ${badgeHtml}
              <span style="font-size:12px;color:#786452;">${escHtml(timeStr)}</span>
            </div>
            <div style="text-align:right;font-weight:800;color:${amtColor};">
              ${sign}${amt} ₽${gift > 0 ? `<span style="font-size:11px;color:#B45309;margin-left:4px;">(赠 ${gift}₽)</span>` : ""}
            </div>
          </div>
          <div class="member-tx-card-meta">
            <span>变动后余额：<b style="color:${balAfter < 0 ? "#DC2626" : "#2C1E14"};">${balAfter} ₽</b></span>
            <span style="color:#786452;">经办：${escHtml(opShort)}</span>
          </div>
          <div class="member-tx-card-note">${escHtml(detailText)}</div>
        </div>
      `);

      return `
        <tr style="${isOverdraftTx ? "background:#FFF5F5;" : ""}">
          <td style="white-space:nowrap;">${timeStr}</td>
          <td style="white-space:nowrap;">${badgeHtml}</td>
          <td style="font-weight:800;color:${amtColor};white-space:nowrap;">
            <div>${sign}${amt} ₽</div>
            ${gift > 0 ? `<div style="font-size:11px;font-weight:600;color:#B45309;">赠 ${gift} ₽</div>` : ""}
          </td>
          <td style="white-space:nowrap;font-weight:${balAfter < 0 ? "800" : "600"};color:${balAfter < 0 ? "#DC2626" : "inherit"};">${balAfter} ₽</td>
          <td style="word-break:break-word;">${escHtml(detailText)}</td>
          <td style="font-size:11.5px;color:#64748b;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escHtml(tx.operator_email || "-")}">${escHtml(opShort)}</td>
        </tr>
      `;
    }).join("");
    if (mobileList) mobileList.innerHTML = mobileCards.join("");
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#b91c1c;padding:16px;">读取流水失败</td></tr>`;
    if (mobileList) mobileList.innerHTML = `<div style="text-align:center;color:#b91c1c;padding:16px;font-size:13px;">读取流水失败</div>`;
  }
}

function closeMemberTxModal() {
  document.getElementById("memberTxModal").classList.remove("open");
}

async function deleteMember(memberId) {
  const m = adminMembersList.find(x => x.id === memberId);
  if (!m) return;
  const bal = Number(m.balance || 0);
  if (!doubleConfirmDelete(`确定删除会员「${m.name}」（当前余额 ${bal} ₽）吗？删除后会员资料与消费记录将永久删除，无法恢复。`)) return;
  const res = await authFetch(`${SUPABASE_URL}/members?id=eq.${memberId}`, {
    method: "DELETE",
    headers: HEADERS
  });
  if (!res.ok) {
    return alert("删除失败，请检查权限或网络");
  }
  await loadMembersAdmin();
}

// ================= 会员管理：从共享抽奖池赠送优惠券 =================
let activeCouponMemberId = null;
let memberCouponPoolPrizes = [];
let memberCouponOwnedList = [];
let memberCouponGrantBusy = false;

function formatPrizeTypeBadge(prizeType, prizeValue) {
  const val = String(prizeValue || "").trim();
  if (prizeType === "cash") return val ? `直减 ${val} ₽` : "现金抵扣券";
  if (prizeType === "discount") {
    const pct = parseFloat(val.replace("%", ""));
    if (!isNaN(pct) && pct > 0 && pct < 100) {
      const zhe = Number((pct / 10).toFixed(1));
      return `${Number.isInteger(zhe) ? zhe : zhe} 折券`;
    }
    return val ? `折扣 ${val}` : "折扣券";
  }
  if (prizeType === "item") return val ? `赠品：${val}` : "赠品券";
  return val || prizeType || "优惠券";
}

async function openMemberCouponModal(memberId) {
  const m = adminMembersList.find(x => x.id === memberId);
  if (!m) return;
  activeCouponMemberId = memberId;
  const titleEl = document.getElementById("memberCouponModalTitle");
  const sumEl = document.getElementById("memberCouponSummary");
  if (titleEl) {
    titleEl.innerHTML = `${pencilIcon("ticket")} 赠送优惠券 · ${escHtml(m.name)}`;
  }
  if (sumEl) {
    sumEl.textContent = `会员 ${m.name}（${m.member_no || `#${m.id}`} · ${m.phone || "无手机号"}）｜与抽奖池共享同一券池，赠送后立即生效（有效期 30 天），线上点餐自动选用核销（每次限用 1 张），也可线下扫码核销。`;
  }
  document.getElementById("memberCouponModal")?.classList.add("open");
  await loadMemberCouponModalData();
}

function closeMemberCouponModal() {
  document.getElementById("memberCouponModal")?.classList.remove("open");
  activeCouponMemberId = null;
}

async function loadMemberCouponModalData() {
  if (!activeCouponMemberId) return;
  const bodyEl = document.getElementById("memberCouponModalBody");
  if (bodyEl) {
    bodyEl.innerHTML = `<div style="text-align:center;color:#64748b;padding:24px 12px;">正在读取共享券池库存与会员持券...</div>`;
  }
  try {
    let prizes = [];
    let owned = [];

    const poolRpcRes = await authFetch(`${SUPABASE_URL}/rpc/staff_get_coupon_pool_summary`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({})
    });
    if (poolRpcRes.ok) {
      const poolData = await poolRpcRes.json().catch(() => ({}));
      if (poolData && poolData.ok && Array.isArray(poolData.prizes)) {
        prizes = poolData.prizes;
      }
    } else if (poolRpcRes.status === 404) {
      // 兼容尚未执行 v30 SQL：回退直接查询 lottery_prizes + coupons(pool)
      const [pRes, cRes] = await Promise.all([
        authFetch(`${SUPABASE_URL}/lottery_prizes?select=*&order=active.desc,id.asc`, { headers: HEADERS }),
        authFetch(`${SUPABASE_URL}/coupons?select=prize_id,status&status=eq.pool&limit=2000`, { headers: HEADERS })
      ]);
      const pRows = pRes.ok ? await pRes.json().catch(() => []) : [];
      const cRows = cRes.ok ? await cRes.json().catch(() => []) : [];
      const poolMap = {};
      if (Array.isArray(cRows)) {
        cRows.forEach(c => {
          poolMap[c.prize_id] = (poolMap[c.prize_id] || 0) + 1;
        });
      }
      prizes = (Array.isArray(pRows) ? pRows : []).map(p => ({
        ...p,
        pool_count: poolMap[p.id] || 0
      }));
    }

    const memRpcRes = await authFetch(`${SUPABASE_URL}/rpc/staff_get_member_coupons`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_member_id: activeCouponMemberId })
    });
    if (memRpcRes.ok) {
      const memData = await memRpcRes.json().catch(() => ({}));
      if (memData && memData.ok && Array.isArray(memData.coupons)) {
        owned = memData.coupons;
      }
    } else if (memRpcRes.status === 404) {
      const cRes = await authFetch(`${SUPABASE_URL}/coupons?member_id=eq.${activeCouponMemberId}&status=in.(claimed,used)&select=*&order=id.desc&limit=50`, { headers: HEADERS });
      const rows = cRes.ok ? await cRes.json().catch(() => []) : [];
      owned = Array.isArray(rows) ? rows : [];
    }

    memberCouponPoolPrizes = prizes;
    memberCouponOwnedList = owned;
    renderMemberCouponModalBody();
  } catch (e) {
    if (bodyEl) {
      bodyEl.innerHTML = `<div style="text-align:center;color:#B91C1C;padding:24px 12px;">读取券池失败，请检查网络后重试。</div>`;
    }
  }
}

function renderMemberCouponModalBody() {
  const bodyEl = document.getElementById("memberCouponModalBody");
  if (!bodyEl) return;

  const poolHtml = memberCouponPoolPrizes.length === 0
    ? `<div style="padding:18px;text-align:center;color:#64748b;background:#F8FAFC;border:1px dashed #CBD5E1;border-radius:10px;">
         当前抽奖/优惠券池暂无奖项，请先在「会员与活动 → 抽奖管理」添加奖项并生成券码。
       </div>`
    : memberCouponPoolPrizes.map(p => {
        const poolCount = Number(p.pool_count || 0);
        const maxGrant = Math.min(5, poolCount);
        const typeBadge = formatPrizeTypeBadge(p.prize_type, p.prize_value);
        const qtyOptions = maxGrant > 0
          ? Array.from({ length: maxGrant }, (_, idx) => `<option value="${idx + 1}">${idx + 1} 张</option>`).join("")
          : `<option value="0">0 张</option>`;
        return `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px;border:1px solid ${poolCount > 0 ? '#E8D8C3' : '#E2E8F0'};background:${poolCount > 0 ? '#FFFDF9' : '#F8FAFC'};border-radius:10px;margin-bottom:8px;${poolCount <= 0 ? 'opacity:0.72;' : ''}">
            <div style="min-width:180px;flex:1;">
              <div style="font-weight:800;font-size:14px;color:#2C1E14;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span>${escHtml(p.name_zh || p.name_ru || `奖项 #${p.id}`)}</span>
                <span class="tag" style="background:#FEF3C7;color:#92400E;">${escHtml(typeBadge)}</span>
                ${p.active === false ? `<span class="tag" style="background:#F1F5F9;color:#64748B;">抽奖已停用</span>` : ""}
              </div>
              <div style="font-size:12px;color:#64748B;margin-top:4px;">
                共享券池余量：<b style="color:${poolCount > 0 ? '#15803D' : '#DC2626'};">${poolCount} 张</b>
                ${p.name_ru && p.name_ru !== p.name_zh ? ` · ${escHtml(p.name_ru)}` : ""}
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
              <select id="grantCouponQty_${p.id}" style="padding:5px 8px;border:1px solid #DECBB4;border-radius:7px;font-size:12.5px;background:#fff;" ${poolCount <= 0 || memberCouponGrantBusy ? "disabled" : ""}>
                ${qtyOptions}
              </select>
              <button type="button" class="btn ${poolCount > 0 ? 'btn-amber' : 'btn-gray'}" style="padding:6px 12px;font-size:12.5px;" ${poolCount <= 0 || memberCouponGrantBusy ? "disabled" : ""} onclick="grantCouponToMember(${p.id})">
                ${poolCount > 0 ? `${pencilIcon("gift", true)} 赠送` : "池内无余券"}
              </button>
            </div>
          </div>
        `;
      }).join("");

  const nowMs = Date.now();
  const ownedHtml = memberCouponOwnedList.length === 0
    ? `<div style="font-size:12.5px;color:#64748B;padding:12px 0;text-align:center;">该会员名下暂无优惠券</div>`
    : memberCouponOwnedList.slice(0, 30).map(c => {
        const st = c.effective_status || (
          (c.status === "used" || c.used_at) ? "used"
            : (c.expires_at && new Date(c.expires_at).getTime() < nowMs ? "expired"
              : (c.valid_from && new Date(c.valid_from).getTime() > nowMs ? "pending" : "available"))
        );
        const stBadge = st === "available"
          ? `<span class="tag" style="background:#DCFCE7;color:#15803D;">可使用</span>`
          : (st === "pending"
            ? `<span class="tag" style="background:#FEF3C7;color:#B45309;">待生效</span>`
            : (st === "used"
              ? `<span class="tag" style="background:#E2E8F0;color:#475569;">已核销</span>`
              : `<span class="tag" style="background:#FEE2E2;color:#B91C1C;">已过期</span>`));
        return `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border-bottom:1px dashed #EFE6DA;font-size:12.5px;">
            <div style="min-width:0;flex:1;">
              <div style="font-weight:700;color:#2C1E14;">${escHtml(c.prize_name_zh || c.prize_name_ru || c.code)} ${stBadge}</div>
              <div style="font-size:11.5px;color:#64748B;margin-top:2px;font-family:monospace;word-break:break-all;">
                ${escHtml(c.code)} · ${c.order_no ? `订单 ${escHtml(c.order_no)}` : "会员赠券"} · 有效期至 ${escHtml(formatMoscowDT(c.expires_at))}
              </div>
            </div>
            ${st === "available" ? `<button type="button" class="btn btn-green" style="padding:4px 9px;font-size:11.5px;" onclick="closeMemberCouponModal();switchTab('scan');inspectCouponRaw('${escHtml(c.code)}')">去核销</button>` : ""}
          </div>
        `;
      }).join("");

  const availCount = memberCouponOwnedList.filter(c => {
    const st = c.effective_status || (c.status === "used" || c.used_at ? "used" : (c.expires_at && new Date(c.expires_at).getTime() < nowMs ? "expired" : "available"));
    return st === "available";
  }).length;

  bodyEl.innerHTML = `
    <div style="font-size:13px;font-weight:800;color:#2C1E14;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;">
      <span>共享抽奖券池（从池中直接发放）</span>
      <button type="button" class="btn btn-gray" style="padding:4px 9px;font-size:11.5px;" onclick="closeMemberCouponModal();switchTab('lottery')">去抽奖池补券</button>
    </div>
    ${poolHtml}
    <div style="margin-top:14px;padding-top:12px;border-top:1px solid #EFE6DA;">
      <div style="font-size:13px;font-weight:800;color:#2C1E14;margin-bottom:6px;">
        该会员当前持券（可用 ${availCount} 张 / 共 ${memberCouponOwnedList.length} 张）
      </div>
      <div style="background:#FFFBF5;border:1px solid #EFE6DA;border-radius:10px;padding:2px 8px;">
        ${ownedHtml}
      </div>
    </div>
  `;
}

async function grantCouponToMember(prizeId) {
  if (!activeCouponMemberId || memberCouponGrantBusy) return;
  const m = adminMembersList.find(x => x.id === activeCouponMemberId);
  const prize = memberCouponPoolPrizes.find(p => Number(p.id) === Number(prizeId));
  const qtyEl = document.getElementById(`grantCouponQty_${prizeId}`);
  const count = Math.max(1, Math.min(5, Number(qtyEl ? qtyEl.value : 1) || 1));
  if (!prize || Number(prize.pool_count || 0) < count) {
    return alert("共享券池余量不足，请先在「抽奖管理」中预生成奖券放入券池。");
  }
  const tip = `确定从共享券池向会员「${m ? m.name : activeCouponMemberId}」赠送 ${count} 张「${prize.name_zh || prize.name_ru}」吗？\n（赠送后立即生效，有效期 30 天，奖池余量将同步扣减）`;
  if (!confirm(tip)) return;

  memberCouponGrantBusy = true;
  renderMemberCouponModalBody();
  try {
    let res = await authFetch(`${SUPABASE_URL}/rpc/staff_grant_member_coupon`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        p_member_id: activeCouponMemberId,
        p_prize_id: Number(prizeId),
        p_count: count
      })
    });
    // 兼容旧版 v18 的 2 参数签名（仅当 count === 1 时自动回退）
    if (res.status === 404 && count === 1) {
      res = await authFetch(`${SUPABASE_URL}/rpc/staff_grant_member_coupon`, {
        method: "POST",
        headers: HEADERS,
        body: JSON.stringify({
          p_member_id: activeCouponMemberId,
          p_prize_id: Number(prizeId)
        })
      });
    }
    if (res.status === 404) {
      alert("请先在 Supabase SQL Editor 执行 supabase_upgrade_v30_member_coupon_gift_qr.sql");
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data || !data.ok) {
      const errMap = {
        POOL_EMPTY: `共享券池余量不足（当前仅剩 ${data?.available ?? 0} 张），请先去抽奖池生成券码。`,
        FORBIDDEN: "当前账号没有赠送会员优惠券的权限，请联系店主开通。",
        MEMBER_NOT_FOUND: "未找到该会员记录。",
        PRIZE_NOT_FOUND: "未找到该奖项。"
      };
      alert(`赠送失败：${errMap[data?.error] || data?.error || data?.message || res.status}`);
      return;
    }
    const grantedCount = Number(data.count || 1);
    const firstCode = data.coupon?.code || "";
    alert(`已成功向「${m ? m.name : activeCouponMemberId}」赠送 ${grantedCount} 张「${prize.name_zh || prize.name_ru}」${firstCode ? `（券码 ${firstCode}${grantedCount > 1 ? " 等" : ""}）` : ""}！`);
    await loadMemberCouponModalData();
    if (typeof loadLotteryAdmin === "function" && typeof prizeList !== "undefined" && prizeList.length > 0) {
      loadLotteryAdmin();
    }
  } catch (e) {
    alert("网络异常，赠送失败，请重试。");
  } finally {
    memberCouponGrantBusy = false;
    if (activeCouponMemberId) renderMemberCouponModalBody();
  }
}
