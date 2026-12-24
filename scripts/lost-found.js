import { supabase } from "./supabase.js";
import { watchTables } from "./live-updates.js";
import { TABLES, BUCKETS, SITE_SETTING_KEYS, LIMITS } from "./config.js";
import { fetchAllRows } from "./helpers.js?v=20261224-datesics376";

const form = document.querySelector("#lostFoundForm");
const status = document.querySelector("#lfFormStatus");
const listings = document.querySelector("#lostFoundListings");
const reportToggle = document.querySelector("#toggleReportForm");
const reportPanel = document.querySelector("#lfReportPanel");
let activeFilter = "all";
let approvedItems = [];
const escapeHtml = (value) => String(value ?? "").replace(/[&<>\'"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[ch]);

function renderListings() {
  const items = activeFilter === "all" ? approvedItems : approvedItems.filter((item) => item.item_type === activeFilter);
  if (!items.length) {
    listings.innerHTML = `<p class="lf-empty">${approvedItems.length ? "No listings in this category." : "No approved listings yet. Be the first to post."}</p>`;
    return;
  }
  listings.innerHTML = items.map((item) => `<article class="lf-item-card"><div class="lf-item-photo">${item.photo_url ? `<img src="${escapeHtml(item.photo_url)}" alt="Photo of ${escapeHtml(item.title)}" loading="lazy">` : `<span aria-hidden="true">${item.item_type === "lost" ? "?" : "&#10003;"}</span>`}</div><div class="lf-item-content"><span class="lf-item-badge" data-type="${item.item_type}">${item.item_type === "lost" ? "LOST" : "FOUND"}</span><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.description)}</p><div class="lf-contact"><small>CONTACT</small>${/^\S+@\S+\.\S+$/.test(item.contact) ? `<a href="mailto:${escapeHtml(item.contact)}">${escapeHtml(item.contact)}</a>` : `<span>${escapeHtml(item.contact)}</span>`}</div><time datetime="${escapeHtml(item.created_at)}">Posted ${new Date(item.created_at).toLocaleDateString()}</time></div></article>`).join("");
}

async function loadListings() {
  listings.innerHTML = "<p>Loading listings...</p>";
  const { data, error } = await fetchAllRows((from, to) => supabase.from(TABLES.lostFoundItems).select("id,item_type,title,description,contact,photo_url,created_at").eq("status", "approved").order("created_at", { ascending: false }).range(from, to));
  if (error) {
    listings.innerHTML = "<p class=\"lf-empty\">Listings are temporarily unavailable. Please try again later.</p>";
    console.error("Lost and found listings could not be loaded:", error.message);
    return;
  }
  approvedItems = data ?? [];
  renderListings();
}

reportToggle.addEventListener("click", () => {
  const isOpen = reportToggle.getAttribute("aria-expanded") === "true";
  reportToggle.setAttribute("aria-expanded", String(!isOpen));
  reportToggle.textContent = isOpen ? "Report an item" : "Close form";
  reportPanel.hidden = isOpen;
  if (!isOpen) reportPanel.querySelector("input[name=title]").focus();
});

document.querySelectorAll("[data-filter]").forEach((button) => button.addEventListener("click", () => {
  activeFilter = button.dataset.filter;
  document.querySelectorAll("[data-filter]").forEach((filter) => filter.setAttribute("aria-pressed", String(filter === button)));
  renderListings();
}));

const photoInput = form.querySelector('input[name="photo"]');
let photoPreviewUrl = "";
photoInput?.addEventListener("change", () => {
  const photo = photoInput.files?.[0];
  let preview = form.querySelector(".lf-photo-preview");
  if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
  photoPreviewUrl = "";
  if (!photo) { preview?.remove(); return; }
  if (!preview) { preview = document.createElement("img"); preview.className = "lf-photo-preview"; preview.alt = "Selected photo preview"; photoInput.after(preview); }
  photoPreviewUrl = URL.createObjectURL(photo);
  preview.src = photoPreviewUrl;
  preview.addEventListener("error", () => { preview.remove(); status.textContent = "That photo could not be previewed. Choose a JPEG, PNG, or WebP photo."; }, { once: true });
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = form.querySelector("button[type=submit]");
  const values = new FormData(form);
  const photo = values.get("photo");
  status.textContent = "Submitting...";
  submit.disabled = true;
  let photoUrl = null;
  try {
    if (photo?.size) {
      if (!/^image\/(jpeg|png|webp)$/.test(photo.type) || photo.size > LIMITS.lostFoundPhotoMaxBytes) throw new Error("Choose a JPEG, PNG, or WebP photo up to 2 MB.");
      const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" })[photo.type];
      const path = `${crypto.randomUUID()}.${ext}`;
      const { error: uploadError } = await supabase.storage.from(BUCKETS.lostFoundPhotos).upload(path, photo, { contentType: photo.type, upsert: false });
      if (uploadError) throw uploadError;
      photoUrl = supabase.storage.from(BUCKETS.lostFoundPhotos).getPublicUrl(path).data.publicUrl;
    }
    const { error } = await supabase.from(TABLES.lostFoundItems).insert({ item_type: values.get("item_type"), title: String(values.get("title")).trim(), description: String(values.get("description")).trim(), contact: String(values.get("contact")).trim(), photo_url: photoUrl });
    if (error) throw error;
    form.reset(); form.querySelector(".lf-photo-preview")?.remove(); if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl); photoPreviewUrl = "";
    status.textContent = "Thanks! Your post is awaiting admin approval and will appear here once approved.";
  } catch (error) {
    status.textContent = error.message?.includes("lost_found_items") || error.message?.includes("lost-found-photos") ? "Lost & Found setup is not complete yet. Please contact the site admin." : (error.message || "Your post could not be submitted. Please try again.");
  } finally {
    submit.disabled = false;
  }
});

void loadListings();
supabase.from(TABLES.siteSettings).select("value").eq("key", SITE_SETTING_KEYS.lostFoundSubmissionsEnabled).maybeSingle()
  .then(({ data }) => {
    if (data?.value === "false") {
      reportToggle?.remove();
      if (status) status.textContent = "Submissions are currently closed by the admin.";
    }
  })
  .catch(() => {});
void watchTables([TABLES.lostFoundItems], loadListings);
