// ================= 商家端订单轮询、卡片渲染、调试单清理与统计 =================
let latestDebugOrderIds = [];
let latestHistoryOrders = [];
const expandedHistoryDates = new Set();

function isDebugOrderRecord(o) {
  if (!o) return false;
  if (o.is_test === true) return true;
  return typeof o.note === "string" && o.note.includes("[DEBUG]");
}

async function cleanupDebugOrders() {
  if (!latestDebugOrderIds.length) return;
  if (!confirm(`确定删除全部 ${latestDebugOrderIds.length} 笔调试测试单吗？删除后不可恢复。`)) return;
  try {
    const res = await authFetch(`${SUPABASE_URL}/orders?id=in.(${latestDebugOrderIds.join(",")})`, {
      method: "DELETE",
      headers: HEADERS
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await fetchOrders();
  } catch (e) {
    alert("清理调试单失败：" + (e.message || ""));
  }
}

async function archiveAndCleanupOldOrders() {
  try {
    const rpcRes = await authFetch(`${SUPABASE_URL}/rpc/archive_and_cleanup_orders`, {
      method: "POST",
      headers: HEADERS,
      body: "{}"
    });
    if (rpcRes.ok) return;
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
  } catch (e) {}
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
      ? `<span class="tag" style="background:#dcfce7;color:#15803d;">🚚 速递单（已收款，可出餐等快递取件）</span>`
      : `<span class="tag" style="background:#fee2e2;color:#b91c1c;">🚚 速递单（未确认收款，暂勿出餐给快递）</span>`;
  } else if (isPreorder && o.status !== "cancelled") {
    preorderBadge = o.is_paid
      ? `<span class="tag" style="background:#dcfce7;color:#15803d;">🚀 提前自提${arrivalSuffix}（已付款，请立即提前备餐）</span>`
      : `<span class="tag" style="background:#fee2e2;color:#b91c1c;">⏳ 提前自提${arrivalSuffix}（未确认收款，暂勿提前制作）</span>`;
  }
  const discountAmt = Number(o.discount_amount || 0);
  const couponBadge = (discountAmt > 0 || o.coupon_code)
    ? `<span class="tag" style="background:#FEF3C7;color:#92400E;">🎫 已用券${o.coupon_code ? ` ${escHtml(o.coupon_code)}` : ""}${discountAmt > 0 ? ` (-${discountAmt} ₽)` : ""}</span>`
    : "";
  const canLottery = adminLotteryMinAmount <= 0 || Number(o.total_price || 0) >= adminLotteryMinAmount;
  const proofUrl = safeHttpUrl(o.payment_proof_url);
  const trackUrl = safeHttpUrl(o.courier_track_url);
  let lotteryBadge = "";
  if (o.lottery_status === "won") {
    lotteryBadge = `<span class="tag badge-won">🎁 已中奖：${escHtml(o.lottery_prize || '')} · 编码 ${escHtml(o.lottery_code || '')}</span>`;
  } else if (o.lottery_status === "lost") {
    lotteryBadge = `<span class="tag badge-muted">🎁 已抽奖：未中奖</span>`;
  } else if (o.is_paid && o.status !== "cancelled" && canLottery) {
    lotteryBadge = `<span class="tag badge-wait">🎁 已解锁待抽奖</span>`;
  } else if (adminLotteryMinAmount > 0 && o.status !== "cancelled" && !canLottery) {
    lotteryBadge = `<span class="tag badge-muted">未满 ${adminLotteryMinAmount}₽ 抽奖门槛</span>`;
  }

  return `
    <div class="order-card ${o.status}${isDebugOrd ? ' debug-order' : ''}">
      <div class="order-head">
        <span>订单号：${displayNo}，桌号：${escHtml(o.table_num)}</span>
        <span>${o.total_price} ₽</span>
      </div>
      ${o.courier_arriving_at && o.status !== "cancelled" ? `
        <div style="background:#FEF2F2;border:1.5px solid #B91C1C;color:#991B1B;border-radius:8px;padding:8px 10px;margin-bottom:8px;font-size:13px;font-weight:800;">
          📣 顾客提醒：速递员快到了，请出餐到门口！（${formatMoscowDT(o.courier_arriving_at)}）
        </div>
      ` : ""}
      <div class="order-meta">
        <span>时间：${timeStr}</span>
        ${isDebugOrd ? `<span class="tag" style="background:#EDE9FE;color:#6D28D9;border:1px solid #C4B5FD;">🧪 调试单（不计营业额）</span>` : ""}
        ${o.nickname ? `<span class="tag">昵称：${escHtml(o.nickname)}</span>` : ""}
        ${customerPhone ? `<a href="tel:${customerTelHref}" class="tag" style="background:#dcfce7;color:#15803d;text-decoration:none;">📞 ${escHtml(customerPhone)}</a>` : ""}
        ${o.spice ? `<span class="tag">口味：${escHtml(o.spice)}</span>` : ""}
        ${o.claim_pin ? `<span class="tag" style="background:#eff6ff;color:#1d4ed8;">🔑 口令：${escHtml(o.claim_pin)}</span>` : ""}
        ${o.is_paid ? `<span class="tag badge-paid">✅ 已收款</span>` : ""}
        ${proofUrl ? `<span class="tag" style="background:#eff6ff;color:#1d4ed8;">📸 已传付款截图</span>` : ""}
        ${preorderBadge}
        ${couponBadge}
        ${lotteryBadge}
      </div>
      <div class="order-items">
        ${(o.items || []).map(i => `<div><b>${escHtml(i.name_zh || i.name)}</b>${i.name_zh ? ` / ${escHtml(i.name)}` : ''}${i.spice ? ` <span class="tag" style="background:#fef2f2;color:#b91c1c;">${escHtml(i.spice)}</span>` : ''} × ${i.qty} (${i.price * i.qty} ₽)</div>`).join("")}
      </div>
      ${cleanNote ? `<div class="order-note">备注: ${escHtml(cleanNote)}</div>` : ""}
      ${proofUrl ? (() => {
        const aiSt = o.proof_ai_status || "";
        const aiSum = o.proof_ai_summary || "";
        let aiBadge = `<span style="display:inline-block;margin-top:4px;padding:2px 8px;border-radius:6px;font-size:12px;font-weight:700;background:#F1F5F9;color:#475569;">🤖 AI 核验中 / 未配置</span>`;
        if (aiSt === "matched") {
          aiBadge = `<span style="display:inline-block;margin-top:4px;padding:3px 8px;border-radius:6px;font-size:12px;font-weight:700;background:#DCFCE7;color:#15803D;border:1px solid #86EFAC;">${escHtml(aiSum || "✅ AI 核验通过")}</span>`;
        } else if (aiSt === "mismatch") {
          aiBadge = `<span style="display:inline-block;margin-top:4px;padding:3px 8px;border-radius:6px;font-size:12px;font-weight:700;background:#FEE2E2;color:#B91C1C;border:1px solid #FCA5A5;">${escHtml(aiSum || "⚠️ AI 发现异常，请人工仔细核对")}</span>`;
        } else if (aiSum) {
          aiBadge = `<span style="display:inline-block;margin-top:4px;padding:3px 8px;border-radius:6px;font-size:12px;font-weight:700;background:#FEF3C7;color:#92400E;border:1px solid #FDE68A;">${escHtml(aiSum)}</span>`;
        }
        return `
        <div style="display:flex;align-items:center;gap:10px;background:#F8FAFC;border:1px solid ${aiSt === 'mismatch' ? '#FCA5A5' : (aiSt === 'matched' ? '#86EFAC' : '#CBD5E1')};border-radius:8px;padding:8px 10px;margin-bottom:10px;flex-wrap:wrap;">
          <a href="${escHtml(proofUrl)}" target="_blank" rel="noopener">
            <img src="${escHtml(proofUrl)}" alt="付款截图" style="width:64px;height:64px;object-fit:cover;border-radius:6px;border:1px solid #CBD5E1;display:block;" />
          </a>
          <div style="font-size:12.5px;color:#334155;flex:1;min-width:180px;">
            <div style="font-weight:700;">📸 顾客已上传付款截图 · <a href="${escHtml(proofUrl)}" target="_blank" rel="noopener" style="color:#2563eb;font-weight:600;text-decoration:none;">查看大图 ↗</a></div>
            <div>${aiBadge}</div>
          </div>
        </div>
      `;
      })() : ""}
      <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
        ${trackUrl ? `
          <a href="${escHtml(trackUrl)}" target="_blank" rel="noopener" class="btn btn-blue" style="text-decoration:none;">📍 查看骑手实时位置</a>
        ` : ""}
        ${o.status !== "cancelled" && !o.is_paid ? `
          <button class="btn btn-amber" onclick="confirmOrderPaid(${o.id})">${canLottery ? "💰 已收款 / 解锁抽奖" : "💰 确认收款"}</button>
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

async function fetchOrders() {
  if (isFetchingOrders) return;
  isFetchingOrders = true;
  try {
    const res = await authFetch(`${SUPABASE_URL}/orders?select=*&order=id.desc&limit=300`, { headers: HEADERS });
    if (!res.ok) return;
    const orders = await res.json();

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
      let alertedNewOrder = false;
      if (maxId > lastMaxOrderId) {
        const newOrders = orders.filter(o => (Number(o.id) || 0) > lastMaxOrderId);
        const realNewOrders = newOrders.filter(o => !isDebugOrderRecord(o));
        lastMaxOrderId = maxId;
        if (realNewOrders.length > 0) {
          playOrderAlert(realNewOrders.length, realNewOrders[0] || null);
          alertedNewOrder = true;
        }
      }
      orders.forEach(o => {
        if (isDebugOrderRecord(o)) return;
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
    const todayOrders = [];
    const historyOrders = [];
    let todaySum = 0;
    let todayCount = 0;
    latestDebugOrderIds = [];

    orders.forEach(o => {
      const isDebugOrd = isDebugOrderRecord(o);
      if (isDebugOrd) latestDebugOrderIds.push(o.id);
      const dStr = toDateStr(new Date(o.created_at));
      if (dStr === todayStr) {
        todayOrders.push(o);
        if (o.status !== "cancelled" && !isDebugOrd) {
          todaySum += (o.total_price || 0);
          todayCount += 1;
        }
      } else {
        historyOrders.push(o);
      }
    });

    document.getElementById("todayTotalAmount").textContent = `${todaySum} ₽`;
    document.getElementById("todayOrderCount").textContent = `${todayCount} 单`;

    const debugBar = document.getElementById("debugCleanupBar");
    if (debugBar) {
      if (latestDebugOrderIds.length > 0) {
        debugBar.className = "debug-cleanup-bar";
        debugBar.style.display = "flex";
        debugBar.innerHTML = `
          <span>🧪 当前共有 ${latestDebugOrderIds.length} 笔调试测试单（已自动排除出营业额统计）</span>
          <button type="button" class="btn btn-gray" style="padding:5px 12px;font-size:12.5px;background:#6D28D9;color:#fff;" onclick="cleanupDebugOrders()">🧹 一键清理全部调试单</button>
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

  const groups = new Map();
  latestHistoryOrders.forEach(o => {
    const dateKey = toDateStr(new Date(o.created_at));
    if (!groups.has(dateKey)) {
      groups.set(dateKey, { orders: [], validCount: 0, validSum: 0 });
    }
    const g = groups.get(dateKey);
    g.orders.push(o);
    if (o.status !== "cancelled" && !isDebugOrderRecord(o)) {
      g.validCount += 1;
      g.validSum += (o.total_price || 0);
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
            <span>${isExpanded ? '▾' : '▸'} 📅 ${dateKey}</span>
            <span style="font-size:12px;color:#64748b;font-weight:600;">(${grp.validCount} 笔有效 / 共 ${grp.orders.length} 笔)</span>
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
  await archiveAndCleanupOldOrders();
  const res = await authFetch(`${SUPABASE_URL}/daily_stats?select=*&order=stat_date.desc`, { headers: HEADERS });
  if (!res.ok) return;
  const rows = await res.json();
  const tbody = document.getElementById("dailyStatsBody");
  if (rows.length === 0) {
    tbody.innerHTML = "<tr><td colspan='3' style='color:#64748b;text-align:center;'>暂无历史统计数据</td></tr>";
    return;
  }
  tbody.innerHTML = rows.map(r => `
    <tr>
      <td><b>${r.stat_date}</b></td>
      <td>${r.order_count} 单</td>
      <td style="color:#16a34a;font-weight:700;">${r.total_amount} ₽</td>
    </tr>
  `).join("");
}

async function setOrderStatus(id, status) {
  await authFetch(`${SUPABASE_URL}/orders?id=eq.${id}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ status })
  });
  fetchOrders();
}

async function confirmOrderPaid(id) {
  const res = await authFetch(`${SUPABASE_URL}/orders?id=eq.${id}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ is_paid: true, paid_at: new Date().toISOString() })
  });
  if (!res.ok) {
    alert("操作失败，请确认已在 Supabase 执行 supabase_lottery.sql");
    return;
  }
  fetchOrders();
}

// ================= 统计分析（周内均值 / 时段波峰波谷 / 菜品饼图与 Top3 & Bottom3） =================
let analyticsDays = 30;
let analyticsHourMetric = "orders";
let analyticsCategory = "__ALL_CAT__";
let latestAnalyticsData = null;

function setAnalyticsHourMetric(metric) {
  analyticsHourMetric = metric === "revenue" ? "revenue" : "orders";
  if (latestAnalyticsData) renderOrderAnalytics();
}

function setAnalyticsCategory(catKey) {
  analyticsCategory = catKey || "__ALL_CAT__";
  if (latestAnalyticsData) renderOrderAnalytics();
}

async function loadOrderAnalytics(daysOverride) {
  if (daysOverride !== undefined) analyticsDays = daysOverride;
  [7, 30, 90, 0].forEach(d => {
    const btn = document.getElementById(`anaRange${d}`);
    if (btn) btn.classList.toggle("active", analyticsDays === d);
  });

  const bodyEl = document.getElementById("analyticsBody");
  if (!bodyEl) return;
  bodyEl.innerHTML = `<div class="panel-card" style="text-align:center;color:#786452;padding:24px;">⏳ 正在从数据库汇总统计（自动补齐昨日及更早归档）...</div>`;

  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/get_order_analytics`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_days: analyticsDays })
    });
    if (res.status === 404) {
      bodyEl.innerHTML = `
        <div class="panel-card" style="border-color:#F59E0B;background:#FFFBEB;">
          <h3>📊 尚未开启永久统计分析库表</h3>
          <p style="font-size:13px;color:#78350F;line-height:1.6;">请在 Supabase Dashboard → <b>SQL Editor</b> 执行新增脚本 <code>supabase_upgrade_v8_analytics.sql</code>，即可启用「永久菜品/时段汇总 + 30 天自动原子归档 + 可视化图表」。</p>
        </div>
      `;
      return;
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) {
      bodyEl.innerHTML = `<div class="panel-card" style="color:#b91c1c;">加载统计失败（HTTP ${res.status}），请稍后点击刷新重试。</div>`;
      return;
    }
    latestAnalyticsData = data;
    renderOrderAnalytics();
  } catch (e) {
    bodyEl.innerHTML = `<div class="panel-card" style="color:#b91c1c;">网络异常，无法读取统计分析数据。</div>`;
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
  const categories = [];
  const catSeen = new Set();
  allDishes.forEach(d => {
    const key = String(d.category_ru || "Другое");
    if (!catSeen.has(key)) {
      catSeen.add(key);
      categories.push({
        key,
        label: d.category_zh ? `${d.category_zh} / ${key}` : key
      });
    }
  });
  if (analyticsCategory !== "__ALL_CAT__" && !catSeen.has(analyticsCategory)) {
    analyticsCategory = "__ALL_CAT__";
  }

  let rawSlices = [];
  if (analyticsCategory === "__ALL_CAT__") {
    const catTotals = new Map();
    allDishes.forEach(d => {
      if (Number(d.qty || 0) <= 0) return;
      const key = String(d.category_ru || "Другое");
      const label = d.category_zh || key;
      if (!catTotals.has(key)) catTotals.set(key, { label, qty: 0, revenue: 0 });
      const row = catTotals.get(key);
      row.qty += Number(d.qty || 0);
      row.revenue += Number(d.revenue || 0);
    });
    rawSlices = Array.from(catTotals.values()).sort((a, b) => b.qty - a.qty);
  } else {
    rawSlices = allDishes
      .filter(d => String(d.category_ru || "Другое") === analyticsCategory && Number(d.qty || 0) > 0)
      .map(d => ({ label: d.name_zh || d.name_ru || "菜品", qty: Number(d.qty || 0), revenue: Number(d.revenue || 0) }))
      .sort((a, b) => b.qty - a.qty);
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
  if (totalSoldQty <= 0 || slices.length === 0) {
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
    : `<div style="color:#64748b;font-size:13px;">所选条件下暂无已售菜品</div>`;

  const scopedDishes = analyticsCategory === "__ALL_CAT__"
    ? allDishes
    : allDishes.filter(d => String(d.category_ru || "Другое") === analyticsCategory);
  const top3 = scopedDishes.filter(d => Number(d.qty || 0) > 0).sort((a, b) => (b.qty - a.qty) || (b.revenue - a.revenue)).slice(0, 3);
  const bottom3 = scopedDishes.filter(d => d.available).sort((a, b) => (a.qty - b.qty) || (a.revenue - b.revenue)).slice(0, 3);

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

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px;">
      <div>
        <h3 style="margin:0;">🥧 菜品系列售卖占比与红黑榜</h3>
        ${excludedCount > 0 ? `<div style="font-size:12px;color:#786452;margin-top:3px;">已按后台设置排除 <b>${excludedCount}</b> 道不参与菜品统计的项目 <button type="button" class="btn btn-gray" style="padding:2px 8px;font-size:11px;margin-left:4px;" onclick="switchTab('menu')">去菜单调整 ›</button></div>` : `<div style="font-size:12px;color:#786452;margin-top:3px;">可在「菜单管理」按单品或整系列排除米饭/饮料等不参与排行</div>`}
      </div>
      <select style="padding:6px 10px;border:1px solid #DECBB4;border-radius:8px;font-size:13px;background:#fff;color:#2C1E14;" onchange="setAnalyticsCategory(this.value)">
        <option value="__ALL_CAT__" ${analyticsCategory === "__ALL_CAT__" ? "selected" : ""}>全部菜品（按系列汇总占比）</option>
        ${categories.map(c => `<option value="${escHtml(c.key)}" ${analyticsCategory === c.key ? "selected" : ""}>只看系列：${escHtml(c.label)}</option>`).join("")}
      </select>
    </div>
    <div class="pie-layout">
      <svg viewBox="0 0 208 208" width="196" height="196" style="flex-shrink:0;">${pieSvg}</svg>
      <div class="pie-legend">${legendHtml}</div>
    </div>
    <div class="rank-tables-grid">
      <div class="rank-box">
        <div class="rank-box-title">🔥 热门前三名（销量最高）</div>
        <table class="stats-table" style="box-shadow:none;border-radius:0;">
          <thead><tr><th>菜品</th><th>销量</th><th>销售额</th></tr></thead>
          <tbody>${renderRankRows(top3, "暂无热销记录")}</tbody>
        </table>
      </div>
      <div class="rank-box">
        <div class="rank-box-title cold">🧊 销量最少前三名（仅在售菜品）</div>
        <table class="stats-table" style="box-shadow:none;border-radius:0;">
          <thead><tr><th>菜品</th><th>销量</th><th>销售额</th></tr></thead>
          <tbody>${renderRankRows(bottom3, "暂无在售菜品")}</tbody>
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
  const emptyDayNote = closedDays === 0
    ? `<div style="margin-top:8px;font-size:12px;color:#B45309;font-weight:600;">💡 说明：为避免今天未打烊的半天拉低均值，统计基于「截至昨日已关账完整天」；首日营业订单将在明日自动纳入。</div>`
    : `<div style="margin-top:6px;font-size:12px;color:#786452;">统计周期：${escHtml(s.start_date || "-")} ~ ${escHtml(s.end_date || "-")}（共 ${closedDays} 个已关账日，已排除取消单与测试单）</div>`;

  bodyEl.innerHTML = `
    <div class="analytics-kpi-grid">
      <div class="analytics-kpi">
        <div class="analytics-kpi-lbl">区间总营业额</div>
        <div class="analytics-kpi-val" style="color:#C86D14;">${Math.round(Number(s.total_revenue || 0))} ₽</div>
      </div>
      <div class="analytics-kpi">
        <div class="analytics-kpi-lbl">日均营业额</div>
        <div class="analytics-kpi-val">${Math.round(Number(s.avg_daily_revenue || 0))} ₽</div>
      </div>
      <div class="analytics-kpi">
        <div class="analytics-kpi-lbl">总有效单数</div>
        <div class="analytics-kpi-val">${Number(s.total_orders || 0)} 单</div>
      </div>
      <div class="analytics-kpi">
        <div class="analytics-kpi-lbl">平均客单价</div>
        <div class="analytics-kpi-val">${Math.round(Number(s.avg_ticket || 0))} ₽</div>
      </div>
    </div>

    <div class="panel-card">
      <h3>🍽️ 堂食 / 打包 / Yandex 速递 营业额占比</h3>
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
      <h3>📊 周一 ~ 周日 日均营业额对比（备货与排班参考）</h3>
      ${renderWeekdayBarChart(latestAnalyticsData.weekday_stats)}
    </div>

    <div class="panel-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
        <h3 style="margin:0;">📈 一日波峰波谷（莫斯科时间 MSK）</h3>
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
