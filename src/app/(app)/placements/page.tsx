import type { Metadata } from "next";
import { PlacementsPage } from "@/components/placements/placements-page";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Placements",
  description: "Live Batch 2027 placement tracker.",
  path: "/placements",
});

export default function Page() {
  return <PlacementsPage />;
}
