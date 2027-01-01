"use client";

import dynamic from "next/dynamic";

// The popup (react-hook-form + zod) loads only for the rare
// incomplete profile, not on every page for everyone.
const CompleteProfile = dynamic(
  () => import("./complete-profile").then((m) => m.CompleteProfile),
  { ssr: false },
);

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ROUTES } from "@/lib/config/routes";
import { SITE_SETTING_KEYS, STORAGE_KEYS } from "@/lib/data/central-keys";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSigninPath } from "@/lib/supabase/paths";
import {
  isBranch,
  isValidBatchYear,
  needsProfileCompletion,
  type ProfileBasics,
} from "@/lib/supabase/profile";

// Legacy storage key (STORAGE_KEYS.pendingBatchBranch in scripts/config.js):
// a batch/branch choice stashed by the old sign-in card is applied once
// here and cleared, exactly as legacy nav.js did.
const PENDING_BATCH_BRANCH_KEY = STORAGE_KEYS.pendingBatchBranch;

interface GateState {
  userId: string;
  profile: ProfileBasics;
}

/**
 * Mount once in the app shell/layout (inside <body>, alongside the nav):
 *
 *   import { ProfileGate } from "@/components/auth/profile-gate";
 *   ...
 *   <ProfileGate />
 *
 * It checks the signed-in user's profile on mount and on every auth
 * change, and renders the non-cancellable CompleteProfile popup whenever
 * batch or branch is missing — everywhere except /signin (and the auth
 * callback / offline page, where there is no usable session yet).
 * Signed-out visitors and config failures render nothing; the middleware
 * login gate owns those cases.
 */
export function ProfileGate() {
  const pathname = usePathname();
  const [gate, setGate] = useState<GateState | null>(null);
  const checkSequence = useRef(0);

  const check = useCallback(async () => {
    const sequence = ++checkSequence.current;
    const isCurrent = () => checkSequence.current === sequence;
    try {
      const supabase = await getSupabaseBrowserClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!isCurrent()) return;
      if (!user) {
        setGate(null);
        return;
      }

      const [profileResult, setupResult] = await Promise.all([
        supabase.from("user_profiles").select("batch_year, branch").eq("id", user.id).maybeSingle(),
        supabase
          .from("site_settings")
          .select("value")
          .eq("key", SITE_SETTING_KEYS.profileSetupRequired)
          .maybeSingle(),
      ]);
      if (!isCurrent()) return;
      // Admin Profile Rules toggle: profile_setup_required="false"
      // turns the popup off (default on, unreadable = on).
      if (setupResult.data?.value === "false") {
        setGate(null);
        return;
      }
      // Profile unreadable: do not trap the user behind a popup
      // that cannot save. A MISSING row is different: batch/branch
      // are by definition incomplete, so the popup shows and its
      // save upserts the row (CompleteProfile.saveToUserProfiles).
      if (profileResult.error) {
        setGate(null);
        return;
      }
      const data = profileResult.data;
      let profile: ProfileBasics = {
        batch_year: data?.batch_year ?? null,
        branch: data?.branch ?? null,
      };

      if (needsProfileCompletion(profile)) {
        profile = (await applyPendingBatchBranch(supabase, user.id)) ?? profile;
        if (!isCurrent()) return;
      }

      setGate(needsProfileCompletion(profile) ? { userId: user.id, profile } : null);
    } catch {
      if (isCurrent()) setGate(null);
    }
  }, []);

  useEffect(() => {
    void check();
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    getSupabaseBrowserClient()
      .then((supabase) => {
        if (cancelled) return;
        const {
          data: { subscription },
        } = supabase.auth.onAuthStateChange(() => {
          void check();
        });
        unsubscribe = () => subscription.unsubscribe();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [check]);

  if (!gate) return null;
  if (
    isSigninPath(pathname) ||
    pathname.startsWith("/auth/") ||
    pathname === ROUTES.offline ||
    pathname === ROUTES.staff
  ) {
    return null;
  }

  return (
    <CompleteProfile
      open
      userId={gate.userId}
      initialBatchYear={gate.profile.batch_year}
      initialBranch={gate.profile.branch}
      onSaved={() => setGate(null)}
    />
  );
}

async function applyPendingBatchBranch(
  supabase: Awaited<ReturnType<typeof getSupabaseBrowserClient>>,
  userId: string,
): Promise<ProfileBasics | null> {
  try {
    const pending = JSON.parse(localStorage.getItem(PENDING_BATCH_BRANCH_KEY) || "null") as {
      batch_year?: unknown;
      branch?: unknown;
    } | null;
    const batchYear = Number(pending?.batch_year);
    const branch = pending?.branch;
    if (!isValidBatchYear(batchYear) || !isBranch(branch)) return null;
    const { data, error } = await supabase
      .from("user_profiles")
      .upsert({ id: userId, batch_year: batchYear, branch })
      .select("batch_year, branch")
      .maybeSingle();
    if (error || !data) return null;
    localStorage.removeItem(PENDING_BATCH_BRANCH_KEY);
    return { batch_year: data.batch_year ?? null, branch: data.branch ?? null };
  } catch {
    return null;
  }
}
