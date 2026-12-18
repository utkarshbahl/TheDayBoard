import { supabase } from "./supabase.js";

const instagramCard = document.querySelector("[data-instagram-analyzer]");
if (instagramCard) {
  const { data, error } = await supabase.from("site_settings").select("value").eq("key", "instagram_analyzer_enabled").maybeSingle();
  if (error) console.warn("Instagram analyzer setting could not be loaded; leaving the tool visible.", error);
  else if (data?.value === "false") instagramCard.remove();
}
