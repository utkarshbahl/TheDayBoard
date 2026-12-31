import type { Metadata } from "next";
import { StaffPage } from "@/components/staff/staff-page";

// Legacy staff.html head: Laundry Desk title/description, noindex.
export const metadata: Metadata = {
  title: "Laundry Desk | TheDayBoard",
  description: "Laundry desk sign-in on TheDayBoard.",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <StaffPage />;
}
