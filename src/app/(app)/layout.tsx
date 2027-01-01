import type { ReactNode } from "react";

import { AppShell } from "@/components/shell/app-shell";
import { getServerProfileIdentity } from "@/lib/data/profile-identity-server";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const initialIdentity = await getServerProfileIdentity();
  return <AppShell initialIdentity={initialIdentity}>{children}</AppShell>;
}
