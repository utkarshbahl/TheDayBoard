import type { Metadata } from "next";
import { HomePage } from "@/components/home/home-page";

export const metadata: Metadata = { title: { absolute: "TheDayBoard" } };

export default function Page() {
  return <HomePage />;
}
