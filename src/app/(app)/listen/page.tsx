import type { Metadata } from "next";
import { JamPage } from "@/components/jam/jam-page";

export const metadata: Metadata = {
  title: "Jam | TheDayBoard",
  description:
    "Create a room, join a live room, and listen to music together with synced lyrics on TheDayBoard.",
};

export default function Page() {
  return <JamPage />;
}
