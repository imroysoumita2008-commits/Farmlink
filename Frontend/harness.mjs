// Test harness: serves ./frontend, replaces the Firebase SDK and the API with in-browser stubs. No network used.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || "playwright");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const API = "https://farmlink-blush-two.vercel.app";

export function startServer() {
  const server = http.createServer((req, res) => {
    const file = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/$/, "/index.html"));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, "127.0.0.1", () => r({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

const FIREBASE_APP = `export const initializeApp = c => ({ c });`;
const FIREBASE_AUTH = `
const user = window.__USER || null;
const auth = { currentUser: user ? { uid: user.uid, displayName: user.name, email: user.email, getIdToken: async () => "tok" } : null };
export const getAuth = () => auth;
export const onAuthStateChanged = (a, cb) => { setTimeout(() => cb(auth.currentUser), 0); };
export const signOut = async () => {};
export const signInWithEmailAndPassword = async () => { window.__signedIn = true; };
export const createUserWithEmailAndPassword = async () => ({ user: {} });
export const updateProfile = async () => {};`;

export const item = (i, extra = {}) => ({ id: "e" + i, title: "Tractor " + i, category: "Tractors", price: 100 + i,
  unit: "day", location: "Pune", available: true, image: "", created_at: 1000 - i, ...extra });

/** Opens a page. `api` maps "METHOD /path" -> object | (url, body) => object. Records every API call in `calls`. */
export async function openPage(browser, base, page, { user = null, api = {}, viewport, reducedMotion } = {}) {
  const ctx = await browser.newContext({ viewport: viewport || { width: 1280, height: 900 }, reducedMotion });
  const p = await ctx.newPage();
  const calls = [], errors = [];
  p.on("pageerror", e => errors.push(e.message));
  // Playwright checks the most recently added route first, so the catch-all goes first.
  await p.route(url => url.origin !== new URL(base).origin && !url.href.startsWith("data:"), r => r.abort());
  await p.route("https://www.gstatic.com/**", r => r.fulfill({ contentType: "text/javascript",
    body: r.request().url().includes("firebase-auth") ? FIREBASE_AUTH : FIREBASE_APP }));
  await p.route("https://fonts.googleapis.com/**", r => r.fulfill({ contentType: "text/css", body: "" }));
  await p.route(API + "/**", async r => {
    const req = r.request(), u = new URL(req.url());
    const key = `${req.method()} ${u.pathname}`;
    let body = null; try { body = req.postDataJSON(); } catch {}
    calls.push({ key, search: u.search, body });
    const h = api[key];
    const data = typeof h === "function" ? h(u, body) : h ?? { detail: "Not mocked" };
    await r.fulfill({ status: data?.__status || 200, contentType: "application/json",
      headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(data) });
  });
  await p.addInitScript(u => { window.__USER = u; }, user);
  await p.goto(`${base}/${page}`, { waitUntil: "load" });
  return { p, ctx, calls, errors };
}

export const launch = () => chromium.launch();
export const ME = { uid: "bobFarmer0002", name: "Bob", email: "bob@example.com" };
