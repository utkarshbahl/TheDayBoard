"use client";

// Edit-user modal (legacy adminUserModal): two columns on desktop —
// profile fields left with Cancel/Save at the bottom-left, the delete
// column right — stacking on mobile. Delete needs the typed email
// plus a press-and-hold with a visible red fill sweep; releasing
// early says so instead of silently doing nothing, and keyboard
// activation (Enter/Space, detail 0) bypasses the hold exactly like
// legacy animations.js. Danger surfaces are translucent red, never
// solid. Radix Dialog gives the blurred scrim + scroll lock.
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  ADMIN_LIMITS,
  type AdminRole,
  type AdminUser,
  deleteUserCompletely,
  effectiveRole,
  setUserRole,
  updateUserProfile,
  validateAdminDisplayName,
  validateAdminUsername,
} from "@/lib/data/admin";
import { formatLocalDate } from "@/lib/data/date-format";
import { normalizeUsername } from "@/lib/data/profile";
import { cn } from "@/lib/utils";
import { Avatar, StatusMessage, selectClassName } from "./ui";

export function UserModal({
  user,
  currentAdminId,
  onClose,
  onChanged,
}: {
  user: AdminUser | null;
  currentAdminId: string | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<AdminRole>("user");
  const [active, setActive] = useState(true);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleteMessage, setDeleteMessage] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [holdProgress, setHoldProgress] = useState(0);
  const holdStartRef = useRef<number | null>(null);
  const holdFrameRef = useRef<number | null>(null);
  const holdCompletedRef = useRef(false);

  const isSelf = user !== null && user.id === currentAdminId;
  const emailMatches =
    user !== null &&
    deleteConfirm.trim().toLowerCase() !== "" &&
    deleteConfirm.trim().toLowerCase() === user.email.trim().toLowerCase();

  // Reset the form whenever a different user is opened.
  useEffect(() => {
    if (!user) return;
    setDisplayName(user.display_name);
    setUsername(user.username);
    setRole(effectiveRole(user, currentAdminId));
    setActive(user.is_active);
    setMessage("");
    setDeleteConfirm("");
    setDeleteMessage("");
    setDeleting(false);
    setHoldProgress(0);
    holdCompletedRef.current = false;
  }, [user, currentAdminId]);

  useEffect(
    () => () => {
      if (holdFrameRef.current !== null) cancelAnimationFrame(holdFrameRef.current);
    },
    [],
  );

  if (!user) return null;

  const save = async () => {
    const cleanName = displayName.trim()
      ? validateAdminDisplayName(displayName)
      : { valid: true, normalized: "", error: "" };
    if (!cleanName.valid) {
      setMessage(cleanName.error);
      return;
    }
    const cleanUsername = normalizeUsername(username);
    if (cleanUsername) {
      const check = validateAdminUsername(cleanUsername);
      if (!check.valid) {
        setMessage(check.error);
        return;
      }
    }
    setSaving(true);
    setMessage("");
    try {
      await updateUserProfile({
        userId: user.id,
        displayName: cleanName.normalized || null,
        username: cleanUsername || null,
        isActive: active,
      });
      if (role !== effectiveRole(user, currentAdminId)) {
        if (!user.email) {
          setMessage("Profile saved, but this user has no email, so the role could not be changed.");
          onChanged();
          return;
        }
        try {
          await setUserRole(user.email, role);
        } catch (roleError) {
          setMessage(
            `Profile saved, but the role could not be changed: ${roleError instanceof Error ? roleError.message : "try again."}`,
          );
          onChanged();
          return;
        }
      }
      onChanged();
      onClose();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update user profile.");
    } finally {
      setSaving(false);
    }
  };

  const runDelete = async () => {
    if (isSelf) {
      setDeleteMessage("You cannot delete your own admin account here. Another admin has to delete it.");
      return;
    }
    if (!emailMatches) {
      setDeleteMessage(`Type the user's exact email (${user.email || "shown above"}) to confirm deletion.`);
      return;
    }
    setDeleting(true);
    setDeleteMessage("");
    try {
      await deleteUserCompletely(user.id);
      onChanged();
      onClose();
    } catch (error) {
      setDeleting(false);
      setHoldProgress(0);
      holdCompletedRef.current = false;
      setDeleteMessage(error instanceof Error ? error.message : "User could not be deleted.");
    }
  };

  const stopHold = (completed: boolean) => {
    if (holdFrameRef.current !== null) cancelAnimationFrame(holdFrameRef.current);
    holdFrameRef.current = null;
    const startedAt = holdStartRef.current;
    holdStartRef.current = null;
    if (!completed) {
      setHoldProgress(0);
      if (startedAt !== null && Date.now() - startedAt < ADMIN_LIMITS.holdMs && !deleting) {
        // Early release is never a silent no-op (legacy anim-hold-short).
        setDeleteMessage("Press and hold the button until it fills to delete this user.");
      }
    }
  };

  const startHold = () => {
    if (deleting || isSelf) return;
    holdCompletedRef.current = false;
    holdStartRef.current = Date.now();
    const tick = () => {
      if (holdStartRef.current === null) return;
      const progress = Math.min(1, (Date.now() - holdStartRef.current) / ADMIN_LIMITS.holdMs);
      setHoldProgress(progress);
      if (progress >= 1) {
        holdCompletedRef.current = true;
        stopHold(true);
        void runDelete();
        return;
      }
      holdFrameRef.current = requestAnimationFrame(tick);
    };
    holdFrameRef.current = requestAnimationFrame(tick);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="max-w-[var(--dimension-content-lg)] p-5 compact:p-7"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <p className="text-[length:var(--type-label)] font-extrabold tracking-[length:var(--tracking-kicker)] text-cobalt-muted uppercase">
            Moderate profile
          </p>
          <DialogTitle>Edit user profile</DialogTitle>
          <DialogDescription className="sr-only">
            Edit this user&apos;s display name, username, role and account status, or delete the account.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-6 medium:grid-cols-2">
          {/* Left column: profile fields, Cancel/Save bottom-left. */}
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <div className="flex items-center gap-3">
              <Avatar
                avatarUrl={user.avatar_url}
                displayName={user.display_name}
                username={user.username}
                email={user.email}
                className="size-14 text-base"
              />
              <div className="min-w-0">
                <strong className="block truncate text-sm font-extrabold text-cobalt-text">
                  {user.email || "No email"}
                </strong>
                <small className="text-xs text-cobalt-muted">
                  Joined {user.created_at ? formatLocalDate(new Date(user.created_at)) : "—"}
                </small>
              </div>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="admin-user-display-name">Display name</Label>
              <Input
                id="admin-user-display-name"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                maxLength={40}
                placeholder="Display name"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="admin-user-username">Unique username (without @)</Label>
              <Input
                id="admin-user-username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                maxLength={24}
                autoCapitalize="off"
                spellCheck={false}
                placeholder="e.g. arjun.sharma"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="admin-user-role">Role</Label>
              <select
                id="admin-user-role"
                className={selectClassName}
                value={role}
                onChange={(event) => setRole(event.target.value as AdminRole)}
              >
                <option value="user">Standard user</option>
                <option value="laundry_staff">Laundry staff</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div className="flex items-center justify-between gap-4 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner">
              <span className="text-sm font-bold text-cobalt-text">
                Account active
                <small className="block text-xs font-normal text-cobalt-muted">
                  Turn off to suspend admin/portal access.
                </small>
              </span>
              <Switch checked={active} onCheckedChange={setActive} aria-label="Account active" />
            </div>

            <StatusMessage text={message} tone={message ? "error" : "neutral"} />
            <div className="mt-auto flex gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={onClose}
                className="flex-1 compact:flex-none"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving}
                aria-busy={saving || undefined}
                className="flex-1 compact:flex-none"
              >
                {saving ? "Saving..." : "Save profile"}
              </Button>
            </div>
          </form>

          {/* Right column: delete, translucent danger only. */}
          <div className="flex flex-col gap-3 rounded-[var(--radius)] border border-danger-border bg-danger-bg p-4">
            <strong className="text-sm font-extrabold text-cobalt-error">Delete user completely</strong>
            <p className="text-sm text-cobalt-text">
              Permanently deletes this account and all its data (profile, Jam rooms). Type the user&apos;s
              email to confirm.
            </p>
            <Input
              type="email"
              value={deleteConfirm}
              onChange={(event) => setDeleteConfirm(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="Type user email to confirm"
              aria-label="Type user email to confirm deletion"
              className="bg-cobalt-card"
            />
            <StatusMessage text={deleteMessage} tone={deleteMessage ? "error" : "neutral"} />
            <button
              type="button"
              disabled={deleting}
              aria-busy={deleting || undefined}
              title="Press and hold to confirm"
              className={cn(
                "relative isolate mt-auto h-11 w-full touch-none overflow-hidden rounded-full border border-danger-border bg-danger-bg px-6 text-sm font-bold text-cobalt-error shadow-depth-control transition-[border-color] duration-[var(--motion-fast)] outline-none select-none [-webkit-touch-callout:none] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-error disabled:pointer-events-none disabled:opacity-55",
                emailMatches && !isSelf && "border-cobalt-error",
              )}
              onPointerDown={(event) => {
                if (event.button !== undefined && event.button !== 0) return;
                event.preventDefault();
                startHold();
              }}
              onPointerUp={() => {
                if (!holdCompletedRef.current) stopHold(false);
              }}
              onPointerCancel={() => stopHold(false)}
              onPointerLeave={() => {
                if (holdStartRef.current !== null) stopHold(false);
              }}
              onContextMenu={(event) => event.preventDefault()}
              onClick={(event) => {
                // Keyboard activation (detail 0) bypasses the hold.
                if (event.detail === 0) void runDelete();
              }}
            >
              {/* Visible red fill sweep while holding — translucent,
                  never a solid red surface. */}
              <span
                aria-hidden
                className="absolute inset-0 -z-[var(--z-raised-lg)] origin-left bg-cobalt-error/45"
                style={{ transform: `scaleX(${holdProgress})` }}
              />
              {deleting ? "Deleting..." : isSelf ? "Cannot delete yourself" : "Press and hold to delete user"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
