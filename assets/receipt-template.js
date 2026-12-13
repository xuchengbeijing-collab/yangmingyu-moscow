// 共享小票模板引擎（供商家后台 admin.html 与 POS 收银台 pos.html 共用）
// 支持可视化编辑模板、变量替换、空行智能隐藏、热敏小票 HTML 实时预览及飞鹅云打印 raw_content 生成。
(function (global) {
  "use strict";

  const STORAGE_KEY = "ymg_receipt_template_cfg_v1";
  const DEFAULT_SHOP_NAME = "杨铭宇黄焖鸡莫斯科西南店";
  const DEFAULT_FONT_CONFIG = {
    item_name: "tall_bold",
    item_qty: "tall_bold",
    item_remark: "bold",
    order_note: "tall_bold",
    item_remark_format: "[备注：{{remark}}]"
  };
  const FONT_SIZE_RANK = {
    normal: 0,
    bold: 1,
    tall: 2,
    tall_bold: 3,
    tall3: 4,
    tall3_bold: 5,
    wide: 6,
    wide_bold: 7,
    big_regular: 8,
    big: 9,
    big_tall: 10,
    xlarge: 11
  };
  const VALID_FONT_SIZES = new Set(Object.keys(FONT_SIZE_RANK));

  function getFontWidthMultiplier(size) {
    if (size === "xlarge") return 3;
    if (
      size === "wide" ||
      size === "wide_bold" ||
      size === "big_regular" ||
      size === "big" ||
      size === "big_tall"
    ) {
      return 2;
    }
    return 1;
  }

  function isWideFontSize(size) {
    return getFontWidthMultiplier(size) > 1;
  }

  function tagForFontSize(text, size) {
    if (size === "bold") return `<BOLD>${text}</BOLD>`;
    if (size === "tall") return `<L>${text}</L>`;
    if (size === "tall_bold") return `<L><BOLD>${text}</BOLD></L>`;
    if (size === "tall3") return `<L3>${text}</L3>`;
    if (size === "tall3_bold") return `<L3><BOLD>${text}</BOLD></L3>`;
    if (size === "wide") return `<W>${text}</W>`;
    if (size === "wide_bold") return `<W><BOLD>${text}</BOLD></W>`;
    if (size === "big_regular") return `<B1>${text}</B1>`;
    if (size === "big") return `<B>${text}</B>`;
    if (size === "big_tall") return `<B2>${text}</B2>`;
    if (size === "xlarge") return `<B3>${text}</B3>`;
    return text;
  }
  const DEFAULT_TEMPLATE = [
    "<CB>{{shop_name}}</CB>",
    "<C>{{source_tag}}{{reprint_tag}}</C>",
    "{{test_banner}}",
    "{{divider}}",
    "<B>{{mode_label}}</B>",
    "单号：{{order_no}}",
    "时间：{{time}}",
    "收银：{{cashier_name}}",
    "{{customer_type}}：{{customer_name}}",
    "电话：{{customer_phone}}",
    "{{divider}}",
    "{{items_header}}",
    "{{divider}}",
    "{{items}}",
    "{{divider}}",
    "共 {{total_qty}} 份菜品",
    "商品小计：{{subtotal}} RUB",
    "优惠券：-{{coupon_discount}} RUB",
    "会员折扣：-{{discount}} RUB",
    "打包费：+{{packaging_fee}} RUB",
    "会员账户支付：-{{member_paid}} RUB",
    "账户余额：{{member_balance}} RUB",
    "<B>实收：{{total}} RUB</B>",
    "支付方式：{{payment_method}}",
    "{{fx_rate_line}}",
    "<BOLD>整单备注：{{note}}</BOLD>",
    "{{divider}}",
    "<C>谢谢惠顾，欢迎下次光临！</C>"
  ].join("\n");

  const SAMPLE_ORDERS = {
    showcase: {
      order_no: "POS01-261213-0028",
      table_num: "5号桌",
      dining_mode: "dinein",
      source: "pos",
      cashier_name: "前台收银",
      member_id: 1008,
      member_name: "张先生",
      customer_phone: "+7 916 123-45-67",
      items: [
        { name_zh: "黄焖鸡米饭（大份）", qty: 1, price: 790, spice: "微辣" },
        { name_zh: "卤蛋", qty: 2, price: 80, spice: "" },
        { name_zh: "王老吉凉茶", qty: 1, price: 180, spice: "少冰" }
      ],
      items_subtotal: 1130,
      coupon_discount_amount: 100,
      member_discount_amount: 113,
      discount_amount: 213,
      packaging_fee: 50,
      total_price: 967,
      member_deduct_amount: 500,
      member_balance_after: 1280,
      payment_method: "组合支付(会员卡余额 500₽ + 卢布现金 467₽)",
      note: "多加汤汁，不要香菜",
      created_at: new Date().toISOString()
    },
    walkin: {
      order_no: "POS01-261211-0018",
      table_num: "3号桌",
      dining_mode: "dinein",
      source: "pos",
      cashier_name: "前台收银",
      items: [
        { name_zh: "黄焖鸡米饭（小份）", qty: 1, price: 650, spice: "微辣" },
        { name_zh: "卤蛋", qty: 2, price: 80, spice: "" },
        { name_zh: "王老吉凉茶", qty: 1, price: 180, spice: "" }
      ],
      items_subtotal: 990,
      discount_amount: 0,
      packaging_fee: 0,
      total_price: 990,
      payment_method: "卢布现金",
      note: "多加汤汁",
      created_at: new Date().toISOString()
    },
    member: {
      order_no: "POS01-261211-0019",
      table_num: "5号桌",
      dining_mode: "dinein",
      source: "pos",
      cashier_name: "前台收银",
      member_id: 1008,
      member_name: "张先生",
      customer_phone: "+7 916 123-45-67",
      items: [
        { name_zh: "黄焖鸡米饭（大份）", qty: 1, price: 790, spice: "中辣" },
        { name_zh: "拍黄瓜", qty: 1, price: 260, spice: "" }
      ],
      items_subtotal: 1050,
      discount_amount: 105,
      packaging_fee: 0,
      total_price: 945,
      member_deduct_amount: 945,
      payment_method: "会员卡余额",
      note: "",
      created_at: new Date().toISOString()
    },
    online: {
      order_no: "Online-261211-0008",
      table_num: "外卖打包",
      dining_mode: "takeaway",
      source: "online",
      nickname: "Ivan",
      customer_phone: "+7 925 888-66-99",
      items: [
        { name_zh: "黄焖排骨米饭", qty: 1, price: 780, spice: "不辣" },
        { name_zh: "酸梅汤", qty: 1, price: 180, spice: "" },
        { name_zh: "打包费", qty: 1, price: 100, is_fee: true }
      ],
      items_subtotal: 960,
      discount_amount: 0,
      packaging_fee: 100,
      total_price: 1060,
      payment_method: "СБП 银行转账",
      note: "不要香菜，配两双筷子",
      created_at: new Date().toISOString()
    }
  };

  function sanitizeFeieText(raw) {
    return String(raw ?? "")
      .replace(/</g, "(")
      .replace(/>/g, ")")
      .replace(/\r?\n/g, " ")
      .replace(/₽/g, "RUB")
      .replace(/[¥￥]/g, "RMB")
      .trim();
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function charDisplayWidth(ch) {
    const code = ch.codePointAt(0) || 0;
    if (code <= 0x7f) return 1;
    if (
      (code >= 0x1100 && code <= 0x11ff) ||
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6)
    ) {
      return 2;
    }
    return 1;
  }

  function strDisplayWidth(str) {
    let w = 0;
    for (const ch of String(str || "")) w += charDisplayWidth(ch);
    return w;
  }

  function padRightWidth(str, targetWidth) {
    const cur = strDisplayWidth(str);
    if (cur >= targetWidth) return str;
    return str + " ".repeat(targetWidth - cur);
  }

  function padLeftWidth(str, targetWidth) {
    const cur = strDisplayWidth(str);
    if (cur >= targetWidth) return str;
    return " ".repeat(targetWidth - cur) + str;
  }

  function wrapTextByWidth(str, maxWidth) {
    const lines = [];
    let cur = "";
    let curW = 0;
    for (const ch of String(str || "")) {
      const w = charDisplayWidth(ch);
      if (curW + w > maxWidth && cur) {
        lines.push(cur);
        cur = ch;
        curW = w;
      } else {
        cur += ch;
        curW += w;
      }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [""];
  }

  function formatMoney(val) {
    const n = Number(val || 0);
    if (!Number.isFinite(n)) return "0";
    if (Number.isInteger(n)) return String(n);
    const fixed2 = Number(n.toFixed(2));
    return Number.isInteger(fixed2) ? String(fixed2) : String(fixed2);
  }

  function formatCopyNoLabel(copyNo) {
    const n = Math.floor(Number(copyNo || 0));
    if (n < 2) return "";
    const map = { 2: "二联", 3: "三联", 4: "四联", 5: "五联", 6: "六联", 7: "七联", 8: "八联", 9: "九联", 10: "十联" };
    return map[n] || `第${n}联`;
  }

  function formatMoscowDateTime(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return "-";
    try {
      return d.toLocaleString("zh-CN", {
        timeZone: "Europe/Moscow",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
      });
    } catch (e) {
      return d.toISOString().replace("T", " ").slice(0, 19);
    }
  }

  function normalizeFontConfig(raw) {
    let obj = raw;
    if (typeof obj === "string") {
      try {
        obj = JSON.parse(obj);
      } catch (e) {
        obj = null;
      }
    }
    const src = obj && typeof obj === "object" ? obj : {};
    const rawRemarkFmt = typeof src.item_remark_format === "string" ? src.item_remark_format.trim() : "";
    return {
      item_name: VALID_FONT_SIZES.has(src.item_name) ? src.item_name : DEFAULT_FONT_CONFIG.item_name,
      item_qty: VALID_FONT_SIZES.has(src.item_qty) ? src.item_qty : DEFAULT_FONT_CONFIG.item_qty,
      item_remark: VALID_FONT_SIZES.has(src.item_remark) ? src.item_remark : DEFAULT_FONT_CONFIG.item_remark,
      order_note: VALID_FONT_SIZES.has(src.order_note) ? src.order_note : DEFAULT_FONT_CONFIG.order_note,
      item_remark_format: rawRemarkFmt || DEFAULT_FONT_CONFIG.item_remark_format
    };
  }

  function formatItemRemarkLine(remark, formatStr, isWide) {
    const cleanRemark = sanitizeFeieText(remark);
    if (!cleanRemark) return "";
    const tpl = (typeof formatStr === "string" && formatStr.trim()) ? formatStr.trim() : DEFAULT_FONT_CONFIG.item_remark_format;
    const formatted = /\{\{\s*remark\s*\}\}/i.test(tpl)
      ? tpl.replace(/\{\{\s*remark\s*\}\}/gi, cleanRemark)
      : `${tpl}${cleanRemark}`;
    return isWide ? formatted : `  ${formatted}`;
  }

  const FRESH_COOKED_SPLIT_RE = /黄焖|砂锅|Тушён/i;
  const SPLIT_ROW_STORAGE_KEY = "ymg_split_row_categories_v1";

  function normalizeSplitRowCategoryMap(raw) {
    let src = raw;
    if (typeof src === "string") {
      try { src = JSON.parse(src); } catch (e) { src = null; }
    }
    if (!src || typeof src !== "object" || Array.isArray(src)) return {};
    const out = {};
    for (const [k, v] of Object.entries(src)) {
      const cleanKey = String(k || "").trim();
      if (!cleanKey) continue;
      if (typeof v === "boolean") out[cleanKey] = v;
    }
    return out;
  }

  function getSplitRowCategoryMap() {
    try {
      const raw = localStorage.getItem(SPLIT_ROW_STORAGE_KEY);
      if (raw) return normalizeSplitRowCategoryMap(raw);
    } catch (e) {}
    return {};
  }

  function setSplitRowCategoryMap(rawMap) {
    const next = normalizeSplitRowCategoryMap(rawMap);
    try {
      localStorage.setItem(SPLIT_ROW_STORAGE_KEY, JSON.stringify(next));
    } catch (e) {}
    return next;
  }

  function isCategorySplitRowEnabled(catKey, catRu) {
    const map = getSplitRowCategoryMap();
    const k1 = String(catKey || "").trim();
    const k2 = String(catRu || "").trim();
    if (k1 && typeof map[k1] === "boolean") return map[k1];
    if (k2 && typeof map[k2] === "boolean") return map[k2];
    const combined = `${k1} ${k2}`.trim();
    return combined ? FRESH_COOKED_SPLIT_RE.test(combined) : false;
  }

  function isFreshCookedSplitItem(item) {
    if (!item || typeof item !== "object") return false;
    if (item.is_fee || item.name_zh === "打包费") return false;
    const catZh = String(item.category_zh || "").trim();
    const catRu = String(item.category || "").trim();
    if (catZh || catRu) {
      return isCategorySplitRowEnabled(catZh || catRu, catRu);
    }
    const nameText = `${item.name_zh || ""} ${item.name || ""}`.trim();
    return /黄焖|砂锅/i.test(nameText);
  }

  function expandFreshCookedItems(items, menuLookup) {
    if (!Array.isArray(items)) return [];
    let menuById = null;
    if (menuLookup instanceof Map) {
      menuById = menuLookup;
    } else if (Array.isArray(menuLookup) && menuLookup.length) {
      menuById = new Map();
      for (const m of menuLookup) {
        if (m && m.id !== undefined && m.id !== null) {
          menuById.set(Number(m.id), m);
        }
      }
    }
    const expanded = [];
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      let item = raw;
      if (menuById && !item.category_zh && !item.category) {
        const lookupId = Number(item.id || item.dish_id || 0);
        const found = lookupId > 0 ? menuById.get(lookupId) : null;
        if (found) {
          item = {
            ...item,
            category_zh: found.category_zh || "",
            category: found.category || ""
          };
        }
      }
      const qty = Math.max(1, Math.floor(Number(item.qty) || 1));
      if (isFreshCookedSplitItem(item) && qty > 1) {
        for (let k = 0; k < qty; k++) {
          expanded.push({ ...item, qty: 1 });
        }
      } else {
        expanded.push(item);
      }
    }
    return expanded;
  }

  function formatItemRows(item, lineWidth, fontCfg, metaOut) {
    const fc = normalizeFontConfig(fontCfg);
    const name = sanitizeFeieText(item.name_zh || item.name || "菜品");
    const qty = Number(item.qty) || 1;
    const unitPrice = Number(item.price) || 0;
    const subtotal = unitPrice * qty;

    const qtyColW = 6;
    const priceColW = lineWidth >= 48 ? 10 : 8;
    const nameColW = Math.max(12, lineWidth - qtyColW - priceColW);

    const qtyRaw = `x${qty}`;
    const priceRaw = formatMoney(subtotal);
    const qtyStr = padLeftWidth(qtyRaw, qtyColW);
    const priceStr = padLeftWidth(priceRaw, priceColW);
    const out = [];
    const pushLine = (lineStr, meta) => {
      out.push(lineStr);
      if (Array.isArray(metaOut)) metaOut.push(meta || { kind: "item" });
    };
    const nameMult = getFontWidthMultiplier(fc.item_name);
    const qtyMult = getFontWidthMultiplier(fc.item_qty);
    const nameWideW = Math.max(6, Math.floor(lineWidth / nameMult));
    const qtyWideW = Math.max(6, Math.floor(lineWidth / qtyMult));

    const pushQtyPriceLine = () => {
      if (qtyMult > 1) {
        const gap = Math.max(1, qtyWideW - strDisplayWidth(qtyRaw) - strDisplayWidth(priceRaw));
        pushLine(tagForFontSize(`${qtyRaw}${" ".repeat(gap)}${priceRaw}`, fc.item_qty), { kind: "item" });
      } else {
        pushLine(tagForFontSize(padLeftWidth(`${qtyStr}${priceStr}`, lineWidth), fc.item_qty), { kind: "item" });
      }
    };

    if (nameMult > 1) {
      const wrappedBig = wrapTextByWidth(name, nameWideW);
      for (let i = 0; i < wrappedBig.length; i++) {
        pushLine(tagForFontSize(wrappedBig[i], fc.item_name), { kind: "item" });
      }
      pushQtyPriceLine();
    } else if (qtyMult > 1) {
      const wrapped = wrapTextByWidth(name, lineWidth);
      for (let i = 0; i < wrapped.length; i++) {
        pushLine(tagForFontSize(wrapped[i], fc.item_name), { kind: "item" });
      }
      pushQtyPriceLine();
    } else {
      const wrapped = wrapTextByWidth(name, nameColW);
      const rowSize = (FONT_SIZE_RANK[fc.item_qty] || 0) > (FONT_SIZE_RANK[fc.item_name] || 0)
        ? fc.item_qty
        : fc.item_name;
      pushLine(tagForFontSize(`${padRightWidth(wrapped[0], nameColW)}${qtyStr}${priceStr}`, rowSize), { kind: "item" });
      for (let i = 1; i < wrapped.length; i++) {
        pushLine(tagForFontSize(wrapped[i], fc.item_name), { kind: "item" });
      }
    }

    const remark = sanitizeFeieText(item.spice || item.remark || "");
    if (remark) {
      const remarkMult = getFontWidthMultiplier(fc.item_remark);
      const remarkColW = Math.max(6, Math.floor(lineWidth / remarkMult));
      const remarkText = formatItemRemarkLine(remark, fc.item_remark_format, remarkMult > 1);
      const wrappedRemark = wrapTextByWidth(remarkText, remarkColW);
      for (let i = 0; i < wrappedRemark.length; i++) {
        pushLine(tagForFontSize(wrappedRemark[i], fc.item_remark), {
          kind: "item_remark",
          sampleRemark: remark
        });
      }
    }
    return out;
  }

  function loadConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return {
            shop_name: String(parsed.shop_name || "").trim() || DEFAULT_SHOP_NAME,
            template: typeof parsed.template === "string" && parsed.template.trim()
              ? parsed.template
              : DEFAULT_TEMPLATE,
            font_config: normalizeFontConfig(parsed.font_config)
          };
        }
      }
    } catch (e) {}
    return {
      shop_name: DEFAULT_SHOP_NAME,
      template: DEFAULT_TEMPLATE,
      font_config: normalizeFontConfig(null)
    };
  }

  function saveConfig(cfg) {
    const next = {
      shop_name: String((cfg && cfg.shop_name) || "").trim() || DEFAULT_SHOP_NAME,
      template: (cfg && typeof cfg.template === "string" && cfg.template.trim())
        ? cfg.template
        : DEFAULT_TEMPLATE,
      font_config: normalizeFontConfig(cfg && cfg.font_config)
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch (e) {}
    return next;
  }

  function applySettingsRows(rows) {
    if (!Array.isArray(rows)) return loadConfig();
    const cur = loadConfig();
    let changed = false;
    rows.forEach((r) => {
      if (!r || !r.key) return;
      if (r.key === "receipt_shop_name" && typeof r.value === "string" && r.value.trim()) {
        if (cur.shop_name !== r.value.trim()) {
          cur.shop_name = r.value.trim();
          changed = true;
        }
      } else if (r.key === "receipt_template" && typeof r.value === "string" && r.value.trim()) {
        if (cur.template !== r.value) {
          cur.template = r.value;
          changed = true;
        }
      } else if (r.key === "receipt_font_config" && r.value) {
        const nextFc = normalizeFontConfig(r.value);
        if (JSON.stringify(cur.font_config) !== JSON.stringify(nextFc)) {
          cur.font_config = nextFc;
          changed = true;
        }
      } else if (r.key === "split_row_categories" && r.value !== undefined) {
        setSplitRowCategoryMap(r.value);
      }
    });
    if (changed) saveConfig(cur);
    return cur;
  }

  function extractCustomerMeta(order) {
    const o = order || {};
    const isMember = Boolean(
      o.member_id ||
      (o.member_name && String(o.member_name).trim()) ||
      Number(o.member_deduct_amount || 0) > 0 ||
      Number(o.discount_amount || 0) > 0
    );
    const customerType = isMember ? "会员" : "顾客";
    const customerName = sanitizeFeieText(o.member_name || o.nickname || "");

    const rawNote = String(o.note || "");
    const phoneMatch = rawNote.match(/\[📞\s*([^\]]+)\]/);
    const extractedPhone = phoneMatch ? phoneMatch[1].trim() : "";
    const customerPhone = sanitizeFeieText(
      o.customer_phone || o.member_phone || o.phone || extractedPhone || ""
    );

    let cleanedNote = rawNote;
    if (phoneMatch && extractedPhone) {
      cleanedNote = cleanedNote.replace(/\[📞\s*[^\]]+\]/g, "").replace(/\s{2,}/g, " ").trim();
    }
    cleanedNote = sanitizeFeieText(cleanedNote);

    return {
      isMember,
      customerType,
      customerName,
      customerPhone,
      cleanedNote
    };
  }

  function buildTemplateContext(order, paperWidth, configOverride) {
    const cfg = configOverride
      ? {
          shop_name: String(configOverride.shop_name || "").trim() || DEFAULT_SHOP_NAME,
          template: (typeof configOverride.template === "string" && configOverride.template.trim())
            ? configOverride.template
            : DEFAULT_TEMPLATE,
          font_config: normalizeFontConfig(configOverride.font_config)
        }
      : loadConfig();

    const width = Number(paperWidth) === 80 ? 80 : 58;
    const lineWidth = width === 80 ? 48 : 32;
    const divider = "-".repeat(lineWidth);

    const o = order || {};
    const orderNo = sanitizeFeieText(o.order_no || (o.id ? `#${o.id}` : "-"));
    const modeLabel = o.dining_mode === "takeaway"
      ? (o.table_num && o.table_num !== "外卖" && o.table_num !== "外卖打包"
          ? `${sanitizeFeieText(o.table_num)} (外卖)`
          : "外卖打包")
      : (o.dining_mode === "courier"
          ? "速递订单"
          : `${sanitizeFeieText(o.table_num || "1号桌")} (堂食)`);

    const sourceTag = o.source === "online" ? "线上点单小票" : "POS 前台小票";
    const copyNoNum = Math.floor(Number(o.print_copy_no || 0));
    const effectiveCopyNo = copyNoNum >= 2 ? copyNoNum : (o.is_reprint ? 2 : 1);
    const copyLabel = formatCopyNoLabel(effectiveCopyNo);
    const reprintTag = copyLabel ? ` [${copyLabel}]` : "";
    const reprintBanner = copyLabel ? `<CB>*** ${copyLabel}（重复打印） ***</CB>` : "";
    const recheckoutBanner = o.is_recheckout ? "<CB>*** 反结账修改单 ***</CB>" : "";
    const recheckoutDiffLines = [];
    if (o.is_recheckout) {
      const diffObj = o.recheckout_item_diff && typeof o.recheckout_item_diff === "object"
        ? o.recheckout_item_diff
        : null;
      if (diffObj) {
        if (diffObj.unchanged) {
          recheckoutDiffLines.push("<B>【菜品无变动，请勿重做】</B>");
        } else {
          recheckoutDiffLines.push("<BOLD>【菜品变动摘要】</BOLD>");
          for (const a of (Array.isArray(diffObj.added) ? diffObj.added : [])) {
            const rm = a.remark ? `(${sanitizeFeieText(a.remark)})` : "";
            recheckoutDiffLines.push(`<L><BOLD>+ 新增: ${sanitizeFeieText(a.name_zh)}${rm} x${a.qty}</BOLD></L>`);
          }
          for (const r of (Array.isArray(diffObj.removed) ? diffObj.removed : [])) {
            const rm = r.remark ? `(${sanitizeFeieText(r.remark)})` : "";
            recheckoutDiffLines.push(`<L><BOLD>- 退减: ${sanitizeFeieText(r.name_zh)}${rm} x${r.qty}</BOLD></L>`);
          }
        }
      }
      if (o.recheckout_settlement_summary) {
        recheckoutDiffLines.push(`差额: ${sanitizeFeieText(o.recheckout_settlement_summary)}`);
      }
      if (recheckoutDiffLines.length) {
        recheckoutDiffLines.push(divider);
      }
    }
    const isDebugOrd = Boolean(o.is_test) || /^DBG/i.test(String(o.order_no || "").trim());
    const testBanner = isDebugOrd ? "<CB>*** 测试调试单 ***</CB>" : "";

    const qtyColW = 6;
    const priceColW = lineWidth >= 48 ? 10 : 8;
    const nameColW = Math.max(12, lineWidth - qtyColW - priceColW);
    const itemsHeader = `${padRightWidth("菜品", nameColW)}${padLeftWidth("数量", qtyColW)}${padLeftWidth("金额", priceColW)}`;

    const items = expandFreshCookedItems(Array.isArray(o.items) ? o.items : []);
    let totalQty = 0;
    const itemLines = [];
    const itemMeta = [];
    for (const item of items) {
      if (!item.is_fee && item.name_zh !== "打包费") {
        totalQty += Number(item.qty) || 1;
      }
      itemLines.push(...formatItemRows(item, lineWidth, cfg.font_config, itemMeta));
    }

    const subtotalNum = Number(o.items_subtotal || 0);
    const discountNum = Number(o.discount_amount || 0);
    const pkgFeeNum = Number(o.packaging_fee || 0);
    const totalNum = Number(o.total_price !== undefined && o.total_price !== null ? o.total_price : subtotalNum);

    // 拆分优惠券与会员折扣（若上游未分别传参，则按是否有 coupon_code / member_id 归类）
    const hasSplitDiscount =
      o.coupon_discount_amount !== undefined ||
      o.coupon_discount !== undefined ||
      o.member_discount_amount !== undefined ||
      o.member_discount !== undefined;
    let couponDiscountNum = hasSplitDiscount
      ? Math.max(0, Number(o.coupon_discount_amount ?? o.coupon_discount ?? 0))
      : 0;
    let memberDiscountNum = hasSplitDiscount
      ? Math.max(0, Number(o.member_discount_amount ?? o.member_discount ?? 0))
      : 0;
    if (discountNum > 0 && couponDiscountNum === 0 && memberDiscountNum === 0) {
      if (o.coupon_code && !o.member_id) {
        couponDiscountNum = discountNum;
      } else {
        memberDiscountNum = discountNum;
      }
    }

    // 会员余额支付金额（既有余额扣款不重复计入实收；会员充值已单独打印充值小票）
    const rawPayMethod = String(o.payment_method || "").trim();
    const explicitMemberPaid = Number(o.member_deduct_amount ?? o.member_paid_amount ?? 0);
    let memberPaidNum = 0;
    if (explicitMemberPaid > 0) {
      memberPaidNum = Math.min(totalNum, explicitMemberPaid);
    } else if (/^(会员余额|会员卡余额|会员余额线上支付)$/i.test(rawPayMethod)) {
      memberPaidNum = totalNum;
    } else if (/组合支付/.test(rawPayMethod)) {
      const m = rawPayMethod.match(/会员(?:卡)?余额\s*([0-9]+(?:\.[0-9]+)?)/);
      if (m) memberPaidNum = Math.min(totalNum, Number(m[1]));
    }
    const hasMemberBalanceAfter =
      o.member_balance_after !== undefined &&
      o.member_balance_after !== null &&
      o.member_balance_after !== "" &&
      Number.isFinite(Number(o.member_balance_after));
    const memberBalanceNum = hasMemberBalanceAfter ? Math.max(0, Number(o.member_balance_after)) : null;

    const actualTotalNum = Math.max(0, Number((totalNum - memberPaidNum).toFixed(2)));

    // 支付方式仅指最后实收金额的支付方式
    let displayPayMethod = rawPayMethod;
    if (memberPaidNum > 0) {
      if (actualTotalNum <= 0) {
        displayPayMethod = "无（会员余额全额支付）";
      } else if (/组合支付/.test(rawPayMethod)) {
        const plusMatch = rawPayMethod.match(/\+\s*([^)]+?)\s*\)$/);
        if (plusMatch && plusMatch[1]) {
          displayPayMethod = plusMatch[1].replace(/\s+[0-9]+(?:\.[0-9]+)?\s*[₽¥]?$/, "").trim() || rawPayMethod;
        }
      }
    }

    const isSplitPay = /组合支付/.test(rawPayMethod);
    const paidCnyNum = Number(o.paid_amount_cny || 0);
    const fxRateNum = Number(o.fx_rate || 0);
    const isPureCnyPay = (
      String(o.pay_currency || "").toUpperCase() === "CNY" ||
      /^(微信|支付宝)$/i.test(displayPayMethod)
    ) && !isSplitPay && memberPaidNum === 0 && paidCnyNum > 0;
    const isSplitCnyPay = (
      String(o.pay_currency || "").toUpperCase() === "CNY" ||
      /[¥￥]/.test(rawPayMethod)
    ) && (isSplitPay || memberPaidNum > 0) && paidCnyNum > 0;

    let fxRateLine = "";
    if (isPureCnyPay) {
      fxRateLine = fxRateNum > 0
        ? `汇率：1 RMB = ${fxRateNum} RUB (折合 ${formatMoney(actualTotalNum)} RUB)`
        : `原账单：${formatMoney(actualTotalNum)} RUB`;
    } else if (isSplitCnyPay) {
      fxRateLine = fxRateNum > 0
        ? `汇率：1 RMB = ${fxRateNum} RUB (RMB实收 ${formatMoney(paidCnyNum)} RMB)`
        : `RMB实收：${formatMoney(paidCnyNum)} RMB`;
    }

    const meta = extractCustomerMeta(o);

    const vars = {
      shop_name: sanitizeFeieText(cfg.shop_name),
      source_tag: sourceTag,
      reprint_tag: reprintTag,
      reprint_banner: reprintBanner,
      recheckout_banner: recheckoutBanner,
      recheckout_diff_block: recheckoutDiffLines.join("\n"),
      test_banner: testBanner,
      divider,
      mode_label: modeLabel,
      order_no: orderNo,
      time: formatMoscowDateTime(o.created_at),
      cashier_name: sanitizeFeieText(o.cashier_name || ""),
      customer_type: meta.customerType,
      customer_name: meta.customerName,
      customer_phone: meta.customerPhone,
      items_header: itemsHeader,
      items: itemLines.join("\n"),
      total_qty: totalQty > 0 ? String(totalQty) : "",
      subtotal: (subtotalNum > 0 && (couponDiscountNum > 0 || memberDiscountNum > 0 || pkgFeeNum > 0 || memberPaidNum > 0))
        ? formatMoney(subtotalNum)
        : "",
      coupon_discount: couponDiscountNum > 0 ? formatMoney(couponDiscountNum) : "",
      discount: memberDiscountNum > 0 ? formatMoney(memberDiscountNum) : "",
      packaging_fee: pkgFeeNum > 0 ? formatMoney(pkgFeeNum) : "",
      member_paid: memberPaidNum > 0 ? formatMoney(memberPaidNum) : "",
      member_balance: memberBalanceNum !== null ? formatMoney(memberBalanceNum) : "",
      total: isPureCnyPay ? formatMoney(paidCnyNum) : formatMoney(actualTotalNum),
      payment_method: sanitizeFeieText(displayPayMethod),
      fx_rate_line: sanitizeFeieText(fxRateLine),
      note: meta.cleanedNote
    };

    return { cfg, vars, lineWidth, isPureCnyPay, itemMeta };
  }

  // 当整行依赖某个可选字段且该字段为空时，自动隐藏该行，避免打印出“电话：”或“整单备注：”空行
  const OPTIONAL_LINE_VARS = new Set([
    "reprint_banner",
    "test_banner",
    "cashier_name",
    "customer_phone",
    "total_qty",
    "subtotal",
    "coupon_discount",
    "discount",
    "packaging_fee",
    "member_paid",
    "member_balance",
    "payment_method",
    "fx_rate_line",
    "note"
  ]);

  function renderLines(order, paperWidth, configOverride) {
    const { cfg, vars, lineWidth, isPureCnyPay, itemMeta } = buildTemplateContext(order, paperWidth, configOverride);
    const rawTemplateStr = String(cfg.template || DEFAULT_TEMPLATE).replace(/\r\n/g, "\n");
    const hasFxToken = /\{\{\s*fx_rate_line\s*\}\}/.test(rawTemplateStr);
    const hasReprintBannerToken = /\{\{\s*reprint_banner\s*\}\}/.test(rawTemplateStr);
    const hasCouponToken = /\{\{\s*coupon_discount\s*\}\}/.test(rawTemplateStr);
    const hasMemberPaidToken = /\{\{\s*member_paid\s*\}\}/.test(rawTemplateStr);
    const hasMemberBalanceToken = /\{\{\s*member_balance\s*\}\}/.test(rawTemplateStr);
    const rawLines = rawTemplateStr.split("\n");
    const outLines = [];
    const outMeta = [];
    const pushOut = (lineStr, meta) => {
      outLines.push(lineStr);
      outMeta.push(meta || null);
    };
    let fxInserted = false;
    let reprintBannerInserted = false;
    let recheckoutBannerInserted = false;
    let couponInserted = false;
    let memberPaidInserted = false;
    let memberBalanceInserted = false;

    for (let rawIdx = 0; rawIdx < rawLines.length; rawIdx++) {
      const origLine = rawLines[rawIdx];
      let rawLine = origLine;
      if (isPureCnyPay && /\{\{\s*total\s*\}\}/.test(rawLine)) {
        rawLine = rawLine.replace(/(\{\{\s*total\s*\}\})\s*(?:RUB|₽)/gi, "$1 RMB");
      }

      const tokens = [];
      rawLine.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
        tokens.push(key);
        return "";
      });

      // 检查是否包含为空的可选变量
      let skipLine = false;
      for (const k of tokens) {
        if (OPTIONAL_LINE_VARS.has(k) && !vars[k]) {
          skipLine = true;
          break;
        }
      }
      if (skipLine) continue;

      // 兼容旧版自定义模板：在会员折扣/实收前自动补打印优惠券、会员账户支付或账户余额行
      if (!hasCouponToken && !couponInserted && vars.coupon_discount && (tokens.includes("discount") || tokens.includes("total"))) {
        pushOut(`优惠券：-${vars.coupon_discount} RUB`, { kind: "auto_line" });
        couponInserted = true;
      }
      if (!hasMemberPaidToken && !memberPaidInserted && vars.member_paid && tokens.includes("total")) {
        pushOut(`会员账户支付：-${vars.member_paid} RUB`, { kind: "auto_line" });
        memberPaidInserted = true;
      }
      if (!hasMemberBalanceToken && !memberBalanceInserted && vars.member_balance && tokens.includes("total")) {
        pushOut(`账户余额：${vars.member_balance} RUB`, { kind: "auto_line" });
        memberBalanceInserted = true;
      }

      let rendered = rawLine.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
        if (Object.prototype.hasOwnProperty.call(vars, key)) {
          return vars[key];
        }
        return match;
      });

      // 如果该行包含 {{customer_type}} 与 {{customer_name}}，且 customer_name 为空（例如散客无昵称），
      // 自动清理尾部多余冒号，例如 “顾客：” -> “顾客”
      if (tokens.includes("customer_name") && !vars.customer_name) {
        rendered = rendered.replace(/[：:]\s*(<\/[A-Za-z]+>)?\s*$/, "$1").trimEnd();
      }

      if (tokens.includes("note")) {
        const plainNote = rendered.replace(/<\/?(?:CB|B|B1|B2|B3|C|BOLD|L|L3|W|RIGHT|BR)>/gi, "");
        const noteSize = cfg.font_config ? cfg.font_config.order_note : DEFAULT_FONT_CONFIG.order_note;
        const noteMult = getFontWidthMultiplier(noteSize);
        const noteColW = Math.max(6, Math.floor(lineWidth / noteMult));
        rendered = wrapTextByWidth(plainNote, noteColW).map((l) => tagForFontSize(l, noteSize)).join("\n");
      }

      // 拆开多行变量（如 {{items}}）
      if (tokens.length === 1 && tokens[0] === "items") {
        const subLines = rendered ? rendered.split("\n") : [];
        subLines.forEach((sub, subIdx) => {
          pushOut(sub, itemMeta[subIdx] || { kind: "item" });
        });
      } else if (rendered.includes("\n")) {
        const lineMeta = tokens.includes("shop_name")
          ? { kind: "shop_name" }
          : { kind: "template_line", lineIndex: rawIdx, rawLine: origLine };
        rendered.split("\n").forEach((sub) => pushOut(sub, lineMeta));
      } else {
        const lineMeta = tokens.includes("shop_name")
          ? { kind: "shop_name" }
          : (tokens.length === 1 && tokens[0] === "divider")
            ? { kind: "divider", lineIndex: rawIdx, rawLine: origLine }
            : { kind: "template_line", lineIndex: rawIdx, rawLine: origLine };
        pushOut(rendered, lineMeta);
      }

      // 重复打印（二联/三联）自动在标题下方追加大字醒目标注，确保厨打与收银一眼区分
      if (!hasReprintBannerToken && !reprintBannerInserted && vars.reprint_banner && (tokens.includes("reprint_tag") || tokens.includes("source_tag"))) {
        pushOut(vars.reprint_banner, { kind: "auto_line" });
        reprintBannerInserted = true;
      }
      if (!recheckoutBannerInserted && vars.recheckout_banner && (tokens.includes("reprint_tag") || tokens.includes("source_tag"))) {
        pushOut(vars.recheckout_banner, { kind: "auto_line" });
        if (vars.recheckout_diff_block) {
          vars.recheckout_diff_block.split("\n").forEach(dl => pushOut(dl, { kind: "auto_line" }));
        }
        recheckoutBannerInserted = true;
      }

      // 兼容旧版自定义小票模板：若模板未包含 {{fx_rate_line}}，在支付方式行后自动补打印汇率行
      if (!hasFxToken && !fxInserted && vars.fx_rate_line && tokens.includes("payment_method")) {
        pushOut(vars.fx_rate_line, { kind: "auto_line" });
        fxInserted = true;
      }
    }

    if (vars.recheckout_banner && !recheckoutBannerInserted) {
      if (vars.recheckout_diff_block) {
        const diffArr = vars.recheckout_diff_block.split("\n").reverse();
        diffArr.forEach(dl => {
          outLines.unshift(dl);
          outMeta.unshift({ kind: "auto_line" });
        });
      }
      outLines.unshift(vars.recheckout_banner);
      outMeta.unshift({ kind: "auto_line" });
    }

    if (!hasReprintBannerToken && !reprintBannerInserted && vars.reprint_banner) {
      outLines.unshift(vars.reprint_banner);
      outMeta.unshift({ kind: "auto_line" });
    }

    if (!hasFxToken && !fxInserted && vars.fx_rate_line) {
      pushOut(vars.fx_rate_line, { kind: "auto_line" });
    }

    return { lines: outLines, lineWidth, meta: outMeta };
  }

  function renderFeieContent(order, paperWidth, configOverride) {
    const { lines } = renderLines(order, paperWidth, configOverride);
    const body = lines.map((l) => `${l}<BR>`).join("");
    return `${body}<BR>`;
  }

  function renderRechargeLines(recharge, paperWidth, configOverride) {
    const r = recharge || {};
    const cfg = Object.assign(
      {},
      loadConfig(),
      configOverride && typeof configOverride === "object" ? configOverride : {}
    );
    const width = Number(paperWidth) === 80 ? 80 : 58;
    const lineWidth = width === 80 ? 48 : 32;
    const divider = "-".repeat(lineWidth);
    const shopName = sanitizeFeieText(cfg.shop_name || DEFAULT_SHOP_NAME);
    const rechargeAmt = Math.max(0, Number(r.amount || 0));
    const giftAmt = Math.max(0, Number(r.gift_amount || 0));
    const hasBefore =
      r.balance_before !== undefined &&
      r.balance_before !== null &&
      r.balance_before !== "" &&
      Number.isFinite(Number(r.balance_before));
    const hasAfter =
      r.balance_after !== undefined &&
      r.balance_after !== null &&
      r.balance_after !== "" &&
      Number.isFinite(Number(r.balance_after));
    const payMethod = sanitizeFeieText(r.payment_method || "卢布现金");
    const cashier = sanitizeFeieText(r.cashier_name || r.operator_name || "");
    const memberName = sanitizeFeieText(r.member_name || "尊享会员");
    const memberPhone = sanitizeFeieText(r.member_phone || "");
    const note = sanitizeFeieText(r.note || "");

    const lines = [
      `<CB>${shopName}</CB>`,
      `<C>会员充值小票</C>`
    ];
    if (r.is_test) {
      lines.push("<CB>*** 测试充值单(勿记账) ***</CB>");
    }
    lines.push(divider);
    lines.push(`时间：${formatMoscowDateTime(r.created_at)}`);
    if (cashier) lines.push(`收银：${cashier}`);
    lines.push(`会员：${memberName}`);
    if (memberPhone) lines.push(`电话：${memberPhone}`);
    lines.push(divider);
    if (hasBefore) {
      lines.push(`充值前余额：${formatMoney(Number(r.balance_before))} RUB`);
    }
    lines.push(`会员充值：${formatMoney(rechargeAmt)} RUB`);
    if (giftAmt > 0) {
      lines.push(`会员充值赠送：${formatMoney(giftAmt)} RUB`);
    }
    if (hasAfter) {
      lines.push(`账户余额：${formatMoney(Number(r.balance_after))} RUB`);
    }
    lines.push(`<B>实收：${formatMoney(rechargeAmt)} RUB</B>`);
    if (payMethod) {
      lines.push(`支付方式：${payMethod}`);
    }
    if (note) {
      lines.push(`备注：${note}`);
    }
    lines.push(divider);
    lines.push("<C>谢谢惠顾，欢迎下次光临！</C>");
    return { lines, lineWidth };
  }

  function renderRechargeFeieContent(recharge, paperWidth, configOverride) {
    const { lines } = renderRechargeLines(recharge, paperWidth, configOverride);
    const body = lines.map((l) => `${l}<BR>`).join("");
    return `${body}<BR>`;
  }

  function renderFontComparisonFeieContent(paperWidth) {
    const width = Number(paperWidth) === 80 ? 80 : 58;
    const lineWidth = width === 80 ? 48 : 32;
    const divider = "-".repeat(lineWidth);
    const lines = [
      "<CB>字号大小对照样张(12档)</CB>",
      "<C>打印后请在后台选择最合适档位</C>",
      divider,
      "1.标准 normal (1x1)",
      "黄焖鸡米饭(小)   x1  380.00",
      "<BOLD>2.加粗 bold (1x1加粗)</BOLD>",
      "<BOLD>黄焖鸡米饭(小)   x1  380.00</BOLD>",
      "<L>3.倍高 tall (1x2拉高)</L>",
      "<L>黄焖鸡米饭(小)   x1  380.00</L>",
      "<L><BOLD>4.倍高加粗 tall_bold (1x2)</BOLD></L>",
      "<L><BOLD>黄焖鸡米饭(小)   x1  380.00</BOLD></L>",
      "<L3>5.三倍高 tall3 (1x3)</L3>",
      "<L3>黄焖鸡米饭(小)   x1  380.00</L3>",
      "<L3><BOLD>6.三倍高粗 tall3_bold (1x3)</BOLD></L3>",
      "<L3><BOLD>黄焖鸡米饭(小)   x1  380.00</BOLD></L3>",
      "<W>7.倍宽 wide (2x1)</W>",
      "<W>黄焖鸡米饭   x1</W>",
      "<W><BOLD>8.倍宽加粗 wide_bold</BOLD></W>",
      "<W><BOLD>黄焖鸡米饭   x1</BOLD></W>",
      "<B1>9.双倍常规 big_reg (2x2)</B1>",
      "<B1>黄焖鸡米饭   x1</B1>",
      "<B>10.双倍大加粗 big (2x2)</B>",
      "<B>黄焖鸡米饭   x1</B>",
      "<B2>11.二宽三高 big_tall (2x3)</B2>",
      "<B2>黄焖鸡米饭   x1</B2>",
      "<B3>12.三倍特大(3x3)</B3>",
      "<B3>黄焖鸡 x1</B3>",
      divider,
      "<C>小票与打印设置 -> 字号下拉框</C>"
    ];
    return `${lines.map((l) => `${l}<BR>`).join("")}<BR>`;
  }

  function renderPreviewHtml(order, paperWidth, configOverride, options) {
    const { lines, meta } = renderLines(order, paperWidth, configOverride);
    const interactive = Boolean(options && options.interactive);
    const htmlLines = lines.map((line, idx) => {
      let cls = ["rcpt-line"];
      let inner = line;
      if (/^<CB>([\s\S]*)<\/CB>$/i.test(inner)) {
        cls.push("rcpt-center", "rcpt-big", "rcpt-bold");
        inner = inner.replace(/^<CB>([\s\S]*)<\/CB>$/i, "$1");
      } else if (/^<B3>([\s\S]*)<\/B3>$/i.test(inner)) {
        cls.push("rcpt-xlarge", "rcpt-bold");
        inner = inner.replace(/^<B3>([\s\S]*)<\/B3>$/i, "$1");
      } else if (/^<B2>([\s\S]*)<\/B2>$/i.test(inner)) {
        cls.push("rcpt-big-tall", "rcpt-bold");
        inner = inner.replace(/^<B2>([\s\S]*)<\/B2>$/i, "$1");
      } else if (/^<B1>([\s\S]*)<\/B1>$/i.test(inner)) {
        cls.push("rcpt-big");
        inner = inner.replace(/^<B1>([\s\S]*)<\/B1>$/i, "$1");
      } else if (/^<B>([\s\S]*)<\/B>$/i.test(inner)) {
        cls.push("rcpt-big", "rcpt-bold");
        inner = inner.replace(/^<B>([\s\S]*)<\/B>$/i, "$1");
      } else if (/^<L3><BOLD>([\s\S]*)<\/BOLD><\/L3>$/i.test(inner)) {
        cls.push("rcpt-tall3", "rcpt-bold");
        inner = inner.replace(/^<L3><BOLD>([\s\S]*)<\/BOLD><\/L3>$/i, "$1");
      } else if (/^<L3>([\s\S]*)<\/L3>$/i.test(inner)) {
        cls.push("rcpt-tall3");
        inner = inner.replace(/^<L3>([\s\S]*)<\/L3>$/i, "$1");
      } else if (/^<L><BOLD>([\s\S]*)<\/BOLD><\/L>$/i.test(inner)) {
        cls.push("rcpt-tall", "rcpt-bold");
        inner = inner.replace(/^<L><BOLD>([\s\S]*)<\/BOLD><\/L>$/i, "$1");
      } else if (/^<L>([\s\S]*)<\/L>$/i.test(inner)) {
        cls.push("rcpt-tall");
        inner = inner.replace(/^<L>([\s\S]*)<\/L>$/i, "$1");
      } else if (/^<W><BOLD>([\s\S]*)<\/BOLD><\/W>$/i.test(inner)) {
        cls.push("rcpt-wide", "rcpt-bold");
        inner = inner.replace(/^<W><BOLD>([\s\S]*)<\/BOLD><\/W>$/i, "$1");
      } else if (/^<W>([\s\S]*)<\/W>$/i.test(inner)) {
        cls.push("rcpt-wide");
        inner = inner.replace(/^<W>([\s\S]*)<\/W>$/i, "$1");
      } else if (/^<C>([\s\S]*)<\/C>$/i.test(inner)) {
        cls.push("rcpt-center");
        inner = inner.replace(/^<C>([\s\S]*)<\/C>$/i, "$1");
      } else if (/^<BOLD>([\s\S]*)<\/BOLD>$/i.test(inner)) {
        cls.push("rcpt-bold");
        inner = inner.replace(/^<BOLD>([\s\S]*)<\/BOLD>$/i, "$1");
      } else if (/^<RIGHT>([\s\S]*)<\/RIGHT>$/i.test(inner)) {
        cls.push("rcpt-right");
        inner = inner.replace(/^<RIGHT>([\s\S]*)<\/RIGHT>$/i, "$1");
      }
      // 清除嵌套残留标签
      inner = inner.replace(/<\/?(?:CB|B|B1|B2|B3|C|BOLD|L|L3|W|RIGHT|BR)>/gi, "");
      const safe = escapeHtml(inner).replace(/ /g, "&nbsp;");
      let attrs = "";
      if (interactive && meta && meta[idx]) {
        const m = meta[idx];
        if (m.kind === "item_remark" || m.kind === "template_line" || m.kind === "shop_name") {
          cls.push("rcpt-editable");
          attrs += ` data-rcpt-kind="${escapeHtml(m.kind)}"`;
          if (typeof m.lineIndex === "number") attrs += ` data-tpl-idx="${m.lineIndex}"`;
          if (m.sampleRemark) attrs += ` data-sample-remark="${escapeHtml(m.sampleRemark)}"`;
          if (m.kind === "item_remark") {
            attrs += ` title="点击直接编辑单品备注格式（例如删除“备注：”）"`;
          } else if (m.kind === "shop_name") {
            attrs += ` title="点击直接编辑抬头店名"`;
          } else {
            attrs += ` title="点击直接编辑这一行模板内容"`;
          }
        }
      }
      return `<div class="${cls.join(" ")}"${attrs}>${safe || "&nbsp;"}</div>`;
    });
    return htmlLines.join("");
  }

  global.ReceiptTemplate = {
    STORAGE_KEY,
    SPLIT_ROW_STORAGE_KEY,
    DEFAULT_SHOP_NAME,
    DEFAULT_TEMPLATE,
    DEFAULT_FONT_CONFIG,
    VALID_FONT_SIZES: Array.from(VALID_FONT_SIZES),
    SAMPLE_ORDERS,
    normalizeFontConfig,
    getSplitRowCategoryMap,
    setSplitRowCategoryMap,
    isCategorySplitRowEnabled,
    isFreshCookedSplitItem,
    expandFreshCookedItems,
    loadConfig,
    saveConfig,
    applySettingsRows,
    renderFeieContent,
    renderRechargeFeieContent,
    renderFontComparisonFeieContent,
    renderPreviewHtml
  };
})(window);
