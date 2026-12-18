// Shared page reveal handler; visual theme & glass polish live centrally in styles/styles.css & styles/material.css.
const revealPage = () => {
  if (!document.documentElement.classList.contains("auth-check-pending")) {
    document.documentElement.classList.add("dayboard-ready");
  }
};
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", revealPage, { once: true });
} else {
  revealPage();
}
