"use client";

// Signed-in identity for shell greeting + top-bar avatar. First paint
// is seeded server-side from the session cookie (AppShell provider),
// so returning users never flash "Hi, there." / missing avatar while
// the client profile loads. Cached profile paint is the fallback when
// no server seed exists; cache is only painted when it belongs to
// the stored session user.
import { createContext, createElement, useContext, useEffect, useState, type ReactNode } from "react";
import { clearCachedProfile, fetchMyProfile, PROFILE_STORAGE_KEYS } from "./profile";
import {
  buildProfileIdentity,
  cleanIdentityValue as clean,
  type ProfileIdentity,
} from "./profile-identity-core";

export type { GreetingCandidates, ProfileIdentity } from "./profile-identity-core";
export { resolveGreetingName } from "./profile-identity-core";

const InitialIdentityContext = createContext<ProfileIdentity | null>(null);

export function ProfileIdentityProvider({
  initialIdentity,
  children,
}: {
  initialIdentity: ProfileIdentity | null;
  children: ReactNode;
}) {
  return createElement(InitialIdentityContext.Provider, { value: initialIdentity }, children);
}

interface SessionSnapshot {
  id: string;
  email: string;
  metadataName: string;
  metadataUsername: string;
  metadataAvatar: string;
}

function sessionSnapshot(): SessionSnapshot | null {
  try {
    const key = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
    const raw = key ? JSON.parse(localStorage.getItem(key) || "null") : null;
    const user = raw?.user || raw?.currentSession?.user || null;
    if (!user?.id) return null;
    const metadata = user.user_metadata ?? {};
    return {
      id: String(user.id),
      email: clean(user.email),
      metadataName: clean(metadata.full_name) || clean(metadata.name) || clean(metadata.given_name),
      metadataUsername: clean(metadata.username),
      metadataAvatar: clean(metadata.avatar_url) || clean(metadata.picture),
    };
  } catch {
    return null;
  }
}

interface CachedProfile {
  id?: string;
  display_name?: string;
  name?: string;
  username?: string;
  avatar_url?: string;
}

function cachedProfile(session: SessionSnapshot | null): CachedProfile | null {
  try {
    const cached = JSON.parse(
      localStorage.getItem(PROFILE_STORAGE_KEYS.profileCache) || "null",
    ) as CachedProfile | null;
    if (!cached?.id) return null;
    if (session && cached.id !== session.id) {
      clearCachedProfile();
      return null;
    }
    return cached;
  } catch {
    return null;
  }
}

function paintedIdentity(): ProfileIdentity | null {
  const session = sessionSnapshot();
  const cached = cachedProfile(session);
  if (!session && !cached) return null;
  const cachedName = clean(cached?.display_name) || clean(cached?.name);
  return buildProfileIdentity({
    candidates: {
      cachedName,
      metadataName: session?.metadataName,
      cachedUsername: cached?.username,
      metadataUsername: session?.metadataUsername,
      email: session?.email,
    },
    displayName: cachedName || session?.metadataName || "",
    username: clean(cached?.username) || session?.metadataUsername || "",
    email: session?.email || "",
    avatarUrl: clean(cached?.avatar_url) || session?.metadataAvatar || "",
  });
}

export function useProfileIdentity(): ProfileIdentity | null {
  const initialIdentity = useContext(InitialIdentityContext);
  const [identity, setIdentity] = useState<ProfileIdentity | null>(initialIdentity);
  useEffect(() => {
    if (!initialIdentity) setIdentity(paintedIdentity());
    let cancelled = false;
    fetchMyProfile()
      .then((profile) => {
        if (cancelled) return;
        if (!profile) {
          setIdentity(null);
          return;
        }
        const session = sessionSnapshot();
        const cached = cachedProfile(session);
        const cachedName = clean(cached?.display_name) || clean(cached?.name);
        const emailPrefix = clean(profile.email).split("@")[0];
        const displayName =
          profile.displayName && profile.displayName !== emailPrefix ? profile.displayName : "";
        setIdentity(
          buildProfileIdentity({
            candidates: {
              displayName,
              cachedName,
              metadataName: session?.metadataName,
              username: profile.username,
              cachedUsername: cached?.username,
              metadataUsername: session?.metadataUsername,
              email: profile.email,
            },
            displayName: displayName || session?.metadataName || "",
            username: profile.username ?? "",
            email: profile.email,
            avatarUrl: profile.avatarUrl,
          }),
        );
      })
      .catch(() => {
        /* keep seeded/cached identity; session sync retries next page */
      });
    return () => {
      cancelled = true;
    };
  }, [initialIdentity]);
  return identity;
}
