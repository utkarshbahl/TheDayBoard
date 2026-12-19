// Modern shared components (Steps 5-6 wire these into the shell).
// Token-only styling lives in styles/modern.css under [data-ui="modern"].
import { FLAGS, TIMEOUTS } from "./config.js";

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

export const Button = ({ label, variant = "", onClick, disabled = false } = {}) => {
  const btn = el("button", `m-btn${variant ? ` m-btn-${variant}` : ""}`, label);
  btn.type = "button";
  btn.disabled = disabled;
  if (onClick) btn.addEventListener("click", onClick);
  return btn;
};

export const IconButton = ({ label, iconSvg, onClick, disabled = false } = {}) => {
  const btn = el("button", "m-icon-btn");
  btn.type = "button";
  btn.setAttribute("aria-label", label ?? "");
  btn.disabled = disabled;
  if (iconSvg) btn.innerHTML = iconSvg;
  if (onClick) btn.addEventListener("click", onClick);
  return btn;
};

export const Badge = (count) => {
  if (!count) return el("span", "m-badge m-badge-dot");
  const badge = el("span", "m-badge", count > 99 ? "99+" : String(count));
  badge.setAttribute("aria-label", `${count} unread`);
  return badge;
};

export const Avatar = ({ name = "", src = "" } = {}) => {
  const wrap = el("span", "m-avatar");
  if (src) {
    const img = el("img");
    img.src = src;
    img.alt = "";
    wrap.append(img);
  } else {
    wrap.textContent = name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "?";
  }
  wrap.setAttribute("aria-hidden", "true");
  return wrap;
};

export const Tooltip = (target, text) => {
  const tip = el("span", "m-tooltip", text);
  tip.setAttribute("role", "tooltip");
  const show = () => { document.body.append(tip); tip.classList.add("is-visible"); };
  const hide = () => { tip.classList.remove("is-visible"); tip.remove(); };
  target.addEventListener("mouseenter", show);
  target.addEventListener("focus", show);
  target.addEventListener("mouseleave", hide);
  target.addEventListener("blur", hide);
  return tip;
};

export const Skeleton = (height) => {
  const node = el("div", "m-skeleton");
  if (height) node.style.height = height;
  node.setAttribute("aria-hidden", "true");
  return node;
};

export const EmptyState = ({ message, actionLabel, onAction } = {}) => {
  const wrap = el("div", "m-empty");
  wrap.append(el("p", "", message ?? ""));
  if (actionLabel && onAction) wrap.append(Button({ label: actionLabel, variant: "primary", onClick: onAction }));
  return wrap;
};

let toastTimer = null;
export const Toast = (message) => {
  document.querySelector(".m-toast")?.remove();
  const toast = el("div", "m-toast", message);
  toast.setAttribute("role", "status");
  document.body.append(toast);
  requestAnimationFrame(() => toast.classList.add("is-visible"));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove("is-visible");
    setTimeout(() => toast.remove(), TIMEOUTS.debounceMs);
  }, TIMEOUTS.toastMs);
  return toast;
};

export const modernFlags = FLAGS;
