import type { Metadata } from "next";
import { PlacementsPage } from "@/components/placements/placements-page";
import { ROUTES } from "@/lib/config/routes";
import { PLACEMENTS_BATCH } from "@/lib/config/site";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Placements",
  description: `Live ${PLACEMENTS_BATCH} placement tracker.`,
  path: ROUTES.placements,
});

export default function Page() {
  return <PlacementsPage />;
}
