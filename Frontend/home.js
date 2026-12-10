/* home.js - the home page: category shortcuts and the newest equipment. */
import { $, safe, request, equipCard, wireCards } from "./common.js";

const categories = [
  ["🚜", "Tractors"], ["🚛", "Trucks"], ["🚐", "Vans"], ["🚜", "Trailers"],
  ["🌾", "Harvesters"], ["🌱", "Seed Drills"], ["⚙️", "Tillers"],
  ["🛠️", "Threshers"], ["💧", "Water Pumps"], ["🚿", "Irrigation Equipment"],
  ["🔩", "Attachments"], ["🪵", "Wood"], ["🌿", "Fertilizer"],
  ["🌱", "Seeds"], ["🧴", "Pesticides"], ["🐄", "Animal Feed"], ["🧰", "Other Tools"]
];

function renderCategories() {
  const box = $("#categories");
  box.innerHTML = categories.map(([icon, name]) =>
    `<button class="category" data-category="${safe(name)}"><span class="caticon">${icon}</span><strong>${safe(name)}</strong></button>`).join("");
  box.onclick = e => {
    const b = e.target.closest("[data-category]");
    if (b) location.href = "explore.html?category=" + encodeURIComponent(b.dataset.category);
  };
}

async function loadEquipment() {
  const grid = $("#equipmentGrid");
  grid.innerHTML = '<div class="empty"><div class="big">⏳</div>Loading available equipment...</div>';
  try {
    const rows = (await request("/api/equipment?limit=12")).equipment || [];
    const list = rows.filter(x => x && x.id && x.title && x.available !== false).slice(0, 6);
    grid.innerHTML = list.map(x => equipCard(x, { save: true })).join("") ||
      `<div class="empty"><div class="big">🚜</div><b>No equipment available yet</b>
       <p>New equipment listings will appear here when owners publish them.</p><a class="btn secondary" href="explore.html">Explore equipment</a></div>`;
    wireCards(grid);
  } catch (e) {
    console.error("Equipment loading failed:", e);
    grid.innerHTML = `<div class="empty error"><div class="big">⚠️</div><b>Unable to load equipment</b>
      <p>${safe(e.message)}</p><button class="btn primary" id="retryButton">Retry</button></div>`;
    $("#retryButton").onclick = loadEquipment;
  }
}

renderCategories();
loadEquipment();
