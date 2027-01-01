import type { Metadata } from "next";
import { LaundryPage } from "@/components/laundry/laundry-page";
import { ROUTES } from "@/lib/config/routes";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Laundry Status",
  description: "Live laundry token status on TheDayBoard — check which token is ready before you go.",
  path: ROUTES.laundry,
});

export default function Page() {
  return <LaundryPage />;
}
