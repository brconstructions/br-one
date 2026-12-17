import {
  APP_NAME, APP_VERSION, BUILD_DATE, COMPANY_NAME, QUOTE_PREFIX, INVOICE_PREFIX, LOGIN_DOMAIN,
  ADMIN_ROLE, EDITABLE_ROLES, ALL_ROLES, LOWER_ROLES, FIELD_ROLES, LEVELS, MODULES, DEFAULT_PERMS,
} from "./config.js";
import { firebaseConfig } from "./fbconfig.js";
import * as F from "./firebase.js";
import { icon } from "./icons.js";
import { buildXlsx, XS, renderAttendancePdf } from "./exporters.js";

const { db, auth } = F;

// =============================================================== helpers
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const localIso = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const today = () => localIso(new Date());
const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return localIso(d); };
const money = n => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = v => { const n = parseFloat(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };
const pad = (n, w = 4) => String(n).padStart(w, "0");
const toDate = v => (v?.toDate ? v.toDate() : v instanceof Date ? v : null);
const fmtTime = d => (d ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "");
const fmtDay = ms => (ms ? new Date(ms).toLocaleDateString() : "");
const fmtStamp = ms => (ms ? `${new Date(ms).toLocaleDateString()} ${fmtTime(new Date(ms))}` : "");
const uniq = a => [...new Set(a.filter(Boolean))];
const norm = s => String(s ?? "").trim().toLowerCase();
// "staff" -> staff@brsite.app ; "staff@brsite.app" stays as typed. Both reach the same account.
const loginEmail = id => { const v = norm(id); return v.includes("@") ? v : `${v}@${LOGIN_DOMAIN}`; };
const usernameOf = email => (norm(email).endsWith("@" + LOGIN_DOMAIN) ? norm(email).split("@")[0] : "");
const shownName = u => u.username || u.email || "";
const cmpVer = (a, b) => {
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
};
const bundled = () => location.protocol === "app:" || location.hostname === "appassets.androidplatform.net";   // running the built-in offline copy
const channel = () => (/Electron/i.test(navigator.userAgent) ? (bundled() ? "Desktop app (built-in copy)" : "Desktop app")
  : /BROneApp/.test(navigator.userAgent) || /^android-app:/.test(document.referrer || "") ? (bundled() ? "Android app (built-in copy)" : "Android app") : "Web browser");

function toast(msg, bad = false) {
  const el = document.createElement("div");
  el.className = "toast" + (bad ? " bad" : "");
  el.textContent = msg;
  $("#toasts").appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

function errText(e) {
  const c = String(e?.code || "");
  if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(c)) return "Wrong username or password.";
  if (c.includes("too-many-requests")) return "Too many attempts. Wait a few minutes and try again.";
  if (c.includes("functions/internal") || c.includes("functions/not-found") || c.includes("functions/unavailable") || (c.includes("functions/") && String(e?.message) === "internal"))
    return "The BR One server helper isn't online yet, so this can't be done. Your Admin needs to run: firebase deploy --only functions (needs the Firebase Blaze plan). Until then, use a different username.";
  if (c.includes("network") || c.includes("unavailable")) return "Can't reach the server. Check the internet connection.";
  if (c.includes("email-already-in-use")) return "That username is still held by an old account. Open Users, find that person and press Remove permanently, or ask your Admin to clear it.";
  if (c.includes("weak-password")) return "Password is too weak (use at least 6 characters).";
  if (c.includes("requires-recent-login")) return "Please log out, log in again, then retry.";
  if (c.includes("functions/not-found")) return "This needs the one-time server setup (see the README, 'Server helper'). Until then it is switched off.";
  if (c.includes("permission-denied")) return "You don't have permission to do that.";
  return e?.message || "Something went wrong.";
}

function modal(html, cls = "") {
  const wrap = document.createElement("div");
  wrap.className = "modal";
  wrap.innerHTML = `<div class="sheet ${cls}" role="dialog">${html}</div>`;
  document.body.appendChild(wrap);
  const onKey = e => { if (e.key === "Escape") close(); };
  const close = () => { wrap.remove(); document.removeEventListener("keydown", onKey); };
  document.addEventListener("keydown", onKey);
  return { el: wrap.firstElementChild, close };
}

// Forms (New customer, Edit issue, quote, user...) open as a page in the main area, so the side menu and the top bar stay where they are.
// Only short questions (confirmations, pick-a-month...) are still small centred dialogs.
function pageForm(html, cls = "") {
  const view = $("#view");
  if (!view) return modal(html, cls);
  const tab = state.tab, scroll = window.scrollY || 0;
  clearTimers();
  let title = "";
  html = html.replace(/<h2>([\s\S]*?)<\/h2>/, (_, t) => { title = t; return ""; });
  const kind = /id="dForm"/.test(html) ? "docform" : "";
  view.innerHTML = `<div class="formpage ${kind} ${cls}"><div class="fphead"><button type="button" class="fpback" aria-label="Back">${lockSvg('<path d="m15 18-6-6 6-6"/>', 20)}<span>Back</span></button><h1>${title}</h1></div><div class="card sec fpbody">${html}</div></div>`;
  document.body.classList.add("formopen");
  const el = view.firstElementChild, page = state.page = { el, dirty: false };
  el.addEventListener("input", () => { page.dirty = true; }); el.addEventListener("change", () => { page.dirty = true; });
  let done = false;
  const close = () => {
    if (done) return; done = true; document.removeEventListener("keydown", onKey);
    if (state.page === page) state.page = null;
    document.body.classList.remove("formopen");
    if (view.contains(el)) { renderTab(); window.scrollTo?.(0, scroll); }
  };
  const askClose = async () => { if (!page.dirty || await askConfirm("Leave without saving?", "<p>What you typed has not been saved.</p>", "Leave", true)) close(); };
  function onKey(e) {
    if (!view.contains(el)) { document.removeEventListener("keydown", onKey); return; }
    if (e.key === "Escape" && !document.querySelector(".modal")) askClose();
  }
  document.addEventListener("keydown", onKey);
  el.querySelector(".fpback").onclick = askClose;
  window.scrollTo?.(0, 0);
  try { el.querySelector("input:not([type=hidden]):not([disabled]):not([type=checkbox]), textarea")?.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  return { el, close };
}

function csvDownload(name, headers, rows) {
  const cell = v => {
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(v)) v = "'" + v;   // stop spreadsheet formula injection
    return `"${String(v ?? "").replace(/"/g, '""')}"`;
  };
  const csv = [headers, ...rows].map(r => r.map(cell).join(",")).join("\r\n");
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${name}_${today()}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

const pref = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } };
const setPref = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } };
const applyPrefs = () => window.brApplyPrefs?.();

// =============================================================== tabs
const NAV_ICON = { home: "home", clock: "clock", timesheets: "timesheets", issues: "issues", enquiries: "phone", customers: "customers", quotes: "quotes",
  invoices: "invoices", expenses: "expenses", sites: "sites", feedback: "feedback", announcements: "announce", users: "users",
  roles: "roles", updates: "updates", activity: "activity", company: "company", settings: "settings", calls: "bell" };
const navIcon = k => icon(NAV_ICON[k] || "info");
const spin = (t = "Loading…") => `<span class="spin">${icon("spinner", { animate: true, size: 22 })}<span>${esc(t)}</span></span>`;
const NAV = [
  { group: "", tabs: ["home"] },
  { group: "Work", tabs: ["clock", "calls", "timesheets", "issues", "feedback", "announcements"] },
  { group: "Business", tabs: ["enquiries", "customers", "quotes", "invoices", "expenses", "sites"] },
  { group: "Admin", tabs: ["users", "roles", "updates", "activity", "company"] },
  { group: "", tabs: ["settings"] },
];
const MOBILE_PRIORITY = ["clock", "issues", "timesheets", "customers", "invoices", "quotes"];
const STATUS_CLS = { Paid: "ok", Resolved: "ok", Closed: "ok", Accepted: "ok", Active: "ok", Present: "ok", Completed: "ok",
  Overdue: "bad", Urgent: "bad", Rejected: "bad", Absent: "bad", Disabled: "bad",
  Ringing: "warn", Coming: "ok", "No answer": "bad", New: "warn", High: "warn", Unpaid: "warn", Late: "warn", Sent: "warn", "Part paid": "warn", Waiting: "warn" };
const badge = v => (v ? `<span class="badge ${STATUS_CLS[v] || ""}">${esc(v)}</span>` : "");

const WEATHER = ["Clear", "Cloudy", "Rain", "Heavy rain", "Hot", "Windy"];
const PRIORITY = ["Low", "Normal", "High", "Urgent"];
const ISSUE_STATUS = ["New", "In progress", "Waiting", "Resolved", "Closed"];
const created = { key: "_created", label: "Added", val: r => fmtDay(r._ts) };

const TABS = {
  home: { title: "Home", custom: "home" },
  clock: { title: "Check in/out", mod: "timesheets", custom: "clock" },
  calls: { title: "Call staff", mod: "calls", custom: "calls" },
  timesheets: {
    title: "Attendance", single: "Attendance entry", mod: "timesheets", col: "timesheets", limit: 200, custom: "attendance",
    titleKey: "employee", list: ["workDate", "employee", "site", "status", "hours"], badgeKeys: ["status"],
    summary: rows => `Total hours: ${money(rows.reduce((a, r) => a + num(r.hours), 0))}`,
    extraCols: [{ key: "_time", label: "Time", val: r => (r._in ? `${fmtTime(r._in)}–${r._out ? fmtTime(r._out) : "…"}` : "") }],
    fields: [
      { key: "employee", label: "Name", type: "text", required: true, def: () => state.profile?.name || "", lock: () => ownOnly("timesheets") },
      { key: "workDate", label: "Date", type: "date", def: () => today() },
      { key: "site", label: "Project", type: "site" },
      { key: "status", label: "Attendance", type: "select", options: ["Present", "Late", "Absent", "Leave"] },
      { key: "hours", label: "Hours worked", type: "number" },
    ],
  },
  issues: {
    title: "Issues", single: "Customer issue", mod: "issues", col: "issues", limit: 200, titleKey: "title",
    list: ["date", "title", "customer", "site", "priority", "status"], badgeKeys: ["priority", "status"],
    badge: rows => rows.filter(r => r.status === "New").length,
    fields: [
      { key: "title", label: "What is the problem?", type: "text", required: true, wide: true },
      { key: "customer", label: "Customer", type: "customer" },
      { key: "phone", label: "Phone", type: "text" },
      { key: "site", label: "Project / address", type: "site" },
      { key: "priority", label: "Priority", type: "select", options: PRIORITY, def: () => "Normal" },
      { key: "status", label: "Status", type: "select", options: ISSUE_STATUS },
      { key: "source", label: "Raised via", type: "select", options: ["Walk-in", "Phone", "Customer form", "Staff"] },
      { key: "date", label: "Date", type: "date", def: () => today() },
      { key: "description", label: "Details", type: "textarea", wide: true },
      { key: "notes", label: "Internal notes / what was done", type: "textarea", wide: true },
    ],
  },
  announcements: {
    title: "Announcements", single: "Announcement", mod: "announcements", col: "announcements", limit: 100, titleKey: "title",
    list: ["title", "pinned"], extraCols: [created],
    fields: [
      { key: "title", label: "Title", type: "text", required: true, wide: true },
      { key: "message", label: "Message", type: "textarea", wide: true },
      { key: "pinned", label: "Pin to top of Home", type: "select", options: ["No", "Yes"] },
    ],
  },
  customers: {
    title: "Customers", single: "Customer", mod: "customers", col: "customers", limit: 200, titleKey: "name",
    list: ["name", "phone", "email", "address"],
    fields: [
      { key: "name", label: "Customer name", type: "text", required: true },
      { key: "phone", label: "Phone", type: "text" },
      { key: "email", label: "Email", type: "text" },
      { key: "address", label: "Address / project location", type: "text" },
      { key: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  enquiries: { title: "Enquiries", single: "Enquiry", mod: "customers", custom: "enquiries" },
  quotes: {
    title: "Quotes", single: "Quote", mod: "quotes", col: "quotes", limit: 200, custom: "doc", titleKey: "customer",
    cols: [
      { key: "number", label: "No.", fmt: n => (n ? QUOTE_PREFIX + pad(n) : "") }, { key: "date", label: "Date" },
      { key: "customer", label: "Customer" }, { key: "site", label: "Project", val: r => r.site || r.project || "" },
      { key: "status", label: "Status", badge: true }, { key: "total", label: "Total", fmt: money },
    ],
    searchKeys: ["customer", "project", "site", "date", "status", "number"],
  },
  invoices: {
    title: "Invoices", single: "Invoice", mod: "invoices", col: "invoices", limit: 200, custom: "doc", titleKey: "customer",
    badge: rows => rows.filter(r => invStatus(r) === "Overdue").length,
    summary: rows => `Outstanding: ${money(rows.reduce((a, r) => a + Math.max(0, (r.total || 0) - invPaid(r)), 0))}`,
    cols: [
      { key: "number", label: "No.", fmt: n => (n ? INVOICE_PREFIX + pad(n) : "") }, { key: "date", label: "Date" },
      { key: "customer", label: "Customer" }, { key: "site", label: "Project", val: r => r.site || r.project || "" },
      { key: "total", label: "Total", fmt: money }, { key: "paid", label: "Paid", val: r => money(invPaid(r)) },
      { key: "balance", label: "Balance", val: r => money(Math.max(0, (r.total || 0) - invPaid(r))) },
      { key: "_status", label: "Status", val: r => invStatus(r), badge: true },
    ],
    searchKeys: ["customer", "project", "site", "date", "number"],
  },
  expenses: {
    title: "Expenses", single: "Expense", mod: "expenses", col: "expenses", limit: 200, titleKey: "description",
    list: ["expDate", "description", "category", "site", "amount", "paidBy"],
    summary: rows => `Total: ${money(rows.reduce((a, r) => a + num(r.amount), 0))}`,
    fields: [
      { key: "description", label: "What was it for?", type: "text", required: true, wide: true },
      { key: "amount", label: "Amount", type: "number" },
      { key: "category", label: "Category", type: "select", options: ["Materials", "Labour", "Subcontractor", "Equipment / fuel", "Transport", "Food", "Office", "Other"] },
      { key: "expDate", label: "Date", type: "date", def: () => today() },
      { key: "site", label: "Project", type: "site" },
      { key: "vendor", label: "Paid to", type: "text" },
      { key: "paidBy", label: "Paid by", type: "text", def: () => state.profile?.name || "" },
      { key: "method", label: "Method", type: "select", options: ["Cash", "Bank transfer", "UPI", "Card", "Cheque", "Other"] },
      { key: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  sites: {
    title: "Projects", single: "Project", mod: "sites", col: "sites", limit: 200, titleKey: "name",
    list: ["name", "client", "status", "startDate", "budget"], badgeKeys: ["status"],
    fields: [
      { key: "name", label: "Project name", type: "text", required: true },
      { key: "client", label: "Customer", type: "customer" },
      { key: "address", label: "Address", type: "text" },
      { key: "status", label: "Status", type: "select", options: ["Planned", "Active", "On hold", "Completed"], def: () => "Active" },
      { key: "startDate", label: "Start date", type: "date" },
      { key: "endDate", label: "Expected end", type: "date" },
      { key: "budget", label: "Budget", type: "number" },
      { key: "notes", label: "Notes", type: "textarea", wide: true },
    ],
  },
  feedback: {
    title: "Feedback", single: "Customer feedback", mod: "feedback", col: "feedback", limit: 200, titleKey: "customer",
    list: ["date", "customer", "site", "rating", "comment"],
    summary: rows => { const r = rows.filter(x => num(x.rating) > 0); return r.length ? `Average rating: ${(r.reduce((a, x) => a + num(x.rating), 0) / r.length).toFixed(1)} / 5 (${r.length})` : ""; },
    fields: [
      { key: "customer", label: "Customer", type: "customer", required: true },
      { key: "date", label: "Date", type: "date", def: () => today() },
      { key: "site", label: "Project", type: "site" },
      { key: "rating", label: "Rating (5 = great)", type: "select", options: ["5", "4", "3", "2", "1"], num: true },
      { key: "comment", label: "Their comment", type: "textarea", wide: true },
      { key: "contact", label: "Contact", type: "text" },
      { key: "notes", label: "Internal notes", type: "textarea", wide: true },
    ],
  },
  users: {
    title: "Users", single: "User", col: "users", custom: "users", titleKey: "name",
    cols: [{ key: "name", label: "Name" }, { key: "username", label: "Username", val: r => shownName(r) }, { key: "role", label: "Role", badge: true },
           { key: "active", label: "Status", val: r => (r.active === true ? "Active" : "Disabled"), badge: true }],
    searchKeys: ["name", "username", "email", "role"],
  },
  roles: { title: "Roles & permissions", custom: "roles" },
  updates: { title: "Software updates", mod: "updates", custom: "updates" },
  activity: {
    title: "Activity log", mod: "activity", col: "activity", limit: 200, readonly: true, titleKey: "action",
    cols: [{ key: "_t", label: "When", val: r => fmtStamp(r._ts) }, { key: "byName", label: "Who" }, { key: "action", label: "What" }, { key: "details", label: "Details" }],
    searchKeys: ["byName", "action", "details"],
  },
  company: { title: "Company", mod: "company", custom: "company" },
  settings: { title: "Settings", custom: "settings" },
};
for (const t of Object.values(TABS)) {
  if (t.fields) {
    t.cols = t.list.map(k => { const f = t.fields.find(x => x.key === k); return { key: k, label: f.label, badge: t.badgeKeys?.includes(k) }; });
    if (t.extraCols) t.cols.push(...t.extraCols);
    t.searchKeys = t.fields.map(f => f.key);
  }
}

// =============================================================== state + permissions
const state = {
  user: null, profile: null, perms: null, company: {}, release: null, tab: null, data: {}, limits: {}, search: "",
  dataUnsubs: {}, dataErr: {}, profileUnsub: null, permsUnsub: null, companyUnsub: null, releaseUnsub: null, sessionUnsub: null, openUnsub: null,
  openSession: null, allOpen: [], calls: [], callUsers: [], callInUnsub: null, callOutUnsub: null, callUsersUnsub: null, timers: [], freshLogin: false, permsReady: false, releaseReady: false, blocked: false, started: false, autoDone: false,
};
const role = () => state.profile?.role;
const isAdmin = () => role() === ADMIN_ROLE;                       // absolute authority
const isField = () => FIELD_ROLES.includes(role());                // supervisors and workers: they check in / out
const level = m => (isAdmin() ? 3 : (state.perms?.roles?.[role()]?.[m] ?? 0));
const ownOnly = m => !isAdmin() && state.perms?.roles?.[role()]?.[m + "_own"] === true;
// Admin manages everyone. Anyone else with "Staff accounts" access manages only Office / Supervisor / Worker, never themselves.
const canManageUser = u => isAdmin() || (level("users") >= 2 && !!u && u.id !== state.user.uid && LOWER_ROLES.includes(u.role));
const assignableRoles = () => (isAdmin() ? ALL_ROLES : LOWER_ROLES);
const canEdit = m => level(m) >= 2;
const canDel = m => level(m) >= 3;
const shell = html => { $("#app").innerHTML = html; };
const logoImg = (cls = "") => `<img src="logo.png" class="logo ${cls}" alt="">`;
const firstName = () => String(state.profile?.name || "").split(" ")[0] || "there";

function visibleTabs() {
  const out = [];
  for (const g of NAV) for (const k of g.tabs) {
    const t = TABS[k];
    let ok;
    if (k === "home" || k === "settings") ok = true;
    else if (k === "roles") ok = isAdmin();
    else if (k === "users") ok = level("users") >= 1;
    else if (k === "clock") ok = isField() && level("timesheets") >= 2;
    else if (k === "calls") ok = level("calls") >= 2;
    else ok = level(t.mod) >= 1;
    if (ok) out.push(k);
  }
  return out;
}

const invPaid = r => (r.paid ?? (r.payments || []).reduce((a, p) => a + num(p.amount), 0));
function invStatus(r) {
  const total = r.total || 0, bal = total - invPaid(r);
  if (total > 0 && bal <= 0.005) return "Paid";
  if (bal > 0.005 && r.dueDate && r.dueDate < today()) return "Overdue";
  return invPaid(r) > 0 ? "Part paid" : "Unpaid";
}

// =============================================================== screens: login / setup / blocked
function renderLoading(msg) {
  shell(`<div class="center"><div class="card narrow">${logoImg("big")}<h1>${APP_NAME}</h1><p class="muted">${spin(msg)}</p></div></div>`);
}

function renderLogin(msg = "") {
  shell(`<div class="center"><form class="card narrow" id="loginForm">
    ${logoImg("big")}<h1>${APP_NAME}</h1><p class="muted">${esc(COMPANY_NAME)}</p>
    <label>Username or email<input id="email" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
    <label>Password<input id="pw" type="password" autocomplete="current-password" required></label>
    <div class="err" id="err">${esc(msg)}</div>
    <button class="primary" id="loginBtn">Log in</button>
    <p class="muted" style="margin:.8rem 0 0"><small>Forgot your password? Ask your Admin to reset it.</small></p>
    <p><small>${APP_NAME} v${APP_VERSION}</small></p></form></div>`);
  $("#loginForm").onsubmit = async e => {
    e.preventDefault();
    const btn = $("#loginBtn"); btn.disabled = true; $("#err").textContent = "";
    state.freshLogin = true;
    try {
      const typed = norm($("#email").value);
      const mapped = typed && !typed.includes("@") ? await F.resolveLogin(typed) : "";       // username -> its current login
      await F.signInWithEmailAndPassword(auth, mapped || loginEmail(typed), $("#pw").value);
    }
    catch (err) { state.freshLogin = false; $("#err").textContent = errText(err); btn.disabled = false; }
  };
}

function renderBlocked(title, text, extra = "") {
  shell(`<div class="center"><div class="card narrow">${logoImg("big")}<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p>${extra}
    <button id="btnOut">Log out</button></div></div>`);
  $("#btnOut").onclick = () => signOutNow();
}

function renderForcePassword() {
  shell(`<div class="center"><form class="card narrow" id="fpForm">${logoImg("big")}<h2>Choose your own password</h2>
    <p class="muted">Your account was set up with a temporary password. Choose a new one to continue.</p>
    <label>Temporary password<input name="old" type="password" autocomplete="current-password" required></label>
    <label>New password (min 6)<input name="n1" type="password" autocomplete="new-password" required></label>
    <label>Repeat new password<input name="n2" type="password" autocomplete="new-password" required></label>
    <div class="err" id="err"></div><button class="primary" id="fpBtn">Save and continue</button>
    <button type="button" class="link" id="btnOut">Log out</button></form></div>`);
  $("#btnOut").onclick = () => signOutNow();
  $("#fpForm").onsubmit = async e => {
    e.preventDefault();
    const g = n => $(`[name="${n}"]`, $("#fpForm")).value, err = t => { $("#err").textContent = t; };
    if (g("n1").length < 6) return err("The new password must be at least 6 characters.");
    if (g("n1") !== g("n2")) return err("The two new passwords do not match.");
    if (g("n1") === g("old")) return err("Please choose a password different from the temporary one.");
    $("#fpBtn").disabled = true; err("");
    try {
      await F.reauthenticateWithCredential(auth.currentUser, F.EmailAuthProvider.credential(auth.currentUser.email, g("old")));
      await F.updatePassword(auth.currentUser, g("n1"));
      await F.updateDoc(F.doc(db, "users", state.user.uid), { mustChangePassword: false, updatedAt: F.serverTimestamp() });   // the app then opens
    } catch (e2) { err(errText(e2)); $("#fpBtn").disabled = false; }
  };
}

function renderUpgradeToAdmin() {
  shell(`<div class="center"><div class="card narrow">${logoImg("big")}<h2>One-time upgrade</h2>
    <p class="muted">${APP_NAME} now has an <b>Admin</b> with full authority over everything. Owner and Partner come next.</p>
    <p class="muted">You were set up as Owner before this change, so there is no Admin yet. Make your account the Admin to continue.</p>
    <div class="err" id="err"></div><button class="primary" id="upBtn">Make me the Admin</button>
    <button type="button" class="link" id="btnOut">Log out</button></div></div>`);
  $("#btnOut").onclick = () => signOutNow();
  $("#upBtn").onclick = async () => {
    $("#upBtn").disabled = true;
    try { await F.updateDoc(F.doc(db, "users", state.user.uid), { role: "Admin", updatedAt: F.serverTimestamp() }); }
    catch (e) { $("#err").textContent = errText(e); $("#upBtn").disabled = false; }
  };
}

async function renderNoProfile() {
  renderLoading("Checking setup…");
  let first = false;
  try { first = !(await F.getDoc(F.doc(db, "settings", "bootstrap"))).exists(); } catch (e) { first = false; }
  if (!first) {
    renderBlocked("No access yet", "Your login works, but nobody has given your account a role yet. Ask your administrator to add you in the Users tab.");
    return;
  }
  shell(`<div class="center"><form class="card narrow" id="setupForm">${logoImg("big")}<h2>First-time setup</h2>
    <p class="muted">You are the first person to log in. Make this account the <b>Admin</b> of ${APP_NAME}. The Admin has full authority over everything.</p>
    <label>Your full name<input id="sname" required value="${esc((state.user.email || "").split("@")[0])}"></label>
    <div class="err" id="err"></div>
    <button class="primary" id="sbtn">Make me the Admin</button>
    <button type="button" class="link" id="btnOut">Log out</button></form></div>`);
  $("#btnOut").onclick = () => signOutNow();
  $("#setupForm").onsubmit = async e => {
    e.preventDefault();
    $("#sbtn").disabled = true;
    try {
      const batch = F.writeBatch(db), uid = state.user.uid;
      batch.set(F.doc(db, "settings", "bootstrap"), { by: uid, at: F.serverTimestamp() });
      batch.set(F.doc(db, "users", uid), { name: $("#sname").value.trim(), email: state.user.email, username: usernameOf(state.user.email), role: "Admin", active: true, createdAt: F.serverTimestamp() });
      batch.set(F.doc(db, "settings", "permissions"), { roles: DEFAULT_PERMS, updatedAt: F.serverTimestamp() });
      batch.set(F.doc(db, "settings", "company"), { name: COMPANY_NAME, payDays: 14, defaultTax: 0, autoCheckIn: "Yes" });
      batch.set(F.doc(db, "settings", "public"), { open: false, name: COMPANY_NAME, phone: "" });
      await batch.commit();                // the profile listener then opens the app
    } catch (err) { $("#err").textContent = errText(err); $("#sbtn").disabled = false; }
  };
}

function renderUpdateRequired() {
  const r = state.release || {}, off = bundled();
  let again = "";
  try { again = sessionStorage.getItem("br.reloaded") ? `<p class="err">Still on version ${esc(APP_VERSION)} — the new version may not be online yet. Please ask your Admin.</p>` : ""; } catch (e) { /* ignore */ }
  shell(`<div class="center"><div class="card narrow">${logoImg("big")}<h2>Update required</h2>
    <p class="muted">You are on version <b>${esc(APP_VERSION)}</b>. Version <b>${esc(r.version)}</b> is required before you can use ${APP_NAME}.</p>
    ${r.notes ? `<div class="note" style="text-align:left"><b>What's new</b>${esc(r.notes).replace(/\n/g, "<br>")}</div>` : ""}
    ${off ? `<p class="muted"><small>You are using the built-in copy. Connect to the internet and press the button to get the latest version.</small></p><button class="primary" id="btnReload">Reconnect and update</button>`
          : `<button class="primary" id="btnReload">Update now</button>`}${again}
    <button id="btnOut">Log out</button></div></div>`);
  $("#btnOut").onclick = () => signOutNow();
  $("#btnReload").onclick = () => (off ? reconnectOnline() : hardReload());
}

function reconnectOnline() {
  const shellBridge = window.BR_DESKTOP || window.BR_ANDROID;     // desktop or Android shell
  if (shellBridge?.reconnect) shellBridge.reconnect();
  else hardReload();
}

// Back button / swipe-back on phones: close a dialog, then go Home, otherwise let the app exit.
window.brBack = () => {
  const m = document.querySelector(".modal");
  if (m) { const b = m.querySelector("#mCancel, #mClose, #lo3"); if (b) b.click(); else m.remove(); return true; }
  if ($("#view") && state.tab && state.tab !== "home") { go("home"); return true; }
  return false;
};

async function hardReload() {
  try { sessionStorage.setItem("br.reloaded", "1"); } catch (e) { /* ignore */ }
  try {
    const regs = await navigator.serviceWorker?.getRegistrations?.();
    for (const r of regs || []) await r.unregister();
    for (const k of (await window.caches?.keys?.()) || []) await window.caches.delete(k);
  } catch (e) { /* ignore */ }
  location.reload();
}

// =============================================================== auth + profile + settings watchers
let authGeneration = 0;
function teardown() {
  stopCalls(); hideLock(); stopAttendance(); stopEnquiries();
  [state.profileUnsub, state.permsUnsub, state.companyUnsub, state.releaseUnsub, state.sessionUnsub, state.openUnsub].forEach(u => u?.());
  Object.values(state.dataUnsubs).forEach(u => u());
  Object.assign(state, { profileUnsub: null, permsUnsub: null, companyUnsub: null, releaseUnsub: null, sessionUnsub: null, openUnsub: null, dataUnsubs: {}, dataErr: {}, company: {}, companyLoaded: false, companyErr: null, companyDirty: false });
  clearTimers();
}
function clearTimers() { state.timers.forEach(clearInterval); state.timers = []; }

F.onAuthStateChanged(auth, user => {
  const gen = ++authGeneration;
  teardown();
  document.querySelectorAll(".modal").forEach(m => m.remove());      // never leave a previous user's dialogs open
  Object.assign(state, { user, profile: null, perms: null, data: {}, limits: {}, tab: null, search: "", permsReady: false,
    releaseReady: false, blocked: false, started: false, autoDone: false, openSession: null, allOpen: [], unlocked: state.freshLogin === true });
  if (!user) { state.freshLogin = false; renderLogin(); return; }
  renderLoading("Loading your account…");
  let lastKey = "";
  state.profileUnsub = F.onSnapshot(F.doc(db, "users", user.uid), snap => {
    if (gen !== authGeneration) return;
    if (!snap.exists()) { lastKey = "none"; state.profile = null; renderNoProfile(); return; }
    const p = snap.data();
    state.profile = { uid: user.uid, ...p };
    const key = `${p.role}|${p.active}|${p.mustChangePassword === true}`;
    if (key === lastKey) { const w = document.querySelectorAll(".uc b"); w.forEach(x => (x.textContent = p.name)); return; }
    lastKey = key;
    if (p.active !== true) { renderBlocked("Account disabled", "This account has been switched off. Please contact the administrator."); return; }
    if (p.mustChangePassword === true) { renderForcePassword(); return; }          // new or reset account: choose a password first
    watchSettings(gen);
  }, err => renderBlocked("Can't load your account", errText(err)));
});

function watchCompany(gen) {
  state.companyUnsub?.();
  state.companyLoaded = false; state.companyErr = null;
  state.companyUnsub = F.onSnapshot(F.doc(db, "settings", "company"), snap => {
    if (gen !== authGeneration) return;
    state.company = snap.exists() ? snap.data() : {}; state.companyLoaded = true; state.companyErr = null;
    const nm = document.querySelector(".brandrow small"); if (nm) nm.textContent = state.company.name || COMPANY_NAME;
    if (state.tab === "company" && !state.companyDirty && !snap.metadata.hasPendingWrites) renderCompany();    // fill the form as soon as the details arrive
  }, err => { state.companyErr = err; if (state.tab === "company") renderCompany(); });
}

function watchSettings(gen) {
  [state.permsUnsub, state.companyUnsub, state.releaseUnsub].forEach(u => u?.());
  state.permsReady = false; state.releaseReady = false; state.started = false; state.blocked = false;
  let lastSig = null;
  const permsRef = F.doc(db, "settings", "permissions");
  state.permsUnsub = F.onSnapshot(permsRef, snap => {
    if (gen !== authGeneration) return;
    if (!snap.exists()) {
      if (isAdmin()) F.setDoc(permsRef, { roles: DEFAULT_PERMS, updatedAt: F.serverTimestamp() }).catch(e => toast(errText(e), true));
      else renderBlocked("Not ready yet", `The Admin needs to open ${APP_NAME} once to finish setting it up.`);
      return;
    }
    const data = snap.data();
    // set up with the old model (Owner on top, no Admin yet)? offer the one-time upgrade instead of a dead end
    if (!isAdmin() && role() === "Owner" && data.roles && data.roles.Admin) { renderUpgradeToAdmin(); return; }
    // keep older permission documents complete when new modules are added in an update
    if (isAdmin()) {
      const merged = JSON.parse(JSON.stringify(data.roles || {})); let missing = false;
      if (merged.Admin) { delete merged.Admin; missing = true; }          // the Admin is not a row in this table any more
      for (const r of EDITABLE_ROLES) { merged[r] = merged[r] || {}; for (const k of Object.keys(DEFAULT_PERMS[r])) if (merged[r][k] === undefined) { merged[r][k] = DEFAULT_PERMS[r][k]; missing = true; } }
      if (missing) { F.setDoc(permsRef, { roles: merged, updatedAt: F.serverTimestamp() }).catch(() => {}); return; }
    }
    state.perms = data;
    const sig = isAdmin() ? "admin" : JSON.stringify(data.roles?.[role()] || {});
    if (sig === lastSig) return;
    lastSig = sig; state.permsReady = true; gate(true);
  }, err => renderBlocked("Can't load settings", errText(err)));
  watchCompany(gen);
  state.releaseUnsub = F.onSnapshot(F.doc(db, "settings", "release"), snap => {
    if (gen !== authGeneration) return;
    state.release = snap.exists() ? snap.data() : null; state.releaseReady = true; gate(false);
  }, () => { state.releaseReady = true; gate(false); });
}

function updateStatus() {
  const r = state.release;
  if (!r?.version || cmpVer(APP_VERSION, r.version) >= 0) return "ok";
  return r.required === true ? "required" : "available";
}

function gate(restart) {
  if (!state.permsReady || !state.releaseReady) return;
  if (updateStatus() === "ok") { try { sessionStorage.removeItem("br.reloaded"); } catch (e) { /* ignore */ } }
  if (updateStatus() === "required") {
    state.blocked = true; state.started = false; clearTimers();
    Object.values(state.dataUnsubs).forEach(u => u()); state.dataUnsubs = {}; state.data = {};   // stop all reading while blocked
    state.sessionUnsub?.(); state.openUnsub?.(); state.sessionUnsub = state.openUnsub = null;
    stopCalls();
    renderUpdateRequired(); return;
  }
  if (state.blocked || restart || !state.started) { state.blocked = false; state.started = true; startApp(); }
  else if ((state.tab === "home" || state.tab === "settings" || state.tab === "updates") && !(state.page && $("#view")?.contains(state.page.el))) renderTab();   // never redraw over an open form
}

// =============================================================== data listeners
function buildQuery(k) {
  const t = TABS[k], c = F.collection(db, t.col);
  if (k === "users") return F.query(c);
  if (k === "timesheets" && ownOnly("timesheets")) return F.query(c, F.where("uid", "==", state.user.uid));
  return F.query(c, F.orderBy("createdAt", "desc"), F.limit(state.limits[k] || t.limit));
}

function listen(k) {
  state.dataUnsubs[k]?.();
  state.dataUnsubs[k] = F.onSnapshot(buildQuery(k), { includeMetadataChanges: true }, snap => {
    const rows = snap.docs.map(d => {
      const x = d.data({ serverTimestamps: "estimate" });
      return { ...x, id: d.id, _pending: d.metadata.hasPendingWrites, _ts: x.createdAt?.toMillis?.() ?? 0, _in: toDate(x.inAt), _out: toDate(x.outAt) };
    });
    // server-ordered queries are already newest-first; the unordered ones are sorted here
    if (k === "users") rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    else if (k === "timesheets" && ownOnly("timesheets")) rows.sort((a, b) => b._ts - a._ts);
    state.data[k] = rows; delete state.dataErr[k];
    updateSync(); updateBadges(); if (k === "announcements") updateNotif();
    if (state.tab === k) { renderList(); if (k === "timesheets") drawAttendance(); }
    else if (state.tab === "home" || (state.tab === "clock" && k === "timesheets")) softRefresh();
  }, err => {
    state.dataErr[k] = err; toast(`${TABS[k].title}: ${errText(err)}`, true);
    if (state.tab === k) renderList();
  });
}

function watchSessions() {
  const c = F.collection(db, "timesheets");
  state.sessionUnsub = F.onSnapshot(F.query(c, F.where("uid", "==", state.user.uid), F.where("open", "==", true)), snap => {
    const rows = snap.docs.map(d => { const x = d.data(); return { ...x, id: d.id, _in: toDate(x.inAt), _pending: d.metadata.hasPendingWrites }; });
    rows.sort((a, b) => (b._in || 0) - (a._in || 0));
    state.openSession = rows[0] || null;
    if (state.freshLogin && !state.autoDone) { state.autoDone = true; state.freshLogin = false; autoCheckIn(); }
    softRefresh();
  }, err => toast(`Check-in: ${errText(err)}`, true));
}

// who is on site right now (for managers)
function watchOpenAll() {
  state.openUnsub = F.onSnapshot(F.query(F.collection(db, "timesheets"), F.where("open", "==", true)), snap => {
    state.allOpen = snap.docs.map(d => { const x = d.data(); return { ...x, id: d.id, _in: toDate(x.inAt) }; });
    softRefresh();
  }, () => {});
}

function softRefresh() { if (!$("#view")) return; if (state.tab === "home") renderHome(); else if (state.tab === "clock") renderClock(); }

function startApp() {
  if (lockEnabled() && !state.unlocked) { showLock(true); return; }
  Object.values(state.dataUnsubs).forEach(u => u()); state.dataUnsubs = {}; state.data = {};
  state.sessionUnsub?.(); state.openUnsub?.(); state.allOpen = [];
  const tabs = visibleTabs();
  state.tab = tabs.includes(state.tab) ? state.tab : "home";
  applyPrefs();
  renderShell();
  tabs.filter(k => TABS[k].col).forEach(listen);
  if (isField() && level("timesheets") >= 2) watchSessions(); else state.freshLogin = false;
  if (level("timesheets") >= 1 && !ownOnly("timesheets")) watchOpenAll();
  watchCalls(); watchWorkers(); watchEnquiries();
  renderTab();
}

function updateSync() {
  const el = $("#sync"); if (!el) return;
  const pending = Object.values(state.data).some(rows => rows.some(r => r._pending));
  if (!navigator.onLine) { el.innerHTML = `${icon("wifioff")}<span>${pending ? "Offline — will sync" : "Offline"}</span>`; el.className = "chip warn"; }
  else if (pending) { el.innerHTML = `${icon("wifi", { animate: true })}<span>Syncing…</span>`; el.className = "chip warn"; }
  else { el.innerHTML = `${icon("wifi")}<span>Synced</span>`; el.className = "chip ok"; }
}
window.addEventListener("online", updateSync);
window.addEventListener("offline", updateSync);

// =============================================================== shell + navigation
function navBtn(k) {
  return `<button class="nav" data-tab="${k}"><span class="ic">${navIcon(k)}</span><span class="lb">${esc(TABS[k].title)}</span><span class="bd" data-bd="${k}"></span></button>`;
}
function mobilePrimary(vis) {
  return ["home", ...MOBILE_PRIORITY.filter(k => vis.includes(k)).slice(0, 3)];
}

function renderShell() {
  const p = state.profile, vis = visibleTabs(), ini = esc((p.name || "?").trim().charAt(0).toUpperCase());
  const groups = NAV.map(g => {
    const items = g.tabs.filter(k => vis.includes(k));
    return items.length ? `${g.group ? `<div class="grp">${esc(g.group)}</div>` : ""}${items.map(navBtn).join("")}` : "";
  }).join("");
  const prim = mobilePrimary(vis);
  shell(`<div class="layout">
    <aside class="side"><div class="brandrow">${logoImg()}<div><b>${APP_NAME}</b><small>${esc(state.company?.name || COMPANY_NAME)}</small></div></div>
      <nav id="sideNav">${groups}</nav>
      <div class="usercard"><div class="avatar">${ini}</div><div class="uc"><b>${esc(p.name)}</b><small>${esc(p.role)}</small></div><button id="btnOut">Log out</button></div>
      <div class="ver">${APP_NAME} v${APP_VERSION}</div></aside>
    <div class="mainwrap"><div class="stickytop"><header class="topbar">${logoImg("sm")}<h1 id="pageTitle"></h1><span class="spacer"></span><button class="calcbtn" id="btnCalc" title="Calculator" aria-label="Calculator">${icon("calculator", { size: 20 })}</button>
      <span class="chip" id="sync"></span>
      ${level("calls") >= 2 ? `<button class="callpill" id="btnCall" aria-label="Call staff to the cabin">${icon("bell", { size: 18 })}<span>Call</span></button>` : ""}
      <button class="avatar btn" id="btnMore" aria-label="Menu">${ini}</button></header>
      <div id="notif" hidden></div></div>
      <main id="view"></main></div>
    <nav class="bottom" id="bottomNav">${prim.map(k => `<button class="bn" data-tab="${k}"><span class="ic">${navIcon(k)}</span><span class="bl">${esc(k === "clock" ? "Check in" : TABS[k].title)}</span><span class="bd" data-bd="${k}"></span></button>`).join("")}
      <button class="bn" data-more="1"><span class="ic">${icon("menu")}</span><span class="bl">More</span></button></nav>
    <button class="fab" id="fab" hidden aria-label="Add new">${icon("plus")}</button></div>`);
  $("#app").onclick = e => {
    const b = e.target.closest("[data-tab]");
    if (b) go(b.dataset.tab);
    else if (e.target.closest("#btnCalc")) openCalculator();
    else if (e.target.closest("#btnCall")) openCallSheet();
    else if (e.target.closest("[data-more]") || e.target.closest("#btnMore")) openMore();
  };
  $("#btnOut").onclick = requestLogout;
  updateSync(); updateBadges(); updateNotif();
}

function go(k, thenNew = false) {
  if (state.page && state.page.dirty && $("#view")?.contains(state.page.el)) {
    askConfirm("Leave without saving?", "<p>What you typed has not been saved.</p>", "Leave", true).then(ok => { if (ok) { state.page.dirty = false; go(k, thenNew); } });
    return;
  }
  state.page = null; document.body.classList.remove("formopen");
  state.tab = k; state.search = ""; renderTab();
  window.scrollTo?.(0, 0);
  if (thenNew) openRecord(k, null);
}

// ---- notification bar: "1 new announcement"
const annKey = () => "br.annSeen." + state.user.uid;
function newAnnouncements() {
  const seen = num(pref(annKey(), String(Date.now() - 14 * 864e5)));       // first time: anything from the last 2 weeks
  return (state.data.announcements || []).filter(a => a._ts > seen && a.createdBy !== state.user.uid);
}
function markAnnouncementsSeen() { setPref(annKey(), String(Date.now())); updateNotif(); }
function updateNotif() {
  const el = $("#notif"); if (!el) return;
  const n = state.tab === "announcements" ? [] : newAnnouncements();
  if (!n.length) { el.innerHTML = ""; el.hidden = true; return; }
  const latest = [...n].sort((a, b) => b._ts - a._ts)[0];
  el.hidden = false;
  el.innerHTML = `<div class="notif">${icon("announce")}<span><b>${n.length} new announcement${n.length > 1 ? "s" : ""}</b> — ${esc(latest.title)}</span>
    <button type="button" id="notifView">View</button><button type="button" class="ghost" id="notifX" aria-label="Dismiss">${icon("x")}</button></div>`;
  $("#notifView").onclick = () => go("announcements");
  $("#notifX").onclick = markAnnouncementsSeen;
}

function updateBadges() {
  document.querySelectorAll("[data-bd]").forEach(el => {
    const t = TABS[el.dataset.bd]; const n = t?.badge ? t.badge(state.data[el.dataset.bd] || []) : 0;
    el.textContent = n > 0 ? String(n) : "";
  });
}

function openMore() {
  const vis = visibleTabs(), pinned = new Set(mobilePrimary(vis)), p = state.profile;
  const tile = k => `<button class="mtile" data-go="${k}"><span class="mic">${navIcon(k)}</span><span class="mlb">${esc(TABS[k].title)}</span></button>`;
  const groups = NAV.filter(g => g.group).map(g => {
    const items = g.tabs.filter(k => vis.includes(k) && !pinned.has(k));
    return items.length ? `<div class="mgrp">${esc(g.group)}</div><div class="mgrid">${items.map(tile).join("")}</div>` : "";
  }).join("");
  const toolsHtml = `<div class="mgrp">Tools</div><div class="mgrid"><button class="mtile" data-calc="1"><span class="mic">${icon("calculator")}</span><span class="mlb">Calculator</span></button></div>`;
  const m = modal(`<div class="mhead"><div class="avatar">${esc((p.name || "?").trim().charAt(0).toUpperCase())}</div>
      <div class="mwho"><b>${esc(p.name)}</b><small>${esc(p.role)}</small></div><button class="ghost" id="mClose" aria-label="Close">${icon("x")}</button></div>
    ${toolsHtml}${groups}
    <div class="mlist">${vis.includes("settings") ? `<button data-go="settings"><span class="mic">${navIcon("settings")}</span><span>Settings</span></button>` : ""}
      <button class="mout" id="mLogout"><span class="mic">${icon("logout")}</span><span>Log out</span></button></div>
    <p class="mver">${APP_NAME} v${APP_VERSION}</p>`, "moresheet");
  m.el.onclick = e => { if (e.target.closest("[data-calc]")) { m.close(); openCalculator(); return; } const b = e.target.closest("[data-go]"); if (b) { m.close(); go(b.dataset.go); } };
  $("#mClose", m.el).onclick = m.close;
  $("#mLogout", m.el).onclick = () => { m.close(); requestLogout(); };
}

// Calculator: its own window on computers; a sheet on phones (or if the computer blocks pop-up windows).
function openCalculator() {
  const phone = !!window.BR_ANDROID || !!window.matchMedia?.("(max-width: 900px)").matches;
  if (!phone) {
    try {
      const w = window.open("calculator.html", "br_calc", `popup=yes,width=360,height=620,left=${Math.max(0, (screen.availWidth || 1200) - 400)},top=80`);
      if (w) { try { w.focus(); } catch (e) { /* ignore */ } return; }
    } catch (e) { /* fall through to the sheet */ }
  }
  const m = modal(`<div class="mhead"><div class="mwho"><b>${icon("calculator", { size: 20 })} Calculator</b><small>Type on the keyboard, or tap the keys.</small></div><button class="ghost" id="calcX" aria-label="Close">${icon("x")}</button></div>
    <iframe class="calcframe" src="calculator.html?embed=1" title="Calculator"></iframe>`, "calcsheet");
  $("#calcX", m.el).onclick = m.close;
  const f = m.el.querySelector("iframe");
  f.addEventListener("load", () => { try { f.contentWindow.focus(); } catch (e) { /* ignore */ } });
}

// One-tap "call someone to the cabin" from any screen (phones).
function openCallSheet() {
  const m = modal(`<div class="mhead"><div class="mwho"><b>${icon("bell", { size: 20 })} Call to cabin</b><small>Pick a person. Their screen shows your message and rings.</small></div>
      <button class="ghost" id="csX" aria-label="Close">${icon("x")}</button></div>
    <label>Message<input id="callMsg" maxlength="120" value="${esc(DEFAULT_CALL_MSG)}" autocomplete="off"></label>
    <div id="callList" class="calllist"></div>`, "callsheet");
  const onClick = e => {
    const call = e.target.closest("[data-call]"), cancel = e.target.closest("[data-cancel]");
    if (call) placeCall(call.dataset.call);
    else if (cancel) F.updateDoc(F.doc(db, "calls", cancel.dataset.cancel), { status: "cancelled", closedAt: F.serverTimestamp() }).catch(err => toast(errText(err), true));
  };
  m.el.onclick = onClick;
  $("#csX", m.el).onclick = m.close;
  drawCalls();
}

function requestLogout() {
  const s = state.openSession;
  if (!s) { signOutNow(); return; }
  const m = modal(`<h2>You are checked in</h2><p class="muted">Checked in at ${esc(fmtTime(s._in))}. Do you want to check out before you log out?</p>
    <div class="actions"><button class="primary" id="lo1">Check out and log out</button><button id="lo2">Log out only</button><button id="lo3">Cancel</button></div>`);
  $("#lo1", m.el).onclick = () => { checkOut(); m.close(); setTimeout(() => signOutNow(), 150); };
  $("#lo2", m.el).onclick = () => { m.close(); signOutNow(); };
  $("#lo3", m.el).onclick = m.close;
}

const VIEWS = { enquiries: () => renderEnquiries(), attendance: () => renderAttendance(), calls: () => renderCalls(), home: () => renderHome(), clock: () => renderClock(), roles: () => renderRoles(), updates: () => renderUpdates(), company: () => { state.companyDirty = false; renderCompany(); }, settings: () => renderSettings() };

function renderTab() {
  clearTimers(); state.page = null; document.body.classList.remove("formopen");
  document.querySelectorAll("[data-tab]").forEach(b => b.classList.toggle("active", b.dataset.tab === state.tab));
  document.body.classList.toggle("on-calls", state.tab === "calls");
  if (state.tab !== "timesheets") { state.attUnsub?.(); state.attUnsub = null; }
  const k = state.tab, t = TABS[k];
  $("#pageTitle").innerHTML = `${navIcon(k)}<span>${esc(t.title)}</span>`;
  if (k === "announcements") markAnnouncementsSeen(); else updateNotif();
  $("#fab").hidden = true;
  if (t.custom && VIEWS[t.custom]) { VIEWS[t.custom](); return; }
  if (t.custom === "doc" || t.custom === "users" || t.col) { renderListShell(k); return; }
}

// =============================================================== generic list view
function canAdd(k) {
  const t = TABS[k];
  if (t.readonly) return false;
  return k === "users" ? level("users") >= 2 : level(t.mod) >= 2;
}

function renderListShell(k) {
  const t = TABS[k], add = canAdd(k);
  $("#view").innerHTML = `<div class="bar"><input id="search" type="search" placeholder="Search…" autocomplete="off">
      ${add ? `<button class="primary" id="btnNew">${icon("plus")} New</button>` : ""}
      ${k !== "users" ? `<button id="btnCsv">Export CSV</button>` : ""}
      ${k === "users" && level("users") >= 2 ? `<button id="btnClearOff">Clear disabled accounts</button>` : ""}
    </div><div id="summary" class="muted"></div><div id="list"></div><div id="more"></div>`;
  $("#fab").hidden = !add;
  $("#fab").onclick = () => openRecord(k, null);
  $("#search").oninput = e => { state.search = e.target.value; renderList(); };
  if ($("#btnNew")) $("#btnNew").onclick = () => openRecord(k, null);
  if ($("#btnCsv")) $("#btnCsv").onclick = exportCurrent;
  if ($("#btnClearOff")) $("#btnClearOff").onclick = clearDisabledAccounts;
  $("#list").onclick = e => {
    const el = e.target.closest("[data-id]"); if (!el || t.readonly) return;
    openRecord(k, (state.data[k] || []).find(r => r.id === el.dataset.id));
  };
  renderList();
}

function visibleRows(k) {
  const t = TABS[k]; let rows = state.data[k] || [];
  const s = state.search.trim().toLowerCase();
  if (s) rows = rows.filter(r => t.searchKeys.map(x => r[x]).join(" ").toLowerCase().includes(s));
  return rows;
}

const cellVal = (c, r) => String(c.val ? c.val(r) : c.fmt ? c.fmt(r[c.key]) : (r[c.key] ?? ""));
const cellHtml = (c, r) => (c.badge ? badge(cellVal(c, r)) : esc(cellVal(c, r)).replace(/\n/g, " ").slice(0, 160));

function renderList() {
  const k = state.tab; if (!k || !$("#list") || !TABS[k]?.col) return;
  const t = TABS[k], all = state.data[k], rows = visibleRows(k);
  if (!all) {
    const er = state.dataErr[k];
    $("#list").innerHTML = er ? `<div class="empty">Could not load ${esc(TABS[k].title)}.<br><small class="muted">${esc(errText(er))}</small><div class="actions" style="justify-content:center;margin-top:.8rem"><button type="button" id="retryList">Try again</button></div></div>` : `<div class="empty">${spin()}</div>`;
    if (er && $("#retryList")) $("#retryList").onclick = () => { delete state.dataErr[k]; renderList(); listen(k); };
    $("#summary").textContent = ""; return;
  }
  if (!rows.length) { $("#list").innerHTML = `<div class="empty">${all.length ? "Nothing matches your search." : t.readonly ? "Nothing here yet." : "Nothing here yet. Tap “New” to add the first one."}</div>`; }
  else {
    const titleCol = t.cols.find(c => c.key === t.titleKey) || t.cols[0];
    const rest = t.cols.filter(c => c !== titleCol);
    $("#list").innerHTML = `<table class="grid"><thead><tr>${t.cols.map(c => `<th>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${
      rows.map(r => `<tr data-id="${esc(r.id)}" class="${r._pending ? "pending" : ""}">${t.cols.map(c => { const v = cellVal(c, r); return `<td${/^\d{4}-\d{2}-\d{2}$|^\d{2}\/\d{2}\/\d{4}$/.test(v.trim()) ? ' class="nw"' : ""}>${cellHtml(c, r)}</td>`; }).join("")}</tr>`).join("")}</tbody></table>
      <div class="cards">${rows.map(r => `<div class="rowcard ${r._pending ? "pending" : ""}" data-id="${esc(r.id)}"><div class="t">${esc(cellVal(titleCol, r)) || "—"}</div>${
        rest[0] ? `<div class="m">${cellHtml(rest[0], r)}</div>` : ""}<div class="kv">${rest.slice(1).map(c => { const v = cellHtml(c, r); return v ? `<span><b>${esc(c.label)}</b>${v}</span>` : ""; }).join("")}</div></div>`).join("")}</div>`;
  }
  $("#summary").textContent = [`${rows.length} record(s)`, t.summary?.(rows)].filter(Boolean).join("  ·  ");
  const limited = t.limit && !(k === "timesheets" && ownOnly("timesheets")) && all.length >= (state.limits[k] || t.limit);
  $("#more").innerHTML = limited ? `<p><button id="btnMore">Load older records</button></p>` : "";
  if (limited) $("#btnMore").onclick = () => { state.limits[k] = (state.limits[k] || t.limit) + t.limit; listen(k); };
}

function exportCurrent() {
  const k = state.tab, t = TABS[k], rows = visibleRows(k);
  if (t.fields) {
    const extra = (t.extraCols || []).filter(c => c.val);
    csvDownload(t.col, [...t.fields.map(f => f.label), ...extra.map(c => c.label), "Entered by"],
      rows.map(r => [...t.fields.map(f => r[f.key] ?? ""), ...extra.map(c => c.val(r)), r.createdByName ?? ""]));
  } else if (t.cols) {
    csvDownload(t.col, t.cols.map(c => c.label), rows.map(r => t.cols.map(c => cellVal(c, r))));
  }
}

function openRecord(k, rec) {
  const t = TABS[k];
  if (!rec && !canAdd(k)) return;
  if (t.custom === "doc") return openDoc(k, rec);
  if (t.custom === "users") return openUser(rec);
  openForm(k, rec);
}

// =============================================================== generic record form
function dataLists() {
  return `<datalist id="custList">${uniq((state.data.customers || []).map(c => c.name)).map(n => `<option value="${esc(n)}">`).join("")}</datalist>
    <datalist id="siteList">${uniq([...(state.data.sites || []).map(s => s.name), ...["timesheets", "expenses", "issues"].flatMap(k => (state.data[k] || []).map(r => r.site))]).sort().map(n => `<option value="${esc(n)}">`).join("")}</datalist>`;
}

const customerNames = () => uniq((state.data.customers || []).map(c => String(c.name || "").trim()).filter(Boolean)).sort((a, b) => a.localeCompare(b));
const canPickCustomer = () => level("customers") >= 1 && !!state.data.customers;
// a drop-down of the people saved in the Customers tab (plain text only if this role cannot see that tab)
function customerControl(attrs, val, lock) {
  if (!canPickCustomer()) return `<input ${attrs} type="text" autocomplete="off" value="${esc(val)}" ${lock}>`;
  const names = customerNames(), cur = String(val || "").trim();
  const all = cur && !names.includes(cur) ? [cur, ...names] : names;
  return `<select ${attrs} ${lock}><option value="">${all.length ? "— choose a customer —" : "— no customers yet —"}</option>${all.map(n => `<option value="${esc(n)}" ${n === cur ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>`;
}

function fieldHtml(f, val, ro) {
  const name = `name="${f.key}"`, lock = ro || f.lock?.() ? "disabled" : "";
  let ctl;
  if (f.type === "textarea") ctl = `<textarea ${name} rows="3" ${lock}>${esc(val)}</textarea>`;
  else if (f.type === "select") ctl = `<select ${name} ${lock}>${f.options.map(o => {
    const [v, l] = Array.isArray(o) ? o : [o, o];
    return `<option value="${esc(v)}" ${String(v) === String(val) ? "selected" : ""}>${esc(l)}</option>`;
  }).join("")}</select>`;
  else if (f.type === "number") ctl = `<input ${name} type="number" step="any" inputmode="decimal" value="${esc(val)}" ${lock}>`;
  else if (f.type === "date") ctl = `<input ${name} type="date" value="${esc(val)}" ${lock}>`;
  else if (f.type === "site") ctl = `<input ${name} type="text" list="siteList" autocomplete="off" value="${esc(val)}" ${lock}>`;
  else if (f.type === "customer") ctl = customerControl(name, val, lock) + (canPickCustomer() && !lock ? `<small class="muted">Not in the list? Add them in the Customers tab first.</small>` : "");
  else ctl = `<input ${name} type="text" value="${esc(val)}" ${lock}>`;
  return `<label class="${f.wide ? "wide" : ""}">${esc(f.label)}${f.required ? " *" : ""}${ctl}</label>`;
}

function openForm(k, rec, prefill) {
  const t = TABS[k], isNew = !rec, ro = !isNew && level(t.mod) < 2 || isNew && level(t.mod) < 2;
  const valFor = f => rec ? (rec[f.key] ?? "") : (prefill && f.key in prefill ? prefill[f.key] : f.def ? f.def() : (f.type === "select" ? (Array.isArray(f.options[0]) ? f.options[0][0] : f.options[0]) : ""));
  const m = pageForm(`<form id="recForm"><h2>${ro ? esc(t.single) : (isNew ? "New " : "Edit ") + esc(String(t.single).toLowerCase())}</h2>
    <div class="formgrid">${t.fields.map(f => fieldHtml(f, valFor(f), ro)).join("")}</div>${dataLists()}
    ${rec?.lat ? `<p class="muted"><small>${icon("sites", { size: 15 })} Location recorded: <a href="https://maps.google.com/?q=${esc(rec.lat)},${esc(rec.lng)}" target="_blank" rel="noopener">view on map</a></small></p>` : ""}
    <div class="actions">${ro ? "" : `<button class="primary">Save</button>`}<button type="button" id="mCancel">${ro ? "Close" : "Cancel"}</button>
    ${!isNew && canDel(t.mod) ? `<button type="button" class="danger" id="mDel">Delete</button>` : ""}</div></form>`);
  const pick = m.el.querySelector('select[name="customer"], select[name="client"]');
  if (pick) pick.onchange = () => {
    const c = (state.data.customers || []).find(x => x.name === pick.value); if (!c) return;
    const fill = (n, v) => { const el = m.el.querySelector(`[name="${n}"]`); if (el && !el.disabled && !el.value.trim() && v) el.value = v; };
    fill("phone", c.phone); fill("address", c.address);
  };
  $("#mCancel", m.el).onclick = m.close;
  if ($("#mDel", m.el)) $("#mDel", m.el).onclick = () => {
    if (!confirm("Delete this record?")) return;
    F.deleteDoc(F.doc(db, t.col, rec.id)).catch(e => toast(errText(e), true));
    m.close();
  };
  $("#recForm", m.el).onsubmit = e => {
    e.preventDefault();
    if (ro) return;
    const vals = {};
    for (const f of t.fields) {
      const el = m.el.querySelector(`[name="${f.key}"]`);
      let v = el.value.trim();
      if (f.type === "number" || f.num) v = num(v);
      if (f.required && !v && v !== 0) { toast(`Please fill in: ${f.label}`, true); el.focus(); return; }
      vals[f.key] = v;
    }
    const uid = state.user.uid;
    // not awaited on purpose: offline, the save is kept on the device and sent later
    if (isNew) {
      const payload = { ...vals, createdAt: F.serverTimestamp(), createdBy: uid, createdByName: state.profile.name };
      if (t.col === "timesheets") payload.uid = uid;
      F.addDoc(F.collection(db, t.col), payload).catch(err => toast(errText(err), true));
    } else {
      F.updateDoc(F.doc(db, t.col, rec.id), { ...vals, updatedAt: F.serverTimestamp(), updatedBy: uid }).catch(err => toast(errText(err), true));
    }
    m.close();
  };
}

// =============================================================== check-in / check-out
const lastSiteKey = () => "br.lastSite." + state.user.uid;
const autoOn = () => isField() && state.company?.autoCheckIn !== "No" && pref("br.auto." + state.user.uid, "1") === "1";
const typing = () => { const a = document.activeElement; return !!(a && a.closest?.("#view") && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); };

async function getPos(onlyIfGranted) {
  if (!navigator.geolocation) return null;
  try {
    if (onlyIfGranted) { const p = await navigator.permissions?.query?.({ name: "geolocation" }); if (p?.state !== "granted") return null; }
  } catch (e) { return null; }
  return new Promise(res => navigator.geolocation.getCurrentPosition(
    p => res({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy) }), () => res(null),
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }));
}

async function startSession({ auto = false, site } = {}) {
  if (state.openSession || state.starting || !state.user || !state.profile) return;
  state.starting = true;
  const uid = state.user.uid, prof = state.profile;
  const pos = await getPos(auto);
  if (state.user?.uid !== uid) { state.starting = false; return; }          // logged out while locating
  const rec = { employee: prof.name, workDate: today(), site: site ?? pref(lastSiteKey(), ""), task: auto ? "Auto check-in at sign-in" : "Check in/out",
    status: "Present", hours: 0, inAt: new Date(), outAt: null, open: true, source: auto ? "auto" : "manual", uid,
    createdAt: F.serverTimestamp(), createdBy: uid, createdByName: prof.name };
  if (pos) Object.assign(rec, { lat: pos.lat, lng: pos.lng, acc: pos.acc });
  F.addDoc(F.collection(db, "timesheets"), rec).catch(e => toast(errText(e), true));
  setTimeout(() => { state.starting = false; }, 1500);
}

function checkOut() {
  const s = state.openSession; if (!s) return;
  const out = new Date(), hours = Math.round(((out - (s._in || out)) / 36e5) * 100) / 100;
  F.updateDoc(F.doc(db, "timesheets", s.id), { outAt: out, open: false, hours, updatedAt: F.serverTimestamp(), updatedBy: state.user.uid })
    .catch(e => toast(errText(e), true));
  toast(`Checked out · ${hours} h today`);
}

async function autoCheckIn() {
  if (!autoOn()) return;
  const s = state.openSession;
  if (s) {
    if (s._in && localIso(s._in) >= today()) return;                       // already checked in today
    F.updateDoc(F.doc(db, "timesheets", s.id), { open: false, needsReview: true, task: "Forgot to check out - please review",
      updatedAt: F.serverTimestamp(), updatedBy: state.user.uid }).catch(() => {});
    state.openSession = null;
  }
  await startSession({ auto: true });
  toast(`Checked in at ${fmtTime(new Date())}`);
}

function elapsedText(s) { const mins = Math.max(0, Math.floor((Date.now() - (s._in || new Date())) / 60000)); return `${Math.floor(mins / 60)}h ${mins % 60}m`; }

function checkInCard(big) {
  if (!isField() || level("timesheets") < 2) return "";
  const s = state.openSession;
  if (s) return `<div class="checkin"><b>${icon("check")} Checked in</b><div class="clockbig">since ${esc(fmtTime(s._in))} · <span id="elapsed">${elapsedText(s)}</span></div>
    <label>Project<input id="ciSite" list="siteList" autocomplete="off" value="${esc(s.site || "")}" placeholder="Where are you working?"></label>
    <button id="ciSave" type="button">Save project</button><button class="danger ${big ? "huge" : ""}" id="ciOut" type="button">Check out</button>${dataLists()}</div>`;
  return `<div class="checkin"><b>${icon("clock")} Not checked in</b>
    <label>Project<input id="ciSite" list="siteList" autocomplete="off" value="${esc(pref(lastSiteKey(), ""))}" placeholder="Where are you working?"></label>
    <button class="primary ${big ? "huge" : ""}" id="ciIn" type="button">Check in now</button>${dataLists()}<small>Your location is recorded if you allow it.</small></div>`;
}

function wireCheckIn(root) {
  const q = s => root.querySelector(s);
  q("#ciIn")?.addEventListener("click", async e => {
    e.target.disabled = true; const site = q("#ciSite").value.trim(); setPref(lastSiteKey(), site);
    await startSession({ site }); toast("Checked in");
  });
  q("#ciOut")?.addEventListener("click", checkOut);
  q("#ciSave")?.addEventListener("click", () => {
    const site = q("#ciSite").value.trim(); setPref(lastSiteKey(), site);
    F.updateDoc(F.doc(db, "timesheets", state.openSession.id), { site }).catch(e => toast(errText(e), true)); toast("Project saved");
  });
  if (state.openSession && q("#elapsed")) state.timers.push(setInterval(() => { const el = q("#elapsed"); if (el && state.openSession) el.textContent = elapsedText(state.openSession); }, 30000));
}

function renderClock() {
  if (typing()) return;
  clearTimers();
  const mine = (state.data.timesheets || []).filter(r => r.uid === state.user.uid && r.workDate === today());
  $("#view").innerHTML = `<div class="card sec">${checkInCard(true)}</div>
    <div class="card sec"><h3>Today</h3>${mine.length ? mine.map(r => `<div class="note"><b>${esc(fmtTime(r._in))}${r._out ? " – " + esc(fmtTime(r._out)) : " – now"} · ${money(r.hours)} h</b>${esc(r.site || "No project")} ${r.needsReview ? `· ${icon("alert", { size: 15 })} needs review` : ""}</div>`).join("") : `<p class="muted">No check-ins yet today.</p>`}</div>
    <p class="muted"><small>Signing in checks you in automatically (you can turn this off in Settings). If you forget to check out, tell your supervisor — the entry is flagged for review.</small></p>`;
  wireCheckIn($("#view"));
}

// =============================================================== attendance: daily sheet for workers
// Each worker is a separate record (full name + phone). Every day the supervisor picks the project the worker is on, THEN taps Present
// (or Absent) and may add a note such as "Late, came at 12:30". The month can be exported as an Excel sheet or a PDF.
// Workers and daily marks are stored in the existing "timesheets" collection (kind "worker" / "attendance"), so no extra database rule is needed.
const ATT_NOTES = ["Half day", "Late – came at ", "Left early at ", "Overtime", "Sick leave"];
const OTHER = "__other__";
const attId = (date, wid) => `att_${date}_${wid}`;
const canUseSheet = () => level("timesheets") >= 1 && !ownOnly("timesheets");
const canMark = () => level("timesheets") >= 2 && !ownOnly("timesheets");
const pad2 = n => String(n).padStart(2, "0");
const dayMonth = iso => `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}`;                // 28/11
const relDay = iso => {
  const a = new Date(iso + "T00:00:00"), b = new Date(today() + "T00:00:00"), n = Math.round((a - b) / 86400000);
  return n === 0 ? "Today" : n === -1 ? "Yesterday" : n === 1 ? "Tomorrow" : n < 0 ? `${-n} days ago` : `In ${n} days`;
};
const CHEV_L = () => lockSvg('<path d="m15 18-6-6 6-6"/>', 22), CHEV_R = () => lockSvg('<path d="m9 18 6-6-6-6"/>', 22);
const phoneDigits = v => String(v || "").replace(/\D/g, "");
const projectNames = () => uniq((state.data.sites || []).map(s => String(s.name || "").trim()).filter(Boolean)).sort((a, b) => a.localeCompare(b));
const byName = (a, b) => String(a.name).localeCompare(String(b.name));

function watchWorkers() {
  state.workersUnsub?.(); state.workersUnsub = null; state.workers = null; state.workersErr = null;
  if (!canUseSheet()) return;
  const gen = authGeneration;
  state.workersUnsub = F.onSnapshot(F.query(F.collection(db, "timesheets"), F.where("kind", "==", "worker")), snap => {
    if (gen !== authGeneration) return;
    state.workersErr = null;
    state.workers = snap.docs.map(d => ({ ...d.data(), id: d.id })).filter(w => w.active !== false).sort(byName);
    if (state.tab === "timesheets") drawAttendance();
  }, err => { state.workersErr = err; state.workers = state.workers || []; if (state.tab === "timesheets") drawAttendance(); });
}
function watchAttDate(date) {
  state.attUnsub?.(); state.attUnsub = null; state.attRows = null; state.attFor = date;
  if (!canUseSheet()) return;
  const gen = authGeneration;
  state.attUnsub = F.onSnapshot(F.query(F.collection(db, "timesheets"), F.where("workDate", "==", date)), snap => {
    if (gen !== authGeneration || state.attFor !== date) return;
    state.attRows = snap.docs.map(d => ({ ...d.data(), id: d.id })).filter(r => r.kind === "attendance");
    if (state.tab === "timesheets") drawAttendance();
  }, () => { state.attRows = state.attRows || []; });
}
function stopAttendance() {
  state.workersUnsub?.(); state.attUnsub?.(); state.workersUnsub = state.attUnsub = null;
  state.workers = null; state.attRows = null; state.attFor = null; state.attDate = null; state.attDraft = {}; state.workersErr = null;
}

function renderAttendance() {
  if (typing()) return;
  clearTimers();
  state.attMode = canUseSheet() ? (state.attMode || "sheet") : "log";
  if (!state.attDraft) state.attDraft = {};
  if (canUseSheet()) { if (!state.attDate) state.attDate = today(); if (state.attFor !== state.attDate || !state.attUnsub) watchAttDate(state.attDate); }
  $("#view").innerHTML = `${canUseSheet() ? `<div class="seg attmode"><button data-mode="sheet">Daily attendance</button><button data-mode="log">Check-in log</button></div>` : ""}<div id="attBody"></div>`;
  $("#view").onclick = attClick;
  $("#view").onchange = attChange;
  $("#view").removeEventListener("click", attPick); $("#view").addEventListener("click", attPick);
  drawAttendance();
}

function attClick(e) {
  const mode = e.target.closest("[data-mode]");
  if (mode) { state.attMode = mode.dataset.mode; drawAttendance(); return; }
  const st = e.target.closest("[data-st]");
  if (st) { tapStatus(st.closest("[data-w]").dataset.w, st.dataset.st); return; }
  const day = e.target.closest("[data-day]");
  if (day) { setAttDate(day.dataset.day === "today" ? today() : addDays(state.attDate, +day.dataset.day)); return; }
  if (e.target.closest("#attAll")) { openMarkAll(); return; }
  if (e.target.closest("#attAdd")) { openWorkerForm(null); return; }
  if (e.target.closest("#attManage")) { openManageWorkers(); return; }
  if (e.target.closest("#attExport")) { openAttendanceExport(); return; }
  if (e.target.closest("#logCsv")) { exportCheckins(); return; }
  if (e.target.closest("#logNew")) { openForm("timesheets", null); return; }
  const row = e.target.closest("[data-id]");
  if (row) { const rec = (state.data.timesheets || []).find(r => r.id === row.dataset.id); if (rec) openForm("timesheets", rec); }
}
function attPick(e) {
  const pick = e.target.closest?.(".dpick"); if (!pick) return;
  const inp = pick.querySelector("input"); try { inp.showPicker?.(); } catch (err) { /* the browser opens it itself */ }
}
function attChange(e) {
  const t = e.target; if (!t) return;
  if (t.id === "attDate") { t.blur(); setAttDate(t.value || today()); return; }
  const row = t.closest?.("[data-w]"); if (!row) return;
  const wid = row.dataset.w;
  if (t.matches("[data-proj]")) pickProject(wid, t.value);
  else if (t.matches("[data-projother]")) pickProjectText(wid, t.value.trim());
  else if (t.matches("[data-note]")) saveWorkerNote(wid, t.value.trim());
}
function setAttDate(d) { state.attDate = d; watchAttDate(d); drawAttendance(); }

const draftKey = wid => `${state.attDate}_${wid}`;
// what the project boxes of one worker currently say (saved mark first, otherwise what the supervisor has picked so far)
function rowProject(wid) {
  const rec = (state.attRows || []).find(r => r.workerId === wid), dr = (state.attDraft || {})[draftKey(wid)] || {};
  if (rec && rec.status === "Present" && (rec.site || rec.siteOther)) return rec.siteOther ? { proj: OTHER, text: rec.site || "" } : { proj: rec.site, text: "" };
  return { proj: dr.proj || "", text: dr.text || "" };
}
const projReady = p => !!p.proj && (p.proj !== OTHER || !!p.text.trim());
const siteFields = p => (p.proj === OTHER ? { site: p.text.trim(), siteOther: true } : { site: p.proj, siteOther: false });

function pickProject(wid, v) {
  if (!canMark()) return;
  const rec = (state.attRows || []).find(r => r.workerId === wid), dr = state.attDraft[draftKey(wid)] = { proj: v, text: (state.attDraft[draftKey(wid)] || {}).text || "" };
  if (rec && rec.status === "Present") {
    if (!v) { toast("Choose a project for this worker.", true); drawAttendance(); return; }
    const keepText = v === OTHER ? (rec.siteOther ? rec.site || "" : "") : "";
    dr.text = keepText;
    saveAtt(wid, v === OTHER ? { site: keepText, siteOther: true } : { site: v, siteOther: false });
  }
  drawAttendance();
}
function pickProjectText(wid, text) {
  if (!canMark()) return;
  const dr = state.attDraft[draftKey(wid)] = { proj: OTHER, text };
  const rec = (state.attRows || []).find(r => r.workerId === wid);
  if (rec && rec.status === "Present") saveAtt(wid, { site: text, siteOther: true });
  drawAttendance();
}

function attData(wid, extra) {
  const w = (state.workers || []).find(x => x.id === wid), date = state.attDate, uid = state.user.uid;
  const existing = (state.attRows || []).find(r => r.workerId === wid);
  const data = { kind: "attendance", workDate: date, workerId: wid, employee: w?.name || existing?.employee || "", workerPhone: w?.phone || existing?.workerPhone || "",
    ...extra, updatedAt: F.serverTimestamp(), updatedBy: uid, updatedByName: state.profile.name };
  if (!existing) Object.assign(data, { addedAt: F.serverTimestamp(), addedBy: uid, addedByName: state.profile.name });   // no "createdAt": keeps these out of the check-in list
  return data;
}
const saveAtt = (wid, extra) => F.setDoc(F.doc(db, "timesheets", attId(state.attDate, wid)), attData(wid, extra), { merge: true }).catch(err => toast(errText(err), true));

function tapStatus(wid, status) {
  if (!canMark()) return;
  if (status === "Absent") { saveAtt(wid, { status: "Absent", site: "", siteOther: false }); return; }
  const p = rowProject(wid);
  if (!projReady(p)) {
    toast(p.proj === OTHER ? "Type the project name first, then tap Present." : "Choose the project first, then tap Present.", true);
    const row = document.querySelector(`.attrow[data-w="${CSS.escape(wid)}"]`), box = row?.querySelector(p.proj === OTHER ? "[data-projother]" : "[data-proj]");
    if (box) { box.classList.remove("shake"); void box.offsetWidth; box.classList.add("shake"); box.focus(); }
    return;
  }
  saveAtt(wid, { status: "Present", ...siteFields(p) });
}
function saveWorkerNote(wid, notes) {
  if (!canMark() || !(state.attRows || []).some(r => r.workerId === wid)) return;
  saveAtt(wid, { notes });
}

function projectSelectHtml(proj, text, enabled, cls) {
  const names = projectNames(), list = proj && proj !== OTHER && !names.includes(proj) ? [proj, ...names] : names;
  return `<select data-proj class="${proj ? "" : "need"} ${cls || ""}" ${enabled ? "" : "disabled"} aria-label="Project"><option value="">Select project…</option>${list.map(n => `<option value="${esc(n)}" ${n === proj ? "selected" : ""}>${esc(n)}</option>`).join("")}<option value="${OTHER}" ${proj === OTHER ? "selected" : ""}>Other…</option></select>${
    proj === OTHER ? `<input data-projother maxlength="60" autocomplete="off" class="${text ? "" : "need"}" placeholder="Type the project / site name" value="${esc(text)}" ${enabled ? "" : "disabled"}>` : ""}`;
}

function openMarkAll() {
  if (!canMark()) return;
  const todo = (state.workers || []).filter(w => !(state.attRows || []).some(r => r.workerId === w.id));
  if (!todo.length) { toast("Everyone is already marked."); return; }
  const m = modal(`<h2>Mark everyone present</h2><p class="muted">${todo.length} worker${todo.length > 1 ? "s are" : " is"} not marked yet. Which project are they working on?</p>
    <div class="maproj">${projectSelectHtml("", "", true)}</div><div class="err" id="maErr"></div>
    <div class="actions"><button class="primary" id="maGo">Mark ${todo.length} present</button><button type="button" id="maNo">Cancel</button></div>`);
  let proj = "", text = "";
  const box = $(".maproj", m.el), redraw = () => { box.innerHTML = projectSelectHtml(proj, text, true); };
  m.el.addEventListener("change", e => {
    if (e.target.matches("[data-proj]")) { proj = e.target.value; if (proj !== OTHER) text = ""; redraw(); }
    else if (e.target.matches("[data-projother]")) text = e.target.value.trim();
  });
  $("#maNo", m.el).onclick = m.close;
  $("#maGo", m.el).onclick = () => {
    const other = box.querySelector("[data-projother]"); if (other) text = other.value.trim();
    const p = { proj, text };
    if (!projReady(p)) { $("#maErr", m.el).textContent = proj === OTHER ? "Type the project name." : "Choose a project first."; return; }
    const batch = F.writeBatch(db);
    todo.forEach(w => batch.set(F.doc(db, "timesheets", attId(state.attDate, w.id)), attData(w.id, { status: "Present", ...siteFields(p) }), { merge: true }));
    batch.commit().catch(err => toast(errText(err), true));
    toast(`${todo.length} marked present.`); m.close();
  };
}

function drawAttendance() {
  if (state.tab !== "timesheets" || !$("#attBody")) return;
  const a = document.activeElement;
  if (a && a.closest?.("#attBody") && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.id !== "attDate") return;       // don't disturb typing
  document.querySelectorAll(".attmode [data-mode]").forEach(b => b.classList.toggle("on", b.dataset.mode === state.attMode));
  if (state.attMode === "log") { $("#attBody").innerHTML = checkinLogHtml(); return; }
  const date = state.attDate, edit = canMark(), workers = state.workers, rows = state.attRows;
  if (state.workersErr && !(workers || []).length) {
    $("#attBody").innerHTML = `<div class="card sec"><div class="empty">The workers list could not be loaded.<br><small class="muted">${esc(errText(state.workersErr))}</small></div></div>`; return;
  }
  if (!workers || !rows) { $("#attBody").innerHTML = `<div class="card sec"><p class="muted">${spin()}</p></div>`; return; }
  if (!workers.length) {                                         // nobody added yet: one clear call to action instead of empty tiles
    $("#attBody").innerHTML = `<div class="card sec attempty"><div class="eicon">${icon("usercheck", { size: 30 })}</div><h3>No workers yet</h3>
      <p class="muted">${edit ? "Add each worker with their full name and phone number. Then you can mark them Present or Absent every day, pick the project they are on, and download the month as Excel or PDF." : "No workers have been added yet. Ask a supervisor or the Admin to add them."}</p>
      ${edit ? `<button class="primary big" id="attAdd">+ Add worker</button>` : ""}</div>`;
    return;
  }
  const by = new Map(rows.map(r => [r.workerId, r]));
  const present = workers.filter(w => by.get(w.id)?.status === "Present").length, absent = workers.filter(w => by.get(w.id)?.status === "Absent").length;
  const list = workers.map(w => {
    const r = by.get(w.id), st = r?.status || "", p = rowProject(w.id), ready = projReady(p);
    return `<div class="attrow" data-w="${esc(w.id)}"><div class="attname"><b>${esc(w.name)}</b><small class="muted">${esc(w.phone || "No phone")}</small></div>
      <div class="attproj">${projectSelectHtml(p.proj, p.text, edit)}</div>
      <div class="attbtns"><button type="button" data-st="Present" class="${st === "Present" ? "on p" : ready ? "" : "locked"}" ${edit ? "" : "disabled"}>Present</button><button type="button" data-st="Absent" class="${st === "Absent" ? "on a" : ""}" ${edit ? "" : "disabled"}>Absent</button></div>
      <input class="attnote" data-note list="attNotes" maxlength="100" autocomplete="off" placeholder="${st ? "Note, e.g. late – came at 12:30" : "Mark first, then add a note"}" value="${esc(r?.notes || "")}" ${edit && st ? "" : "disabled"}></div>`;
  }).join("");
  $("#attBody").innerHTML = `<div class="card sec">
      <div class="datebar"><button type="button" class="dnav" data-day="-1" aria-label="Previous day">${CHEV_L()}</button>
        <label class="dpick"><span class="dcal">${icon("timesheets", { size: 20 })}</span><span class="dtxt"><b>${esc(dayMonth(date))}</b><small>${esc(String(date).slice(0, 4))} · ${esc(relDay(date))}</small></span><input type="date" id="attDate" value="${esc(date)}" aria-label="Choose a date"></label>
        <button type="button" class="dnav" data-day="1" aria-label="Next day">${CHEV_R()}</button>${date !== today() ? `<button type="button" class="dtoday" data-day="today">Back to today</button>` : ""}</div>
      <div class="attstats"><div class="stat ok"><b>${present}</b><span>Present</span></div><div class="stat bad"><b>${absent}</b><span>Absent</span></div><div class="stat"><b>${workers.length - present - absent}</b><span>Not marked</span></div></div>
      ${edit ? `<div class="actions"><button class="primary" id="attAdd">+ Add worker</button>${workers.length ? `<button id="attAll">Mark everyone present</button><button id="attManage">Edit workers</button>` : ""}</div>` : ""}
      ${workers.length ? `<div class="attlist"><div class="atthead"><span>Worker</span><span>Project / site</span><span>Attendance</span><span>Note</span></div>${list}</div>` : `<div class="empty">No workers yet.${edit ? " Tap “+ Add worker” and enter their full name and phone number." : ""}</div>`}
      <datalist id="attNotes">${ATT_NOTES.map(n => `<option value="${esc(n)}">`).join("")}</datalist></div>
    <div class="actions"><button id="attExport">${icon("download", { size: 18 })} Export month (Excel / PDF)</button></div>`;
}

// ---------------------------------------------------------------- workers: add / edit / remove
function saveOrSlow(promise, ms = 6000) {                       // an error shows at once; being offline just means "saved on this phone, will sync"
  return Promise.race([promise.then(() => "ok"), new Promise(r => setTimeout(() => r("slow"), ms))]);
}
function openWorkerForm(w) {
  if (!canMark()) return;
  const isNew = !w;
  const m = pageForm(`<form id="wkForm" novalidate><h2>${isNew ? "Add worker" : "Edit worker"}</h2>
    <label>Full name *<input id="wkName" maxlength="80" autocomplete="off" value="${esc(w?.name || "")}"></label>
    <label>Phone number *<input id="wkPhone" type="tel" inputmode="tel" maxlength="20" autocomplete="off" placeholder="e.g. 98765 43210" value="${esc(w?.phone || "")}"></label>
    <div class="err" id="wkErr"></div>
    <div class="actions"><button class="primary" id="wkSave">${isNew ? "Save worker" : "Save changes"}</button>${isNew ? `<button type="button" id="wkMore">Save & add another</button>` : ""}<button type="button" id="wkNo">Cancel</button></div></form>`);
  const err = t => { $("#wkErr", m.el).textContent = t; };
  $("#wkName", m.el).focus();
  $("#wkNo", m.el).onclick = m.close;
  const submit = async again => {
    const name = $("#wkName", m.el).value.trim().replace(/\s+/g, " "), phone = $("#wkPhone", m.el).value.trim();
    if (name.length < 2) { err("Enter the worker's full name."); $("#wkName", m.el).focus(); return; }
    const d = phoneDigits(phone);
    if (d.length < 7 || d.length > 15) { err("Enter a valid phone number (7 to 15 digits)."); $("#wkPhone", m.el).focus(); return; }
    const clash = (state.workers || []).find(x => x.id !== w?.id && phoneDigits(x.phone) === d);
    if (clash) { err(`${clash.name} already has this phone number.`); return; }
    err(""); $("#wkSave", m.el).disabled = true;
    try {
      const base = { name, phone };
      const r = await saveOrSlow(isNew
        ? F.addDoc(F.collection(db, "timesheets"), { kind: "worker", ...base, active: true, addedAt: F.serverTimestamp(), addedBy: state.user.uid, addedByName: state.profile.name })
        : F.updateDoc(F.doc(db, "timesheets", w.id), { ...base, updatedAt: F.serverTimestamp(), updatedBy: state.user.uid }));
      toast(r === "slow" ? `${name} saved on this device. It will sync when you are online.` : isNew ? `${name} added.` : "Saved.");
      if (again) { $("#wkName", m.el).value = ""; $("#wkPhone", m.el).value = ""; $("#wkSave", m.el).disabled = false; $("#wkName", m.el).focus(); }
      else m.close();
    } catch (e) { $("#wkSave", m.el).disabled = false; err(errText(e)); }
  };
  $("#wkForm", m.el).onsubmit = e => { e.preventDefault(); submit(false); };
  if ($("#wkMore", m.el)) $("#wkMore", m.el).onclick = () => submit(true);
}

function openManageWorkers() {
  if (!canMark()) return;
  const draw = () => (state.workers || []).map(w => `<div class="callrow" data-w="${esc(w.id)}"><div><b>${esc(w.name)}</b><small class="muted"> ${esc(w.phone || "No phone")}</small></div>
      <span class="sr-b"><button type="button" data-edit="${esc(w.id)}">Edit</button><button type="button" class="danger" data-rm="${esc(w.id)}">Remove</button></span></div>`).join("") || `<p class="muted">No workers.</p>`;
  const m = modal(`<h2>Workers</h2><p class="muted">Removing a worker takes them off the daily sheet. Their past attendance stays saved.</p><div id="mwList">${draw()}</div><div class="actions"><button type="button" id="mwDone" class="primary">Done</button></div>`);
  $("#mwDone", m.el).onclick = m.close;
  $("#mwList", m.el).onclick = async e => {
    const ed = e.target.closest("[data-edit]"), rm = e.target.closest("[data-rm]");
    if (ed) { const w = (state.workers || []).find(x => x.id === ed.dataset.edit); if (w) { m.close(); openWorkerForm(w); } return; }
    if (!rm) return;
    const w = (state.workers || []).find(x => x.id === rm.dataset.rm); if (!w) return;
    if (!(await askConfirm(`Remove ${w.name}?`, `<p>${esc(w.name)} will no longer appear on the daily sheet. Their past attendance stays saved.</p>`, "Remove", true))) return;
    F.updateDoc(F.doc(db, "timesheets", w.id), { active: false, updatedAt: F.serverTimestamp(), updatedBy: state.user.uid }).catch(err => toast(errText(err), true));
    rm.closest(".callrow")?.remove();
  };
}

// ---------------------------------------------------------------- check-in log (staff who log in and check in / out)
function checkinRows() { return (state.data.timesheets || []).filter(r => r.kind !== "attendance" && r.kind !== "worker"); }
function checkinLogHtml() {
  const rows = checkinRows().sort((a, b) => String(b.workDate).localeCompare(String(a.workDate)) || b._ts - a._ts), add = canAdd("timesheets");
  const time = r => (r._in ? `${fmtTime(r._in)}–${r._out ? fmtTime(r._out) : "…"}` : "");
  const head = `<div class="bar">${add ? `<button class="primary" id="logNew">${icon("plus")} New entry</button>` : ""}<button id="logCsv">Export CSV</button></div>
    <p class="muted">${rows.length} record(s) · total hours ${money(rows.reduce((a, r) => a + num(r.hours), 0))}</p>`;
  if (!state.data.timesheets) return `${head}<div class="empty">${spin()}</div>`;
  if (!rows.length) return `${head}<div class="empty">No check-ins yet.</div>`;
  return `${head}<table class="grid"><thead><tr><th>Date</th><th>Name</th><th>Project</th><th>Time</th><th>Hours</th><th>Status</th></tr></thead><tbody>${
    rows.map(r => `<tr data-id="${esc(r.id)}"><td class="nw">${esc(r.workDate || "")}</td><td>${esc(r.employee || "")}</td><td>${esc(r.site || "")}</td><td>${esc(time(r))}</td><td>${money(r.hours)}</td><td>${badge(r.status || "")}</td></tr>`).join("")}</tbody></table>
    <div class="cards">${rows.map(r => `<div class="rowcard" data-id="${esc(r.id)}"><div class="t">${esc(r.employee || "—")}</div><div class="m">${esc(r.workDate || "")} ${esc(time(r))}</div>
      <div class="kv"><span><b>Project</b>${esc(r.site || "—")}</span><span><b>Hours</b>${money(r.hours)}</span><span>${badge(r.status || "")}</span></div></div>`).join("")}</div>`;
}
function exportCheckins() {
  csvDownload("check-in-log", ["Date", "Name", "Project", "Check in", "Check out", "Hours", "Status"],
    checkinRows().map(r => [r.workDate || "", r.employee || "", r.site || "", r._in ? fmtTime(r._in) : "", r._out ? fmtTime(r._out) : "", r.hours ?? "", r.status || ""]));
}

// ---------------------------------------------------------------- month export: Excel and PDF
function fileDownload(name, blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

async function attendanceMonthModel(ym) {
  const [Y, M] = ym.split("-").map(Number), last = new Date(Y, M, 0).getDate();
  const snap = await F.getDocs(F.query(F.collection(db, "timesheets"), F.where("workDate", ">=", `${ym}-01`), F.where("workDate", "<=", `${ym}-${pad2(last)}`)));
  const recs = snap.docs.map(d => d.data()).filter(r => r.kind === "attendance");
  const people = new Map(), add = (key, name, phone) => { if (!people.has(key)) people.set(key, { key, name: name || "", phone: phone || "", days: {} }); return people.get(key); };
  (state.workers || []).forEach(w => add(w.id, w.name, w.phone));
  for (const r of recs) { const p = add(r.workerId || "n:" + r.employee, r.employee, r.workerPhone); p.days[Number(String(r.workDate).slice(8, 10))] = r; }
  const days = Array.from({ length: last }, (_, i) => ({ n: i + 1 }));
  const rows = [...people.values()].sort(byName).map(p => {
    const list = Object.entries(p.days).map(([n, r]) => ({ n: Number(n), ...r })).sort((a, b) => a.n - b.n);
    const presentRecs = list.filter(r => r.status === "Present"), present = presentRecs.length, absent = list.filter(r => r.status === "Absent").length;
    const half = presentRecs.filter(r => /half/i.test(r.notes || "")).length, projects = new Map();
    presentRecs.forEach(r => { const k = r.site || "(no project)"; projects.set(k, (projects.get(k) || 0) + 1); });
    return { ...p, list, present, absent, half, worked: present - half * 0.5,
      cells: Object.fromEntries(list.map(r => [r.n, r.status === "Present" ? "P" : r.status === "Absent" ? "A" : ""])),
      projects: [...projects].map(([k, v]) => `${k} (${v})`).join(", "),
      notes: list.filter(r => r.notes).map(r => `${r.n}: ${r.notes}`).join("\n") };
  }).filter(r => r.list.length || (state.workers || []).some(w => w.id === r.key));
  const monthName = new Date(Y, M - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return { ym, Y, M, last, days, rows, recs, monthName };
}

function attendanceXlsx(mod) {
  const company = state.company?.name || COMPANY_NAME, X = XS;
  const head = (v) => ({ v, s: X.HEAD });
  const header = [head("No"), head("Name"), head("Phone"), ...mod.days.map(d => head(d.n)), head("Present"), head("Half day"), head("Absent"), head("Days worked"), head("Projects (days present)"), head("Notes")];
  const body = mod.rows.map((r, i) => [{ v: i + 1, s: X.CENTER }, { v: r.name, s: X.TEXT }, { v: r.phone, s: X.TEXT },
    ...mod.days.map(d => { const c = r.cells[d.n]; return { v: c || "", s: c === "P" ? X.PRESENT : c === "A" ? X.ABSENT : X.CENTER }; }),
    { v: r.present, s: X.TOTAL }, { v: r.half, s: X.TOTAL }, { v: r.absent, s: X.TOTAL }, { v: r.worked, s: X.TOTAL }, { v: r.projects, s: X.TEXT }, { v: r.notes, s: X.TEXT }]);
  const sum = key => mod.rows.reduce((a, r) => a + r[key], 0);
  const totalRow = [{ v: "", s: X.TOTAL }, { v: "Total", s: X.TOTAL }, { v: "", s: X.TOTAL }, ...mod.days.map(() => ({ v: "", s: X.TOTAL })), { v: sum("present"), s: X.TOTAL }, { v: sum("half"), s: X.TOTAL }, { v: sum("absent"), s: X.TOTAL }, { v: sum("worked"), s: X.TOTAL }, { v: "", s: X.TOTAL }, { v: "", s: X.TOTAL }];
  const lastCol = header.length - 1, colL = i => { let s = ""; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
  const noteHeights = {}; mod.rows.forEach((r, i) => { const lines = Math.max(1, String(r.notes).split("\n").length, Math.ceil(String(r.projects).length / 38)); if (lines > 1) noteHeights[3 + i] = 16 * lines; });
  const sheet1 = { name: "Attendance", freeze: { row: 3, col: 3 }, merges: [`A1:${colL(Math.min(lastCol, 12))}1`, `A2:${colL(Math.min(lastCol, 12))}2`],
    cols: [5, 26, 15, ...mod.days.map(() => 4.2), 9, 9, 9, 12, 34, 40], heights: { 2: 24, ...noteHeights },
    rows: [[{ v: `${company} – Attendance – ${mod.monthName}`, s: X.TITLE }], [{ v: "P = Present, A = Absent. A half day counts as 0.5 in “Days worked”. Blank = not marked.", s: X.NOTE }], header, ...body, totalRow] };
  // the "Details" sheet: one line per mark, handy for checking a project or a person
  const dh = ["Date", "Worker", "Phone", "Attendance", "Project / site", "Note"].map(head);
  const details = mod.rows.flatMap(r => r.list.map(x => ({ date: `${mod.ym}-${pad2(x.n)}`, r, x }))).sort((a, b) => a.date.localeCompare(b.date) || a.r.name.localeCompare(b.r.name))
    .map(({ date, r, x }) => [{ v: `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`, s: X.CENTER }, { v: r.name, s: X.TEXT }, { v: r.phone, s: X.TEXT }, { v: x.status, s: x.status === "Present" ? X.PRESENT : X.ABSENT }, { v: x.site || "", s: X.TEXT }, { v: x.notes || "", s: X.TEXT }]);
  const sheet2 = { name: "Details", freeze: { row: 1, col: 0 }, cols: [12, 26, 16, 12, 28, 44], rows: [dh, ...details] };
  return buildXlsx([sheet1, sheet2]);
}

function attendancePdf(mod) {
  const company = state.company?.name || COMPANY_NAME;
  const model = { company, title: `Attendance – ${mod.monthName}`, subtitle: `${mod.rows.length} worker${mod.rows.length === 1 ? "" : "s"}`,
    generated: `Generated ${new Date().toLocaleString()} by ${state.profile.name} · BR One`, days: mod.days,
    rows: mod.rows.map(r => ({ name: r.name, phone: r.phone, cells: r.cells, present: r.present, half: r.half, absent: r.absent, worked: r.worked, projects: r.projects, notes: r.notes.replace(/\n/g, "   ·   ") })) };
  return renderAttendancePdf(model);
}

function openAttendanceExport() {
  const m = modal(`<h2>Export attendance</h2><p class="muted">Choose the month, then download it as an Excel sheet or a PDF. Names, phone numbers, every day Present / Absent, the totals, projects and notes are included.</p>
    <label>Month<input type="month" id="exMonth" value="${esc((state.attDate || today()).slice(0, 7))}"></label><div class="err" id="exErr"></div>
    <div class="actions"><button class="primary" id="exXlsx">Download Excel</button><button id="exPdf">Download PDF</button><button type="button" id="exNo">Cancel</button></div>`);
  $("#exNo", m.el).onclick = m.close;
  const run = async kind => {
    const ym = $("#exMonth", m.el).value, err = $("#exErr", m.el);
    if (!/^\d{4}-\d{2}$/.test(ym)) { err.textContent = "Choose a month."; return; }
    err.textContent = ""; const btns = m.el.querySelectorAll("button"); btns.forEach(b => { b.disabled = true; }); $("#exErr", m.el).textContent = "Preparing…";
    try {
      const mod = await attendanceMonthModel(ym);
      if (!mod.rows.length) { err.textContent = "There is no attendance for that month yet."; btns.forEach(b => { b.disabled = false; }); return; }
      if (kind === "xlsx") fileDownload(`Attendance-${ym}.xlsx`, new Blob([attendanceXlsx(mod)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      else fileDownload(`Attendance-${ym}.pdf`, new Blob([attendancePdf(mod)], { type: "application/pdf" }));
      toast(`Attendance for ${mod.monthName} downloaded.`); m.close();
    } catch (e) { err.textContent = errText(e); btns.forEach(b => { b.disabled = false; }); }
  };
  $("#exXlsx", m.el).onclick = () => run("xlsx");
  $("#exPdf", m.el).onclick = () => run("pdf");
}

// =============================================================== enquiries: people who visited the office
// Visitors are written down here (with the date and time of the visit). When someone agrees to start work, "Move to Customers" copies their details
// into the Customers tab (no visit date or time) and "Add to project" does the same and opens the new-project form for them.
// Only real customers are offered in the Customer drop-downs, so an enquiry cannot be put on a project before it has been moved.
const ENQ_REASONS = ["Enquiry", "Quote discussion", "Project visit request", "Payment", "Complaint", "Other"];
const nowHm = () => { const d = new Date(); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const dmy = iso => (iso && String(iso).length >= 10 ? `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}/${String(iso).slice(0, 4)}` : "");
const canSeeEnq = () => level("customers") >= 1;
const canEditEnq = () => level("customers") >= 2;
const enqPending = () => (state.enquiries || []).filter(r => r.status !== "Moved");

function watchEnquiries() {
  state.enquiriesUnsub?.(); state.enquiriesUnsub = null; state.enquiries = null; state.enquiriesErr = null;
  if (!canSeeEnq()) return;
  const gen = authGeneration;
  state.enquiriesUnsub = F.onSnapshot(F.query(F.collection(db, "enquiries"), F.orderBy("createdAt", "desc"), F.limit(300)), snap => {
    if (gen !== authGeneration) return;
    state.enquiriesErr = null;
    state.enquiries = snap.docs.map(d => ({ ...d.data({ serverTimestamps: "estimate" }), id: d.id }));
    if (state.tab === "enquiries") drawEnquiries();
  }, err => { state.enquiriesErr = err; if (state.tab === "enquiries") drawEnquiries(); });
}
function stopEnquiries() { state.enquiriesUnsub?.(); state.enquiriesUnsub = null; state.enquiries = null; state.enquiriesErr = null; state.enqQ = ""; }

function renderEnquiries() {
  clearTimers();
  $("#view").innerHTML = `<div class="bar"><input id="enqSearch" type="search" placeholder="Search enquiries…" value="${esc(state.enqQ || "")}" autocomplete="off">
      ${canEditEnq() ? `<button class="primary" id="enqNew">${icon("plus")} New enquiry</button>` : ""}<button id="enqCsv">Export CSV</button></div>
    <p class="muted" id="enqSum"></p><div id="enqList"></div>`;
  $("#view").onclick = enqClick;
  $("#enqSearch").oninput = e => { state.enqQ = e.target.value; drawEnquiries(); };
  drawEnquiries();
}

function enqClick(e) {
  const find = id => (state.enquiries || []).find(r => r.id === id);
  if (e.target.closest("#enqNew")) { openEnquiryForm(null); return; }
  if (e.target.closest("#enqCsv")) { exportEnquiries(); return; }
  if (e.target.closest("#enqRetry")) { watchEnquiries(); drawEnquiries(); return; }
  const mv = e.target.closest("[data-move]"); if (mv) { moveEnquiry(find(mv.dataset.move), false); return; }
  const tp = e.target.closest("[data-toproject]"); if (tp) { moveEnquiry(find(tp.dataset.toproject), true); return; }
  const row = e.target.closest("[data-id]"); if (row) { const r = find(row.dataset.id); if (r) openEnquiryForm(r); }
}

function drawEnquiries() {
  if (state.tab !== "enquiries" || !$("#enqList")) return;
  const edit = canEditEnq(), proj = edit && canAdd("sites"), q = norm(state.enqQ || "");
  if (state.enquiriesErr && !state.enquiries) {
    $("#enqList").innerHTML = `<div class="empty">Could not load Enquiries.<br><small class="muted">${esc(errText(state.enquiriesErr))}<br>If this keeps happening, ask your Admin to publish the latest Firestore rules.</small><div class="actions" style="justify-content:center;margin-top:.8rem"><button type="button" id="enqRetry">Try again</button></div></div>`;
    $("#enqSum").textContent = ""; return;
  }
  if (!state.enquiries) { $("#enqList").innerHTML = `<div class="empty">${spin()}</div>`; $("#enqSum").textContent = ""; return; }
  const all = enqPending(), t = today();
  const rows = all.filter(r => !q || [r.name, r.phone, r.email, r.address, r.purpose, r.notes].some(v => norm(v).includes(q)))
    .sort((a, b) => String(b.visitDate || "").localeCompare(String(a.visitDate || "")) || String(b.visitTime || "").localeCompare(String(a.visitTime || "")) || (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  const due = all.filter(r => r.followUp && r.followUp <= t).length;
  $("#enqSum").textContent = `${rows.length}${q ? ` of ${all.length}` : ""} enquir${rows.length === 1 ? "y" : "ies"} waiting${due ? ` · ${due} follow-up${due > 1 ? "s" : ""} due` : ""}`;
  if (!all.length) {
    $("#enqList").innerHTML = `<div class="card sec attempty"><div class="eicon">${icon("phone", { size: 30 })}</div><h3>No enquiries yet</h3>
      <p class="muted">Write down everyone who visits the office to ask about work, with the date and time. When they agree to start, move them to <b>Customers</b> and add them to a project.</p>
      ${edit ? `<button class="primary big" id="enqNew">+ New enquiry</button>` : ""}</div>`; return;
  }
  if (!rows.length) { $("#enqList").innerHTML = `<div class="empty">Nothing matches “${esc(state.enqQ)}”.</div>`; return; }
  const buttons = r => `${edit ? `<button type="button" class="primary" data-move="${esc(r.id)}">Move to Customers</button>` : ""}${proj ? `<button type="button" data-toproject="${esc(r.id)}">Add to project</button>` : ""}`;
  const follow = r => r.followUp ? `${esc(dmy(r.followUp))}${r.followUp <= t ? ` ${badge("Due")}` : ""}` : "—";
  $("#enqList").innerHTML = `<table class="grid"><thead><tr><th>Visited</th><th>Name</th><th>Phone</th><th>Reason</th><th>Follow-up</th><th></th></tr></thead><tbody>${
    rows.map(r => `<tr data-id="${esc(r.id)}"><td class="nw">${esc(dmy(r.visitDate))}<br><small class="muted">${esc(r.visitTime || "")}</small></td><td><b>${esc(r.name)}</b>${r.notes ? `<br><small class="muted">${esc(r.notes)}</small>` : ""}</td>
      <td>${esc(r.phone || "—")}</td><td>${esc(r.purpose || "")}</td><td class="nw">${follow(r)}</td><td class="enqact">${buttons(r)}</td></tr>`).join("")}</tbody></table>
    <div class="cards">${rows.map(r => `<div class="rowcard" data-id="${esc(r.id)}"><div class="t">${esc(r.name)}</div><div class="m">${esc(dmy(r.visitDate))} ${esc(r.visitTime || "")}</div>
      <div class="kv"><span><b>Phone</b>${esc(r.phone || "—")}</span><span><b>Reason</b>${esc(r.purpose || "—")}</span><span><b>Follow-up</b>${follow(r)}</span></div>
      ${r.notes ? `<div class="m">${esc(r.notes)}</div>` : ""}<div class="enqact">${buttons(r)}</div></div>`).join("")}</div>`;
}

function openEnquiryForm(rec) {
  const isNew = !rec, edit = canEditEnq();
  const v = (k, d = "") => rec ? (rec[k] ?? "") : d;
  const m = pageForm(`<form id="enqForm" novalidate><h2>${edit ? (isNew ? "New enquiry" : "Edit enquiry") : "Enquiry"}</h2>
    <div class="formgrid">
      <label>Name *<input name="name" maxlength="80" autocomplete="off" value="${esc(v("name"))}" ${edit ? "" : "disabled"}></label>
      <label>Phone<input name="phone" type="tel" inputmode="tel" maxlength="20" autocomplete="off" value="${esc(v("phone"))}" ${edit ? "" : "disabled"}></label>
      <label>Email<input name="email" maxlength="80" autocomplete="off" value="${esc(v("email"))}" ${edit ? "" : "disabled"}></label>
      <label>Address / project location<input name="address" maxlength="160" autocomplete="off" value="${esc(v("address"))}" ${edit ? "" : "disabled"}></label>
      <label>Reason for visit<select name="purpose" ${edit ? "" : "disabled"}>${ENQ_REASONS.map(o => `<option ${o === (v("purpose", ENQ_REASONS[0])) ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>
      <label>Visit date<input name="visitDate" type="date" value="${esc(v("visitDate", today()))}" ${edit ? "" : "disabled"}></label>
      <label>Visit time<input name="visitTime" type="time" value="${esc(v("visitTime", nowHm()))}" ${edit ? "" : "disabled"}></label>
      <label>Follow-up date<input name="followUp" type="date" value="${esc(v("followUp"))}" ${edit ? "" : "disabled"}></label>
      <label class="wide">Notes<textarea name="notes" rows="3" maxlength="500" ${edit ? "" : "disabled"}>${esc(v("notes"))}</textarea></label></div>
    <div class="err" id="enqErr"></div>
    <div class="actions">${edit ? `<button class="primary" id="enqSave">Save</button>` : ""}${edit && !isNew ? `<button type="button" id="enqMove">Move to Customers</button>${canAdd("sites") ? `<button type="button" id="enqProj">Add to project</button>` : ""}` : ""}<button type="button" id="enqNo">${edit ? "Cancel" : "Close"}</button>${!isNew && canDel("customers") ? `<button type="button" class="danger" id="enqDel">Delete</button>` : ""}</div></form>`);
  const g = n => m.el.querySelector(`[name="${n}"]`).value.trim(), err = t => { $("#enqErr", m.el).textContent = t; };
  $("#enqNo", m.el).onclick = m.close;
  if ($("#enqMove", m.el)) $("#enqMove", m.el).onclick = () => { m.close(); moveEnquiry(rec, false); };
  if ($("#enqProj", m.el)) $("#enqProj", m.el).onclick = () => { m.close(); moveEnquiry(rec, true); };
  if ($("#enqDel", m.el)) $("#enqDel", m.el).onclick = async () => {
    if (!(await askConfirm("Delete this enquiry?", `<p>${esc(rec.name)} will be removed from Enquiries.</p>`, "Delete", true))) return;
    F.deleteDoc(F.doc(db, "enquiries", rec.id)).catch(e => toast(errText(e), true)); m.close();
  };
  $("#enqForm", m.el).onsubmit = async e => {
    e.preventDefault(); if (!edit) return;
    const name = g("name").replace(/\s+/g, " "), phone = g("phone");
    if (name.length < 2) { err("Enter the person's name."); return; }
    if (phone && (phoneDigits(phone).length < 7 || phoneDigits(phone).length > 15)) { err("The phone number should have 7 to 15 digits."); return; }
    const vals = { name, phone, email: g("email"), address: g("address"), purpose: g("purpose"), visitDate: g("visitDate"), visitTime: g("visitTime"), followUp: g("followUp"), notes: g("notes") };
    err(""); $("#enqSave", m.el).disabled = true;
    try {
      const r = await saveOrSlow(isNew
        ? F.addDoc(F.collection(db, "enquiries"), { ...vals, createdAt: F.serverTimestamp(), createdBy: state.user.uid, createdByName: state.profile.name })
        : F.updateDoc(F.doc(db, "enquiries", rec.id), { ...vals, updatedAt: F.serverTimestamp(), updatedBy: state.user.uid }));
      toast(r === "slow" ? "Saved on this device. It will sync when you are online." : isNew ? `${name} added to Enquiries.` : "Saved."); m.close();
    } catch (ex) { $("#enqSave", m.el).disabled = false; err(errText(ex)); }
  };
}

async function moveEnquiry(rec, toProject) {
  if (!rec || !canEditEnq()) return;
  const digits = phoneDigits(rec.phone);
  const dup = (state.data.customers || []).find(c => (digits.length >= 7 && phoneDigits(c.phone) === digits) || norm(c.name) === norm(rec.name));
  const ok = await askConfirm(toProject ? "Add to a project?" : "Move to Customers?",
    `<p><b>${esc(rec.name)}</b> will be added to the <b>Customers</b> tab with their details, without the date and time of the visit.${toProject ? " The new-project form opens next." : ""}</p>
     ${dup ? `<p class="callhint"><b>Careful:</b> ${esc(dup.name)}${dup.phone ? ` (${esc(dup.phone)})` : ""} is already in Customers. Moving will create a second customer.</p>` : ""}`,
    toProject ? "Move and add to project" : "Move to Customers");
  if (!ok) return;
  const uid = state.user.uid, cref = F.doc(F.collection(db, "customers"));
  const notes = [rec.purpose && rec.purpose !== "Other" ? `Enquired about: ${rec.purpose}.` : "", rec.notes || ""].filter(Boolean).join(" ");
  const batch = F.writeBatch(db);
  batch.set(cref, { name: rec.name, phone: rec.phone || "", email: rec.email || "", address: rec.address || "", notes, fromEnquiry: true, createdAt: F.serverTimestamp(), createdBy: uid, createdByName: state.profile.name });
  batch.update(F.doc(db, "enquiries", rec.id), { status: "Moved", movedTo: cref.id, movedAt: F.serverTimestamp(), movedBy: uid, movedByName: state.profile.name });
  try { await saveOrSlow(batch.commit()); } catch (e) { toast(errText(e), true); return; }
  logActivity("Enquiry moved to Customers", rec.name);
  toast(`${rec.name} is now in Customers.`);
  if (toProject) openForm("sites", null, { client: rec.name, address: rec.address || "" });
}

function exportEnquiries() {
  csvDownload("enquiries", ["Visit date", "Visit time", "Name", "Phone", "Email", "Address", "Reason", "Follow-up", "Notes"],
    enqPending().map(r => [dmy(r.visitDate), r.visitTime || "", r.name || "", r.phone || "", r.email || "", r.address || "", r.purpose || "", dmy(r.followUp), r.notes || ""]));
}

// =============================================================== home dashboard
function onSiteCard() {
  if (level("timesheets") < 1 || ownOnly("timesheets")) return `<div class="checkin"><b>${APP_NAME}</b><div class="muted">v${APP_VERSION}</div></div>`;
  const list = [...state.allOpen].sort((a, b) => (a._in || 0) - (b._in || 0));
  return `<div class="checkin"><b>${icon("usercheck")} On site now (${list.length})</b>${
    list.length ? list.slice(0, 4).map(x => `<div class="onsite"><span>${esc(x.employee)}</span><small>${esc(x.site || "no project set")} · since ${esc(fmtTime(x._in))}</small></div>`).join("") + (list.length > 4 ? `<small>+${list.length - 4} more</small>` : "")
      : `<p class="muted" style="margin:.6rem 0 0">Nobody is checked in right now.</p>`}</div>`;
}

function renderHome() {
  if (typing()) return;
  clearTimers();
  const hr = new Date().getHours(), greet = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
  const r = state.release, st = updateStatus();
  const banner = st === "available" ? `<div class="banner"><span>${icon("bell")} A new version (${esc(r.version)}) is available.</span>${
    `<button id="bnReload">${bundled() ? "Reconnect and update" : "Update now"}</button>`}</div>` : "";
  const D = state.data, me = state.user.uid, t = today();
  const tiles = [];
  const add = (ic, n, label, tab) => tiles.push(`<button class="tile" data-tab="${tab}"><span class="ic">${icon(ic)}</span><div class="n">${n}</div><div class="l">${esc(label)}</div></button>`);
  if (level("timesheets") >= 1 && !ownOnly("timesheets")) add("usercheck", state.allOpen.length, "Checked in now", "timesheets");
  if (isField() && level("timesheets") >= 2) {
    const done = (D.timesheets || []).filter(x => x.uid === me && x.workDate === t && !x.open).reduce((a, x) => a + num(x.hours), 0);
    const live = state.openSession?._in ? (Date.now() - state.openSession._in) / 36e5 : 0;
    add("clock", money(done + live), "My hours today", "clock");
  }
  if (level("issues") >= 1) add("issues", D.issues ? D.issues.filter(x => x.status === "New").length : "…", "New customer issues", "issues");
  if (level("invoices") >= 1 && D.invoices) {
    add("alert", D.invoices.filter(x => invStatus(x) === "Overdue").length, "Overdue invoices", "invoices");
    add("cash", money(D.invoices.reduce((a, x) => a + Math.max(0, (x.total || 0) - invPaid(x)), 0)), "Outstanding balance", "invoices");
  }
  if (level("quotes") >= 1 && D.quotes) add("quotes", D.quotes.filter(x => x.status === "Sent").length, "Quotes awaiting reply", "quotes");
  const news = [...(D.announcements || [])].sort((a, b) => (b.pinned === "Yes") - (a.pinned === "Yes") || b._ts - a._ts).slice(0, 3);
  const quick = [];
  const q = (ic, label, tab, mod) => { if (level(mod) >= 2) quick.push(`<button data-new="${tab}">${icon(ic)}${esc(label)}</button>`); };
  if (isField() && level("timesheets") >= 2) quick.push(`<button data-tab="clock">${icon("clock")}Check in / out</button>`);
  q("issues", "Log an issue", "issues", "issues"); q("expenses", "Add expense", "expenses", "expenses");
  q("customers", "Add customer", "customers", "customers"); q("quotes", "New quote", "quotes", "quotes"); q("invoices", "New invoice", "invoices", "invoices");
  $("#view").innerHTML = `${banner}<section class="card hero"><div><div class="muted" id="hDate"></div><div class="bigtime" id="hTime"></div>
      <h2 style="margin-top:.5rem">${greet}, ${esc(firstName())}</h2><div class="muted">${esc(state.profile.role)} · ${esc(state.company?.name || COMPANY_NAME)}</div></div>
      ${checkInCard(false) || onSiteCard()}</section>
    ${!isAdmin() && !visibleTabs().some(k => k !== "home" && k !== "settings") ? `<div class="banner"><span>${icon("info")} Your role doesn't have access to any sections yet. Ask your Admin to give it access in Roles & permissions.</span></div>` : ""}
    ${tiles.length ? `<section class="tiles">${tiles.join("")}</section>` : ""}
    <section class="grid2"><div class="card"><h3>${icon("announce")} Announcements</h3>${news.length ? news.map(n => `<div class="note"><b>${n.pinned === "Yes" ? icon("pin", { size: 15 }) + " " : ""}${esc(n.title)}</b>${esc(n.message || "").replace(/\n/g, "<br>")}</div>`).join("") : `<p class="muted">Nothing new.</p>`}</div>
      <div class="card"><h3>Quick actions</h3><div class="quick">${quick.join("") || `<span class="muted">Nothing to show for your role yet.</span>`}</div></div></section>`;
  const tick = () => {
    const n = new Date();
    if ($("#hDate")) $("#hDate").textContent = n.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    if ($("#hTime")) $("#hTime").textContent = n.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };
  tick(); state.timers.push(setInterval(tick, 5000));
  wireCheckIn($("#view"));
  $("#bnReload")?.addEventListener("click", () => (bundled() ? reconnectOnline() : hardReload()));
  $("#view").onclick = e => {
    const n = e.target.closest("[data-new]"); if (n) { go(n.dataset.new, true); return; }
  };
}

// =============================================================== quotes & invoices
async function createNumbered(kind, payload) {
  const counterRef = F.doc(db, "counters", kind === "quotes" ? "quote" : "invoice");
  const newRef = F.doc(F.collection(db, kind));
  let n = 0;
  await F.runTransaction(db, async tx => {
    const s = await tx.get(counterRef);
    n = (s.exists() ? s.data().n : 0) + 1;
    tx.set(counterRef, { n });
    tx.set(newRef, { ...payload, number: n, createdAt: F.serverTimestamp(), createdBy: state.user.uid, createdByName: state.profile.name });
  });
  return n;
}

function openDoc(kind, rec, prefill) {
  const isQuote = kind === "quotes", isNew = !rec, ro = level(kind) < 2;
  const base = rec || prefill || {}, prefix = isQuote ? QUOTE_PREFIX : INVOICE_PREFIX;
  const lines = (base.items || []).map(x => ({ ...x }));
  const payments = (rec?.payments || []).map(x => ({ ...x }));
  const dis = ro ? "disabled" : "";
  const m = pageForm(`<form id="dForm"><h2>${isQuote ? "Quote" : "Invoice"} ${rec?.number ? prefix + pad(rec.number) : "(new)"}</h2>
    <div class="formgrid">
      <label>Customer *${customerControl('id="dCustomer"', base.customer, dis)}${canPickCustomer() && !dis ? `<small class="muted">Not in the list? Add them in the Customers tab first.</small>` : ""}</label>
      <label>Date<input id="dDate" type="date" value="${esc(base.date || today())}" ${dis}></label>
      <label>Project<input id="dSite" list="siteList" autocomplete="off" value="${esc(base.site)}" ${dis}></label>
      <label>Work description<input id="dProject" value="${esc(base.project)}" ${dis}></label>
      ${isQuote ? `<label>Status<select id="dStatus" ${dis}>${["Draft", "Sent", "Accepted", "Rejected"].map(s => `<option ${s === (rec?.status || "Draft") ? "selected" : ""}>${s}</option>`).join("")}</select></label>`
        : `<label>Due date<input id="dDue" type="date" value="${esc(base.dueDate || addDays(today(), num(state.company?.payDays ?? 14)))}" ${dis}></label>`}
      <label>Tax / VAT %<input id="dTax" type="number" step="any" inputmode="decimal" value="${esc(base.taxPct ?? state.company?.defaultTax ?? 0)}" ${dis}></label>
      <label class="wide">Notes<textarea id="dNotes" rows="2" ${dis}>${esc(base.notes)}</textarea></label></div>${dataLists()}
    <h3>Line items</h3><div id="lines"></div>
    ${ro ? "" : `<div class="addline"><label>Description<input id="lDesc"></label><label>Qty<input id="lQty" type="number" step="any" inputmode="decimal"></label><label>Unit price<input id="lPrice" type="number" step="any" inputmode="decimal"></label><button type="button" id="lAdd">Add line</button></div>`}
    <div id="dTotals"></div>
    ${isQuote ? "" : `<h3>Payments received</h3><div id="pays"></div>${ro ? "" : `<div class="addline"><label>Amount<input id="pAmt" type="number" step="any" inputmode="decimal"></label><label>Date<input id="pDate" type="date" value="${today()}"></label><label>Method<select id="pMethod"><option>Cash</option><option>Bank transfer</option><option>UPI</option><option>Cheque</option><option>Card</option><option>Other</option></select></label><button type="button" id="pAdd">Add payment</button></div>`}<div id="dBal" class="totals"></div>`}
    <div class="actions">${ro ? "" : `<button class="primary" id="dSave">Save</button>`}<button type="button" id="dPrint">Print / PDF</button><button type="button" id="dWa">WhatsApp</button>
      ${isQuote && !isNew && level("invoices") >= 2 ? `<button type="button" id="dInv">Create invoice</button>` : ""}<button type="button" id="mCancel">Close</button>
      ${!isNew && canDel(kind) ? `<button type="button" class="danger" id="mDel">Delete</button>` : ""}</div></form>`);
  const q = s => m.el.querySelector(s);
  const taxPct = () => num(q("#dTax").value);
  const totals = () => { const sub = lines.reduce((a, l) => a + l.qty * l.price, 0), tax = sub * taxPct() / 100; return { sub, tax, total: sub + tax }; };
  const paidSum = () => payments.reduce((a, x) => a + num(x.amount), 0);
  const draw = () => {
    q("#lines").innerHTML = lines.length ? `<table class="mini"><thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Amount</th><th></th></tr></thead><tbody>${
      lines.map((l, i) => `<tr><td>${esc(l.desc)}</td><td>${esc(l.qty)}</td><td>${money(l.price)}</td><td>${money(l.qty * l.price)}</td><td>${ro ? "" : `<button type="button" class="ghost" data-rm="${i}" aria-label="Remove">${icon("x")}</button>`}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">No line items yet.</p>`;
    const t = totals();
    q("#dTotals").innerHTML = `Subtotal ${money(t.sub)} · Tax ${money(t.tax)} · <b>Total ${money(t.total)}</b>`;
    if (!isQuote) {
      q("#pays").innerHTML = payments.length ? `<table class="mini"><thead><tr><th>Date</th><th>Method</th><th>Amount</th><th></th></tr></thead><tbody>${
        payments.map((p, i) => `<tr><td>${esc(p.date)}</td><td>${esc(p.method)}</td><td>${money(p.amount)}</td><td>${ro ? "" : `<button type="button" class="ghost" data-rp="${i}" aria-label="Remove">${icon("x")}</button>`}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">No payments yet.</p>`;
      q("#dBal").innerHTML = `Paid <b>${money(paidSum())}</b> · Balance due <b>${money(Math.max(0, t.total - paidSum()))}</b>`;
    }
  };
  const addLine = () => {
    const d = q("#lDesc"); if (!d || !d.value.trim()) return false;
    lines.push({ desc: d.value.trim(), qty: q("#lQty").value === "" ? 1 : num(q("#lQty").value), price: num(q("#lPrice").value) });
    d.value = q("#lQty").value = q("#lPrice").value = ""; draw(); return true;
  };
  const addPayment = () => {
    const a = q("#pAmt"); if (!a || num(a.value) <= 0) return false;
    payments.push({ date: q("#pDate").value || today(), amount: num(a.value), method: q("#pMethod").value });
    a.value = ""; draw(); return true;
  };
  const readPayload = () => {
    addLine(); if (!isQuote) addPayment();
    const t = totals();
    const p = { date: q("#dDate").value, customer: q("#dCustomer").value.trim(), site: q("#dSite").value.trim(), project: q("#dProject").value.trim(),
      taxPct: taxPct(), notes: q("#dNotes").value.trim(), items: lines.map(l => ({ ...l })), subtotal: t.sub, tax: t.tax, total: t.total };
    if (isQuote) p.status = q("#dStatus").value;
    else Object.assign(p, { dueDate: q("#dDue").value, quoteNumber: base.quoteNumber ?? "", payments: payments.map(x => ({ ...x })), paid: paidSum(), balance: Math.max(0, t.total - paidSum()) });
    return p;
  };
  q("#lAdd")?.addEventListener("click", addLine);
  q("#pAdd")?.addEventListener("click", addPayment);
  q("#lines").onclick = e => { const b = e.target.closest("[data-rm]"); if (b) { lines.splice(+b.dataset.rm, 1); draw(); } };
  q("#pays") && (q("#pays").onclick = e => { const b = e.target.closest("[data-rp]"); if (b) { payments.splice(+b.dataset.rp, 1); draw(); } });
  q("#dTax").oninput = draw;
  q("#mCancel").onclick = m.close;
  q("#dPrint").onclick = () => { const p = readPayload(); if (!p.items.length) { toast("Add at least one line item first.", true); return; } printDoc(kind, { ...p, number: rec?.number }); };
  q("#dWa").onclick = () => { const p = readPayload(); if (!p.items.length) { toast("Add at least one line item first.", true); return; } shareDoc(kind, { ...p, number: rec?.number }); };
  q("#dInv")?.addEventListener("click", () => {
    const p = readPayload(); m.close();
    openDoc("invoices", null, { customer: p.customer, site: p.site, project: p.project, taxPct: p.taxPct, items: p.items, notes: p.notes, quoteNumber: QUOTE_PREFIX + pad(rec.number) });
  });
  if (q("#mDel")) q("#mDel").onclick = () => { if (!confirm("Delete this?")) return; F.deleteDoc(F.doc(db, kind, rec.id)).catch(e => toast(errText(e), true)); m.close(); };
  q("#dForm").onsubmit = async e => {
    e.preventDefault(); if (ro) return;
    const p = readPayload();
    if (!p.customer) { toast("Please enter or choose a customer.", true); q("#dCustomer").focus(); return; }
    if (isNew) {
      if (!navigator.onLine) { toast("You're offline. New quotes and invoices need internet so they can get their number.", true); return; }
      const btn = q("#dSave"); btn.disabled = true;
      try { const n = await createNumbered(kind, p); toast(`${isQuote ? "Quote" : "Invoice"} ${prefix}${pad(n)} saved`); m.close(); }
      catch (err) { toast(errText(err), true); btn.disabled = false; }
    } else {
      F.updateDoc(F.doc(db, kind, rec.id), { ...p, updatedAt: F.serverTimestamp(), updatedBy: state.user.uid }).catch(err => toast(errText(err), true));
      m.close();
    }
  };
  draw();
}

function printDoc(kind, d) {
  const isQuote = kind === "quotes", c = state.company || {}, cur = c.currency || "", prefix = isQuote ? QUOTE_PREFIX : INVOICE_PREFIX;
  const rows = d.items.map(l => `<tr><td>${esc(l.desc)}</td><td class="r">${esc(l.qty)}</td><td class="r">${money(l.price)}</td><td class="r">${money(l.qty * l.price)}</td></tr>`).join("");
  const br = s => esc(s || "").replace(/\n/g, "<br>");
  $("#printArea").innerHTML = `<div class="qprint"><img class="plogo" src="logo.png" alt=""><h1>${esc(c.name || COMPANY_NAME)}</h1>
    <div>${br(c.address)}${c.phone || c.email ? `<br>${esc(c.phone || "")} ${esc(c.email || "")}` : ""}${c.taxNo ? `<br>Tax no: ${esc(c.taxNo)}` : ""}</div>
    <h2>${isQuote ? "Quotation" : "Invoice"} ${d.number ? prefix + pad(d.number) : ""}</h2>
    <p><b>Customer:</b> ${esc(d.customer)}<br>${d.site ? `<b>Project:</b> ${esc(d.site)}<br>` : ""}${d.project ? `<b>Work:</b> ${esc(d.project)}<br>` : ""}<b>Date:</b> ${esc(d.date)}${!isQuote && d.dueDate ? `<br><b>Due:</b> ${esc(d.dueDate)}` : ""}${d.quoteNumber ? `<br><b>Quote ref:</b> ${esc(d.quoteNumber)}` : ""}</p>
    <table><tr><th>Description</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">Amount</th></tr>${rows}
    <tr class="tot"><td colspan="3" class="r">Subtotal</td><td class="r">${esc(cur)}${money(d.subtotal)}</td></tr>
    <tr class="tot"><td colspan="3" class="r">Tax (${esc(d.taxPct)}%)</td><td class="r">${esc(cur)}${money(d.tax)}</td></tr>
    <tr class="tot"><td colspan="3" class="r">TOTAL</td><td class="r">${esc(cur)}${money(d.total)}</td></tr>
    ${isQuote ? "" : `<tr class="tot"><td colspan="3" class="r">Paid</td><td class="r">${esc(cur)}${money(d.paid)}</td></tr><tr class="tot"><td colspan="3" class="r">Balance due</td><td class="r">${esc(cur)}${money(d.balance)}</td></tr>`}</table>
    ${d.notes ? `<p>${br(d.notes)}</p>` : ""}<p style="margin-top:18px">${br(isQuote ? c.quoteTerms : c.invoiceTerms)}</p>
    ${!isQuote && c.bank ? `<p><b>Bank details</b><br>${br(c.bank)}</p>` : ""}</div>`;
  window.print();
}

function shareDoc(kind, d) {
  const isQuote = kind === "quotes", c = state.company || {}, cur = c.currency || "", prefix = isQuote ? QUOTE_PREFIX : INVOICE_PREFIX;
  const num_ = d.number ? prefix + pad(d.number) : "";
  const body = [
    `*${isQuote ? "Quotation" : "Invoice"} ${num_}* — ${c.name || COMPANY_NAME}`.replace("  ", " "),
    (d.site || d.project) ? `Project: ${d.site || d.project}` : "",
    d.items.slice(0, 8).map(l => `• ${l.desc} — ${l.qty} × ${money(l.price)}`).join("\n"),
    `Total: ${cur}${money(d.total)}`,
    isQuote ? (c.quoteTerms || "") : `Paid: ${cur}${money(d.paid)}  Balance: ${cur}${money(d.balance)}${d.dueDate ? `  Due: ${d.dueDate}` : ""}`,
    !isQuote && c.bank ? `Bank: ${c.bank}` : "",
  ].filter(Boolean).join("\n");
  const cust = (state.data.customers || []).find(x => norm(x.name) === norm(d.customer));
  let digits = String(cust?.phone || "").replace(/\D/g, "");
  const cc = String(c.countryCode || "").replace(/\D/g, "");
  if (digits && cc && digits.length <= 10) digits = cc + digits.replace(/^0+/, "");
  window.open(`https://wa.me/${digits}?text=${encodeURIComponent(body)}`, "_blank");
}

// =============================================================== staff accounts (assign roles)
function logActivity(action, details = "") {
  F.addDoc(F.collection(db, "activity"), { createdAt: F.serverTimestamp(), byUid: state.user.uid, byName: state.profile.name, action, details }).catch(() => {});
}

function genPassword() {
  const chars = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";      // no look-alike letters
  const a = new Uint32Array(9); globalThis.crypto.getRandomValues(a);
  return [...a].map(n => chars[n % chars.length]).join("");
}

function openUser(rec) {
  const isNew = !rec, self = rec?.id === state.user.uid;
  const ro = isNew ? level("users") < 2 : !canManageUser(rec);
  const roles = assignableRoles(), lockRS = ro || self;
  const roleOpts = !isNew && !roles.includes(rec.role) ? [rec.role, ...roles] : roles;
  const m = pageForm(`<form id="uForm"><h2>${isNew ? "New user" : ro ? "User" : "Edit user"}</h2><div class="formgrid">
    <label>Full name *<input name="name" value="${esc(rec?.name)}" ${ro ? "disabled" : ""} required></label>
    <label>Username *<input name="username" value="${esc(rec ? shownName(rec) : "")}" ${isNew && !ro ? "" : "readonly"} autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="e.g. staff" required></label>
    <label>Role<select name="role" ${lockRS ? "disabled" : ""}>${roleOpts.map(r => `<option ${r === (rec?.role || "Worker") ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></label>
    ${isNew ? `<label>Temporary password * (min 6)<div class="pwrow"><input name="password" type="text" autocomplete="off" value="${esc(genPassword())}"><button type="button" id="uGen">Generate</button></div></label>`
      : `<label>Status<select name="active" ${lockRS ? "disabled" : ""}><option value="1" ${rec.active === true ? "selected" : ""}>Active</option><option value="0" ${rec.active === true ? "" : "selected"}>Disabled</option></select></label>`}
    </div><p class="muted"><small>${isNew ? `They log in with this username (or <b>username@${esc(LOGIN_DOMAIN)}</b>) and the temporary password, and must choose their own password the first time.`
      : "Accounts are switched off rather than deleted, so their records stay intact."}</small></p>
    <div class="actions">${ro ? "" : `<button class="primary" id="uSave">Save</button>`}<button type="button" id="mCancel">${ro ? "Close" : "Cancel"}</button>
    ${isNew || ro || self || !isAdmin() ? "" : `<button type="button" id="uReset">Reset password…</button>`}
    ${isNew || ro || self ? "" : `<button type="button" class="danger" id="uRemove">Remove permanently…</button>`}</div></form>`);
  const f = n => m.el.querySelector(`[name="${n}"]`);
  $("#mCancel", m.el).onclick = m.close;
  if ($("#uGen", m.el)) $("#uGen", m.el).onclick = () => { f("password").value = genPassword(); };
  if ($("#uReset", m.el)) $("#uReset", m.el).onclick = () => { m.close(); openResetPassword(rec); };
  if ($("#uRemove", m.el)) $("#uRemove", m.el).onclick = () => { m.close(); removeUserFlow(rec); };
  $("#uForm", m.el).onsubmit = async e => {
    e.preventDefault(); if (ro) return;
    const name = f("name").value.trim(), newRole = lockRS && !isNew ? rec.role : f("role").value;
    if (!name) { toast("Enter the full name.", true); return; }
    $("#uSave", m.el).disabled = true;
    try {
      if (isNew) {
        const typed = norm(f("username").value);
        const login = typed.includes("@") ? typed : `${typed}@${LOGIN_DOMAIN}`;           // a plain username becomes username@domain
        const uname = usernameOf(login) || typed.split("@")[0];
        if (!/^[a-z0-9][a-z0-9._-]{1,30}$/.test(uname) || (typed.includes("@") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed))) {
          toast("Username: 2-31 letters, numbers, dots, dashes or underscores, no spaces.", true); $("#uSave", m.el).disabled = false; return;
        }
        const pw = f("password").value;
        if (pw.length < 6) { toast("Password must be at least 6 characters.", true); $("#uSave", m.el).disabled = false; return; }
        if ((state.data.users || []).some(u => norm(shownName(u)) === uname || norm(u.email) === norm(login))) {
          toast(`The username "${uname}" is already used by someone on the team. Remove that person first, or pick another username.`, true);
          $("#uSave", m.el).disabled = false; return;
        }
        let uid, loginUsed = login;
        for (let tries = 0; ; tries++) {
          try { uid = await F.createAccountWithoutSwitching(loginUsed, pw); break; }
          catch (err) {
            // an old, removed login still holds this address: quietly give the new person a fresh one behind the same username
            if (!String(err?.code).includes("email-already-in-use") || typed.includes("@") || tries >= 4) throw err;
            loginUsed = `${uname}.${Math.random().toString(36).slice(2, 6)}@${LOGIN_DOMAIN}`;
          }
        }
        await F.setDoc(F.doc(db, "users", uid), { name, email: loginUsed, username: uname, role: newRole, active: true, mustChangePassword: true, createdAt: F.serverTimestamp(), createdBy: state.user.uid });
        await F.setDoc(F.doc(db, "logins", uname), { email: loginUsed, uid }).catch(() => {});
        logActivity("User added", `${name} (${uname}) as ${newRole}`);
        toast(`${name} added. Username: ${uname}`);
      } else {
        const active = lockRS ? rec.active === true : f("active").value === "1";
        const admins = (state.data.users || []).filter(u => u.role === ADMIN_ROLE && u.active === true).length;
        if (rec.role === ADMIN_ROLE && rec.active === true && (newRole !== ADMIN_ROLE || !active) && admins <= 1) {
          toast("You can't remove or disable the last Admin.", true); $("#uSave", m.el).disabled = false; return;
        }
        await F.updateDoc(F.doc(db, "users", rec.id), { name, role: newRole, active, updatedAt: F.serverTimestamp(), updatedBy: state.user.uid });
        const changes = [rec.role !== newRole ? `role ${rec.role} → ${newRole}` : "", (rec.active === true) !== active ? (active ? "enabled" : "disabled") : ""].filter(Boolean).join(", ");
        if (changes) logActivity("User changed", `${name}: ${changes}`);
      }
      m.close();
    } catch (err) { toast(errText(err), true); $("#uSave", m.el).disabled = false; }
  };
}

// Set a new temporary password for someone else (no email needed). The server helper does the actual change.
function openResetPassword(rec) {
  const m = modal(`<form id="rpForm"><h2>Reset password</h2>
    <p class="muted">Set a new temporary password for <b>${esc(rec.name)}</b>. They must choose their own password the next time they log in. No email is needed.</p>
    <label>New temporary password (min 6)<div class="pwrow"><input name="pw" type="text" autocomplete="off" value="${esc(genPassword())}"><button type="button" id="rpGen">Generate</button></div></label>
    <div class="err" id="rpErr"></div>
    <div class="actions"><button class="primary" id="rpGo">Reset password</button><button type="button" id="rpCancel">Cancel</button></div></form>`);
  const pw = () => m.el.querySelector('[name="pw"]');
  $("#rpCancel", m.el).onclick = m.close;
  $("#rpGen", m.el).onclick = () => { pw().value = genPassword(); };
  $("#rpForm", m.el).onsubmit = async e => {
    e.preventDefault();
    const val = pw().value;
    if (val.length < 6) { $("#rpErr", m.el).textContent = "The password must be at least 6 characters."; return; }
    $("#rpGo", m.el).disabled = true; $("#rpErr", m.el).textContent = "";
    try {
      await F.resetUserPassword(rec.id, val);
      m.el.innerHTML = `<h2>Password reset</h2><p><b>${esc(rec.name)}</b> can now log in with this temporary password:</p>
        <p style="font-size:1.4rem;font-weight:700;letter-spacing:.04em"><code>${esc(val)}</code></p>
        <p class="muted"><small>They will be asked to choose their own password straight away.</small></p><div class="actions"><button class="primary" id="rpDone">Done</button></div>`;
      $("#rpDone", m.el).onclick = m.close;
    } catch (err) { $("#rpErr", m.el).textContent = errText(err); $("#rpGo", m.el).disabled = false; }
  };
}

// =============================================================== roles & permissions (Admin only)
function renderRoles() {
  const cur = JSON.parse(JSON.stringify(state.perms?.roles || DEFAULT_PERMS));
  let sel = EDITABLE_ROLES[0];
  const draw = () => {
    $("#view").innerHTML = `<div class="card sec"><h2>${icon("roles")} Roles & permissions</h2>
      <p class="muted">Choose what each role can do. <b>Admin</b> always has full authority and is the only one who can change this page. Owner and Partner come next, and you decide how much each role may do. Changes apply to everyone within seconds.</p>
      <div class="seg">${EDITABLE_ROLES.map(r => `<button data-r="${r}" class="${r === sel ? "on" : ""}">${esc(r)}</button>`).join("")}</div>
      ${MODULES.map(([k, label]) => `<div class="permrow"><span>${esc(label)}</span><select data-mod="${k}">${LEVELS.map(([v, l]) => `<option value="${v}" ${(+cur[sel]?.[k] || 0) === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>`).join("")}
      <div class="permrow"><span>Attendance: see <b>only their own</b> entries</span><select data-own="timesheets_own"><option value="0" ${cur[sel]?.timesheets_own ? "" : "selected"}>No — sees everyone's</option><option value="1" ${cur[sel]?.timesheets_own ? "selected" : ""}>Yes — own entries only</option></select></div>
      <div class="actions savebar"><button class="primary" id="pSave">Save permissions</button><button id="pReset">Reset ${esc(sel)} to defaults</button></div></div>`;
    $("#view").onchange = e => {
      const s = e.target;
      if (s.dataset.mod) cur[sel][s.dataset.mod] = +s.value;
      else if (s.dataset.own) cur[sel][s.dataset.own] = s.value === "1";
    };
    $("#view").onclick = e => {
      const b = e.target.closest("[data-r]"); if (b) { sel = b.dataset.r; draw(); return; }
      if (e.target.id === "pReset") { cur[sel] = JSON.parse(JSON.stringify(DEFAULT_PERMS[sel])); draw(); }
      if (e.target.id === "pSave") {
        F.setDoc(F.doc(db, "settings", "permissions"), { roles: cur, updatedAt: F.serverTimestamp(), updatedBy: state.user.uid })
          .then(() => { toast("Permissions saved."); logActivity("Permissions changed", "Role permissions were updated"); })
          .catch(err => toast(errText(err), true));
      }
    };
  };
  draw();
}

// =============================================================== software updates
function renderUpdates() {
  const r = state.release, st = updateStatus(), edit = level("updates") >= 2;
  $("#view").innerHTML = `<div class="card sec"><h2>${icon("updates", { animate: true })} Software updates</h2>
    <dl class="kvlist"><dt>This device runs</dt><dd>${APP_NAME} v${APP_VERSION} (${esc(channel())})</dd>
      <dt>Latest published</dt><dd>${r?.version ? `v${esc(r.version)} ${r.required ? badge("Required") : ""}` : "Nothing published yet"}</dd>
      ${r?.publishedAt ? `<dt>Published</dt><dd>${esc(fmtStamp(toDate(r.publishedAt)?.getTime?.()))} by ${esc(r.publishedByName || "")}</dd>` : ""}
      <dt>Status here</dt><dd>${st === "ok" ? `${icon("check", { size: 16 })} Up to date` : st === "available" ? `${icon("bell", { size: 16 })} Update available` : `${icon("alert", { size: 16 })} Update required`}</dd></dl>
    ${r?.notes ? `<div class="note"><b>Release notes</b>${esc(r.notes).replace(/\n/g, "<br>")}</div>` : ""}
    ${r?.downloadUrl ? `<p><a href="${esc(r.downloadUrl)}" target="_blank" rel="noopener">Extra download link</a></p>` : ""}</div>
    ${edit ? `<div class="card sec"><h2>${icon("download")} Publish a new update</h2>
      <p class="muted"><small>1) Upload the new files online. 2) Wait until it is live. 3) Come back here, enter the same version and a short "what\x27s new", and press Publish. Tick <b>Required</b> only after you have opened the new version yourself and checked it.</small></p>
      <form id="relForm"><div class="formgrid"><label>New version number *<input id="rVer" placeholder="1.1.0" value="${esc(r?.version ? bump(r.version) : "")}"></label>
        <label>Required before use?<select id="rReq"><option value="0">No — just tell people</option><option value="1">Yes — block until updated</option></select></label>
        <label class="wide">Extra download link (optional, https)<input id="rUrl" type="url" placeholder="only needed if you also hand out a new installer"></label>
        <label class="wide">What's new<textarea id="rNotes" rows="3"></textarea></label></div>
        <div class="err" id="rErr"></div><div class="actions"><button class="primary" id="rGo">Publish update</button></div></form></div>` : ""}
    <div class="card sec"><h3>Previous releases</h3><div id="relHist"><p class="muted">${spin()}</p></div></div>`;
  const hist = $("#relHist");
  F.getDocs(F.collection(db, "releases")).then(s => {
    const rows = s.docs.map(d => d.data()).sort((a, b) => cmpVer(b.version, a.version));
    hist.innerHTML = rows.length ? rows.map(x => `<div class="note"><b>v${esc(x.version)} ${x.required ? badge("Required") : ""}</b>${esc(x.notes || "").replace(/\n/g, "<br>")}</div>`).join("") : `<p class="muted">None yet.</p>`;
  }).catch(() => { hist.innerHTML = `<p class="muted">Not available.</p>`; });
  if (edit) $("#relForm").onsubmit = async e => {
    e.preventDefault();
    const version = $("#rVer").value.trim(), url = $("#rUrl").value.trim(), notes = $("#rNotes").value.trim(), required = $("#rReq").value === "1";
    const err = msg => { $("#rErr").textContent = msg; };
    if (!/^\d+\.\d+\.\d+$/.test(version)) return err("Version must look like 1.2.0");
    if (r?.version && cmpVer(version, r.version) <= 0) return err(`Version must be higher than the current ${r.version}.`);
    if (url && !/^https:\/\//i.test(url)) return err("The link must start with https://");
    if (required && cmpVer(APP_VERSION, version) < 0 && !confirm(`This device is on v${APP_VERSION}. Have you already run "firebase deploy" for v${version}? If not, press Cancel and wait for it first, otherwise everyone (including you) will be locked out. Publish now?`)) return;
    $("#rGo").disabled = true; err("");
    try {
      const rec = { version, required, notes, downloadUrl: url, publishedAt: F.serverTimestamp(), publishedBy: state.user.uid, publishedByName: state.profile.name };
      await F.setDoc(F.doc(db, "settings", "release"), rec);
      await F.addDoc(F.collection(db, "releases"), rec);
      logActivity("Update published", `v${version}${required ? " (required)" : ""}`);
      toast(`Version ${version} published.`);
    } catch (e2) { err(errText(e2)); $("#rGo").disabled = false; }
  };
}
const bump = v => { const p = String(v).split(".").map(Number); p[2] = (p[2] || 0) + 1; return p.join("."); };

// =============================================================== company details + customer page
function renderCompany() {
  if (!state.companyLoaded) {
    $("#view").innerHTML = `<div class="card sec"><h2>${icon("company")} Company details</h2>${state.companyErr
      ? `<div class="empty">Could not load the company details.<br><small class="muted">${esc(errText(state.companyErr))}</small><div class="actions" style="justify-content:center;margin-top:.8rem"><button type="button" id="coRetry">Try again</button></div></div>`
      : `<div class="empty">${spin()}</div>`}</div>`;
    if ($("#coRetry")) $("#coRetry").onclick = () => { state.companyErr = null; renderCompany(); watchCompany(authGeneration); };
    return;
  }
  const c = state.company || {}, edit = level("company") >= 2, dis = edit ? "" : "disabled";
  const link = `${location.origin}/report`.replace(/^app:\/\/[^/]+/, "https://brconstructions-employee.web.app");
  $("#view").innerHTML = `<form class="card sec" id="coForm"><h2>${icon("company")} Company details</h2><p class="muted"><small>Shown on printed quotes and invoices.</small></p>
    <div class="formgrid">
      <label>Company name<input name="name" value="${esc(c.name || COMPANY_NAME)}" ${dis}></label>
      <label>Phone<input name="phone" value="${esc(c.phone)}" ${dis}></label>
      <label>Email<input name="email" value="${esc(c.email)}" ${dis}></label>
      <label>Tax / GST / VAT number<input name="taxNo" value="${esc(c.taxNo)}" ${dis}></label>
      <label class="wide">Address<textarea name="address" rows="2" ${dis}>${esc(c.address)}</textarea></label>
      <label>Currency symbol<input name="currency" value="${esc(c.currency)}" placeholder="e.g. ₹ $ €" ${dis}></label>
      <label>Phone country code (for WhatsApp)<input name="countryCode" value="${esc(c.countryCode)}" placeholder="e.g. 91" ${dis}></label>
      <label>Default tax %<input name="defaultTax" type="number" step="any" value="${esc(c.defaultTax ?? 0)}" ${dis}></label>
      <label>Invoice due after (days)<input name="payDays" type="number" value="${esc(c.payDays ?? 14)}" ${dis}></label>
      <label>Check project staff (supervisors and workers) in automatically at sign-in<select name="autoCheckIn" ${dis}><option ${c.autoCheckIn !== "No" ? "selected" : ""}>Yes</option><option ${c.autoCheckIn === "No" ? "selected" : ""}>No</option></select></label>
      <label class="wide">Quote terms<textarea name="quoteTerms" rows="2" ${dis}>${esc(c.quoteTerms)}</textarea></label>
      <label class="wide">Invoice terms<textarea name="invoiceTerms" rows="2" ${dis}>${esc(c.invoiceTerms)}</textarea></label>
      <label class="wide">Bank details (printed on invoices)<textarea name="bank" rows="2" ${dis}>${esc(c.bank)}</textarea></label></div>
    ${edit ? `<div class="actions"><button class="primary">Save company details</button></div>` : ""}</form>
    <div class="card sec"><h2>${icon("feedback")} Customer page</h2><p class="muted">Customers can report a problem or leave feedback without logging in. Reports appear in <b>Issues</b>, feedback in <b>Feedback</b>.</p>
      <label><input type="checkbox" id="pubOpen" disabled> Customer page is switched on</label>
      <p><code id="pubLink">${esc(link)}</code></p><div class="actions"><button id="pubCopy">Copy link</button><a href="${esc(link)}" target="_blank" rel="noopener"><button type="button">Open</button></a></div>
      <p class="muted"><small>The page only works once the web version is published online. Switch it off any time if you get spam.</small></p></div>`;
  // the customer-page switch is read separately and enabled once known (it no longer delays the form)
  Promise.resolve(F.getDoc(F.doc(db, "settings", "public"))).then(sn => { const cb = $("#pubOpen"); if (cb) { cb.checked = sn.exists() && sn.data().open === true; cb.disabled = !edit; } }).catch(() => { const cb = $("#pubOpen"); if (cb) cb.disabled = !edit; });
  $("#coForm").addEventListener("input", () => { state.companyDirty = true; });
  $("#pubCopy").onclick = () => { navigator.clipboard?.writeText(link).then(() => toast("Link copied"), () => toast(link)); };
  if (!edit) return;
  $("#pubOpen").onchange = e => F.setDoc(F.doc(db, "settings", "public"), { open: e.target.checked, name: state.company?.name || COMPANY_NAME, phone: state.company?.phone || "" }, { merge: true })
    .then(() => { toast(e.target.checked ? "Customer page is ON" : "Customer page is OFF"); logActivity("Customer page", e.target.checked ? "switched on" : "switched off"); }).catch(err => toast(errText(err), true));
  $("#coForm").onsubmit = async e => {
    e.preventDefault();
    const g = n => $(`[name="${n}"]`, $("#coForm")).value.trim();
    const data = { name: g("name") || COMPANY_NAME, phone: g("phone"), email: g("email"), taxNo: g("taxNo"), address: g("address"), currency: g("currency"),
      countryCode: g("countryCode"), defaultTax: num(g("defaultTax")), payDays: num(g("payDays")), autoCheckIn: g("autoCheckIn"), quoteTerms: g("quoteTerms"), invoiceTerms: g("invoiceTerms"), bank: g("bank") };
    try {
      await F.setDoc(F.doc(db, "settings", "company"), data, { merge: true });
      await F.setDoc(F.doc(db, "settings", "public"), { name: data.name, phone: data.phone }, { merge: true });
      state.companyDirty = false; logActivity("Company details saved"); toast("Company details saved.");
    } catch (err) { toast(errText(err), true); }
  };
}

// =============================================================== remove a user completely (frees the username)
function askConfirm(title, html, okLabel = "Yes", danger = false) {
  return new Promise(resolve => {
    const m = modal(`<h2>${esc(title)}</h2>${html}<div class="actions"><button class="${danger ? "danger" : "primary"}" id="acOk">${esc(okLabel)}</button><button type="button" id="acNo">Cancel</button></div>`);
    let done = false;
    const onEsc = e => { if (e.key === "Escape") fin(false); };
    const fin = v => { if (done) return; done = true; document.removeEventListener("keydown", onEsc); m.close(); resolve(v); };
    document.addEventListener("keydown", onEsc);
    $("#acOk", m.el).onclick = () => fin(true); $("#acNo", m.el).onclick = () => fin(false);
  });
}

async function removeUserFlow(rec) {
  const ok = await askConfirm(`Remove ${rec.name}?`,
    `<p>This removes <b>${esc(rec.name)}</b> from BR One for good, so the username <b>${esc(shownName(rec))}</b> can be used again.</p>
     <p class="muted">Records they created (timesheets, quotes, invoices…) stay. This cannot be undone. If you only want to stop them logging in for now, set them to Disabled instead.</p>`, "Remove permanently", true);
  if (!ok) return;
  const admins = (state.data.users || []).filter(u => u.role === ADMIN_ROLE && u.active === true).length;
  if (rec.role === ADMIN_ROLE && rec.active === true && admins <= 1) { toast("You can't remove the last Admin.", true); return; }
  try { await F.removeUser(rec.id); logActivity("User removed", `${rec.name} (${shownName(rec)})`); toast(`${rec.name} removed. The username ${shownName(rec)} is free again.`); }
  catch (err) { toast(errText(err), true); }
}

async function clearDisabledAccounts() {
  const off = (state.data.users || []).filter(u => u.active !== true && canManageUser(u));
  if (!off.length) { toast("There are no disabled accounts to clear."); return; }
  const ok = await askConfirm("Clear disabled accounts?",
    `<p>These ${off.length} switched-off account${off.length > 1 ? "s" : ""} will be deleted and their usernames freed:</p><p><b>${off.map(u => esc(`${u.name} (${shownName(u)})`)).join("<br>")}</b></p>
     <p class="muted">Records they created stay. This cannot be undone.</p>`, `Remove ${off.length}`, true);
  if (!ok) return;
  let done = 0, failed = "";
  for (const u of off) { try { await F.removeUser(u.id); done++; } catch (err) { failed = errText(err); } }
  toast(done ? `${done} account${done > 1 ? "s" : ""} removed, usernames cleared.${failed ? " Some failed: " + failed : ""}` : failed, !done);
}

// =============================================================== calling staff to the cabin
// The Owner / Partner (anyone given "Call staff") rings a person. Their screen shows a full-screen alert and plays a loud
// alarm until they answer. The Windows program also brings its window to the front over other programs (Chrome, etc.).
const DEFAULT_CALL_MSG = "Please come to the cabin";
const CALL_TTL = 120000;
// Online status: every signed-in copy of BR One writes a "last seen" time every minute. Someone is offline when it is older than 2.5 minutes.
const PRESENCE_EVERY = 60000, PRESENCE_FRESH = 150000;
function beat() {
  if (!state.user || !state.profile || navigator.onLine === false || state.beatBusy) return;
  state.beatBusy = true; state.beatAt = Date.now();
  F.updateDoc(F.doc(db, "users", state.user.uid), { lastSeen: F.serverTimestamp(), online: true })
    .then(() => { state.presenceOk = true; }).catch(() => { state.presenceOk = false; })
    .finally(() => { state.beatBusy = false; drawCalls(); });
}
function startPresence() {
  stopPresence(); state.presenceOk = null; beat();
  state.presenceTimer = setInterval(beat, PRESENCE_EVERY);
}
function stopPresence() { clearInterval(state.presenceTimer); state.presenceTimer = null; }
async function markOffline() {
  if (!state.user) return;
  stopPresence();
  try { await Promise.race([F.updateDoc(F.doc(db, "users", state.user.uid), { online: false }).catch(() => {}), new Promise(r => setTimeout(r, 1200))]); } catch (e) { /* ignore */ }
}
async function signOutNow() { await markOffline(); F.signOut(auth); }
window.addEventListener("pagehide", () => { try { if (state.user) F.updateDoc(F.doc(db, "users", state.user.uid), { online: false }); } catch (e) { /* best effort */ } });
const skewMs = () => state.clockSkew || 0;                      // how far this device's clock is ahead of the server's
const isOnline = u => {
  const t = u.lastSeen?.toMillis?.();
  return !!t && u.online !== false && (Date.now() - skewMs() - t) < PRESENCE_FRESH;
};                                                       // rings for 2 minutes, then "No answer"
const CALL_LABEL = { ringing: "Ringing", coming: "Coming", missed: "No answer", cancelled: "Cancelled" };
const BASE_TITLE = document.title;
let audioCtx = null, alarmTimer = null, titleTimer = null, callOverlay = null, callMissTimer = null, callNote = null;

function unlockAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
  } catch (e) { /* no sound available */ }
}
["pointerdown", "keydown", "touchstart"].forEach(ev => document.addEventListener(ev, unlockAudio, { passive: true }));

// The call sound is the company chime (sounds/cabin-chime.wav), repeated until the call is answered.
let chimeBuf = null, chimeLoading = false;
function loadChime() {
  if (chimeBuf || chimeLoading) return;
  chimeLoading = true;
  try {
    unlockAudio();
    fetch("sounds/cabin-chime.wav").then(r => r.arrayBuffer())
      .then(b => new Promise((ok, no) => audioCtx.decodeAudioData(b, ok, no)))
      .then(buf => { chimeBuf = buf; }).catch(() => { chimeLoading = false; });
  } catch (e) { chimeLoading = false; }
}
function ring() {
  try {
    if (chimeBuf && audioCtx) {
      const src = audioCtx.createBufferSource(), g = audioCtx.createGain();
      src.buffer = chimeBuf; g.gain.value = 1; src.connect(g); g.connect(audioCtx.destination); src.start();
    } else { const a = new Audio("sounds/cabin-chime.wav"); a.volume = 1; a.play().catch(() => {}); }
  } catch (e) { /* no sound available */ }
  try { navigator.vibrate?.([350, 150, 350]); } catch (e) { /* ignore */ }
}
function startAlarm() {
  stopAlarm(); unlockAudio(); loadChime(); ring();
  alarmTimer = setInterval(ring, 2900);                                       // chime is 2.2 s long, then a short pause
  let on = false;
  titleTimer = setInterval(() => { on = !on; document.title = on ? "📣 YOU ARE BEING CALLED" : BASE_TITLE; }, 600);
}
function stopAlarm() {
  clearInterval(alarmTimer); clearInterval(titleTimer); alarmTimer = titleTimer = null;
  document.title = BASE_TITLE;
}

function showCallAlert(c) {
  if (callOverlay?.dataset.id === c.id) return;
  hideCallAlert();
  const wrap = document.createElement("div");
  wrap.className = "callalert"; wrap.dataset.id = c.id;
  const msg = (c.message || "").trim() || DEFAULT_CALL_MSG;
  wrap.innerHTML = `<div class="callbox"><div class="callkicker">Call to cabin</div>
    <div class="callic"><span class="ring r1"></span><span class="ring r2"></span>${icon("bell", { size: 64 })}</div>
    <h1 class="callmsg">${esc(msg)}</h1><p class="callfrom">From <b>${esc(c.fromName || "the office")}</b></p>
    <button class="big" id="callGo">I'm coming</button></div>`;
  document.body.appendChild(wrap); callOverlay = wrap;
  wrap.querySelector("#callGo").onclick = () => answerCall(c.id);
  startAlarm();
  try { window.BR_DESKTOP?.callAlert?.(true, `${c.fromName || "The office"} is calling you`); } catch (e) { /* older Windows program */ }
  try {
    if ("Notification" in window && Notification.permission === "granted") {
      callNote = new Notification("BR One — you are being called", { body: `${c.fromName || "The office"} wants you in the cabin`, requireInteraction: true, tag: "br-call" });
      callNote.onclick = () => window.focus();
    }
  } catch (e) { /* ignore */ }
  callMissTimer = setTimeout(() => {
    F.updateDoc(F.doc(db, "calls", c.id), { status: "missed", answeredAt: F.serverTimestamp() }).catch(() => {});
    hideCallAlert();
  }, Math.max(1000, CALL_TTL - (Date.now() - c._ts)));
}

function hideCallAlert() {
  clearTimeout(callMissTimer); callMissTimer = null;
  if (callOverlay) { callOverlay.remove(); callOverlay = null; stopAlarm(); try { window.BR_DESKTOP?.callAlert?.(false); } catch (e) { /* ignore */ } }
  try { callNote?.close(); } catch (e) { /* ignore */ } callNote = null;
}

function answerCall(id) {
  hideCallAlert();
  F.updateDoc(F.doc(db, "calls", id), { status: "coming", answeredAt: F.serverTimestamp() })
    .then(() => toast("They have been told you are coming.")).catch(err => toast(errText(err), true));
}

function stopCalls() {
  [state.callInUnsub, state.callOutUnsub, state.callUsersUnsub].forEach(u => u?.());
  state.callInUnsub = state.callOutUnsub = state.callUsersUnsub = null;
  state.calls = []; state.callUsers = [];
  clearInterval(state.callTick); state.callTick = null; stopPresence();
  hideCallAlert();
}

function watchCalls() {
  stopCalls(); loadChime();
  const gen = authGeneration, me = state.user.uid;
  try { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission(); } catch (e) { /* ignore */ }
  // everyone: am I being called?
  state.callInUnsub = F.onSnapshot(F.query(F.collection(db, "calls"), F.where("toUid", "==", me), F.where("status", "==", "ringing")), snap => {
    if (gen !== authGeneration) return;
    const now = Date.now();
    const rows = snap.docs.map(d => { const x = d.data({ serverTimestamps: "estimate" }); return { ...x, id: d.id, _ts: x.createdAt?.toMillis?.() ?? now }; })
      .filter(c => now - c._ts < CALL_TTL).sort((a, b) => b._ts - a._ts);
    if (rows[0]) showCallAlert(rows[0]); else hideCallAlert();
  }, () => {});
  startPresence();
  if (level("calls") < 2) return;
  state.callTick = setInterval(drawCalls, 15000);
  // callers: who can I call, and what happened to my calls
  state.callUsersUnsub = F.onSnapshot(F.collection(db, "users"), snap => {
    if (gen !== authGeneration) return;
    state.callUsersErr = null; state.callUsers = snap.docs.map(d => ({ ...d.data(), id: d.id }));
    const mine = state.callUsers.find(u => u.id === me)?.lastSeen?.toMillis?.();
    if (mine && mine !== state.seenMine && state.beatAt && Date.now() - state.beatAt < 20000) { state.seenMine = mine; state.clockSkew = state.beatAt - mine; }
    drawCalls();
  }, err => { state.callUsersErr = err; drawCalls(); });
  state.callOutUnsub = F.onSnapshot(F.query(F.collection(db, "calls"), F.orderBy("createdAt", "desc"), F.limit(25)), snap => {
    if (gen !== authGeneration) return;
    const now = Date.now();
    state.calls = snap.docs.map(d => { const x = d.data({ serverTimestamps: "estimate" }); return { ...x, id: d.id, _ts: x.createdAt?.toMillis?.() ?? now }; });
    state.calls.filter(c => c.fromUid === me && c.status === "ringing" && now - c._ts > CALL_TTL)
      .forEach(c => F.updateDoc(F.doc(db, "calls", c.id), { status: "missed", closedAt: F.serverTimestamp() }).catch(() => {}));
    drawCalls();
  }, () => {});
}

function renderCalls() {
  $("#view").innerHTML = `<div class="card sec"><h2>${icon("bell")} Call staff to the cabin</h2>
      <p class="muted">Press <b>Call</b> next to a name. Their screen fills with an alert and a loud alarm plays until they answer — even if the Windows program is hidden behind Chrome or other programs.</p>
      <label>Message<input id="callMsg" maxlength="120" value="${esc(DEFAULT_CALL_MSG)}" autocomplete="off"></label>
      <div class="actions"><button type="button" id="callTest">Test the alarm sound on this computer</button></div></div>
    <div class="card sec"><h3>Staff</h3><div id="callList"></div></div>
    <div class="card sec"><h3>Recent calls</h3><div id="callRecent"></div></div>`;
  $("#callTest").onclick = () => { unlockAudio(); startAlarm(); setTimeout(stopAlarm, 3200); };
  $("#view").onclick = e => {
    const call = e.target.closest("[data-call]"), cancel = e.target.closest("[data-cancel]");
    if (call) placeCall(call.dataset.call);
    else if (cancel) F.updateDoc(F.doc(db, "calls", cancel.dataset.cancel), { status: "cancelled", closedAt: F.serverTimestamp() }).catch(err => toast(errText(err), true));
  };
  drawCalls();
}

function drawCalls() {
  const list = $("#callList"), recent = $("#callRecent"); if (!list || !state.user) return;
  const me = state.user.uid, known = state.presenceOk === true;                  // is the online status working on this device?
  const ringing = new Map(state.calls.filter(c => c.fromUid === me && c.status === "ringing" && Date.now() - c._ts < CALL_TTL).map(c => [c.toUid, c]));
  const people = state.callUsers.filter(u => u.active === true && u.id !== me)
    .sort((a, b) => (known ? Number(isOnline(b)) - Number(isOnline(a)) : 0) || String(a.name).localeCompare(String(b.name)));
  const hint = state.presenceOk === false ? `<p class="muted callhint">Online status is not available yet, so everyone can be called. Ask your Admin to publish the latest Firestore rules.</p>` : "";
  list.innerHTML = hint + (people.length ? people.map(u => {
    const r = ringing.get(u.id), on = isOnline(u), off = known && !on;
    return `<div class="callrow ${off ? "isoff" : ""}"><div class="who"><span class="pdot ${known ? (on ? "on" : "off") : ""}"></span><b>${esc(u.name)}</b><small class="muted"> ${esc(u.role)}${known ? (on ? " · Online" : " · Offline") : ""}</small></div>
      ${r ? `${badge("Ringing")}<button type="button" data-cancel="${esc(r.id)}">Cancel</button>` : off ? `<button type="button" disabled title="${esc(u.name)} is offline">Offline</button>` : `<button type="button" class="primary" data-call="${esc(u.id)}">${icon("bell", { size: 16 })} Call</button>`}</div>`;
  }).join("") : `<p class="muted">${state.callUsersErr ? "The staff list could not be loaded: " + esc(errText(state.callUsersErr)) : state.callUsers.length ? "No other active staff." : "Loading…"}</p>`);
  if (recent) recent.innerHTML = state.calls.length ? state.calls.slice(0, 12).map(c => `<div class="callrow"><div><b>${esc(c.fromName || "")} → ${esc(c.toName || "")}</b>
      <small class="muted"> ${esc(fmtStamp(c._ts))}${c.message ? " · " + esc(c.message) : ""}</small></div>${badge(CALL_LABEL[c.status] || c.status)}</div>`).join("") : `<p class="muted">No calls yet.</p>`;
}
function placeCall(uid) {
  const u = state.callUsers.find(x => x.id === uid); if (!u) return;
  if (state.presenceOk === true && !isOnline(u)) { toast(`${u.name} is offline, so they cannot be called.`, true); drawCalls(); return; }
  const message = ($("#callMsg")?.value || "").trim() || DEFAULT_CALL_MSG;
  F.addDoc(F.collection(db, "calls"), { fromUid: state.user.uid, fromName: state.profile.name, toUid: uid, toName: u.name, message, status: "ringing", createdAt: F.serverTimestamp() })
    .then(() => toast(`Calling ${u.name}…`)).catch(err => toast(errText(err), true));
}

// =============================================================== Android: app lock (PIN + fingerprint / face)
// Off by default. The person turns it on in Settings (this phone only) and chooses a 4-6 digit PIN. While on, opening the app, or
// coming back after a short break, asks for the PIN, or the phone's fingerprint / face when the phone has one. Five wrong PINs
// log the person out, so the account password is needed again. The password login itself is not replaced.
const LOCK_AWAY_MS = 10000, LOCK_MAX_FAILS = 5;
let bioBusyUntil = 0, lockEl = null;
const bioAvailable = () => typeof window.BR_ANDROID?.biometricAuth === "function";
const lockKey = k => `br.lock.${k}.${state.user?.uid || ""}`;
const lockEnabled = () => bioAvailable() && !!state.user && pref(lockKey("on"), "0") === "1" && !!pref(lockKey("pin"), "");
const bioUsable = () => { try { return bioAvailable() && (window.BR_ANDROID.biometricStatus?.() || "ok") === "ok"; } catch (e) { return false; } };

async function hashPin(pin, salt) {
  const text = `${salt}|${pin}|${state.user?.uid || ""}`;
  try {
    const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(d)].map(x => x.toString(16).padStart(2, "0")).join("");
  } catch (e) { let h = 5381; for (const c of text) h = ((h << 5) + h + c.charCodeAt(0)) | 0; return "x" + h; }
}
async function pinMatches(pin) { return (await hashPin(pin, pref(lockKey("salt"), ""))) === pref(lockKey("pin"), "-"); }

function bioPrompt(title) {
  return new Promise(resolve => {
    bioBusyUntil = Date.now() + 120000;
    window.__brBioResult = r => { bioBusyUntil = Date.now() + 2500; resolve(String(r)); };
    try { window.BR_ANDROID.biometricAuth(title); } catch (e) { bioBusyUntil = 0; resolve("error"); }
  });
}

const lockSvg = (paths, size = 26) => `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const FINGERPRINT_SVG = lockSvg('<path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"/><path d="M14 13.12c0 2.38 0 6.38-1 8.88"/><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"/><path d="M2 12a10 10 0 0 1 18-6"/><path d="M2 16h.01"/><path d="M21.8 16c.2-2 .131-5.354 0-6"/><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"/><path d="M8.65 22c.21-.66.45-1.32.57-2"/><path d="M9 6.8a6 6 0 0 1 9 5.2v2"/>', 30);
const BACKSPACE_SVG = lockSvg('<path d="M10 5a2 2 0 0 0-1.344.519l-6.328 5.74a1 1 0 0 0 0 1.481l6.328 5.741A2 2 0 0 0 10 19h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z"/><path d="m12 9 6 6"/><path d="m18 9-6 6"/>', 26);
const dotsHtml = (n, len) => Array.from({ length: len }, (_, i) => `<span class="${i < n ? "on" : ""}"></span>`).join("");

function showLock(restart) {
  if (lockEl) return;
  const len = Math.min(6, Math.max(4, num(pref(lockKey("len"), "4")) || 4));
  let entered = "", busy = false;
  const el = document.createElement("div");
  el.className = "biolock"; lockEl = el;
  const keys = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-k="${n}"><span>${n}</span></button>`).join("");
  el.innerHTML = `<div class="lockglow"></div><div class="biobox"><div class="lockbrand">${logoImg("big")}</div>
    <h2>Welcome back, ${esc(firstName())}</h2><p class="lockmsg" id="lockMsg">Enter your PIN${bioUsable() ? " or use your fingerprint" : ""}</p>
    <div class="pindots" id="pinDots">${dotsHtml(0, len)}</div>
    <div class="keypad">${keys}<button type="button" class="kalt" id="kBio" ${bioUsable() ? "" : "disabled"} aria-label="Use fingerprint or face">${bioUsable() ? FINGERPRINT_SVG : ""}</button>
      <button type="button" data-k="0"><span>0</span></button><button type="button" class="kalt" id="kDel" aria-label="Delete">${BACKSPACE_SVG}</button></div>
    <button class="lockout" id="lockOut">Forgot PIN? Log out</button></div>`;
  document.body.appendChild(el);
  const done = () => { state.unlocked = true; setPref(lockKey("fail"), "0"); lockEl = null; el.classList.add("leaving"); setTimeout(() => el.remove(), 220); if (restart) startApp(); };
  const draw = () => { el.querySelector("#pinDots").innerHTML = dotsHtml(entered.length, len); };
  const wrong = () => {
    const fails = num(pref(lockKey("fail"), "0")) + 1; setPref(lockKey("fail"), String(fails));
    entered = ""; draw();
    const box = el.querySelector("#pinDots"); box.classList.add("shake"); setTimeout(() => box.classList.remove("shake"), 500);
    if (fails >= LOCK_MAX_FAILS) { setPref(lockKey("fail"), "0"); el.remove(); lockEl = null; toast("Too many wrong PINs. Please log in with your password.", true); signOutNow(); return; }
    const msg = el.querySelector("#lockMsg"); msg.textContent = `Wrong PIN. ${LOCK_MAX_FAILS - fails} ${LOCK_MAX_FAILS - fails === 1 ? "try" : "tries"} left.`; msg.classList.add("bad");
    try { navigator.vibrate?.([40, 60, 40]); } catch (e) { /* ignore */ }
  };
  const tryBio = async () => { if (!bioUsable() || busy) return; busy = true; const r = await bioPrompt("Unlock BR One"); busy = false; if (r === "ok" && lockEl === el) done(); };
  el.onclick = async e => {
    const k = e.target.closest("[data-k]"), bio = e.target.closest("#kBio"), del = e.target.closest("#kDel"), out = e.target.closest("#lockOut");
    if (out) { el.remove(); lockEl = null; signOutNow(); return; }
    if (bio) { tryBio(); return; }
    if (del) { entered = entered.slice(0, -1); draw(); return; }
    if (k && entered.length < len && !busy) {
      try { navigator.vibrate?.(8); } catch (e) { /* ignore */ }
      el.querySelector("#lockMsg").classList.remove("bad");
      entered += k.dataset.k; draw();
      if (entered.length === len) { busy = true; const ok = await pinMatches(entered); busy = false; if (ok) done(); else wrong(); }
    }
  };
  if (bioUsable()) setTimeout(tryBio, 300);
}
function hideLock() { lockEl?.remove(); lockEl = null; }

// the Android shell tells us how long the app was away
window.__brResumed = ms => {
  if (!lockEnabled() || !state.unlocked || Date.now() < bioBusyUntil) return;
  if (ms > LOCK_AWAY_MS) { state.unlocked = false; showLock(false); }
};

// ---- Settings: turn on / change PIN / turn off
function askNewPin(title) {
  return new Promise(resolve => {
    const m = modal(`<h2>${esc(title)}</h2><p class="muted">Choose 4 to 6 digits. You will use it to open BR One on this phone.</p>
      <form id="pinForm"><label>New PIN<input id="pin1" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" required></label>
      <label>Repeat PIN<input id="pin2" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="off" required></label>
      <div class="err" id="pinErr"></div><div class="actions"><button class="primary">Save PIN</button><button type="button" id="pinNo">Cancel</button></div></form>`);
    let finished = false;
    const fin = v => { if (finished) return; finished = true; document.removeEventListener("keydown", onEsc); m.close(); resolve(v); };
    const onEsc = e => { if (e.key === "Escape") fin(null); };
    document.addEventListener("keydown", onEsc);
    $("#pin1", m.el).focus();
    $("#pinNo", m.el).onclick = () => fin(null);
    $("#pinForm", m.el).onsubmit = e => {
      e.preventDefault();
      const a = $("#pin1", m.el).value.trim(), b = $("#pin2", m.el).value.trim(), err = $("#pinErr", m.el);
      if (!/^[0-9]{4,6}$/.test(a)) { err.textContent = "The PIN must be 4 to 6 digits (numbers only)."; return; }
      if (a !== b) { err.textContent = "The two PINs are different."; return; }
      fin(a);
    };
  });
}

// proves it is the owner of the phone: current PIN, fingerprint / face, or (if the PIN is forgotten) the account password
function confirmOwner(title) {
  return new Promise(resolve => {
    const m = modal(`<h2>${esc(title)}</h2><form id="coForm"><label id="coLabel">Your PIN<input id="coIn" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></label>
      <div class="err" id="coErr"></div><div class="actions"><button class="primary">Confirm</button>${bioUsable() ? `<button type="button" id="coBio">${icon("lock", { size: 18 })} Fingerprint / face</button>` : ""}<button type="button" id="coNo">Cancel</button></div>
      <p><button type="button" class="ghost" id="coForgot">I forgot my PIN: use my password</button></p></form>`);
    let usePw = false, finished = false;
    const fin = v => { if (finished) return; finished = true; document.removeEventListener("keydown", onEsc); m.close(); resolve(v); };
    const onEsc = e => { if (e.key === "Escape") fin(false); };
    document.addEventListener("keydown", onEsc);
    $("#coIn", m.el).focus();
    $("#coNo", m.el).onclick = () => fin(false);
    if ($("#coBio", m.el)) $("#coBio", m.el).onclick = async () => { if ((await bioPrompt(title)) === "ok") fin(true); };
    $("#coForgot", m.el).onclick = () => {
      usePw = true; const l = $("#coLabel", m.el); l.firstChild.textContent = "Your account password";
      const i = $("#coIn", m.el); i.removeAttribute("inputmode"); i.removeAttribute("maxlength"); i.setAttribute("autocomplete", "current-password"); i.value = ""; i.focus();
      $("#coForgot", m.el).remove();
    };
    $("#coForm", m.el).onsubmit = async e => {
      e.preventDefault();
      const v = $("#coIn", m.el).value, err = $("#coErr", m.el);
      try {
        if (usePw) { await F.reauthenticateWithCredential(auth.currentUser, F.EmailAuthProvider.credential(auth.currentUser.email, v)); fin(true); }
        else if (await pinMatches(v.trim())) fin(true);
        else err.textContent = "That PIN is not right.";
      } catch (er) { err.textContent = errText(er); }
    };
  });
}

async function savePin(pin) {
  const salt = Math.random().toString(36).slice(2) + Date.now().toString(36);
  setPref(lockKey("salt"), salt); setPref(lockKey("pin"), await hashPin(pin, salt));
  setPref(lockKey("len"), String(pin.length)); setPref(lockKey("fail"), "0"); setPref(lockKey("on"), "1");
}
async function lockTurnOn() {
  const pin = await askNewPin("Set a PIN"); if (!pin) return;
  await savePin(pin);
  toast("App lock is on. BR One will ask for your PIN when you open it."); renderSettings();
}
async function lockChangePin() {
  if (!(await confirmOwner("Change your PIN"))) return;
  const pin = await askNewPin("Choose a new PIN"); if (!pin) return;
  await savePin(pin); toast("PIN changed."); renderSettings();
}
async function lockTurnOff() {
  if (!(await confirmOwner("Turn off the app lock"))) return;
  setPref(lockKey("on"), "0"); toast("App lock turned off."); renderSettings();
}

// =============================================================== settings (everyone)
function renderSettings() {
  if (typing()) return;
  const p = state.profile, r = state.release, st = updateStatus();
  const theme = pref("br.theme", "auto"), scale = pref("br.scale", "normal"), auto = pref("br.auto." + state.user.uid, "1");
  const opts = (list, cur) => list.map(([v, l]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${l}</option>`).join("");
  $("#view").innerHTML = `<div class="card sec"><h2>${icon("users")} My account</h2>
      <dl class="kvlist"><dt>Name</dt><dd>${esc(p.name)}</dd><dt>Username</dt><dd>${esc(state.profile.username || state.user.email)}</dd><dt>Role</dt><dd>${esc(p.role)}</dd></dl>
      <h3>Change my password</h3><form id="pwForm"><div class="formgrid"><label class="wide">Current password<input name="old" type="password" autocomplete="current-password" required></label>
      <label>New password (min 6)<input name="n1" type="password" autocomplete="new-password" required></label><label>Repeat new password<input name="n2" type="password" autocomplete="new-password" required></label></div>
      <div class="actions"><button class="primary">Change password</button></div></form></div>
    <div class="card sec"><h2>${icon("settings")} Preferences (this device)</h2><div class="formgrid">
      <label>Appearance<select id="sTheme">${opts([["auto", "Match my device"], ["light", "Light"], ["dark", "Dark"]], theme)}</select></label>
      <label>Text size<select id="sScale">${opts([["normal", "Normal"], ["large", "Large"]], scale)}</select></label>
      ${bioAvailable() ? (lockEnabled()
        ? `<div class="setrow wide"><div class="sr-t"><b>App lock is on</b><small class="muted">BR One asks for your PIN${bioUsable() ? " or fingerprint / face" : ""} every time you open it.</small></div><div class="sr-b"><button type="button" id="sLockChange">Change PIN</button><button type="button" id="sLockOff">Turn off</button></div></div>`
        : `<div class="setrow wide"><div class="sr-t"><b>App lock</b><small class="muted">Off. Turn it on to open BR One with a PIN${bioUsable() ? " or your fingerprint / face" : ""} each time.</small></div><div class="sr-b"><button type="button" id="sLockOn">Turn on</button></div></div>`) : ""}
      <div class="setrow wide"><div class="sr-t"><b>Call alert</b><small class="muted">Plays the call sound for 3 seconds.</small></div><div class="sr-b"><button type="button" id="sCallTest">Test sound</button></div></div>
      ${isField() && level("timesheets") >= 2 ? `<label class="wide">Check me in automatically when I sign in<select id="sAuto">${opts([["1", "Yes"], ["0", "No"]], auto)}</select></label>` : ""}</div></div>
    <div class="card sec"><h2>${icon("server")} About ${APP_NAME}</h2><dl class="kvlist">
      <dt>Version</dt><dd>${APP_VERSION} (built ${esc(BUILD_DATE)})</dd><dt>Running as</dt><dd>${esc(channel())}</dd>
      <dt>Connection</dt><dd>${navigator.onLine ? "Online" : "Offline — changes sync later"}</dd>
      <dt>Latest published</dt><dd>${r?.version ? "v" + esc(r.version) : "Nothing published yet"} ${r?.version && st === "ok" ? `· ${icon("check", { size: 16 })} up to date` : st === "available" ? `· ${icon("bell", { size: 16 })} update available` : ""}</dd>
      <dt>Company</dt><dd>${esc(state.company?.name || COMPANY_NAME)}</dd><dt>Project</dt><dd>${esc(firebaseConfig.projectId)}</dd></dl>
      ${r?.notes ? `<div class="note"><b>What's new in v${esc(r.version)}</b>${esc(r.notes).replace(/\n/g, "<br>")}</div>` : ""}
      <div class="actions"><button id="sCheck">Check for updates</button><button id="sCache">Clear cache & reload</button>
      ${st !== "ok" ? `<button class="primary" id="sUpdate">${bundled() ? "Reconnect and update" : "Update now"}</button>` : ""}
      <button class="danger" id="sOut">Log out</button></div></div>`;
  $("#sTheme").onchange = e => { setPref("br.theme", e.target.value); applyPrefs(); };
  $("#sScale").onchange = e => { setPref("br.scale", e.target.value); applyPrefs(); };
  $("#sAuto")?.addEventListener("change", e => setPref("br.auto." + state.user.uid, e.target.value));
  if ($("#sLockOn")) $("#sLockOn").onclick = lockTurnOn;
  if ($("#sLockChange")) $("#sLockChange").onclick = lockChangePin;
  if ($("#sLockOff")) $("#sLockOff").onclick = lockTurnOff;
  $("#sCallTest").onclick = () => { unlockAudio(); startAlarm(); setTimeout(stopAlarm, 3200); toast("Playing the call alarm…"); };
  $("#sOut").onclick = requestLogout;
  $("#sCache").onclick = hardReload;
  $("#sUpdate")?.addEventListener("click", () => (bundled() ? reconnectOnline() : hardReload()));
  $("#sCheck").onclick = async () => {
    try {
      const s = await F.getDoc(F.doc(db, "settings", "release")); state.release = s.exists() ? s.data() : null;
      const now = updateStatus(); toast(now === "ok" ? "You're up to date." : "An update is available."); gate(false); renderSettings();
    } catch (e) { toast(errText(e), true); }
  };
  $("#pwForm").onsubmit = async e => {
    e.preventDefault();
    const g = n => $(`[name="${n}"]`, $("#pwForm")).value;
    if (g("n1").length < 6) { toast("New password must be at least 6 characters.", true); return; }
    if (g("n1") !== g("n2")) { toast("The new passwords do not match.", true); return; }
    try {
      await F.reauthenticateWithCredential(auth.currentUser, F.EmailAuthProvider.credential(auth.currentUser.email, g("old")));
      await F.updatePassword(auth.currentUser, g("n1"));
      toast("Password changed."); $("#pwForm").reset();
    } catch (err) { toast(errText(err), true); }
  };
}

// =============================================================== offline support
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
