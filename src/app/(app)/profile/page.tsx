import type { Metadata } from "next";
import { ProfilePage } from "@/components/profile/profile-page";

export const metadata: Metadata = {
  title: "Profile | TheDayBoard",
  description: "Personalize your profile photo, display name, and unique username on TheDayBoard.",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <ProfilePage />;
}
