/* Access request: Chauvet email check + human check, then a prepared email to the approver. */
(function () {
  "use strict";
  const C = window.ACCESS_CONFIG, $ = (s) => document.querySelector(s);
  const opened = Date.now();
  $("#approver").textContent = C.requestTo;
  // --- human check: a code drawn as a distorted image (letters without 0/O/1/I to avoid confusion)
  const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "", tries = 0;
  function draw() {
    code = Array.from({ length: 5 }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join("");
    const cv = $("#cap"), ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
    for (let i = 0; i < 6; i++) { // noise lines
      ctx.strokeStyle = `hsl(${Math.random() * 360},45%,60%)`; ctx.lineWidth = 1 + Math.random() * 1.5;
      ctx.beginPath(); ctx.moveTo(Math.random() * cv.width, Math.random() * cv.height);
      ctx.bezierCurveTo(Math.random() * cv.width, Math.random() * cv.height, Math.random() * cv.width, Math.random() * cv.height, Math.random() * cv.width, Math.random() * cv.height); ctx.stroke();
    }
    for (let i = 0; i < 60; i++) { ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.25})`; ctx.fillRect(Math.random() * cv.width, Math.random() * cv.height, 2, 2); }
    [...code].forEach((ch, i) => {
      ctx.save();
      ctx.translate(18 + i * 30, 36 + (Math.random() * 8 - 4));
      ctx.rotate((Math.random() * 0.6) - 0.3);
      ctx.font = `bold ${26 + Math.floor(Math.random() * 6)}px Arial, sans-serif`;
      ctx.fillStyle = `hsl(${200 + Math.random() * 60},55%,${25 + Math.random() * 15}%)`;
      ctx.fillText(ch, 0, 0); ctx.restore();
    });
    $("#rCode").value = "";
  }
  draw();
  $("#capNew").addEventListener("click", draw);

  $("#rForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const msg = $("#rMsg"); msg.classList.remove("ok");
    const name = $("#rName").value.trim(), email = $("#rEmail").value.trim(), why = $("#rWhy").value.trim();
    if ($("#rWebsite").value) return; // hidden field filled in: a bot
    if (Date.now() - opened < 4000) { msg.textContent = "Please take a moment to fill in the form."; return; }
    if (!name) { msg.textContent = "Please enter your name."; return; }
    if (!C.allowedDomain.test(email)) { msg.textContent = "Please use your Chauvet email address (…@chauvetlighting.com or …@chauvetlighting.eu)."; return; }
    if ($("#rCode").value.trim().toUpperCase() !== code) {
      tries++; draw();
      msg.textContent = tries >= 5 ? "Too many wrong codes. Reload the page to try again." : "The code is not correct. A new code is shown – please try again.";
      if (tries >= 5) $("#rForm").querySelector("button[type=submit]").disabled = true;
      return;
    }
    const body = `Hi David,\n\nI would like access to the customs-checker.\n\nName: ${name}\nWork email: ${email}${why ? `\nTeam / reason: ${why}` : ""}\n\nThank you.`;
    location.href = `mailto:${C.requestTo}?subject=${encodeURIComponent("Access request – customs-checker – " + name)}&body=${encodeURIComponent(body)}`;
    msg.classList.add("ok");
    msg.textContent = "Your email program opens with the request. Click Send. You will receive the password by email once it is approved.";
    draw();
  });
})();
