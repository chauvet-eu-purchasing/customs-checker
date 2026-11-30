/* Customs checker core – JavaScript port of customs_workbook.py (same checks, same workbook layout). */
(function (root) {
  "use strict";
  const TOL_MONEY = 0.01, TOL_WEIGHT = 0.01;

  // ------------------------------------------------------------ helpers
  const isNil = (v) => v === null || v === undefined;
  function num(v) {
    if (isNil(v) || v === "") return null;
    if (typeof v === "number") return isFinite(v) ? v : null;
    let s = String(v).trim().replace(/[\s\u00a0]/g, "");
    s = s.replace(/[^\d,.\-]/g, "");
    if (!s) return null;
    if (s.includes(",") && s.includes(".")) {
      s = s.lastIndexOf(".") > s.lastIndexOf(",") ? s.replace(/,/g, "") : s.replace(/\./g, "").replace(",", ".");
    } else if (s.includes(",")) {
      const last = s.split(",").pop();
      s = last.length !== 3 ? s.replace(",", ".") : s.replace(/,/g, "");
    }
    const n = parseFloat(s);
    return isNaN(n) ? null : n;
  }
  function txt(v) { if (isNil(v)) return null; const s = String(v).trim(); return s || null; }
  function hs(v) { const s = isNil(v) ? "" : String(v).replace(/\D/g, ""); return s || null; }
  function key(item) { return item ? item.replace(/\s+/g, "").toUpperCase() : null; }
  const round = (x, d) => { const f = Math.pow(10, d); return Math.round((x + Number.EPSILON) * f) / f; };
  const sum = (a) => a.reduce((s, x) => s + x, 0);
  function g(x) { // python {:g}
    if (isNil(x)) return "None";
    if (Number.isInteger(x)) return String(x);
    return String(Number(x.toPrecision(6)));
  }
  function f2(x) { return x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

  const UN_RE = /\s*-?\s*\b(UN\s?\d{4})\b\s*$/i;
  const PCS_RE = /\s*\(\s*(\d+)\s*pcs?[^)]*\)/i;
  function cleanItem(raw, un, qty) {
    let item = txt(raw);
    if (!item) return [null, un, qty];
    let m = item.match(PCS_RE);
    if (m) { qty = !isNil(qty) ? qty : parseFloat(m[1]); item = item.replace(new RegExp(PCS_RE.source, "gi"), "").trim(); }
    m = item.match(UN_RE);
    if (m) { un = un || m[1].replace(/ /g, "").toUpperCase(); item = item.replace(UN_RE, "").replace(/^[\s-]+|[\s-]+$/g, ""); }
    return [item, un, qty];
  }
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  function pdate(v) {
    const s = txt(v);
    if (!s) return null;
    let m;
    const mk = (y, mo, d) => { const dt = new Date(Date.UTC(+y, +mo - 1, +d)); return isNaN(dt) ? null : dt; };
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return mk(m[1], m[2], m[3]);
    if ((m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/))) return mk(m[3], m[2], m[1]);
    if ((m = s.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4})$/)) && MON[m[1].toLowerCase()]) return mk(m[3], MON[m[1].toLowerCase()], m[2]);
    return s;
  }
  function ptype(v) {
    const s = (txt(v) || "").toLowerCase();
    if (!s) return null;
    if (s.startsWith("pal") || s.startsWith("skid")) return "Pallet";
    if (["cart", "box", "doos", "colli", "crate", "case", "karton"].some((p) => s.startsWith(p))) return "Carton";
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  // ------------------------------------------------------------ normalise
  function normInvoice(inv, src) {
    const lines = [];
    for (const l of inv.lines || []) {
      const [item] = cleanItem(l.item_number);
      if (!item) continue;
      const line = {
        item, key: key(item), desc: txt(l.description), hs: hs(l.hs_code), coo: txt(l.country_of_origin),
        ord: num(l.qty_ordered), shp: num(l.qty_shipped), bo: num(l.qty_backorder), price: num(l.unit_price),
        disc: num(l.discount_percent), uom: txt(l.uom), ext: num(l.extended), gw: num(l.gross_weight_per_unit_kg),
      };
      if (isNil(line.shp)) line.shp = line.ord;
      lines.push(line);
    }
    const charges = inv.other_charges || [];
    const other = sum(charges.map((c) => num(c.amount) || 0));
    return {
      nr: txt(inv.invoice_number), date: pdate(inv.invoice_date), order: txt(inv.order_number), odate: pdate(inv.order_date),
      cust: txt(inv.customer_number), sales: txt(inv.salesperson), po: txt(inv.po_number), via: txt(inv.ship_via),
      terms: txt(inv.terms), due: pdate(inv.due_date), currency: txt(inv.currency) || null, ship_to: txt(inv.ship_to),
      lines, other: round(other, 2), other_desc: charges.map((c) => txt(c.description) || "").join(", "),
      hdisc: num(inv.header_discount_amount) || 0, subtotal: num(inv.subtotal), vat: num(inv.total_vat), source: src,
      transfer: !!inv.is_transfer_document,
    };
  }
  function normList(pl, src) {
    const ref = txt(pl.shipment_ref) || txt(pl.shipment_ref_from_filename);
    const packages = [];
    for (const p of pl.packages || []) {
      const items = [];
      for (const it of p.items || []) {
        const [item, un, qty] = cleanItem(it.item_number, txt(it.un_code), num(it.quantity));
        items.push({ item, key: key(item), qty, un, hs: hs(it.hs_code), gw: num(it.gross_weight_per_unit_kg), tg: num(it.total_gross_weight_kg) });
      }
      for (const it of items) {
        if (isNil(it.tg) && !isNil(it.gw) && !isNil(it.qty)) it.tg = round(it.gw * it.qty, 4);
        if (isNil(it.gw) && !isNil(it.tg) && it.qty) it.gw = round(it.tg / it.qty, 4);
      }
      packages.push({
        type: ptype(p.package_type), nr: isNil(p.package_number) ? null : p.package_number,
        L: num(p.length_cm), W: num(p.width_cm), H: num(p.height_cm), gw: num(p.gross_weight_kg),
        placeholder: !!p.is_placeholder || (items.length > 0 && items.every((i) => !i.item)), items,
      });
    }
    const flags = { no_hs: pl.has_hs_column === false, no_dims: pl.has_dimensions === false, tare: pl.package_weight_includes_pallets === true };
    for (const p of packages) Object.assign(p, flags);
    return Object.assign({ ref, packages, total: num(pl.total_gross_weight_kg), source: src, ref_from_filename: !txt(pl.shipment_ref) && !!ref }, flags);
  }

  // ------------------------------------------------------------ model
  function buildModel(extracted) {
    const issues = [], invoices = [], lists = [], others = [];
    const seen = {};
    for (const d of extracted) {
      const src = d.source_file || "";
      if (d.doc_type === "invoice" && d.invoice) {
        const inv = normInvoice(d.invoice, src);
        if (inv.nr in seen) { issues.push({ level: "File", invoice: inv.nr, text: `Invoice ${inv.nr} found twice (${seen[inv.nr]} and ${src}); second copy ignored` }); continue; }
        seen[inv.nr] = src; invoices.push(inv);
      } else if (d.doc_type === "packing_list" && d.packing_list) {
        lists.push(normList(d.packing_list, src));
      } else others.push({ source: src, summary: d.summary || "" });
    }
    const real = [], detailLists = [];
    for (const pl of lists) {
      if (pl.packages.some((p) => p.type || !isNil(p.nr))) { for (const p of pl.packages) { p.ref = pl.ref; real.push(p); } }
      else detailLists.push(pl);
    }
    const ids = real.map((p) => `${p.type || "Package"} ${!isNil(p.nr) ? p.nr : "?"}`);
    const clash = new Set(ids).size < ids.length;
    real.forEach((p, i) => { p.id = clash && p.ref ? `${p.ref} / ${ids[i]}` : ids[i]; p.detail = []; });

    let openPh = real.filter((p) => p.placeholder);
    const unassigned = [];
    for (const dl of detailLists) {
      const items = dl.packages.flatMap((p) => p.items).filter((i) => i.item);
      const total = !isNil(dl.total) ? dl.total : round(sum(items.map((i) => i.tg || 0)), 3);
      const match = openPh.filter((p) => (!isNil(p.gw) && Math.abs(p.gw - total) < TOL_WEIGHT) ||
        p.items.some((i) => !i.item && !isNil(i.tg) && Math.abs(i.tg - total) < TOL_WEIGHT));
      let target = null;
      if (match.length) target = match[0];
      else if (openPh.length === 1) {
        target = openPh[0];
        issues.push({ level: "Package", package: target.id, text: `Detail list '${dl.source}' linked to ${target.id} by elimination; weights differ (${total} vs ${target.gw} kg)` });
      }
      if (target) { openPh = openPh.filter((p) => p !== target); target.detail.push(...items); }
      else { unassigned.push(...items); issues.push({ level: "Package", package: "Unassigned", text: `Detail list '${dl.source}' could not be linked to a pallet or carton` }); }
    }
    for (const p of openPh) issues.push({ level: "Package", package: p.id, text: "Package refers to another list (e.g. 'PARTS') but no matching detail list was found" });

    const pool = {};
    for (const inv of invoices) for (const l of inv.lines) (pool[l.key] = pool[l.key] || []).push({ inv, line: l, left: l.shp || 0 });

    function allocate(k, q) {
      const c = pool[k];
      if (!c) return [[null, q, false]];
      const multi = c.length > 1;
      q = q || 0;
      let one = c.find((x) => Math.abs(x.left - q) < 1e-9 && q > 0) || c.find((x) => x.left >= q && q > 0) || null;
      if (one || q <= 0) {
        one = one || c.find((x) => x.left > 0) || c[0];
        one.left -= q;
        return [[one, q, multi]];
      }
      const parts = []; let rest = q;
      for (const x of c) {
        if (rest <= 0) break;
        if (x.left > 0) { const take = Math.min(x.left, rest); x.left -= take; rest -= take; parts.push([x, take, multi]); }
      }
      if (rest > 0) {
        let x;
        if (parts.length) { const last = parts[parts.length - 1]; x = last[0]; parts[parts.length - 1] = [x, last[1] + rest, multi]; }
        else { x = c[c.length - 1]; parts.push([x, rest, multi]); }
        x.left -= rest;
      }
      return parts;
    }

    const rows = [];
    function addRow(it, pkg) {
      const parts = allocate(it.key, it.qty);
      for (const [m, q, multi] of parts) {
        const inv = m ? m.inv : null, l = m ? m.line : {};
        const share = parts.length > 1 && it.qty ? q / it.qty : 1;
        const tg = !isNil(it.tg) ? round(it.tg * share, 4) : null;
        let disc = 0;
        if (l.disc) disc = l.disc / 100;
        else if (inv && inv.hdisc) { const base = sum(inv.lines.map((x) => x.ext || 0)); disc = base ? inv.hdisc / base : 0; }
        const gross = !isNil(q) && !isNil(l.price) ? round(q * l.price, 2) : null;
        rows.push({
          item: it.item, key: it.key, pkg: pkg ? pkg.id : "Unassigned", desc: isNil(l.desc) ? null : l.desc,
          hs_inv: isNil(l.hs) ? null : l.hs, hs_pack: it.hs, un: it.un, coo: isNil(l.coo) ? null : l.coo, gw: it.gw, tg,
          pgw: pkg ? pkg.gw : null, L: pkg ? pkg.L : null, W: pkg ? pkg.W : null, H: pkg ? pkg.H : null,
          price: isNil(l.price) ? null : l.price, currency: inv ? inv.currency : null, disc: inv ? disc : null, gross, qty: q,
          inv: inv ? inv.nr : null, multi, split: parts.length > 1, ref: pkg ? pkg.ref : null,
          no_hs: !!(pkg && pkg.no_hs), no_dims: !!(pkg && pkg.no_dims),
        });
      }
    }
    for (const p of real) { for (const it of p.items) if (it.item) addRow(it, p); for (const it of p.detail) addRow(it, p); }
    for (const it of unassigned) addRow(it, null);

    const order = [];
    for (const r of rows) if (!order.includes(r.key)) order.push(r.key);
    for (const inv of invoices) for (const l of inv.lines) if (!order.includes(l.key)) order.push(l.key);
    const verif = [];
    for (const k of order) {
      const ls = []; for (const inv of invoices) for (const l of inv.lines) if (l.key === k) ls.push([inv, l]);
      const rs = rows.filter((r) => r.key === k);
      const item = rs.length ? rs[0].item : ls[0][1].item;
      const shp = sum(ls.map(([, l]) => l.shp || 0)), packed = sum(rs.map((r) => r.qty || 0));
      const gwi = [...new Set(ls.map(([, l]) => l.gw).filter((x) => !isNil(x)))];
      const gwp = [...new Set(rs.map((r) => r.gw).filter((x) => !isNil(x)))];
      const rsHs = rs.filter((r) => !r.no_hs);
      const setEq = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
      const v = {
        item, key: k, invoices: ls.map(([inv]) => inv.nr).join(", "), ord: sum(ls.map(([, l]) => l.ord || 0)), shp,
        bo: sum(ls.map(([, l]) => l.bo || 0)), packed,
        hs_match: ls.length && rsHs.length ? setEq(new Set(ls.map(([, l]) => l.hs)), new Set(rsHs.map((r) => r.hs_pack))) : null,
        gwi: gwi.length === 1 ? gwi[0] : null, gwp: gwp.length === 1 ? gwp[0] : null,
        ext: round(sum(ls.map(([, l]) => l.ext || 0)), 2), in_inv: ls.length > 0, in_pack: rs.length > 0,
        inv_has_gw: ls.some(([inv]) => inv.lines.some((x) => !isNil(x.gw))),
      };
      verif.push(v);
      if (!ls.length) issues.push({ level: "Item", item, text: "Packed but not found on any invoice" });
      else if (!rs.length) issues.push({ level: "Item", item, invoice: v.invoices, text: "On invoice but not on any packing list" });
      else if (Math.abs(packed - shp) > 1e-9) issues.push({ level: "Item", item, invoice: v.invoices, text: `Quantity mismatch: invoice ${g(shp)}, packing list ${g(packed)}` });
    }
    for (const inv of invoices) {
      const s = sum(inv.lines.map((l) => l.ext || 0)) + inv.other - inv.hdisc;
      if (!isNil(inv.subtotal) && Math.abs(s - inv.subtotal) > TOL_MONEY)
        issues.push({ level: "Invoice", invoice: inv.nr, text: `Lines + charges − discount = ${f2(s)} but Subtotal = ${f2(inv.subtotal)}` });
      for (const l of inv.lines)
        if (!isNil(l.shp) && !isNil(l.price) && !isNil(l.ext) && Math.abs(l.shp * l.price - l.ext) > TOL_MONEY)
          issues.push({ level: "Invoice", invoice: inv.nr, item: l.item, text: `Extended ${f2(l.ext)} ≠ Qty Shp. × Unit Price (${f2(l.shp * l.price)})` });
    }
    for (const p of real) {
      const items = p.items.filter((i) => i.item).concat(p.detail);
      const s = sum(items.map((i) => i.tg || 0));
      if (!isNil(p.gw) && items.length && Math.abs(p.gw - s) > TOL_WEIGHT && !p.tare)
        issues.push({ level: "Package", package: p.id, text: `Package weight ${g(p.gw)} kg ≠ sum of item weights ${g(round(s, 6))} kg` });
    }
    const refs = [];
    const sorted = lists.filter((l) => !detailLists.includes(l)).concat(lists.filter((l) => detailLists.includes(l)));
    for (const pl of sorted) if (pl.ref && !refs.includes(pl.ref)) refs.push(pl.ref);
    return { rows, invoices, packages: real, verif, issues, refs, others, lists };
  }

  // ------------------------------------------------------------ workbook
  const FONT = "Arial";
  const argb = (h) => "FF" + h;
  const argbFill = (h) => "00" + h;
  const FILL = { inv: "1F4E79", pak: "375623", calc: "7F6000", key: "000000", both: "5B2C6F" };
  const solid = (h) => ({ type: "pattern", pattern: "solid", fgColor: { argb: argbFill(h) } });
  const YEL = solid("FFFF00");
  const THIN = { style: "thin", color: { argb: argb("BFBFBF") } };
  const BORDER = { left: THIN, right: THIN, top: THIN, bottom: THIN };
  const HDR = { name: FONT, bold: true, color: { argb: argb("FFFFFF") }, size: 10 };
  const BODY = { name: FONT, size: 10 };
  const BOLD = { name: FONT, size: 10, bold: true };
  const ITAL = { name: FONT, size: 9, italic: true };
  const WRAP = { wrapText: true, vertical: "middle", horizontal: "center" };
  const GL = (n) => { let s = ""; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const F = (s) => ({ formula: s.replace(/^=/, "") });

  function header(ws, cols, h) {
    cols.forEach(([t, src, w], i) => {
      const cell = ws.getCell(1, i + 1);
      cell.value = t; cell.font = HDR; cell.fill = solid(FILL[src]); cell.border = BORDER; cell.alignment = WRAP;
      ws.getColumn(i + 1).width = w === 9 ? 9.0001 : w; // ExcelJS drops a width of exactly 9 (its default)
    });
    ws.getRow(1).height = h;
  }
  function put(ws, r, c, v, fmt, font, yellowIfEmpty, yellowLog) {
    const cell = ws.getCell(r, c);
    if (typeof v === "string" && v.startsWith("=")) cell.value = F(v);
    else cell.value = isNil(v) || v === "" ? null : v;
    cell.font = font || BODY; cell.border = BORDER;
    if (fmt) cell.numFmt = fmt;
    if ((yellowIfEmpty === undefined || yellowIfEmpty) && (isNil(v) || v === "")) { cell.fill = YEL; if (yellowLog) yellowLog(r, c); }
    return cell;
  }

  const OVERVIEW_COLS = [
    ["Item Number", "key", 20], ["Package ID", "pak", 10], ["Description", "inv", 30], ["HS Code", "both", 13],
    ["UN Code", "pak", 9], ["Country of Origin", "inv", 10], ["Quantity in Package", "pak", 9],
    ["Gross Weight per Unit (kg)", "pak", 11], ["Total Gross Weight Item in Package (kg)", "pak", 13],
    ["Package Gross Weight (kg)", "pak", 11], ["Length (cm)", "pak", 8], ["Width (cm)", "pak", 8],
    ["Height (cm)", "pak", 8], ["Unit Price", "inv", 10], ["Currency", "inv", 8], ["Discount %", "inv", 9],
    ["Gross Value in Package", "calc", 12], ["Discount Amount", "calc", 11], ["Net Value in Package", "calc", 12],
    ["Invoice Number", "inv", 12]];
  const FIELD_META = {
    "Item Number": ["Key", "Item Number / Item / product", "Key", "Unique ID used to link invoice and packing list"],
    "Package ID": ["Packing list", "Pallet x of y / Carton", "Package", "Lines of a separate parts/detail list are placed on the pallet that refers to it"],
    "Description": ["Invoice", "Description", "Invoice line", ""],
    "HS Code": ["Both", "HS Code", "Item", "Invoice code (packing list code if the invoice has none); yellow when missing or when invoice and packing list differ"],
    "UN Code": ["Packing list", "UN code", "Item per package", "Empty is normal for non-dangerous goods; never highlighted"],
    "Country of Origin": ["Invoice", "Country / Country of origin", "Invoice line", ""],
    "Quantity in Package": ["Packing list", "Quantity / Qty / Pcs", "Item per package", "Number of pieces of this item in this package; checked against Qty Shp. on 'Verification'"],
    "Gross Weight per Unit (kg)": ["Packing list", "Gross weight", "Item per package", "Compared with the invoice on 'Verification' when the invoice shows it"],
    "Total Gross Weight Item in Package (kg)": ["Packing list", "Tot Gross / tot weight", "Item per package", ""],
    "Package Gross Weight (kg)": ["Packing list", "Weight (kg) / Total gross weight", "Package", "Repeated per line; do not add up"],
    "Length (cm)": ["Packing list", "Dimensions (cm)", "Package", ""],
    "Width (cm)": ["Packing list", "Dimensions (cm)", "Package", ""],
    "Height (cm)": ["Packing list", "Dimensions (cm)", "Package", ""],
    "Unit Price": ["Invoice", "Unit Price", "Invoice line", ""],
    "Currency": ["Invoice", "Currency", "Invoice", ""],
    "Discount %": ["Invoice", "Disc. % / Less sales discount", "Invoice line", "Line discount; a total-level discount is spread pro rata over the lines (assumption)"],
    "Gross Value in Package": ["Calculated", "—", "Item per package", "Quantity in package × unit price"],
    "Discount Amount": ["Calculated", "—", "Item per package", "Gross value × discount %"],
    "Net Value in Package": ["Calculated", "—", "Item per package", "Gross value − discount"],
    "Invoice Number": ["Invoice", "Invoice Number", "Invoice", "When an item is on several invoices, linked by matching quantity (see cell comment)"],
  };

  function writeWorkbook(ExcelJS, model, opts) {
    opts = opts || {};
    const { rows, packages, verif } = model;
    const invoices = model.invoices.slice().sort((a, b) => (a.nr || "").localeCompare(b.nr || ""));
    const wb = new ExcelJS.Workbook();
    wb.calcProperties.fullCalcOnLoad = true;
    // company logo: floats to the right of each table, so no cell, row or formula moves
    const logoId = opts.logo ? wb.addImage({ base64: opts.logo, extension: "png" }) : null;
    const addLogo = (sheet, ncols) => { if (logoId !== null) sheet.addImage(logoId, { tl: { col: ncols + 1, row: 0.15 }, ext: { width: 157, height: 100 } }); };
    const yellow = {}; // sheet -> {row: [cols]}
    const logFor = (name) => (r, c) => { ((yellow[name] = yellow[name] || {})[r] = yellow[name][r] || []).push(c); };
    const markYellow = (ws, name, r, c) => { ws.getCell(r, c).fill = YEL; const l = ((yellow[name] = yellow[name] || {})[r] = yellow[name][r] || []); if (!l.includes(c)) l.push(c); };

    // ---------------- OVERVIEW
    const ws = wb.addWorksheet("OVERVIEW");
    const cols = OVERVIEW_COLS;
    header(ws, cols, 58);
    const C = {}; cols.forEach(([t], i) => (C[t] = GL(i + 1)));
    const CI = {}; cols.forEach(([t], i) => (CI[t] = i + 1));
    let r = 2;
    const ovLog = logFor("OVERVIEW");
    for (const row of rows) {
      const hsOk = !!row.hs_inv && (row.hs_inv === row.hs_pack || (row.no_hs && !row.hs_pack));
      const hsVal = row.hs_inv || row.hs_pack || null;
      const vals = {
        "Item Number": row.item, "Package ID": row.pkg, "Description": row.desc, "HS Code": hsVal, "UN Code": row.un,
        "Country of Origin": row.coo, "Quantity in Package": row.qty, "Gross Weight per Unit (kg)": row.gw,
        "Total Gross Weight Item in Package (kg)": row.tg, "Package Gross Weight (kg)": row.pgw, "Length (cm)": row.L,
        "Width (cm)": row.W, "Height (cm)": row.H, "Unit Price": row.price, "Currency": row.currency, "Discount %": row.disc,
        "Gross Value in Package": row.gross,
        "Discount Amount": `=${C["Gross Value in Package"]}${r}*${C["Discount %"]}${r}`,
        "Net Value in Package": `=${C["Gross Value in Package"]}${r}-${C["Discount Amount"]}${r}`,
        "Invoice Number": row.inv,
      };
      cols.forEach(([t], i) => {
        let fmt = null;
        if (t === "HS Code") fmt = "@";
        else if (t.includes("Weight")) fmt = "#,##0.000";
        else if (t === "Quantity in Package") fmt = "General";
        else if (t === "Discount %") fmt = row.disc && row.disc !== 0 && row.disc !== 1 ? "0.00%" : "0%";
        else if (["Unit Price", "Gross Value in Package", "Discount Amount", "Net Value in Package"].includes(t)) fmt = "#,##0.00";
        const dim = ["Length (cm)", "Width (cm)", "Height (cm)"].includes(t);
        put(ws, r, i + 1, vals[t], fmt, BODY, t !== "UN Code" && !(dim && row.no_dims), ovLog);
      });
      if (!hsOk) markYellow(ws, "OVERVIEW", r, CI["HS Code"]);
      if (row.multi && row.inv) {
        ws.getCell(`${C["Invoice Number"]}${r}`).note = `${row.item} is on more than one invoice. This package line (${g(row.qty)} pcs) was linked to ` +
          `${row.inv} based on the quantity shipped on that invoice.` + (row.split ? " The package line was split over several invoices; weight split pro rata." : "");
      }
      r += 1;
    }
    const last = Math.max(r - 1, 2);
    put(ws, r, 1, "TOTAL", null, BOLD, false);
    for (const t of ["Quantity in Package", "Total Gross Weight Item in Package (kg)", "Gross Value in Package", "Discount Amount", "Net Value in Package"]) {
      const cell = ws.getCell(`${C[t]}${r}`);
      cell.value = F(`SUM(${C[t]}2:${C[t]}${last})`); cell.font = BOLD;
      cell.numFmt = t.includes("Weight") ? "#,##0.000" : t === "Quantity in Package" ? "General" : "#,##0.00";
    }
    const totalRow = r;
    ["Yellow = information missing from the documents, or HS code on invoice and packing list do not match. Empty UN Code is not highlighted (not every item is dangerous goods).",
      "Gross Value in Package = quantity in package × unit price.",
      "Package weight and dimensions are repeated on every line of the same package; do not add them up here — see the 'Packages' sheet for totals.",
      "Gross Value is the value before discount."].forEach((n, k) => { const c = ws.getCell(r + 2 + k, 1); c.value = n; c.font = ITAL; });
    ws.views = [{ state: "frozen", xSplit: 1, ySplit: 1, topLeftCell: "B2" }];
    ws.autoFilter = `A1:${GL(cols.length)}${last}`;
    addLogo(ws, cols.length);
    const S = (t) => `OVERVIEW!$${C[t]}$2:$${C[t]}$${last}`;

    // ---------------- Invoices
    const fs = wb.addWorksheet("Invoices");
    const fcols = [["Invoice Number", "inv", 12], ["Invoice Date", "inv", 11], ["Order No.", "inv", 11], ["Order Date", "inv", 11],
      ["PO Number", "inv", 12], ["Currency", "inv", 8], ["Sum of Item Lines (Extended)", "inv", 12], ["Other Charges (MISC)", "inv", 10],
      ["Subtotal", "inv", 11], ["Total VAT", "inv", 9]];
    header(fs, fcols, 45);
    const fLog = logFor("Invoices");
    invoices.forEach((inv, k) => {
      const i = k + 2;
      const som = round(sum(inv.lines.map((l) => l.ext || 0)), 2);
      const vals = [inv.nr, inv.date, inv.order, inv.odate, inv.po, inv.currency, som, inv.other, inv.subtotal, inv.vat];
      vals.forEach((v, c0) => {
        const c = c0 + 1;
        const fmt = c === 2 || c === 4 ? "DD/MM/YYYY" : [7, 8, 9, 10].includes(c) ? "#,##0.00" : null;
        put(fs, i, c, v, fmt, BODY, !(inv.transfer && [3, 4, 5, 10].includes(c)), fLog);
      });
      if (inv.other) fs.getCell(i, 8).note = `Charge(s) without an item number: ${inv.other_desc}. Not included in 'OVERVIEW'.`;
    });
    const fl = Math.max(1 + invoices.length, 2);
    put(fs, fl + 1, 1, "TOTAL", null, BOLD, false);
    for (const c of [7, 8, 9, 10]) { const cell = fs.getCell(fl + 1, c); cell.value = F(`SUM(${GL(c)}2:${GL(c)}${fl})`); cell.font = BOLD; cell.numFmt = "#,##0.00"; }
    fs.views = [{ state: "frozen", xSplit: 1, ySplit: 1, topLeftCell: "B2" }];
    addLogo(fs, fcols.length);

    // ---------------- Packages
    const ps = wb.addWorksheet("Packages");
    const pcols = [["Shipment Ref (SH)", "pak", 20], ["Package ID", "pak", 10], ["Length (cm)", "pak", 8], ["Width (cm)", "pak", 8],
      ["Height (cm)", "pak", 8], ["Volume (m³)", "calc", 9], ["Gross Weight per Packing List (kg)", "pak", 13],
      ["Sum of Item Weights (kg)", "calc", 12], ["Difference (kg)", "calc", 10], ["Number of Item Lines", "calc", 10]];
    header(ps, pcols, 45);
    const pLog = logFor("Packages");
    packages.forEach((p, k) => {
      const i = k + 2;
      const crit = `${S("Package ID")},B${i}`;
      const vals = [p.ref, p.id, p.L, p.W, p.H, `=IFERROR(C${i}*D${i}*E${i}/1000000,0)`, p.gw,
        `=SUMIFS(${S("Total Gross Weight Item in Package (kg)")},${crit})`, `=G${i}-H${i}`, `=COUNTIFS(${crit})`];
      vals.forEach((v, c0) => { const c = c0 + 1; put(ps, i, c, v, [6, 7, 8, 9].includes(c) ? "0.000" : null, BODY, !(p.no_dims && [3, 4, 5, 6].includes(c)), pLog); });
    });
    const pl = Math.max(1 + packages.length, 2);
    put(ps, pl + 1, 1, "TOTAL", null, BOLD, false);
    for (const c of [6, 7, 8, 9, 10]) { const cell = ps.getCell(pl + 1, c); cell.value = F(`SUM(${GL(c)}2:${GL(c)}${pl})`); cell.font = BOLD; cell.numFmt = c < 10 ? "0.000" : "0"; }
    ps.views = [{ state: "frozen", xSplit: 2, ySplit: 1, topLeftCell: "C2" }];
    addLogo(ps, pcols.length);

    // ---------------- Verification
    const vs = wb.addWorksheet("Verification");
    const hasGwi = verif.some((v) => !isNil(v.gwi) || v.inv_has_gw);
    const GWI = "Gross Weight per Unit – Invoice (kg)", GWP = "Gross Weight per Unit – Packing List (kg)";
    let vcols = [["Item Number", "key", 20], ["Invoice Number(s)", "inv", 20], ["Qty Ordered (invoice)", "inv", 10], ["Qty Shipped (invoice)", "inv", 10],
      ["Qty Packed (packing list)", "pak", 10], ["Difference", "calc", 9], ["Quantity Status", "calc", 12], ["HS Code Match", "calc", 10]];
    if (hasGwi) vcols.push([GWI, "inv", 12]);
    vcols.push([GWP, "pak", 12]);
    if (hasGwi) vcols.push(["Weight Status", "calc", 11]);
    vcols = vcols.concat([["Number of Package Lines", "calc", 10], ["Gross Value (invoice Extended)", "inv", 13], ["Gross Value in 'OVERVIEW'", "calc", 13], ["Value Status", "calc", 11]]);
    header(vs, vcols, 70);
    const V = {}, VN = {}; vcols.forEach(([t], k) => { V[t] = GL(k + 1); VN[t] = k + 1; });
    const vLog = logFor("Verification");
    verif.forEach((v, k) => {
      const i = k + 2;
      const hsTxt = isNil(v.hs_match) ? "-" : v.hs_match ? "Yes" : "NO";
      const q = (t) => `${V[t]}${i}`;
      const vals = {
        "Item Number": v.item, "Invoice Number(s)": v.invoices || "NOT ON INVOICE", "Qty Ordered (invoice)": v.ord,
        "Qty Shipped (invoice)": v.shp, "Qty Packed (packing list)": v.packed,
        "Difference": `=${q("Qty Packed (packing list)")}-${q("Qty Shipped (invoice)")}`,
        "Quantity Status": `=IF(${q("Qty Packed (packing list)")}=0,"NOT PACKED",IF(${q("Invoice Number(s)")}="NOT ON INVOICE","NOT ON INVOICE",IF(${q("Difference")}=0,"OK","MISMATCH")))`,
        "HS Code Match": hsTxt, [GWI]: v.gwi, [GWP]: v.gwp,
        "Number of Package Lines": `=COUNTIFS(${S("Item Number")},${q("Item Number")})`,
        "Gross Value (invoice Extended)": v.ext,
        "Gross Value in 'OVERVIEW'": `=SUMIFS(${S("Gross Value in Package")},${S("Item Number")},${q("Item Number")})`,
        "Value Status": `=IF(ABS(${q("Gross Value in 'OVERVIEW'")}-${q("Gross Value (invoice Extended)")})<0.01,"OK","MISMATCH")`,
      };
      if (hasGwi) vals["Weight Status"] = `=IF(${q(GWI)}="","Not on invoice",IF(${q(GWP)}="","Not on packing list",IF(ABS(${q(GWI)}-${q(GWP)})<0.0005,"OK","MISMATCH")))`;
      vcols.forEach(([t], c0) => {
        const yellowE = v.in_inv && v.in_pack && (t === GWP || (t === GWI && v.inv_has_gw));
        const fmt = t === GWI || t === GWP ? "#,##0.000" : t.startsWith("Gross Value") ? "#,##0.00" : null;
        put(vs, i, c0 + 1, vals[t], fmt, BODY, yellowE, vLog);
      });
      if (hsTxt === "NO") markYellow(vs, "Verification", i, VN["HS Code Match"]);
    });
    const vl = Math.max(1 + verif.length, 2);
    put(vs, vl + 1, 1, "TOTAL", null, BOLD, false);
    for (const t of ["Qty Ordered (invoice)", "Qty Shipped (invoice)", "Qty Packed (packing list)", "Gross Value (invoice Extended)", "Gross Value in 'OVERVIEW'"]) {
      const c = VN[t]; const cell = vs.getCell(vl + 1, c);
      cell.value = F(`SUM(${GL(c)}2:${GL(c)}${vl})`); cell.font = BOLD; cell.numFmt = t.startsWith("Gross Value") ? "#,##0.00" : "#,##0";
    }
    const n = vl + 3;
    const st = vs.getCell(n, 1); st.value = "Shipment totals"; st.font = { name: FONT, bold: true, size: 11 };
    [["Number of packages", `COUNTA(Packages!B2:B${pl})`, "0"], ["Total gross weight packages (kg)", `Packages!G${pl + 1}`, "#,##0.000"],
      ["Total gross weight items (kg)", `Packages!H${pl + 1}`, "#,##0.000"], ["Total volume (m³)", `Packages!F${pl + 1}`, "0.000"],
      ["Total gross value of goods", `OVERVIEW!${C["Gross Value in Package"]}${totalRow}`, "#,##0.00"],
      ["Total net value of goods", `OVERVIEW!${C["Net Value in Package"]}${totalRow}`, "#,##0.00"],
      ["Other charges on invoices", `Invoices!H${fl + 1}`, "#,##0.00"], ["Total Subtotal all invoices", `Invoices!I${fl + 1}`, "#,##0.00"]]
      .forEach(([lab, f_, fmt], k) => {
        const a = vs.getCell(n + 1 + k, 1); a.value = lab; a.font = BODY;
        const b = vs.getCell(n + 1 + k, 2); b.value = F(f_); b.font = BODY; b.numFmt = fmt;
      });
    vs.getColumn(1).width = 36;
    vs.views = [{ state: "frozen", xSplit: 1, ySplit: 1, topLeftCell: "B2" }];
    addLogo(vs, vcols.length);

    // ---------------- Field Overview
    const fo = wb.addWorksheet("Field Overview");
    [["Column in 'OVERVIEW'", 36], ["Source", 12], ["Original label in document", 34], ["Level", 16], ["Remark", 64]].forEach(([t, w], k) => {
      const cell = fo.getCell(1, k + 1); cell.value = t; cell.font = HDR; cell.fill = solid(FILL.key); cell.border = BORDER;
      fo.getColumn(k + 1).width = w === 9 ? 9.0001 : w;
    });
    const srcMap = { "Invoice": "inv", "Packing list": "pak", "Calculated": "calc", "Key": "key", "Both": "both" };
    cols.forEach(([t], k) => {
      const i = k + 2; const m = FIELD_META[t];
      [t, ...m].forEach((v, c0) => { const cell = put(fo, i, c0 + 1, v, null, BODY, false); cell.alignment = { wrapText: true, vertical: "top" }; });
      const b = fo.getCell(i, 2); b.fill = solid(FILL[srcMap[m[0]]]); b.font = { name: FONT, size: 10, bold: true, color: { argb: argb("FFFFFF") } };
    });
    const lr = cols.length + 3;
    const hc = fo.getCell(lr, 1); hc.value = "Header colour code:"; hc.font = BOLD;
    [["Invoice", "inv"], ["Packing list", "pak"], ["Both documents (combined)", "both"], ["Calculated", "calc"], ["Key", "key"]].forEach(([lab, kk], k) => {
      const cell = fo.getCell(lr + 1 + k, 1); cell.value = lab; cell.fill = solid(FILL[kk]); cell.font = { name: FONT, size: 10, color: { argb: argb("FFFFFF") }, bold: true };
    });
    const mi = fo.getCell(lr + 7, 1); mi.value = "Missing information / HS code mismatch"; mi.fill = YEL; mi.font = BOLD;
    fo.views = [{ state: "frozen", xSplit: 0, ySplit: 1, topLeftCell: "A2" }];
    addLogo(fo, 5);

    // ---------------- Errors (first tab, only when needed)
    const errLines = [];
    const hdrName = (cs, c) => cs[c - 1][0];
    const ovIdx = (t) => CI[t];
    for (let rr = 2; rr <= (rows.length ? last : 1); rr++) {
      const bad = ((yellow.OVERVIEW || {})[rr] || []).slice().sort((a, b) => a - b).map((c) => hdrName(cols, c));
      if (bad.length) {
        const val = (t) => { const v = ws.getCell(rr, ovIdx(t)).value; return isNil(v) ? null : v; };
        errLines.push([["Item", val("Item Number"), val("Invoice Number"), val("Package ID"), bad.join(", "), bad.length, `OVERVIEW row ${rr}`], "OVERVIEW", rr]);
      }
    }
    for (let rr = 2; rr <= (invoices.length ? fl : 1); rr++) {
      const bad = ((yellow.Invoices || {})[rr] || []).slice().sort((a, b) => a - b).map((c) => hdrName(fcols, c));
      if (bad.length) errLines.push([["Invoice", null, fs.getCell(rr, 1).value, null, bad.join(", "), bad.length, `Invoices row ${rr}`], "Invoices", rr]);
    }
    for (let rr = 2; rr <= (packages.length ? pl : 1); rr++) {
      const bad = ((yellow.Packages || {})[rr] || []).slice().sort((a, b) => a - b).map((c) => hdrName(pcols, c));
      if (bad.length) errLines.push([["Package", null, null, ps.getCell(rr, 2).value, bad.join(", "), bad.length, `Packages row ${rr}`], "Packages", rr]);
    }
    for (const u of opts.unread || [])
      errLines.push([["File", null, null, null, `File '${u.name}' could not be read (${u.reason}) – check this document manually`, 1, null], null, null]);
    const vrow = {}; verif.forEach((v, k) => (vrow[v.item] = k + 2));
    for (const iss of model.issues) {
      const lvl = iss.level || "";
      const tgt = lvl === "Item" && iss.item in vrow ? ["Verification", vrow[iss.item]] : [null, null];
      errLines.push([[lvl, iss.item || null, iss.invoice || null, iss.package || null, iss.text, 1, tgt[0] ? `Verification row ${tgt[1]}` : null], tgt[0], tgt[1]]);
    }
    if (errLines.length) {
      const es = wb.addWorksheet("Errors", { properties: { tabColor: { argb: "FFFF0000" } } });
      const ecols = [["Level", "key", 9], ["Item Number", "key", 20], ["Invoice Number", "inv", 12], ["Package ID", "pak", 12],
        ["Missing / Incorrect Fields", "calc", 60], ["Number of Issues", "calc", 9], ["Go To", "calc", 16]];
      header(es, ecols, 32);
      let er = 2;
      for (const [vals, sheet, row] of errLines) {
        vals.forEach((v, c0) => { const cell = put(es, er, c0 + 1, v, null, BODY, false); cell.alignment = { wrapText: true, vertical: "top" }; });
        es.getCell(er, 5).fill = YEL;
        if (sheet) {
          const link = es.getCell(er, 7);
          link.value = { text: vals[6], hyperlink: `#'${sheet}'!A${row}` };
          link.font = { name: FONT, size: 10, color: { argb: "FF0563C1" }, underline: "single" };
        }
        er += 1;
      }
      put(es, er, 1, "TOTAL", null, BOLD, false);
      const tc = es.getCell(er, 6); tc.value = F(`SUM(F2:F${er - 1})`); tc.font = BOLD;
      const nt = es.getCell(er + 2, 1); nt.value = "Only fields that need to be corrected or completed are listed. Empty UN Codes are not errors. Click 'Go To' to jump to the line."; nt.font = ITAL;
      es.views = [{ state: "frozen", xSplit: 0, ySplit: 1, topLeftCell: "A2" }];
      es.autoFilter = `A1:G${Math.max(er - 1, 2)}`;
      addLogo(es, ecols.length);
      // Errors must be the first tab
      es.orderNo = -1;
    }
    return { wb, errorCount: errLines.length - (opts.unread || []).length, unreadCount: (opts.unread || []).length };
  }

  // ------------------------------------------------------------ request points (for the email)
  const INV_FIELDS = [["desc", "description"], ["coo", "country of origin"], ["price", "unit price"], ["currency", "currency"], ["hs_inv", "HS code"]];
  const PACK_FIELDS = [["gw", "gross weight per unit"], ["tg", "total gross weight"], ["hs_pack", "HS code"]];
  function requestPoints(model) {
    const pts = {};
    const add = (doc, t) => { pts[doc] = pts[doc] || []; if (!pts[doc].includes(t)) pts[doc].push(t); };
    const rows = model.rows;
    const packDoc = (r) => (r.ref ? `Packing list ${r.ref}` : "Packing list");
    const miss = new Map();
    const pushMiss = (doc, lab, item) => { const k = doc + "\u0000" + lab; if (!miss.has(k)) miss.set(k, [doc, lab, []]); miss.get(k)[2].push(item); };
    for (const r of rows) { if (!r.inv) continue; for (const [f, lab] of INV_FIELDS) if (isNil(r[f]) || r[f] === "") pushMiss(`Invoice ${r.inv}`, lab, r.item); }
    for (const r of rows) for (const [f, lab] of PACK_FIELDS) { if (f === "hs_pack" && r.no_hs) continue; if (isNil(r[f]) || r[f] === "") pushMiss(packDoc(r), lab, r.item); }
    for (const [doc, lab, items0] of miss.values()) {
      const items = [...new Set(items0)];
      add(doc, `${lab[0].toUpperCase() + lab.slice(1)} is missing for item${items.length > 1 ? "s" : ""} ${items.join(", ")}.`);
    }
    for (const p of model.packages) {
      const doc = p.ref ? `Packing list ${p.ref}` : "Packing list";
      const gaps = [["L", "length"], ["W", "width"], ["H", "height"], ["gw", "gross weight"]].filter(([k]) => isNil(p[k]) && !(p.no_dims && k !== "gw")).map(([, l]) => l);
      if (gaps.length) add(doc, `${p.id}: ${gaps.join(", ")} missing.`);
    }
    for (const r of rows)
      if (r.hs_inv && r.hs_pack && r.hs_inv !== r.hs_pack)
        add(r.inv ? `Invoice ${r.inv}` : packDoc(r), `Item ${r.item}: HS code ${r.hs_inv} on the invoice but ${r.hs_pack} on the packing list. Please confirm the correct code and correct the other document.`);
    for (const i of model.issues) {
      const lvl = i.level, t = i.text;
      if (lvl === "Item") {
        const item = i.item;
        if (t.startsWith("Packed but not found")) {
          const pk = [...new Set(rows.filter((r) => r.item === item).map((r) => r.pkg))].sort().join(", ");
          add("General", `Item ${item} is on the packing list (${pk}) but not on any invoice. Please send the invoice for this item or correct the packing list.`);
        } else if (t.startsWith("On invoice but not")) add(`Invoice ${i.invoice}`, `Item ${item} is invoiced but not on any packing list. Please confirm whether it was shipped and send an updated packing list if so.`);
        else if (t.startsWith("Quantity mismatch")) add(`Invoice ${i.invoice}`, `Item ${item}: ${t.split(": ").slice(1).join(": ")} pcs. Please confirm the correct quantity and correct the wrong document.`);
      } else if (lvl === "Invoice" && t.startsWith("Lines + charges")) {
        const m = t.split("= ");
        add(`Invoice ${i.invoice}`, `The invoice lines and charges add up to ${m[1].split(" but")[0]}, but the Subtotal shows ${m[m.length - 1]}. Please check the amounts.`);
      } else if (lvl === "Invoice") add(`Invoice ${i.invoice}`, `${i.item ? "Item " + i.item + ": " : ""}${t}. Please check the amounts.`);
      else if (lvl === "Package") {
        const p = model.packages.find((x) => x.id === i.package);
        const doc = p && p.ref ? `Packing list ${p.ref}` : "Packing list";
        if (t.includes("could not be linked")) add(doc, "A parts/detail list could not be matched to a pallet or carton. Please state on which pallet or carton these goods are packed.");
        else if (t.includes("weight") && t.includes("≠")) add(doc, `${i.package}: ${t.split(": ").pop()}. Please check the weights.`);
        else add(doc, `${i.package}: ${t}.`);
      }
    }
    for (const inv of model.invoices) {
      const gaps = [["date", "invoice date"], ["currency", "currency"], ["subtotal", "subtotal"]].filter(([k]) => isNil(inv[k]) || inv[k] === "").map(([, l]) => l);
      if (gaps.length) { const s = gaps.join(", "); add(`Invoice ${inv.nr}`, `${s[0].toUpperCase() + s.slice(1).toLowerCase()} missing on the invoice.`); }
    }
    const rank = (k) => (k.startsWith("Invoice") ? 0 : k.startsWith("Packing") ? 1 : 2);
    const keys = Object.keys(pts).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
    const out = {}; for (const k of keys) out[k] = pts[k];
    return out;
  }

  function summary(model) {
    const rows = model.rows;
    const gross = sum(rows.map((r) => r.gross || 0));
    const other = sum(model.invoices.map((i) => i.other));
    const sub = sum(model.invoices.map((i) => i.subtotal || 0));
    const hdisc = sum(model.invoices.map((i) => i.hdisc));
    const pkgW = sum(model.packages.map((p) => p.gw || 0));
    const itemW = sum(rows.map((r) => r.tg || 0));
    const currencies = [...new Set(model.invoices.map((i) => i.currency).filter(Boolean))];
    return {
      refs: model.refs, invoices: model.invoices.map((i) => i.nr), packages: model.packages.length,
      pieces: sum(rows.map((r) => r.qty || 0)), shipped: sum(model.invoices.flatMap((i) => i.lines.map((l) => l.shp || 0))),
      gross, other, subtotal: sub, valueOk: Math.abs(gross + other - hdisc - sub) < 0.05, currency: currencies.join("/"),
      weight: pkgW || itemW, backorders: model.invoices.flatMap((i) => i.lines.filter((l) => l.bo).map((l) => ({ item: l.item, bo: l.bo, inv: i.nr }))),
      un: [...new Set(rows.filter((r) => r.un).map((r) => `${r.item} (${r.un})`))], others: model.others,
    };
  }

  function fileName(model) {
    const base = model.refs.length ? model.refs : model.invoices.map((i) => i.nr).filter(Boolean);
    const refs = base.slice(0, 2).map((r) => r.replace(/[^\w\-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40)).join("_") || "shipment";
    return `Invoice_Packing_${refs}.xlsx`;
  }

  const api = { buildModel, writeWorkbook, requestPoints, summary, fileName, num, txt };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.CustomsCore = api;
})(typeof window !== "undefined" ? window : globalThis);
