"use client";

// Signed-in identity for shell greeting + top-bar avatar (legacy
// nav.js): paint the cached profile immediately so returning users
// never flash "Hi, there." / generic icon, then confirm with the
// live profile. Cache is only painted when it belongs to the stored
// session user (deleted/recreated or different account must not
// resurrect the old name/avatar).
import { useEffect, useState } from "react";
import { clearCachedProfile, fetchMyProfile, PROFILE_STORAGE_KEYS } from "./profile";

export interface ProfileIdentity {
  firstName: string;
  avatarUrl: string;
  initials: string;
}

function sessionUserId(): string | null {
  try {
    const key = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
    const raw = key ? JSON.parse(localStorage.getItem(key) || "null") : null;
    return raw?.user?.id || raw?.currentSession?.user?.id || null;
  } catch {
    return null;
  }
}

function identityFrom(name: string, username: string, avatarUrl: string): ProfileIdentity {
  const label = name.trim() || (username ? `@${username.replace(/^@+/, "")}` : "");
  const firstName = label.startsWith("@") ? label : label.split(/\s+/).filter(Boolean)[0] || "";
  const initials = label
    .replace(/^@/, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
  return { firstName, avatarUrl, initials };
}

function cachedIdentity(): ProfileIdentity | null {
  try {
    const cached = JSON.parse(
      localStorage.getItem(PROFILE_STORAGE_KEYS.profileCache) || "null",
    ) as {
      id?: string;
      display_name?: string;
      name?: string;
      username?: string;
      avatar_url?: string;
    } | null;
    if (!cached?.id) return null;
    const sessionId = sessionUserId();
    if (sessionId && cached.id !== sessionId) {
      clearCachedProfile();
      return null;
    }
    return identityFrom(
      cached.display_name || cached.name || "",
      cached.username || "",
      cached.avatar_url || "",
    );
  } catch {
    return null;
  }
}

export function useProfileIdentity(): ProfileIdentity | null {
  const [identity, setIdentity] = useState<ProfileIdentity | null>(null);
  useEffect(() => {
    setIdentity(cachedIdentity());
    let cancelled = false;
    fetchMyProfile()
      .then((profile) => {
        if (cancelled) return;
        setIdentity(
          profile
            ? identityFrom(profile.displayName, profile.username ?? "", profile.avatarUrl)
            : null,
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
