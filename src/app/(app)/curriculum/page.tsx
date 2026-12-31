import type { Metadata } from "next";
import { AcademicsPage } from "@/components/academics/academics-page";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Academics",
  description: "Semester-wise B.Tech curriculum for students.",
  path: "/curriculum",
});

export default function Page() {
  return <AcademicsPage />;
}
