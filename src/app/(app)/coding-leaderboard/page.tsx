import type { Metadata } from "next";
import { CodingPage } from "@/components/coding/coding-page";

export const metadata: Metadata = {
  title: "Coding Leaderboard",
  description: "Compare Codeforces progress with the campus coding community.",
};

export default function Page() {
  return <CodingPage />;
}
