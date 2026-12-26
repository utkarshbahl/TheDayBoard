// Shared formatting/escaping helpers — import from here instead of
// redefining per page.
import { TIMEOUTS, LIMITS } from "./config.js";
export const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);

// iCalendar (.ics) text helpers, shared by the Dates
// exports and the revision timetable calendar export:
// escape text values, format an ISO date, and fold long
// lines at 75 characters with a leading-space continuation.
export const icsEscape = (value) => String(value ?? "")
  .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,")
  .replace(/\r\n|\r|\n/g, "\\n");
export const icsDate = (iso) => String(iso ?? "").replaceAll("-", "");
export const icsFold = (line) => {
  const chars = Array.from(line);
  if (chars.length <= 75) return line;
  const parts = [chars.slice(0, 75).join("")];
  for (let at = 75; at < chars.length; at += 74) {
    parts.push(` ${chars.slice(at, at + 74).join("")}`);
  }
  return parts.join("\r\n");
};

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
