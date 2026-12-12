import { isValidMessMenuData, renderMessMenuTable } from "./mess-menu-data.js";
import "./service-tables.js?v=20261212a";

const table = document.getElementById("messMenuSource");
const status = document.getElementById("messMenuStatus");

function showLoadError(message, error) {
  console.error(message, error);
  if (status) status.textContent = "Showing the built-in menu because saved mess settings could not be loaded.";
}

async function loadSavedMessMenu() {
  if (!table) return;
  const { supabase } = await import("./supabase.js");
  const { data, error } = await supabase
    .from("site_settings")
    .select("value")
    .eq("key", "mess_menu_data")
    .maybeSingle();
  if (error) {
    showLoadError("Saved mess menu could not be loaded.", error);
    return;
  }
  if (!data) {
    if (status) status.textContent = "Run the mess menu migration to enable saved menu updates.";
    return;
  }
  if (!data.value) return;
  try {
    const menu = JSON.parse(data.value);
    if (!isValidMessMenuData(menu)) throw new Error("Saved mess menu has an invalid format.");
    renderMessMenuTable(table, menu);
    document.dispatchEvent(new Event("mess-menu-updated"));
  } catch (error) {
    showLoadError("Saved mess menu could not be applied.", error);
  }
}

loadSavedMessMenu().catch((error) => showLoadError("Saved mess menu request failed.", error));
