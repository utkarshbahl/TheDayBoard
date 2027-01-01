import { CLUBS } from "./config.js";
const clubs = CLUBS.items;
const labels = CLUBS.labels;
const directory = document.querySelector("#clubDirectory");
const count = document.querySelector(".club-count");
const filters = document.querySelectorAll(".club-filter");
function card(club) {
  const [type, name, focus, description] = club;
  return `<article class="club-card"><span class="club-card-category">${labels[type]}</span><h2>${name}</h2><p>${description}</p><p class="club-card-focus">${focus}</p></article>`;
}
function render(category) {
  const categories = category === "all" ? Object.keys(labels) : [category];
  const visible = category === "all" ? clubs : clubs.filter(([type]) => type === category);
  directory.innerHTML = categories.map((type) => {
    const group = clubs.filter(([clubType]) => clubType === type);
    return `<section class="club-group" aria-labelledby="${type}Clubs"><div class="club-group-heading"><h2 id="${type}Clubs">${labels[type]}</h2><span>${group.length} clubs</span></div><div class="club-grid">${group.map(card).join("")}</div></section>`;
  }).join("");
  count.textContent = `${visible.length} ${visible.length === 1 ? "club" : "clubs"} shown`;
}
filters.forEach((filter) => filter.addEventListener("click", () => {
  filters.forEach((item) => item.classList.toggle("is-active", item === filter));
  render(filter.dataset.category);
}));
render("all");
