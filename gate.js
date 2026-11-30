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
  function saved() {
    try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); if (v && v.h === C.passwordHash && v.until > Date.now() && C.allowedDomain.test(v.email)) return v.email; } catch (e) {}
    return null;
  }
  const s = saved(); if (s) unlock(s);
  const emailOk = () => C.allowedDomain.test($("#gEmail").value.trim());
  $("#gForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("#gEmail").value.trim(), msg = $("#gMsg");
    if (!emailOk()) { msg.textContent = "Please use your Chauvet email address (…@chauvetlighting.com or …@chauvetlighting.eu)."; return; }
    if ((await sha(SALT + $("#gPass").value)) !== C.passwordHash) { msg.textContent = "The password is not correct. No password yet? Request access."; return; }
    try { localStorage.setItem(KEY, JSON.stringify({ email, h: C.passwordHash, until: Date.now() + C.rememberDays * 864e5 })); } catch (e2) {}
    msg.textContent = ""; unlock(email);
  });
  $("#gRequest").addEventListener("click", () => {
    const email = $("#gEmail").value.trim(), msg = $("#gMsg");
    if (!emailOk()) { msg.textContent = "First enter your Chauvet email address (…@chauvetlighting.com or …@chauvetlighting.eu)."; return; }
    const body = `Hi,\n\nI would like access to the customs-checker.\n\nMy e-mail address: ${email}\n\nThank you.`;
    location.href = `mailto:${C.requestTo}?subject=${encodeURIComponent("Access request – customs-checker")}&body=${encodeURIComponent(body)}`;
    msg.textContent = `An email to ${C.requestTo} opens. Send it; you will receive the password by email.`;
  });
  $("#logout").addEventListener("click", () => { try { localStorage.removeItem(KEY); } catch (e) {} location.reload(); });
})();
