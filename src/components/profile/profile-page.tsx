"use client";

// Profile (legacy profile.html + scripts/profile.js): identity card
// with live previews, photo upload/crop or initials or Google photo,
// display name, auto-assigned @username (shown, never prompted for),
// batch/branch, Codeforces handle, customisation and sign-out.
// No public counts, no profile status, no personal wallpaper.
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, ImagePlus, LogOut } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  getInitials,
  identityLabel,
  isSafeAvatarUrl,
  PROFILE_LIMITS,
  type ProfileFormValues,
  profileFormSchema,
} from "@/lib/data/profile";
import { useMyProfile, useSaveProfile, useSignOut } from "@/lib/data/profile-hooks";
import { BRANCHES, getBatchYears } from "@/lib/supabase/profile";
import { cn } from "@/lib/utils";
import { AvatarEditor, type CroppedAvatar } from "./avatar-editor";
import { CustomisationCard } from "./customisation-card";

function Avatar({
  avatarUrl,
  initials,
  className,
  textClassName,
}: {
  avatarUrl: string;
  initials: string;
  className?: string;
  textClassName?: string;
}) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center overflow-hidden rounded-full border border-border bg-cobalt-badge font-extrabold text-cobalt-badge-ink shadow-depth-inner",
        className,
      )}
    >
      {isSafeAvatarUrl(avatarUrl) ? (
        // Avatar URLs are user/Google/storage supplied; next/image
        // remote patterns cannot cover them, legacy used a plain img.
        // biome-ignore lint/performance/noImgElement: user/Google/storage avatar URLs cannot be covered by next/image remote patterns
        <img src={avatarUrl} alt="" className="size-full object-cover" loading="lazy" decoding="async" />
      ) : (
        <span aria-hidden className={textClassName}>
          {initials}
        </span>
      )}
    </span>
  );
}

function cleanDraft(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

function formValues(profile: {
  displayName: string;
  batchYear: number | null;
  branch: string | null;
  codeforcesHandle: string;
}): ProfileFormValues {
  return {
    displayName: profile.displayName,
    batchYear: profile.batchYear ? String(profile.batchYear) : "",
    branch: profile.branch ?? "",
    codeforces: profile.codeforcesHandle,
  };
}

function SignedOutRedirect() {
  useEffect(() => {
    window.location.replace("/signin?next=/profile");
  }, []);
  return null;
}

export function ProfilePage() {
  const router = useRouter();
  const profileQuery = useMyProfile();
  const saveProfile = useSaveProfile();
  const signOut = useSignOut();
  const profile = profileQuery.data ?? null;

  const [avatarUrl, setAvatarUrl] = useState("");
  const [pendingAvatar, setPendingAvatar] = useState<CroppedAvatar | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ tone: "success" | "error" | "neutral"; text: string }>({
    tone: "neutral",
    text: "",
  });
  const [backHref, setBackHref] = useState("/");
  const [kicker, setKicker] = useState("PROFILE STUDIO");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const syncedForRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);

  const {
    control,
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(profileFormSchema) as never,
    defaultValues: { displayName: "", batchYear: "", branch: "", codeforces: "" },
  });
  const draftName = watch("displayName") ?? "";
  const draftBatchYear = watch("batchYear") ?? "";
  const draftBranch = watch("branch") ?? "";
  const draftCodeforces = watch("codeforces") ?? "";
  const avatarDirty = Boolean(pendingAvatar) || (profile !== null && avatarUrl !== profile.avatarUrl);
  const dirty =
    profile !== null &&
    syncedForRef.current === profile.userId &&
    (cleanDraft(draftName) !== profile.displayName ||
      draftBatchYear !== (profile.batchYear ? String(profile.batchYear) : "") ||
      draftBranch !== (profile.branch ?? "") ||
      draftCodeforces !== profile.codeforcesHandle ||
      avatarDirty);
  dirtyRef.current = dirty;

  // Legacy ?return= / ?setup=1 handling, same-origin paths only.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("return");
    // biome-ignore lint/suspicious/noControlCharactersInRegex: legacy return-path guard rejects control characters
    if (requested && !/[\\\u0000-\u001f]/.test(requested)) {
      try {
        const parsed = new URL(requested, window.location.origin);
        const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
        if (parsed.origin === window.location.origin && !/^\/profile(?:\.html)?(?:$|\?)/i.test(path)) {
          setBackHref(path);
        }
      } catch {
        // Keep the home link.
      }
    }
    if (params.get("setup") === "1") setKicker("COMPLETE YOUR PROFILE");
  }, []);

  // Sync the form when the profile first loads (or the account
  // changes). Refresh-in-place: a background refetch never overwrites
  // unsaved edits.
  useEffect(() => {
    if (!profile) return;
    if (syncedForRef.current === profile.userId && dirtyRef.current) return;
    syncedForRef.current = profile.userId;
    reset(formValues(profile));
    setAvatarUrl(profile.avatarUrl);
    setPendingAvatar(null);
  }, [profile, reset]);

  const openCrop = useCallback((file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif|heic|heif)$/i.test(file.type)) {
      setSaveMessage({ tone: "error", text: "Please choose a PNG, JPG, WEBP, or GIF image." });
      return;
    }
    if (file.size > PROFILE_LIMITS.maxUploadBytes) {
      setSaveMessage({ tone: "error", text: "Image must be 5 MB or smaller." });
      return;
    }
    setCropFile(file);
  }, []);

  const closeCrop = useCallback(() => {
    setCropFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  const cropError = useCallback((message: string) => {
    setSaveMessage({ tone: "error", text: message });
  }, []);

  async function onSubmit(values: ProfileFormValues) {
    if (!profile) return;
    setSaveMessage({ tone: "neutral", text: "" });
    try {
      const saved = await saveProfile.mutateAsync({
        profile,
        values,
        avatarUrl,
        pendingAvatar,
      });
      syncedForRef.current = saved.userId;
      reset(formValues(saved));
      setAvatarUrl(saved.avatarUrl);
      setPendingAvatar(null);
      setSaveMessage({ tone: "success", text: "Profile saved!" });
    } catch (error) {
      setSaveMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "Profile could not be saved. Try again.",
      });
    }
  }

  async function onSignOut() {
    setSaveMessage({ tone: "neutral", text: "" });
    try {
      await signOut.mutateAsync();
      router.replace("/signin");
    } catch (error) {
      setSaveMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "Sign out failed.",
      });
    }
  }

  const cleanName = draftName.replace(/\s+/g, " ").trim();
  const initials = getInitials(cleanName, profile?.username ?? null, profile?.email ?? "");

  return (
    <section className="wrap flex w-full flex-col gap-5 py-6 sm:py-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[11px] font-extrabold tracking-[1.4px] text-cobalt-muted">{kicker}</p>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Personalize your profile</h1>
          <p className="mt-1 text-sm font-medium text-cobalt-muted">
            Set your profile photo, display name, and batch and branch for TheDayBoard.
          </p>
        </div>
        <Button asChild variant="secondary" className="shrink-0">
          <Link href={backHref}>
            <ArrowLeft aria-hidden />
            {backHref === "/" ? "Back to home" : "Continue"}
          </Link>
        </Button>
      </header>

      {profileQuery.isPending ? (
        <Card className="glass">
          <CardContent className="py-8 text-sm font-bold text-cobalt-muted">
            Loading your profile…
          </CardContent>
        </Card>
      ) : profileQuery.isError && !profile ? (
        <Card className="glass">
          <CardContent className="grid gap-4 py-8">
            <p role="alert" className="text-sm font-bold text-destructive">
              Could not load your profile. Try again.
            </p>
            <Button type="button" onClick={() => void profileQuery.refetch()} className="w-full">
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : !profile ? (
        // Signed-out /profile goes to the current sign-in page (the old
        // Create-your-profile fallback was deleted 2026-12-29).
        <SignedOutRedirect />
      ) : (
        <>
          {profileQuery.isError ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-inner)] border border-danger-border bg-danger-bg px-4 py-3">
              <p role="alert" className="text-sm font-bold text-cobalt-error">
                Could not refresh your profile. Showing the last loaded version.
              </p>
              <Button type="button" variant="secondary" size="sm" onClick={() => void profileQuery.refetch()}>
                Try again
              </Button>
            </div>
          ) : null}

          <form
            onSubmit={handleSubmit(onSubmit)}
            noValidate
            className="grid items-start gap-5 lg:grid-cols-[360px_minmax(0,1fr)]"
          >
            <div className="grid gap-5">
              <Card className="glass">
                <CardContent className="grid gap-5 pt-6">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] font-extrabold tracking-[1.4px] text-cobalt-muted">
                      DAYBOARD PROFILE
                    </span>
                    <Badge variant={dirty ? "alert" : "secondary"}>
                      {dirty ? "Unsaved changes" : "Saved"}
                    </Badge>
                  </div>

                  <div className="flex min-w-0 items-center gap-4">
                    <Avatar
                      avatarUrl={avatarUrl}
                      initials={initials}
                      className="size-20"
                      textClassName="text-2xl"
                    />
                    <div className="min-w-0">
                      <h2 className="truncate text-xl font-extrabold tracking-tight">
                        {cleanName || "Your Name"}
                      </h2>
                      <p className="truncate text-sm font-bold text-cobalt-muted">
                        {profile.username ? identityLabel(profile) : "@username"}
                      </p>
                      {draftBatchYear || draftBranch ? (
                        <p className="mt-1 text-[13px] font-medium text-cobalt-muted">
                          {[draftBatchYear ? `${draftBatchYear} batch` : "", draftBranch]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                    <div className="rounded-[var(--radius-inner)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner">
                      <p className="text-[10px] font-extrabold tracking-[1.2px] text-cobalt-muted">
                        HOME GREETING
                      </p>
                      <p className="mt-1 truncate text-sm font-medium">
                        Hi, <strong>{cleanName || profile.username || "there"}</strong>.
                      </p>
                    </div>
                    <div className="rounded-[var(--radius-inner)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner">
                      <p className="text-[10px] font-extrabold tracking-[1.2px] text-cobalt-muted">
                        NAVBAR BADGE
                      </p>
                      <span className="mt-1 inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-card py-1 pr-3 pl-1 text-[13px] font-bold">
                        <Avatar
                          avatarUrl={avatarUrl}
                          initials={initials}
                          className="size-6"
                          textClassName="text-[10px]"
                        />
                        <span className="truncate">{identityLabel(profile)}</span>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                    <span className="min-w-0 truncate text-sm font-medium text-cobalt-muted">
                      {profile.email || "Signed in"}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => void onSignOut()}
                      disabled={signOut.isPending}
                    >
                      <LogOut aria-hidden />
                      {signOut.isPending ? "Signing out…" : "Sign out"}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card className="glass">
                <CardHeader>
                  <div className="flex items-center justify-between gap-3">
                    <CardTitle>Coding profiles</CardTitle>
                    <span className="text-[13px] font-bold text-cobalt-muted">Optional</span>
                  </div>
                </CardHeader>
                <CardContent className="grid gap-3">
                  <p className="text-[13px] font-medium text-cobalt-muted">
                    Enter a handle or paste a public profile link. Saved handles appear on the campus
                    leaderboard.
                  </p>
                  <div className="grid gap-1.5">
                    <Label htmlFor="profile-codeforces">Codeforces handle or profile link</Label>
                    <Input
                      id="profile-codeforces"
                      type="text"
                      maxLength={160}
                      autoComplete="url"
                      autoCapitalize="off"
                      spellCheck={false}
                      placeholder="codeforces.com/profile/tourist"
                      aria-invalid={Boolean(errors.codeforces)}
                      {...register("codeforces")}
                    />
                    {errors.codeforces ? (
                      <p role="alert" className="text-sm font-medium text-destructive">
                        {errors.codeforces.message}
                      </p>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            </div>

            <Card className="glass">
              <CardContent className="grid gap-7 pt-6">
                <section aria-labelledby="profile-photo-title" className="grid gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 id="profile-photo-title" className="text-lg font-extrabold tracking-tight">
                      Profile photo
                    </h2>
                    <span className="text-[13px] font-bold text-cobalt-muted">
                      {profile.avatarUploadsEnabled
                        ? "Square crop · PNG, JPG, WEBP"
                        : "Custom uploads disabled by admin · Use your Google photo or initials"}
                    </span>
                  </div>

                  {profile.avatarUploadsEnabled ? (
                    <button
                      type="button"
                      aria-label="Upload or drop a profile photo"
                      onClick={() => fileInputRef.current?.click()}
                      onDragOver={(event) => {
                        event.preventDefault();
                        setDragOver(true);
                      }}
                      onDragLeave={() => setDragOver(false)}
                      onDrop={(event) => {
                        event.preventDefault();
                        setDragOver(false);
                        openCrop(event.dataTransfer.files?.[0]);
                      }}
                      className={cn(
                        "flex w-full flex-wrap items-center gap-4 text-left rounded-[var(--radius-inner)] border border-dashed border-border bg-cobalt-inner px-4 py-4 shadow-depth-inner outline-none transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-cobalt-cta",
                        dragOver && "border-cobalt-cta bg-cobalt-inner-hover",
                      )}
                    >
                      <Avatar
                        avatarUrl={avatarUrl}
                        initials={initials}
                        className="size-16"
                        textClassName="text-xl"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 text-sm font-extrabold">
                          <ImagePlus aria-hidden className="size-4 shrink-0 text-cobalt-cta" />
                          Upload a photo
                        </span>
                        <span className="mt-0.5 block text-[13px] font-medium text-cobalt-muted">
                          Drag &amp; drop an image here, or choose a file to crop and frame.
                        </span>
                      </span>
                      <span className="inline-flex h-11 shrink-0 items-center rounded-full bg-cobalt-cta px-6 text-sm font-bold text-cobalt-cta-ink shadow-depth-control">
                        Choose file
                      </span>
                    </button>
                  ) : null}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif"
                    hidden
                    onChange={(event) => openCrop(event.target.files?.[0])}
                  />

                  <div className="flex flex-wrap gap-2">
                    {profile.googleAvatarUrl ? (
                      <Button
                        type="button"
                        variant="secondary"
                        className="min-w-0 flex-1"
                        onClick={() => {
                          setAvatarUrl(profile.googleAvatarUrl);
                          setPendingAvatar(null);
                        }}
                      >
                        Use Google photo
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-w-0 flex-1"
                      onClick={() => {
                        setAvatarUrl("");
                        setPendingAvatar(null);
                      }}
                    >
                      Use initials only
                    </Button>
                  </div>
                </section>

                <section aria-labelledby="profile-identity-title" className="grid gap-4">
                  <h2 id="profile-identity-title" className="text-lg font-extrabold tracking-tight">
                    Name &amp; unique username
                  </h2>

                  <div className="grid gap-1.5">
                    <div className="flex items-center justify-between gap-3">
                      <Label htmlFor="profile-display-name">Display name</Label>
                      <span aria-hidden className="text-xs font-bold text-cobalt-muted">
                        {draftName.length} / {PROFILE_LIMITS.displayNameMax}
                      </span>
                    </div>
                    <Input
                      id="profile-display-name"
                      type="text"
                      maxLength={PROFILE_LIMITS.displayNameMax}
                      autoComplete="name"
                      placeholder="e.g. Arjun Sharma"
                      aria-invalid={Boolean(errors.displayName)}
                      {...register("displayName")}
                    />
                    {errors.displayName ? (
                      <p role="alert" className="text-sm font-medium text-destructive">
                        {errors.displayName.message}
                      </p>
                    ) : (
                      <p className="text-[13px] font-medium text-cobalt-muted">
                        Shown in your DayBoard greeting.
                      </p>
                    )}
                  </div>

                  <div className="grid gap-1.5">
                    <Label htmlFor="profile-username">Unique username</Label>
                    <Input
                      id="profile-username"
                      type="text"
                      readOnly
                      value={profile.username ? identityLabel(profile) : "@username"}
                      aria-describedby="profile-username-note"
                    />
                    <p id="profile-username-note" className="text-[13px] font-medium text-cobalt-muted">
                      Your @username is assigned automatically. It is the single label shown for you across
                      TheDayBoard.
                    </p>
                  </div>
                </section>

                <section aria-labelledby="profile-batch-title" className="grid gap-4">
                  <h2 id="profile-batch-title" className="text-lg font-extrabold tracking-tight">
                    Year &amp; branch
                  </h2>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="grid gap-1.5">
                      <Label htmlFor="profile-batch">Which year batch are you?</Label>
                      <Controller
                        control={control}
                        name="batchYear"
                        render={({ field }) => (
                          <Select value={field.value} onValueChange={field.onChange}>
                            <SelectTrigger
                              id="profile-batch"
                              className="w-full"
                              aria-invalid={Boolean(errors.batchYear)}
                            >
                              <SelectValue placeholder="Select batch" />
                            </SelectTrigger>
                            <SelectContent>
                              {getBatchYears().map((year) => (
                                <SelectItem key={year} value={String(year)}>
                                  {year} batch
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      />
                      {errors.batchYear ? (
                        <p role="alert" className="text-sm font-medium text-destructive">
                          {errors.batchYear.message}
                        </p>
                      ) : null}
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="profile-branch">Which branch are you?</Label>
                      <Controller
                        control={control}
                        name="branch"
                        render={({ field }) => (
                          <Select value={field.value} onValueChange={field.onChange}>
                            <SelectTrigger
                              id="profile-branch"
                              className="w-full"
                              aria-invalid={Boolean(errors.branch)}
                            >
                              <SelectValue placeholder="Select branch" />
                            </SelectTrigger>
                            <SelectContent>
                              {BRANCHES.map((branch) => (
                                <SelectItem key={branch} value={branch}>
                                  {branch}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      />
                      {errors.branch ? (
                        <p role="alert" className="text-sm font-medium text-destructive">
                          {errors.branch.message}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </section>

                <div className="grid gap-2">
                  <Button
                    type="submit"
                    size="lg"
                    disabled={isSubmitting || saveProfile.isPending}
                    className="w-full"
                  >
                    {isSubmitting || saveProfile.isPending ? "Saving…" : "Save profile"}
                  </Button>
                  <p
                    role="status"
                    aria-live="polite"
                    className={cn(
                      "min-h-[18px] text-center text-sm font-bold",
                      saveMessage.tone === "error" && "text-destructive",
                      saveMessage.tone === "success" && "text-cobalt-cta",
                      saveMessage.tone === "neutral" && "text-cobalt-muted",
                    )}
                  >
                    {saveMessage.text}
                  </p>
                </div>
              </CardContent>
            </Card>
          </form>
        </>
      )}

      {profile ? <CustomisationCard /> : null}

      <AvatarEditor
        file={cropFile}
        onClose={closeCrop}
        onError={cropError}
        onApply={(avatar) => {
          setAvatarUrl(avatar.dataUrl);
          setPendingAvatar(avatar);
          closeCrop();
          setSaveMessage({ tone: "neutral", text: "Photo ready — click Save profile to apply." });
        }}
      />
    </section>
  );
}
