import type { Metadata } from "next";
import { PlacementsPage } from "@/components/placements/placements-page";

export const metadata: Metadata = { title: "Placements | TheDayBoard" };

export default function Page() {
  return <PlacementsPage />;
}
