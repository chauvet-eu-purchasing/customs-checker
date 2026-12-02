/* customs-checker – page logic. Everything runs in the browser: no file leaves this computer. */
(function () {
  "use strict";
  const VERSION = "1.8 (02-12-2026)";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; };
  const fmtMoney = (n) => (n || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtKg = (n) => (n || 0).toLocaleString("en-GB", { maximumFractionDigits: 3 });
  $("#version").textContent = "Version " + VERSION;
  pdfjsLib.GlobalWorkerOptions.workerSrc = "lib/pdf.worker.min.js";
  let LOGO = null; // Chauvet logo for the Excel sheets (base64 PNG)
  fetch("img/chauvet-logo.png").then((r) => r.blob()).then((b) => new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1]); fr.readAsDataURL(b); })).then((b64) => (LOGO = b64)).catch(() => {});

  const state = {};
  const drop = $("#drop"), picker = $("#picker");
  drop.addEventListener("click", () => { if (!state.running) picker.click(); });
  drop.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && !state.running) { e.preventDefault(); picker.click(); } });
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); if (!state.running) run([...e.dataTransfer.files]); });
  picker.addEventListener("change", () => { run([...picker.files]); picker.value = ""; });
  $("#again").addEventListener("click", reset);

  function reset() {
    for (const k of Object.keys(state)) delete state[k];
    $("#work").hidden = true; $("#result").hidden = true; $("#intro").hidden = false; $("#againWrap").hidden = true;
    $("#fileList").textContent = ""; setStep(0); window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function setStep(n) { document.querySelectorAll("#steps li").forEach((li, i) => { li.classList.toggle("done", i + 1 < n); li.classList.toggle("now", i + 1 === n); }); }

  async function unzipInto(blob, out) {
    const zip = await JSZip.loadAsync(blob);
    for (const n of Object.keys(zip.files).sort()) {
      const f = zip.files[n];
      if (f.dir || /(^|\/)(__MACOSX|\.DS_Store)/.test(n)) continue;
      const data = await f.async("blob"), base = n.split("/").pop();
      if (/\.zip$/i.test(base)) await unzipInto(data, out); else out.push({ name: base, blob: data });
    }
  }

  const LABEL = { read: "read", other: "info document (not needed)", unreadable: "not readable (scanned?)", unrecognised: "not recognised", error: "error while reading", skipped: "skipped" };

  async function run(list) {
    if (!list.length) return;
    state.running = true;
    $("#intro").hidden = true; $("#result").hidden = true; $("#work").hidden = false;
    $("#workTitle").textContent = list.length === 1 ? list[0].name : `${list.length} files`;
    setStep(1);
    const files = [];
    try { for (const f of list) { if (/\.zip$/i.test(f.name)) await unzipInto(f, files); else files.push({ name: f.name, blob: f }); } }
    catch (e) { return fail("The zip could not be opened. Is it a normal .zip (not .rar or .7z)?"); }
    state.files = files.map((f) => ({ ...f, status: "waiting", note: "" }));
    renderFiles(); setStep(2);
    const docs = [], quotes = [];
    for (const f of state.files) {
      f.status = "reading"; renderFiles();
      try {
        const ext = (f.name.split(".").pop() || "").toLowerCase();
        let doc = null;
        if (ext === "pdf") doc = await CustomsLoader.fromPdf(pdfjsLib, new Uint8Array(await f.blob.arrayBuffer()), f.name);
        else if (["xlsx", "xls", "xlsm"].includes(ext)) doc = CustomsLoader.fromXlsx(XLSX, new Uint8Array(await f.blob.arrayBuffer()), f.name);
        if (!doc) { f.status = "skipped"; f.note = "this file type is not read"; renderFiles(); continue; }
        const r = CustomsParsers.read(doc);
        f.status = r.status; f.reader = r.reader;
        if (r.status === "read") {
          const inv = r.docs.filter((d) => d.doc_type === "invoice").map((d) => d.invoice.invoice_number);
          const pl = r.docs.filter((d) => d.doc_type === "packing_list");
          const NL = { "Stock list": "Stock list with pallet numbers" };
          f.note = [NL[r.reader] || r.reader, inv.length ? inv.join(", ") : "", pl.length ? pl.map((d) => { const ps = d.packing_list.packages; const tot = ps[0] && ps[0].total_packages; return ps.every((x) => !x.package_type) ? "parts list" : `${tot || ps.length} package${(tot || ps.length) > 1 ? "s" : ""}`; }).join(", ") : ""].filter(Boolean).join(" – ");
        } else if (r.status === "other") f.note = (r.docs[0] && r.docs[0].summary) || "";
        else if (r.status === "unreadable") f.note = "no text in the file – please check it yourself";
        else if (r.status === "unrecognised") f.note = "unknown layout – please check it yourself";
        else if (r.status === "error") f.note = "could not be read – please check it yourself";
        docs.push(...r.docs);
        if (r.status === "other" && /quote|quotation|offerte/i.test(f.name + " " + doc.text.slice(0, 400))) quotes.push({ name: f.name, text: doc.text });
      } catch (e) { console.error(e); f.status = "error"; f.note = "could not be read – please check it yourself"; }
      renderFiles();
    }
    if (!docs.some((d) => d.doc_type === "invoice" || d.doc_type === "packing_list"))
      return fail("No invoice or packing list was recognised in these files. Check that these are the PDF or Excel documents of the shipment.");
    setStep(3);
    try {
      CustomsParsers.fillWeights(docs);
      state.docs = docs;
      state.model = CustomsCore.buildModel(docs);
      state.points = CustomsCore.requestPoints(state.model);
      state.checks = CustomsChecks.run(docs, state.model, { quotes });
      setStep(4);
      const unread = state.files.filter((f) => ["unreadable", "unrecognised", "error"].includes(f.status)).map((f) => ({ name: f.name, reason: LABEL[f.status] }));
      const { wb, errorCount } = CustomsCore.writeWorkbook(ExcelJS, state.model, { logo: LOGO, unread });
      state.errorCount = errorCount;
      state.buffer = await wb.xlsx.writeBuffer();
      state.fileName = CustomsCore.fileName(state.model);
    } catch (e) { console.error(e); return fail("The documents were read, but the workbook could not be made (" + (e.message || e) + ")."); }
    setStep(5); state.running = false; renderResult();
  }

  function fail(msg) {
    state.running = false;
    const r = $("#result"); r.hidden = false; r.textContent = ""; $("#againWrap").hidden = false;
    const box = el("section", "verdict bad"); box.append(el("h2", null, "Could not finish"), el("p", null, msg)); r.append(box);
    r.append(troubleCard(msg));
  }

  function renderFiles() {
    const ul = $("#fileList"); ul.textContent = "";
    for (const f of state.files || []) {
      const li = el("li", "file " + f.status);
      li.append(el("span", "fname", f.name), el("span", "fstat", f.status === "reading" ? "reading…" : f.status === "waiting" ? "waiting" : LABEL[f.status] || f.status));
      if (f.note) li.append(el("span", "fnote", f.note));
      ul.append(li);
    }
  }

  function emailText() {
    const m = state.model;
    const groups = {};
    for (const [doc, items] of Object.entries(state.points)) (groups[doc] = groups[doc] || []).push(...items);
    state.checks.forEach((c, i) => { if (state.picked && state.picked.has(i)) (groups[c.doc] = groups[c.doc] || []).push(c.en); });
    const refs = m.refs.join(" / ") || "this shipment";
    const invs = m.invoices.map((i) => i.nr).filter(Boolean).join(", ");
    let t = `Hi,\n\nWe are preparing the customs documents for shipment ${refs}${invs ? ` (${invs})` : ""} and need the following corrected before we can proceed.\n`;
    for (const [doc, items] of Object.entries(groups)) { t += `\n${doc}\n`; for (const p of items) t += `- ${p}\n`; }
    t += `\nCould you please send us the corrected documents?\n\nThank you in advance.`;
    return { text: t, count: Object.values(groups).reduce((a, b) => a + b.length, 0), subject: `Corrections needed – shipment ${refs}${invs ? ` / ${invs}` : ""}` };
  }

  function renderResult() {
    const m = state.model, s = CustomsCore.summary(m), pts = state.points;
    const r = $("#result"); r.hidden = false; r.textContent = ""; $("#againWrap").hidden = false;
    const nPts = Object.values(pts).reduce((a, b) => a + b.length, 0);
    const notRead = state.files.filter((f) => ["unreadable", "unrecognised", "error"].includes(f.status));
    const ok = state.errorCount === 0;

    const nChk = state.checks.length;
    const v = el("section", "verdict " + (ok && !notRead.length && !nChk ? "good" : ok ? "warn" : "bad"));
    v.append(el("p", "ref", s.refs.join("  +  ") || m.invoices.map((i) => i.nr).join("  +  ") || "Shipment"));
    const title = !ok ? `${nPts || state.errorCount} point${(nPts || state.errorCount) > 1 ? "s" : ""} to correct`
      : notRead.length ? "Matches – but not everything could be read" : nChk ? `Matches – ${nChk} point${nChk > 1 ? "s" : ""} to check` : "Everything matches";
    v.append(el("h2", null, title));
    const sub = [];
    if (!ok) sub.push("The workbook starts with a red Errors sheet. Below is what to ask the sender.");
    else sub.push("Invoices and packing lists match. The workbook has no Errors sheet.");
    if (notRead.length) sub.push(`${notRead.length} file(s) could not be read – please check them yourself.`);
    if (nChk) sub.push(`Also look at the ${nChk} point${nChk > 1 ? "s" : ""} under 'To check'.`);
    v.append(el("p", "sub", sub.join(" ")));
    const dl = el("button", "btn primary", "Download " + state.fileName);
    dl.addEventListener("click", () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([state.buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      a.download = state.fileName; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    });
    v.append(dl); r.append(v);

    const facts = el("section", "facts");
    const fact = (label, value) => { const d = el("div", "fact"); d.append(el("span", "fv", value), el("span", "fl", label)); facts.append(d); };
    const colli = m.packages.reduce((a, p) => { const r = String(p.nr || "").match(/^(\d+)-(\d+)$/); return a + (r ? +r[2] - +r[1] + 1 : 1); }, 0);
    fact("invoices", String(m.invoices.length)); fact("packages", String(colli)); fact("pieces packed / invoiced", `${s.pieces} / ${s.shipped}`);
    fact("value " + (s.currency || ""), fmtMoney(s.subtotal)); fact("kg gross", fmtKg(s.weight));
    r.append(facts);

    if (nPts) {
      const sec = el("section", "card"); sec.append(el("h3", null, "To correct (included in the email)"));
      for (const [doc, items] of Object.entries(pts)) { sec.append(el("h4", null, doc)); const ul = el("ul", "points"); items.forEach((p) => ul.append(el("li", null, p))); sec.append(ul); }
      r.append(sec);
    }

    state.picked = new Set();
    if (state.checks.length) {
      const sec = el("section", "card checks"); sec.append(el("h3", null, "To check"));
      sec.append(el("p", "muted", "This may be an error, but the tool cannot be sure. Have a look and tick what should go into the email."));
      state.checks.forEach((c, i) => {
        const lab = el("label", "check"); const cb = el("input"); cb.type = "checkbox";
        cb.addEventListener("change", () => { cb.checked ? state.picked.add(i) : state.picked.delete(i); updateMail(); });
        lab.append(cb, el("span", null, c.ui)); sec.append(lab);
      });
      r.append(sec);
    }

    const mail = el("section", "card"); mail.id = "mailCard"; r.append(mail);
    updateMail();

    const notes = [];
    for (const f of notRead) notes.push(`${f.name}: ${f.note}.`);
    for (const b of s.backorders) notes.push(`Back order: ${b.item} – ${b.bo} pcs on back order (${b.inv}).`);
    if (s.un.length) notes.push(`Dangerous goods: ${s.un.join(", ")}.`);
    const exa = m.invoices.filter((i) => /exa/i.test(i.other_desc || ""));
    const sage = state.files.some((f) => f.reader === "Chauvet Europe invoice");
    if (exa.length) notes.push(`EXA charge on ${exa.map((i) => i.nr).join(", ")}.`); else if (sage) notes.push("No EXA charge line on the invoice(s).");
    for (const l of m.lists) if (l.ref_from_filename) notes.push(`${l.ref}: SH number taken from the file name (not printed on the packing list).`);
    for (const f of state.files) if (f.status === "other") notes.push(`Not used: ${f.name} (${f.note}).`);
    if (notes.length) { const sec = el("section", "card quiet"); sec.append(el("h3", null, "Good to know")); const ul = el("ul", "notes"); notes.forEach((n) => ul.append(el("li", null, n))); sec.append(ul); r.append(sec); }
    r.append(troubleCard(null));
    r.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ---------------------------------------------------------------- troubleshooting: zip with the documents + findings, and an email to the maintainer
  function findingsText(problem) {
    const L = [];
    L.push(`Customs Checker ${VERSION}`, `Date: ${new Date().toLocaleString("en-GB")}`, `User: ${(document.querySelector("#who") || {}).textContent || ""}`, "");
    if (problem) L.push(`Problem: ${problem}`, "");
    L.push("FILES");
    for (const f of state.files || []) L.push(`- ${f.name}: ${LABEL[f.status] || f.status}${f.reader ? ` [${f.reader}]` : ""}${f.note ? ` – ${f.note}` : ""}`);
    if (state.model) {
      const sm = CustomsCore.summary(state.model);
      L.push("", "RESULT", `Shipment: ${sm.refs.join(" + ") || "-"}`, `Invoices: ${sm.invoices.join(", ") || "-"}`, `Pieces packed / invoiced: ${sm.pieces} / ${sm.shipped}`,
        `Value: ${sm.subtotal.toFixed(2)} ${sm.currency || ""}`, `Lines on the Errors sheet: ${state.errorCount}`);
      const pts = state.points || {};
      if (Object.keys(pts).length) { L.push("", "TO CORRECT"); for (const [d, it] of Object.entries(pts)) { L.push(d); it.forEach((x) => L.push(`  - ${x}`)); } }
      if ((state.checks || []).length) { L.push("", "TO CHECK"); state.checks.forEach((c) => L.push(`- ${c.ui}`)); }
    }
    return L.join("\n");
  }
  async function sendToMaintainer(problem, btn, msg) {
    btn.disabled = true; msg.textContent = "Preparing…";
    try {
      const ref = (state.model && (state.model.refs[0] || (state.model.invoices[0] || {}).nr)) || "shipment";
      const safe = String(ref).replace(/[^\w\-]+/g, "_");
      const zip = new JSZip();
      for (const f of state.files || []) zip.file("documents/" + f.name, f.blob);
      zip.file("findings.txt", findingsText(problem));
      if (state.docs) zip.file("what-was-read.json", JSON.stringify(state.docs, null, 1));
      if (state.buffer) zip.file(state.fileName, state.buffer);
      const blob = await zip.generateAsync({ type: "blob" });
      const zipName = `customs-checker-check_${safe}.zip`;
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = zipName; document.body.append(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      const short = findingsText(problem).split("\n").slice(0, 40).join("\n");
      const body = `Hi David,\n\nThe Customs Checker could not handle this shipment correctly. Please have a look.\n\n` +
        `>>> PLEASE ATTACH THE FILE "${zipName}" (it was just downloaded to your Downloads folder) <<<\n\n${short}\n`;
      const to = (window.ACCESS_CONFIG && window.ACCESS_CONFIG.troubleshootTo) || "";
      location.href = `mailto:${to}?subject=${encodeURIComponent("Customs Checker – please check – " + ref)}&body=${encodeURIComponent(body.slice(0, 1800))}`;
      msg.textContent = `"${zipName}" was downloaded and an email to ${to} opens. Attach the downloaded file to the email and click Send.`;
    } catch (e) { console.error(e); msg.textContent = "The files could not be prepared. Please email the original documents to " + ((window.ACCESS_CONFIG || {}).troubleshootTo || "David") + "."; }
    btn.disabled = false;
  }
  function troubleCard(problem) {
    const sec = el("section", "card quiet trouble");
    sec.append(el("h3", null, "Something not right, or a new type of document?"));
    sec.append(el("p", "muted", "Send the documents and these findings to David, so the tool can be improved. You get a zip to attach to the email."));
    const btn = el("button", "btn", "Send to David for a check"); const msg = el("p", "muted");
    btn.addEventListener("click", () => sendToMaintainer(problem, btn, msg));
    sec.append(btn, msg);
    return sec;
  }

  function updateMail() {
    const box = $("#mailCard"); if (!box) return; box.textContent = "";
    const { text, count, subject } = emailText();
    if (!count) { box.append(el("h3", null, "Email"), el("p", "muted", "There is nothing to ask the sender.")); return; }
    box.append(el("h3", null, "Email draft"));
    const unreadN = (state.files || []).filter((f) => ["unreadable", "unrecognised", "error"].includes(f.status)).length;
    if (unreadN) box.append(el("p", "mailwarn", `${unreadN} file${unreadN > 1 ? "s" : ""} could not be read. Some points below may be caused by that, not by the sender – check before sending.`));
    const ta = el("textarea", "email"); ta.value = text; ta.rows = Math.min(22, text.split("\n").length + 1); box.append(ta);
    const row = el("div", "btnrow");
    const cp = el("button", "btn", "Copy email");
    cp.addEventListener("click", async () => { try { await navigator.clipboard.writeText(ta.value); cp.textContent = "Copied"; } catch (e) { ta.focus(); ta.select(); cp.textContent = "Selected – press Ctrl+C"; } setTimeout(() => (cp.textContent = "Copy email"), 2500); });
    const ol = el("a", "btn", "Open in Outlook"); ol.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(ta.value)}`;
    ta.addEventListener("input", () => (ol.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(ta.value)}`));
    row.append(cp, ol); box.append(row);
  }
})();
