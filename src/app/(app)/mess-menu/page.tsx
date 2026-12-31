import type { Metadata } from "next";
import { MessPage } from "@/components/mess/mess-page";
import { ROUTES } from "@/lib/config/routes";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Mess Menu",
  description: "Today's mess menu on TheDayBoard — breakfast, lunch, snacks and dinner for the whole week.",
  path: ROUTES.mess,
});

export default function Page() {
  return <MessPage />;
}
