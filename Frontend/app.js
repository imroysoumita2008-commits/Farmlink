/* app.js - logic for the account pages: equipment details, create, my listings, my needs, profile.
   Shared stuff (login, API, modal, header) lives in common.js. */
import {
  $, safe, money, toast, busy, request, openModal, closeModal, openAuth, requireUser, loginPrompt,
  onUser, session, signOut, auth, LOADING, CATEGORIES, CONDITIONS, imageMarkup, savedIds
} from "./common.js";

const page = document.body.dataset.page;
let listing = null;          // equipment details page: the listing being shown
let myEquipment = [];        // my-listings page
let needs = [];              // my-needs page

const options = (arr, current) => arr.map(o => `<option${o === current ? " selected" : ""}>${safe(o)}</option>`).join("");

/* ------------------------------ data fetchers ------------------------------ */
// Older backends filled in made-up values; never show those as if they were real data.
const real = v => !!v && !["Not specified", "Nearby", "New"].includes(v);
const isAuthError = e => /log in|session|expired|disabled/i.test(e.message);

/** All listings owned by the logged-in user. Falls back to the public list if /mine is unavailable. */
async function fetchMine() {
  try {
    return (await request("/api/equipment/mine")).equipment || [];
  } catch (e) {
    if (isAuthError(e)) throw e;
    const all = (await request("/api/equipment")).equipment || [];
    return all.filter(x => x.owner_id === session.user.uid);
  }
}

/** One listing by id. Falls back to the public list if the single-listing endpoint is unavailable. */
async function fetchListing(id) {
  try {
    return (await request("/api/equipment/" + encodeURIComponent(id))).equipment;
  } catch (e) {
    if (e.message === "Listing not found.") throw e;
    const all = (await request("/api/equipment")).equipment || [];
    const found = all.find(x => x.id === id);
    if (found) return found;
    throw new Error("Listing not found.");
  }
}

/* ------------------------------ equipment details ------------------------------ */
async function loadDetail() {
  const el = $("#equipmentDetail");
  const id = new URLSearchParams(location.search).get("id");
  if (!id) return renderDetail();
  el.innerHTML = LOADING;
  try {
    listing = await fetchListing(id);
  } catch (e) {
    listing = null;
    if (!/not found/i.test(e.message)) {
      el.innerHTML = `<div class="empty"><h3>Could not load this listing</h3><p>${safe(e.message)}</p><button class="btn primary" id="retryDetail">Try again</button></div>`;
      $("#retryDetail").onclick = loadDetail;
      return;
    }
  }
  renderDetail();
}

function renderDetail() {
  const el = $("#equipmentDetail");
  const x = listing;
  if (!x) {
    el.innerHTML = '<div class="empty"><h3>Listing not found</h3><p>It may have been removed.</p><p><a href="explore.html">Browse equipment</a></p></div>';
    return;
  }
  const mine = !!(session.user && x.owner_id === session.user.uid);
  const side = mine
    ? `<div class="notice">This is your own listing, so you cannot book it or message yourself.</div>
       <button class="btn primary" style="width:100%" id="editListing">Edit listing</button>
       <button class="btn outline" style="width:100%;margin-top:8px;color:#b9574b;border-color:#e8c4be" id="deleteListing">Delete listing</button>
       <a class="btn outline" style="width:100%;margin-top:8px" href="my-listings.html">All my listings</a>`
    : `<div class="field"><label for="bookingDate">Start date</label><input id="bookingDate" type="date" min="${new Date().toISOString().slice(0, 10)}"></div>
       <div class="field"><label for="bookingDuration">Duration (days)</label><input id="bookingDuration" type="number" min="1" max="365" value="1"></div>
       <button class="btn primary" style="width:100%" id="requestBooking" ${x.available ? "" : "disabled"}>Request booking</button>
       <button class="btn outline" style="width:100%;margin-top:8px" id="messageOwner">Message owner</button>
       <p style="font-size:10px">Your request is sent to the equipment owner for confirmation.</p>`;

  el.innerHTML = `<div class="detailgrid"><div><div class="detailphoto">${imageMarkup(x)}</div>
    <div class="sectionhead"><div><h2>${safe(x.title)}</h2><p>Listed by ${safe(x.owner)}</p></div></div>
    <h3>About this equipment</h3><p>${safe(x.description || "Contact the owner for more information.")}</p>
    <div class="lineitem"><span>Condition</span><b>${safe(x.condition || "Not specified")}</b></div>
    ${real(x.spec) ? `<div class="lineitem"><span>Specification</span><b>${safe(x.spec)}</b></div>` : ""}
    <div class="lineitem"><span>Service area</span><b>${safe(x.location)}</b></div>
    <div class="sectionhead"><h3>Owner information</h3></div><p>${safe(x.owner)}</p>
    <button class="btn outline" id="reportListing">Report listing</button></div>
    <aside class="panel"><div class="eyebrow">RENTAL RATE</div>
    <div class="price" style="font-size:27px">${money(x.price)} <small>/ ${safe(x.unit || "day")}</small></div>
    <div class="lineitem"><span>Availability</span><span class="status">${x.available ? "Available" : "Unavailable"}</span></div>
    ${real(x.distance) ? `<div class="lineitem"><span>Distance</span><b>${safe(x.distance)}</b></div>` : ""}
    <div class="lineitem"><span>Owner</span><b>${safe(x.owner)}</b></div>${side}</aside></div>`;

  $("#editListing")?.addEventListener("click", () => openEdit(x, updated => { Object.assign(listing, updated); renderDetail(); }));
  $("#deleteListing")?.addEventListener("click", () => askDelete("equipment", x.id, x.title, () => { location.href = "my-listings.html"; }));
  $("#requestBooking")?.addEventListener("click", () => requestBooking(x));
  $("#messageOwner")?.addEventListener("click", () => {
    if (!requireUser()) return;
    if (x.owner_id === session.user.uid) return toast("You cannot message yourself.");
    location.href = "messages.html?userId=" + encodeURIComponent(x.owner_id) +
      "&postId=" + encodeURIComponent(x.id) + "&postType=equipment";
  });
  $("#reportListing")?.addEventListener("click", () => { if (requireUser()) toast("Reporting will be available soon."); });
}

function requestBooking(x) {
  return busy($("#requestBooking"), "Sending request…", async () => {
    if (!requireUser()) return;
    if (x.owner_id === session.user.uid) return toast("You cannot book your own equipment.");
    const date = $("#bookingDate").value, duration = Number($("#bookingDuration").value);
    if (!date || !Number.isInteger(duration) || duration < 1) return toast("Choose a date and a valid duration.");
    try {
      await request("/api/bookings/request", { method: "POST", body: { equipment_id: x.id, date, duration } });
      toast("Booking request submitted.");
      location.href = "bookings.html";
    } catch (e) { toast(e.message); }
  });
}

/* ------------------------------ create a listing / a need ------------------------------ */
function openForm(kind) {
  if (!requireUser()) return;
  const isListing = kind === "listing";
  const m = openModal(`<button class="close" data-close>×</button>
    <div class="eyebrow">${isListing ? "EQUIPMENT OWNER" : "FARMER REQUEST"}</div>
    <h2>${isListing ? "List your equipment" : "Post equipment needed"}</h2>
    <p>${isListing ? "Add the details farmers need before booking." : "Nearby equipment owners can respond to your requirement."}</p>
    <form id="postForm">
      <div class="field"><label>${isListing ? "Equipment name" : "What equipment do you need?"}</label>
        <input name="title" required maxlength="100" placeholder="${isListing ? "e.g. Mahindra tractor" : "e.g. Tractor for ploughing"}"></div>
      ${isListing
        ? `<div class="twocol"><div class="field"><label>Category</label><select name="category">${options(CATEGORIES)}</select></div>
           <div class="field"><label>Price (₹ / day)</label><input name="price" type="number" min="1" required></div></div>`
        : `<div class="field"><label>Needed from</label><input name="date" type="date" required min="${new Date().toISOString().slice(0, 10)}"></div>`}
      <div class="twocol"><div class="field"><label>Location</label><input name="location" required maxlength="100" placeholder="Village / town"></div>
        ${isListing
          ? `<div class="field"><label>Condition</label><select name="condition">${options(CONDITIONS, "Good")}</select></div>`
          : `<div class="field"><label>Duration</label><input name="duration" maxlength="50" placeholder="e.g. 2 days"></div>`}</div>
      ${isListing ? '<div class="field"><label>Equipment photo (optional)</label><input id="listingImage" type="file" accept="image/*"></div>' : ""}
      <div class="field"><label>Details</label><textarea name="description" required maxlength="1000" placeholder="Add useful details..."></textarea></div>
      <button class="btn primary" style="width:100%">${isListing ? "Publish listing" : "Post requirement"}</button>
    </form>`);

  m.querySelector("#postForm").onsubmit = e => {
    e.preventDefault();
    const form = e.target;
    return busy(form.querySelector("button.btn.primary"), isListing ? "Publishing…" : "Posting…", async () => {
      const d = Object.fromEntries(new FormData(form));
      try {
        if (isListing) {
          const photo = $("#listingImage")?.files?.[0];
          if (photo) {
            const fd = new FormData();
            fd.append("file", photo);
            const up = await request("/api/uploads/image", { method: "POST", formData: fd });
            d.image = up.url;
          }
          await request("/api/equipment/create", { method: "POST", body: d });
        } else {
          await request("/api/needs/create", { method: "POST", body: d });
        }
        closeModal();
        toast("Post created.");
        location.href = isListing ? "my-listings.html" : "my-needs.html";
      } catch (err) { toast(err.message); }
    });
  };
}

/* ------------------------------ my listings ------------------------------ */
async function loadMyListings() {
  const el = $("#myListings");
  if (!session.user) return loginPrompt(el, "Log in to see your listings", "Your published equipment appears here after you log in.");
  el.innerHTML = LOADING;
  try {
    myEquipment = await fetchMine();
  } catch (e) {
    el.innerHTML = `<div class="empty"><b>Could not load your listings</b><p>${safe(e.message)}</p><button class="btn primary" id="retryListings">Try again</button></div>`;
    $("#retryListings").onclick = loadMyListings;
    return;
  }
  renderMyListings();
}

function renderMyListings() {
  const el = $("#myListings");
  el.innerHTML = myEquipment.map(x => `<div class="listrow" style="flex-wrap:wrap">
    <div class="thumb">${x.image ? `<img src="${safe(x.image)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:10px" onerror="this.remove()">` : "🚜"}</div>
    <div class="rowmain"><h3>${safe(x.title)}</h3><p>${money(x.price)} / day · ${safe(x.location)}</p></div>
    <span class="status">${x.available === false ? "Unavailable" : "Published"}</span>
    <div style="display:flex;gap:8px;width:100%;justify-content:flex-end">
      <a class="btn outline small" href="equipment.html?id=${encodeURIComponent(x.id)}">View</a>
      <button class="btn secondary small" data-edit="${safe(x.id)}">Edit</button>
      <button class="btn outline small" style="color:#b9574b;border-color:#e8c4be" data-del="${safe(x.id)}">Delete</button></div></div>`).join("") ||
    '<div class="empty"><div class="big">🚜</div><b>No listings yet</b><p>Your published equipment will appear here.</p><a class="btn primary" href="create.html">List equipment</a></div>';
  el.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => {
    const x = myEquipment.find(e => e.id === b.dataset.edit);
    if (x) openEdit(x, () => renderMyListings());
  });
  el.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
    const x = myEquipment.find(e => e.id === b.dataset.del);
    askDelete("equipment", b.dataset.del, x?.title || "This listing", () => {
      myEquipment = myEquipment.filter(e => e.id !== b.dataset.del);
      renderMyListings();
    });
  });
}

function openEdit(x, onSaved) {
  const id = x.id;
  const m = openModal(`<button class="close" data-close>×</button><h2>Edit listing</h2>
    <form id="editForm">
      <div class="field"><label>Equipment name</label><input name="title" required maxlength="100" value="${safe(x.title)}"></div>
      <div class="twocol"><div class="field"><label>Category</label><select name="category">${options(CATEGORIES, x.category)}</select></div>
        <div class="field"><label>Price (₹ / day)</label><input name="price" type="number" min="1" step="0.01" required value="${safe(x.price)}"></div></div>
      <div class="twocol"><div class="field"><label>Location</label><input name="location" required maxlength="100" value="${safe(x.location)}"></div>
        <div class="field"><label>Condition</label><select name="condition">${options(CONDITIONS, x.condition || "Good")}</select></div></div>
      <div class="field"><label><input type="checkbox" name="available"${x.available === false ? "" : " checked"}> Available for booking</label></div>
      <div class="field"><label>Change photo (optional)</label><input id="editImage" type="file" accept="image/*"></div>
      <div class="field"><label>Details</label><textarea name="description" maxlength="1000">${safe(x.description || "")}</textarea></div>
      <button class="btn primary" style="width:100%">Save changes</button>
    </form>`);
  m.querySelector("#editForm").onsubmit = e => {
    e.preventDefault();
    const f = new FormData(e.target);
    return busy(e.target.querySelector("button.btn.primary"), "Saving…", async () => {
      try {
        const body = {
          id, title: f.get("title"), category: f.get("category"), price: f.get("price"),
          location: f.get("location"), condition: f.get("condition"),
          description: f.get("description"), available: f.get("available") === "on"
        };
        const photo = $("#editImage")?.files?.[0];
        if (photo) {                       // upload first, then save the new link with the listing
          const fd = new FormData();
          fd.append("file", photo);
          body.image = (await request("/api/uploads/image", { method: "POST", formData: fd })).url;
        }
        const r = await request("/api/equipment/edit", { method: "POST", body });
        Object.assign(x, r.equipment);
        closeModal();
        onSaved(r.equipment);
        toast("Listing updated.");
      } catch (err) { toast(err.message); }
    });
  };
}

function askDelete(kind, id, title, onDeleted) {
  const m = openModal(`<button class="close" data-close>×</button>
    <h2>Delete this ${kind === "needs" ? "request" : "listing"}?</h2>
    <p>${safe(title)} will be removed. This cannot be undone.</p>
    <div style="display:flex;gap:9px"><button class="btn primary" id="confirmDel">Delete</button><button class="btn outline" id="cancelDel">Cancel</button></div>`);
  m.querySelector("#cancelDel").onclick = closeModal;
  m.querySelector("#confirmDel").onclick = () => busy($("#confirmDel"), "Deleting…", async () => {
    try {
      await request(`/api/${kind === "needs" ? "needs" : "equipment"}/${encodeURIComponent(id)}`, { method: "DELETE" });
      closeModal();
      toast("Deleted.");
      onDeleted();
    } catch (err) { toast(err.message); }
  });
}

/* ------------------------------ my needs ------------------------------ */
async function loadNeeds() {
  const el = $("#myNeeds");
  if (!session.user) return loginPrompt(el, "Log in to see your requests", "Equipment you have asked for appears here after you log in.");
  el.innerHTML = LOADING;
  try {
    needs = (await request("/api/needs")).needs || [];
  } catch (e) {
    el.innerHTML = `<div class="empty"><b>Could not load your requests</b><p>${safe(e.message)}</p><button class="btn primary" id="retryNeeds">Try again</button></div>`;
    $("#retryNeeds").onclick = loadNeeds;
    return;
  }
  renderNeeds();
}

function renderNeeds() {
  const el = $("#myNeeds");
  el.innerHTML = needs.map(n => `<div class="listrow" style="flex-wrap:wrap"><div class="thumb">🔎</div>
    <div class="rowmain"><h3>${safe(n.title)}</h3><p>${safe(n.location)} · ${safe(n.date || "Date not set")} · ${safe(n.duration || "")}</p></div>
    <span class="status">${safe(n.status || "open")}</span>
    <div style="display:flex;width:100%;justify-content:flex-end">
      <button class="btn outline small" style="color:#b9574b;border-color:#e8c4be" data-delneed="${safe(n.id)}">Delete</button></div></div>`).join("") ||
    '<div class="empty"><div class="big">🔎</div><b>No equipment requests yet</b><p>Post what you need and let nearby owners respond.</p><a class="btn primary" href="create.html">Post equipment needed</a></div>';
  el.querySelectorAll("[data-delneed]").forEach(b => b.onclick = () => {
    const id = b.dataset.delneed;
    askDelete("needs", id, needs.find(n => n.id === id)?.title || "This request", () => {
      needs = needs.filter(n => n.id !== id);
      renderNeeds();
    });
  });
}

/* ------------------------------ profile ------------------------------ */
function renderProfile() {
  const u = session.user;
  if ($("#profileName")) $("#profileName").textContent = u?.name || "FarmLink Member";
  if ($("#profileEmail")) $("#profileEmail").textContent = u?.email || "Sign in to manage your account.";
  if ($("#profileInitial")) $("#profileInitial").textContent = (u?.name || "F").slice(0, 1).toUpperCase();
}

async function showSaved() {
  const ids = savedIds();
  const m = openModal('<button class="close" data-close>×</button><h2>Saved equipment</h2><div id="savedList">' + LOADING + "</div>");
  try {
    const all = (await request("/api/equipment")).equipment || [];
    const list = all.filter(x => ids.has(String(x.id)));
    m.querySelector("#savedList").innerHTML = list.map(x =>
      `<p><a href="equipment.html?id=${encodeURIComponent(x.id)}">${safe(x.title)}</a> · ${money(x.price)}/day</p>`).join("") || "<p>No saved equipment yet.</p>";
  } catch (e) { m.querySelector("#savedList").innerHTML = `<p>${safe(e.message)}</p>`; }
}

/* ------------------------------ start ------------------------------ */
if (page === "create") {
  $("#openListing").onclick = () => openForm("listing");
  $("#openNeed").onclick = () => openForm("need");
}
if (page === "profile") {
  $("#savedButton").onclick = showSaved;
  $("#settingsButton").onclick = () => toast("Language settings are coming soon.");
  $("#logoutButton").onclick = () => signOut(auth).then(() => toast("Logged out")).catch(e => toast(e.message));
}

// Show a loading state right away, before the login state is known.
for (const id of ["#equipmentDetail", "#myListings", "#myNeeds"]) if ($(id)) $(id).innerHTML = LOADING;

// Runs once the login state is known, and again on every login / logout.
onUser(() => {
  if (page === "equipment") { listing ? renderDetail() : loadDetail(); }
  if (page === "my-listings") loadMyListings();
  if (page === "my-needs") loadNeeds();
  if (page === "profile") renderProfile();
});
