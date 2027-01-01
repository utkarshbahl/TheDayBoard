import type { Metadata } from "next";
import { BusPage } from "@/components/bus/bus-page";
import { ROUTES } from "@/lib/config/routes";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Bus Timings",
  description: "Bus timings — weekday and weekend departures between campus and Jaipur on TheDayBoard.",
  path: ROUTES.bus,
});

export default function Page() {
  return <BusPage />;
}
