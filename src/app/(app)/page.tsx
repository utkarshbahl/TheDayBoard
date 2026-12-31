import type { Metadata } from "next";
import { HomePage } from "@/components/home/home-page";

export const metadata: Metadata = { title: "TheDayBoard" };

export default function Page() {
  return <HomePage />;
}
