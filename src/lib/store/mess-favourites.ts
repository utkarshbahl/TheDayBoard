import { create } from "zustand";
import { persist } from "zustand/middleware";
import { STORAGE_KEYS } from "@/lib/data/central-keys";

/**
 * Favourite mess meals (per-device, Zustand persist): meal names the
 * user starred on the Mess page. When a favourite is the next meal,
 * the Mess page highlights it — no push is promised or sent.
 */
interface MessFavouritesState {
  favourites: string[];
  toggle: (meal: string) => void;
}

export const useMessFavourites = create<MessFavouritesState>()(
  persist(
    (set) => ({
      favourites: [],
      toggle: (meal) =>
        set((state) => ({
          favourites: state.favourites.includes(meal)
            ? state.favourites.filter((entry) => entry !== meal)
            : [...state.favourites, meal],
        })),
    }),
    {
      name: STORAGE_KEYS.messFavourites,
      skipHydration: true,
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<MessFavouritesState>;
        return {
          ...current,
          favourites: Array.isArray(stored.favourites)
            ? stored.favourites.filter((entry): entry is string => typeof entry === "string")
            : [],
        };
      },
    },
  ),
);
