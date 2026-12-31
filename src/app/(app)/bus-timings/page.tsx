import type { Metadata } from "next";
import { BusPage } from "@/components/bus/bus-page";

export const metadata: Metadata = { title: "Bus timings | TheDayBoard" };

export default function Page() {
  return <BusPage />;
}
