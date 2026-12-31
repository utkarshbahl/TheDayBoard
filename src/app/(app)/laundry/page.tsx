import type { Metadata } from "next";
import { LaundryPage } from "@/components/laundry/laundry-page";

export const metadata: Metadata = { title: "Laundry status | TheDayBoard" };

export default function Page() {
  return <LaundryPage />;
}
