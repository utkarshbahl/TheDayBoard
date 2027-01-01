// Server seed for shell identity: verified session user + profile row,
// rendered into first paint so greeting/avatar never flash generic.
import { tryCreateServerSupabase } from "@/lib/supabase/server";
import { DB_TABLES } from "./central-keys";
import {
  buildProfileIdentity,
  cleanIdentityValue as clean,
  type ProfileIdentity,
} from "./profile-identity-core";

export async function getServerProfileIdentity(): Promise<ProfileIdentity | null> {
  try {
    const supabase = await tryCreateServerSupabase();
    if (!supabase) return null;
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;
    const { data: row } = await supabase
      .from(DB_TABLES.userProfiles)
      .select("email, display_name, username, avatar_url")
      .eq("id", user.id)
      .maybeSingle();
    const metadata = user.user_metadata ?? {};
    const metadataName =
      clean(metadata.full_name) || clean(metadata.name) || clean(metadata.given_name);
    const metadataAvatar = clean(metadata.avatar_url) || clean(metadata.picture);
    const email = clean(user.email) || clean(row?.email);
    return buildProfileIdentity({
      candidates: {
        displayName: row?.display_name,
        metadataName,
        username: row?.username,
        metadataUsername: clean(metadata.username),
        email,
      },
      displayName: clean(row?.display_name) || metadataName,
      username: clean(row?.username) || clean(metadata.username),
      email,
      avatarUrl: row ? clean(row.avatar_url) : metadataAvatar,
    });
  } catch {
    return null;
  }
}
