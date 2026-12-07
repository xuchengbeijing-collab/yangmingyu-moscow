// ================= 商家端会员储值与消费管理 =================
let adminMembersList = [];
let memberFilterMode = "all"; // all | has_balance | frozen
let activeAdjustMemberId = null;
let activeAdjustTxType = "recharge"; // recharge | consume | refund | adjust
let editingMemberId = null;

function generateDefaultMemberNo() {
  const now = new Date();
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const rnd = String(Math.floor(1000 + Math.random() * 9000));
  return `VIP${y}${m}${d}-${rnd}`;
}

function setMemberFilter(mode) {
  memberFilterMode = mode;
  ["mFilterAll", "mFilterBal", "mFilterFrozen"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.remove("active");
  });
  const map = { all: "mFilterAll", has_balance: "mFilterBal", frozen: "mFilterFrozen" };
  const activeEl = document.getElementById(map[mode]);
  if (activeEl) activeEl.classList.add("active");
  renderMembersList();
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

    return `
      <div class="order-card" style="border-left-color:${isFrozen ? '#94A3B8' : (bal > 0 ? '#16A34A' : '#C86D14')};${isFrozen ? 'opacity:0.75;' : ''}">
        <div class="order-head">
          <span style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span>${escHtml(m.name)}</span>
            <span class="tag">${escHtml(m.member_no || `#${m.id}`)}</span>
            ${disc < 100 ? `<span class="tag" style="background:#FEF3C7;color:#92400E;">${discountText}</span>` : ""}
            ${isFrozen ? `<span class="tag" style="background:#F1F5F9;color:#475569;">${pencilIcon("ban", true)} 已冻结</span>` : ""}
          </span>
          <span style="font-size:18px;font-weight:900;color:${bal > 0 ? '#15803D' : '#64748B'};">剩余 ${bal} ₽</span>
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
          <button type="button" class="btn btn-amber" style="padding:6px 12px;font-size:12.5px;" onclick="quickMemberConsume(${m.id})">${pencilIcon("utensils", true)} 确认扣款</button>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="btn btn-green" style="padding:6px 12px;font-size:12.5px;" onclick="openMemberAdjustModal(${m.id}, 'recharge')">${pencilIcon("wallet", true)} 充值</button>
          <button type="button" class="btn btn-gray" style="padding:6px 12px;font-size:12.5px;" onclick="openMemberTxModal(${m.id})">${pencilIcon("calendar", true)} 消费记录</button>
          <button type="button" class="btn btn-blue" style="padding:6px 12px;font-size:12.5px;" onclick="openEditMemberModal(${m.id})">${pencilIcon("edit", true)} 编辑</button>
          <button type="button" class="btn btn-red" style="padding:6px 12px;font-size:12.5px;" onclick="deleteMember(${m.id})">${pencilIcon("trash", true)} 删除</button>
        </div>
      </div>
    `;
  }).join("");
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

  // 开卡首充：没有充值 / 赠送权限的运营看不到对应输入框
  const canRecharge = typeof hasPerm !== "function" || hasPerm("members_recharge");
  const canGift = typeof hasPerm !== "function" || hasPerm("members_gift");
  const initWrap = document.getElementById("mFormInitRechargeWrap");
  if (initWrap) initWrap.style.display = (canRecharge || canGift) ? "block" : "none";
  const initAmtEl = document.getElementById("mFormInitAmount");
  const initGiftEl = document.getElementById("mFormInitGift");
  initAmtEl.value = "";
  initGiftEl.value = "";
  if (initAmtEl.parentElement) initAmtEl.parentElement.style.display = canRecharge ? "" : "none";
  if (initGiftEl.parentElement) initGiftEl.parentElement.style.display = canGift ? "" : "none";
  document.getElementById("memberFormModal").classList.add("open");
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

  if (newMember && newMember.id && (initAmt > 0 || initGift > 0)) {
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
        p_operator_email: (authSession && authSession.email) || ""
      })
    });
    const adjData = await adjRes.json().catch(() => ({}));
    if (!adjRes.ok || !adjData.ok) {
      alert(`会员已创建，但首充入账失败：${adjData.error || adjRes.status}`);
    }
  }

  closeMemberFormModal();
  await loadMembersAdmin();
}

function openMemberAdjustModal(memberId, txType) {
  const m = adminMembersList.find(x => x.id === memberId);
  if (!m) return;
  activeAdjustMemberId = memberId;
  activeAdjustTxType = txType;

  const isRecharge = txType === "recharge";
  document.getElementById("adjustModalTitle").textContent = isRecharge
    ? `会员充值 · ${m.name}`
    : `消费扣款 · ${m.name}`;
  document.getElementById("adjustMemberSummary").textContent = `卡号 ${m.member_no || `#${m.id}`} · 当前剩余：${Number(m.balance || 0)} ₽${Number(m.discount_rate || 100) < 100 ? ` · 专享 ${(Number(m.discount_rate) / 10).toFixed(Number(m.discount_rate) % 10 === 0 ? 0 : 1)} 折` : ""}`;

  const canRecharge = typeof hasPerm !== "function" || hasPerm("members_recharge");
  const canGift = typeof hasPerm !== "function" || hasPerm("members_gift");
  document.getElementById("adjAmountLabel").textContent = isRecharge
    ? (canRecharge ? "实收充值金额 (₽)" : "实收充值金额 (₽)（无充值权限，仅可赠送）")
    : "本次扣款金额 (₽)";
  const adjAmountEl = document.getElementById("adjAmountInput");
  adjAmountEl.value = "";
  adjAmountEl.disabled = isRecharge && !canRecharge;
  document.getElementById("adjGiftWrap").style.display = (isRecharge && canGift) ? "block" : "none";
  document.getElementById("adjGiftInput").value = "";
  document.getElementById("adjOrderNoWrap").style.display = isRecharge ? "none" : "block";
  document.getElementById("adjOrderNoInput").value = "";
  document.getElementById("adjNoteInput").value = "";

  const origWrap = document.getElementById("adjOrigPriceWrap");
  if (origWrap) {
    origWrap.style.display = !isRecharge && Number(m.discount_rate || 100) < 100 ? "block" : "none";
    document.getElementById("adjOrigPriceInput").value = "";
  }

  document.getElementById("memberAdjustModal").classList.add("open");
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
  if (!confirm(`确定为「${m ? m.name : memberId}」扣款 ${amount} ₽？（扣款后剩余 ${bal - amount} ₽）`)) return;
  const res = await authFetch(`${SUPABASE_URL}/rpc/member_adjust_balance`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({
      p_member_id: memberId,
      p_tx_type: "consume",
      p_amount: amount,
      p_gift_amount: 0,
      p_payment_method: "",
      p_order_no: "",
      p_note: "门店快捷消费扣款",
      p_operator_email: (authSession && authSession.email) || ""
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    return alert(`扣款失败：${data.error || data.message || res.status}`);
  }
  await loadMembersAdmin();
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
      p_note: note,
      p_operator_email: (authSession && authSession.email) || ""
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
  tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#64748b;padding:16px;">正在读取流水...</td></tr>`;
  document.getElementById("memberTxModal").classList.add("open");

  try {
    const res = await authFetch(`${SUPABASE_URL}/member_transactions?member_id=eq.${memberId}&select=*&order=created_at.desc&limit=100`, { headers: HEADERS });
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#64748b;padding:16px;">暂无充值或消费记录</td></tr>`;
      return;
    }
    const typeLabel = {
      recharge: `<span class="tag" style="background:#DCFCE7;color:#15803D;">充值</span>`,
      consume: `<span class="tag" style="background:#FEF3C7;color:#92400E;">消费</span>`,
      refund: `<span class="tag" style="background:#EFF6FF;color:#1D4ED8;">退款</span>`,
      adjust: `<span class="tag" style="background:#F1F5F9;color:#475569;">调账</span>`
    };
    tbody.innerHTML = rows.map(tx => {
      const amt = Number(tx.amount || 0);
      const gift = Number(tx.gift_amount || 0);
      const sign = tx.tx_type === "consume" ? "-" : "+";
      const amtColor = tx.tx_type === "consume" ? "#B91C1C" : "#15803D";
      const detailParts = [];
      if (tx.payment_method) detailParts.push(tx.payment_method);
      if (tx.order_no) detailParts.push(`单号 ${tx.order_no}`);
      if (tx.note) detailParts.push(tx.note);
      return `
        <tr>
          <td style="white-space:nowrap;">${formatMoscowDT(tx.created_at)}</td>
          <td style="white-space:nowrap;">${typeLabel[tx.tx_type] || escHtml(tx.tx_type)}</td>
          <td style="font-weight:800;color:${amtColor};white-space:nowrap;">
            <div>${sign}${amt} ₽</div>
            ${gift > 0 ? `<div style="font-size:11px;font-weight:600;color:#B45309;">赠 ${gift} ₽</div>` : ""}
          </td>
          <td style="white-space:nowrap;">${Number(tx.balance_after || 0)} ₽</td>
          <td style="word-break:break-word;">${escHtml(detailParts.join(" · ") || "-")}</td>
          <td style="font-size:11.5px;color:#64748b;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escHtml(tx.operator_email || "-")}">${escHtml((tx.operator_email || "-").split("@")[0])}</td>
        </tr>
      `;
    }).join("");
  } catch (e) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#b91c1c;padding:16px;">读取流水失败</td></tr>`;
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
