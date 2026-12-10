/* bookings.js - bookings you sent and requests you received. Shared plumbing comes from common.js. */
import { $, safe, money, toast, request, openModal, closeModal, openAuth, onUser, session } from "./common.js";

let bookings = [];
let bookingFilter = "Received";
let loading = false;

const DONE = ["declined", "completed", "cancelled", "rejected"];
const statusOf = b => String(b.status || "pending").toLowerCase();

async function loadBookings() {
  if (!session.user) { bookings = []; renderBookings(); return; }
  if (loading) return;
  loading = true;
  $("#bookingRows").innerHTML = '<div class="empty"><p>Loading bookings...</p></div>';
  try {
    const data = await request("/api/bookings");
    bookings = Array.isArray(data.bookings) ? data.bookings : [];
    renderBookings();
  } catch (error) {
    console.error("Booking load failed:", error);
    $("#bookingRows").innerHTML = `<div class="empty"><b>Could not load bookings.</b><p>${safe(error.message)}</p>
      <button class="btn outline small" id="retryBookings">Retry</button></div>`;
    $("#retryBookings").onclick = loadBookings;
  } finally {
    loading = false;
  }
}

function formatDate(value) {
  if (!value) return "Date not specified";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? safe(value) : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function renderBookings() {
  const tabs = $("#bookingTabs");
  tabs.querySelectorAll("[data-tab]").forEach(button => {
    button.classList.toggle("active", button.dataset.tab === bookingFilter);
    button.onclick = () => { bookingFilter = button.dataset.tab; renderBookings(); };
  });

  const container = $("#bookingRows");
  if (!session.user) {
    container.innerHTML = `<div class="empty"><div class="big">🔐</div><h3>Login to view bookings</h3>
      <p>Your booking requests will appear here after you log in.</p>
      <button class="btn primary" id="loginFromEmpty" style="margin-top:15px">Log in</button></div>`;
    $("#loginFromEmpty").onclick = () => openAuth("login");
    return;
  }

  const list = bookings.filter(b => {
    if (bookingFilter === "History") return DONE.includes(statusOf(b));
    if (bookingFilter === "Sent") return b.direction === "sent";
    return b.direction === "received" && !DONE.includes(statusOf(b));
  });

  if (!list.length) {
    const text = {
      Received: ["📥", "No received requests", "Booking requests from farmers will appear here."],
      Sent: ["📤", "No sent requests", "Bookings you request from equipment owners will appear here."],
      History: ["📋", "No booking history", "Completed, declined and cancelled bookings will appear here."]
    }[bookingFilter];
    container.innerHTML = `<div class="empty"><div class="big">${text[0]}</div><h3>${text[1]}</h3><p>${text[2]}</p>
      ${bookingFilter === "Sent" ? '<a class="btn primary" href="explore.html" style="margin-top:15px">Explore equipment</a>' : ""}</div>`;
    return;
  }

  container.innerHTML = list.map(b => {
    const status = statusOf(b);
    // On a request you received, show who asked; on one you sent, show the owner.
    const other = (b.direction === "received" ? b.farmer_name : b.owner) || "FarmLink member";
    return `<article class="listrow"><div class="thumb" aria-hidden="true">🚜</div>
      <div class="rowmain"><h3>${safe(b.title || "Equipment booking")}</h3>
        <p>${safe(other)} · ${formatDate(b.date)}</p>
        <p>${money(b.price)} · ${safe(b.duration || 1)} day(s)</p></div>
      <span class="status ${safe(status)}"><span class="sr-only">Status: </span>${safe(status)}</span>
      ${bookingFilter === "Received" && status === "pending" ? `<button class="btn outline small" data-review="${safe(b.id)}" aria-label="Review request for ${safe(b.title || "equipment")}">Review</button>` : ""}
      ${bookingFilter === "Sent" && ["pending", "accepted"].includes(status) ? `<button class="btn outline small" data-cancel="${safe(b.id)}" aria-label="Cancel booking for ${safe(b.title || "equipment")}">Cancel</button>` : ""}
    </article>`;
  }).join("");
  container.querySelectorAll("[data-cancel]").forEach(btn => btn.onclick = () => cancelBooking(btn));
  container.querySelectorAll("[data-review]").forEach(btn => btn.onclick = () => reviewBooking(btn.dataset.review));
}

async function cancelBooking(btn) {
  btn.disabled = true;
  try {
    await request("/api/bookings/cancel", { method: "POST", body: { booking_id: btn.dataset.cancel } });
    toast("Booking cancelled.");
    await loadBookings();
  } catch (error) {
    btn.disabled = false;
    toast(error.message);
  }
}

function reviewBooking(id) {
  const b = bookings.find(x => x.id === id);
  if (!b) return toast("Booking not found.");
  const m = openModal(`<button class="close" type="button" data-close>×</button>
    <div class="eyebrow">BOOKING REQUEST</div><h2>Review request</h2>
    <p>${safe(b.title || "Equipment booking")}</p>
    <p>Requested by: ${safe(b.farmer_name || "FarmLink member")}</p>
    <p>Date: ${formatDate(b.date)} · ${safe(b.duration || 1)} day(s)</p>
    <div style="display:flex;gap:9px;margin-top:20px">
      <button class="btn primary" id="acceptBooking">Accept</button>
      <button class="btn outline" id="declineBooking">Decline</button></div>`);
  m.querySelector("#acceptBooking").onclick = () => changeStatus(id, "accepted");
  m.querySelector("#declineBooking").onclick = () => changeStatus(id, "declined");
}

async function changeStatus(id, status) {
  const buttons = $("#modal").querySelectorAll("button");
  buttons.forEach(b => b.disabled = true);
  try {
    await request("/api/bookings/respond", { method: "POST", body: { booking_id: id, status } });
    closeModal();
    toast("Booking " + status + " successfully.");
    await loadBookings();
  } catch (error) {
    buttons.forEach(b => b.disabled = false);
    toast(error.message);
  }
}

onUser(loadBookings);
