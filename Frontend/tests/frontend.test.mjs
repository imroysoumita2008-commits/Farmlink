// Frontend behaviour tests (real Chromium, stubbed Firebase + API). Run: npm test
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, launch, openPage, item, ME } from "./harness.mjs";

let srv, browser;
before(async () => { srv = await startServer(); browser = await launch(); });
after(async () => { await browser.close(); srv.server.close(); });

const list = n => ({ equipment: Array.from({ length: n }, (_, i) => item(i)), next_before: null });

test("home asks the API for only 12 listings and renders cards", async () => {
  const { p, calls, errors, ctx } = await openPage(browser, srv.url, "home.html", { api: { "GET /api/equipment": list(8) } });
  await p.waitForSelector(".equip");
  assert.equal(await p.locator(".equip").count(), 6);
  assert.equal(calls.filter(c => c.key === "GET /api/equipment").length, 1, "one request, no duplicates");
  assert.match(calls[0].search, /limit=12/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("save heart has an accessible name and toggles aria-pressed", async () => {
  const { p, ctx } = await openPage(browser, srv.url, "home.html", { api: { "GET /api/equipment": list(2) } });
  const heart = p.getByRole("button", { name: "Save Tractor 0" });
  await heart.waitFor();
  assert.equal(await heart.getAttribute("aria-pressed"), "false");
  await heart.click();
  assert.equal(await heart.getAttribute("aria-pressed"), "true");
  await ctx.close();
});

test("login dialog: role, labels, focus moves in, trapped, Escape closes and focus returns", async () => {
  const { p, ctx } = await openPage(browser, srv.url, "home.html", { api: { "GET /api/equipment": list(1) } });
  const trigger = p.locator("#headerAuth");
  await trigger.focus(); await trigger.press("Enter");
  const dialog = p.getByRole("dialog");
  await dialog.waitFor();
  assert.equal(await dialog.getAttribute("aria-modal"), "true");
  assert.equal(await dialog.getAttribute("aria-labelledby"), "authHeading");
  await p.getByLabel("Email").waitFor(); await p.getByLabel("Password").waitFor();
  assert.ok(await p.evaluate(() => document.activeElement.closest("#modal") !== null), "focus is inside the dialog");
  for (let i = 0; i < 12; i++) {                                  // Tab many times: focus must never leave
    await p.keyboard.press("Tab");
    assert.ok(await p.evaluate(() => document.activeElement.closest("#modal") !== null), "focus escaped at tab " + i);
  }
  await p.keyboard.press("Escape");
  assert.equal(await dialog.count(), 0, "closed dialog is not exposed");
  assert.equal(await p.locator("#modalbg.open").count(), 0);
  assert.equal(await p.evaluate(() => document.activeElement.id), "headerAuth");
  await ctx.close();
});

test("signup form: fields labelled, native validation blocks bad input", async () => {
  const { p, ctx } = await openPage(browser, srv.url, "home.html", { api: { "GET /api/equipment": list(1) } });
  await p.locator("#headerAuth").click();
  await p.getByText("Create an account").click();
  await p.getByLabel("Your name").waitFor();
  await p.getByLabel("Email").fill("not-an-email");
  await p.getByLabel("Password").fill("123");
  assert.equal(await p.locator("#authForm").evaluate(f => f.checkValidity()), false);
  assert.equal(await p.getByLabel("Email").evaluate(e => e.validity.typeMismatch), true);
  assert.equal(await p.getByLabel("Password").evaluate(e => e.validity.tooShort), true);
  assert.equal(await p.getByRole("button", { name: "I'm a farmer" }).getAttribute("aria-pressed"), "true");
  await ctx.close();
});

test("login submits through the sign-in call and closes the dialog", async () => {
  const { p, ctx } = await openPage(browser, srv.url, "home.html", { api: { "GET /api/equipment": list(1) } });
  await p.locator("#headerAuth").click();
  await p.getByLabel("Email").fill("a@b.co");
  await p.getByLabel("Password").fill("secret1");
  await p.getByRole("button", { name: "Log in" }).last().click();
  await p.waitForFunction(() => window.__signedIn === true);
  await p.waitForFunction(() => !document.querySelector("#modalbg.open"));
  await ctx.close();
});

test("explore: paging uses the cursor, no duplicate rows, load-more disappears at the end", async () => {
  const api = { "GET /api/equipment": (u) => u.searchParams.get("before")
      ? { equipment: [item(60), item(61)], next_before: null }
      : { equipment: Array.from({ length: 48 }, (_, i) => item(i)), next_before: 953 } };
  const { p, calls, ctx } = await openPage(browser, srv.url, "explore.html", { api });
  await p.waitForSelector(".equip");
  assert.equal(await p.locator(".equip").count(), 48);
  await p.getByRole("button", { name: "Load more listings" }).click();
  await p.waitForFunction(() => document.querySelectorAll(".equip").length === 50);
  assert.equal(calls.at(-1).search, "?limit=48&before=953");
  assert.equal(await p.getByRole("button", { name: "Load more listings" }).count(), 0);
  await ctx.close();
});

test("explore: typing is debounced and filters the list", async () => {
  const { p, ctx } = await openPage(browser, srv.url, "explore.html", { api: { "GET /api/equipment": list(5) } });
  await p.waitForSelector(".equip");
  await p.evaluate(() => { window.__renders = 0; new MutationObserver(() => window.__renders++).observe(document.querySelector("#equipmentGrid"), { childList: true }); });
  await p.locator("#search").pressSequentially("Tractor 3", { delay: 10 });
  await p.waitForFunction(() => document.querySelectorAll(".equip").length === 1);
  assert.ok(await p.evaluate(() => window.__renders) <= 2, "grid rebuilt once, not once per keystroke");
  await ctx.close();
});

test("explore: API failure shows an error with a working retry", async () => {
  let n = 0;
  const api = { "GET /api/equipment": () => (n++ === 0 ? { detail: "Boom", __status: 503 } : list(2)) };
  const { p, ctx } = await openPage(browser, srv.url, "explore.html", { api });
  await p.getByRole("button", { name: "Try again" }).click();
  await p.waitForSelector(".equip");
  await ctx.close();
});

const BOOKING = { id: "b1", title: "Tractor 0", price: 100, duration: 2, date: "2030-01-01", status: "pending",
  direction: "sent", owner: "Alice", farmer_name: "Bob" };

test("bookings: farmer can cancel a pending request", async () => {
  let cancelled = false;
  const api = { "GET /api/profile/me": { profile: { uid: ME.uid, name: "Bob", role: "farmer" } },
    "GET /api/bookings": () => ({ bookings: [{ ...BOOKING, status: cancelled ? "cancelled" : "pending" }] }),
    "POST /api/bookings/cancel": () => { cancelled = true; return { booking: { ...BOOKING, status: "cancelled" } }; } };
  const { p, calls, ctx } = await openPage(browser, srv.url, "bookings.html", { user: ME, api });
  await p.getByRole("button", { name: "Sent" }).click();
  await p.getByRole("button", { name: "Cancel booking for Tractor 0" }).click();
  await p.waitForFunction(() => document.querySelector("#toast").textContent.includes("cancelled"));
  assert.deepEqual(calls.find(c => c.key === "POST /api/bookings/cancel").body, { booking_id: "b1" });
  await ctx.close();
});

test("bookings: owner review dialog accepts a request", async () => {
  const recv = { ...BOOKING, direction: "received" };
  const api = { "GET /api/profile/me": { profile: { uid: ME.uid, name: "Bob", role: "owner" } },
    "GET /api/bookings": { bookings: [recv] },
    "POST /api/bookings/respond": () => ({ booking: { ...recv, status: "accepted" } }) };
  const { p, calls, ctx } = await openPage(browser, srv.url, "bookings.html", { user: ME, api });
  await p.getByRole("button", { name: /Review request/ }).click();
  const dialog = p.getByRole("dialog");
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Accept" }).click();
  await p.waitForFunction(() => document.querySelector("#toast").textContent.includes("accepted"));
  assert.deepEqual(calls.find(c => c.key === "POST /api/bookings/respond").body, { booking_id: "b1", status: "accepted" });
  await ctx.close();
});

test("messages: requests the newest page only and offers earlier messages", async () => {
  const conv = { id: "c1", other_user_id: "aliceOwner001", other_user_name: "Alice", last_message: "hi", updated_at: 5, unread_count: 0, post_title: "" };
  const api = { "GET /api/profile/me": { profile: { uid: ME.uid, name: "Bob" } },
    "GET /api/messages/conversations": { conversations: [conv] },
    "GET /api/messages/conversations/c1/messages": u => u.searchParams.get("before")
      ? { messages: [{ id: "m0", sender_id: "aliceOwner001", message: "older one", created_at: 1 }], next_before: null }
      : { messages: [{ id: "m1", sender_id: "aliceOwner001", message: "newest one", created_at: 9 }], next_before: 9 } };
  const { p, calls, ctx } = await openPage(browser, srv.url, "messages.html", { user: ME, api });
  await p.locator(".chat-item").first().click();
  await p.getByText("newest one").waitFor();
  assert.match(calls.find(c => c.key.endsWith("/messages")).search, /limit=50/);
  await p.getByRole("button", { name: "Load earlier messages" }).click();
  await p.getByText("older one").waitFor();
  assert.equal(await p.getByRole("button", { name: "Load earlier messages" }).count(), 0);
  await ctx.close();
});

test("messages: opening a chat does not spam the API", async () => {
  const conv = { id: "c1", other_user_id: "a", other_user_name: "Alice", last_message: "", updated_at: 5, unread_count: 0, post_title: "" };
  const api = { "GET /api/profile/me": { profile: { uid: ME.uid, name: "Bob" } },
    "GET /api/messages/conversations": { conversations: [conv] },
    "GET /api/messages/conversations/c1/messages": { messages: [], next_before: null } };
  const { p, calls, ctx } = await openPage(browser, srv.url, "messages.html", { user: ME, api });
  await p.locator(".chat-item").first().click();
  await p.waitForTimeout(500);
  assert.equal(calls.filter(c => c.key.endsWith("/messages")).length, 1);
  await ctx.close();
});

test("reduced-motion preference removes transitions", async () => {
  const { p, ctx } = await openPage(browser, srv.url, "home.html", { api: { "GET /api/equipment": list(1) }, reducedMotion: "reduce" });
  await p.waitForSelector(".equip");
  const dur = await p.locator(".equip").evaluate(e => getComputedStyle(e).transitionDuration);
  assert.ok(parseFloat(dur) <= 0.001, "transition-duration was " + dur);
  await ctx.close();
});

test("equipment cards: image fallback is hidden from screen readers, links are unique", async () => {
  const { p, ctx } = await openPage(browser, srv.url, "home.html", { api: { "GET /api/equipment": list(2) } });
  await p.waitForSelector(".equip");
  assert.equal(await p.locator(".equip .fallback[aria-hidden=true]").count(), 2);
  await p.getByRole("link", { name: "View: Tractor 1" }).waitFor();
  await ctx.close();
});
