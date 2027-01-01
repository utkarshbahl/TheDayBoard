"use client";

// TanStack Query hooks for Profile. Refresh-in-place: the loaded
// profile stays visible while refetching (keepPreviousData), a failed
// refresh keeps the old data and only sets `error`, and auth changes
// invalidate so sign-in/out never leaves a stale identity on screen.
import {
  keepPreviousData,
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { QUERY_KEYS, QUERY_TIMING } from "./central-keys";
import { fetchMyProfile, type MyProfile, type SaveProfileInput, saveMyProfile, signOut } from "./profile";

export const MY_PROFILE_QUERY_KEY = QUERY_KEYS.myProfile;

export function useMyProfile(): UseQueryResult<MyProfile | null> {
  const queryClient = useQueryClient();

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    getSupabaseBrowserClient()
      .then((supabase) => {
        if (cancelled) return;
        const {
          data: { subscription },
        } = supabase.auth.onAuthStateChange((event) => {
          if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
            void queryClient.invalidateQueries({ queryKey: MY_PROFILE_QUERY_KEY });
          }
        });
        unsubscribe = () => subscription.unsubscribe();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [queryClient]);

  return useQuery({
    queryKey: MY_PROFILE_QUERY_KEY,
    queryFn: fetchMyProfile,
    placeholderData: keepPreviousData,
    staleTime: QUERY_TIMING.defaultStaleMs,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

export function useSaveProfile(): UseMutationResult<MyProfile, Error, SaveProfileInput> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: saveMyProfile,
    onSuccess: (saved) => {
      queryClient.setQueryData(MY_PROFILE_QUERY_KEY, saved);
    },
  });
}

export function useSignOut(): UseMutationResult<void, Error, void> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: signOut,
    onSuccess: () => {
      queryClient.setQueryData(MY_PROFILE_QUERY_KEY, null);
      queryClient.removeQueries({ queryKey: MY_PROFILE_QUERY_KEY });
    },
  });
}
