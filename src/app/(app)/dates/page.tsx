import type { Metadata } from "next";
import { DatesPage } from "@/components/dates/dates-page";

export const metadata: Metadata = {
  title: "Academic Dates | TheDayBoard",
  description: "Institute holidays, academic dates and long weekends.",
};

export default function Page() {
  return <DatesPage />;
}
