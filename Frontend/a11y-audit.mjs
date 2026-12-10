// Lightweight accessibility audit (NOT a replacement for axe-core / Lighthouse - run those too, see README).
// Checks every page in real Chromium: lang/title/landmarks, names of controls, labels, alt text, duplicate ids,
// reflow at 320px (WCAG 1.4.10), and text contrast against solid backgrounds. Exit code 1 if anything fails.
import { startServer, launch, openPage, item, ME } from "./harness.mjs";

const PAGES = ["index.html", "home.html", "explore.html", "equipment.html?id=e1", "create.html", "bookings.html",
  "messages.html", "my-listings.html", "my-needs.html", "profile.html"];
const api = { "GET /api/equipment": { equipment: [item(1), item(2)], next_before: null },
  "GET /api/equipment/e1": { equipment: item(1, { description: "Good tractor", owner_id: "x", owner: "Alice", condition: "Good" }) },
  "GET /api/profile/me": { profile: { uid: ME.uid, name: "Bob", role: "farmer", email: ME.email } },
  "GET /api/bookings": { bookings: [] }, "GET /api/messages/conversations": { conversations: [] },
  "GET /api/equipment/mine": { equipment: [item(1)] }, "GET /api/needs": { needs: [] } };

function audit() {
  const out = [], q = s => [...document.querySelectorAll(s)];
  const visible = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const text = e => (e.textContent || "").replace(/\s+/g, " ").trim();
  const nameOf = e => e.getAttribute("aria-label") || (e.getAttribute("aria-labelledby") &&
    document.getElementById(e.getAttribute("aria-labelledby"))?.textContent) || text(e) || e.getAttribute("title") ||
    e.querySelector("img[alt]")?.alt || "";
  const id = e => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (e.className && typeof e.className === "string" ? "." + e.className.split(" ")[0] : "");
  if (!document.documentElement.lang) out.push("html has no lang");
  if (!document.title.trim()) out.push("page has no title");
  if (!q("main").length) out.push("no <main> landmark");
  if (!q(".skip-link").length) out.push("no skip link");
  if (q("h1").length < 1) out.push("no <h1>");
  q("img").filter(visible).forEach(i => { if (!i.hasAttribute("alt")) out.push("img without alt: " + i.src.slice(0, 40)); });
  q("button,[role=button],a[href]").filter(visible).forEach(e => { if (!nameOf(e).trim()) out.push("no accessible name: " + id(e)); });
  q("input:not([type=hidden]),select,textarea").filter(visible).forEach(e => {
    const labelled = e.getAttribute("aria-label") || e.getAttribute("aria-labelledby") || e.closest("label") ||
      (e.id && document.querySelector(`label[for="${CSS.escape(e.id)}"]`));
    if (!labelled) out.push("form control without label: " + id(e));
  });
  const ids = {}; q("[id]").forEach(e => ids[e.id] = (ids[e.id] || 0) + 1);
  Object.entries(ids).filter(([, n]) => n > 1).forEach(([k]) => out.push("duplicate id: " + k));
  q("[onclick]:not(button):not(a):not([role=button]):not([tabindex])").filter(visible).forEach(e => out.push("click handler on non-focusable: " + id(e)));
  // contrast
  const lum = c => { const f = v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
  const parse = s => { const m = s.match(/[\d.]+/g)?.map(Number); return m ? { c: m.slice(0, 3), a: m[3] ?? 1 } : null; };
  let manual = 0; const seen = new Set();
  q("body *").filter(visible).forEach(e => {
    if (![...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return;
    const s = getComputedStyle(e), fg = parse(s.color); let bg = null, el = e, grad = false;
    while (el) { const cs = getComputedStyle(el); if (cs.backgroundImage !== "none") { grad = true; break; }
      const b = parse(cs.backgroundColor); if (b && b.a > .95) { bg = b; break; } el = el.parentElement; }
    if (grad) { manual++; return; }
    bg = bg || { c: [255, 255, 255] };
    const L1 = lum(fg.c), L2 = lum(bg.c), ratio = (Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05);
    const size = parseFloat(s.fontSize), bold = parseInt(s.fontWeight) >= 700, large = size >= 24 || (size >= 18.66 && bold);
    const key = id(e) + ratio.toFixed(1);
    if (ratio < (large ? 3 : 4.5) && !seen.has(key) && fg.a > .95) { seen.add(key);
      out.push(`low contrast ${ratio.toFixed(2)}:1 ${s.color} on ${s.backgroundColor}: ${id(e)} "${text(e).slice(0, 25)}"`); }
  });
  return { out, manual };
}

const { server, url } = await startServer();
const browser = await launch();
let total = 0;
for (const page of PAGES) {
  for (const [label, viewport] of [["desktop", { width: 1280, height: 900 }], ["320px", { width: 320, height: 700 }]]) {
    const r = await openPage(browser, url, page, { user: ME, api, viewport });
    await r.p.waitForTimeout(500);
    const { out, manual } = await r.p.evaluate(audit);
    const overflow = await r.p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (label === "320px" && overflow > 1) out.push(`horizontal scroll at 320px (${overflow}px too wide)`);
    total += out.length;
    console.log(`${out.length ? "FAIL" : "ok  "} ${page} [${label}] ${out.length} issue(s), ${manual} gradient-backed text need manual contrast check`);
    out.forEach(m => console.log("     - " + m));
    await r.ctx.close();
  }
}
await browser.close(); server.close();
console.log(total ? `\n${total} issue(s) found` : "\nNo issues found by this audit");
process.exit(total ? 1 : 0);
