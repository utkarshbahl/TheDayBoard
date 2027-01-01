// Pure signed-in identity logic shared by server seed (first paint,
// no "Hi, there."/generic-avatar flash) and the client hook.
// Greeting fallback, exact legacy order: profile display_name ->
// cached display_name/name -> auth metadata (full_name/name/
// given_name) -> @username (profile, cached, metadata) -> email
// prefix -> "there".

export interface ProfileIdentity {
  firstName: string;
  avatarUrl: string;
  initials: string;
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

export const cleanIdentityValue = (value: string | null | undefined): string =>
  String(value || "").trim();

const handle = (value: string | null | undefined): string => {
  const username = cleanIdentityValue(value).replace(/^@+/, "");
  return username ? `@${username}` : "";
};

export function resolveGreetingName(candidates: GreetingCandidates): string {
  const ordered = [
    cleanIdentityValue(candidates.displayName),
    cleanIdentityValue(candidates.cachedName),
    cleanIdentityValue(candidates.metadataName),
    handle(candidates.username),
    handle(candidates.cachedUsername),
    handle(candidates.metadataUsername),
    cleanIdentityValue(candidates.email).split("@")[0],
  ];
  return ordered.find(Boolean) || "there";
}

function initialsFor(name: string, username: string, email: string): string {
  const source = name.trim() || username || email.split("@")[0] || "DB";
  const words = source.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

export function buildProfileIdentity(parts: {
  candidates: GreetingCandidates;
  displayName: string;
  username: string;
  email: string;
  avatarUrl: string;
}): ProfileIdentity {
  const greeting = resolveGreetingName(parts.candidates);
  const firstName =
    greeting.startsWith("@") ? greeting : greeting.split(/\s+/).filter(Boolean)[0] || "there";
  const username = cleanIdentityValue(parts.username).replace(/^@+/, "");
  const labelText = cleanIdentityValue(parts.displayName) || handle(username) || "Profile";
  const label = username ? `${labelText} (@${username})` : parts.email || "your account";
  return {
    firstName,
    avatarUrl: parts.avatarUrl,
    initials: initialsFor(cleanIdentityValue(parts.displayName), username, parts.email),
    label,
    username,
    email: parts.email,
  };
}
