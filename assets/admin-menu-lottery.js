// ================= 商家端菜单管理、拖拽排序、扫码核销与抽奖池管理 =================
const expandedAdminCats = new Set();
const expandedCatManageKeys = new Set();
const expandedDishManageIds = new Set();
let adminCategoryOrder = [];

function getAdminCategoryKey(item) {
  const zh = String((item && item.category_zh) || "").trim();
  if (zh) return zh;
  const ru = String((item && item.category) || "").trim();
  return ru || "Другое";
}

function sortAdminMenuItems() {
  const idxMap = new Map(adminCategoryOrder.map((k, idx) => [String(k || "").trim(), idx]));
  const getCatRank = (item) => {
    const key = getAdminCategoryKey(item);
    if (idxMap.has(key)) return idxMap.get(key);
    const ru = String((item && item.category) || "").trim() || "Другое";
    if (idxMap.has(ru)) return idxMap.get(ru);
    return 999999;
  };
  adminMenuItems.sort((a, b) => {
    const ia = getCatRank(a);
    const ib = getCatRank(b);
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
    btn.textContent = "正在推送...";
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
        btn.textContent = "已通知 POS";
        setTimeout(() => { btn.innerHTML = `<svg class="ui-ico sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg> 推送同步到 POS`; }, 2000);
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
    const key = getAdminCategoryKey(i);
    const ruName = String(i.category || "").trim();
    const zhName = String(i.category_zh || "").trim();
    if (!groups.has(key)) {
      const label = zhName ? (ruName && ruName !== zhName ? `${zhName} / ${ruName}` : zhName) : key;
      groups.set(key, { label, catRu: ruName || key, catZh: zhName, items: [] });
    } else {
      const grp = groups.get(key);
      if (!grp.catRu && ruName) grp.catRu = ruName;
    }
    groups.get(key).items.push(i);
  });

  const missingDescCount = adminMenuItems.filter(i => !String(i.description_zh || "").trim() || !String(i.description || "").trim()).length;
  const toolbar = `
    <div class="cat-toolbar">
      <div style="font-size:13px;color:#475569;font-weight:600;">
        共 ${groups.size} 个分类，${adminMenuItems.length} 道菜品
        <span id="menuSortStatus" style="font-size:12px;font-weight:700;margin-left:6px;"></span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <button type="button" class="btn ${missingDescCount > 0 ? "btn-amber" : "btn-gray"}" id="btnBatchGenerateDesc" style="padding:5px 12px;font-size:12px;" onclick="batchGenerateMissingDescriptions()">${pencilIcon("bot", true)} ${missingDescCount > 0 ? `批量补全空缺简介 (${missingDescCount})` : "简介已全齐 ✓"}</button>
        <button type="button" class="btn btn-gray" style="padding:5px 12px;font-size:12px;" onclick="toggleAllAdminCategories()">${[...groups.keys()].every(key => expandedAdminCats.has(key)) ? '全部折叠' : '全部展开'}</button>
      </div>
    </div>
  `;

  let html = toolbar;
  for (const [key, grp] of groups.entries()) {
    const isCollapsed = !expandedAdminCats.has(key);
    const isCatManageOpen = expandedCatManageKeys.has(key);
    const includedCount = grp.items.filter(x => x.include_in_stats !== false).length;
    const allStatsOn = includedCount === grp.items.length;
    const statsLabel = allStatsOn
      ? `${pencilIcon('chart-bar', true)} 全系列计入统计`
      : (includedCount === 0 ? `${pencilIcon('ban', true)} 整系列不计统计` : `${pencilIcon('chart-bar', true)} 部分计入(${includedCount}/${grp.items.length})`);
    const statsBtnCls = allStatsOn ? "btn-green" : (includedCount === 0 ? "btn-gray" : "btn-amber");
    const visibleIndexCount = grp.items.filter(x => x.visible_on_index !== false).length;
    const allVisibleOnIndex = visibleIndexCount === grp.items.length;
    const indexVisLabel = allVisibleOnIndex
      ? `${pencilIcon('eye', true)} 全系列顾客端可见`
      : (visibleIndexCount === 0 ? `${pencilIcon('eye-off', true)} 整系列仅POS可见` : `${pencilIcon('eye', true)} 部分顾客可见(${visibleIndexCount}/${grp.items.length})`);
    const indexVisBtnCls = allVisibleOnIndex ? "btn-green" : (visibleIndexCount === 0 ? "btn-gray" : "btn-amber");
    const catHeadVisTag = visibleIndexCount === 0
      ? `<span class="tag" style="background:#F1F5F9;color:#475569;margin-left:4px;">${pencilIcon('eye-off', true)} 仅POS可见</span>`
      : (visibleIndexCount < grp.items.length ? `<span class="tag" style="background:#FEF3C7;color:#92400E;margin-left:4px;">${pencilIcon('eye-off', true)} ${grp.items.length - visibleIndexCount}道仅POS</span>` : "");
    const isSplitRowOn = (window.ReceiptTemplate && typeof window.ReceiptTemplate.isCategorySplitRowEnabled === "function")
      ? window.ReceiptTemplate.isCategorySplitRowEnabled(key, grp.catRu)
      : /黄焖|砂锅|Тушён/i.test(`${key} ${grp.catRu || ""}`);
    const splitRowBtnCls = isSplitRowOn ? "btn-green" : "btn-gray";
    const splitRowLabel = isSplitRowOn
      ? `${pencilIcon('split-rows', true)} 每份分行出单：开`
      : `${pencilIcon('split-rows', true)} 每份分行出单：关`;
    const catHeadSplitTag = isSplitRowOn
      ? `<span class="tag" style="background:#ECFDF5;color:#065F46;margin-left:4px;">${pencilIcon('split-rows', true)} 分行出单</span>`
      : "";
    html += `
      <div class="cat-group" data-cat-key="${escHtml(key)}">
        <div class="cat-group-head ${isCollapsed && !isCatManageOpen ? 'collapsed' : ''}" data-cat-key="${escHtml(key)}" onclick="toggleAdminCategory(this.dataset.catKey)">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;">
            <span class="drag-handle cat-drag-handle" title="按住拖动分类顺序" onclick="event.stopPropagation()">⋮⋮</span>
            <span style="word-break:break-word;">${isCollapsed ? '▸' : '▾'} ${escHtml(grp.label)} <span style="font-size:12px;color:#64748b;font-weight:600;">(${grp.items.length} 道)</span>${catHeadSplitTag}${catHeadVisTag}</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;" onclick="event.stopPropagation()">
            <button type="button" class="btn ${isCatManageOpen ? 'btn-amber' : 'btn-gray'}" style="padding:4px 10px;font-size:12px;" data-cat-key="${escHtml(key)}" onclick="toggleCatManage(this.dataset.catKey)">${pencilIcon('settings', true)} 管理 ${isCatManageOpen ? '▴' : '▾'}</button>
            <button type="button" class="btn btn-gray" style="padding:4px 8px;font-size:12px;" data-cat-key="${escHtml(key)}" onclick="toggleAdminCategory(this.dataset.catKey)">${isCollapsed ? '展开' : '收起'}</button>
          </div>
        </div>
        <div class="cat-manage-bar ${isCatManageOpen ? 'open' : ''}" onclick="event.stopPropagation()">
          <button type="button" class="btn ${splitRowBtnCls}" style="padding:5px 10px;font-size:12px;" data-cat-key="${escHtml(key)}" data-cat-ru="${escHtml(grp.catRu || '')}" onclick="toggleCategorySplitRow(this.dataset.catKey, this.dataset.catRu, ${!isSplitRowOn})">${splitRowLabel}</button>
          <button type="button" class="btn ${indexVisBtnCls}" style="padding:5px 10px;font-size:12px;" data-cat-key="${escHtml(key)}" onclick="toggleCategoryIndexVisibility(this.dataset.catKey, ${!allVisibleOnIndex})">${indexVisLabel}</button>
          <button type="button" class="btn ${statsBtnCls}" style="padding:5px 10px;font-size:12px;" data-cat-key="${escHtml(key)}" onclick="toggleCategoryStats(this.dataset.catKey, ${!allStatsOn})">${statsLabel}</button>
          <button type="button" class="btn btn-amber" style="padding:5px 10px;font-size:12px;" data-cat-key="${escHtml(key)}" data-cat-zh="${escHtml(grp.catZh || '')}" data-cat-ru="${escHtml(grp.catRu || '')}" onclick="openRenameCatModal(this.dataset.catKey, this.dataset.catZh, this.dataset.catRu)">${pencilIcon('edit', true)} 改名</button>
          <button type="button" class="sort-step-btn" title="上移系列" onclick="nudgeDomItem(this.closest('.cat-group'), -1, saveCategoryOrderFromDom)">↑ 上移系列</button>
          <button type="button" class="sort-step-btn" title="下移系列" onclick="nudgeDomItem(this.closest('.cat-group'), 1, saveCategoryOrderFromDom)">↓ 下移系列</button>
        </div>
        <div class="cat-group-body ${isCollapsed ? 'collapsed' : ''}">
          ${grp.items.map(i => {
            const isDishManageOpen = expandedDishManageIds.has(i.id);
            const safeDishImg = safeHttpUrl(i.image_url);
            return `
            <div class="menu-row" data-dish-id="${i.id}">
              <div style="display:flex;align-items:center;gap:10px;">
                <span class="drag-handle dish-drag-handle" title="按住拖动菜品顺序">⋮⋮</span>
                ${safeDishImg ? `<img src="${escHtml(safeDishImg)}" alt="" style="width:48px;height:48px;border-radius:8px;object-fit:cover;border:1px solid #E8D8C3;" onerror="this.style.display='none'" />` : ""}
                <div style="flex:1;min-width:0;">
                  <div>
                    ${i.is_hot ? `<span class="tag" style="background:#FEF2F2;color:#B91C1C;margin-right:4px;">${pencilIcon('star', true)} 招牌</span>` : ""}
                    ${i.is_addon ? `<span class="tag" style="background:#FDF3E1;color:#A6530A;margin-right:4px;">${pencilIcon('cart', true)} 加购</span>` : ""}
                    ${i.has_spice ? `<span class="tag" style="background:#FDF7EC;color:#7C4A15;border:1px solid #E5C79B;margin-right:4px;">${pencilIcon('flame', true)} 可选辣度</span>` : ""}
                    ${i.include_in_stats === false ? `<span class="tag" style="background:#F1F5F9;color:#475569;margin-right:4px;">${pencilIcon('ban', true)} 不计统计</span>` : ""}
                    ${i.visible_on_index === false ? `<span class="tag" style="background:#F1F5F9;color:#475569;margin-right:4px;">${pencilIcon('eye-off', true)} 仅POS可见</span>` : ""}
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
                <button class="btn ${i.visible_on_index !== false ? 'btn-green' : 'btn-gray'}" style="padding:5px 10px;font-size:12px;" onclick="toggleMenuField(${i.id}, 'visible_on_index', ${i.visible_on_index === false})">${i.visible_on_index !== false ? `${pencilIcon('eye', true)} 顾客端可见` : `${pencilIcon('eye-off', true)} 仅POS可见`}</button>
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

let renamingCatKey = "";

function openRenameCatModal(catKey, catZh, catRu) {
  renamingCatKey = catKey || "";
  document.getElementById("rcNameRu").value = catRu || "";
  document.getElementById("rcNameZh").value = catZh || "";
  const stEl = document.getElementById("rcTranslateStatus");
  if (stEl) stEl.textContent = "";
  document.getElementById("renameCatModal").classList.add("open");
}

function closeRenameCatModal() {
  renamingCatKey = "";
  document.getElementById("renameCatModal").classList.remove("open");
}

async function saveRenameCategory() {
  const newRu = document.getElementById("rcNameRu").value.trim();
  const newZh = document.getElementById("rcNameZh").value.trim();
  if (!newRu && !newZh) { alert("请至少填写一个分类名称"); return; }

  const targetItems = adminMenuItems.filter(i => getAdminCategoryKey(i) === renamingCatKey);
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
  const nextCatKey = newZh || newRu || renamingCatKey;
  const idx = adminCategoryOrder.indexOf(renamingCatKey);
  if (idx >= 0 && nextCatKey !== renamingCatKey) {
    adminCategoryOrder[idx] = nextCatKey;
    saveSingleSetting("category_order", JSON.stringify(adminCategoryOrder)).catch(() => {});
  }
  if (nextCatKey !== renamingCatKey && window.ReceiptTemplate && typeof window.ReceiptTemplate.getSplitRowCategoryMap === "function") {
    const splitMap = window.ReceiptTemplate.getSplitRowCategoryMap();
    if (typeof splitMap[renamingCatKey] === "boolean") {
      splitMap[nextCatKey] = splitMap[renamingCatKey];
      delete splitMap[renamingCatKey];
      const savedMap = window.ReceiptTemplate.setSplitRowCategoryMap(splitMap);
      saveSingleSetting("split_row_categories", JSON.stringify(savedMap)).catch(() => {});
    }
  }
  if (expandedAdminCats.has(renamingCatKey)) {
    expandedAdminCats.delete(renamingCatKey);
    expandedAdminCats.add(nextCatKey);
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
  const categoryKeys = Array.from(new Set(adminMenuItems.map(i => getAdminCategoryKey(i))));
  const allExpanded = categoryKeys.length > 0 && categoryKeys.every(key => expandedAdminCats.has(key));
  expandedAdminCats.clear();
  if (!allExpanded) {
    categoryKeys.forEach(key => expandedAdminCats.add(key));
  }
  renderAdminMenuList();
}

let lastAdminMenuFetchAt = 0;

async function fetchAdminMenu(forceRefresh = true) {
  if (!forceRefresh && adminMenuItems.length > 0 && (Date.now() - lastAdminMenuFetchAt < 15000)) {
    renderAdminMenuList();
    return;
  }
  let [menuRes, settingsRes] = await Promise.all([
    authFetch(`${SUPABASE_URL}/menu?select=*&order=sort_order.asc,id.asc`, { headers: HEADERS }),
    authFetch(`${SUPABASE_URL}/settings?select=key,value&key=in.(category_order,menu_version,split_row_categories)`, { headers: HEADERS })
  ]);
  if (!menuRes.ok) {
    menuRes = await authFetch(`${SUPABASE_URL}/menu?select=*&order=id.asc`, { headers: HEADERS });
  }
  adminMenuItems = menuRes.ok ? await menuRes.json() : [];
  if (menuRes.ok) lastAdminMenuFetchAt = Date.now();
  if (settingsRes.ok) {
    try {
      const rows = await settingsRes.json();
      if (Array.isArray(rows)) {
        if (window.ReceiptTemplate && typeof window.ReceiptTemplate.applySettingsRows === "function") {
          window.ReceiptTemplate.applySettingsRows(rows);
        }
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

let isBatchGeneratingDesc = false;

async function batchGenerateMissingDescriptions() {
  if (isBatchGeneratingDesc) return;
  const targets = (adminMenuItems || []).filter(i =>
    !String(i.description_zh || "").trim() || !String(i.description || "").trim()
  );
  if (!targets.length) {
    alert("当前所有菜品均已有完整的中文与俄文简介！");
    return;
  }
  if (!confirm(`检测到 ${targets.length} 道菜品缺少中文卖点或俄文简介。\n\nAI 将为这些菜品自动生成“10字以内中文卖点 + 地道俄文简介”（已有简介的菜品不会改动）。确定开始批量补全吗？`)) {
    return;
  }

  isBatchGeneratingDesc = true;
  const btn = document.getElementById("btnBatchGenerateDesc");
  const batchSize = 8;
  const totalBatches = Math.ceil(targets.length / batchSize);
  let updatedCount = 0;

  try {
    for (let b = 0; b < totalBatches; b++) {
      const chunk = targets.slice(b * batchSize, (b + 1) * batchSize);
      if (btn) {
        btn.disabled = true;
        btn.textContent = `⏳ AI 补全中 (${b + 1}/${totalBatches} 批)...`;
      }
      setMenuSortStatus(`正在AI生成并保存第 ${b + 1}/${totalBatches} 批简介...`);

      const payloadItems = chunk.map(it => ({
        id: it.id,
        name_zh: it.name_zh || "",
        name: it.name || "",
        category_zh: it.category_zh || "",
        description_zh: String(it.description_zh || "").trim(),
        description: String(it.description || "").trim()
      }));

      const res = await requestMenuTranslation({
        mode: "batch_descriptions",
        items: payloadItems
      });

      const results = Array.isArray(res?.results) ? res.results : [];
      const patchPromises = [];
      for (const r of results) {
        const item = adminMenuItems.find(x => String(x.id) === String(r.id));
        if (!item) continue;
        const nextZh = String(item.description_zh || "").trim() || String(r.description_zh || "").trim();
        const nextRu = String(item.description || "").trim() || String(r.description_ru || "").trim();
        if (!nextZh && !nextRu) continue;
        if (nextZh === String(item.description_zh || "").trim() && nextRu === String(item.description || "").trim()) continue;

        patchPromises.push(
          authFetch(`${SUPABASE_URL}/menu?id=eq.${item.id}`, {
            method: "PATCH",
            headers: HEADERS,
            body: JSON.stringify({
              description_zh: nextZh,
              description: nextRu || nextZh
            })
          }).then(patchRes => {
            if (patchRes.ok) {
              item.description_zh = nextZh;
              item.description = nextRu || nextZh;
              updatedCount += 1;
            }
          })
        );
      }
      if (patchPromises.length) {
        await Promise.all(patchPromises);
      }
    }

    if (updatedCount > 0) {
      await bumpAdminMenuVersion(false);
    }
    renderAdminMenuList();
    setMenuSortStatus(`✅ 已成功补全 ${updatedCount} 道菜品的中俄简介并同步 POS`);
    alert(`批量补全完成！共更新 ${updatedCount} 道菜品的中俄双语简介。`);
  } catch (e) {
    const msg = (e && e.message) ? e.message : "批量生成失败";
    setMenuSortStatus(msg, true);
    if (msg.includes("EMPTY_INPUT")) {
      alert("请先将最新版 supabase/functions/translate-menu-ru/index.ts 部署到 Supabase Edge Functions 后再点批量补全！");
    } else {
      alert(`批量补全中断（已完成 ${updatedCount} 道）：${msg}`);
    }
    renderAdminMenuList();
  } finally {
    isBatchGeneratingDesc = false;
  }
}

async function toggleMenuField(id, field, val) {
  const res = await authFetch(`${SUPABASE_URL}/menu?id=eq.${id}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ [field]: val })
  });
  if (!res.ok) {
    if (field === "visible_on_index") {
      alert("操作失败！请先在 Supabase SQL Editor 执行 supabase_upgrade_v44_menu_index_visibility.sql 新增 visible_on_index 字段。");
    } else if (field === "include_in_stats") {
      alert("操作失败！请先在 Supabase SQL Editor 执行 supabase_upgrade_v8_analytics.sql 新增 include_in_stats 字段。");
    } else {
      alert("操作失败！请先在 Supabase SQL Editor 执行 supabase_upgrade_v2.sql。");
    }
    return;
  }
  await bumpAdminMenuVersion(false);
  fetchAdminMenu();
}

async function toggleCategorySplitRow(catKey, catRu, enabledVal) {
  if (!catKey) return;
  const nextVal = Boolean(enabledVal);
  const curMap = (window.ReceiptTemplate && typeof window.ReceiptTemplate.getSplitRowCategoryMap === "function")
    ? window.ReceiptTemplate.getSplitRowCategoryMap()
    : {};
  curMap[String(catKey).trim()] = nextVal;
  const cleanRu = String(catRu || "").trim();
  if (cleanRu && cleanRu !== String(catKey).trim()) {
    delete curMap[cleanRu];
  }
  const savedMap = (window.ReceiptTemplate && typeof window.ReceiptTemplate.setSplitRowCategoryMap === "function")
    ? window.ReceiptTemplate.setSplitRowCategoryMap(curMap)
    : curMap;
  renderAdminMenuList();
  setMenuSortStatus("正在同步分行出单开关...");
  try {
    await saveSingleSetting("split_row_categories", JSON.stringify(savedMap));
    await bumpAdminMenuVersion(false);
    setMenuSortStatus(`已将「${catKey}」设为${nextVal ? "每份分行出单" : "合并数量出单"}并同步 POS`);
  } catch (e) {
    setMenuSortStatus("保存分行出单开关失败", true);
    alert(`保存分行出单开关失败：${(e && e.message) || "请检查网络或账号权限"}`);
  }
}

async function toggleCategoryIndexVisibility(catKey, visibleVal) {
  const targetIds = adminMenuItems
    .filter(i => getAdminCategoryKey(i) === catKey && Number(i.id) > 0)
    .map(i => Number(i.id));
  if (!targetIds.length) return;
  const res = await authFetch(`${SUPABASE_URL}/menu?id=in.(${targetIds.join(",")})`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ visible_on_index: !!visibleVal })
  });
  if (!res.ok) {
    alert("操作失败！请先在 Supabase SQL Editor 执行 supabase_upgrade_v44_menu_index_visibility.sql 新增 visible_on_index 字段。");
    return;
  }
  await bumpAdminMenuVersion(false);
  fetchAdminMenu();
}

async function toggleCategoryStats(catKey, includeVal) {
  const targetIds = adminMenuItems
    .filter(i => getAdminCategoryKey(i) === catKey && Number(i.id) > 0)
    .map(i => Number(i.id));
  if (!targetIds.length) return;
  const res = await authFetch(`${SUPABASE_URL}/menu?id=in.(${targetIds.join(",")})`, {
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
  const visEl = document.getElementById("mVisibleOnIndex");
  if (visEl) visEl.checked = item.visible_on_index !== false;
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
  const eVisEl = document.getElementById("eVisibleOnIndex");
  if (eVisEl) eVisEl.checked = item.visible_on_index !== false;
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
  const visible_on_index = document.getElementById("eVisibleOnIndex") ? document.getElementById("eVisibleOnIndex").checked : true;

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
    body: JSON.stringify({ name, name_zh, category, category_zh, price, description, description_zh, image_url, is_hot, is_addon, has_spice, include_in_stats, visible_on_index })
  });
  if (!res.ok) {
    res = await authFetch(`${SUPABASE_URL}/menu?id=eq.${editingMenuId}`, {
      method: "PATCH",
      headers: HEADERS,
      body: JSON.stringify({ name, name_zh, category, category_zh, price, description, description_zh, image_url, is_hot, is_addon, has_spice, include_in_stats })
    });
  }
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
let voiceStartWatchdog = null;
let voiceStopWatchdog = null;
let voiceIgnoreRecognitionEvents = false;

function isLikelyMobileVoiceEnv() {
  const ua = (navigator && navigator.userAgent) || "";
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|MicroMessenger/i.test(ua)) return true;
  return Boolean(navigator.maxTouchPoints > 1 && window.innerWidth <= 900);
}

function canUseVoiceMediaRecorder() {
  return Boolean(
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === "function" &&
    typeof MediaRecorder !== "undefined"
  );
}

function clearVoiceWatchdogs() {
  if (voiceStartWatchdog) {
    clearTimeout(voiceStartWatchdog);
    voiceStartWatchdog = null;
  }
  if (voiceStopWatchdog) {
    clearTimeout(voiceStopWatchdog);
    voiceStopWatchdog = null;
  }
}

function releaseVoiceMediaStream() {
  if (voiceMediaStream) {
    try { voiceMediaStream.getTracks().forEach(t => t.stop()); } catch (e) {}
    voiceMediaStream = null;
  }
}

const RUBLE_UNIT_ALIASES_RE = "(?:卢布|路布|鲁布|路不|罗布|炉布|入部|卢步|卢部|鹿步|吕布|芦布|卤布|卢|鲁|₽|块|元|rub|р)";

const DISH_ASR_HOMOPHONE_FIXES = [
  [/黄闷鸡|黄门鸡|皇焖鸡/g, "黄焖鸡"],
  [/猪啼|朱蹄|猪提/g, "猪蹄"],
  [/蜡子鸡丁|辣子基丁/g, "辣子鸡丁"],
  [/公保鸡丁|宫爆鸡丁/g, "宫保鸡丁"],
  [/余香肉丝|鱼乡肉丝/g, "鱼香肉丝"],
  [/灰锅肉|回过肉/g, "回锅肉"],
  [/水主肉片|水主牛肉|水主鱼/g, m => m.replace("水主", "水煮")],
  [/算菜鱼/g, "酸菜鱼"],
  [/土都丝/g, "土豆丝"],
  [/干边豆角/g, "干煸豆角"],
  [/第三鲜/g, "地三鲜"],
  [/红捎肉/g, "红烧肉"],
  [/马婆豆腐/g, "麻婆豆腐"],
  [/毛雪旺/g, "毛血旺"],
  [/送配套/g, "送配汤"]
];

function normalizeVoiceDishHomophones(rawText) {
  let s = String(rawText || "");
  for (const [re, rep] of DISH_ASR_HOMOPHONE_FIXES) {
    s = s.replace(re, rep);
  }
  return s;
}

function normalizeVoiceRubleUnits(rawText) {
  return normalizeVoiceDishHomophones(rawText)
    .replace(new RegExp(`([\\d一二两三四五六七八九十百千零〇]+)\\s*${RUBLE_UNIT_ALIASES_RE}`, "gi"), "$1卢布");
}

function parseChineseSpokenPrice(rawText) {
  const s = normalizeVoiceRubleUnits(rawText);
  // 1. 优先匹配带“卢布”或常见同音误识别货币单位的阿拉伯数字
  const unitNum = s.match(/(\d{2,5})\s*(?:卢布|₽|块|元|rub|р)/i);
  if (unitNum) return Math.round(Number(unitNum[1]));

  // 2. 匹配中文数字口述（如 五百二 / 五百二十六 / 三百八十 / 一百五）
  const cnMap = { "零": 0, "〇": 0, "一": 1, "幺": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9 };
  const cnMatch = s.match(/([一二两三四五六七八九][千百十零〇]{0,1}[一二两三四五六七八九十零〇]{0,5})\s*(?:卢布)?/);
  if (cnMatch) {
    const tok = cnMatch[1];
    if (/[千百十]/.test(tok)) {
      let total = 0;
      let cur = 0;
      let lastUnit = 1;
      for (let i = 0; i < tok.length; i++) {
        const ch = tok[i];
        if (ch in cnMap) {
          cur = cnMap[ch];
        } else if (ch === "千") {
          total += (cur || 1) * 1000; cur = 0; lastUnit = 1000;
        } else if (ch === "百") {
          total += (cur || 1) * 100; cur = 0; lastUnit = 100;
        } else if (ch === "十") {
          total += (cur || 1) * 10; cur = 0; lastUnit = 10;
        }
      }
      if (cur > 0) {
        // “五百二”口语表示 520，“三千五”表示 3500
        if (lastUnit === 100 && !tok.includes("零")) total += cur * 10;
        else if (lastUnit === 1000 && !tok.includes("零")) total += cur * 100;
        else total += cur;
      }
      if (total >= 10 && total <= 50000) return total;
    }
  }

  // 3. 默认所有独立 2~5 位数字均视为卢布定价
  const plainNum = s.match(/(?:^|[^\d])(\d{2,5})(?:$|[^\d])/);
  if (plainNum) return Math.round(Number(plainNum[1]));
  return null;
}

function sanitizeVoiceDescriptionZh(desc) {
  const s = String(desc || "").trim();
  if (!s) return "";
  if (/^(?:放到|放进|归到|归入|加到|加入|属于|放入|放在).*(?:里|里面|里头|中|下|系列|类|分类)?$/.test(s)) {
    return "";
  }
  return s;
}

function localParseVoiceDishTranscript(transcript, existingCategories = []) {
  const raw = normalizeVoiceRubleUnits(String(transcript || "").trim());
  const price = parseChineseSpokenPrice(raw);
  const catLookup = Array.isArray(existingCategories) ? existingCategories : [];

  let matchedCatZh = "";
  let matchedCatRu = "";

  // 0. 优先剥离“放到炒菜里面 / 归入热菜类”等归类操作指令，防止混入简介
  let withoutRouting = raw.replace(
    /(?:放到|放进|放回|归到|归入|归类到|加到|加入|属于|放在)\s*([^\s，,。；;]{1,16}?)\s*(?:里面|里头|里|当中|中|下面|下|分类|系列|类|$)/g,
    (_, targetHint) => {
      const hint = String(targetHint || "").trim();
      if (hint && !matchedCatZh) {
        const hit = catLookup.find(c =>
          c.category_zh && (c.category_zh === hint || c.category_zh.includes(hint) || hint.includes(c.category_zh))
        );
        if (hit) {
          matchedCatZh = hit.category_zh;
          matchedCatRu = hit.category_ru || "";
        } else {
          matchedCatZh = hint;
        }
      }
      return "，";
    }
  );

  // 1. 清除价格词、量词（如“一份/来一份”）与开头寒暄/指令词后分段
  const cleanedForSplit = withoutRouting
    .replace(/(?:价格|售价|卖|收|共|一共|只要|定价)?\s*\d{2,5}\s*(?:卢布|₽|块|元|rub|р)?/gi, "，")
    .replace(/[一二两三四五六七八九][千百十][一二两三四五六七八九十零〇]{0,5}(?:\s*卢布)?/g, "，")
    .replace(/(?:来一份|加一份|一份|每份|一份儿)/g, "，")
    .replace(/^(?:今天|刚才|现在|你好|您好|嗨|哈喽|请帮我|帮我|麻烦|我想|我要|录一个|录入|新增|加一个|加一道|添加|上新|[，,。\s])+/g, "")
    .trim();

  const rawSegments = cleanedForSplit
    .split(/[，,。；;、\n\t]+/)
    .map(x => x.trim())
    .filter(Boolean);

  // 支持无标点空格分隔（如 “精品小炒 辣子鸡丁 520卢布 送配汤”）
  const segments = rawSegments.length === 1 && rawSegments[0].includes(" ")
    ? rawSegments[0].split(/\s+/).filter(Boolean)
    : rawSegments;

  // 2. 在剩余分段中继续匹配已有分类；若分类与菜名连读在同一段，仅剥离分类词，保留菜名
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const hit = catLookup.find(c =>
      c.category_zh && (c.category_zh === seg || seg.includes(c.category_zh) || (seg.length >= 2 && c.category_zh.includes(seg)))
    );
    if (hit) {
      if (!matchedCatZh) {
        matchedCatZh = hit.category_zh;
        matchedCatRu = hit.category_ru || "";
      }
      if (seg === hit.category_zh || hit.category_zh.includes(seg)) {
        segments.splice(i, 1);
      } else {
        const stripped = seg.replace(hit.category_zh, "").trim();
        if (stripped) segments[i] = stripped;
        else segments.splice(i, 1);
      }
      break;
    }
  }
  if (!matchedCatZh) {
    const hitWhole = catLookup.find(c => c.category_zh && withoutRouting.includes(c.category_zh));
    if (hitWhole) {
      matchedCatZh = hitWhole.category_zh;
      matchedCatRu = hitWhole.category_ru || "";
    }
  }

  // 从剩余分段提取标签/备注与菜名（支持无标点连读，如“精品小炒辣子鸡丁”）
  const descParts = [];
  const nameCandidates = [];
  const descPattern = /^(?:送|赠|赠送|配|附带|含|加|微辣|中辣|特辣|麻辣|香辣|不辣|免辣|大份|中份|小份|现做|现炒)/;
  const tagOnlyPattern = /^(?:招牌|招牌菜|热销|推荐|必点|加购|加购推荐|配菜|小吃|饮料|饮品|主食|可调辣|可选辣度)$/;
  const inlineCatPrefixRe = /^([\u4e00-\u9fa5]{2,4}?(?:系列|小炒|热菜|凉菜|主食|饮品|饮料|汤类|烧烤|盖饭|面食))(.{2,})$/;

  segments.forEach((seg, idx) => {
    if (tagOnlyPattern.test(seg)) {
      if (/配菜|加购/.test(seg)) descParts.push(seg);
      return;
    }
    if (!matchedCatZh && idx === 0) {
      const prefixHit = seg.match(inlineCatPrefixRe);
      if (prefixHit) {
        matchedCatZh = prefixHit[1];
        seg = prefixHit[2].trim();
      } else if (segments.length >= 3 && /(?:系列|小炒|热菜|凉菜|主食|饮品|饮料|汤|烧烤|盖饭|面|套)/.test(seg)) {
        matchedCatZh = seg;
        return;
      } else if (segments.length >= 3 && seg.length <= 6 && !descPattern.test(seg)) {
        matchedCatZh = seg;
        return;
      }
    }
    if (descPattern.test(seg) || (nameCandidates.length > 0 && idx >= 1)) {
      descParts.push(seg);
    } else if (seg) {
      nameCandidates.push(seg);
    }
  });

  if (!matchedCatRu && matchedCatZh) {
    matchedCatRu = findExistingCatRu(matchedCatZh);
  }

  const nameZh = (nameCandidates[0] || segments[0] || raw.replace(/\d+.*$/, "")).trim();
  const descriptionZh = descParts.join("，").trim();
  const hasSpice = /辣|麻|川|水煮|黄焖|酸菜|泡椒|毛血旺|麻辣香锅/.test(raw);
  const isHot = /招牌|热销|推荐|必点|爆款/.test(raw);
  const isAddon = /配菜|加购|小吃|饮料|饮品|米饭|配餐|可乐|雪碧|红茶|绿茶/.test(raw);

  return {
    transcript: raw,
    category_zh: matchedCatZh,
    category_ru: matchedCatRu,
    name_zh: nameZh,
    name_ru: "",
    price,
    description_zh: descriptionZh,
    description_ru: "",
    has_spice: hasSpice,
    is_hot: isHot,
    is_addon: isAddon
  };
}

function getExistingCategoriesForPrompt() {
  const bySig = new Map();
  (adminMenuItems || []).forEach(item => {
    const ru = String(item.category || "").trim();
    const zh = String(item.category_zh || "").trim();
    const sig = zh || ru;
    if (!sig) return;
    if (!bySig.has(sig)) {
      bySig.set(sig, { category_zh: zh, category_ru: ru, sample_dishes: [] });
    }
    const bucket = bySig.get(sig);
    if (!bucket.category_ru && ru) bucket.category_ru = ru;
    const dishName = String(item.name_zh || item.name || "").trim();
    if (dishName && bucket.sample_dishes.length < 4 && !bucket.sample_dishes.includes(dishName)) {
      bucket.sample_dishes.push(dishName);
    }
  });
  return Array.from(bySig.values()).slice(0, 30);
}

function getExistingDishNamesForPrompt() {
  const seen = new Set();
  const out = [];
  (adminMenuItems || []).forEach(item => {
    const n = String(item.name_zh || "").trim();
    if (n && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  });
  return out.slice(0, 80);
}

function getStyleExamplesForPrompt() {
  const out = [];
  for (const item of (adminMenuItems || [])) {
    const nZh = String(item.name_zh || "").trim();
    const nRu = String(item.name || "").trim();
    if (nZh && nRu) {
      out.push({
        name_zh: nZh,
        name_ru: nRu,
        description_zh: String(item.description_zh || "").trim(),
        description_ru: String(item.description || "").trim()
      });
    }
    if (out.length >= 6) break;
  }
  return out;
}

function setVoiceDishUiState(recording, statusMsg = "", statusColor = "#64748b") {
  isVoiceCapturing = recording;
  const btn = document.getElementById("btnVoiceDishMic");
  if (btn) {
    btn.classList.toggle("recording", recording);
    btn.textContent = recording ? "⏹️ 正在聆听... 点击结束识别" : "🎙️ 点击开始语音录菜";
  }
  const stEl = document.getElementById("voiceDishStatus");
  if (stEl && statusMsg !== null) {
    stEl.style.color = statusColor;
    stEl.textContent = statusMsg;
  }
}

function applyVoiceParsedDishResult(data, customStatusMsg = "", customStatusColor = "#15803d") {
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
    stEl.style.color = customStatusColor;
    stEl.textContent = customStatusMsg || `✅ AI 已解析并翻译 (${data.provider || "AI"})！请核对字段并拍照传图后点“+ 添加双语菜品”`;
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
  if (btn) { btn.disabled = true; btn.textContent = "⏳ 解析中..."; }
  setVoiceDishUiState(false, "⏳ 正在提取菜名、分类、价格并生成地道俄文...", "#2563eb");

  const normalizedTranscript = normalizeVoiceRubleUnits(transcript);
  const existingCats = getExistingCategoriesForPrompt();
  const existingDishNames = getExistingDishNamesForPrompt();
  const styleExamples = getStyleExamplesForPrompt();
  const localParsed = localParseVoiceDishTranscript(normalizedTranscript, existingCats);

  try {
    const res = await requestMenuTranslation({
      mode: "voice_parse",
      default_currency: "RUB",
      transcript: normalizedTranscript,
      existing_categories: existingCats,
      existing_dish_names: existingDishNames,
      style_examples: styleExamples
    });
    const cleanAiDescZh = sanitizeVoiceDescriptionZh(res.description_zh);
    const cleanAiDescRu = cleanAiDescZh && !/(?:добавлен\s+в|помещ[её]н\s+в)/i.test(String(res.description_ru || ""))
      ? String(res.description_ru || "").trim()
      : "";
    // 若 AI 个别字段漏填，用本地解析补齐
    const merged = {
      ...localParsed,
      ...res,
      category_zh: res.category_zh || localParsed.category_zh,
      category_ru: res.category_ru || localParsed.category_ru,
      name_zh: res.name_zh || localParsed.name_zh,
      price: (res.price !== null && res.price !== undefined && Number(res.price) > 0) ? res.price : localParsed.price,
      description_zh: cleanAiDescZh || sanitizeVoiceDescriptionZh(localParsed.description_zh),
      description_ru: cleanAiDescRu
    };
    applyVoiceParsedDishResult(merged);
  } catch (e) {
    // 无论云端是旧版函数、超时还是限流，先用本地智能解析填入中文/分类/价格/标签，再尝试经典翻译接口补齐俄文
    applyVoiceParsedDishResult(localParsed, "⏳ 已本地拆解中文字段，正在调用翻译接口补齐俄文...", "#2563eb");
    const errMsg = (e && e.message) ? e.message : "AI 语音解析服务不可用";
    const needName = Boolean(localParsed.name_zh);
    const needCat = Boolean(localParsed.category_zh && !localParsed.category_ru);
    const needDesc = Boolean(localParsed.description_zh);
    if ((needName || needCat || needDesc) && !/NO_AI_KEYS|API Key/i.test(errMsg)) {
      try {
        const tr = await requestMenuTranslation({
          name_zh: needName ? localParsed.name_zh : "",
          category_zh: needCat ? localParsed.category_zh : "",
          description_zh: needDesc ? localParsed.description_zh : ""
        });
        const hybrid = {
          ...localParsed,
          provider: tr.provider || "智能拆解+翻译",
          name_ru: tr.name_ru || "",
          category_ru: localParsed.category_ru || tr.category_ru || "",
          description_ru: tr.description_ru || ""
        };
        applyVoiceParsedDishResult(
          hybrid,
          `✅ 已智能拆解并翻译俄文 (${hybrid.provider})！请核对字段后添加菜品`,
          "#15803d"
        );
        return;
      } catch (e2) {
        const err2 = (e2 && e2.message) ? e2.message : errMsg;
        applyVoiceParsedDishResult(
          localParsed,
          `⚠️ 已自动提取中文/价格填入表单；俄文翻译失败（${err2}），可点下方「根据中文 AI 生成俄文」重试或手填俄文`,
          "#d97706"
        );
        return;
      }
    }
    applyVoiceParsedDishResult(
      localParsed,
      `⚠️ 已自动提取中文/价格填入表单；云端 AI 暂不可用（${errMsg}），请补充俄文后添加`,
      "#d97706"
    );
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
  if (!canUseVoiceMediaRecorder()) {
    setVoiceDishUiState(
      false,
      "当前手机网页环境不支持直接录音（可能未走 HTTPS 或被微信内置限制），请点击上方输入框使用手机键盘自带语音听写",
      "#dc2626"
    );
    document.getElementById("voiceDishTranscript")?.focus();
    return;
  }
  const btn = document.getElementById("btnVoiceDishMic");
  if (btn) btn.disabled = true;
  try {
    voiceMediaStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true }
    });
    voiceAudioChunks = [];
    const preferredMime = [
      "audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/ogg"
    ].find(m => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || "";
    voiceMediaRecorder = preferredMime
      ? new MediaRecorder(voiceMediaStream, { mimeType: preferredMime })
      : new MediaRecorder(voiceMediaStream);

    voiceMediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) voiceAudioChunks.push(ev.data);
    };
    voiceMediaRecorder.onstop = async () => {
      clearVoiceWatchdogs();
      const mimeType = voiceMediaRecorder?.mimeType || "audio/webm";
      voiceMediaRecorder = null;
      releaseVoiceMediaStream();
      if (btn) btn.disabled = false;

      const blob = new Blob(voiceAudioChunks, { type: mimeType });
      voiceAudioChunks = [];
      if (!blob || blob.size < 800) {
        setVoiceDishUiState(false, "录音时间过短或未采集到声音，请靠近麦克风重试", "#d97706");
        return;
      }
      setVoiceDishUiState(false, "⏳ 正在识别语音并提取菜品字段...", "#2563eb");
      try {
        const audioBase64 = await blobToBase64(blob);
        const res = await requestMenuTranslation({
          mode: "voice_audio",
          default_currency: "RUB",
          audio_base64: audioBase64,
          mime_type: mimeType.split(";")[0],
          existing_categories: getExistingCategoriesForPrompt(),
          existing_dish_names: getExistingDishNamesForPrompt(),
          style_examples: getStyleExamplesForPrompt()
        });
        applyVoiceParsedDishResult(res);
      } catch (e) {
        const msg = (e && e.message) ? e.message : "AI 音频识别失败";
        if (msg.includes("NO_GEMINI_KEY_FOR_AUDIO")) {
          setVoiceDishUiState(
            false,
            "录音已获取，但云端未配置 GEMINI_API_KEY（音频直传需 Gemini）；请点击上方输入框用手机键盘语音听写转文字，再点「✨ AI 解析填表」",
            "#d97706"
          );
          document.getElementById("voiceDishTranscript")?.focus();
        } else if (msg.includes("EMPTY_INPUT")) {
          setVoiceDishUiState(
            false,
            "云端 translate-menu-ru 函数尚为旧版（未开启音频直传）；请点输入框用手机键盘语音输入文字后点「✨ AI 解析填表」，或部署新版 Edge Function",
            "#d97706"
          );
          document.getElementById("voiceDishTranscript")?.focus();
        } else {
          setVoiceDishUiState(false, `${msg}（可改用手机键盘语音输入后点「AI 解析填表」）`, "#dc2626");
        }
      }
    };
    voiceMediaRecorder.onerror = () => {
      clearVoiceWatchdogs();
      voiceMediaRecorder = null;
      releaseVoiceMediaStream();
      if (btn) btn.disabled = false;
      setVoiceDishUiState(false, "手机录音异常中断，请重试或使用键盘语音输入", "#dc2626");
    };
    voiceMediaRecorder.start(250);
    setVoiceDishUiState(true, "🎙️ 正在录音... 请说「精品小炒，辣子鸡丁，520卢布，送配汤」，说完再点一次按钮结束", "#dc2626");
  } catch (e) {
    releaseVoiceMediaStream();
    voiceMediaRecorder = null;
    setVoiceDishUiState(false, "未获取麦克风权限，请在浏览器设置中允许访问，或用手机键盘自带语音听写", "#dc2626");
    document.getElementById("voiceDishTranscript")?.focus();
  } finally {
    if (btn) btn.disabled = false;
  }
}

function stopVoiceDishCapture() {
  clearVoiceWatchdogs();
  const btn = document.getElementById("btnVoiceDishMic");
  // 无论底层识别器是否响应，立即解除 UI 按钮阻塞，绝不卡死
  setVoiceDishUiState(false, "⏳ 正在整理语音内容...", "#2563eb");

  if (voiceMediaRecorder) {
    const rec = voiceMediaRecorder;
    if (rec.state !== "inactive") {
      if (btn) btn.disabled = true;
      try {
        rec.stop();
      } catch (e) {
        voiceMediaRecorder = null;
        releaseVoiceMediaStream();
        if (btn) btn.disabled = false;
        setVoiceDishUiState(false, "录音停止异常，请重试", "#dc2626");
      }
      // 兜底：若移动端 onstop 超过 1.8s 未触发，强行解锁
      voiceStopWatchdog = setTimeout(() => {
        if (voiceMediaRecorder === rec) {
          voiceMediaRecorder = null;
          releaseVoiceMediaStream();
          if (btn) btn.disabled = false;
          setVoiceDishUiState(false, "录音收尾超时，请重试或改用键盘语音输入", "#d97706");
        }
      }, 1800);
    } else {
      voiceMediaRecorder = null;
      releaseVoiceMediaStream();
    }
    return;
  }

  if (voiceRecognition) {
    const rec = voiceRecognition;
    const capturedSoFar = (document.getElementById("voiceDishTranscript")?.value || "").trim();
    try { rec.stop(); } catch (e) {}
    voiceStopWatchdog = setTimeout(() => {
      if (voiceRecognition === rec) {
        voiceIgnoreRecognitionEvents = true;
        try { rec.abort(); } catch (e) {}
        voiceRecognition = null;
        const latestText = (document.getElementById("voiceDishTranscript")?.value || "").trim() || capturedSoFar;
        if (latestText) {
          parseVoiceDishText();
        } else {
          setVoiceDishUiState(false, "未收到实时语音文字（手机网络可能拦截浏览器语音服务），可改用手机键盘语音输入后点「AI 解析填表」", "#d97706");
        }
      }
    }, 450);
  }
}

function toggleVoiceDishCapture() {
  if (isVoiceCapturing) {
    stopVoiceDishCapture();
    return;
  }

  // 与 AI 记账台保持一致：所有端均优先使用 MediaRecorder 录音直传（走 Gemini Audio / Whisper 同一套后台路线），不支持时再降级浏览器 SpeechRecognition
  if (canUseVoiceMediaRecorder()) {
    startVoiceAudioRecorder();
    return;
  }

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    startVoiceAudioRecorder();
    return;
  }

  try {
    clearVoiceWatchdogs();
    voiceIgnoreRecognitionEvents = false;
    const rec = new SpeechRec();
    voiceRecognition = rec;
    rec.lang = "zh-CN";
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    let started = false;
    let finalTranscript = "";
    const trInput = document.getElementById("voiceDishTranscript");
    if (trInput) trInput.value = "";

    setVoiceDishUiState(true, "🎙️ 正在启动麦克风（请允许权限）...", "#2563eb");

    // 若 2.5 秒内系统识别器毫无响应，自动切换录音直传模式
    voiceStartWatchdog = setTimeout(() => {
      if (!started && voiceRecognition === rec) {
        voiceIgnoreRecognitionEvents = true;
        try { rec.abort(); } catch (e) {}
        voiceRecognition = null;
        setVoiceDishUiState(false, "实时语音无响应，正在自动切换麦克风录音模式...", "#2563eb");
        startVoiceAudioRecorder();
      }
    }, 2500);

    rec.onstart = () => {
      if (voiceIgnoreRecognitionEvents) return;
      started = true;
      clearVoiceWatchdogs();
      setVoiceDishUiState(true, "🎙️ 请开始说话（例如：精品小炒，辣子鸡丁，520卢布，送配汤），说完点击按钮结束", "#dc2626");
    };
    rec.onresult = (event) => {
      if (voiceIgnoreRecognitionEvents) return;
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
      if (voiceIgnoreRecognitionEvents) return;
      clearVoiceWatchdogs();
      const code = ev?.error || "";
      voiceRecognition = null;
      if (code === "not-allowed" || code === "service-not-allowed") {
        setVoiceDishUiState(false, "麦克风权限被拒绝，请在浏览器开启权限（或点上方框用键盘语音听写）", "#dc2626");
      } else if (code === "network" || code === "audio-capture" || code === "aborted") {
        setVoiceDishUiState(false, "浏览器实时语音不可用，正在切换麦克风录音模式...", "#2563eb");
        startVoiceAudioRecorder();
      } else if (code === "no-speech") {
        setVoiceDishUiState(false, "未检测到声音，请靠近麦克风重试", "#d97706");
      } else {
        setVoiceDishUiState(false, `语音识别中断 (${code})，可点击重试或直接输入文字`, "#dc2626");
      }
    };
    rec.onend = () => {
      clearVoiceWatchdogs();
      if (voiceIgnoreRecognitionEvents) return;
      voiceRecognition = null;
      const text = (document.getElementById("voiceDishTranscript")?.value || "").trim();
      setVoiceDishUiState(false, text ? "语音识别完成，正在解析填表..." : "", "#2563eb");
      if (text) {
        parseVoiceDishText();
      }
    };
    rec.start();
  } catch (e) {
    clearVoiceWatchdogs();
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
  const visible_on_index = document.getElementById("mVisibleOnIndex") ? document.getElementById("mVisibleOnIndex").checked : true;
  const autoTranslate = true;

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

  const catKey = category_zh || category;
  const maxSort = adminMenuItems
    .filter(i => getAdminCategoryKey(i) === catKey)
    .reduce((m, i) => Math.max(m, Number(i.sort_order) || Number(i.id) || 0), 0);
  const basePayload = { name, name_zh, category, category_zh, price, description, description_zh, image_url, is_hot, is_addon, has_spice, available: true };
  let res = await authFetch(`${SUPABASE_URL}/menu`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ ...basePayload, include_in_stats, visible_on_index, sort_order: maxSort + 10 })
  });
  if (!res.ok) {
    res = await authFetch(`${SUPABASE_URL}/menu`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ ...basePayload, include_in_stats, sort_order: maxSort + 10 })
    });
  }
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
  mManualEditedRu = { mName: false, mCat: false, mDesc: false };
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
  const mVisEl = document.getElementById("mVisibleOnIndex");
  if (mVisEl) mVisEl.checked = true;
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
  if (!text) return { code: "", qrMeta: null };
  if (text.startsWith("{")) {
    try {
      const obj = JSON.parse(text);
      const code = String(obj.c || obj.code || "").trim().toUpperCase();
      if (code) return { code, qrMeta: obj };
    } catch (e) {}
  }
  if (/^https?:\/\//i.test(text) || text.includes("redeem_coupon=")) {
    try {
      const u = new URL(text, window.location.href);
      const paramCode = u.searchParams.get("redeem_coupon") || u.searchParams.get("coupon") || u.searchParams.get("code") || "";
      if (paramCode.trim()) return { code: paramCode.trim().toUpperCase(), qrMeta: null };
    } catch (e) {
      const m = text.match(/[?&](?:redeem_coupon|coupon|code)=([^&#]+)/i);
      if (m && m[1]) return { code: decodeURIComponent(m[1]).trim().toUpperCase(), qrMeta: null };
    }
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
        二维码内嵌信息：奖项 <b>${escHtml(qrMeta.p || '-')}</b> · 原订单 ${escHtml(qrMeta.o || '-')} · 有效期 ${escHtml(qrMeta.vf || '-')} ~ ${escHtml(qrMeta.ex || '-')}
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
        <p style="word-break:break-all;">数据库中不存在编码 <b>${escHtml(code)}</b>，请勿核销。</p>
      `;
      return;
    }

    const c = rows[0];
    const now = Date.now();
    const vfMs = c.valid_from ? new Date(c.valid_from).getTime() : 0;
    const exMs = c.expires_at ? new Date(c.expires_at).getTime() : Infinity;

    let verdictText = `${pencilIcon('check-circle')} 可以抵用！（${escHtml(c.prize_name_zh)}）`;
    let verdictBg = "#16a34a";
    let verdictColor = "#fff";

    let authText = `${pencilIcon('check-circle', true)} 真码（${c.order_no ? `订单 ${escHtml(c.order_no)}` : (c.member_id ? "会员赠券" : "已发放")}）`;
    let redeemText = `${pencilIcon('check-circle', true)} 未被核销`;
    let validText = `${pencilIcon('check-circle', true)} 在有效期内`;

    let cls = "valid";
    let summaryBg = "#dcfce7";
    let summaryColor = "#15803d";
    let actionHtml = `<button class="btn btn-green" style="width:100%;padding:12px;font-size:16px;margin-top:10px;" data-code="${escHtml(c.code)}" onclick="confirmRedeemCoupon(this.dataset.code)">✓ 确认核销此优惠券（每次限用一张）</button>`;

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
        <div style="word-break:break-all;"><b>券码：</b><span style="font-family:monospace;font-size:14px;">${escHtml(c.code)}</span></div>
        <div><b>中奖内容（数据库）：</b>${escHtml(c.prize_name_zh)} / ${escHtml(c.prize_name_ru)}</div>
        <div><b>来源：</b>${c.order_no ? escHtml(c.order_no) : (c.member_id ? "会员赠券" : "-")}</div>
        <div><b>生效时间：</b>${escHtml(formatMoscowDT(c.valid_from))} (莫斯科时间)</div>
        <div><b>失效时间：</b>${escHtml(formatMoscowDT(c.expires_at))} (莫斯科时间)</div>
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
    if (currentTab === "crm" || currentTab === "promo" || currentTab === "lottery") loadLotteryAdmin();
  } catch (e) {
    alert("核销请求失败，请检查网络");
  }
}

// ================= 抽奖管理界面（三渠道独立控制 + 弹窗收纳） =================
const LOTTERY_CHANNELS = [
  {
    key: "order",
    title: "线上下单抽奖",
    desc: "顾客线上下单并确认收款后自动弹出转盘",
    themeLabel: "黄焖鸡色系",
    enabledKey: "lottery_enabled",
    minKey: "lottery_min_amount",
    defaultMin: 1000,
    isVip: false
  },
  {
    key: "member_recharge",
    title: "会员充值抽奖",
    desc: "会员充值到账确认后在会员中心弹出抽奖",
    themeLabel: "黑金 VIP 配色",
    enabledKey: "lottery_recharge_enabled",
    minKey: "lottery_recharge_min_amount",
    defaultMin: 0,
    isVip: true
  },
  {
    key: "new_customer",
    title: "线上新客抽奖",
    desc: "新手机首次打开点餐页面时自动弹出一次",
    themeLabel: "黄焖鸡色系",
    enabledKey: "lottery_new_customer_enabled",
    minKey: null,
    defaultMin: 0,
    isVip: false
  }
];

let lotteryChannelConfig = {
  order: { enabled: true, minAmount: 1000 },
  member_recharge: { enabled: true, minAmount: 0 },
  new_customer: { enabled: true, minAmount: 0 }
};
let lotteryEnabled = true;
let prizeList = [];
let allCoupons = [];
let couponFilter = "all";
let activeLotteryModal = { type: "", channel: "order" };

function getChannelMeta(chKey) {
  return LOTTERY_CHANNELS.find(c => c.key === chKey) || LOTTERY_CHANNELS[0];
}

function getChannelPrizes(chKey) {
  return prizeList.filter(p => (p.lottery_type || "order") === chKey);
}

function getChannelCoupons(chKey) {
  const chPrizeIds = new Set(getChannelPrizes(chKey).map(p => Number(p.id)));
  return allCoupons.filter(c => {
    if (c.lottery_type) return c.lottery_type === chKey;
    return chPrizeIds.has(Number(c.prize_id));
  });
}

async function loadLotteryAdmin() {
  try {
    const [setRes, prizeRes, couponRes] = await Promise.all([
      authFetch(`${SUPABASE_URL}/settings?select=key,value`, { headers: HEADERS }),
      authFetch(`${SUPABASE_URL}/lottery_prizes?select=*&order=id.asc`, { headers: HEADERS }),
      authFetch(`${SUPABASE_URL}/coupons?select=*&order=id.desc&limit=800`, { headers: HEADERS })
    ]);
    if (setRes.ok) {
      const rows = await setRes.json();
      const getSetting = (k, fb) => {
        const r = rows.find(x => x.key === k);
        return r ? r.value : fb;
      };
      lotteryEnabled = getSetting("lottery_enabled", "true") === "true";
      const minOrder = Number(getSetting("lottery_min_amount", "1000"));
      adminLotteryMinAmount = (!isNaN(minOrder) && minOrder >= 0) ? minOrder : 1000;
      const minRecharge = Number(getSetting("lottery_recharge_min_amount", "0"));

      lotteryChannelConfig = {
        order: {
          enabled: lotteryEnabled,
          minAmount: adminLotteryMinAmount
        },
        member_recharge: {
          enabled: getSetting("lottery_recharge_enabled", "true") === "true",
          minAmount: (!isNaN(minRecharge) && minRecharge >= 0) ? minRecharge : 0
        },
        new_customer: {
          enabled: getSetting("lottery_new_customer_enabled", "true") === "true",
          minAmount: 0
        }
      };
    }
    prizeList = prizeRes.ok ? await prizeRes.json() : [];
    allCoupons = couponRes.ok ? await couponRes.json() : [];

    renderLotteryChannelsGrid();
    if (activeLotteryModal.type) {
      renderLotteryAdminModalContent();
    }
  } catch (e) {}
}

function renderLotteryChannelsGrid() {
  const grid = document.getElementById("lotteryChannelsGrid");
  if (!grid) return;

  grid.innerHTML = LOTTERY_CHANNELS.map(ch => {
    const cfg = lotteryChannelConfig[ch.key] || { enabled: true, minAmount: ch.defaultMin };
    const chPrizes = getChannelPrizes(ch.key);
    const activePrizes = chPrizes.filter(p => p.active);
    const probSum = activePrizes.reduce((acc, p) => acc + parseFloat(p.probability || 0), 0);
    const chCoupons = getChannelCoupons(ch.key);
    const poolCount = chCoupons.filter(c => c.status === "pool").length;
    const claimedCount = chCoupons.filter(c => c.status === "claimed").length;
    const usedCount = chCoupons.filter(c => c.status === "used").length;

    const minBadge = ch.minKey
      ? (cfg.minAmount > 0 ? `门槛：满 ${cfg.minAmount} ₽` : "门槛：不限金额")
      : "触发：新设备首次打开首页";

    return `
      <div class="lottery-channel-card ${ch.isVip ? "is-vip" : ""}">
        <div class="lottery-ch-head">
          <div>
            <div class="lottery-ch-title">
              <span>${escHtml(ch.title)}</span>
              <span class="lottery-ch-theme-pill">${escHtml(ch.themeLabel)}</span>
            </div>
            <div class="lottery-ch-desc">${escHtml(ch.desc)}</div>
          </div>
          <button type="button" class="btn ${cfg.enabled ? "btn-green" : "btn-gray"}" style="padding:6px 12px;font-size:12px;flex-shrink:0;" onclick="toggleChannelEnabled('${ch.key}')">
            ${cfg.enabled ? `${pencilIcon('check-circle', true)} 开启中` : `${pencilIcon('pause', true)} 已关闭`}
          </button>
        </div>

        <div style="font-size:12px;font-weight:700;opacity:0.88;">${escHtml(minBadge)}</div>

        <div class="lottery-ch-kpis">
          <div class="lottery-ch-kpi">
            <div class="lottery-ch-kpi-val">${activePrizes.length}</div>
            <div class="lottery-ch-kpi-lbl">启用奖项</div>
          </div>
          <div class="lottery-ch-kpi">
            <div class="lottery-ch-kpi-val">${probSum.toFixed(0)}%</div>
            <div class="lottery-ch-kpi-lbl">总中奖率</div>
          </div>
          <div class="lottery-ch-kpi">
            <div class="lottery-ch-kpi-val">${poolCount}</div>
            <div class="lottery-ch-kpi-lbl">奖池余量</div>
          </div>
          <div class="lottery-ch-kpi">
            <div class="lottery-ch-kpi-val">${claimedCount}/${usedCount}</div>
            <div class="lottery-ch-kpi-lbl">待核/已核</div>
          </div>
        </div>

        <div class="lottery-ch-actions">
          <button type="button" class="btn btn-gray" onclick="openLotteryAdminModal('settings', '${ch.key}')">${pencilIcon('sliders', true)} 规则设置</button>
          <button type="button" class="btn btn-blue" onclick="openLotteryAdminModal('prizes', '${ch.key}')">${pencilIcon('target', true)} 奖项与概率</button>
          <button type="button" class="btn btn-amber" onclick="openLotteryAdminModal('generate', '${ch.key}')">${pencilIcon('ticket', true)} 生成奖券</button>
          <button type="button" class="btn btn-gray" onclick="openLotteryAdminModal('coupons', '${ch.key}')">${pencilIcon('list', true)} 奖池明细</button>
        </div>
      </div>
    `;
  }).join("");
}

async function toggleChannelEnabled(chKey) {
  const ch = getChannelMeta(chKey);
  const cur = (lotteryChannelConfig[chKey] && lotteryChannelConfig[chKey].enabled);
  const nextVal = !cur;
  const res = await authFetch(`${SUPABASE_URL}/settings?on_conflict=key`, {
    method: "POST",
    headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
    body: JSON.stringify({ key: ch.enabledKey, value: String(nextVal) })
  });
  if (res.ok) {
    lotteryChannelConfig[chKey].enabled = nextVal;
    if (chKey === "order") lotteryEnabled = nextVal;
    renderLotteryChannelsGrid();
  } else {
    alert("切换开关失败，请检查权限或网络");
  }
}

function openLotteryAdminModal(type, chKey) {
  activeLotteryModal = { type, channel: chKey };
  couponFilter = "all";
  renderLotteryAdminModalContent();
  const modal = document.getElementById("lotteryAdminModal");
  if (modal) modal.classList.add("open");
}

function closeLotteryAdminModal() {
  activeLotteryModal.type = "";
  const modal = document.getElementById("lotteryAdminModal");
  if (modal) modal.classList.remove("open");
}

function renderLotteryAdminModalContent() {
  const box = document.getElementById("lotteryAdminModalBox");
  if (!box) return;
  const { type, channel } = activeLotteryModal;
  const ch = getChannelMeta(channel);
  const cfg = lotteryChannelConfig[channel] || { enabled: true, minAmount: ch.defaultMin };

  if (type === "settings") {
    box.innerHTML = `
      <div class="lottery-modal-head">
        <h3>${escHtml(ch.title)} · 规则设置</h3>
        <button type="button" class="btn btn-gray" style="padding:5px 10px;font-size:12px;" onclick="closeLotteryAdminModal()">✕</button>
      </div>
      <div style="font-size:13px;color:#64748b;margin-bottom:14px;">${escHtml(ch.desc)}（前端弹窗配色：<b>${escHtml(ch.themeLabel)}</b>）</div>
      ${ch.minKey ? `
        <div class="edit-field">
          <label for="modalChannelMinAmount">最低触发金额 (₽，填 0 表示不限金额)</label>
          <input id="modalChannelMinAmount" type="number" min="0" step="50" value="${Number(cfg.minAmount || 0)}" />
        </div>
      ` : `
        <div style="background:#FFF8EB;border:1px solid #F3D9B1;border-radius:10px;padding:12px;font-size:13px;color:#78350F;margin-bottom:12px;">
          新设备首次打开点餐页面时自动弹出抽奖转盘（每台设备服务端限抽 1 次）。只需确保上方开关开启，并在「奖项与概率」中配置好奖项且「生成奖券」放入奖池即可生效。
        </div>
      `}
      <div id="modalChannelSettingsMsg" style="font-size:12.5px;min-height:18px;color:#16a34a;margin-top:6px;"></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-gray" onclick="closeLotteryAdminModal()">关闭</button>
        ${ch.minKey ? `<button type="button" class="btn btn-blue" onclick="saveChannelSettings('${ch.key}')">保存设置</button>` : ""}
      </div>
    `;
    return;
  }

  if (type === "prizes") {
    const chPrizes = getChannelPrizes(channel);
    const counts = {};
    allCoupons.forEach(c => {
      if (!counts[c.prize_id]) counts[c.prize_id] = { pool: 0, claimed: 0, used: 0 };
      if (counts[c.prize_id][c.status] !== undefined) counts[c.prize_id][c.status] += 1;
    });
    const activeProbSum = chPrizes.filter(p => p.active).reduce((acc, p) => acc + parseFloat(p.probability || 0), 0);
    const loseProb = Math.max(0, 100 - activeProbSum).toFixed(1);

    const listHtml = chPrizes.length === 0
      ? "<p style='color:#64748b;font-size:13px;'>该渠道暂无奖项，请在下方添加。</p>"
      : chPrizes.map(p => {
          const st = counts[p.id] || { pool: 0, claimed: 0, used: 0 };
          const pid = Number(p.id) || 0;
          const probVal = Number(p.probability) || 0;
          return `
            <div class="prize-row">
              <div>
                <div style="font-weight:700;font-size:14.5px;">${escHtml(p.name_zh)} <span style="color:#64748b;font-weight:500;">/ ${escHtml(p.name_ru)}</span></div>
                <div style="font-size:12px;color:#475569;margin-top:4px;">
                  类型: ${escHtml(p.prize_type)} · 面值/折扣: <b>${escHtml(p.prize_value || "-")}</b> ·
                  奖池: <b style="color:#2563eb;">${st.pool}</b> ·
                  待核: <b style="color:#d97706;">${st.claimed}</b> ·
                  已核: <b style="color:#16a34a;">${st.used}</b>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span style="font-size:12px;">概率</span>
                <input type="number" step="0.1" min="0" max="100" id="prob_${pid}" value="${probVal}" />
                <span style="font-size:12px;">%</span>
                <button class="btn btn-blue" style="padding:5px 10px;font-size:12px;" onclick="savePrizeProb(${pid})">保存</button>
                <button class="btn ${p.active ? "btn-green" : "btn-gray"}" style="padding:5px 10px;font-size:12px;" onclick="togglePrizeActive(${pid}, ${!p.active})">${p.active ? "启用中" : "已停用"}</button>
                <button class="btn btn-red" style="padding:5px 10px;font-size:12px;" onclick="deletePrizeTier(${pid})">删除</button>
              </div>
            </div>
          `;
        }).join("");

    box.innerHTML = `
      <div class="lottery-modal-head">
        <h3>${escHtml(ch.title)} · 奖项与概率</h3>
        <button type="button" class="btn btn-gray" style="padding:5px 10px;font-size:12px;" onclick="closeLotteryAdminModal()">✕</button>
      </div>
      <div style="font-size:13px;font-weight:700;color:#2563eb;margin-bottom:10px;">
        当前启用奖项合计中奖率：${activeProbSum.toFixed(1)}%（谢谢参与：${loseProb}%）
      </div>
      <div>${listHtml}</div>
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid #e2e8f0;">
        <div style="font-size:13px;font-weight:700;margin-bottom:6px;color:#334155;">+ 新增奖项（可点击快捷模板）</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
          <button type="button" class="pill-btn" onclick="fillPresetPrize('免费加米饭（保底奖）', 'Бесплатный рис', 'item', '米饭1份', 40)">+ 免费加米饭</button>
          <button type="button" class="pill-btn" onclick="fillPresetPrize('免费加卤蛋（保底奖）', 'Яйцо в подарок', 'item', '卤蛋1个', 30)">+ 免费加卤蛋</button>
          <button type="button" class="pill-btn" onclick="fillPresetPrize('100卢布代金券', 'Купон 100 ₽', 'cash', '100', 15)">+ 100₽ 代金券</button>
          <button type="button" class="pill-btn" onclick="fillPresetPrize('满800减50₽', 'Скидка 50 ₽', 'cash', '50', 25)">+ 50₽ 代金券</button>
        </div>
        <div class="form-grid">
          <input id="pNameZh" placeholder="中文名称 (如: 100卢布代金券)" />
          <input id="pNameRu" placeholder="俄文名称 (如: Купон 100 ₽)" />
          <select id="pType">
            <option value="cash">面值立减 (cash)</option>
            <option value="discount">折扣券 (discount)</option>
            <option value="item">赠品券 (item)</option>
          </select>
          <input id="pValue" placeholder="面值/折扣 (如: 100 或 95%)" />
          <input id="pProb" type="number" step="0.1" min="0" max="100" placeholder="中奖概率 %" />
          <button class="btn btn-blue" onclick="addPrizeTier('${ch.key}')">+ 添加到本奖池</button>
        </div>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-gray" onclick="closeLotteryAdminModal()">完成关闭</button>
      </div>
    `;
    return;
  }

  if (type === "generate") {
    const chPrizes = getChannelPrizes(channel);
    const optionsHtml = chPrizes.length === 0
      ? "<option value=''>请先在「奖项与概率」中添加奖项</option>"
      : chPrizes.map(p => `<option value="${Number(p.id) || 0}">${escHtml(p.name_zh)} (${escHtml(p.prize_value || p.prize_type)})</option>`).join("");
    box.innerHTML = `
      <div class="lottery-modal-head">
        <h3>${escHtml(ch.title)} · 预生成奖券放入奖池</h3>
        <button type="button" class="btn btn-gray" style="padding:5px 10px;font-size:12px;" onclick="closeLotteryAdminModal()">✕</button>
      </div>
      <div style="font-size:13px;color:#64748b;margin-bottom:12px;">提前生成指定数量的唯一编码存入「${escHtml(ch.title)}」奖池，抽一张少一张，发完自动停止发放，杜绝超发。</div>
      <div class="form-grid">
        <select id="genPrizeSelect">${optionsHtml}</select>
        <input id="genCountInput" type="number" min="1" max="500" value="20" placeholder="生成张数" />
        <button class="btn btn-amber" onclick="generateCouponBatch('${ch.key}')">+ 生成奖券加入奖池</button>
      </div>
      <div id="genMsg" style="font-size:13px;margin-top:10px;min-height:18px;"></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-gray" onclick="closeLotteryAdminModal()">关闭</button>
      </div>
    `;
    return;
  }

  if (type === "coupons") {
    const chCoupons = getChannelCoupons(channel);
    const filtered = (couponFilter === "all" ? chCoupons : chCoupons.filter(c => c.status === couponFilter)).slice(0, 200);
    const statusText = {
      pool: "<span class='tag badge-wait'>奖池待抽</span>",
      claimed: "<span class='tag badge-won'>已中奖待核销</span>",
      used: "<span class='tag badge-paid'>已核销</span>"
    };
    const rowsHtml = filtered.length === 0
      ? "<tr><td colspan='7' style='color:#64748b;text-align:center;'>暂无优惠券记录</td></tr>"
      : filtered.map(c => {
          const cid = Number(c.id) || 0;
          const srcLabel = c.order_no ? escHtml(c.order_no) : (c.member_id ? "会员赠券" : (c.device_token ? "新客抽奖" : "-"));
          return `
            <tr>
              <td style="font-family:monospace;font-weight:700;font-size:12px;word-break:break-all;max-width:170px;">${escHtml(c.code)}</td>
              <td>${escHtml(c.prize_name_zh)}</td>
              <td>${statusText[c.status] || escHtml(c.status)}</td>
              <td>${srcLabel}</td>
              <td>${escHtml(formatMoscowDT(c.valid_from))}</td>
              <td>${escHtml(formatMoscowDT(c.expires_at))}</td>
              <td>
                ${c.status === "claimed" ? `<button class="btn btn-green" style="padding:4px 10px;font-size:12px;" data-code="${escHtml(c.code)}" onclick="closeLotteryAdminModal(); switchTab('scan'); inspectCouponRaw(this.dataset.code)">去核销</button>` : ""}
                ${c.status === "pool" ? `<button class="btn btn-gray" style="padding:4px 10px;font-size:12px;" onclick="deletePoolCoupon(${cid})">移除</button>` : ""}
                ${c.status === "used" ? `<span style="font-size:12px;color:#64748b;">${escHtml(formatMoscowDT(c.used_at))}</span>` : ""}
              </td>
            </tr>
          `;
        }).join("");

    box.innerHTML = `
      <div class="lottery-modal-head">
        <h3>${escHtml(ch.title)} · 奖池与核销明细</h3>
        <button type="button" class="btn btn-gray" style="padding:5px 10px;font-size:12px;" onclick="closeLotteryAdminModal()">✕</button>
      </div>
      <div class="filter-pills" style="margin-bottom:10px;">
        <button class="pill-btn ${couponFilter === "all" ? "active" : ""}" onclick="setCouponFilter('all')">全部 (${chCoupons.length})</button>
        <button class="pill-btn ${couponFilter === "pool" ? "active" : ""}" onclick="setCouponFilter('pool')">奖池待抽</button>
        <button class="pill-btn ${couponFilter === "claimed" ? "active" : ""}" onclick="setCouponFilter('claimed')">已中奖待核销</button>
        <button class="pill-btn ${couponFilter === "used" ? "active" : ""}" onclick="setCouponFilter('used')">已核销</button>
      </div>
      <div style="overflow-x:auto;">
        <table class="stats-table">
          <thead>
            <tr>
              <th>编码</th>
              <th>奖项</th>
              <th>状态</th>
              <th>来源</th>
              <th>生效期 (MSK)</th>
              <th>失效期 (MSK)</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-gray" onclick="closeLotteryAdminModal()">关闭</button>
      </div>
    `;
  }
}

async function saveChannelSettings(chKey) {
  const ch = getChannelMeta(chKey);
  if (!ch.minKey) return;
  const input = document.getElementById("modalChannelMinAmount");
  const rawMin = input ? input.value.trim() : "";
  const minAmt = rawMin === "" || isNaN(Number(rawMin)) ? ch.defaultMin : Math.max(0, Number(rawMin));
  const res = await authFetch(`${SUPABASE_URL}/settings?on_conflict=key`, {
    method: "POST",
    headers: { ...HEADERS, "Prefer": "resolution=merge-duplicates" },
    body: JSON.stringify([{ key: ch.minKey, value: String(minAmt) }])
  });
  const msg = document.getElementById("modalChannelSettingsMsg");
  if (res.ok) {
    lotteryChannelConfig[chKey].minAmount = minAmt;
    if (chKey === "order") {
      adminLotteryMinAmount = minAmt;
      if (typeof fetchOrders === "function") fetchOrders();
    }
    if (msg) {
      msg.textContent = "已保存 ✓";
      setTimeout(() => { if (msg) msg.textContent = ""; }, 2200);
    }
    renderLotteryChannelsGrid();
  } else {
    alert("保存失败");
  }
}

function fillPresetPrize(zh, ru, type, val, prob) {
  if (document.getElementById("pNameZh")) document.getElementById("pNameZh").value = zh;
  if (document.getElementById("pNameRu")) document.getElementById("pNameRu").value = ru;
  if (document.getElementById("pType")) document.getElementById("pType").value = type;
  if (document.getElementById("pValue")) document.getElementById("pValue").value = val;
  if (document.getElementById("pProb")) document.getElementById("pProb").value = prob;
}

async function savePrizeProb(id) {
  const prob = parseFloat(document.getElementById(`prob_${id}`).value);
  if (isNaN(prob) || prob < 0 || prob > 100) { alert("请输入 0 ~ 100 的有效概率"); return; }
  const target = prizeList.find(p => p.id === id);
  const chKey = target ? (target.lottery_type || "order") : "order";
  const otherSum = getChannelPrizes(chKey)
    .filter(p => p.id !== id && p.active)
    .reduce((acc, p) => acc + parseFloat(p.probability || 0), 0);
  if (target && target.active && otherSum + prob > 100) {
    alert(`该渠道启用奖项的总概率不能超过 100%（其余奖项已占 ${otherSum.toFixed(1)}%）`);
    return;
  }
  await authFetch(`${SUPABASE_URL}/lottery_prizes?id=eq.${id}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ probability: prob })
  });
  await loadLotteryAdmin();
}

async function togglePrizeActive(id, active) {
  const target = prizeList.find(p => p.id === id);
  const chKey = target ? (target.lottery_type || "order") : "order";
  if (active && target) {
    const currentSum = getChannelPrizes(chKey).filter(p => p.active).reduce((acc, p) => acc + parseFloat(p.probability || 0), 0);
    if (currentSum + parseFloat(target.probability || 0) > 100) {
      alert("启用后该渠道总概率将超过 100%，请先调低概率");
      return;
    }
  }
  await authFetch(`${SUPABASE_URL}/lottery_prizes?id=eq.${id}`, {
    method: "PATCH",
    headers: HEADERS,
    body: JSON.stringify({ active })
  });
  await loadLotteryAdmin();
}

async function addPrizeTier(chKey) {
  const channel = chKey || activeLotteryModal.channel || "order";
  const name_zh = document.getElementById("pNameZh").value.trim();
  const name_ru = document.getElementById("pNameRu").value.trim() || name_zh;
  const prize_type = document.getElementById("pType").value;
  const prize_value = document.getElementById("pValue").value.trim();
  const probability = parseFloat(document.getElementById("pProb").value);
  if (!name_zh || isNaN(probability) || probability < 0 || probability > 100) {
    alert("请填写奖项名称与有效概率（0-100）");
    return;
  }
  const currentSum = getChannelPrizes(channel).filter(p => p.active).reduce((acc, p) => acc + parseFloat(p.probability || 0), 0);
  if (currentSum + probability > 100) {
    alert(`该渠道启用奖项总概率不能超过 100%（当前已占 ${currentSum.toFixed(1)}%）`);
    return;
  }
  const res = await authFetch(`${SUPABASE_URL}/lottery_prizes`, {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ lottery_type: channel, name_zh, name_ru, prize_type, prize_value, probability, active: true })
  });
  if (!res.ok) {
    alert("添加奖项失败，请确认已执行 v41 升级脚本");
    return;
  }
  await loadLotteryAdmin();
}

async function deletePrizeTier(id) {
  const target = (typeof prizeList !== "undefined" ? prizeList : []).find(x => x.id === id);
  const label = target ? `「${target.name_zh || target.prize_value}」` : "该奖项设置";
  if (!doubleConfirmDelete(`确定删除奖项${label}吗？删除后将永久删除，无法恢复（已发出的券码不受影响）。`)) return;
  await authFetch(`${SUPABASE_URL}/lottery_prizes?id=eq.${id}`, {
    method: "DELETE",
    headers: HEADERS
  });
  await loadLotteryAdmin();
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

async function generateCouponBatch(chKey) {
  const channel = chKey || activeLotteryModal.channel || "order";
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
      lottery_type: channel,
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
    if (msgEl) {
      msgEl.style.color = "#dc2626";
      msgEl.textContent = "生成失败，请检查数据库是否已执行 v41 升级脚本";
    }
    return;
  }
  await loadLotteryAdmin();
  const updatedMsg = document.getElementById("genMsg");
  if (updatedMsg) {
    updatedMsg.style.color = "#16a34a";
    updatedMsg.textContent = `✓ 已成功生成 ${count} 张「${prize.name_zh}」放入奖池`;
  }
}

function setCouponFilter(f) {
  couponFilter = f;
  renderLotteryAdminModalContent();
}

async function deletePoolCoupon(id) {
  if (!doubleConfirmDelete("确定移除这张未抽出的奖券吗？移除后将永久删除，无法恢复。")) return;
  await authFetch(`${SUPABASE_URL}/coupons?id=eq.${id}&status=eq.pool`, {
    method: "DELETE",
    headers: HEADERS
  });
  await loadLotteryAdmin();
}

// 录入新菜品：输入中文失焦或停顿后自动默默翻译成俄文填入（手动改过俄文框则不覆盖）
let mAutoTransTimer = null;
let mManualEditedRu = { mName: false, mCat: false, mDesc: false };

async function runAutoTranslateNewMenuFields() {
  const nameZh = (document.getElementById("mNameZh")?.value || "").trim();
  const catZh = (document.getElementById("mCatZh")?.value || "").trim();
  const descZh = (document.getElementById("mDescZh")?.value || "").trim();
  const nameRuEl = document.getElementById("mName");
  const catRuEl = document.getElementById("mCat");
  const descRuEl = document.getElementById("mDesc");
  const statusEl = document.getElementById("mTranslateStatus");

  const needName = Boolean(nameZh && nameRuEl && (!nameRuEl.value.trim() || !mManualEditedRu.mName));
  const existingCatRu = catZh ? findExistingCatRu(catZh) : "";
  if (catZh && existingCatRu && catRuEl && (!catRuEl.value.trim() || !mManualEditedRu.mCat)) {
    catRuEl.value = existingCatRu;
  }
  const needCat = Boolean(catZh && !existingCatRu && catRuEl && (!catRuEl.value.trim() || !mManualEditedRu.mCat));
  const needDesc = Boolean(descZh && descRuEl && (!descRuEl.value.trim() || !mManualEditedRu.mDesc));

  if (!needName && !needCat && !needDesc) return;
  if (statusEl) { statusEl.style.color = "#2563eb"; statusEl.textContent = "正在自动翻译俄文..."; }

  try {
    const tr = await requestMenuTranslation({
      name_zh: needName ? nameZh : "",
      category_zh: needCat ? catZh : "",
      description_zh: needDesc ? descZh : ""
    });
    if (needName && tr.name_ru && nameRuEl && (!nameRuEl.value.trim() || !mManualEditedRu.mName)) {
      nameRuEl.value = tr.name_ru;
    }
    if (needCat && tr.category_ru && catRuEl && (!catRuEl.value.trim() || !mManualEditedRu.mCat)) {
      catRuEl.value = tr.category_ru;
    }
    if (needDesc && tr.description_ru && descRuEl && (!descRuEl.value.trim() || !mManualEditedRu.mDesc)) {
      descRuEl.value = tr.description_ru;
    }
    if (statusEl) { statusEl.style.color = "#15803d"; statusEl.textContent = `已自动生成俄文 (${tr.provider || "AI"})`; }
  } catch (e) {
    if (statusEl) { statusEl.style.color = "#64748b"; statusEl.textContent = ""; }
  }
}

function bindAutoTranslateNewMenuInputs() {
  ["mName", "mCat", "mDesc"].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("input", () => {
      mManualEditedRu[id] = Boolean(el.value.trim());
    });
  });
  ["mNameZh", "mCatZh", "mDescZh"].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("blur", () => {
      clearTimeout(mAutoTransTimer);
      runAutoTranslateNewMenuFields();
    });
    el.addEventListener("input", () => {
      if (!el.value.trim()) return;
      clearTimeout(mAutoTransTimer);
      mAutoTransTimer = setTimeout(runAutoTranslateNewMenuFields, 900);
    });
  });
}

window.addEventListener("DOMContentLoaded", bindAutoTranslateNewMenuInputs);
