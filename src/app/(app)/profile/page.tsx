import type { Metadata } from "next";
import { ProfilePage } from "@/components/profile/profile-page";
import { pageMetadata } from "@/lib/page-metadata";

export const metadata: Metadata = pageMetadata({
  title: "Profile",
  description: "Personalize your profile photo, display name, and unique username on TheDayBoard.",
  path: "/profile",
  robots: { index: false, follow: false },
  locale: false,
});

export default function Page() {
  return <ProfilePage />;
}
