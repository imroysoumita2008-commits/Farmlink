/* common.js - the ONE place for everything every page needs:
   Firebase setup, API calls, helpers, modal, login/sign-up dialog, header buttons, login state.
   Pages import from here instead of copy-pasting. Change something here and every page gets it. */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, signOut, updateProfile
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

/* ------------------------------ settings ------------------------------ */
// Backend address. To test against your own server, set window.FARMLINK_API before this file loads,
// or run in the browser console:  localStorage.setItem("fl_api", "http://localhost:8000")
const DEFAULT_API = "https://farmlink-blush-two.vercel.app";
export const API_BASE = (() => {
  try { return (window.FARMLINK_API || localStorage.getItem("fl_api") || DEFAULT_API).replace(/\/+$/, ""); }
  catch { return DEFAULT_API; }
})();
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyD4WTvU6acF-bJmt18ixw9h7NiSj02gSUA",
  authDomain: "farmar-bdc91.firebaseapp.com",
  projectId: "farmar-bdc91",
  storageBucket: "farmar-bdc91.firebasestorage.app",
  messagingSenderId: "243096587347",
  appId: "1:243096587347:web:36a1823355fec785054aa6",
  measurementId: "G-P7HRESRJFF"
};
// Same list as CATEGORIES in backed/core.py. Home, Explore, Create and Edit all use these names.
export const CATEGORIES = [
  "Tractors", "Trucks", "Vans", "Trailers",
  "Harvesters", "Seed Drills", "Tillers", "Threshers", "Water Pumps", "Irrigation Equipment",
  "Wood", "Fertilizer", "Seeds", "Pesticides", "Animal Feed",
  "Sprayers", "Rotavators", "Ploughs", "Attachments", "Hand Tools", "Other Tools", "Other"
];
export const CONDITIONS = ["Excellent", "Very good", "Good", "Fair"];

export const auth = getAuth(initializeApp(FIREBASE_CONFIG));
export { onAuthStateChanged, signOut, signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile };

/* ------------------------------ small helpers ------------------------------ */
export const $ = s => document.querySelector(s);
export const money = n => "₹" + Number(n || 0).toLocaleString("en-IN");
export const safe = s => String(s ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const LOADING = '<div class="empty loading-box"><b>Loading…</b></div>';

let toastTimer;
export function toast(message) {
  const el = $("#toast");
  if (!el) return;
  if (!el.hasAttribute("role")) { el.setAttribute("role", "status"); el.setAttribute("aria-live", "polite"); }
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

/** Disable a button while an async action runs, so nothing is sent twice. */
export async function busy(btn, label, fn) {
  if (!btn || btn.disabled) return;
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = label;
  try { return await fn(); }
  finally { btn.disabled = false; btn.textContent = old; }
}

/* ------------------------------ API ------------------------------ */
/** Talks to the FastAPI backend. Adds the login token when logged in. Throws Error(message) on failure. */
export async function request(path, { method = "GET", body, formData } = {}) {
  const headers = {};
  if (auth.currentUser) headers.Authorization = "Bearer " + await auth.currentUser.getIdToken();
  if (body !== undefined) headers["Content-Type"] = "application/json";   // formData: browser sets its own
  let res;
  try {
    res = await fetch(API_BASE + path, {
      method, headers,
      body: formData || (body !== undefined ? JSON.stringify(body) : undefined)
    });
  } catch {
    throw new Error("Cannot reach the server. Check your connection, and that the backend allows this website (ALLOWED_ORIGINS).");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // The backend answers a missing ROUTE with exactly "Not found." / "Method not allowed." (a missing
    // listing says "Listing not found."). That means the deployed backend is older than this frontend.
    if ((res.status === 404 && data.detail === "Not found.") || (res.status === 405 && !!data.detail))
      throw new Error("The server is out of date (missing " + method + " " + path.split("?")[0] + "). Redeploy the backend.");
    throw new Error(data.detail || `Request failed (${res.status})`);
  }
  return data;
}

/* ------------------------------ saved equipment (stored on this device) ------------------------------ */
export function savedIds() {
  try { return new Set(JSON.parse(localStorage.getItem("fl_saved") || "[]")); }
  catch { return new Set(); }
}
export function toggleSaved(id) {
  const s = savedIds();
  s.has(id) ? s.delete(id) : s.add(id);
  try { localStorage.setItem("fl_saved", JSON.stringify([...s])); } catch { /* private mode */ }
  return s.has(id);
}

/* ------------------------------ equipment cards ------------------------------ */
export function imageMarkup(x) {
  return x.image
    ? `<img src="${safe(x.image)}" alt="${safe(x.title)}" loading="lazy" decoding="async" onerror="this.parentElement.innerHTML='<div class=&quot;fallback&quot; aria-hidden=&quot;true&quot;>🚜</div>'">`
    : '<div class="fallback" aria-hidden="true">🚜</div>';
}

export function equipCard(x, { save = false, label = "View" } = {}) {
  const id = String(x.id);
  const isSaved = save && savedIds().has(id);
  return `<article class="equip"><div class="equipimg" data-detail="${safe(id)}">${imageMarkup(x)}
    <span class="tag">${safe(x.category || "Equipment")}</span>
    ${save ? `<button class="heart ${isSaved ? "saved" : ""}" data-save="${safe(id)}" aria-label="Save ${safe(x.title)}" aria-pressed="${isSaved}"><span aria-hidden="true">${isSaved ? "♥" : "♡"}</span></button>` : ""}</div>
    <div class="equipbody"><h3 data-detail="${safe(id)}">${safe(x.title)}</h3>
    <div class="meta"><span><span aria-hidden="true">⌖</span> ${safe(x.location || "Location not specified")}</span><span>${x.available === false ? "Unavailable" : "Available"}</span></div>
    <div class="pricerow"><div class="price">${money(x.price)} <small>/ ${safe(x.unit || "day")}</small></div>
    <a class="btn secondary small" href="equipment.html?id=${encodeURIComponent(id)}" aria-label="${safe(label)}: ${safe(x.title)}">${safe(label)}</a></div></div></article>`;
}

/** Make cards inside `root` clickable (open details, save heart). Safe to call after every re-render. */
export function wireCards(root) {
  if (!root) return;
  root.onclick = e => {
    const heart = e.target.closest("[data-save]");
    if (heart) {
      const on = toggleSaved(heart.dataset.save);
      heart.classList.toggle("saved", on);
      heart.innerHTML = `<span aria-hidden="true">${on ? "♥" : "♡"}</span>`;
      heart.setAttribute("aria-pressed", String(on));
      return;
    }
    const d = e.target.closest("[data-detail]");
    if (d) location.href = "equipment.html?id=" + encodeURIComponent(d.dataset.detail);
  };
}

/* ------------------------------ modal ------------------------------ */
const MODAL_CSS = `.modalbg{display:none;position:fixed;inset:0;z-index:30;background:#15251acc;align-items:center;justify-content:center;padding:16px}
.modalbg.open{display:flex}.modal{position:relative;background:#fff;border-radius:17px;width:min(100%,500px);max-height:90vh;overflow:auto;padding:25px}
.modal .close{position:absolute;right:13px;top:11px;border:0;background:#eff3ed;border-radius:50%;width:31px;height:31px;font-size:20px;color:#183d2b;cursor:pointer}
.modal .field{margin:12px 0}.modal .field label{display:block;font-size:11px;font-weight:700;color:#536153;margin-bottom:6px}
.modal .field input,.modal .field select,.modal .field textarea{width:100%;border:1px solid #dfe5dc;border-radius:9px;padding:11px 12px;font:inherit}
.modal .rolegrid{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin:15px 0}.modal .rolegrid button{border:1px solid #e6eae3;border-radius:11px;padding:14px;background:#fff;text-align:left;cursor:pointer}
.modal .rolegrid button.selected{border:2px solid #285c3d;background:#f1f6ef}
.modal .btn{border:0;border-radius:10px;padding:12px 16px;font-weight:700;cursor:pointer}.modal .btn.primary{background:#183d2b;color:#fff}.modal .btn.outline{background:#fff;border:1px solid #e6eae3;color:#183d2b}`;

function ensureModal() {
  if ($("#modalbg")) return;                       // the page already has one
  const style = document.createElement("style");
  style.textContent = MODAL_CSS;
  document.head.appendChild(style);
  document.body.insertAdjacentHTML("beforeend", '<div class="modalbg" id="modalbg"><section class="modal" id="modal"></section></div>');
}
let lastFocus = null, labelSeq = 0;
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Give every <label> inside `root` a matching control (older markup had labels with no `for`). */
export function linkLabels(root) {
  root.querySelectorAll("label:not([for])").forEach(label => {
    if (label.querySelector("input,select,textarea")) return;          // already wraps its control
    const control = label.parentElement?.querySelector("input,select,textarea");
    if (!control) return;
    control.id = control.id || "fl-field-" + (++labelSeq);
    label.htmlFor = control.id;
  });
}

export function openModal(html) {
  ensureModal();
  const m = $("#modal");
  if (!$("#modalbg").classList.contains("open")) lastFocus = document.activeElement;
  m.innerHTML = html;
  m.setAttribute("role", "dialog");
  m.setAttribute("aria-modal", "true");
  const heading = m.querySelector("h1,h2,h3");
  if (heading) { heading.id = heading.id || "modalTitle"; m.setAttribute("aria-labelledby", heading.id); }
  m.querySelectorAll("[data-close]").forEach(b => {
    if (!b.getAttribute("aria-label")) b.setAttribute("aria-label", "Close dialog");
    b.addEventListener("click", closeModal);
  });
  linkLabels(m);
  $("#modalbg").classList.add("open");
  (m.querySelector("input,select,textarea") || m.querySelector(FOCUSABLE) || m).focus?.();
  return m;
}
export function closeModal() {
  const bg = $("#modalbg");
  if (!bg?.classList.contains("open")) return;
  bg.classList.remove("open");
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  lastFocus = null;
}
document.addEventListener("click", e => { if (e.target.id === "modalbg") closeModal(); });
document.addEventListener("keydown", e => {
  if (!$("#modalbg")?.classList.contains("open")) return;
  if (e.key === "Escape") { closeModal(); return; }
  if (e.key !== "Tab") return;                                          // keep Tab inside the dialog
  const items = [...$("#modal").querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0], last = items.at(-1);
  if (e.shiftKey && (document.activeElement === first || !$("#modal").contains(document.activeElement))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

/* ------------------------------ login state ------------------------------ */
export const session = { user: null, ready: false };   // user = {uid, name, email, role, ...profile} or null
const listeners = [];
let pendingAuth = null;

/** Run `cb(user)` once the login state is known, and again on every login / logout. */
export function onUser(cb) {
  listeners.push(cb);
  if (session.ready) Promise.resolve().then(() => cb(session.user));
}
/** Tell common.js a login/sign-up is running, so it waits for it before reading the profile. */
export function trackAuth(promise) {
  pendingAuth = promise;
  promise.catch(() => {}).finally(() => { if (pendingAuth === promise) pendingAuth = null; });
}

export function updateHeader() {
  const u = session.user;
  const a = $("#headerAuth"), v = $("#headerAvatar");
  if (a) a.textContent = u ? "Log out" : "Log in";
  if (v) v.textContent = (u?.name || "F").slice(0, 1).toUpperCase();
}

onAuthStateChanged(auth, async fu => {
  if (pendingAuth) await pendingAuth.catch(() => {});
  if (fu) {
    session.user = {
      uid: fu.uid,
      name: fu.displayName || fu.email?.split("@")[0] || "FarmLink Member",
      email: fu.email, role: "farmer"
    };
    try {
      const p = await request("/api/profile/me");
      if (auth.currentUser?.uid !== fu.uid) return;          // someone else logged in meanwhile
      session.user = { ...session.user, ...(p.profile || p) };
    } catch (e) { console.warn("Profile lookup failed:", e.message); }
  } else {
    session.user = null;
  }
  session.ready = true;
  updateHeader();
  for (const cb of listeners) {
    try { await cb(session.user); } catch (e) { console.error(e); }
  }
});

/** For actions that need a login: returns true if logged in, otherwise opens the login dialog. */
export function requireUser() {
  if (session.user) return true;
  openAuth("login");
  return false;
}

/** Message shown in place of a list when logged out. */
export function loginPrompt(el, title, text) {
  el.innerHTML = `<div class="empty"><div class="big">🔐</div><b>${safe(title)}</b><p>${safe(text)}</p><button class="btn primary" data-login>Log in</button></div>`;
  el.querySelector("[data-login]").onclick = () => openAuth("login");
}

/* ------------------------------ login / sign-up dialog ------------------------------ */
const AUTH_ERRORS = {
  "auth/email-already-in-use": "This email already has an account. Log in instead.",
  "auth/invalid-email": "Enter a valid email address.",
  "auth/weak-password": "Use a stronger password with at least 6 characters.",
  "auth/invalid-credential": "Incorrect email or password.",
  "auth/network-request-failed": "Network error. Check your connection."
};

export function openAuth(mode = "login") {
  const signup = mode === "signup";
  let role = "farmer";
  const m = openModal(`<button class="close" type="button" data-close aria-label="Close dialog"><span aria-hidden="true">×</span></button>
    <div class="eyebrow">WELCOME TO FARMLINK</div>
    <h2 id="authHeading">${signup ? "Create your account" : "Welcome back"}</h2>
    <p>${signup ? "Join your local equipment network." : "Log in to continue to FarmLink."}</p>
    <form id="authForm">
      ${signup ? `<div class="field"><label>Your name</label><input name="name" required maxlength="60" placeholder="Your name"></div>
      <div class="rolegrid" role="group" aria-label="I am a"><button type="button" class="selected" aria-pressed="true" data-role="farmer">🌱 <b>I'm a farmer</b><p>Find and rent equipment.</p></button>
      <button type="button" aria-pressed="false" data-role="owner">🚜 <b>I'm an owner</b><p>List equipment for rent.</p></button></div>` : ""}
      <div class="field"><label>Email</label><input name="email" type="email" required placeholder="you@example.com" autocomplete="email"></div>
      <div class="field"><label>Password</label><input name="password" type="password" minlength="6" required placeholder="At least 6 characters" autocomplete="${signup ? "new-password" : "current-password"}"></div>
      <button class="btn primary" style="width:100%" type="submit">${signup ? "Create account" : "Log in"}</button>
    </form>
    <p style="text-align:center">${signup ? 'Already registered? <a href="#" id="switchAuth">Log in</a>' : 'New to FarmLink? <a href="#" id="switchAuth">Create an account</a>'}</p>`);

  m.querySelectorAll("[data-role]").forEach(b => b.onclick = () => {
    role = b.dataset.role;
    m.querySelectorAll("[data-role]").forEach(x => { x.classList.toggle("selected", x === b); x.setAttribute("aria-pressed", String(x === b)); });
  });
  m.querySelector("#switchAuth").onclick = e => { e.preventDefault(); openAuth(signup ? "login" : "signup"); };

  m.querySelector("#authForm").onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const email = String(f.get("email")).trim(), password = String(f.get("password"));
    const submit = e.target.querySelector('[type="submit"]');
    submit.disabled = true;
    const flow = (async () => {
      if (signup) {
        const name = String(f.get("name")).trim();
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        await updateProfile(cred.user, { displayName: name });
        try { await request("/api/profile/create", { method: "POST", body: { name, role } }); }
        catch (err) { console.warn("Profile sync pending:", err.message); }   // healed later by /api/profile/me
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
    })();
    trackAuth(flow);
    try {
      await flow;
      closeModal();
      toast(signup ? "Account created." : "Logged in successfully.");
    } catch (err) {
      const msg = AUTH_ERRORS[err.code] || err.message || "Authentication failed.";
      let box = m.querySelector("#authError");
      if (!box) { box = document.createElement("p"); box.id = "authError"; box.setAttribute("role", "alert"); box.style.color = "#a12d1f"; e.target.prepend(box); }
      box.textContent = msg;
      toast(msg);
    } finally {
      submit.disabled = false;
    }
  };
}

/* ------------------------------ header buttons (same on every page) ------------------------------ */
function wireHeader() {
  $("#headerAuth")?.addEventListener("click", async () => {
    if (auth.currentUser) {
      try { await signOut(auth); toast("Logged out"); } catch (e) { toast(e.message); }
    } else openAuth("login");
  });
  $("#headerAvatar")?.addEventListener("click", () => { location.href = "profile.html"; });
  $("#notificationButton")?.addEventListener("click", () =>
    openModal('<button class="close" type="button" data-close><span aria-hidden="true">×</span></button><h2>Notifications</h2><p>Booking updates and new messages will appear here.</p>'));
  if (!$("#search")) {   // the explore page handles its own search box
    $("#topSearch")?.addEventListener("keydown", e => {
      if (e.key === "Enter") location.href = "explore.html?q=" + encodeURIComponent(e.target.value);
    });
  }
  document.querySelectorAll("[data-auth]").forEach(b => b.addEventListener("click", () => openAuth("login")));
}
wireHeader();
