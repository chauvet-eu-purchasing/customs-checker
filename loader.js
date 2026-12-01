/* Turns PDF and Excel files into rows of positioned text for the readers. Works with pdf.js and SheetJS. */
(function (root) {
  "use strict";
  function groupRows(items) {
    const rows = [];
    for (const it of items.sort((a, b) => a.y - b.y || a.x - b.x)) {
      let r = rows.find((r) => Math.abs(r.y - it.y) < 2.5);
      if (!r) { r = { y: it.y, toks: [] }; rows.push(r); }
      r.toks.push(it);
    }
    rows.sort((a, b) => a.y - b.y);
    for (const r of rows) r.toks.sort((a, b) => a.x - b.x);
    return rows;
  }
  async function fromPdf(pdfjsLib, data, name) {
    const pdf = await pdfjsLib.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: true, verbosity: 0 }).promise;
    const pages = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const items = tc.items.filter((i) => i.str && i.str.trim()).map((i) => ({ x: i.transform[4], y: vp.height - i.transform[5], w: i.width, s: i.str }));
      pages.push({ rows: groupRows(items) });
    }
    const text = pages.map((p) => p.rows.map((r) => r.toks.map((t) => t.s).join(" ")).join("\n")).join("\n");
    return { name, kind: "pdf", pages, text };
  }
  function fromXlsx(XLSX, data, name) {
    const wb = XLSX.read(data, { type: "array" });
    const pages = [];
    for (const sn of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: true, defval: null, blankrows: false });
      pages.push({ rows: rows.map((r, i) => ({ y: i, toks: r.map((v, c) => (v === null || v === "" ? null : { x: c * 60, w: 50, s: typeof v === "number" ? String(v) : String(v).replace(/\r?\n/g, " ") })).filter(Boolean) })).filter((r) => r.toks.length) });
    }
    const text = pages.map((p) => p.rows.map((r) => r.toks.map((t) => t.s).join(" ")).join("\n")).join("\n");
    return { name, kind: "xlsx", pages, text };
  }
  const api = { fromPdf, fromXlsx };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.CustomsLoader = api;
})(typeof window !== "undefined" ? window : globalThis);
