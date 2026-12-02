/* Access screen: Chauvet work email + team password. */
(function () {
  "use strict";
  const C = window.ACCESS_CONFIG, SALT = "chauvet-douanecontrole-v1", KEY = "customs-checker-access";
  const $ = (s) => document.querySelector(s);
  async function sha(text) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  function unlock(email) {
    document.body.classList.remove("locked");
    $("#gate").hidden = true; $("#app").hidden = false;
    $("#who").textContent = email;
  }
  // "Remember me" ticked: kept on this computer for rememberDays. Not ticked: only until the browser is closed.
  function saved() {
    for (const store of [localStorage, sessionStorage]) {
      try { const v = JSON.parse(store.getItem(KEY) || "null"); if (v && v.h === C.passwordHash && v.until > Date.now() && C.allowedDomain.test(v.email)) return v.email; } catch (e) {}
    }
    return null;
  }
  try { const last = localStorage.getItem(KEY + "-email"); if (last) $("#gEmail").value = last; } catch (e) {}
  const s = saved(); if (s) unlock(s);
  // The browser saves the password as "<email> (Customs Checker)", apart from the ETA Changes password.
  const tag = () => { const v = $("#gEmail").value.trim(); $("#gUser").value = v ? v + " (Customs Checker)" : ""; };
  $("#gEmail").addEventListener("input", tag); tag();
  $("#gShow").addEventListener("click", () => { const p = $("#gPass"), show = p.type === "password"; p.type = show ? "text" : "password"; $("#gShow").textContent = show ? "hide" : "show"; });
  const emailOk = () => C.allowedDomain.test($("#gEmail").value.trim());
  $("#gForm").addEventListener("submit", async (e) => {
    e.preventDefault(); tag();
    const email = $("#gEmail").value.trim(), msg = $("#gMsg");
    if (!emailOk()) { msg.textContent = "Please use your Chauvet email address (…@chauvetlighting.com or …@chauvetlighting.eu)."; return; }
    const typed = await sha(SALT + $("#gPass").value);
    if (typed !== C.passwordHash) {
      // The browser may still hold an old config.js (GitHub Pages lets it keep files for 10 minutes):
      // fetch the newest password code from the site before refusing.
      try {
        const t = await (await fetch("config.js?nc=" + Date.now(), { cache: "no-store" })).text();
        const m = t.match(/passwordHash:\s*"([0-9a-f]{64})"/i);
        if (m && m[1].toLowerCase() !== C.passwordHash) C.passwordHash = m[1].toLowerCase();
      } catch (e3) {}
    }
    if (typed !== C.passwordHash) { msg.textContent = "The password is not correct. Your browser may have filled in the ETA Changes password: clear the field and type the Customs Checker password (click 'show' to check it). No password yet? Use 'Request access' below."; return; }
    try {
      const remember = $("#gRemember").checked;
      const rec = JSON.stringify({ email, h: C.passwordHash, until: Date.now() + (remember ? C.rememberDays * 864e5 : 864e5) });
      localStorage.removeItem(KEY); sessionStorage.removeItem(KEY);
      (remember ? localStorage : sessionStorage).setItem(KEY, rec);
      localStorage.setItem(KEY + "-email", email);
    } catch (e2) {}
    msg.textContent = ""; unlock(email);
  });
  $("#logout").addEventListener("click", () => { try { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); } catch (e) {} location.reload(); });
})();
