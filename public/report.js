// Public page for customers: report a problem or share feedback (no login needed).
import { db, collection, addDoc, doc, getDoc, serverTimestamp } from "./firebase-lite.js";
import { COMPANY_NAME } from "./config.js";
import { icon } from "./icons.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const app = $("#app");
let info = { open: false, name: COMPANY_NAME, phone: "" }, view = "issue";

function toast(msg, bad) {
  const el = document.createElement("div"); el.className = "toast" + (bad ? " bad" : ""); el.textContent = msg;
  $("#toasts").appendChild(el); setTimeout(() => el.remove(), 4500);
}
const wrap = inner => { app.innerHTML = `<div class="center"><div class="card" style="width:100%;max-width:30rem">
  <div style="text-align:center"><img src="logo.png" class="logo big" alt=""><h1>${esc(info.name)}</h1></div>${inner}</div></div>`; };

function render() {
  if (!info.open) {
    wrap(`<p class="muted" style="text-align:center">This page isn't available right now.${info.phone ? `<br>Please call us on <b>${esc(info.phone)}</b>.` : ""}</p>`);
    return;
  }
  wrap(`<div class="seg"><button data-v="issue" class="${view === "issue" ? "on" : ""}">Report a problem</button><button data-v="feedback" class="${view === "feedback" ? "on" : ""}">Share feedback</button></div>
    ${view === "issue" ? `<form id="f"><label>Your name *<input name="customer" maxlength="80" required></label>
      <label>Phone number *<input name="phone" type="tel" maxlength="30" required></label>
      <label>Project / site / address<input name="site" maxlength="120"></label>
      <label>What is the problem? *<input name="title" maxlength="120" required></label>
      <label>More details<textarea name="description" maxlength="2000" rows="4"></textarea></label>
      <input name="website" style="position:absolute;left:-9999px" tabindex="-1" autocomplete="off" aria-hidden="true">
      <div class="actions"><button class="primary" style="width:100%">Send</button></div></form>`
    : `<form id="f"><label>Your name *<input name="customer" maxlength="80" required></label>
      <label>Project / site<input name="site" maxlength="120"></label>
      <label>How did we do? *</label><div class="seg" id="stars">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-s="${n}">${icon("star", { size: 20 }).repeat(n)}</button>`).join("")}</div>
      <label>Comments<textarea name="comment" maxlength="1500" rows="4"></textarea></label>
      <label>Phone or email (optional)<input name="contact" maxlength="80"></label>
      <input name="website" style="position:absolute;left:-9999px" tabindex="-1" autocomplete="off" aria-hidden="true">
      <div class="actions"><button class="primary" style="width:100%">Send</button></div></form>`}`);
  app.querySelectorAll("[data-v]").forEach(b => (b.onclick = () => { view = b.dataset.v; render(); }));
  let rating = 0;
  $("#stars")?.addEventListener("click", e => {
    const b = e.target.closest("[data-s]"); if (!b) return; rating = +b.dataset.s;
    app.querySelectorAll("[data-s]").forEach(x => x.classList.toggle("on", +x.dataset.s === rating));
  });
  $("#f").onsubmit = async e => {
    e.preventDefault();
    const f = $("#f"), g = n => f.elements[n]?.value.trim() ?? "";
    if (g("website")) { thanks(); return; }                              // spam trap
    const btn = f.querySelector("button.primary"); btn.disabled = true;
    try {
      if (view === "issue") {
        await addDoc(collection(db, "issues"), { title: g("title"), customer: g("customer"), phone: g("phone"), site: g("site"), description: g("description"),
          source: "Customer form", status: "New", priority: "Normal", date: today(), createdAt: serverTimestamp(), createdBy: "public", createdByName: g("customer") });
      } else {
        if (!rating) { toast("Please tap a star rating.", true); btn.disabled = false; return; }
        await addDoc(collection(db, "feedback"), { customer: g("customer"), site: g("site"), rating, comment: g("comment"), contact: g("contact"),
          date: today(), createdAt: serverTimestamp(), createdBy: "public", createdByName: g("customer") });
      }
      thanks();
    } catch (err) { toast("Sorry, that didn't go through. Please check your connection and try again.", true); btn.disabled = false; }
  };
}
function thanks() {
  wrap(`<div style="text-align:center;color:var(--ok)">${icon("paid", { animate: true, size: 64 })}</div><h2 style="text-align:center">Thank you!</h2><p class="muted" style="text-align:center">We've received your message${view === "issue" ? " and will contact you soon" : ""}.</p>
    <div class="actions"><button class="primary" style="width:100%" id="again">Send another</button></div>`);
  $("#again").onclick = render;
}

(async () => {
  wrap(`<p class="muted" style="text-align:center"><span class="spin">${icon("spinner", { animate: true, size: 22 })}<span>Loading…</span></span></p>`);
  try { const s = await getDoc(doc(db, "settings", "public")); if (s.exists()) info = { ...info, ...s.data() }; } catch (e) { info.open = false; }
  render();
})();
