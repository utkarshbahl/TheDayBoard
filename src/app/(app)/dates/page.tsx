import type { Metadata } from "next";
import { DatesPage } from "@/components/dates/dates-page";
import { ROUTES } from "@/lib/config/routes";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Academic Dates",
  description: "Institute holidays, academic dates and long weekends.",
  path: ROUTES.dates,
});

export default function Page() {
  return <DatesPage />;
}
