"use client";

/**
 * Club boards persistence: one row per club per board kind in
 * club_boards (RLS: signed-in read, signed-in save as yourself).
 * Excalidraw = club notes sketch, tldraw = planning whiteboard,
 * Yjs = live collaborative notes, Automerge = offline-first note.
 * Each kind is a distinct surface/document — no duplicate boards.
 */
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

export type ClubBoardKind = "excalidraw" | "tldraw" | "yjs" | "automerge";

export async function loadClubBoard(
  clubName: string,
  kind: ClubBoardKind,
): Promise<Record<string, unknown> | null> {
  try {
    const supabase = await getSupabaseBrowserClient();
    const { data, error } = await supabase
      .from("club_boards")
      .select("data, updated_at")
      .eq("club_name", clubName)
      .eq("kind", kind)
      .maybeSingle();
    if (error || !data) return null;
    return (data as { data: Record<string, unknown> }).data ?? null;
  } catch {
    return null;
  }
}

export async function saveClubBoard(
  clubName: string,
  kind: ClubBoardKind,
  data: Record<string, unknown>,
): Promise<boolean> {
  try {
    const supabase = await getSupabaseBrowserClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return false;
    const { error } = await supabase.from("club_boards").upsert(
      {
        club_name: clubName,
        kind,
        data,
        updated_by: user.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "club_name,kind" },
    );
    return !error;
  } catch {
    return false;
  }
}
