// Classic-shell Classic|Modern toggle: admins only, global switch.
// Non-admins never see it; their mode follows the site setting.
import { getAdminSession, switchUiVersion, showPendingUiToast } from "./ui-mode-switch.js";

showPendingUiToast();
if (document.documentElement.dataset.ui !== "modern") {
  const session = await getAdminSession();
  if (session) {
    const insert = () => {
      const actions = document.querySelector(".nav-actions");
      if (!actions || actions.querySelector(".ui-mode-toggle")) return false;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ui-mode-toggle";
      btn.setAttribute("aria-label", "Switch whole site to modern UI (admin)");
      btn.innerHTML = `<span class="is-on">Classic</span><span>Modern</span>`;
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        const ok = await switchUiVersion("modern");
        if (!ok) btn.disabled = false;
      });
      actions.prepend(btn);
      return true;
    };
    if (!insert()) {
      const observer = new MutationObserver(() => { if (insert()) observer.disconnect(); });
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
  }
}
