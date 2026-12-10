/* explore.js - search and filter all equipment. */
import { $, safe, request, equipCard, wireCards } from "./common.js";

let allEquipment = [];
let nextBefore = null;          // cursor for the next page from the server (null = everything loaded)
const PAGE = 48;

const categories = {
  "Vehicles": ["Tractors", "Trucks", "Vans", "Trailers"],
  "Machinery": ["Harvesters", "Seed Drills", "Tillers", "Threshers", "Water Pumps", "Irrigation Equipment"],
  "Materials & Supplies": ["Wood", "Fertilizer", "Seeds", "Pesticides", "Animal Feed"],
  "Other Farming Tools": ["Sprayers", "Rotavators", "Ploughs", "Attachments", "Hand Tools", "Other"]
};

function updateSubcategories() {
  const category = $("#category").value, select = $("#subcategory"), previous = select.value;
  const values = categories[category] || [];
  select.innerHTML = '<option value="">All subcategories</option>' + values.map(v => `<option value="${safe(v)}">${safe(v)}</option>`).join("");
  if (values.includes(previous)) select.value = previous;
  select.disabled = !category;
}

function normalise(item) {
  return {
    ...item,
    title: item.title || "Untitled listing",
    category: item.subcategory || item.category || "Other",
    subcategory: item.subcategory || "",
    location: item.location || "Location not specified",
    price: Number(item.price ?? 0),
    available: item.available !== false,
    created: item.created_at || 0
  };
}

function categoryFor(item) {
  const sub = item.subcategory || item.category;
  for (const [parent, children] of Object.entries(categories)) if (children.includes(sub) || parent === item.category) return parent;
  return item.category;
}

function filtered() {
  const q = $("#search").value.trim().toLowerCase(), cat = $("#category").value, sub = $("#subcategory").value;
  const loc = $("#location").value.trim().toLowerCase(), min = $("#minPrice").value, max = $("#maxPrice").value;
  const rows = allEquipment.filter(x =>
    (!cat || categoryFor(x) === cat) &&
    (!sub || (x.subcategory || x.category) === sub) &&
    (!q || `${x.title} ${x.category} ${x.subcategory} ${x.location}`.toLowerCase().includes(q)) &&
    (!loc || x.location.toLowerCase().includes(loc)) &&
    (min === "" || x.price >= Number(min)) && (max === "" || x.price <= Number(max)) &&
    (!$("#availableOnly").checked || x.available));
  const sort = $("#sort").value;
  if (sort === "price-low") rows.sort((a, b) => a.price - b.price);
  if (sort === "price-high") rows.sort((a, b) => b.price - a.price);
  if (sort === "recent") rows.sort((a, b) => Number(b.created) - Number(a.created));
  return rows;
}

function render() {
  const rows = filtered();
  $("#resultCount").setAttribute("aria-live", "polite");
  $("#resultCount").textContent = `${rows.length} listing${rows.length === 1 ? "" : "s"} found`;
  $("#equipmentGrid").innerHTML = rows.length
    ? rows.map(x => equipCard(x, { label: "View details" })).join("")
    : '<div class="empty"><div style="font-size:32px" aria-hidden="true">🔎</div><b>No matching listings</b>Try changing your category or filters.</div>';
  wireCards($("#equipmentGrid"));
  renderMore();
}

/** "Load more" button under the grid while the server has older listings. */
function renderMore() {
  let box = $("#loadMoreBox");
  if (!box) {
    box = document.createElement("div");
    box.id = "loadMoreBox";
    box.style.cssText = "text-align:center;margin:18px 0";
    $("#equipmentGrid").after(box);
  }
  box.innerHTML = nextBefore ? '<button class="btn outline" id="loadMore" type="button">Load more listings</button>' : "";
  if (nextBefore) $("#loadMore").onclick = loadMore;
}

async function loadMore() {
  const btn = $("#loadMore");
  btn.disabled = true; btn.textContent = "Loading…";
  try {
    const data = await request(`/api/equipment?limit=${PAGE}&before=${encodeURIComponent(nextBefore)}`);
    const seen = new Set(allEquipment.map(x => x.id));
    allEquipment = allEquipment.concat((data.equipment || []).filter(x => !seen.has(x.id)).map(normalise));
    nextBefore = data.next_before ?? null;
    render();
  } catch (e) {
    btn.disabled = false; btn.textContent = "Load more listings";
    $("#resultCount").textContent = e.message;
  }
}

async function loadListings() {
  $("#equipmentGrid").innerHTML = '<div class="state">Loading equipment...</div>';
  try {
    const data = await request(`/api/equipment?limit=${PAGE}`);
    const rows = data.equipment;
    if (!Array.isArray(rows)) throw new Error("Unexpected listings response from backend.");
    allEquipment = rows.map(normalise);
    nextBefore = data.next_before ?? null;
    render();
  } catch (e) {
    $("#resultCount").textContent = "Listings unavailable";
    $("#equipmentGrid").innerHTML = `<div class="empty"><div style="font-size:30px">⚠️</div><b>Could not load listings</b>${safe(e.message)}
      <p><button class="btn primary" id="retryListings">Try again</button></p></div>`;
    $("#retryListings").onclick = loadListings;
  }
}

function applyQueryParams() {
  const params = new URLSearchParams(location.search);
  const category = params.get("category");
  if (category) {
    const parent = Object.entries(categories).find(([name, children]) => name === category || children.includes(category));
    if (parent) { $("#category").value = parent[0]; updateSubcategories(); if (category !== parent[0]) $("#subcategory").value = category; }
    else $("#search").value = category;
  }
  if (params.get("q")) $("#search").value = params.get("q");
}

$("#category").addEventListener("change", () => { updateSubcategories(); render(); });
// Typing re-filters the loaded list; wait 150 ms after the last key so each keystroke does not rebuild the grid.
const debounce = (fn, ms = 150) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const rerender = debounce(render);
["subcategory", "location", "minPrice", "maxPrice", "search"].forEach(id => $("#" + id).addEventListener("input", rerender));
["availableOnly", "sort"].forEach(id => $("#" + id).addEventListener("input", render));
$("#topSearch").addEventListener("keydown", e => { if (e.key === "Enter") { $("#search").value = e.target.value; render(); } });
$("#clearFilters").addEventListener("click", () => {
  $("#search").value = ""; $("#category").value = ""; updateSubcategories(); $("#location").value = "";
  $("#minPrice").value = ""; $("#maxPrice").value = ""; $("#availableOnly").checked = false; $("#sort").value = "recent"; render();
});

applyQueryParams();
updateSubcategories();
loadListings();
