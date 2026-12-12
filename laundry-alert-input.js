(() => {
  const protectTokenInput = () => {
    const input = document.getElementById("laundryAlertTarget");
    if (!input || input.dataset.keyboardGuard) return Boolean(input);

    input.dataset.keyboardGuard = "true";
    input.autocomplete = "off";
    input.readOnly = true;

    const enableEditing = () => {
      input.readOnly = false;
      input.removeEventListener("pointerdown", enableEditing);
      input.removeEventListener("keydown", enableEditing);
    };

    input.addEventListener("pointerdown", enableEditing);
    input.addEventListener("keydown", enableEditing);
    return true;
  };

  if (protectTokenInput()) return;

  const observer = new MutationObserver(() => {
    if (protectTokenInput()) observer.disconnect();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
