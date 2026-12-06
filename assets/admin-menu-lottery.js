// ================= 商家端菜单管理、拖拽排序、扫码核销与抽奖池管理 =================
const expandedAdminCats = new Set();
const expandedCatManageKeys = new Set();
const expandedDishManageIds = new Set();
let adminCategoryOrder = [];

function sortAdminMenuItems() {
  const idxMap = new Map(adminCategoryOrder.map((k, idx) => [String(k), idx]));
  adminMenuItems.sort((a, b) => {
    const ka = String(a.category || "Другое");
    const kb = String(b.category || "Другое");
    const ia = idxMap.has(ka) ? idxMap.get(ka) : 999999;
    const ib = idxMap.has(kb) ? idxMap.get(kb) : 999999;
    if (ia !== ib) return ia - ib;
    const sa = Number(a.sort_order) || Number(a.id) || 0;
    const sb = Number(b.sort_order) || Number(b.id) || 0;
    if (sa !== sb) return sa - sb;
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  });
}

function setMenuSortStatus(text, isError = false) {
  const el = document.getElementById("menuSortStatus");
  if (!el) return;
  el.style.color = isError ? "#dc2626" : "#15803d";
  el.textContent = text;
  if (text && !isError) {
    clearTimeout(el._timer);
    el._timer = setTimeout(() => { el.textContent = ""; }, 2600);
  }
}

function attachTouchReorder(container, itemSelector, handleSelector, getOrderSig, onChanged) {
  if (!container) return;
  container.querySelectorAll(handleSelector).forEach(handle => {
    handle.addEventListener("pointerdown", (e) => {
      const item = handle.closest(itemSelector);
      if (!item || item.parentElement !== container) return;
      e.preventDefault();
      e.stopPropagation();
      const beforeSig = getOrderSig();
      item.classList.add("dragging-item");

      const onMove = (ev) => {
        ev.preventDefault();
        const y = ev.clientY;
        if (y < 72) window.scrollBy(0, -10);
        else if (y > window.innerHeight - 72) window.scrollBy(0, 10);

        const siblings = Array.from(container.children).filter(el => el.matches(itemSelector) && el !== item);
        for (const sib of siblings) {
          const rect = sib.getBoundingClientRect();
          const mid = rect.top + rect.height / 2;
          if (y < mid && item.compareDocumentPosition(sib) & Node.DOCUMENT_POSITION_PRECEDING) {
            container.insertBefore(item, sib);
            break;
          }
          if (y > mid && item.compareDocumentPosition(sib) & Node.DOCUMENT_POSITION_FOLLOWING) {
            container.insertBefore(item, sib.nextSibling);
            break;
          }
        }
      };

      const onEnd = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        item.classList.remove("dragging-item");
        if (getOrderSig() !== beforeSig) {
          onChanged();
        }
      };

      window.addEventListener("pointermove", onMove, { passive: false });
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    });
  });
}

function updateAdminMenuVersionUI(ver) {
  const badge = document.getElementById("adminMenuVersionBadge");
  if (!badge) return;
  if (!ver) {
    badge.textContent = "版本心跳: 未同步";
    return;
  }
  const shortVer = String(ver).slice(-6);
  badge.textContent = `POS版本心跳: #${shortVer}`;
  badge.style.color = "#15803d";
}

async function bumpAdminMenuVersion(isManual = false) {
  const nextVer = String(Date.now());
  const btn = document.getElementById("btnSyncPosMenuVer");
  if (isManual && btn) {
    btn.disabled = true;
    btn.textContent = "⏳ 正在推送...";
  }
  try {
    const res = await authFetch(`${SUPABASE_URL}/settings?on_conflict=key`, {
      method: "POST",
      headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
      body: JSON.stringify({ key: "menu_version", value: nextVer })
    });
    if (res.ok) {
      updateAdminMenuVersionUI(nextVer);
      if (isManual && btn) {
        btn.textContent = "✅ 已通知 POS";
        setTimeout(() => { btn.textContent = "🔄 推送同步到 POS"; }, 2000);
      }
      return true;
    } else if (isManual) {
      alert("推送菜单版本失败：请确认已执行 supabase_upgrade_v12_pos.sql");
    }
  } catch (e) {
    if (isManual) alert("网络异常，无法更新菜单版本号");
  } finally {
    if (isManual && btn) btn.disabled = false;
  }
  return false;
}

async function saveCategoryOrderFromDom() {
  const container = document.getElementById("menuAdminList");
  if (!container) return;
  const newOrder = Array.from(container.querySelectorAll(":scope > .cat-group"))
    .map(el => el.dataset.catKey)
    .filter(Boolean);
  adminCategoryOrder = newOrder;
  sortAdminMenuItems();
  setMenuSortStatus("正在保存分类顺序...");
  try {
    await saveSingleSetting("category_order", JSON.stringify(newOrder));
    await bumpAdminMenuVersion(false);
    setMenuSortStatus("✅ 分类顺序已保存并同步 POS");
  } catch (e) {
    setMenuSortStatus("保存分类顺序失败", true);
  }
}

async function saveDishOrderFromBody(bodyEl) {
  if (!bodyEl) return;
  const rows = Array.from(bodyEl.querySelectorAll(":scope > .menu-row"));
  const updates = [];
  rows.forEach((row, idx) => {
    const id = Number(row.dataset.dishId);
    const newSort = (idx + 1) * 10;
    const item = adminMenuItems.find(x => x.id === id);
    if (item && Number(item.sort_order) !== newSort) {
      item.sort_order = newSort;
      updates.push({ id, sort_order: newSort });
    }
  });
  sortAdminMenuItems();
  if (updates.length === 0) return;
  setMenuSortStatus("正在保存菜品顺序...");
  try {
    const results = await Promise.all(updates.map(u =>
      authFetch(`${SUPABASE_URL}/menu?id=eq.${u.id}`, {
        method: "PATCH",
        headers: HEADERS,
        body: JSON.stringify({ sort_order: u.sort_order })
      })
    ));
    if (results.some(r => !r.ok)) {
      throw new Error("请先在 Supabase SQL Editor 执行 supabase_upgrade_v5_menu_sort.sql");
    }
    await bumpAdminMenuVersion(false);
    setMenuSortStatus("✅ 菜品顺序已保存并同步 POS");
  } catch (e) {
    setMenuSortStatus(e.message || "保存失败", true);
    alert(e.message || "保存菜品顺序失败，请先执行 supabase_upgrade_v5_menu_sort.sql");
  }
}

function nudgeDomItem(el, delta, onSave) {
  if (!el || !el.parentElement) return;
  const parent = el.parentElement;
  if (delta < 0) {
    let prev = el.previousElementSibling;
    while (prev && !prev.classList.contains(el.classList[0])) prev = prev.previousElementSibling;
    if (prev) { parent.insertBefore(el, prev); onSave(); }
  } else {
    let next = el.nextElementSibling;
    while (next && !next.classList.contains(el.classList[0])) next = next.nextElementSibling;
    if (next) { parent.insertBefore(el, next.nextSibling); onSave(); }
  }
}

function toggleCatManage(key) {
  if (expandedCatManageKeys.has(key)) expandedCatManageKeys.delete(key);
  else expandedCatManageKeys.add(key);
  renderAdminMenuList();
}

function toggleDishManage(id) {
  if (expandedDishManageIds.has(id)) expandedDishManageIds.delete(id);
  else expandedDishManageIds.add(id);
  renderAdminMenuList();
}

function renderAdminMenuList() {
  const container = document.getElementById("menuAdminList");
  if (!adminMenuItems || adminMenuItems.length === 0) {
    container.innerHTML = "<p style='color:#64748b;'>暂无菜品，请在上方添加</p>";
    return;
  }
  sortAdminMenuItems();
  const groups = new Map();
  adminMenuItems.forEach(i => {
    const key = String(i.category || "Другое");
    const label = i.category_zh ? `${i.category_zh} / ${key}` : key;
    if (!groups.has(key)) groups.set(key, { label, catRu: key, catZh: i.category_zh || "", items: [] });
    groups.get(key).items.push(i);
  });

  const toolbar = `
    <div class="cat-toolbar">
      <div style="font-size:13px;color:#475569;font-weight:600;">
        共 ${groups.size} 个分类，${adminMenuItems.length} 道菜品
        <span id="menuSortStatus" style="font-size:12px;font-weight:700;margin-left:6px;"></span>
      </div>
      <div style="display:flex;gap:8px;">
        <button type="button" class="btn btn-gray" style="padding:5px 12px;font-size:12px;" onclick="toggleAllAdminCategories()">${[...groups.keys()].every(key => expandedAdminCats.has(key)) ? '全部折叠' : '全部展开'}</button>
      </div>
    </div>
  `;

  let html = toolbar;
  for (const [key, grp] of groups.entries()) {
    const isCollapsed = !expandedAdminCats.has(key);
    const isCatManageOpen = expandedCatManageKeys.has(key);
    const safeKey = key.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const safeZh = (grp.catZh || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const includedCount = grp.items.filter(x => x.include_in_stats !== false).length;
    const allStatsOn = includedCount === grp.items.length;
    const statsLabel = allStatsOn
      ? `${pencilIcon('chart-bar', true)} 全系列计入统计`
      : (includedCount === 0 ? `${pencilIcon('ban', true)} 整系列不计统计` : `${pencilIcon('chart-bar', true)} 部分计入(${includedCount}/${grp.items.length})`);
    const statsBtnCls = allStatsOn ? "btn-green" : (includedCount === 0 ? "btn-gray" : "btn-amber");
    html += `
      <div class="cat-group" data-cat-key="${escHtml(key)}">
        <div class="cat-group-head ${isCollapsed && !isCatManageOpen ? 'collapsed' : ''}" onclick="toggleAdminCategory('${safeKey}')">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;">
            <span class="drag-handle cat-drag-handle" title="按住拖动分类顺序" onclick="event.stopPropagation()">⋮⋮</span>
            <span style="word-break:break-word;">${isCollapsed ? '▸' : '▾'} ${escHtml(grp.label)} <span style="font-size:12px;color:#64748b;font-weight:600;">(${grp.items.length} 道)</span></span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;" onclick="event.stopPropagation()">
            <button type="button" class="btn ${isCatManageOpen ? 'btn-amber' : 'btn-gray'}" style="padding:4px 10px;font-size:12px;" onclick="toggleCatManage('${safeKey}')">${pencilIcon('settings', true)} 管理 ${isCatManageOpen ? '▴' : '▾'}</button>
            <button type="button" class="btn btn-gray" style="padding:4px 8px;font-size:12px;" onclick="toggleAdminCategory('${safeKey}')">${isCollapsed ? '展开' : '收起'}</button>
          </div>
        </div>
        <div class="cat-manage-bar ${isCatManageOpen ? 'open' : ''}" onclick="event.stopPropagation()">
          <button type="button" class="btn ${statsBtnCls}" style="padding:5px 10px;font-size:12px;" onclick="toggleCategoryStats('${safeKey}', ${!allStatsOn})">${statsLabel}</button>
          <button type="button" class="btn btn-amber" style="padding:5px 10px;font-size:12px;" onclick="openRenameCatModal('${safeKey}', '${safeZh}')">${pencilIcon('edit', true)} 改名</button>
          <button type="button" class="sort-step-btn" title="上移系列" onclick="nudgeDomItem(this.closest('.cat-group'), -1, saveCategoryOrderFromDom)">↑ 上移系列</button>
          <button type="button" class="sort-step-btn" title="下移系列" onclick="nudgeDomItem(this.closest('.cat-group'), 1, saveCategoryOrderFromDom)">↓ 下移系列</button>
        </div>
        <div class="cat-group-body ${isCollapsed ? 'collapsed' : ''}">
          ${grp.items.map(i => {
            const isDishManageOpen = expandedDishManageIds.has(i.id);
            return `
            <div class="menu-row" data-dish-id="${i.id}">
              <div style="display:flex;align-items:center;gap:10px;">
                <span class="drag-handle dish-drag-handle" title="按住拖动菜品顺序">⋮⋮</span>
                ${i.image_url ? `<img src="${escHtml(i.image_url)}" alt="" style="width:48px;height:48px;border-radius:8px;object-fit:cover;border:1px solid #E8D8C3;" onerror="this.style.display='none'" />` : ""}
                <div style="flex:1;min-width:0;">
                  <div>
                    ${i.is_hot ? `<span class="tag" style="background:#FEF2F2;color:#B91C1C;margin-right:4px;">${pencilIcon('star', true)} 招牌</span>` : ""}
                    ${i.is_addon ? `<span class="tag" style="background:#FDF3E1;color:#A6530A;margin-right:4px;">${pencilIcon('cart', true)} 加购</span>` : ""}
                    ${i.has_spice ? `<span class="tag" style="background:#FDF7EC;color:#7C4A15;border:1px solid #E5C79B;margin-right:4px;">${pencilIcon('flame', true)} 可选辣度</span>` : ""}
                    ${i.include_in_stats === false ? `<span class="tag" style="background:#F1F5F9;color:#475569;margin-right:4px;">${pencilIcon('ban', true)} 不计统计</span>` : ""}
                    <b>${escHtml(i.name_zh || i.name)}</b>${i.name_zh ? ` / ${escHtml(i.name)}` : ''}
                    — <b>${i.price} ₽</b>
                  </div>
                  ${(i.description_zh || i.description) ? `<div class="menu-desc-sub">简介：${escHtml(i.description_zh || '')} ${i.description ? `(${escHtml(i.description)})` : ''}</div>` : ''}
                </div>
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; padding-top:8px; border-top:1px dashed #EFE6DA;">
                <button class="btn ${i.available ? 'btn-green' : 'btn-gray'}" style="padding:6px 12px;font-size:12.5px;" onclick="toggleMenu(${i.id}, ${!i.available})">
                  ${i.available ? '在售 (点此售罄)' : '已售罄 (点此恢复)'}
                </button>
                <button class="btn btn-blue" style="padding:6px 12px;font-size:12.5px;" onclick="openEditMenu(${i.id})">编辑</button>
                <button type="button" class="btn ${isDishManageOpen ? 'btn-amber' : 'btn-gray'}" style="padding:6px 12px;font-size:12.5px;" onclick="toggleDishManage(${i.id})">${pencilIcon('settings', true)} 管理 ${isDishManageOpen ? '▴' : '▾'}</button>
              </div>
              <div class="dish-manage-drawer ${isDishManageOpen ? 'open' : ''}">
                <button class="btn ${i.is_hot ? 'btn-red' : 'btn-gray'}" style="padding:5px 10px;font-size:12px;" onclick="toggleMenuField(${i.id}, 'is_hot', ${!i.is_hot})">${i.is_hot ? `${pencilIcon('star', true)} 已设招牌` : '设为招牌'}</button>
                <button class="btn ${i.is_addon ? 'btn-blue' : 'btn-gray'}" style="padding:5px 10px;font-size:12px;" onclick="toggleMenuField(${i.id}, 'is_addon', ${!i.is_addon})">${i.is_addon ? `${pencilIcon('cart', true)} 已设加购推荐` : '设为加购推荐'}</button>
                <button class="btn ${i.has_spice ? 'btn-amber' : 'btn-gray'}" style="padding:5px 10px;font-size:12px;" onclick="toggleMenuField(${i.id}, 'has_spice', ${!i.has_spice})">${i.has_spice ? `${pencilIcon('flame', true)} 可选辣度` : '设为可选辣度'}</button>
                <button class="btn ${i.include_in_stats !== false ? 'btn-green' : 'btn-gray'}" style="padding:5px 10px;font-size:12px;" onclick="toggleMenuField(${i.id}, 'include_in_stats', ${i.include_in_stats === false})">${i.include_in_stats !== false ? `${pencilIcon('chart-bar', true)} 计入统计` : `${pencilIcon('ban', true)} 未计入统计`}</button>
                <button type="button" class="sort-step-btn" title="上移一道" onclick="const b = this.closest('.cat-group-body'); nudgeDomItem(this.closest('.menu-row'), -1, () => saveDishOrderFromBody(b))">↑ 上移</button>
                <button type="button" class="sort-step-btn" title="下移一道" onclick="const b = this.closest('.cat-group-body'); nudgeDomItem(this.closest('.menu-row'), 1, () => saveDishOrderFromBody(b))">↓ 下移</button>
                <button class="btn btn-amber" style="padding:5px 10px;font-size:12px;" onclick="copyMenuToForm(${i.id})">${pencilIcon('copy', true)} 复制新增</button>
                <button class="btn btn-red" style="padding:5px 10px;font-size:12px;" onclick="deleteMenu(${i.id})">${pencilIcon('trash', true)} 删除</button>
              </div>
            </div>
          `;
          }).join("")}
        </div>
      </div>
    `;
  }
  container.innerHTML = html;

  attachTouchReorder(
    container,
    ".cat-group",
    ".cat-drag-handle",
    () => Array.from(container.querySelectorAll(":scope > .cat-group")).map(el => el.dataset.catKey).join("|"),
    saveCategoryOrderFromDom
  );
  container.querySelectorAll(".cat-group-body").forEach(bodyEl => {
    attachTouchReorder(
      bodyEl,
      ".menu-row",
      ".dish-drag-handle",
      () => Array.from(bodyEl.querySelectorAll(":scope > .menu-row")).map(el => el.dataset.dishId).join("|"),
      () => saveDishOrderFromBody(bodyEl)
    );
  });
}

let renamingCatRu = "";

function openRenameCatModal(catRu, catZh) {
  renamingCatRu = catRu;
  document.getElementById("rcNameRu").value = catRu || "";
  document.getElementById("rcNameZh").value = catZh || "";
  const stEl = document.getElementById("rcTranslateStatus");
  if (stEl) stEl.textContent = "";
  document.getElementById("renameCatModal").classList.add("open");
}

function closeRenameCatModal() {
  renamingCatRu = "";
  document.getElementById("renameCatModal").classList.remove("open");
}

async function saveRenameCategory() {
  const newRu = document.getElementById("rcNameRu").value.trim();
  const newZh = document.getElementById("rcNameZh").value.trim();
  if (!newRu && !newZh) { alert("请至少填写一个分类名称"); return; }

  const targetItems = adminMenuItems.filter(i => String(i.category || "Другое") === renamingCatRu);
  for (const item of targetItems) {
    await authFetch(`${SUPABASE_URL}/menu?id=eq.${item.id}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({
        category: newRu || item.category,
        category_zh: newZh
      })
    });
  }
  const nextCatRu = newRu || renamingCatRu;
  const idx = adminCategoryOrder.indexOf(renamingCatRu);
  if (idx >= 0 && nextCatRu !== renamingCatRu) {
    adminCategoryOrder[idx] = nextCatRu;
    saveSingleSetting("category_order", JSON.stringify(adminCategoryOrder)).catch(() => {});
  }
  if (expandedAdminCats.has(renamingCatRu)) {
    expandedAdminCats.delete(renamingCatRu);
    expandedAdminCats.add(nextCatRu);
  }
  closeRenameCatModal();
  await bumpAdminMenuVersion(false);
  fetchAdminMenu();
}

function toggleAdminCategory(key) {
  if (expandedAdminCats.has(key)) expandedAdminCats.delete(key);
  else expandedAdminCats.add(key);
  renderAdminMenuList();
}

function toggleAllAdminCategories() {
  const categoryKeys = Array.from(new Set(adminMenuItems.map(i => String(i.category || "Другое"))));
  const allExpanded = categoryKeys.length > 0 && categoryKeys.every(key => expandedAdminCats.has(key));
  expandedAdminCats.clear();
  if (!allExpanded) {
    categoryKeys.forEach(key => expandedAdminCats.add(key));
  }
  renderAdminMenuList();
}

async function fetchAdminMenu() {
  let [menuRes, settingsRes] = await Promise.all([
    authFetch(`${SUPABASE_URL}/menu?select=*&order=sort_order.asc,id.asc`, { headers: HEADERS }),
    authFetch(`${SUPABASE_URL}/settings?select=key,value&key=in.(category_order,menu_version)`, { headers: HEADERS })
  ]);
  if (!menuRes.ok) {
    menuRes = await authFetch(`${SUPABASE_URL}/menu?select=*&order=id.asc`, { headers: HEADERS });
  }
  adminMenuItems = menuRes.ok ? await menuRes.json() : [];
  if (settingsRes.ok) {
    try {
      const rows = await settingsRes.json();
      if (Array.isArray(rows)) {
        const catRow = rows.find(r => r.key === "category_order");
        if (catRow && catRow.value) {
          const parsed = JSON.parse(catRow.value);
          if (Array.isArray(parsed)) adminCategoryOrder = parsed;
        }
        const verRow = rows.find(r => r.key === "menu_version");
        if (verRow && verRow.value) {
          updateAdminMenuVersionUI(verRow.value);
        }
      }
    } catch (e) {}
  }
  renderAdminMenuList();
}

async function toggleMenuField(id, field, val) {
  const res = await authFetch(`${SUPABASE_URL}/menu?id=eq.${id}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ [field]: val })
  });
  if (!res.ok) {
    alert(field === "include_in_stats"
      ? "操作失败！请先在 Supabase SQL Editor 执行 supabase_upgrade_v8_analytics.sql 新增 include_in_stats 字段。"
      : "操作失败！请先在 Supabase SQL Editor 执行 supabase_upgrade_v2.sql。");
    return;
  }
  await bumpAdminMenuVersion(false);
  fetchAdminMenu();
}

async function toggleCategoryStats(catRu, includeVal) {
  const res = await authFetch(`${SUPABASE_URL}/menu?category=eq.${encodeURIComponent(catRu)}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ include_in_stats: !!includeVal })
  });
  if (!res.ok) {
    alert("操作失败！请先在 Supabase SQL Editor 执行 supabase_upgrade_v8_analytics.sql 新增 include_in_stats 字段。");
    return;
  }
  await bumpAdminMenuVersion(false);
  fetchAdminMenu();
}

function copyMenuToForm(id) {
  const item = adminMenuItems.find(x => x.id === id);
  if (!item) return;
  document.getElementById("mName").value = item.name || "";
  document.getElementById("mNameZh").value = item.name_zh || "";
  document.getElementById("mCat").value = item.category || "";
  document.getElementById("mCatZh").value = item.category_zh || "";
  document.getElementById("mPrice").value = item.price || "";
  document.getElementById("mDesc").value = item.description || "";
  document.getElementById("mDescZh").value = item.description_zh || "";
  document.getElementById("mImgUrl").value = item.image_url || "";
  syncImgPreview("mImgUrl", "mImgPreview");
  document.getElementById("mUploadStatus").textContent = item.image_url ? "已带入原菜品图片" : "选图后自动压缩上传至 Supabase";
  document.getElementById("mIsHot").checked = !!item.is_hot;
  document.getElementById("mIsAddon").checked = !!item.is_addon;
  document.getElementById("mHasSpice").checked = !!item.has_spice;
  const incEl = document.getElementById("mIncludeInStats");
  if (incEl) incEl.checked = item.include_in_stats !== false;
  if (typeof switchMenuSubTab === "function") switchMenuSubTab("add");
  document.getElementById("menuForm").scrollIntoView({ behavior: "smooth", block: "center" });
  document.getElementById("mNameZh").focus();
}

function findExistingCatRu(catZh) {
  const key = String(catZh || "").trim();
  if (!key || !Array.isArray(adminMenuItems)) return "";
  const matched = adminMenuItems.find(x => String(x.category_zh || "").trim() === key && String(x.category || "").trim());
  return matched ? String(matched.category).trim() : "";
}

function autoMatchExistingCatRu(zhInputId, ruInputId) {
  const zhVal = (document.getElementById(zhInputId)?.value || "").trim();
  const ruEl = document.getElementById(ruInputId);
  if (!zhVal || !ruEl || ruEl.value.trim()) return;
  const existing = findExistingCatRu(zhVal);
  if (existing) ruEl.value = existing;
}

async function requestMenuTranslation(payload) {
  const res = await authFetch(`${SUPABASE_ORIGIN}/functions/v1/translate-menu-ru`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 404) {
    throw new Error("请先在 Supabase Edge Functions 部署 translate-menu-ru 函数（或手动填写俄文）");
  }
  if (!res.ok || !data || !data.ok) {
    const code = data && data.error ? data.error : `HTTP ${res.status}`;
    if (code === "NO_AI_KEYS") throw new Error("尚未在 Supabase Edge Functions Secrets 配置 AI API Key");
    throw new Error(data && data.detail ? `AI 翻译失败：${data.detail}` : `AI 翻译失败（${code}）`);
  }
  return data;
}

async function aiTranslateMenuForm(mode) {
  const isNew = mode === "new";
  const prefix = isNew ? "m" : "e";
  const btn = document.getElementById(isNew ? "btnAiTranslateNew" : "btnAiTranslateEdit");
  const statusEl = document.getElementById(isNew ? "mTranslateStatus" : "eTranslateStatus");
  const nameZh = (document.getElementById(`${prefix}NameZh`)?.value || "").trim();
  const catZh = (document.getElementById(`${prefix}CatZh`)?.value || "").trim();
  const descZh = (document.getElementById(`${prefix}DescZh`)?.value || "").trim();

  if (!nameZh && !catZh && !descZh) {
    if (statusEl) { statusEl.style.color = "#dc2626"; statusEl.textContent = "请先填写中文菜名、分类或简介"; }
    return;
  }

  const origBtnText = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "⏳ AI 翻译中..."; }
  if (statusEl) { statusEl.style.color = "#2563eb"; statusEl.textContent = "正在生成地道俄文..."; }

  try {
    const existingCatRu = catZh ? findExistingCatRu(catZh) : "";
    const catEl = document.getElementById(`${prefix}Cat`);
    const needAiCat = catZh && (!existingCatRu || (catEl && catEl.value.trim() && catEl.value.trim() !== existingCatRu));
    const tr = await requestMenuTranslation({
      name_zh: nameZh,
      category_zh: (catZh && !existingCatRu) || needAiCat ? catZh : "",
      description_zh: descZh
    });
    if (nameZh && tr.name_ru) document.getElementById(`${prefix}Name`).value = tr.name_ru;
    if (catZh) {
      if (existingCatRu && (!catEl || !catEl.value.trim())) {
        document.getElementById(`${prefix}Cat`).value = existingCatRu;
      } else if (tr.category_ru) {
        document.getElementById(`${prefix}Cat`).value = tr.category_ru;
      } else if (existingCatRu) {
        document.getElementById(`${prefix}Cat`).value = existingCatRu;
      }
    }
    if (descZh && tr.description_ru) document.getElementById(`${prefix}Desc`).value = tr.description_ru;

    if (statusEl) {
      statusEl.style.color = "#15803d";
      statusEl.textContent = `✅ 已生成 (${tr.provider || "AI"})，可直接手动修改上方俄文`;
    }
  } catch (e) {
    if (statusEl) {
      statusEl.style.color = "#dc2626";
      statusEl.textContent = e && e.message ? e.message : "AI 翻译失败，请手动输入俄文";
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = origBtnText; }
  }
}

async function aiTranslateRenameCategory() {
  const zhVal = (document.getElementById("rcNameZh")?.value || "").trim();
  const ruEl = document.getElementById("rcNameRu");
  const btn = document.getElementById("btnAiTranslateCat");
  const stEl = document.getElementById("rcTranslateStatus");
  if (!zhVal) {
    if (stEl) { stEl.style.color = "#dc2626"; stEl.textContent = "请先填写中文系列名"; }
    return;
  }
  const orig = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "⏳ 翻译中..."; }
  if (stEl) { stEl.style.color = "#2563eb"; stEl.textContent = "正在调用 AI 生成俄文系列名..."; }
  try {
    const tr = await requestMenuTranslation({ category_zh: zhVal });
    if (tr.category_ru && ruEl) ruEl.value = tr.category_ru;
    if (stEl) {
      stEl.style.color = "#15803d";
      stEl.textContent = `✅ 已生成 (${tr.provider || "AI"})，可手动修改下方俄文`;
    }
  } catch (e) {
    if (stEl) {
      stEl.style.color = "#dc2626";
      stEl.textContent = e && e.message ? e.message : "AI 翻译失败，请手动填写";
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
  }
}

function openEditMenu(id) {
  const item = adminMenuItems.find(x => x.id === id);
  if (!item) return;
  editingMenuId = id;
  document.getElementById("eName").value = item.name || "";
  document.getElementById("eNameZh").value = item.name_zh || "";
  document.getElementById("eCat").value = item.category || "";
  document.getElementById("eCatZh").value = item.category_zh || "";
  document.getElementById("ePrice").value = item.price || "";
  document.getElementById("eDesc").value = item.description || "";
  document.getElementById("eDescZh").value = item.description_zh || "";
  document.getElementById("eImgUrl").value = item.image_url || "";
  syncImgPreview("eImgUrl", "eImgPreview");
  document.getElementById("eUploadStatus").textContent = item.image_url ? "当前已有图片" : "尚未上传图片";
  const trStatus = document.getElementById("eTranslateStatus");
  if (trStatus) trStatus.textContent = "";
  document.getElementById("eIsHot").checked = !!item.is_hot;
  document.getElementById("eIsAddon").checked = !!item.is_addon;
  document.getElementById("eHasSpice").checked = !!item.has_spice;
  const eIncEl = document.getElementById("eIncludeInStats");
  if (eIncEl) eIncEl.checked = item.include_in_stats !== false;
  document.getElementById("editMenuModal").classList.add("open");
}

function closeEditMenu() {
  editingMenuId = null;
  document.getElementById("editMenuModal").classList.remove("open");
}

async function saveEditMenu() {
  if (!editingMenuId) return;
  let name = document.getElementById("eName").value.trim();
  const name_zh = document.getElementById("eNameZh").value.trim();
  let catInput = document.getElementById("eCat").value.trim();
  const category_zh = document.getElementById("eCatZh").value.trim() || "黄焖系列（现做）";
  const price = parseInt(document.getElementById("ePrice").value, 10);
  let description = document.getElementById("eDesc").value.trim();
  const description_zh = document.getElementById("eDescZh").value.trim();
  const image_url = document.getElementById("eImgUrl").value.trim();
  const is_hot = document.getElementById("eIsHot").checked;
  const is_addon = document.getElementById("eIsAddon").checked;
  const has_spice = document.getElementById("eHasSpice").checked;
  const include_in_stats = document.getElementById("eIncludeInStats") ? document.getElementById("eIncludeInStats").checked : true;

  if (!price || price <= 0) { alert("请填写有效价格"); return; }
  if (!name && !name_zh) { alert("请至少填写中文菜名或俄文菜名"); return; }

  const stEl = document.getElementById("eTranslateStatus");
  if (!catInput && category_zh) {
    catInput = findExistingCatRu(category_zh);
  }
  const needName = !name && !!name_zh;
  const needCat = !catInput && !!category_zh;
  const needDesc = !description && !!description_zh;
  if (needName || needCat || needDesc) {
    try {
      if (stEl) { stEl.style.color = "#2563eb"; stEl.textContent = "⏳ 正在自动补全空缺俄文..."; }
      const tr = await requestMenuTranslation({
        name_zh: needName ? name_zh : "",
        category_zh: needCat ? category_zh : "",
        description_zh: needDesc ? description_zh : ""
      });
      if (needName && tr.name_ru) { name = tr.name_ru; document.getElementById("eName").value = name; }
      if (needCat && tr.category_ru) { catInput = tr.category_ru; document.getElementById("eCat").value = catInput; }
      if (needDesc && tr.description_ru) { description = tr.description_ru; document.getElementById("eDesc").value = description; }
    } catch (e) {
      if (needName) {
        alert((e && e.message) ? `${e.message}\n请先手动填写俄文菜名后再保存。` : "AI 翻译失败，请手动填写俄文菜名");
        return;
      }
    }
  }
  if (!name) { alert("请至少填写俄文菜名和有效价格"); return; }
  const category = catInput || "Тушёные блюда";

  let res = await authFetch(`${SUPABASE_URL}/menu?id=eq.${editingMenuId}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ name, name_zh, category, category_zh, price, description, description_zh, image_url, is_hot, is_addon, has_spice, include_in_stats })
  });
  if (!res.ok) {
    res = await authFetch(`${SUPABASE_URL}/menu?id=eq.${editingMenuId}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ name, name_zh, category, category_zh, price, description, description_zh, image_url, is_hot, is_addon, has_spice })
    });
  }
  if (!res.ok) {
    alert("保存失败！请先在 Supabase SQL Editor 执行 supabase_upgrade_v2.sql 新增菜品字段。");
    return;
  }
  closeEditMenu();
  await bumpAdminMenuVersion(false);
  fetchAdminMenu();
}

// ================= 手机端 AI 语音一句话录菜 =================
let voiceRecognition = null;
let isVoiceCapturing = false;
let voiceMediaRecorder = null;
let voiceAudioChunks = [];
let voiceMediaStream = null;

function getExistingCategoriesForPrompt() {
  const seen = new Set();
  const out = [];
  (adminMenuItems || []).forEach(item => {
    const ru = String(item.category || "").trim();
    const zh = String(item.category_zh || "").trim();
    const sig = `${zh}|${ru}`;
    if ((zh || ru) && !seen.has(sig)) {
      seen.add(sig);
      out.push({ category_zh: zh, category_ru: ru });
    }
  });
  return out.slice(0, 30);
}

function setVoiceDishUiState(recording, statusMsg = "", statusColor = "#64748b") {
  isVoiceCapturing = recording;
  const btn = document.getElementById("btnVoiceDishMic");
  if (btn) {
    btn.classList.toggle("recording", recording);
    btn.textContent = recording ? "⏹️ 正在聆听... 点击完成识别" : "🎙️ 按住 / 点击语音录菜";
  }
  const stEl = document.getElementById("voiceDishStatus");
  if (stEl && statusMsg !== null) {
    stEl.style.color = statusColor;
    stEl.textContent = statusMsg;
  }
}

function applyVoiceParsedDishResult(data) {
  if (!data) return;
  const trEl = document.getElementById("voiceDishTranscript");
  if (trEl && data.transcript) trEl.value = data.transcript;

  if (data.name_zh) document.getElementById("mNameZh").value = data.name_zh;
  if (data.name_ru) document.getElementById("mName").value = data.name_ru;

  if (data.category_zh) {
    document.getElementById("mCatZh").value = data.category_zh;
  }
  let catRu = String(data.category_ru || "").trim();
  if (!catRu && data.category_zh) {
    catRu = findExistingCatRu(data.category_zh);
  }
  if (catRu) document.getElementById("mCat").value = catRu;

  if (data.price !== null && data.price !== undefined && Number(data.price) > 0) {
    document.getElementById("mPrice").value = String(Math.round(Number(data.price)));
  }
  if (data.description_zh !== undefined) document.getElementById("mDescZh").value = data.description_zh || "";
  if (data.description_ru !== undefined) document.getElementById("mDesc").value = data.description_ru || "";

  document.getElementById("mHasSpice").checked = Boolean(data.has_spice);
  document.getElementById("mIsHot").checked = Boolean(data.is_hot);
  document.getElementById("mIsAddon").checked = Boolean(data.is_addon);

  const stEl = document.getElementById("voiceDishStatus");
  if (stEl) {
    stEl.style.color = "#15803d";
    stEl.textContent = `✅ AI 已解析并翻译 (${data.provider || "AI"})！请核对字段并拍照传图后点“+ 添加双语菜品”`;
  }
}

async function parseVoiceDishText() {
  const transcript = (document.getElementById("voiceDishTranscript")?.value || "").trim();
  if (!transcript) {
    setVoiceDishUiState(false, "请先点击麦克风说话，或在框内输入菜品口述内容", "#dc2626");
    return;
  }
  const btn = document.getElementById("btnVoiceDishParse");
  const orig = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "⏳ AI 解析中..."; }
  setVoiceDishUiState(false, "⏳ AI 正在提取菜名、分类、价格并生成地道俄文...", "#2563eb");

  try {
    const res = await requestMenuTranslation({
      mode: "voice_parse",
      transcript,
      existing_categories: getExistingCategoriesForPrompt()
    });
    applyVoiceParsedDishResult(res);
  } catch (e) {
    setVoiceDishUiState(false, (e && e.message) ? e.message : "AI 语音解析失败，请稍后重试", "#dc2626");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
  }
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error("读取录音文件失败"));
    reader.readAsDataURL(blob);
  });
}

async function startVoiceAudioRecorder() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === "undefined") {
    setVoiceDishUiState(false, "当前浏览器不支持麦克风录音，请使用手机键盘语音听写输入", "#dc2626");
    return;
  }
  try {
    voiceMediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    voiceAudioChunks = [];
    const preferredMime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"]
      .find(m => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || "";
    voiceMediaRecorder = preferredMime
      ? new MediaRecorder(voiceMediaStream, { mimeType: preferredMime })
      : new MediaRecorder(voiceMediaStream);

    voiceMediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) voiceAudioChunks.push(ev.data);
    };
    voiceMediaRecorder.onstop = async () => {
      const mimeType = voiceMediaRecorder?.mimeType || "audio/webm";
      if (voiceMediaStream) {
        voiceMediaStream.getTracks().forEach(t => t.stop());
        voiceMediaStream = null;
      }
      const blob = new Blob(voiceAudioChunks, { type: mimeType });
      voiceAudioChunks = [];
      if (blob.size < 400) {
        setVoiceDishUiState(false, "录音时间过短，请重新录制", "#dc2626");
        return;
      }
      setVoiceDishUiState(false, "⏳ 正在上传语音并由 Gemini AI 自动提取菜品字段...", "#2563eb");
      try {
        const audioBase64 = await blobToBase64(blob);
        const res = await requestMenuTranslation({
          mode: "voice_audio",
          audio_base64: audioBase64,
          mime_type: mimeType.split(";")[0],
          existing_categories: getExistingCategoriesForPrompt()
        });
        applyVoiceParsedDishResult(res);
      } catch (e) {
        setVoiceDishUiState(false, (e && e.message) ? e.message : "AI 音频识别失败，可改用文字输入解析", "#dc2626");
      }
    };
    voiceMediaRecorder.start();
    setVoiceDishUiState(true, "🎙️ 正在录音... 请说例如「精品小炒，辣子鸡丁，520卢布，送配汤」，说完再点按钮", "#dc2626");
  } catch (e) {
    setVoiceDishUiState(false, "未获取麦克风权限，请在浏览器设置中允许麦克风访问", "#dc2626");
  }
}

function stopVoiceAudioRecorder() {
  if (voiceMediaRecorder && voiceMediaRecorder.state !== "inactive") {
    voiceMediaRecorder.stop();
  }
}

function toggleVoiceDishCapture() {
  if (isVoiceCapturing) {
    if (voiceRecognition) {
      try { voiceRecognition.stop(); } catch (e) {}
    } else if (voiceMediaRecorder) {
      stopVoiceAudioRecorder();
    }
    return;
  }

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    startVoiceAudioRecorder();
    return;
  }

  try {
    const rec = new SpeechRec();
    voiceRecognition = rec;
    rec.lang = "zh-CN";
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    let finalTranscript = "";
    const trInput = document.getElementById("voiceDishTranscript");
    if (trInput) trInput.value = "";

    rec.onstart = () => {
      setVoiceDishUiState(true, "🎙️ 请开始说话（例如：精品小炒，辣子鸡丁，520卢布，送配汤）...", "#dc2626");
    };
    rec.onresult = (event) => {
      let interim = "";
      finalTranscript = "";
      for (let i = 0; i < event.results.length; i++) {
        const seg = event.results[i][0]?.transcript || "";
        if (event.results[i].isFinal) finalTranscript += seg;
        else interim += seg;
      }
      if (trInput) trInput.value = (finalTranscript + interim).trim();
    };
    rec.onerror = (ev) => {
      const code = ev?.error || "";
      voiceRecognition = null;
      if (code === "not-allowed" || code === "service-not-allowed") {
        setVoiceDishUiState(false, "麦克风权限被拒绝，请在手机浏览器开启权限（或直接输入文字解析）", "#dc2626");
      } else if (code === "network" || code === "audio-capture") {
        // 某些国内网络/手机环境无法连系统语音服务，自动回退到原生音频直传 Gemini
        setVoiceDishUiState(false, "系统实时语音暂不可用，正在切换录音直传模式...", "#2563eb");
        startVoiceAudioRecorder();
      } else if (code === "no-speech") {
        setVoiceDishUiState(false, "未检测到声音，请靠近麦克风重试", "#d97706");
      } else {
        setVoiceDishUiState(false, `语音识别中断 (${code})，可点击重试或直接输入文字`, "#dc2626");
      }
    };
    rec.onend = () => {
      voiceRecognition = null;
      const text = (document.getElementById("voiceDishTranscript")?.value || "").trim();
      setVoiceDishUiState(false, text ? "语音识别完成，正在调用 AI 自动填表..." : "", "#2563eb");
      if (text) {
        parseVoiceDishText();
      }
    };
    rec.start();
  } catch (e) {
    voiceRecognition = null;
    startVoiceAudioRecorder();
  }
}

async function addMenuItem() {
  let name = document.getElementById("mName").value.trim();
  const name_zh = document.getElementById("mNameZh").value.trim();
  let catInput = document.getElementById("mCat").value.trim();
  const category_zh = document.getElementById("mCatZh").value.trim() || "黄焖系列（现做）";
  const price = parseInt(document.getElementById("mPrice").value, 10);
  let description = document.getElementById("mDesc").value.trim();
  const description_zh = document.getElementById("mDescZh").value.trim();
  const image_url = document.getElementById("mImgUrl").value.trim();
  const is_hot = document.getElementById("mIsHot").checked;
  const is_addon = document.getElementById("mIsAddon").checked;
  const has_spice = document.getElementById("mHasSpice").checked;
  const include_in_stats = document.getElementById("mIncludeInStats") ? document.getElementById("mIncludeInStats").checked : true;
  const autoTranslate = !!document.getElementById("mAutoTranslateOnAdd")?.checked;

  if (!price || price <= 0) { alert("请填写有效价格"); return; }
  if (!name && !name_zh) { alert("请至少填写中文菜名或俄文菜名"); return; }

  const stEl = document.getElementById("mTranslateStatus");
  if (!catInput && category_zh) {
    catInput = findExistingCatRu(category_zh);
    if (catInput) document.getElementById("mCat").value = catInput;
  }

  if (autoTranslate) {
    const needName = !name && !!name_zh;
    const needCat = !catInput && !!category_zh;
    const needDesc = !description && !!description_zh;
    if (needName || needCat || needDesc) {
      try {
        if (stEl) { stEl.style.color = "#2563eb"; stEl.textContent = "⏳ 正在自动生成空缺的俄文..."; }
        const tr = await requestMenuTranslation({
          name_zh: needName ? name_zh : "",
          category_zh: needCat ? category_zh : "",
          description_zh: needDesc ? description_zh : ""
        });
        if (needName && tr.name_ru) { name = tr.name_ru; document.getElementById("mName").value = name; }
        if (needCat && tr.category_ru) { catInput = tr.category_ru; document.getElementById("mCat").value = catInput; }
        if (needDesc && tr.description_ru) { description = tr.description_ru; document.getElementById("mDesc").value = description; }
        if (stEl) { stEl.style.color = "#15803d"; stEl.textContent = `✅ 已自动生成俄文 (${tr.provider || "AI"})`; }
      } catch (e) {
        if (stEl) { stEl.style.color = "#dc2626"; stEl.textContent = e && e.message ? e.message : "AI 翻译失败"; }
        if (needName) {
          alert((e && e.message) ? `${e.message}\n请先手动填写俄文菜名后再添加。` : "AI 自动翻译失败，请手动填写俄文菜名");
          return;
        }
      }
    }
  }

  if (!name) { alert("请至少填写俄文菜名（或勾选自动生成俄文）"); return; }
  const category = catInput || "Тушёные блюда";

  const maxSort = adminMenuItems
    .filter(i => String(i.category || "Другое") === category)
    .reduce((m, i) => Math.max(m, Number(i.sort_order) || Number(i.id) || 0), 0);
  const basePayload = { name, name_zh, category, category_zh, price, description, description_zh, image_url, is_hot, is_addon, has_spice, available: true };
  let res = await authFetch(`${SUPABASE_URL}/menu`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ ...basePayload, include_in_stats, sort_order: maxSort + 10 })
  });
  if (!res.ok) {
    res = await authFetch(`${SUPABASE_URL}/menu`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify(basePayload)
    });
  }
  if (!res.ok) {
    alert("添加失败！请先在 Supabase SQL Editor 执行 supabase_upgrade_v2.sql 新增菜品字段。");
    return;
  }
  ["mName", "mNameZh", "mPrice", "mDesc", "mDescZh", "mImgUrl", "voiceDishTranscript"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  const vSt = document.getElementById("voiceDishStatus");
  if (vSt) vSt.textContent = "";
  syncImgPreview("mImgUrl", "mImgPreview");
  document.getElementById("mUploadStatus").textContent = "选图后自动压缩上传至 Supabase";
  if (stEl) {
    stEl.style.color = "#15803d";
    stEl.textContent = "✅ 已添加菜品并同步版本心跳！可继续新增，或切到「📋 已有菜品」查看";
  }
  document.getElementById("mIsHot").checked = false;
  document.getElementById("mIsAddon").checked = false;
  document.getElementById("mHasSpice").checked = false;
  const mIncEl = document.getElementById("mIncludeInStats");
  if (mIncEl) mIncEl.checked = true;
  await bumpAdminMenuVersion(false);
  fetchAdminMenu();
}

async function toggleMenu(id, newAvailable) {
  await authFetch(`${SUPABASE_URL}/menu?id=eq.${id}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ available: newAvailable })
  });
  await bumpAdminMenuVersion(false);
  fetchAdminMenu();
}

async function deleteMenu(id) {
  const target = (typeof adminMenuItems !== "undefined" ? adminMenuItems : []).find(x => x.id === id);
  const label = target ? `「${target.name_zh || target.name}」` : "这道菜";
  if (!doubleConfirmDelete(`确定删除菜品${label}吗？删除后将永久删除，无法恢复。`)) return;
  await authFetch(`${SUPABASE_URL}/menu?id=eq.${id}`, {
    method: "DELETE",
    headers: HEADERS
  });
  await bumpAdminMenuVersion(false);
  fetchAdminMenu();
}

function formatMoscowDT(isoStr) {
  if (!isoStr) return "-";
  try {
    return new Date(isoStr).toLocaleString("zh-CN", {
      timeZone: "Europe/Moscow",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch (e) { return isoStr; }
}

let qrScanner = null;
let isScanning = false;

async function startQrScanner() {
  if (typeof Html5Qrcode === "undefined") {
    alert("扫码组件加载失败，请检查网络或使用下方手动输入券码核销");
    return;
  }
  if (isScanning) return;
  document.getElementById("qrReaderWrap").style.display = "block";
  document.getElementById("btnStartScan").style.display = "none";
  document.getElementById("btnStopScan").style.display = "inline-block";
  try {
    qrScanner = new Html5Qrcode("qrReader");
    isScanning = true;
    await qrScanner.start(
      { facingMode: "environment" },
      { fps: 10, qrbox: { width: 240, height: 240 } },
      (decodedText) => {
        stopQrScanner();
        inspectCouponRaw(decodedText);
      },
      () => {}
    );
  } catch (err) {
    isScanning = false;
    await stopQrScanner();
    alert("无法打开摄像头（请确保使用 HTTPS 域名并允许浏览器摄像头权限）。可使用下方手动输入券码核销。");
  }
}

async function stopQrScanner() {
  document.getElementById("btnStartScan").style.display = "inline-block";
  document.getElementById("btnStopScan").style.display = "none";
  if (qrScanner) {
    try {
      if (isScanning) await qrScanner.stop();
      await qrScanner.clear();
    } catch (e) {}
    qrScanner = null;
  }
  isScanning = false;
  document.getElementById("qrReaderWrap").style.display = "none";
}

function parseQrPayload(rawText) {
  const text = String(rawText || "").trim();
  if (text.startsWith("{")) {
    try {
      const obj = JSON.parse(text);
      const code = String(obj.c || obj.code || "").trim().toUpperCase();
      if (code) return { code, qrMeta: obj };
    } catch (e) {}
  }
  return { code: text.toUpperCase(), qrMeta: null };
}

function verifyCouponInput() {
  const val = document.getElementById("manualCodeInput").value.trim();
  if (!val) return;
  inspectCouponRaw(val);
}

async function inspectCouponRaw(rawText) {
  const { code, qrMeta } = parseQrPayload(rawText);
  document.getElementById("manualCodeInput").value = code;
  const box = document.getElementById("scanResultBox");
  if (!code) return;

  box.className = "scan-result-box";
  box.innerHTML = "<p>正在向数据库核验券码...</p>";

  try {
    const res = await authFetch(`${SUPABASE_URL}/coupons?code=eq.${encodeURIComponent(code)}&limit=1`, { headers: HEADERS });
    if (!res.ok) throw new Error("Query failed");
    const rows = await res.json();

    const qrInfoHtml = qrMeta ? `
      <div style="font-size:12px;color:#475569;margin-bottom:8px;padding:6px 8px;background:#fff;border-radius:6px;border:1px solid #e2e8f0;">
        二维码内嵌信息：奖项 <b>${qrMeta.p || '-'}</b> · 原订单 ${qrMeta.o || '-'} · 有效期 ${qrMeta.vf || '-'} ~ ${qrMeta.ex || '-'}
      </div>
    ` : "";

    if (rows.length === 0) {
      box.className = "scan-result-box invalid";
      box.innerHTML = `
        <div style="font-size:18px;font-weight:900;padding:10px 14px;border-radius:8px;background:#dc2626;color:#fff;margin-bottom:8px;text-align:center;">
          ${pencilIcon('x-circle')} 不可抵用（无效券码）
        </div>
        <div style="font-size:14px;font-weight:700;padding:8px 10px;border-radius:8px;background:#fee2e2;color:#b91c1c;margin-bottom:10px;">
          原因：真伪：${pencilIcon('x-circle', true)} 假码 / 数据库无此码 ｜ 核销状态：- ｜ 有效期：-
        </div>
        ${qrInfoHtml}
        <p style="word-break:break-all;">数据库中不存在编码 <b>${code}</b>，请勿核销。</p>
      `;
      return;
    }

    const c = rows[0];
    const now = Date.now();
    const vfMs = c.valid_from ? new Date(c.valid_from).getTime() : 0;
    const exMs = c.expires_at ? new Date(c.expires_at).getTime() : Infinity;

    let verdictText = `${pencilIcon('check-circle')} 可以抵用！（${c.prize_name_zh}）`;
    let verdictBg = "#16a34a";
    let verdictColor = "#fff";

    let authText = `${pencilIcon('check-circle', true)} 真码（订单 ${c.order_no || '-'}）`;
    let redeemText = `${pencilIcon('check-circle', true)} 未被核销`;
    let validText = `${pencilIcon('check-circle', true)} 在有效期内`;

    let cls = "valid";
    let summaryBg = "#dcfce7";
    let summaryColor = "#15803d";
    let actionHtml = `<button class="btn btn-green" style="width:100%;padding:12px;font-size:16px;margin-top:10px;" onclick="confirmRedeemCoupon('${c.code}')">✓ 确认核销此优惠券（每次限用一张）</button>`;

    if (c.status === "pool") {
      verdictText = `${pencilIcon('x-circle')} 不可抵用（未抽出的奖池码）`;
      verdictBg = "#dc2626";
      authText = `${pencilIcon('alert', true)} 池内未发之码（非正规抽中）`;
      redeemText = "未发放";
      validText = "未生效";
      cls = "invalid";
      summaryBg = "#fee2e2";
      summaryColor = "#b91c1c";
      actionHtml = "";
    } else {
      if (c.status === "used") {
        verdictText = `${pencilIcon('x-circle')} 不可抵用（此券已被核销）`;
        verdictBg = "#dc2626";
        redeemText = `${pencilIcon('x-circle', true)} 已被核销（${formatMoscowDT(c.used_at)}）`;
        cls = "invalid";
        summaryBg = "#fee2e2";
        summaryColor = "#b91c1c";
        actionHtml = "";
      }
      if (vfMs && now < vfMs) {
        validText = `${pencilIcon('clock', true)} 未到生效期（${formatMoscowDT(c.valid_from)} 起可用）`;
        if (c.status !== "used") {
          verdictText = `${pencilIcon('clock')} 暂不可抵用（未到次日生效期）`;
          verdictBg = "#d97706";
          cls = "warn";
          summaryBg = "#fef3c7";
          summaryColor = "#92400e";
          actionHtml = `<div style="font-size:13px;color:#92400e;margin-top:8px;">仅供下次消费使用，该券将在莫斯科时间 <b>${formatMoscowDT(c.valid_from)}</b> 后生效。</div>`;
        }
      } else if (now > exMs) {
        validText = `${pencilIcon('clock', true)} 已过失效期（${formatMoscowDT(c.expires_at)} 止）`;
        if (c.status !== "used") {
          verdictText = `${pencilIcon('x-circle')} 不可抵用（已过期失效）`;
          verdictBg = "#dc2626";
          cls = "invalid";
          summaryBg = "#fee2e2";
          summaryColor = "#b91c1c";
          actionHtml = "";
        }
      }
    }

    box.className = `scan-result-box ${cls}`;
    box.innerHTML = `
      <div style="font-size:18px;font-weight:900;padding:10px 14px;border-radius:8px;background:${verdictBg};color:${verdictColor};margin-bottom:8px;text-align:center;">
        ${verdictText}
      </div>
      <div style="font-size:14px;font-weight:700;padding:10px 12px;border-radius:8px;background:${summaryBg};color:${summaryColor};margin-bottom:10px;line-height:1.6;">
        真伪：${authText} ｜ 核销状态：${redeemText} ｜ 有效期：${validText}
      </div>
      ${qrInfoHtml}
      <div style="font-size:14px;line-height:1.8;">
        <div style="word-break:break-all;"><b>券码：</b><span style="font-family:monospace;font-size:14px;">${c.code}</span></div>
        <div><b>中奖内容（数据库）：</b>${c.prize_name_zh} / ${c.prize_name_ru}</div>
        <div><b>来源订单号：</b>${c.order_no || '-'}</div>
        <div><b>生效时间：</b>${formatMoscowDT(c.valid_from)} (莫斯科时间)</div>
        <div><b>失效时间：</b>${formatMoscowDT(c.expires_at)} (莫斯科时间)</div>
      </div>
      ${actionHtml}
    `;
  } catch (e) {
    box.className = "scan-result-box invalid";
    box.innerHTML = "<p style='color:#dc2626;'>查询失败，请检查网络或数据库配置</p>";
  }
}

async function confirmRedeemCoupon(code) {
  if (!confirm(`确定核销优惠券 ${code} 吗？核销后立即作废。`)) return;
  try {
    const res = await authFetch(`${SUPABASE_URL}/rpc/redeem_coupon`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ p_code: code })
    });
    const data = await res.json();
    if (!res.ok || !data || !data.ok) {
      alert("核销失败：" + ((data && data.error) || "未知错误"));
      inspectCouponRaw(code);
      return;
    }
    speakText("核销成功");
    inspectCouponRaw(code);
    if (currentTab === "promo" || currentTab === "lottery") loadLotteryAdmin();
  } catch (e) {
    alert("核销请求失败，请检查网络");
  }
}

// ================= 抽奖管理界面 =================
let lotteryEnabled = true;
let prizeList = [];
let allCoupons = [];
let couponFilter = "all";

async function loadLotteryAdmin() {
  try {
    const [setRes, prizeRes, couponRes] = await Promise.all([
      authFetch(`${SUPABASE_URL}/settings?select=key,value`, { headers: HEADERS }),
      authFetch(`${SUPABASE_URL}/lottery_prizes?select=*&order=id.asc`, { headers: HEADERS }),
      authFetch(`${SUPABASE_URL}/coupons?select=*&order=id.desc&limit=500`, { headers: HEADERS })
    ]);
    if (setRes.ok) {
      const rows = await setRes.json();
      const enRow = rows.find(r => r.key === "lottery_enabled");
      lotteryEnabled = !enRow ? true : enRow.value === "true";
      const minRow = rows.find(r => r.key === "lottery_min_amount");
      adminLotteryMinAmount = (minRow && minRow.value !== "" && !isNaN(Number(minRow.value))) ? Math.max(0, Number(minRow.value)) : 1000;
      document.getElementById("lotteryMinAmountInput").value = adminLotteryMinAmount;
    }
    prizeList = prizeRes.ok ? await prizeRes.json() : [];
    allCoupons = couponRes.ok ? await couponRes.json() : [];

    renderLotteryToggle();
    renderPrizeList();
    renderCouponsTable();
  } catch (e) {}
}

async function saveShopPromoSettings() {
  const rawMin = document.getElementById("lotteryMinAmountInput").value.trim();
  const minAmt = rawMin === "" || isNaN(Number(rawMin)) ? 1000 : Math.max(0, Number(rawMin));
  const res = await authFetch(`${SUPABASE_URL}/settings?on_conflict=key`, {
    method: "POST",
    headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
    body: JSON.stringify([
      { key: "lottery_min_amount", value: String(minAmt) }
    ])
  });
  const msg = document.getElementById("promoSaveMsg");
  if (res.ok) {
    adminLotteryMinAmount = minAmt;
    msg.textContent = "已保存 ✓";
    setTimeout(() => msg.textContent = "", 2500);
    fetchOrders();
  } else {
    alert("保存失败");
  }
}

function fillPresetPrize(zh, ru, type, val, prob) {
  document.getElementById("pNameZh").value = zh;
  document.getElementById("pNameRu").value = ru;
  document.getElementById("pType").value = type;
  document.getElementById("pValue").value = val;
  document.getElementById("pProb").value = prob;
}

function renderLotteryToggle() {
  const btn = document.getElementById("btnToggleLotteryEnabled");
  btn.innerHTML = lotteryEnabled
    ? `${pencilIcon('check-circle', true)} 抽奖活动进行中（点击暂停）`
    : `${pencilIcon('pause', true)} 已暂停抽奖（点击开启）`;
  btn.className = `btn ${lotteryEnabled ? 'btn-green' : 'btn-gray'}`;
}

async function toggleLotteryEnabled() {
  const nextVal = !lotteryEnabled;
  const res = await authFetch(`${SUPABASE_URL}/settings?on_conflict=key`, {
    method: "POST",
    headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
    body: JSON.stringify({ key: "lottery_enabled", value: String(nextVal) })
  });
  if (res.ok) {
    lotteryEnabled = nextVal;
    renderLotteryToggle();
  }
}

function renderPrizeList() {
  const counts = {};
  allCoupons.forEach(c => {
    if (!counts[c.prize_id]) counts[c.prize_id] = { pool: 0, claimed: 0, used: 0 };
    if (counts[c.prize_id][c.status] !== undefined) counts[c.prize_id][c.status] += 1;
  });

  const activeProbSum = prizeList
    .filter(p => p.active)
    .reduce((acc, p) => acc + parseFloat(p.probability || 0), 0);
  const loseProb = Math.max(0, 100 - activeProbSum).toFixed(1);
  document.getElementById("probSummary").textContent =
    `当前启用奖项合计中奖率：${activeProbSum.toFixed(1)}%（谢谢参与：${loseProb}%）`;

  const listEl = document.getElementById("prizeList");
  if (prizeList.length === 0) {
    listEl.innerHTML = "<p style='color:#64748b;font-size:13px;'>暂无奖项，请在下方添加</p>";
  } else {
    listEl.innerHTML = prizeList.map(p => {
      const st = counts[p.id] || { pool: 0, claimed: 0, used: 0 };
      return `
        <div class="prize-row">
          <div>
            <div style="font-weight:700;font-size:15px;">${p.name_zh} <span style="color:#64748b;font-weight:500;">/ ${p.name_ru}</span></div>
            <div style="font-size:12px;color:#475569;margin-top:4px;">
              类型: ${p.prize_type} · 面值/折扣: <b>${p.prize_value || '-'}</b> ·
              奖池余量: <b style="color:#2563eb;">${st.pool} 张</b> ·
              待核销: <b style="color:#d97706;">${st.claimed} 张</b> ·
              已核销: <b style="color:#16a34a;">${st.used} 张</b>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:13px;">概率</span>
            <input type="number" step="0.1" min="0" max="100" id="prob_${p.id}" value="${p.probability}" />
            <span style="font-size:13px;">%</span>
            <button class="btn btn-blue" style="padding:6px 10px;font-size:13px;" onclick="savePrizeProb(${p.id})">保存概率</button>
            <button class="btn ${p.active ? 'btn-green' : 'btn-gray'}" style="padding:6px 10px;font-size:13px;" onclick="togglePrizeActive(${p.id}, ${!p.active})">
              ${p.active ? '启用中' : '已停用'}
            </button>
            <button class="btn btn-red" style="padding:6px 10px;font-size:13px;" onclick="deletePrizeTier(${p.id})">删除</button>
          </div>
        </div>
      `;
    }).join("");
  }

  const sel = document.getElementById("genPrizeSelect");
  sel.innerHTML = prizeList.map(p => `<option value="${p.id}">${p.name_zh} (${p.prize_value || p.prize_type})</option>`).join("");
}

async function savePrizeProb(id) {
  const prob = parseFloat(document.getElementById(`prob_${id}`).value);
  if (isNaN(prob) || prob < 0 || prob > 100) { alert("请输入 0 ~ 100 的有效概率"); return; }
  const otherSum = prizeList
    .filter(p => p.id !== id && p.active)
    .reduce((acc, p) => acc + parseFloat(p.probability || 0), 0);
  const target = prizeList.find(p => p.id === id);
  if (target && target.active && otherSum + prob > 100) {
    alert(`所有启用奖项的总概率不能超过 100%（其余奖项已占 ${otherSum.toFixed(1)}%）`);
    return;
  }
  await authFetch(`${SUPABASE_URL}/lottery_prizes?id=eq.${id}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ probability: prob })
  });
  loadLotteryAdmin();
}

async function togglePrizeActive(id, active) {
  if (active) {
    const target = prizeList.find(p => p.id === id);
    const currentSum = prizeList.filter(p => p.active).reduce((acc, p) => acc + parseFloat(p.probability || 0), 0);
    if (target && currentSum + parseFloat(target.probability || 0) > 100) {
      alert("启用后总概率将超过 100%，请先调低概率");
      return;
    }
  }
  await authFetch(`${SUPABASE_URL}/lottery_prizes?id=eq.${id}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ active })
  });
  loadLotteryAdmin();
}

async function addPrizeTier() {
  const name_zh = document.getElementById("pNameZh").value.trim();
  const name_ru = document.getElementById("pNameRu").value.trim() || name_zh;
  const prize_type = document.getElementById("pType").value;
  const prize_value = document.getElementById("pValue").value.trim();
  const probability = parseFloat(document.getElementById("pProb").value);
  if (!name_zh || isNaN(probability) || probability < 0 || probability > 100) {
    alert("请填写奖项名称与有效概率（0-100）");
    return;
  }
  const currentSum = prizeList.filter(p => p.active).reduce((acc, p) => acc + parseFloat(p.probability || 0), 0);
  if (currentSum + probability > 100) {
    alert(`启用奖项总概率不能超过 100%（当前已占 ${currentSum.toFixed(1)}%）`);
    return;
  }
  await authFetch(`${SUPABASE_URL}/lottery_prizes`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ name_zh, name_ru, prize_type, prize_value, probability, active: true })
  });
  ["pNameZh", "pNameRu", "pValue", "pProb"].forEach(id => document.getElementById(id).value = "");
  loadLotteryAdmin();
}

async function deletePrizeTier(id) {
  const target = (typeof prizeList !== "undefined" ? prizeList : []).find(x => x.id === id);
  const label = target ? `「${target.name_zh || target.prize_value}」` : "该奖项设置";
  if (!doubleConfirmDelete(`确定删除奖项${label}吗？删除后将永久删除，无法恢复（已发出的券码不受影响）。`)) return;
  await authFetch(`${SUPABASE_URL}/lottery_prizes?id=eq.${id}`, {
    method: "DELETE",
    headers: HEADERS
  });
  loadLotteryAdmin();
}

function randomCouponCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const len = 24;
  let out = "";
  const buf = new Uint32Array(len);
  if (window.crypto && window.crypto.getRandomValues) {
    window.crypto.getRandomValues(buf);
    for (let i = 0; i < len; i++) out += chars[buf[i] % chars.length];
  } else {
    for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

async function generateCouponBatch() {
  const prizeId = parseInt(document.getElementById("genPrizeSelect").value, 10);
  const count = parseInt(document.getElementById("genCountInput").value, 10);
  const prize = prizeList.find(p => p.id === prizeId);
  const msgEl = document.getElementById("genMsg");
  if (!prize) { alert("请先选择或添加奖项"); return; }
  if (!count || count < 1 || count > 500) { alert("请输入 1 ~ 500 的张数"); return; }

  const existingSet = new Set(allCoupons.map(c => c.code));
  const rows = [];
  while (rows.length < count) {
    const code = randomCouponCode();
    if (existingSet.has(code)) continue;
    existingSet.add(code);
    rows.push({
      code,
      prize_id: prize.id,
      prize_name_zh: prize.name_zh,
      prize_name_ru: prize.name_ru,
      prize_type: prize.prize_type,
      prize_value: prize.prize_value,
      status: "pool"
    });
  }

  const res = await authFetch(`${SUPABASE_URL}/coupons`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify(rows)
  });
  if (!res.ok) {
    msgEl.style.color = "#dc2626";
    msgEl.textContent = "生成失败，请检查 coupons 表是否已创建";
    return;
  }
  msgEl.style.color = "#16a34a";
  msgEl.textContent = `✓ 已成功生成 ${count} 张「${prize.name_zh}」放入奖池`;
  await loadLotteryAdmin();
}

function setCouponFilter(f) {
  couponFilter = f;
  const map = { all: "fAll", pool: "fPool", claimed: "fClaimed", used: "fUsed" };
  Object.entries(map).forEach(([k, id]) => {
    document.getElementById(id).classList.toggle("active", k === f);
  });
  renderCouponsTable();
}

function renderCouponsTable() {
  const tbody = document.getElementById("couponsTableBody");
  const filtered = (couponFilter === "all" ? allCoupons : allCoupons.filter(c => c.status === couponFilter)).slice(0, 200);
  if (filtered.length === 0) {
    tbody.innerHTML = "<tr><td colspan='7' style='color:#64748b;text-align:center;'>暂无优惠券记录</td></tr>";
    return;
  }
  const statusText = {
    pool: "<span class='tag badge-wait'>奖池待抽</span>",
    claimed: "<span class='tag badge-won'>已中奖待核销</span>",
    used: "<span class='tag badge-paid'>已核销</span>"
  };
  tbody.innerHTML = filtered.map(c => `
    <tr>
      <td style="font-family:monospace;font-weight:700;font-size:12px;word-break:break-all;max-width:190px;">${c.code}</td>
      <td>${c.prize_name_zh}</td>
      <td>${statusText[c.status] || c.status}</td>
      <td>${c.order_no || "-"}</td>
      <td>${formatMoscowDT(c.valid_from)}</td>
      <td>${formatMoscowDT(c.expires_at)}</td>
      <td>
        ${c.status === "claimed" ? `<button class="btn btn-green" style="padding:4px 10px;font-size:12px;" onclick="switchTab('scan'); inspectCouponRaw('${c.code}')">去核销</button>` : ""}
        ${c.status === "pool" ? `<button class="btn btn-gray" style="padding:4px 10px;font-size:12px;" onclick="deletePoolCoupon(${c.id})">移除</button>` : ""}
        ${c.status === "used" ? `<span style="font-size:12px;color:#64748b;">${formatMoscowDT(c.used_at)}</span>` : ""}
      </td>
    </tr>
  `).join("");
}

async function deletePoolCoupon(id) {
  if (!doubleConfirmDelete("确定移除这张未抽出的奖券吗？移除后将永久删除，无法恢复。")) return;
  await authFetch(`${SUPABASE_URL}/coupons?id=eq.${id}&status=eq.pool`, {
    method: "DELETE",
    headers: HEADERS
  });
  loadLotteryAdmin();
}
