import type { Metadata } from "next";
import { type AdminGate, AdminPage } from "@/components/admin/admin-page";
import { type AuthUser, isAdmin } from "@/lib/server/auth";
import { tryCreateServerSupabase } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Admin Console | TheDayBoard",
  description: "Admin console for TheDayBoard.",
  robots: { index: false, follow: false },
};

// Server-verified admin gate (legacy initializeAdmin, moved server-side):
// auth.getUser() validates the session with the Auth server — never a
// cached client session — and the role must be app_metadata.role =
// "admin" (server-set only) with an active profile. A non-admin is
// blocked here and never receives the console; they stay signed in to
// the website, exactly like legacy. RLS/RPC checks still gate every
// Admin query behind this.
export default async function Page() {
  const supabase = await tryCreateServerSupabase();
  if (!supabase) return <AdminPage gate={{ status: "unconfigured" }} />;

  let gate: AdminGate = { status: "signed-out" };
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      if (!isAdmin(user as unknown as AuthUser)) {
        gate = { status: "not-admin" };
      } else {
        const { data: profile, error: profileError } = await supabase
          .from("user_profiles")
          .select("is_active, display_name, username")
          .eq("id", user.id)
          .maybeSingle();
        // Fail closed: missing/errored/inactive profile never grants
        // the console, even with the admin role claim.
        if (profileError || !profile || profile.is_active !== true) {
          gate = { status: "not-admin" };
        } else {
          const label = profile?.display_name || user.email || "Administrator";
          gate = {
            status: "admin",
            adminId: user.id,
            identityLabel: profile?.username ? `${label} (@${profile.username})` : label,
          };
        }
      }
    }
  } catch {
    // Auth server unreachable: treat as signed out rather than
    // crashing; the blocked card offers Google sign-in again.
    gate = { status: "signed-out" };
  }

  return <AdminPage gate={gate} />;
}
