import type { Metadata } from "next";
import { GamesPage } from "@/components/games/games-page";

export const metadata: Metadata = {
  title: "Games Corner | TheDayBoard",
  description:
    "Key Rush, Blink Reflex, Blind Stop, Word Duel, Brain Rush, Pair Up, Merge 2048, Sky Snake and Minefield games on TheDayBoard.",
};

export default function Page() {
  return <GamesPage />;
}
