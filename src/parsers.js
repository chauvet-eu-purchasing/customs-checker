/* customs-checker – rule-based readers for the known document templates (no AI).
   Input: a "doc" = { name, kind: "pdf"|"xlsx", pages: [{ rows: [{ y, toks: [{x, w, s}] }] }], text }.
   Output: entries in the extracted.json format used by CustomsCore.buildModel. */
(function (root) {
  "use strict";
  const isNil = (v) => v === null || v === undefined;
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

  // ------------------------------------------------------------ numbers
  function usNum(s) { // 1,716.00  /  7.000 Kg.
    if (isNil(s)) return null;
    const m = String(s).replace(/[£$€\s]|Kg\.?/gi, "").match(/-?[\d,]*\.?\d+/);
    if (!m) return null;
    const n = parseFloat(m[0].replace(/,/g, ""));
    return isNaN(n) ? null : n;
  }
  function euNum(s) { // 10,05  /  1.234,5  (pallet lists exported from Excel with Belgian settings)
    if (isNil(s)) return null;
    if (typeof s === "number") return s;
    let t = String(s).replace(/\s|Kg\.?/gi, "");
    if (!/\d/.test(t)) return null;
    if (t.includes(",") && t.includes(".")) t = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
    else if (t.includes(",")) t = t.replace(",", ".");
    const n = parseFloat(t);
    return isNaN(n) ? null : n;
  }
  const isNumTok = (s) => /^-?[£$€]?\s?[\d.,]*\d$/.test(String(s).trim());
  const isInt = (s) => /^\d{1,6}$/.test(String(s).trim());
  const HS_RE = /^\d{6,10}$/;
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const pad = (n) => String(n).padStart(2, "0");
  function date(s) {
    s = clean(s); let m;
    if ((m = s.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/)) && MON[m[1].toLowerCase()]) return `${m[3]}-${pad(MON[m[1].toLowerCase()])}-${pad(m[2])}`;
    if ((m = s.match(/^(\d{1,2}) ([A-Za-z]{3})[a-z]*,? (\d{4})/)) && MON[m[2].toLowerCase()]) return `${m[3]}-${pad(MON[m[2].toLowerCase()])}-${pad(m[1])}`;
    if ((m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})/))) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
    if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return m[0];
    return s || null;
  }

  // ------------------------------------------------------------ rows helpers
  function merged(toks) { // join tokens that touch (pdf.js splits "Qty" + ".")
    const out = [];
    for (const t of toks.slice().sort((a, b) => a.x - b.x)) {
      const p = out[out.length - 1];
      if (p && t.x - (p.x + p.w) < 0.8 && /^[.:,;)]+$/.test(String(t.s).trim())) { p.s += t.s; p.w = t.x + t.w - p.x; }
      else out.push({ x: t.x, w: t.w, s: String(t.s) });
    }
    return out.map((t) => ({ ...t, s: t.s.trim() })).filter((t) => t.s);
  }
  const rowText = (r) => merged(r.toks).map((t) => t.s).join(" ");
  function joinToks(toks) { // join with a space only where the PDF shows a gap
    let out = "", end = null;
    for (const t of toks.slice().sort((a, b) => a.x - b.x)) { out += end === null ? t.s : (t.x - end > 1.2 ? " " : "") + t.s; end = t.x + t.w; }
    return clean(out);
  }
  function allRows(doc) { return doc.pages.flatMap((p, pi) => p.rows.map((r) => ({ ...r, page: pi, toks: merged(r.toks) }))); }
  const find = (toks, re) => toks.find((t) => re.test(t.s));
  const valueBelow = (rows, i, x, re, maxDx = 60) => { // first token in the next rows near x
    for (let k = i + 1; k < Math.min(rows.length, i + 3); k++) {
      const t = rows[k].toks.filter((t) => Math.abs(t.x - x) < maxDx && (!re || re.test(t.s))).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
      if (t) return t.s;
    }
    return null;
  };

  // ------------------------------------------------------------ 1. Chauvet Europe invoice (Sage 300)
  function isSageInvoice(doc) { return /Invoice Number/i.test(doc.text) && /Item Number/i.test(doc.text) && /Qty/i.test(doc.text) && /Sold To/i.test(doc.text); }
  function parseSageInvoice(doc) {
    const invoices = {};
    const order = [];
    for (const [pi, page] of doc.pages.entries()) {
      const rows = page.rows.map((r) => ({ ...r, toks: merged(r.toks) }));
      const get = (re) => rows.findIndex((r) => r.toks.some((t) => re.test(t.s)));
      // invoice number + date
      let nr = null, idt = null;
      const iN = get(/^Invoice Number$/i);
      if (iN >= 0) { const lab = find(rows[iN].toks, /^Invoice Number$/i); nr = valueBelow(rows, iN, lab.x, /^[A-Z]{2,}\d+/); }
      const iD = rows.findIndex((r) => r.toks.some((t) => t.s === "Date") && r.toks.some((t) => t.s === "Page"));
      if (iD >= 0) { const lab = find(rows[iD].toks, /^Date$/); idt = valueBelow(rows, iD, lab.x, /\d{4}/); }
      if (!nr) continue;
      if (!invoices[nr]) { invoices[nr] = { invoice_number: nr, invoice_date: date(idt), lines: [], other_charges: [], _page: pi }; order.push(nr); }
      const inv = invoices[nr];
      // header block
      const iO = get(/^Order No\.?$/i);
      if (iO >= 0 && !inv.order_number) {
        const labels = rows[iO].toks.filter((t) => t.s !== ".");
        const vals = rows[iO + 1] ? rows[iO + 1].toks : [];
        const map = {};
        for (const v of vals) {
          const lab = labels.slice().sort((a, b) => Math.abs((a.x + a.w / 2) - (v.x + v.w / 2)) - Math.abs((b.x + b.w / 2) - (v.x + v.w / 2)))[0];
          map[lab.s] = clean((map[lab.s] ? map[lab.s] + " " : "") + v.s);
        }
        const pick = (re) => { const k = Object.keys(map).find((k) => re.test(k)); return k ? map[k] : null; };
        Object.assign(inv, { order_number: pick(/^Order No/i), order_date: date(pick(/^Order Date/i)), customer_number: pick(/^Customer/i),
          salesperson: pick(/^Sales/i), po_number: pick(/^PO/i), ship_via: pick(/^Ship Via/i), terms: pick(/^Terms/i) });
      }
      // addresses
      const iS = rows.findIndex((r) => r.toks.some((t) => /^Sold To/i.test(t.s)));
      if (iS >= 0 && !inv.sold_to) {
        const shipLab = find(rows[iS].toks, /^Ship To/i);
        const sx = shipLab ? shipLab.x - 10 : 300;
        const sold = [], ship = [];
        for (let k = iS + 1; k < rows.length; k++) {
          if (rows[k].toks.some((t) => /^(VAT Number|Order No)/i.test(t.s))) break;
          const a = rows[k].toks.filter((t) => t.x < sx).map((t) => t.s).join(" "), b = rows[k].toks.filter((t) => t.x >= sx).map((t) => t.s).join(" ");
          if (a) sold.push(clean(a)); if (b) ship.push(clean(b));
        }
        inv.sold_to = sold.join(", ") || null; inv.ship_to = ship.join(", ") || null;
      }
      inv.exporter = inv.exporter || (/Chauvet Europe Ltd/i.test(rows.slice(0, 12).map(rowText).join(" ")) ? "Chauvet Europe Ltd" : null);
      // table
      const iH = rows.findIndex((r) => r.toks.some((t) => /^Item Number$/i.test(t.s)));
      if (iH >= 0) {
        const hdr = rows.slice(Math.max(0, iH - 2), iH + 3).flatMap((r) => r.toks);
        const hx = (re) => { const t = hdr.find((t) => re.test(t.s)); return t ? t.x : null; };
        const X = { item: hx(/^Item Number$/i), hs: hx(/^HS Code$/i), desc: hx(/^Description$/i), country: hx(/^(Country|of origin)$/i),
          price: hx(/^Unit Price$/i), disc: hx(/^Disc/i), uom: hx(/^UOM$/i), ext: hx(/^Extended/i) };
        const countryStart = X.country !== null ? X.country - 15 : null;
        const priceStart = X.price !== null ? X.price - 25 : 9999;
        let last = null;
        for (let k = iH + 1; k < rows.length; k++) {
          const r = rows[k], toks = r.toks;
          const txt = rowText(r);
          if (/^(Due Date|Bank Details)/i.test(txt) || toks.some((t) => /^(Due Date|Subtotal|Sub Total)$/i.test(t.s))) break;
          if (/^(Price|Extended)$/i.test(txt)) continue;
          if (toks.some((t) => /^Gross Weight$/i.test(t.s))) {
            const lab = find(toks, /^Gross Weight$/i);
            const v = toks.find((t) => t.x > lab.x && isNumTok(t.s));
            if (last && v) last.gross_weight_per_unit_kg = usNum(v.s);
            continue;
          }
          if (toks.some((t) => /Nett Weight/i.test(t.s))) continue;
          let j = 0; const lead = [];
          while (j < toks.length && isInt(toks[j].s) && (X.item === null || toks[j].x < X.item - 5 || lead.length < 3) && toks[j].x < (X.hs || 200) - 20) { lead.push(+toks[j].s); j++; }
          const rest = toks.slice(j);
          if (!rest.length) continue;
          const nums = rest.filter((t) => isNumTok(t.s) && t.x >= priceStart);
          const uomTok = rest.find((t) => X.uom !== null && /^[A-Z]{1,4}$/.test(t.s) && Math.abs(t.x - X.uom) < 25);
          if (lead.length >= 2) {
            const item = rest[0];
            const hsTok = rest.slice(1).find((t) => HS_RE.test(t.s) && X.hs !== null && t.x > X.hs - 40 && t.x < (X.desc || X.hs + 60));
            const after = hsTok ? hsTok.x + hsTok.w : item.x + item.w;
            const middle = rest.filter((t) => t !== item && t !== hsTok && t !== uomTok && !nums.includes(t) && t.x >= after - 1 && t.x < priceStart);
            const country = countryStart !== null ? joinToks(middle.filter((t) => t.x >= countryStart)) : null;
            const desc = joinToks(middle.filter((t) => countryStart === null || t.x < countryStart));
            const ext = nums.length ? usNum(nums[nums.length - 1].s) : null;
            const before = nums.slice(0, -1);
            let price = null, disc = null;
            if (X.disc !== null && before.length >= 2) { price = usNum(before[0].s); disc = usNum(before[1].s); }
            else if (before.length) price = usNum(before[0].s);
            last = {
              item_number: item.s, description: clean(desc) || null, hs_code: hsTok ? hsTok.s : null, country_of_origin: country ? clean(country) : null,
              qty_ordered: lead[0], qty_shipped: lead.length >= 2 ? lead[1] : lead[0], qty_backorder: lead.length >= 3 ? lead[2] : 0,
              unit_price: price, discount_percent: disc, uom: uomTok ? uomTok.s : null, extended: ext, gross_weight_per_unit_kg: null,
            };
            inv.lines.push(last);
          } else if (lead.length === 0 && nums.length && rest[0].x > 90 && rest[0].x < (X.hs || 250) - 15 && !isNumTok(rest[0].s) && /^[A-Z][A-Z0-9 ]{1,15}$/.test(rest[0].s)) {
            const amount = usNum(nums[nums.length - 1].s);
            const d = rest.filter((t) => !nums.includes(t)).map((t) => t.s).join(" ");
            inv.other_charges.push({ description: clean(d), amount });
            last = null;
          } else if (last && lead.length === 0) {
            const extra = toks.filter((t) => (countryStart === null || t.x < countryStart) && t.x < priceStart && !isNumTok(t.s) || (/\D/.test(t.s) && t.x < (countryStart || priceStart)));
            if (extra.length) last.description = clean((last.description || "") + " " + joinToks(extra));
          }
        }
      }
      // totals
      for (const [k, r] of rows.entries()) {
        const t = rowText(r);
        if (/(^|\s)Subtotal(\s|$)/i.test(t)) { const n = r.toks.filter((x) => isNumTok(x.s)).pop(); if (n) inv.subtotal = usNum(n.s); const c = r.toks.find((x) => /^(USD|GBP|EUR)$/.test(x.s)); if (c) inv.currency = c.s; }
        if (/Total VAT/i.test(t)) { const n = r.toks.filter((x) => isNumTok(x.s)).pop(); if (n) inv.total_vat = usNum(n.s); }
        if (/^Due Date/i.test(t) && !inv.due_date) { const lab = find(r.toks, /^Due Date$/i); const v = lab && valueBelow(rows, k, lab.x, /\d{4}|\d,? 20/); if (v) inv.due_date = date(v.replace(/202$/, "2027")); }
      }
    }
    return order.map((nr) => {
      const inv = invoices[nr]; delete inv._page;
      if (inv.due_date && !/^\d{4}-/.test(inv.due_date)) inv.due_date = null;
      return { doc_type: "invoice", source_file: doc.name, summary: `Invoice ${nr}`, invoice: inv };
    });
  }

  // ------------------------------------------------------------ 2. ChamSys commercial invoice
  function isChamsysCI(doc) { return /Commercial Invoice/i.test(doc.text) && /Item No/i.test(doc.text) && /Country of Origin/i.test(doc.text); }
  function parseChamsysCI(doc) {
    const rows = allRows(doc);
    const lab = (re) => { for (const r of rows) { const t = r.toks.findIndex((x) => re.test(x.s)); if (t >= 0) return r.toks.slice(t + 1).map((x) => x.s).join(" ") || null; } return null; };
    const nr = lab(/^Invoice Number:?$/i);
    const inv = { invoice_number: nr, invoice_date: date(lab(/^Date of Export:?$/i)), order_number: lab(/^Int Order Ref:?$/i), currency: "GBP", lines: [], other_charges: [], exporter: "ChamSys Ltd" };
    inv.destination_country = lab(/^Country of Ultimate Destination$/i);
    const iP = rows.findIndex((r) => r.toks.some((t) => /^PO Number$/i.test(t.s)));
    if (iP >= 0 && rows[iP + 1]) {
      const labels = rows[iP].toks, vals = rows[iP + 1].toks, map = {};
      for (const v of vals) { const l = labels.slice().sort((a, b) => Math.abs(a.x + a.w / 2 - v.x - v.w / 2) - Math.abs(b.x + b.w / 2 - v.x - v.w / 2))[0]; map[l.s] = clean((map[l.s] || "") + " " + v.s); }
      inv.po_number = map["PO Number"] || null; inv.order_date = date(map["Sales Date"]); inv.customer_number = map["CustNo"] || null;
      inv.salesperson = map["Sls Agt"] || null; inv.ship_via = map["Ship Via"] || null; inv.terms = map["Terms"] || null;
    }
    // consignee block
    const iC = rows.findIndex((r) => r.toks.some((t) => /^Consignee$/i.test(t.s)));
    if (iC >= 0) {
      const lines = [];
      for (let k = iC; k < Math.min(rows.length, iC + 8); k++) {
        if (rows[k].toks.some((t) => /^(Telephone|Email|EORI)$/i.test(t.s))) break;
        const a = rows[k].toks.filter((t) => t.x > 80 && t.x < 300 && !/^Consignee$/i.test(t.s)).map((t) => t.s).join(" ");
        if (a) lines.push(clean(a));
      }
      inv.sold_to = inv.ship_to = lines.join(", ");
    }
    // table (every page)
    let subtotal = null;
    for (const page of doc.pages) {
      const prow = page.rows.map((r) => ({ ...r, toks: merged(r.toks) }));
      const iH = prow.findIndex((r) => r.toks.some((t) => /^Item No$/i.test(t.s)));
      if (iH < 0) continue;
      const h = prow[iH].toks, hx = (re) => { const t = h.find((t) => re.test(t.s)); return t ? t.x : null; };
      const X = { desc: hx(/^Description$/i), hs: hx(/^HS code$/i), country: hx(/^Country of Origin$/i), qty: hx(/^Qty$/i), total: hx(/^Total$/i) };
      for (let k = iH + 1; k < prow.length; k++) {
        const toks = prow[k].toks, t0 = toks[0];
        if (toks.some((t) => /^Sub Total$/i.test(t.s))) { const n = toks.filter((t) => isNumTok(t.s)).pop(); if (n) subtotal = usNum(n.s); break; }
        if (!t0 || t0.x > X.desc - 20 || !/^[A-Z0-9][A-Z0-9\-\/.]{3,}$/i.test(t0.s)) continue; // serial-number and sub-description lines
        const item = t0.s;
        const desc = toks.filter((t) => t.x >= X.desc - 20 && t.x < X.hs - 10).map((t) => t.s).join(" ");
        const hsTok = toks.find((t) => HS_RE.test(t.s) && t.x >= X.hs - 15 && t.x < X.country - 5);
        const country = toks.filter((t) => t.x >= X.country - 10 && t.x < X.qty - 25 && !isNumTok(t.s)).map((t) => t.s).join(" ");
        const nums = toks.filter((t) => isNumTok(t.s) && t.x >= X.qty - 25);
        const qty = nums.length >= 2 ? usNum(nums[0].s) : null, total = nums.length ? usNum(nums[nums.length - 1].s) : null;
        inv.lines.push({ item_number: item, description: clean(desc) || null, hs_code: hsTok ? hsTok.s : null, country_of_origin: clean(country) || null,
          qty_ordered: qty, qty_shipped: qty, qty_backorder: null, unit_price: qty ? Math.round((total / qty) * 10000) / 10000 : null,
          discount_percent: null, uom: null, extended: total, gross_weight_per_unit_kg: null });
      }
    }
    inv.subtotal = subtotal; inv.total_vat = 0;
    inv.statement = /EUROPEAN UNION PREFERENTIAL ORIGIN/i.test(doc.text) ? "EU" : /UNITED KINGDOM PREFERENTIAL ORIGIN/i.test(doc.text) ? "UK" : null;
    return [{ doc_type: "invoice", source_file: doc.name, summary: `Commercial invoice ${nr}`, invoice: inv }];
  }

  // ------------------------------------------------------------ 3. Transfer document (Brexit parts shipping / BSD), PDF or Excel
  function isTransfer(doc) { return /Shipment Number/i.test(doc.text) && /Item code/i.test(doc.text) && /Total Cost/i.test(doc.text); }
  function parseTransfer(doc) {
    const rows = allRows(doc);
    const lab = (re) => { for (const r of rows) { const i = r.toks.findIndex((x) => re.test(x.s)); if (i >= 0) { const v = r.toks.slice(i + 1).find((x) => x.s && !/^:$/.test(x.s)); if (v) return clean(v.s); } } return null; };
    const nr = (doc.text.match(/\bTRF\d{4,}\b/) || [])[0] || lab(/^Shipment Number:?$/i);
    const inv = { invoice_number: nr, invoice_date: date(lab(/^Shipment Date:?$/i)), order_number: nr, currency: "GBP", is_transfer_document: true, lines: [], other_charges: [] };
    const iE = rows.findIndex((r) => r.toks.some((t) => /^Exporter$/i.test(t.s)));
    if (iE >= 0) {
      const impX = (find(rows[iE].toks, /^Importer$/i) || { x: 300 }).x - 10;
      const ex = [], im = [];
      for (let k = iE + 1; k < Math.min(rows.length, iE + 12); k++) {
        if (rows[k].toks.some((t) => /exporter of the products/i.test(t.s))) break;
        const a = rows[k].toks.filter((t) => t.x < impX).map((t) => t.s).join(" "), b = rows[k].toks.filter((t) => t.x >= impX).map((t) => t.s).join(" ");
        if (a) ex.push(clean(a)); if (b) im.push(clean(b));
      }
      inv.exporter = ex[0] || null; inv.exporter_block = ex.join(", "); inv.sold_to = inv.ship_to = im.join(", ") || null;
    }
    if (doc.kind === "xlsx") { // the Excel version puts both addresses in two cells
      const r0 = rows.find((r) => r.toks.some((t) => /VAT GB|EORI GB/i.test(t.s)));
      if (r0) { const cells = r0.toks.map((t) => clean(t.s)); inv.exporter_block = cells[0]; inv.exporter = cells[0].split(/ Pod | Unit /)[0]; inv.sold_to = inv.ship_to = cells[1] || null; }
    }
    inv.statement = /European Union preferen/i.test(doc.text) ? "EU" : null;
    const iH = rows.findIndex((r) => r.toks.some((t) => /^Item code$/i.test(t.s)));
    for (let k = iH + 1; iH >= 0 && k < rows.length; k++) {
      const toks = rows[k].toks.filter((t) => !/^Kg\.?$/i.test(t.s));
      if (!toks.length) continue;
      const t0 = toks[0];
      if (/^£$|^\\\\/.test(t0.s) || isNumTok(t0.s)) { if (/^£$/.test(t0.s) || isNumTok(t0.s)) { const n = toks.filter((t) => isNumTok(t.s)); if (n.length) inv.subtotal = usNum(n[0].s); } continue; }
      if (!/^[A-Z0-9][A-Z0-9\-\/\.]{3,}$/i.test(t0.s) || / /.test(t0.s)) continue;
      const qtyTok = toks[1] && isNumTok(toks[1].s) ? toks[1] : null;
      if (!qtyTok) continue;
      const hsIdx = toks.findIndex((t, i) => i > 1 && HS_RE.test(t.s));
      const between = toks.slice(2, hsIdx > 0 ? hsIdx : 2).map((t) => t.s).join(" ");
      const afterHs = toks.slice(hsIdx > 0 ? hsIdx + 1 : 2);
      const nums = afterHs.filter((t) => isNumTok(t.s) && !HS_RE.test(t.s.replace(/[.,]/g, "")) || /^\d{1,3}(,\d{3})*\.\d+$/.test(t.s));
      const desc = afterHs.filter((t) => !nums.includes(t)).map((t) => t.s).join(" ");
      // also an Excel layout where country sits after the HS code: country is the non-numeric cell matching a country name
      let country = clean(between) || null, d = clean(desc);
      if (!country) { const cm = d.match(/\b(China|United Kingdom|Sweden|Taiwan|Germany|Italy|USA|United States|Belgium)\b/); if (cm) { country = cm[1]; d = clean(d.replace(cm[1], "")); } }
      const n = nums.map((t) => usNum(t.s));
      // order: Total Cost, Nett Weight, Gross Weight, Total Nett, Total Gross
      const cost = n[0], gw = n.length >= 5 ? n[2] : n.length >= 3 ? n[2] : null;
      inv.lines.push({ item_number: t0.s, description: d || null, hs_code: hsIdx > 0 ? toks[hsIdx].s : null, country_of_origin: country,
        qty_ordered: usNum(qtyTok.s), qty_shipped: usNum(qtyTok.s), qty_backorder: null,
        unit_price: usNum(qtyTok.s) ? Math.round((cost / usNum(qtyTok.s)) * 10000) / 10000 : null, discount_percent: null, uom: null,
        extended: cost, gross_weight_per_unit_kg: gw });
    }
    if (isNil(inv.subtotal)) inv.subtotal = Math.round(inv.lines.reduce((s, l) => s + (l.extended || 0), 0) * 100) / 100;
    inv.total_vat = null;
    return [{ doc_type: "invoice", source_file: doc.name, summary: `Transfer document ${nr}`, invoice: inv }];
  }

  // ------------------------------------------------------------ 4. Chauvet pallet list / parts list (PDF or Excel)
  function isPalletList(doc) { return /\b(Pallet|Carton|Box|Colli)\s+\d+\s+of\s+\d+/i.test(doc.text) || /Parts packing list details/i.test(doc.text); }
  function parsePalletList(doc) {
    const rows = allRows(doc);
    const shM = doc.text.match(/SH NUMBER:?\s*(SH[\w\-+]+)/i);
    let ref = shM ? shM[1] : null;
    const fromName = (doc.name.match(/SH\d{5,}[\d\-+_]*/i) || [])[0];
    const pl = { shipment_ref: ref, shipment_ref_from_filename: !ref && fromName ? fromName.toUpperCase().replace(/[_]+$/, "").replace(/_/g, "+") : null,
      total_gross_weight_kg: null, packages: [] };
    let pkg = null, X = null, address = [], addrDone = false;
    for (const [k, r] of rows.entries()) {
      const txt = rowText(r);
      let m;
      if (!addrDone && pl.packages.length === 0) {
        if (/^CHAUVET EUROPE Ltd/i.test(txt)) addrDone = true;
        else if (!/SH NUMBER|Contact Details/i.test(txt) && txt) address.push(txt);
      }
      if ((m = txt.match(/^(Pallet|Carton|Box|Colli)\s+(\d+)\s+of\s+(\d+)/i))) {
        pkg = { package_type: m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase(), package_number: +m[2], total_packages: +m[3],
          length_cm: null, width_cm: null, height_cm: null, gross_weight_kg: null, is_placeholder: false, items: [], _tot: null };
        pl.packages.push(pkg); X = null; continue;
      }
      if (/^Parts packing list details/i.test(txt)) {
        pkg = { package_type: null, package_number: null, total_packages: null, length_cm: null, width_cm: null, height_cm: null, gross_weight_kg: null, is_placeholder: false, items: [], _tot: null };
        pl.packages.push(pkg); X = null; continue;
      }
      if (!pkg) continue;
      if (/^Dimensions/i.test(txt)) { const n = r.toks.slice(1).map((t) => euNum(t.s)).filter((v) => !isNil(v)); [pkg.length_cm, pkg.width_cm, pkg.height_cm] = [n[0] ?? null, n[1] ?? null, n[2] ?? null]; continue; }
      if (/^Weight\s*\(kg\)/i.test(txt)) { const n = r.toks.slice(1).map((t) => euNum(t.s)).filter((v) => !isNil(v)); pkg.gross_weight_kg = n.length ? n[0] : null; continue; }
      if (r.toks.some((t) => /^Amount$/i.test(t.s)) && r.toks.some((t) => /^Item$/i.test(t.s))) {
        const hx = (re) => { const t = r.toks.find((t) => re.test(t.s)); return t ? t.x : null; };
        X = { amount: hx(/^Amount$/i), item: hx(/^Item$/i), un: hx(/^UN.?code$/i), hs: hx(/^HS Code$/i), gw: hx(/^G?ross weigh/i), tot: hx(/^Tot Gross$/i) };
        continue;
      }
      if (/Total gross weight/i.test(txt)) { const n = r.toks.filter((t) => isNumTok(t.s)).pop(); if (n) pkg._tot = euNum(n.s); X = null; continue; }
      if (!X) continue;
      const col = (t) => { // nearest header column; numbers left of the Item column are the amount
        if (X.amount !== null && X.item !== null && t.x < X.item - 3 && isNumTok(t.s)) return "amount";
        const cands = Object.entries(X).filter(([, v]) => v !== null);
        return cands.sort((a, b) => Math.abs(a[1] - t.x) - Math.abs(b[1] - t.x))[0][0];
      };
      const cells = {};
      for (const t of r.toks) { const c = col(t); cells[c] = clean((cells[c] ? cells[c] + " " : "") + t.s); }
      if (!cells.item && !cells.amount) continue;
      if (cells.item && /PARTS/i.test(cells.item)) {
        pkg.items.push({ item_number: null, quantity: null, un_code: null, hs_code: null, gross_weight_per_unit_kg: null, total_gross_weight_kg: euNum(cells.tot || cells.gw) });
        pkg.is_placeholder = true; continue;
      }
      if (!cells.item) continue;
      pkg.items.push({ item_number: cells.item, quantity: euNum(cells.amount), un_code: cells.un && /UN\s?\d{4}/i.test(cells.un) ? cells.un.replace(/\s/g, "").toUpperCase() : null,
        hs_code: cells.hs ? cells.hs.replace(/\s/g, "") : null, gross_weight_per_unit_kg: euNum(cells.gw), total_gross_weight_kg: euNum(cells.tot) });
    }
    for (const p of pl.packages) {
      if (isNil(p.gross_weight_kg) && !isNil(p._tot) && p.package_type) p.gross_weight_kg = p._tot; // weight field left empty: use the printed total
      if (!p.package_type) pl.total_gross_weight_kg = p._tot;
      delete p._tot;
    }
    pl.address = address.join(", ");
    const isParts = pl.packages.length && pl.packages.every((p) => !p.package_type);
    return [{ doc_type: "packing_list", source_file: doc.name, summary: isParts ? "Parts packing list" : `Pallet list ${ref || pl.shipment_ref_from_filename || ""}`.trim(), packing_list: pl }];
  }

  // ------------------------------------------------------------ 5. ChamSys master packing list
  function isChamsysMaster(doc) { return /MASTER/i.test(doc.text) && /Part No/i.test(doc.text) && /G\.W\.\/Ctn/i.test(doc.text); }
  function parseChamsysMaster(doc) {
    const rows = allRows(doc);
    const tm = doc.text.match(/\b(\d{6,})\s*-\s*MASTER\b/i); let title = tm ? `${tm[1]}-MASTER` : null;
    const trf = (doc.text.match(/Order Number:?\s*(TRF\d{4,})/i) || doc.name.match(/\b(TRF\d{4,})\b/i) || [])[1];
    if (trf) title = trf.toUpperCase();
    let totalWithPallets = null, totalPallets = null, partsWeight = null;
    const main = [], parts = [];
    let inParts = false;
    for (const [k, r] of rows.entries()) {
      const toks = r.toks, txt = rowText(r);
      if (/Total G\.?W\.? with Pallets/i.test(txt)) { const n = toks.filter((t) => isNumTok(t.s)).pop() || (rows[k + 1] && rows[k + 1].toks.find((t) => isNumTok(t.s))); if (n) totalWithPallets = usNum(n.s); continue; }
      if (/^Total Pallets/i.test(txt)) { const nxt = rows[k + 1]; const n = nxt && nxt.toks.find((t) => isInt(t.s)); if (n) totalPallets = +n.s; continue; }
      if (/PARTS PACKED ON/i.test(txt)) { inParts = true; const n = toks.filter((t) => isNumTok(t.s)); if (n.length) partsWeight = usNum(n[n.length - 1].s); continue; }
      if (!toks.length || !isInt(toks[0].s) || toks[0].x > 120) continue;
      const qty = +toks[0].s;
      const part = toks.find((t) => /^(CS|PTZ|PT|N\/A)[\w\-\/]*$/i.test(t.s) && t.x > 380);
      if (!part) continue;
      const desc = toks.filter((t) => t.x > toks[0].x + 10 && t.x < 305).map((t) => t.s).join(" ");
      const after = toks.filter((t) => t.x > part.x && isNumTok(t.s));
      const gw = after.length ? usNum(after[after.length - 1].s) : null;
      const item = { item_number: /^N\/A$/i.test(part.s) ? clean(desc) : part.s, quantity: qty, un_code: null, hs_code: null,
        gross_weight_per_unit_kg: null, total_gross_weight_kg: inParts ? null : gw };
      (inParts ? parts : main).push(item);
    }
    const iA = rows.findIndex((r) => r.toks.some((t) => /^Address:?$/i.test(t.s)));
    const addr = [];
    const shipTo = rows.find((r) => r.toks.some((t) => /^Ship to:?$/i.test(t.s)));
    if (shipTo) addr.push(shipTo.toks.filter((t) => !/^Ship to:?$/i.test(t.s)).map((t) => t.s).join(" "));
    for (let k = iA + 1; iA >= 0 && k < Math.min(rows.length, iA + 5); k++) { const t = rowText(rows[k]); if (/Quantity|Measurement/i.test(t)) break; if (t) addr.push(clean(t)); }
    const packages = [];
    const mainW = !isNil(totalWithPallets) ? Math.round((totalWithPallets - (partsWeight || 0)) * 100) / 100 : null;
    if (main.length) packages.push({ package_type: "Pallets", package_number: totalPallets ? `1-${totalPallets - (parts.length ? 2 : 0)}` : "all", total_packages: totalPallets,
      length_cm: null, width_cm: null, height_cm: null, gross_weight_kg: mainW, is_placeholder: false, items: main });
    if (parts.length) packages.push({ package_type: "Parts pallets", package_number: totalPallets ? `${totalPallets - 1}-${totalPallets}` : "parts", total_packages: totalPallets,
      length_cm: null, width_cm: null, height_cm: null, gross_weight_kg: partsWeight, is_placeholder: false, items: parts });
    return [{ doc_type: "packing_list", source_file: doc.name, summary: `ChamSys master packing list ${title || ""}`.trim(),
      packing_list: { shipment_ref: title, shipment_ref_from_filename: null, total_gross_weight_kg: totalWithPallets,
        has_hs_column: false, has_dimensions: false, package_weight_includes_pallets: true, packages, address: addr.join(", ") } }];
  }

  // ------------------------------------------------------------ 6. Stock list with pallet numbers (LOC50)
  function isStockList(doc) { return doc.kind === "xlsx" && /Item Number/i.test(doc.text) && /PALLET NO/i.test(doc.text); }
  function parseStockList(doc) {
    const rows = allRows(doc);
    const iH = rows.findIndex((r) => r.toks.some((t) => /^PALLET NO\.?$/i.test(t.s)));
    const h = rows[iH].toks, cx = (re) => { const t = h.find((t) => re.test(t.s)); return t ? t.x : null; };
    const X = { item: cx(/^Item Number$/i), qty: cx(/^Qty/i), pallet: cx(/^PALLET NO/i) };
    const byPallet = {};
    for (const r of rows.slice(iH + 1)) {
      const at = (x) => { const t = r.toks.find((t) => t.x === x); return t ? t.s : null; };
      const item = at(X.item); if (!item) continue;
      const p = at(X.pallet) || "?";
      (byPallet[p] = byPallet[p] || []).push({ item_number: clean(item), quantity: usNum(at(X.qty)), un_code: null, hs_code: null, gross_weight_per_unit_kg: null, total_gross_weight_kg: null });
    }
    const keys = Object.keys(byPallet).sort((a, b) => (+a || 999) - (+b || 999));
    return [{ doc_type: "packing_list", source_file: doc.name, summary: "Stock list with pallet numbers",
      packing_list: { shipment_ref: null, shipment_ref_from_filename: null, total_gross_weight_kg: null, has_hs_column: false, has_dimensions: false, package_weight_includes_pallets: null,
        packages: keys.map((p) => ({ package_type: "Pallet", package_number: isNaN(+p) ? p : +p, total_packages: keys.length, length_cm: null, width_cm: null, height_cm: null,
          gross_weight_kg: null, is_placeholder: false, items: byPallet[p] })) } }];
  }

  // ------------------------------------------------------------ dispatcher
  const READERS = [
    ["Chauvet Europe invoice", isSageInvoice, parseSageInvoice],
    ["ChamSys commercial invoice", isChamsysCI, parseChamsysCI],
    ["Transfer document", isTransfer, parseTransfer],
    ["ChamSys master packing list", isChamsysMaster, parseChamsysMaster],
    ["Pallet list", isPalletList, parsePalletList],
    ["Stock list", isStockList, parseStockList],
  ];
  function otherSummary(doc) {
    const t = doc.text + " " + doc.name;
    if (/Safety Data Sheet|MSDS|(^|[^A-Za-z])SDS([^A-Za-z]|$)/i.test(t)) return "safety data sheet (MSDS)";
    if (/MULTIMODAL DANGEROUS GOODS|\bADR\b|\bIMO\b/i.test(t)) return "dangerous goods form";
    if (/\bCMR\b|CONSIGNMENT NOTE/i.test(t)) return "CMR / consignment note";
    if (/Quote|Quotation|offerte/i.test(t)) return "freight quote";
    if (/compliance|sanction/i.test(t)) return "compliance letter";
    if (/EXP-SAD|CDS Export|TRANSIT|\bT1\b/i.test(t)) return "customs declaration";
    return "other document";
  }
  // an invoice or packing list in a layout we do not know yet (judged on the content, not only the file name)
  function looksLikeShippingDoc(doc) {
    const t = doc.text, all = t + " " + doc.name;
    if (/Safety Data Sheet|MSDS|(^|[^A-Za-z])SDS([^A-Za-z]|$)|DANGEROUS GOODS|\bCMR\b|CONSIGNMENT NOTE|Quotation|\bQuote\b|compliance|sanction|EXP-SAD|CDS Export|TRANSIT ACCOMPANYING|LIST OF ITEMS/i.test(all)) return false;
    const kind = /\b(invoice|packing list|packing slip|pallet list|proforma|delivery note|shipment number)\b|\b(Pallet|Carton)\s+\d+\s+of\s+\d+/i.test(all);
    const table = [/\bQty\b|Quantity|Amount/i, /\bItem\b|Part No|Article|SKU/i, /HS ?Code|Tariff|Commodity/i, /Unit Price|Extended|Total|Value/i, /Gross|Weight|Kg/i, /Country of origin|Origin/i]
      .filter((re) => re.test(t)).length;
    return (kind && table >= 2) || table >= 4 || /\bINV\d{5,}/i.test(doc.name);
  }
  function read(doc) {
    if (!doc.text || doc.text.replace(/\s/g, "").length < 40) return { status: "unreadable", reader: null, docs: [] };
    for (const [name, test, parse] of READERS) {
      if (test(doc)) {
        try {
          const docs = parse(doc);
          return { status: docs.length ? "read" : "unreadable", reader: name, docs };
        } catch (e) { return { status: "error", reader: name, docs: [], error: String(e && e.message || e) }; }
      }
    }
    if (looksLikeShippingDoc(doc))
      return { status: "unrecognised", reader: null, docs: [{ doc_type: "other", source_file: doc.name, summary: "not recognised – please check this document yourself" }] };
    return { status: "other", reader: null, docs: [{ doc_type: "other", source_file: doc.name, summary: otherSummary(doc) }] };
  }

  // fill missing packing-list weights from the invoice/transfer lines (ChamSys parts, stock lists)
  function fillWeights(docs) {
    const gw = {};
    for (const d of docs) if (d.doc_type === "invoice") for (const l of d.invoice.lines) if (!isNil(l.gross_weight_per_unit_kg)) gw[String(l.item_number).toUpperCase()] = l.gross_weight_per_unit_kg;
    let n = 0;
    for (const d of docs) if (d.doc_type === "packing_list") for (const p of d.packing_list.packages) for (const it of p.items) {
      if (it.item_number && isNil(it.gross_weight_per_unit_kg) && isNil(it.total_gross_weight_kg) && gw[String(it.item_number).toUpperCase()] !== undefined) {
        it.gross_weight_per_unit_kg = gw[String(it.item_number).toUpperCase()];
        it.total_gross_weight_kg = isNil(it.quantity) ? null : Math.round(it.quantity * it.gross_weight_per_unit_kg * 10000) / 10000; n++;
      }
    }
    return n;
  }

  const api = { read, fillWeights, euNum, usNum, date };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.CustomsParsers = api;
})(typeof window !== "undefined" ? window : globalThis);
