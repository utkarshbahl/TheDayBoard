import type { Metadata } from "next";
import { AcademicsPage } from "@/components/academics/academics-page";
import { ROUTES } from "@/lib/config/routes";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Academics",
  description: "Semester-wise B.Tech curriculum for students.",
  path: ROUTES.curriculum,
});

export default function Page() {
  return <AcademicsPage />;
}
