import type { Metadata } from "next";
import { ClubsPage } from "@/components/clubs/clubs-page";

export const metadata: Metadata = { title: "Campus Clubs | TheDayBoard" };

export default function Page() {
  return <ClubsPage />;
}
