import type { Metadata } from "next";
import { AcademicsPage } from "@/components/academics/academics-page";

export const metadata: Metadata = {
  title: "Academics | TheDayBoard",
  description: "Semester-wise B.Tech curriculum for students.",
};

export default function Page() {
  return <AcademicsPage />;
}
