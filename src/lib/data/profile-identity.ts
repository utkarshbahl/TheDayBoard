"use client";

// Signed-in identity for shell greeting + top-bar avatar (legacy
// nav.js getUserName / updateSignInState): paint the cached profile
// immediately so returning users never flash "Hi, there." / generic
// icon, then confirm with the live profile. Cache is only painted
// when it belongs to the stored session user (deleted/recreated or
// different account must not resurrect the old name/avatar).
//
// Greeting fallback, exact legacy order: profile display_name ->
// cached display_name/name -> auth metadata (full_name/name/
// given_name) -> @username (profile, cached, metadata) -> email
// prefix -> "there".
import { useEffect, useState } from "react";
import { clearCachedProfile, fetchMyProfile, getInitials, PROFILE_STORAGE_KEYS } from "./profile";

export interface ProfileIdentity {
  firstName: string;
  avatarUrl: string;
  initials: string;
  /** Legacy titleLabel: "Name (@username)", "@username (@username)"
   * or the account email — used for aria-label/title on the avatar. */
  label: string;
  username: string;
  email: string;
}

export interface GreetingCandidates {
  displayName?: string | null;
  cachedName?: string | null;
  metadataName?: string | null;
  username?: string | null;
  cachedUsername?: string | null;
  metadataUsername?: string | null;
  email?: string | null;
}

const clean = (value: string | null | undefined): string => String(value || "").trim();
const handle = (value: string | null | undefined): string => {
  const username = clean(value).replace(/^@+/, "");
  return username ? `@${username}` : "";
};

export function resolveGreetingName(candidates: GreetingCandidates): string {
  const ordered = [
    clean(candidates.displayName),
    clean(candidates.cachedName),
    clean(candidates.metadataName),
    handle(candidates.username),
    handle(candidates.cachedUsername),
    handle(candidates.metadataUsername),
    clean(candidates.email).split("@")[0],
  ];
  return ordered.find(Boolean) || "there";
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

function identityFrom(parts: {
  candidates: GreetingCandidates;
  displayName: string;
  username: string;
  email: string;
  avatarUrl: string;
}): ProfileIdentity {
  const greeting = resolveGreetingName(parts.candidates);
  const firstName = greeting.startsWith("@") ? greeting : greeting.split(/\s+/).filter(Boolean)[0] || "there";
  const username = clean(parts.username).replace(/^@+/, "");
  const labelText = clean(parts.displayName) || handle(username) || "Profile";
  const label = username ? `${labelText} (@${username})` : parts.email || "your account";
  return {
    firstName,
    avatarUrl: parts.avatarUrl,
    initials: getInitials(clean(parts.displayName), username || null, parts.email),
    label,
    username,
    email: parts.email,
  };
}

function paintedIdentity(): ProfileIdentity | null {
  const session = sessionSnapshot();
  const cached = cachedProfile(session);
  if (!session && !cached) return null;
  const cachedName = clean(cached?.display_name) || clean(cached?.name);
  return identityFrom({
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
  const [identity, setIdentity] = useState<ProfileIdentity | null>(null);
  useEffect(() => {
    setIdentity(paintedIdentity());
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
        // fetchMyProfile already folds metadata/email into
        // displayName; when it is only the email prefix, the legacy
        // chain still prefers @username over that prefix.
        const emailPrefix = clean(profile.email).split("@")[0];
        const displayName =
          profile.displayName && profile.displayName !== emailPrefix ? profile.displayName : "";
        setIdentity(
          identityFrom({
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
        /* keep cached identity; session sync retries next page */
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return identity;
}
