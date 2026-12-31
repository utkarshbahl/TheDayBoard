// Shared formatting/escaping helpers — import from here instead of
// redefining per page.
import { TIMEOUTS, LIMITS } from "./config.js";
export const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);

export const formatMoney = (value) =>
  `₹${Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export const formatDate = (value, options = { day: "numeric", month: "short", year: "numeric" }) =>
  value ? new Date(value).toLocaleDateString("en-IN", options) : "—";

// Fetch EVERY row, paging past PostgREST's silent 1000-row cap.
// factory(from, to) must return a fresh query with .range(from, to)
// applied and a stable order. Returns { data, error } like Supabase.
export const fetchAllRows = async (factory, pageSize = LIMITS.fetchPageSize) => {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await factory(from, from + pageSize - 1);
    if (error) return { data: null, error };
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) return { data: rows, error: null };
  }
};

export const debounce = (fn, ms = TIMEOUTS.debounceMs) => {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
};

// Shared loading skeleton: exact-geometry cards, one place to tweak.
// variant "photo" = lost-found card, "row" = avatar + lines card.
export const skeletonStack = (count = 6, variant = "row") => {
  const card = variant === "photo"
    ? '<div class="skeleton-card" aria-hidden="true"><span class="skeleton-bar skeleton-photo"></span><span class="skeleton-bar skeleton-line"></span><span class="skeleton-bar skeleton-line skeleton-line-short"></span></div>'
    : '<div class="skeleton-card" aria-hidden="true"><div class="skeleton-row"><span class="skeleton-bar skeleton-avatar"></span><span class="skeleton-stack"><span class="skeleton-bar skeleton-line"></span><span class="skeleton-bar skeleton-line skeleton-line-short"></span></span></div></div>';
  return `<div class="skeleton-grid" aria-hidden="true">${card.repeat(count)}</div>`;
};
