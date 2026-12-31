import type { Metadata } from "next";
import { DatesPage } from "@/components/dates/dates-page";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Academic Dates",
  description: "Institute holidays, academic dates and long weekends.",
  path: "/dates",
});

export default function Page() {
  return <DatesPage />;
}
