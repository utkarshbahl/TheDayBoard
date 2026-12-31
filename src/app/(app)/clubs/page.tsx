import type { Metadata } from "next";
import { ClubsPage } from "@/components/clubs/clubs-page";
import { ROUTES } from "@/lib/config/routes";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Campus Clubs",
  description: "Campus science, cultural and sports clubs.",
  path: ROUTES.clubs,
});

export default function Page() {
  return <ClubsPage />;
}
