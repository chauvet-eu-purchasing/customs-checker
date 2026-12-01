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
  const emailOk = () => C.allowedDomain.test($("#gEmail").value.trim());
  $("#gForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("#gEmail").value.trim(), msg = $("#gMsg");
    if (!emailOk()) { msg.textContent = "Please use your Chauvet email address (…@chauvetlighting.com or …@chauvetlighting.eu)."; return; }
    if ((await sha(SALT + $("#gPass").value)) !== C.passwordHash) { msg.textContent = "The password is not correct. No password yet? Use 'Request access' below."; return; }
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
