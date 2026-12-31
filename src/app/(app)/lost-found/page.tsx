import type { Metadata } from "next";
import { LostFoundPage } from "@/components/lost/lost-found-page";
import { ROUTES } from "@/lib/config/routes";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Lost & Found",
  description: "Report lost and found items on campus.",
  path: ROUTES.lostFound,
});

export default function Page() {
  return <LostFoundPage />;
}
