import type { Metadata } from "next";
import { LostFoundPage } from "@/components/lost/lost-found-page";

export const metadata: Metadata = { title: "Lost & Found | TheDayBoard" };

export default function Page() {
  return <LostFoundPage />;
}
