import type { Metadata } from "next";
import { BusPage } from "@/components/bus/bus-page";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Bus Timings",
  description: "Bus timings — weekday and weekend departures between campus and Jaipur on TheDayBoard.",
  path: "/bus-timings",
});

export default function Page() {
  return <BusPage />;
}
