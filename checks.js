/* customs-checker – extra rule-based checks ("To check").
   Each check returns { ui: text for the screen, en: sentence for the email, doc: document heading for the email }.
   Add new rules at the bottom of RULES; add known HS codes to hs_reference.js. */
(function (root) {
  "use strict";
  const isNil = (v) => v === null || v === undefined;
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const COUNTRY_ALIASES = {
    "uae": "united arab emirates", "u a e": "united arab emirates", "uk": "united kingdom", "u k": "united kingdom", "great britain": "united kingdom",
    "england": "united kingdom", "usa": "united states", "u s a": "united states", "us": "united states", "holland": "netherlands", "the netherlands": "netherlands",
  };
  const COUNTRIES = ["united arab emirates", "united kingdom", "united states", "belgium", "netherlands", "germany", "france", "spain", "italy", "singapore",
    "south africa", "serbia", "kazakhstan", "georgia", "indonesia", "turkey", "philippines", "canada", "sweden", "china", "india", "australia", "israel",
    "saudi arabia", "qatar", "kuwait", "oman", "bahrain", "egypt", "morocco", "nigeria", "kenya", "norway", "switzerland", "poland", "czech republic",
    "romania", "bulgaria", "greece", "portugal", "ireland", "denmark", "finland", "austria", "hungary", "croatia", "slovenia", "slovakia", "ukraine",
    "japan", "korea", "taiwan", "thailand", "vietnam", "malaysia", "mexico", "brazil", "chile", "colombia", "argentina", "new zealand"];
  function countryOf(addr) {
    const n = " " + norm(addr) + " ";
    for (const [a, c] of Object.entries(COUNTRY_ALIASES)) if (n.includes(" " + a + " ")) return c;
    let best = null, pos = -1;
    for (const c of COUNTRIES) { const i = n.lastIndexOf(" " + c + " "); if (i > pos) { pos = i; best = c; } }
    return best;
  }
  const numbers = (s) => (String(s || "").match(/\d+/g) || []).map((x) => String(+x));
  const title = (c) => c ? c.replace(/\b\w/g, (m) => m.toUpperCase()) : c;
  const ukExporter = (inv) => /chamsys|united kingdom|\bU\.?K\.?\b|GB ?\d{3}|NG15|southampton|nottingham/i.test((inv.exporter || "") + " " + (inv.exporter_block || ""));

  const RULES = [
    // 1. ChamSys: country of ultimate destination / consignee address
    (ctx) => ctx.invoices.flatMap(({ inv }) => {
      const out = [];
      const dest = inv.destination_country ? countryOf(inv.destination_country) : null;
      const cons = countryOf(inv.ship_to || inv.sold_to);
      if (dest && cons && dest !== cons) out.push({ doc: `Invoice ${inv.invoice_number}`,
        ui: `The country of destination is ${title(dest)}, but the consignee is in ${title(cons)}.`,
        en: `The country of ultimate destination is ${title(dest)}, but the consignee address is in ${title(cons)}. Could you please check the consignee and the destination?` });
      if (dest && ctx.plCountry && dest !== ctx.plCountry) out.push({ doc: `Invoice ${inv.invoice_number}`,
        ui: `The country of destination on the invoice is ${title(dest)}, but the packing list delivers to ${title(ctx.plCountry)}.`,
        en: `The country of ultimate destination is ${title(dest)}, but the goods are going to ${title(ctx.plCountry)}. Could you please correct the destination?` });
      const goesTo = dest && dest !== "united kingdom" ? dest : ctx.plCountry;
      if (goesTo && goesTo !== "united kingdom" && /NG15|Nottingham|Annesley|Southampton|United Kingdom/i.test(inv.ship_to || ""))
        out.push({ doc: `Invoice ${inv.invoice_number}`, ui: `The consignee has a UK address (${inv.ship_to}), while the goods are going to ${title(goesTo)}.`,
          en: `The consignee is shown with a UK address (${inv.ship_to}), while the goods are going to ${title(goesTo)}. Could you please change the consignee address?` });
      return out;
    }),
    // 2. invoice ship-to country vs packing list address country, and house numbers
    (ctx) => ctx.lists.flatMap(({ pl }) => {
      const out = [];
      if (!pl.address || !ctx.invoices.length) return out;
      const plC = countryOf(pl.address);
      const invs = ctx.invoices.filter(({ inv }) => !inv.is_transfer_document);
      if (!invs.length) return out;
      const inv = invs[0].inv;
      const invC = countryOf(inv.ship_to);
      const doc = `Packing list ${pl.shipment_ref || pl.shipment_ref_from_filename || ""}`.trim();
      if (plC && invC && plC !== invC) out.push({ doc, ui: `The country on the packing list (${title(plC)}) differs from the ship-to address on the invoice (${title(invC)}).`,
        en: `The country on the packing list (${title(plC)}) differs from the ship-to address on invoice ${inv.invoice_number} (${title(invC)}). Could you please check which one is correct?` });
      const invNums = new Set(invs.flatMap(({ inv }) => numbers((inv.ship_to || "") + " " + (inv.sold_to || ""))));
      const odd = [...new Set(numbers(pl.address))].filter((n) => !invNums.has(n));
      if (odd.length) out.push({ doc, ui: `The packing list address contains ${odd.join(", ")}, which is not in the invoice address (packing list: ${pl.address}; invoice: ${inv.ship_to}).`,
        en: `The address on the packing list (${pl.address}) differs from the address on invoice ${inv.invoice_number} (${inv.ship_to}). Could you please check the address?` });
      return out;
    }),
    // 3. preferential origin statement from a UK exporter
    (ctx) => ctx.invoices.filter(({ inv }) => inv.statement === "EU" && ukExporter(inv)).map(({ inv }) => ({ doc: `${inv.is_transfer_document ? "Transfer document" : "Invoice"} ${inv.invoice_number}`,
      ui: "The origin statement says 'European Union preferential origin', but the exporter is in the United Kingdom.",
      en: "The origin statement says the products are of European Union preferential origin, but the exporter is in the United Kingdom. Could you please check this statement?" })),
    // 4. same item, different unit price within the shipment
    (ctx) => {
      const by = {};
      for (const { inv } of ctx.invoices) for (const l of inv.lines) if (!isNil(l.unit_price) && l.item_number) (by[l.item_number] = by[l.item_number] || []).push({ p: l.unit_price, nr: inv.invoice_number });
      return Object.entries(by).filter(([, v]) => { const ps = v.map((x) => x.p); return Math.max(...ps) - Math.min(...ps) > Math.max(0.05, 0.10 * Math.min(...ps)); }).map(([item, v]) => ({
        doc: `Invoice ${[...new Set(v.map((x) => x.nr))].join(" / ")}`,
        ui: `${item} has different unit prices in this shipment: ${v.map((x) => `${x.p} (${x.nr})`).join(", ")}.`,
        en: `Item ${item} has different unit prices in this shipment (${v.map((x) => `${x.p} on ${x.nr}`).join(", ")}). Could you please confirm the correct price?` }));
    },
    // 5. HS code differs from the reference list
    (ctx) => ctx.invoices.flatMap(({ inv }) => inv.lines.filter((l) => ctx.hsRef[l.item_number] && l.hs_code && l.hs_code !== ctx.hsRef[l.item_number]).map((l) => ({
      doc: `Invoice ${inv.invoice_number}`,
      ui: `${l.item_number}: HS code ${l.hs_code}, while the reference list says ${ctx.hsRef[l.item_number]}.`,
      en: `Item ${l.item_number}: HS code ${l.hs_code} is used, while we normally declare this item under ${ctx.hsRef[l.item_number]}. Could you please confirm the correct code?` }))),
    // 6. item code on the packing list looks like a variant of an invoiced item (e.g. FREEDOMFLEXH9IPX6-CLASS9)
    (ctx) => {
      const invItems = new Set(ctx.invoices.flatMap(({ inv }) => inv.lines.map((l) => String(l.item_number).toUpperCase())));
      const out = [];
      for (const { pl } of ctx.lists) for (const p of pl.packages) for (const it of p.items) {
        const k = String(it.item_number || "").toUpperCase();
        if (!k || invItems.has(k)) continue;
        const plQty = pl.packages.flatMap((x) => x.items).filter((x) => String(x.item_number || "").toUpperCase() === k).reduce((a, x) => a + (x.quantity || 0), 0);
        const twin = [...invItems].find((i) => i.length >= 6 && (k.startsWith(i) || i.startsWith(k)) && ctx.shortPacked.get(i) === plQty);
        if (twin) out.push({ doc: `Packing list ${pl.shipment_ref || ""}`.trim(), ui: `${it.item_number} on the packing list looks like the same item as ${twin} on the invoice, but the code differs.`,
          en: `The packing list shows ${it.item_number}, while the invoice shows ${twin}. Could you please correct the item code on the packing list?` });
      }
      return out.filter((w, i, a) => a.findIndex((x) => x.en === w.en) === i);
    },
    // 7. freight quote: PO numbers, consignee, pieces and weight
    (ctx) => ctx.quotes.flatMap((q) => {
      const out = [];
      const pos = new Set(ctx.invoices.flatMap(({ inv }) => String(inv.po_number || "").split(/[\/,; ]+/)).filter(Boolean));
      const qPos = (q.text.match(/\bPO\s+([A-Z]{2}\d{4,}(?:\s+AND\s+[A-Z]{2}\d{4,})*)/i) || [, ""])[1].split(/\s+AND\s+/i).filter(Boolean);
      const wrong = qPos.filter((p) => pos.size && !pos.has(p));
      if (wrong.length) out.push({ doc: "Freight quote", ui: `The freight quote mentions PO ${wrong.join(", ")}, but the shipment has PO ${[...pos].join(", ")}.`,
        en: `The freight quote mentions PO ${wrong.join(" and ")}, while the shipment's purchase orders are ${[...pos].join(" and ")}. Could you please check the references?` });
      const dm = q.text.match(/Delivery to:\s*([^,\n]+)/i);
      const cons = ctx.invoices.map(({ inv }) => (inv.ship_to || "").split(",")[0].replace(/\.+$/, "")).find(Boolean);
      if (dm && cons && !norm(dm[1]).includes(norm(cons).split(" ")[0]) && !norm(cons).includes(norm(dm[1]).split(" ")[0]))
        out.push({ doc: "Freight quote", ui: `The freight quote delivers to ${dm[1].trim()}, but the consignee on the documents is ${cons}.`,
          en: `The freight quote gives delivery to ${dm[1].trim()}, while the consignee on the documents is ${cons}. Could you please confirm the correct consignee?` });
      const pm = q.text.match(/Number of Pieces:?[\s\S]{0,80}?\n?\s*(\d+)\s+(\d[\d.,]*)\s*kgs/i);
      if (pm && ctx.packages) {
        if (+pm[1] !== ctx.packages) out.push({ doc: "Freight quote", ui: `The freight quote counts ${pm[1]} pieces, the packing list ${ctx.packages}.`,
          en: `The freight quote shows ${pm[1]} pieces, while the packing list has ${ctx.packages}. Could you please check?` });
        const w = parseFloat(pm[2].replace(/,/g, ""));
        if (ctx.weight && Math.abs(w - ctx.weight) > Math.max(5, ctx.weight * 0.02)) out.push({ doc: "Freight quote", ui: `The freight quote shows ${w} kg, the packing list ${Math.round(ctx.weight * 100) / 100} kg.`,
          en: `The freight quote shows ${w} kg, while the packing list totals ${Math.round(ctx.weight * 100) / 100} kg. Could you please check the weight?` });
      }
      return out;
    }),
  ];

  function run(docs, model, extra) {
    const ctx = {
      invoices: docs.filter((d) => d.doc_type === "invoice").map((d) => ({ inv: d.invoice, src: d.source_file })),
      lists: docs.filter((d) => d.doc_type === "packing_list").map((d) => ({ pl: d.packing_list, src: d.source_file })),
      quotes: (extra && extra.quotes) || [], hsRef: (root.HS_REFERENCE || (typeof module !== "undefined" && require("./hs_reference.js")) || {}),
      packages: model ? model.packages.reduce((s, p) => s + (typeof p.nr === "number" ? 1 : (+((p.nr || "").split("-")[1]) - +((p.nr || "").split("-")[0]) + 1) || 1), 0) : null,
      weight: model ? model.packages.reduce((s, p) => s + (p.gw || 0), 0) : null,
      shortPacked: new Map(model ? model.verif.filter((v) => v.in_inv && v.packed < v.shp).map((v) => [String(v.item).toUpperCase(), v.shp - v.packed]) : []),
      plCountry: null,
    };
    ctx.plCountry = ctx.lists.map(({ pl }) => countryOf(pl.address)).find(Boolean) || null;
    const out = [];
    for (const r of RULES) { try { out.push(...r(ctx)); } catch (e) { /* a rule must never break the check */ } }
    return out;
  }
  const api = { run, countryOf };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.CustomsChecks = api;
})(typeof window !== "undefined" ? window : globalThis);
