// Pure-JS Zero-Dependency OOXML (.xlsx) Builder for Admin Financial Reports
// Produces standard multi-sheet .xlsx workbooks with full styling, merges, formulas & column widths.
(function (global) {
  "use strict";

  const CRC_TABLE = (() => {
    const tbl = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      tbl[n] = c >>> 0;
    }
    return tbl;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function encodeUtf8(str) {
    return new TextEncoder().encode(String(str ?? ""));
  }

  function escapeXml(str) {
    return String(str ?? "")
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function colToLetter(col1Based) {
    let n = col1Based;
    let s = "";
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function cellRef(row1, col1) {
    return `${colToLetter(col1)}${row1}`;
  }

  function buildZipStore(entries) {
    // entries: [{ name: string, data: Uint8Array }]
    const now = new Date();
    const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
    const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = encodeUtf8(entry.name);
      const data = entry.data instanceof Uint8Array ? entry.data : encodeUtf8(entry.data);
      const crc = crc32(data);
      const size = data.length;

      // Local file header (30 bytes + name)
      const lfh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lfh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true); // version needed 2.0
      lv.setUint16(6, 0x0800, true); // UTF-8 flag
      lv.setUint16(8, 0, true); // method 0 = Store
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lfh.set(nameBytes, 30);

      localParts.push(lfh, data);

      // Central directory header (46 bytes + name)
      const cdh = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cdh.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true); // version made by
      cv.setUint16(6, 20, true); // version needed
      cv.setUint16(8, 0x0800, true); // UTF-8 flag
      cv.setUint16(10, 0, true); // method 0 = Store
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      cdh.set(nameBytes, 46);

      centralParts.push(cdh);
      offset += lfh.length + data.length;
    }

    const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const p of localParts) { out.set(p, pos); pos += p.length; }
    for (const p of centralParts) { out.set(p, pos); pos += p.length; }
    out.set(eocd, pos);
    return out;
  }

  // Named style registry for cohesive executive financial theme
  function createStyleRegistry() {
    const fonts = [];
    const fills = [
      `<fill><patternFill patternType="none"/></fill>`,
      `<fill><patternFill patternType="gray125"/></fill>`
    ];
    const borders = [
      `<border><left/><right/><top/><bottom/><diagonal/></border>`
    ];
    const xfs = [];
    const styleMap = new Map();

    const fontCache = new Map();
    const fillCache = new Map();
    const borderCache = new Map();

    function getFontId(cfg = {}) {
      const name = cfg.name || "Microsoft YaHei";
      const size = cfg.size || 10;
      const color = cfg.color || "FF2B211B";
      const bold = !!cfg.bold;
      const italic = !!cfg.italic;
      const key = `${name}|${size}|${color}|${bold ? 1 : 0}|${italic ? 1 : 0}`;
      if (fontCache.has(key)) return fontCache.get(key);
      const id = fonts.length;
      fonts.push(
        `<font>${bold ? "<b/>" : ""}${italic ? "<i/>" : ""}<sz val="${size}"/><color rgb="${color}"/><name val="${escapeXml(name)}"/></font>`
      );
      fontCache.set(key, id);
      return id;
    }

    function getFillId(rgb) {
      if (!rgb) return 0;
      if (fillCache.has(rgb)) return fillCache.get(rgb);
      const id = fills.length;
      fills.push(`<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`);
      fillCache.set(rgb, id);
      return id;
    }

    function getBorderId(cfg) {
      if (!cfg) return 0;
      const edge = (side, spec) => {
        if (!spec) return `<${side}/>`;
        const st = spec.style || "thin";
        const col = spec.color || "FFD6CFC7";
        return `<${side} style="${st}"><color rgb="${col}"/></${side}>`;
      };
      const xml = `<border>${edge("left", cfg.left)}${edge("right", cfg.right)}${edge("top", cfg.top)}${edge("bottom", cfg.bottom)}<diagonal/></border>`;
      if (borderCache.has(xml)) return borderCache.get(xml);
      const id = borders.length;
      borders.push(xml);
      borderCache.set(xml, id);
      return id;
    }

    function registerStyle(name, opts = {}) {
      const fontId = getFontId(opts.font || {});
      const fillId = getFillId(opts.fill || null);
      const borderId = getBorderId(opts.border || null);
      const numFmtId = opts.numFmtId || 0;
      const h = opts.align || "left";
      const v = opts.valign || "center";
      const wrap = opts.wrap ? ` wrapText="1"` : "";
      const indent = opts.indent ? ` indent="${opts.indent}"` : "";
      const idx = xfs.length;
      xfs.push(
        `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"` +
        ` applyFont="1"${fillId ? ` applyFill="1"` : ""}${borderId ? ` applyBorder="1"` : ""}${numFmtId ? ` applyNumberFormat="1"` : ""} applyAlignment="1">` +
        `<alignment horizontal="${h}" vertical="${v}"${wrap}${indent}/></xf>`
      );
      styleMap.set(name, idx);
      return idx;
    }

    const thinGrid = (color) => ({
      left: { style: "thin", color },
      right: { style: "thin", color },
      top: { style: "thin", color },
      bottom: { style: "thin", color }
    });
    const cardTopBorder = (color) => ({
      left: { style: "thin", color },
      right: { style: "thin", color },
      top: { style: "medium", color },
      bottom: null
    });
    const cardBottomBorder = (color) => ({
      left: { style: "thin", color },
      right: { style: "thin", color },
      top: null,
      bottom: { style: "thin", color }
    });
    const totalBorder = (edgeColor, accentColor) => ({
      left: { style: "thin", color: edgeColor },
      right: { style: "thin", color: edgeColor },
      top: { style: "medium", color: accentColor },
      bottom: { style: "double", color: accentColor }
    });
    const headerBorder = (edgeColor, accentColor) => ({
      left: { style: "thin", color: edgeColor },
      right: { style: "thin", color: edgeColor },
      top: { style: "thin", color: edgeColor },
      bottom: { style: "medium", color: accentColor }
    });

    // numFmtId: 164 = #,##0.00 ; 165 = 0.0% ; 166 = #,##0.##
    const FMT_MONEY = 164;
    const FMT_PCT = 165;
    const FMT_QTY = 166;

    // 0: default
    registerStyle("default", { font: { size: 10, color: "FF2B211B" } });

    // Top Banner & Subtitle
    registerStyle("banner", {
      font: { size: 16, bold: true, color: "FFFFFFFF" },
      fill: "FF3B2314",
      align: "center",
      valign: "center"
    });
    registerStyle("subtitle", {
      font: { size: 9.5, color: "FF6E5544" },
      fill: "FFFAF4EC",
      align: "center",
      valign: "center",
      border: { bottom: { style: "thin", color: "FFDFD3C3" } }
    });

    // KPI Cards (Top label + Bottom value)
    registerStyle("kpiIncLabel", {
      font: { size: 9.5, bold: true, color: "FF166534" },
      fill: "FFECFDF5",
      align: "center",
      border: cardTopBorder("FF86EFAC")
    });
    registerStyle("kpiIncVal", {
      font: { size: 14, bold: true, color: "FF15803D" },
      fill: "FFECFDF5",
      align: "center",
      numFmtId: FMT_MONEY,
      border: cardBottomBorder("FF86EFAC")
    });

    registerStyle("kpiMemLabel", {
      font: { size: 9.5, bold: true, color: "FF075985" },
      fill: "FFF0F9FF",
      align: "center",
      border: cardTopBorder("FF7DD3FC")
    });
    registerStyle("kpiMemVal", {
      font: { size: 14, bold: true, color: "FF0369A1" },
      fill: "FFF0F9FF",
      align: "center",
      numFmtId: FMT_MONEY,
      border: cardBottomBorder("FF7DD3FC")
    });

    registerStyle("kpiExpLabel", {
      font: { size: 9.5, bold: true, color: "FF991B1B" },
      fill: "FFFEF2F2",
      align: "center",
      border: cardTopBorder("FFFCA5A5")
    });
    registerStyle("kpiExpVal", {
      font: { size: 14, bold: true, color: "FFB91C1C" },
      fill: "FFFEF2F2",
      align: "center",
      numFmtId: FMT_MONEY,
      border: cardBottomBorder("FFFCA5A5")
    });

    registerStyle("kpiNetLabel", {
      font: { size: 9.5, bold: true, color: "FF92400E" },
      fill: "FFFFFBEB",
      align: "center",
      border: cardTopBorder("FFFCD34D")
    });
    registerStyle("kpiNetValPos", {
      font: { size: 14, bold: true, color: "FF15803D" },
      fill: "FFFFFBEB",
      align: "center",
      numFmtId: FMT_MONEY,
      border: cardBottomBorder("FFFCD34D")
    });
    registerStyle("kpiNetValNeg", {
      font: { size: 14, bold: true, color: "FFB91C1C" },
      fill: "FFFFFBEB",
      align: "center",
      numFmtId: FMT_MONEY,
      border: cardBottomBorder("FFFCD34D")
    });

    // Section Headers
    registerStyle("secInc", {
      font: { size: 11, bold: true, color: "FFFFFFFF" },
      fill: "FF166534",
      align: "left",
      indent: 1,
      border: thinGrid("FF166534")
    });
    registerStyle("secExp", {
      font: { size: 11, bold: true, color: "FFFFFFFF" },
      fill: "FF9A3412",
      align: "left",
      indent: 1,
      border: thinGrid("FF9A3412")
    });

    // Table Column Headers
    registerStyle("thInc", {
      font: { size: 10, bold: true, color: "FF14532D" },
      fill: "FFDCFCE7",
      align: "center",
      wrap: true,
      border: headerBorder("FFBBF7D0", "FF166534")
    });
    registerStyle("thIncMem", {
      font: { size: 10, bold: true, color: "FF075985" },
      fill: "FFE0F2FE",
      align: "center",
      wrap: true,
      border: headerBorder("FFBAE6FD", "FF0284C7")
    });
    registerStyle("thExp", {
      font: { size: 10, bold: true, color: "FF7C2D12" },
      fill: "FFFFEDD5",
      align: "center",
      wrap: true,
      border: headerBorder("FFFED7AA", "FF9A3412")
    });

    // Income Data Cells
    const incGrid = thinGrid("FFD6E4DB");
    registerStyle("incDate", { font: { size: 10, color: "FF1F2937" }, fill: "FFFFFFFF", align: "center", border: incGrid });
    registerStyle("incDateAlt", { font: { size: 10, color: "FF1F2937" }, fill: "FFF7FCF9", align: "center", border: incGrid });
    registerStyle("incNum", { font: { size: 10, color: "FF1F2937" }, fill: "FFFFFFFF", align: "right", numFmtId: FMT_MONEY, border: incGrid });
    registerStyle("incNumAlt", { font: { size: 10, color: "FF1F2937" }, fill: "FFF7FCF9", align: "right", numFmtId: FMT_MONEY, border: incGrid });
    registerStyle("incRowTotal", { font: { size: 10, bold: true, color: "FF14532D" }, fill: "FFECFDF5", align: "right", numFmtId: FMT_MONEY, border: incGrid });
    registerStyle("incMem", { font: { size: 10, color: "FF475569" }, fill: "FFF8FAFC", align: "right", numFmtId: FMT_MONEY, border: incGrid });
    registerStyle("incMemLabel", { font: { size: 10, color: "FF475569" }, fill: "FFF8FAFC", align: "center", border: incGrid });
    registerStyle("incEmpty", { font: { size: 10, italic: true, color: "FF6B7280" }, fill: "FFFFFFFF", align: "center", border: incGrid });

    // Income Total Row
    const incTotBorder = totalBorder("FF86EFAC", "FF166534");
    registerStyle("incTotLabel", { font: { size: 10.5, bold: true, color: "FF14532D" }, fill: "FFBBF7D0", align: "center", border: incTotBorder });
    registerStyle("incTotNum", { font: { size: 10.5, bold: true, color: "FF14532D" }, fill: "FFBBF7D0", align: "right", numFmtId: FMT_MONEY, border: incTotBorder });
    registerStyle("incTotMem", { font: { size: 10.5, bold: true, color: "FF075985" }, fill: "FFBAE6FD", align: "right", numFmtId: FMT_MONEY, border: totalBorder("FF7DD3FC", "FF0284C7") });

    // Expense Data Cells
    const expGrid = thinGrid("FFE6D8CD");
    registerStyle("expCenter", { font: { size: 10, color: "FF2B211B" }, fill: "FFFFFFFF", align: "center", border: expGrid });
    registerStyle("expCenterAlt", { font: { size: 10, color: "FF2B211B" }, fill: "FFFFFBF7", align: "center", border: expGrid });
    registerStyle("expCat", { font: { size: 10, bold: true, color: "FF7C2D12" }, fill: "FFFFFFFF", align: "center", border: expGrid });
    registerStyle("expCatAlt", { font: { size: 10, bold: true, color: "FF7C2D12" }, fill: "FFFFFBF7", align: "center", border: expGrid });
    registerStyle("expText", { font: { size: 10, color: "FF2B211B" }, fill: "FFFFFFFF", align: "left", wrap: true, border: expGrid });
    registerStyle("expTextAlt", { font: { size: 10, color: "FF2B211B" }, fill: "FFFFFBF7", align: "left", wrap: true, border: expGrid });
    registerStyle("expQty", { font: { size: 10, color: "FF4B5563" }, fill: "FFFFFFFF", align: "right", numFmtId: FMT_QTY, border: expGrid });
    registerStyle("expQtyAlt", { font: { size: 10, color: "FF4B5563" }, fill: "FFFFFBF7", align: "right", numFmtId: FMT_QTY, border: expGrid });
    registerStyle("expPub", { font: { size: 10, color: "FF1E3A8A" }, fill: "FFF8FAFC", align: "right", numFmtId: FMT_MONEY, border: expGrid });
    registerStyle("expCash", { font: { size: 10, color: "FF92400E" }, fill: "FFFFFBEB", align: "right", numFmtId: FMT_MONEY, border: expGrid });
    registerStyle("expCny", { font: { size: 10, color: "FF9F1239" }, fill: "FFFFF1F2", align: "right", numFmtId: FMT_MONEY, border: expGrid });
    registerStyle("expRub", { font: { size: 10, bold: true, color: "FF991B1B" }, fill: "FFFEF2F2", align: "right", numFmtId: FMT_MONEY, border: expGrid });
    registerStyle("expNote", { font: { size: 9.5, color: "FF64748B" }, fill: "FFFFFFFF", align: "left", wrap: true, border: expGrid });
    registerStyle("expNoteAlt", { font: { size: 9.5, color: "FF64748B" }, fill: "FFFFFBF7", align: "left", wrap: true, border: expGrid });
    registerStyle("expPct", { font: { size: 10, color: "FF4B5563" }, fill: "FFFFFFFF", align: "right", numFmtId: FMT_PCT, border: expGrid });
    registerStyle("expPctAlt", { font: { size: 10, color: "FF4B5563" }, fill: "FFFFFBF7", align: "right", numFmtId: FMT_PCT, border: expGrid });
    registerStyle("expEmpty", { font: { size: 10, italic: true, color: "FF6B7280" }, fill: "FFFFFFFF", align: "center", border: expGrid });

    // Expense Total Row
    const expTotBorder = totalBorder("FFFDBA74", "FF9A3412");
    registerStyle("expTotLabel", { font: { size: 10.5, bold: true, color: "FF7C2D12" }, fill: "FFFED7AA", align: "center", border: expTotBorder });
    registerStyle("expTotText", { font: { size: 10, bold: true, color: "FF7C2D12" }, fill: "FFFED7AA", align: "left", border: expTotBorder });
    registerStyle("expTotNum", { font: { size: 10.5, bold: true, color: "FF7C2D12" }, fill: "FFFED7AA", align: "right", numFmtId: FMT_MONEY, border: expTotBorder });
    registerStyle("expTotPct", { font: { size: 10.5, bold: true, color: "FF7C2D12" }, fill: "FFFED7AA", align: "right", numFmtId: FMT_PCT, border: expTotBorder });
    registerStyle("expTotQty", { font: { size: 10.5, bold: true, color: "FF7C2D12" }, fill: "FFFED7AA", align: "right", numFmtId: FMT_QTY, border: expTotBorder });

    // Sheet 2 Income Summary Extras
    registerStyle("incPct", { font: { size: 10, color: "FF166534" }, fill: "FFFFFFFF", align: "right", numFmtId: FMT_PCT, border: incGrid });
    registerStyle("incPctAlt", { font: { size: 10, color: "FF166534" }, fill: "FFF7FCF9", align: "right", numFmtId: FMT_PCT, border: incGrid });
    registerStyle("incText", { font: { size: 10, color: "FF374151" }, fill: "FFFFFFFF", align: "left", border: incGrid });
    registerStyle("incTextAlt", { font: { size: 10, color: "FF374151" }, fill: "FFF7FCF9", align: "left", border: incGrid });
    registerStyle("incTotPct", { font: { size: 10.5, bold: true, color: "FF14532D" }, fill: "FFBBF7D0", align: "right", numFmtId: FMT_PCT, border: incTotBorder });

    function toXml() {
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<numFmts count="3">` +
        `<numFmt numFmtId="164" formatCode="#,##0.00"/>` +
        `<numFmt numFmtId="165" formatCode="0.0%"/>` +
        `<numFmt numFmtId="166" formatCode="#,##0.##"/>` +
        `</numFmts>` +
        `<fonts count="${fonts.length}">${fonts.join("")}</fonts>` +
        `<fills count="${fills.length}">${fills.join("")}</fills>` +
        `<borders count="${borders.length}">${borders.join("")}</borders>` +
        `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
        `<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>` +
        `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
        `</styleSheet>`;
    }

    return {
      get: (name) => styleMap.get(name) ?? 0,
      toXml
    };
  }

  // Worksheet helper
  function createSheetBuilder(name, styles, opts = {}) {
    const rows = new Map(); // row1 -> Map(col1 -> cellObj)
    const rowHeights = new Map();
    const merges = [];
    const colWidths = opts.colWidths || [];
    const freezeRow = opts.freezeRow || 0;

    function setRowHeight(r, ht) {
      const prev = rowHeights.get(r) || 0;
      rowHeights.set(r, Math.max(prev, ht));
    }

    function setCell(r, c, value, styleName, cellOpts = {}) {
      if (!rows.has(r)) rows.set(r, new Map());
      const sIdx = typeof styleName === "number" ? styleName : styles.get(styleName || "default");
      rows.get(r).set(c, {
        value,
        style: sIdx,
        type: cellOpts.type || (typeof value === "number" ? "n" : "s"),
        formula: cellOpts.formula || null
      });
    }

    function mergeAndFill(r1, c1, r2, c2, value, styleName, cellOpts = {}) {
      const sIdx = typeof styleName === "number" ? styleName : styles.get(styleName || "default");
      for (let r = r1; r <= r2; r++) {
        for (let c = c1; c <= c2; c++) {
          if (r === r1 && c === c1) {
            setCell(r, c, value, sIdx, cellOpts);
          } else {
            setCell(r, c, "", sIdx, { type: "blank" });
          }
        }
      }
      if (r1 !== r2 || c1 !== c2) {
        merges.push(`${cellRef(r1, c1)}:${cellRef(r2, c2)}`);
      }
    }

    function toXml() {
      const colsXml = colWidths.length
        ? `<cols>${colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
        : "";

      const sheetViewsXml = freezeRow > 0
        ? `<sheetViews><sheetView tabSelected="${opts.tabSelected ? 1 : 0}" workbookViewId="0"><pane ySplit="${freezeRow}" topLeftCell="A${freezeRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
        : `<sheetViews><sheetView tabSelected="${opts.tabSelected ? 1 : 0}" workbookViewId="0"/></sheetViews>`;

      const sortedRowNums = Array.from(rows.keys()).sort((a, b) => a - b);
      const rowXmlList = [];

      for (const r of sortedRowNums) {
        const colMap = rows.get(r);
        const sortedCols = Array.from(colMap.keys()).sort((a, b) => a - b);
        const ht = rowHeights.get(r);
        const htAttr = ht ? ` ht="${ht}" customHeight="1"` : "";
        const cellXmlList = [];

        for (const c of sortedCols) {
          const cell = colMap.get(c);
          const ref = cellRef(r, c);
          const sAttr = cell.style ? ` s="${cell.style}"` : "";

          if (cell.formula) {
            const numVal = Number.isFinite(Number(cell.value)) ? `<v>${Number(Number(cell.value).toFixed(4))}</v>` : "";
            cellXmlList.push(`<c r="${ref}"${sAttr}><f>${escapeXml(cell.formula)}</f>${numVal}</c>`);
          } else if (cell.type === "blank" || cell.value === "" || cell.value === null || cell.value === undefined) {
            cellXmlList.push(`<c r="${ref}"${sAttr}/>`);
          } else if (cell.type === "n" && Number.isFinite(Number(cell.value))) {
            cellXmlList.push(`<c r="${ref}"${sAttr}><v>${Number(Number(cell.value).toFixed(4))}</v></c>`);
          } else {
            cellXmlList.push(`<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell.value)}</t></is></c>`);
          }
        }
        rowXmlList.push(`<row r="${r}"${htAttr}>${cellXmlList.join("")}</row>`);
      }

      const mergeXml = merges.length
        ? `<mergeCells count="${merges.length}">${merges.map(m => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>`
        : "";

      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
        sheetViewsXml +
        `<sheetFormatPr defaultRowHeight="21"/>` +
        colsXml +
        `<sheetData>${rowXmlList.join("")}</sheetData>` +
        mergeXml +
        `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>` +
        `<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>` +
        `</worksheet>`;
    }

    return { name, setRowHeight, setCell, mergeAndFill, toXml };
  }

  function buildWorkbookBytes(sheets, styles) {
    const contentTypes =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      sheets.map((_, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      ).join("") +
      `</Types>`;

    const rootRels =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`;

    const wbXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>` +
      sheets.map((s, idx) => `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`).join("") +
      `</sheets>` +
      `</workbook>`;

    const wbRels =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      sheets.map((_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
      ).join("") +
      `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      `</Relationships>`;

    const files = [
      { name: "[Content_Types].xml", data: encodeUtf8(contentTypes) },
      { name: "_rels/.rels", data: encodeUtf8(rootRels) },
      { name: "xl/workbook.xml", data: encodeUtf8(wbXml) },
      { name: "xl/_rels/workbook.xml.rels", data: encodeUtf8(wbRels) },
      { name: "xl/styles.xml", data: encodeUtf8(styles.toXml()) }
    ];
    sheets.forEach((s, idx) => {
      files.push({ name: `xl/worksheets/sheet${idx + 1}.xml`, data: encodeUtf8(s.toXml()) });
    });

    return buildZipStore(files);
  }

  /**
   * Build the formatted multi-sheet Excel (.xlsx) Blob for 杨铭宇黄焖鸡西南店 月度收支表
   */
  function buildAccountingReportXlsx(payload) {
    const {
      reportTitle,
      monthLabel,
      exportedAt,
      refRate,
      posOrderCount,
      posFetchError,
      sortedIncomeDays,
      formattedExpLines,
      incSum,
      expSum,
      netBalanceRub
    } = payload;

    const styles = createStyleRegistry();
    const round2 = (n) => Number(Number(n || 0).toFixed(2));
    const nz = (n) => (Math.abs(Number(n || 0)) >= 0.005 ? round2(n) : "");

    // =========================================================================
    // Sheet 1: 月度收支总表（收入在左 A:H，间隔列 I，支出在右 J:T）
    // =========================================================================
    const s1 = createSheetBuilder("月度收支总表", styles, {
      tabSelected: true,
      freezeRow: 8,
      colWidths: [
        13,   // A: 日期
        13,   // B: 微信
        13,   // C: 支付宝
        13.5, // D: 卢布刷卡
        13.5, // E: 卢布现金
        13.5, // F: 卢布转账
        15,   // G: 日收入合计
        16,   // H: 会员卡余额(参考)
        3.2,  // I: 左右视觉分隔列
        12.5, // J: 支出日期
        12.5, // K: 支出科目
        24,   // L: 品名/事由
        8.5,  // M: 数量
        7.5,  // N: 单位
        10.5, // O: 经手人
        13.5, // P: 公账(₽)
        13.5, // Q: 卢布现金(₽)
        13,   // R: 人民币(¥)
        14.5, // S: 折合卢布(₽)
        26    // T: 原渠道/备注
      ]
    });

    // Row 1: 主标题横幅
    s1.setRowHeight(1, 38);
    s1.mergeAndFill(1, 1, 1, 20, reportTitle, "banner");

    // Row 2: 统计元信息栏
    s1.setRowHeight(2, 23);
    const metaText = [
      `统计周期：${monthLabel}`,
      `导出时间：${exportedAt}`,
      `参考汇率：1 ¥ = ${refRate} ₽`,
      posFetchError ? "提示：POS订单拉取异常，收入仅含手工记账" : `已含POS订单：${posOrderCount} 笔`
    ].join("   |   ");
    s1.mergeAndFill(2, 1, 2, 20, metaText, "subtitle");

    // Row 3: 留白
    s1.setRowHeight(3, 8);

    // 计算汇总行位置（供 KPI 卡片与跨表公式直接引用）
    const dataStartRow = 9;
    const incDataCount = Math.max(1, sortedIncomeDays.length);
    const incTotalRow = dataStartRow + incDataCount;
    const expDataCount = Math.max(1, formattedExpLines.length);
    const expTotalRow = dataStartRow + expDataCount;

    // Row 4-5: 四张 KPI 汇总卡片（左2张对齐收入区 A:H，右2张对齐支出区 J:T）
    s1.setRowHeight(4, 20);
    s1.setRowHeight(5, 30);

    s1.mergeAndFill(4, 1, 4, 4, "本月实收总收入 (₽)", "kpiIncLabel");
    s1.mergeAndFill(5, 1, 5, 4, round2(incSum.cashInTotal), "kpiIncVal", {
      type: "n",
      formula: `G${incTotalRow}`
    });

    s1.mergeAndFill(4, 5, 4, 8, "会员卡余额核销 (参考₽)", "kpiMemLabel");
    s1.mergeAndFill(5, 5, 5, 8, round2(incSum.member), "kpiMemVal", {
      type: "n",
      formula: `H${incTotalRow}`
    });

    s1.mergeAndFill(4, 10, 4, 14, "本月总支出 (折合₽)", "kpiExpLabel");
    s1.mergeAndFill(5, 10, 5, 14, round2(expSum.totalRub), "kpiExpVal", {
      type: "n",
      formula: `S${expTotalRow}`
    });

    s1.mergeAndFill(4, 15, 4, 20, `本月净结余 (实收-支出, ₽) · ${netBalanceRub >= 0 ? "盈利" : "亏损"}`, "kpiNetLabel");
    s1.mergeAndFill(5, 15, 5, 20, round2(netBalanceRub), netBalanceRub >= 0 ? "kpiNetValPos" : "kpiNetValNeg", {
      type: "n",
      formula: `A5-J5`
    });

    // Row 6: 留白
    s1.setRowHeight(6, 10);

    // Row 7: 左右两大块分区标题
    s1.setRowHeight(7, 27);
    s1.mergeAndFill(7, 1, 7, 8, "一、收入明细（按日统计 · 实收渠道 + 会员卡参考）", "secInc");
    s1.mergeAndFill(7, 10, 7, 20, "二、支出明细（公账 / 卢布现金 / 人民币）", "secExp");

    // Row 8: 左右列头
    s1.setRowHeight(8, 32);
    const incHeaders = ["日期", "微信 (¥)", "支付宝 (¥)", "卢布刷卡 (₽)", "卢布现金 (₽)", "卢布转账 (₽)", "日收入折合 (₽)", "会员卡余额\n(参考₽)"];
    incHeaders.forEach((h, i) => {
      s1.setCell(8, 1 + i, h, i === 7 ? "thIncMem" : "thInc");
    });

    const expHeaders = ["日期", "支出科目", "品名/事由", "数量", "单位", "经手人", "公账 (₽)", "卢布现金 (₽)", "人民币 (¥)", "折合卢布 (₽)", "原渠道/备注"];
    expHeaders.forEach((h, i) => {
      s1.setCell(8, 10 + i, h, "thExp");
    });

    // 填充左侧收入明细（Row 9 起）
    if (sortedIncomeDays.length) {
      const rateNum = Number(refRate) > 0 ? Number(refRate) : 12;
      sortedIncomeDays.forEach((d, idx) => {
        const r = dataStartRow + idx;
        const alt = idx % 2 === 1;
        const dayTotal = (d.wechat + d.alipay) * rateNum + d.card + d.cash + d.transfer;
        s1.setRowHeight(r, 22);
        s1.setCell(r, 1, d.date, alt ? "incDateAlt" : "incDate");
        s1.setCell(r, 2, nz(d.wechat), alt ? "incNumAlt" : "incNum");
        s1.setCell(r, 3, nz(d.alipay), alt ? "incNumAlt" : "incNum");
        s1.setCell(r, 4, nz(d.card), alt ? "incNumAlt" : "incNum");
        s1.setCell(r, 5, nz(d.cash), alt ? "incNumAlt" : "incNum");
        s1.setCell(r, 6, nz(d.transfer), alt ? "incNumAlt" : "incNum");
        s1.setCell(r, 7, round2(dayTotal), "incRowTotal", {
          type: "n",
          formula: `ROUND((B${r}+C${r})*${rateNum},2)+SUM(D${r}:F${r})`
        });
        s1.setCell(r, 8, nz(d.member), "incMem");
      });
    } else {
      s1.setRowHeight(dataStartRow, 22);
      s1.mergeAndFill(dataStartRow, 1, dataStartRow, 8, "（本周期暂无收入记录）", "incEmpty");
    }

    // 左侧收入月合计行
    s1.setRowHeight(incTotalRow, 25);
    s1.setCell(incTotalRow, 1, "收入月合计", "incTotLabel");
    const incLastDataRow = incTotalRow - 1;
    const incSumVals = [incSum.wechat, incSum.alipay, incSum.card, incSum.cash, incSum.transfer, incSum.cashInTotal, incSum.member];
    ["B", "C", "D", "E", "F", "G", "H"].forEach((colL, i) => {
      const val = round2(incSumVals[i]);
      const st = i === 6 ? "incTotMem" : "incTotNum";
      if (sortedIncomeDays.length) {
        s1.setCell(incTotalRow, 2 + i, val, st, {
          type: "n",
          formula: `SUM(${colL}${dataStartRow}:${colL}${incLastDataRow})`
        });
      } else {
        s1.setCell(incTotalRow, 2 + i, 0, st, { type: "n" });
      }
    });

    // 填充右侧支出明细（Row 9 起）
    if (formattedExpLines.length) {
      formattedExpLines.forEach((item, idx) => {
        const r = dataStartRow + idx;
        const alt = idx % 2 === 1;
        // 若品名或备注较长，适当增高行高
        const maxLen = Math.max(String(item.title || "").length, String(item.remark || "").length);
        if (maxLen > 24) s1.setRowHeight(r, 34);
        else if (!sortedIncomeDays[idx]) s1.setRowHeight(r, 22);

        s1.setCell(r, 10, item.date, alt ? "expCenterAlt" : "expCenter");
        s1.setCell(r, 11, item.category, alt ? "expCatAlt" : "expCat");
        s1.setCell(r, 12, item.title, alt ? "expTextAlt" : "expText");
        const qtyNum = item.qty !== "" && item.qty !== null && item.qty !== undefined && Number.isFinite(Number(item.qty))
          ? Number(item.qty)
          : "";
        s1.setCell(r, 13, qtyNum, alt ? "expQtyAlt" : "expQty", { type: qtyNum === "" ? "blank" : "n" });
        s1.setCell(r, 14, item.unit, alt ? "expCenterAlt" : "expCenter");
        s1.setCell(r, 15, item.handler, alt ? "expCenterAlt" : "expCenter");
        s1.setCell(r, 16, nz(item.pubVal), "expPub");
        s1.setCell(r, 17, nz(item.rubCashVal), "expCash");
        s1.setCell(r, 18, nz(item.cnyVal), "expCny");
        s1.setCell(r, 19, round2(item.amtRub), "expRub", { type: "n" });
        s1.setCell(r, 20, item.remark, alt ? "expNoteAlt" : "expNote");
      });
    } else {
      s1.mergeAndFill(dataStartRow, 10, dataStartRow, 20, "（本周期暂无支出记录）", "expEmpty");
    }

    // 右侧支出月合计行
    s1.setRowHeight(expTotalRow, 25);
    s1.mergeAndFill(expTotalRow, 10, expTotalRow, 11, "支出月合计", "expTotLabel");
    s1.mergeAndFill(expTotalRow, 12, expTotalRow, 15, `共 ${formattedExpLines.length} 笔支出`, "expTotText");
    const expLastDataRow = expTotalRow - 1;
    const expSumVals = [expSum.publicRub, expSum.rubCash, expSum.cnyOrig, expSum.totalRub];
    ["P", "Q", "R", "S"].forEach((colL, i) => {
      const val = round2(expSumVals[i]);
      if (formattedExpLines.length) {
        s1.setCell(expTotalRow, 16 + i, val, "expTotNum", {
          type: "n",
          formula: `SUM(${colL}${dataStartRow}:${colL}${expLastDataRow})`
        });
      } else {
        s1.setCell(expTotalRow, 16 + i, 0, "expTotNum", { type: "n" });
      }
    });
    s1.setCell(expTotalRow, 20, "", "expTotText", { type: "blank" });

    // =========================================================================
    // Sheet 2: 分类汇总表（支出科目汇总 + 收入渠道构成，跨表联动公式）
    // =========================================================================
    const s2 = createSheetBuilder("分类汇总表", styles, {
      tabSelected: false,
      freezeRow: 5,
      colWidths: [18, 10, 14.5, 14.5, 14, 15.5, 14, 16]
    });

    s2.setRowHeight(1, 36);
    s2.mergeAndFill(1, 1, 1, 8, `${reportTitle} · 分类汇总`, "banner");

    s2.setRowHeight(2, 22);
    s2.mergeAndFill(2, 1, 2, 8, metaText, "subtitle");

    s2.setRowHeight(3, 10);

    // 表一：按支出科目汇总
    s2.setRowHeight(4, 27);
    s2.mergeAndFill(4, 1, 4, 8, "一、支出科目分类汇总", "secExp");

    s2.setRowHeight(5, 25);
    ["支出科目", "笔数", "公账 (₽)", "卢布现金 (₽)", "人民币 (¥)", "折合卢布 (₽)", "占总支出比", "占实收营收比"].forEach((h, i) => {
      s2.setCell(5, 1 + i, h, "thExp");
    });

    const catMap = new Map();
    formattedExpLines.forEach(item => {
      const k = item.category || "未分类";
      if (!catMap.has(k)) {
        catMap.set(k, { category: k, count: 0, pub: 0, cash: 0, cny: 0, rub: 0 });
      }
      const g = catMap.get(k);
      g.count += 1;
      g.pub += Number(item.pubVal || 0);
      g.cash += Number(item.rubCashVal || 0);
      g.cny += Number(item.cnyVal || 0);
      g.rub += Number(item.amtRub || 0);
    });
    const catList = Array.from(catMap.values()).sort((a, b) => b.rub - a.rub);

    const catStartRow = 6;
    const catTotRow = catStartRow + Math.max(1, catList.length);
    const incRef = `'月度收支总表'!G${incTotalRow}`;

    if (catList.length) {
      catList.forEach((g, idx) => {
        const r = catStartRow + idx;
        const alt = idx % 2 === 1;
        s2.setRowHeight(r, 22);
        s2.setCell(r, 1, g.category, alt ? "expCatAlt" : "expCat");
        s2.setCell(r, 2, g.count, alt ? "expQtyAlt" : "expQty", { type: "n" });
        s2.setCell(r, 3, nz(g.pub), "expPub");
        s2.setCell(r, 4, nz(g.cash), "expCash");
        s2.setCell(r, 5, nz(g.cny), "expCny");
        s2.setCell(r, 6, round2(g.rub), "expRub", { type: "n" });
        const expShare = expSum.totalRub > 0 ? g.rub / expSum.totalRub : 0;
        const revShare = incSum.cashInTotal > 0 ? g.rub / incSum.cashInTotal : 0;
        s2.setCell(r, 7, expShare, alt ? "expPctAlt" : "expPct", {
          type: "n",
          formula: `IF(F${catTotRow}>0,F${r}/F${catTotRow},0)`
        });
        s2.setCell(r, 8, revShare, alt ? "expPctAlt" : "expPct", {
          type: "n",
          formula: `IF(${incRef}>0,F${r}/${incRef},0)`
        });
      });
    } else {
      s2.setRowHeight(catStartRow, 22);
      s2.mergeAndFill(catStartRow, 1, catStartRow, 8, "（本周期暂无支出记录）", "expEmpty");
    }

    s2.setRowHeight(catTotRow, 25);
    s2.setCell(catTotRow, 1, "支出合计", "expTotLabel");
    if (catList.length) {
      const lastCatRow = catTotRow - 1;
      s2.setCell(catTotRow, 2, formattedExpLines.length, "expTotQty", { type: "n", formula: `SUM(B${catStartRow}:B${lastCatRow})` });
      s2.setCell(catTotRow, 3, round2(expSum.publicRub), "expTotNum", { type: "n", formula: `SUM(C${catStartRow}:C${lastCatRow})` });
      s2.setCell(catTotRow, 4, round2(expSum.rubCash), "expTotNum", { type: "n", formula: `SUM(D${catStartRow}:D${lastCatRow})` });
      s2.setCell(catTotRow, 5, round2(expSum.cnyOrig), "expTotNum", { type: "n", formula: `SUM(E${catStartRow}:E${lastCatRow})` });
      s2.setCell(catTotRow, 6, round2(expSum.totalRub), "expTotNum", { type: "n", formula: `SUM(F${catStartRow}:F${lastCatRow})` });
      s2.setCell(catTotRow, 7, expSum.totalRub > 0 ? 1 : 0, "expTotPct", { type: "n", formula: `IF(F${catTotRow}>0,1,0)` });
      const totRevShare = incSum.cashInTotal > 0 ? expSum.totalRub / incSum.cashInTotal : 0;
      s2.setCell(catTotRow, 8, totRevShare, "expTotPct", { type: "n", formula: `IF(${incRef}>0,F${catTotRow}/${incRef},0)` });
    } else {
      for (let c = 2; c <= 6; c++) s2.setCell(catTotRow, c, 0, c === 2 ? "expTotQty" : "expTotNum", { type: "n" });
      s2.setCell(catTotRow, 7, 0, "expTotPct", { type: "n" });
      s2.setCell(catTotRow, 8, 0, "expTotPct", { type: "n" });
    }

    // 表二：收入渠道构成汇总（跨表引用 Sheet 1）
    const incSecRow = catTotRow + 2;
    s2.setRowHeight(incSecRow, 27);
    s2.mergeAndFill(incSecRow, 1, incSecRow, 8, "二、收入渠道构成汇总（跨表联动）", "secInc");

    const incThRow = incSecRow + 1;
    s2.setRowHeight(incThRow, 25);
    s2.setCell(incThRow, 1, "收款渠道", "thInc");
    s2.mergeAndFill(incThRow, 2, incThRow, 3, "金额 (₽)", "thInc");
    s2.setCell(incThRow, 4, "占实收比例", "thInc");
    s2.setCell(incThRow, 5, "计入现金流", "thInc");
    s2.mergeAndFill(incThRow, 6, incThRow, 8, "说明", "thInc");

    const rateNumS2 = Number(refRate) > 0 ? Number(refRate) : 12;
    const channels = [
      { label: "微信 (折合₽)", col: "B", val: incSum.wechat * rateNumS2, isCny: true, origCny: incSum.wechat, inCash: "是", note: `RMB原币 ¥${round2(incSum.wechat)} × ${rateNumS2}（POS微信 + 手工微信）` },
      { label: "支付宝 (折合₽)", col: "C", val: incSum.alipay * rateNumS2, isCny: true, origCny: incSum.alipay, inCash: "是", note: `RMB原币 ¥${round2(incSum.alipay)} × ${rateNumS2}（POS支付宝 + 手工支付宝）` },
      { label: "卢布刷卡", col: "D", val: incSum.card, isCny: false, inCash: "是", note: "银行卡 / POS 刷卡收款" },
      { label: "卢布现金", col: "E", val: incSum.cash, isCny: false, inCash: "是", note: "门店卢布现金实收" },
      { label: "卢布转账", col: "F", val: incSum.transfer, isCny: false, inCash: "是", note: "СБП / 银行卡转账等收款" }
    ];

    const chStartRow = incThRow + 1;
    const chTotRow = chStartRow + channels.length;

    channels.forEach((ch, idx) => {
      const r = chStartRow + idx;
      const alt = idx % 2 === 1;
      s2.setRowHeight(r, 22);
      s2.setCell(r, 1, ch.label, alt ? "incDateAlt" : "incDate");
      s2.mergeAndFill(r, 2, r, 3, round2(ch.val), alt ? "incNumAlt" : "incNum", {
        type: "n",
        formula: ch.isCny
          ? `ROUND('月度收支总表'!${ch.col}${incTotalRow}*${rateNumS2},2)`
          : `'月度收支总表'!${ch.col}${incTotalRow}`
      });
      const share = incSum.cashInTotal > 0 ? ch.val / incSum.cashInTotal : 0;
      s2.setCell(r, 4, share, alt ? "incPctAlt" : "incPct", {
        type: "n",
        formula: `IF(B${chTotRow}>0,B${r}/B${chTotRow},0)`
      });
      s2.setCell(r, 5, ch.inCash, alt ? "incDateAlt" : "incDate");
      s2.mergeAndFill(r, 6, r, 8, ch.note, alt ? "incTextAlt" : "incText");
    });

    // 实收总收入合计行
    s2.setRowHeight(chTotRow, 25);
    s2.setCell(chTotRow, 1, "实收总收入合计", "incTotLabel");
    s2.mergeAndFill(chTotRow, 2, chTotRow, 3, round2(incSum.cashInTotal), "incTotNum", {
      type: "n",
      formula: `SUM(B${chStartRow}:B${chTotRow - 1})`
    });
    s2.setCell(chTotRow, 4, incSum.cashInTotal > 0 ? 1 : 0, "incTotPct", {
      type: "n",
      formula: `IF(B${chTotRow}>0,1,0)`
    });
    s2.setCell(chTotRow, 5, "—", "incTotLabel");
    s2.mergeAndFill(chTotRow, 6, chTotRow, 8, "上述 5 项实收渠道合计（不含会员卡核销）", "incTotLabel");

    // 会员卡余额参考行
    const memRow = chTotRow + 1;
    s2.setRowHeight(memRow, 22);
    s2.setCell(memRow, 1, "会员卡余额核销", "incMemLabel");
    s2.mergeAndFill(memRow, 2, memRow, 3, round2(incSum.member), "incMem", {
      type: "n",
      formula: `'月度收支总表'!H${incTotalRow}`
    });
    s2.setCell(memRow, 4, "参考项", "incMemLabel");
    s2.setCell(memRow, 5, "否", "incMemLabel");
    s2.mergeAndFill(memRow, 6, memRow, 8, "充值时已计入实收，消费扣余额不重复计入现金流", "incText");

    const bytes = buildWorkbookBytes([s1, s2], styles);
    return new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
  }

  global.AdminXlsxExporter = {
    buildAccountingReportXlsx,
    _internal: { crc32, buildZipStore, colToLetter }
  };
})(window);
