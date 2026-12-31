import type { Metadata } from "next";
import { MessPage } from "@/components/mess/mess-page";

export const metadata: Metadata = { title: "Mess menu | TheDayBoard" };

export default function Page() {
  return <MessPage />;
}
