// Personal Classic/Modern preview toggle (classic shell).
// Switches only this browser via localStorage; global default is
// controlled from Admin (ui_version setting).
(() => {
  if (document.documentElement.dataset.ui === "modern") return;
  const insert = () => {
    const actions = document.querySelector(".nav-actions");
    if (!actions || actions.querySelector(".ui-mode-toggle")) return false;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ui-mode-toggle";
    btn.setAttribute("aria-label", "Switch to modern UI preview");
    btn.innerHTML = `<span class="is-on">Classic</span><span>Modern</span>`;
    btn.addEventListener("click", () => {
      try { localStorage.setItem("dayboard-ui-version-v1", "modern"); } catch { /* ignore */ }
      location.reload();
    });
    actions.prepend(btn);
    return true;
  };
  if (!insert()) {
    const observer = new MutationObserver(() => { if (insert()) observer.disconnect(); });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
})();
