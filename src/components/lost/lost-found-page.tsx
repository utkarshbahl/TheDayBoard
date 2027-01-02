"use client";

// Lost & Found (legacy lost-found.html + scripts/lost-found.js):
// approved listings with All/Lost/Found filter, share link and
// watch toggle per listing, resolved-watch notices, and the
// report-for-approval form (React Hook Form + Zod, legacy field
// limits and photo rules). Admin toggles: submissions / share /
// watch site settings, on unless stored "false". Every approved
// listing renders, exactly like legacy — no paging, no public
// count. A shared ?item= link highlights and scrolls to it.
import { zodResolver } from "@hookform/resolvers/zod";
import { Check, Expand, HelpCircle, Share2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { refreshStateText, StateLine } from "@/components/home/state-line";
import { ReportButton } from "@/components/lost/content-report";
import { PhotoCardMedia } from "@/components/lost/photo-card-media";
import { Annotate } from "@/components/ui/annotate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { MasonryGrid } from "@/components/ui/masonry";

const ImageCropDialog = dynamic(() => import("@/components/ui/image-crop").then((m) => m.ImageCropDialog), {
  ssr: false,
});
const FabricAnnotate = dynamic(
  () => import("@/components/lost/fabric-annotate").then((m) => m.FabricAnnotate),
  { ssr: false },
);
// Upload dropzone (react-dropzone) loads after first paint; the
// report form is below the listings.
const PhotoDropzone = dynamic(() => import("@/components/ui/photo-dropzone").then((m) => m.PhotoDropzone), {
  ssr: false,
});

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePhotoGallery } from "@/components/ui/photo-gallery";
import { formatIstNumericDate } from "@/lib/data/date-format";
import {
  LOST_FOUND_COPY,
  type LostFoundFilter,
  type LostFoundItem,
  type LostFoundReportValues,
  type LostFoundWatch,
  loadMatchDecisions,
  lostFoundReportSchema,
  lostFoundSubmitError,
  type MatchDecisions,
  matchKey,
  saveMatchDecisions,
  shareLostFoundItem,
  suggestedMatches,
  useAuthUserId,
  useDismissLostFoundWatch,
  useLostFoundItems,
  useLostFoundShareEnabled,
  useLostFoundSubmissionsEnabled,
  useLostFoundWatchEnabled,
  useLostFoundWatches,
  useSubmitLostFoundReport,
  useToggleLostFoundWatch,
} from "@/lib/data/lost";
import { cn } from "@/lib/utils";

const FILTERS: { id: LostFoundFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "lost", label: "Lost" },
  { id: "found", label: "Found" },
];

function postedLabel(createdAt: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "";
  // Legacy toLocaleDateString(), pinned to IST.
  return `Posted ${formatIstNumericDate(date)}`;
}

function ItemCard({
  item,
  isSharedTarget,
  shareEnabled,
  watchEnabled,
  userId,
  existingWatch,
  onEnlargePhoto,
}: {
  item: LostFoundItem;
  onEnlargePhoto?: () => void;
  isSharedTarget: boolean;
  shareEnabled: boolean;
  watchEnabled: boolean;
  userId: string | null;
  existingWatch: LostFoundWatch | undefined;
}) {
  const [shareLabel, setShareLabel] = useState<string>(LOST_FOUND_COPY.share.buttonLabel);
  const [watchFailed, setWatchFailed] = useState(false);
  const shareTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toggleWatch = useToggleLostFoundWatch();
  const watching = Boolean(existingWatch);

  useEffect(
    () => () => {
      if (shareTimer.current) clearTimeout(shareTimer.current);
    },
    [],
  );

  const onShare = async () => {
    const outcome = await shareLostFoundItem(item);
    if (outcome === "aborted") return;
    setShareLabel(
      outcome === "shared"
        ? LOST_FOUND_COPY.share.sharedLabel
        : outcome === "copied"
          ? LOST_FOUND_COPY.share.copiedLabel
          : LOST_FOUND_COPY.share.failedLabel,
    );
    if (shareTimer.current) clearTimeout(shareTimer.current);
    shareTimer.current = setTimeout(
      () => setShareLabel(LOST_FOUND_COPY.share.buttonLabel),
      LOST_FOUND_COPY.share.feedbackMs,
    );
  };

  const onWatch = () => {
    if (!userId) return;
    setWatchFailed(false);
    toggleWatch.mutate(
      { item, userId, existing: existingWatch },
      {
        onError: () => {
          setWatchFailed(true);
          setTimeout(() => setWatchFailed(false), LOST_FOUND_COPY.watch.feedbackMs);
        },
      },
    );
  };

  const isEmail = /^\S+@\S+\.\S+$/.test(item.contact);

  return (
    <Card
      className={cn(
        "glass flex h-full flex-col overflow-hidden",
        isSharedTarget && "outline-2 outline-offset-2 outline-cobalt-cta",
      )}
      data-lf-id={item.id}
    >
      <div className="flex aspect-video items-center justify-center bg-[image:var(--glass-fill)]">
        {item.photo_url ? (
          <span className="relative block h-full w-full">
            <PhotoCardMedia
              src={item.photo_url}
              alt={`photo of ${item.title}`}
              blurhash={item.photo_blurhash}
              onEnlarge={onEnlargePhoto}
            />
            <span className="pointer-events-none absolute right-3 bottom-3 grid size-11 place-items-center rounded-full border border-border bg-[image:var(--glass-fill)] text-cobalt-text">
              <Expand aria-hidden className="size-5" />
            </span>
          </span>
        ) : item.item_type === "lost" ? (
          <HelpCircle aria-hidden className="size-13 text-cobalt-muted" />
        ) : (
          <Check aria-hidden className="size-13 text-cobalt-muted" />
        )}
      </div>
      <CardContent className="flex flex-1 flex-col gap-1.5 px-[var(--corner-clearance)] py-[var(--pad-card-sm)]">
        <Badge
          variant="outline"
          className={
            item.item_type === "lost"
              ? "self-start px-[var(--badge-pad-x)] py-1 font-mono text-[length:var(--type-micro)] tracking-[length:var(--tracking-label)] text-cobalt-error uppercase"
              : "self-start px-[var(--badge-pad-x)] py-1 font-mono text-[length:var(--type-micro)] tracking-[length:var(--tracking-label)] text-cobalt-success uppercase"
          }
        >
          {LOST_FOUND_COPY.share.typeLabels[item.item_type]}
        </Badge>
        <h3 className="mt-1 text-[length:var(--type-card-lg)] font-extrabold tracking-tight">{item.title}</h3>
        <p className="text-[length:var(--type-small)] leading-[var(--leading-copy-lg)] font-medium whitespace-pre-wrap text-cobalt-muted">
          {item.description}
        </p>
        <div className="mt-2 grid gap-0.5 border-t border-border pt-3">
          <small className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
            Contact
          </small>
          {isEmail ? (
            <a
              href={`mailto:${item.contact}`}
              className="font-bold break-all text-cobalt-cta underline-offset-2 hover:underline"
            >
              {item.contact}
            </a>
          ) : (
            <span className="font-bold break-all">{item.contact}</span>
          )}
        </div>
        <time
          dateTime={item.created_at}
          className="mt-1 font-mono text-[length:var(--type-caption)] font-medium text-cobalt-muted"
        >
          {postedLabel(item.created_at)}
        </time>
        {/* Report is always available; share/watch follow Admin toggles. */}
        <div className="mt-auto flex flex-wrap items-center gap-x-4 pt-2">
          {shareEnabled ? (
            <button
              type="button"
              className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 border-0 bg-transparent px-0 py-2 share-text-btn outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta"
              onClick={() => void onShare()}
            >
              <Share2 aria-hidden className="size-4" />
              {shareLabel}
            </button>
          ) : null}
          <ReportButton
            kind="lost-found"
            targetId={item.id}
            targetLabel={`${LOST_FOUND_COPY.share.typeLabels[item.item_type]} listing “${item.title}”`}
            signedIn={Boolean(userId)}
          />
          {watchEnabled && userId ? (
            <button
              type="button"
              className={cn(
                "inline-flex min-h-11 cursor-pointer items-center border-0 bg-transparent px-0 py-2 share-text-btn outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta disabled:cursor-not-allowed disabled:opacity-55",
                watching && "text-cobalt-text",
              )}
              aria-pressed={watching}
              title={LOST_FOUND_COPY.watch.hint}
              disabled={toggleWatch.isPending}
              onClick={onWatch}
            >
              {watchFailed
                ? LOST_FOUND_COPY.watch.failedLabel
                : watching
                  ? LOST_FOUND_COPY.watch.watchingLabel
                  : LOST_FOUND_COPY.watch.buttonLabel}
            </button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

function ReportForm() {
  const submitReport = useSubmitLostFoundReport();
  const [status, setStatus] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [cropFile, setCropFile] = useState<File | null>(null);
  const {
    register,
    handleSubmit,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<LostFoundReportValues>({
    resolver: zodResolver(lostFoundReportSchema) as never,
    defaultValues: { item_type: "lost", title: "", description: "", contact: "", photo: null },
  });

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  // Choosing/dropping a photo opens the central cropper (16:9 card
  // frame); the preview below is exactly what gets uploaded.
  const onPhotoChange = (file: File | null) => {
    if (file) {
      setCropFile(file);
      return;
    }
    setValue("photo", null, { shouldValidate: true });
    setPreviewUrl((previous) => {
      if (previous.startsWith("blob:")) URL.revokeObjectURL(previous);
      return "";
    });
  };

  const onSubmit = async (values: LostFoundReportValues) => {
    setStatus("Submitting...");
    try {
      await submitReport.mutateAsync(values);
      reset();
      onPhotoChange(null);
      setStatus("Thanks! Your post is awaiting approval and will appear here once approved.");
    } catch (error) {
      setStatus(lostFoundSubmitError(error));
    }
  };

  const fieldError = (message: string | undefined) =>
    message ? (
      <p role="alert" className="text-sm font-semibold text-cobalt-error">
        {message}
      </p>
    ) : null;

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="grid gap-4" noValidate>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-[length:var(--type-small)] font-extrabold">What are you posting?</legend>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["lost", "Lost item"],
              ["found", "Found item"],
            ] as const
          ).map(([value, label]) => (
            <label
              key={value}
              className="flex min-h-[var(--control-height)] cursor-pointer items-center gap-2 rounded-full border border-border bg-[image:var(--glass-fill)] px-[var(--pill-pad-x)] text-xs font-extrabold text-cobalt-muted shadow-depth-inner has-checked:border-cobalt-cta has-checked:text-cobalt-text hover:bg-cobalt-cta hover:text-cobalt-cta-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-cobalt-cta"
            >
              <input type="radio" value={value} className="sr-only" {...register("item_type")} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-1.5">
        <Label htmlFor="lfTitle">Item name</Label>
        <Input
          id="lfTitle"
          maxLength={90}
          placeholder="e.g. Blue water bottle"
          aria-invalid={Boolean(errors.title)}
          {...register("title")}
        />
        {fieldError(errors.title?.message)}
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="lfDescription">Description</Label>
        <textarea
          id="lfDescription"
          maxLength={1200}
          rows={4}
          placeholder="Where and when was it lost or found? Add details that help identify it."
          aria-invalid={Boolean(errors.description)}
          className="w-full rounded-[var(--radius-inner)] border border-border bg-cobalt-inner px-5 py-3 text-sm font-medium text-cobalt-text shadow-depth-inner transition-[border-color,box-shadow] duration-[var(--motion-fast)] outline-none placeholder:text-cobalt-muted/70 focus-visible:border-cobalt-cta focus-visible:ring-[length:var(--dimension-dot)] focus-visible:ring-cobalt-cta/25 aria-[invalid=true]:border-cobalt-error max700:text-base"
          {...register("description")}
        />
        {fieldError(errors.description?.message)}
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="lfContact">Contact me</Label>
        <Input
          id="lfContact"
          maxLength={120}
          placeholder="Email, phone, or campus username"
          aria-invalid={Boolean(errors.contact)}
          {...register("contact")}
        />
        {fieldError(errors.contact?.message)}
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor="lfPhoto">Photo (optional)</Label>
        <PhotoDropzone
          id="lfPhoto"
          label="Drag & drop a photo, or choose a file"
          hint="One JPEG, PNG, or WebP photo, up to 2 MB. You frame it to the card shape next — the preview shows exactly what will be posted."
          invalid={Boolean(errors.photo)}
          onFile={onPhotoChange}
        />
        {previewUrl ? (
          <>
            {/* biome-ignore lint/performance/noImgElement: local cropped preview, not a remote asset */}
            <img
              src={previewUrl}
              alt="Selected upload preview"
              className="aspect-video w-full max-w-md rounded-[var(--radius-inner)] object-cover"
            />
            <FabricAnnotate
              imageUrl={previewUrl}
              onApply={(file, dataUrl) => {
                setValue("photo", file, { shouldValidate: true });
                setPreviewUrl(dataUrl);
              }}
            />
          </>
        ) : null}
        {fieldError(errors.photo?.message)}
      </div>

      <ImageCropDialog
        file={cropFile}
        title="Frame your photo"
        description="Drag to reposition, pinch or use zoom. This is exactly how it will appear on the listing card."
        aspect={16 / 9}
        exportWidth={1200}
        applyLabel="Use this photo"
        onClose={() => setCropFile(null)}
        onError={(message) => setStatus(message)}
        onApply={(image) => {
          setValue("photo", image.file, { shouldValidate: true });
          setPreviewUrl(image.dataUrl);
          setCropFile(null);
        }}
      />

      <Button type="submit" size="wide" disabled={isSubmitting} className="w-full">
        Send for approval
      </Button>
      <p role="status" aria-live="polite" className="min-h-5 text-sm font-semibold">
        {status}
      </p>
    </form>
  );
}

export function LostFoundPage() {
  const userId = useAuthUserId();
  const itemsQuery = useLostFoundItems();
  const watchesQuery = useLostFoundWatches(userId);
  const submissions = useLostFoundSubmissionsEnabled();
  const share = useLostFoundShareEnabled();
  const watch = useLostFoundWatchEnabled();
  const dismissWatch = useDismissLostFoundWatch(userId);

  const [filter, setFilter] = useState<LostFoundFilter>("all");
  const [matchDecisions, setMatchDecisions] = useState<MatchDecisions>({});
  const celebratedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setMatchDecisions(loadMatchDecisions());
  }, []);
  const [reportOpen, setReportOpen] = useState(false);
  const [sharedItemId, setSharedItemId] = useState<string | null>(null);
  const sharedShown = useRef(false);

  // Legacy reads ?item= from the URL directly (no sign-in prompt).
  useEffect(() => {
    setSharedItemId(new URLSearchParams(window.location.search).get(LOST_FOUND_COPY.share.queryParam));
  }, []);

  const submissionsEnabled = submissions.data !== false;
  const shareEnabled = share.data !== false;
  const watchEnabled = watch.data !== false;

  const items = useMemo(() => itemsQuery.data ?? [], [itemsQuery.data]);
  const filtered = useMemo(
    () => (filter === "all" ? items : items.filter((item) => item.item_type === filter)),
    [items, filter],
  );
  // PhotoSwipe gallery over every visible listing photo: tap one,
  // swipe/zoom through all of them.
  const galleryPhotos = useMemo(
    () =>
      filtered
        .filter((item) => item.photo_url)
        .map((item) => ({ src: item.photo_url as string, alt: `Photo of ${item.title}` })),
    [filtered],
  );
  const openGallery = usePhotoGallery(galleryPhotos);
  const photoIndexById = useMemo(() => {
    const map = new Map<string, number>();
    let index = 0;
    for (const item of filtered) {
      if (item.photo_url) map.set(item.id, index++);
    }
    return map;
  }, [filtered]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: retry once the shared listing is rendered
  useEffect(() => {
    if (!sharedItemId || sharedShown.current) return;
    const target = document.querySelector(`[data-lf-id="${CSS.escape(sharedItemId)}"]`);
    if (target) {
      sharedShown.current = true;
      target.scrollIntoView({ block: "center" });
    }
  }, [sharedItemId, filtered]);

  const watches = watchesQuery.data ?? [];
  const resolvedWatches = watchEnabled ? watches.filter((entry) => entry.resolved_at) : [];

  // Resolved celebration: one confetti burst per newly resolved
  // watched listing (never on repeat renders, never with reduced
  // motion). The notice itself stays until dismissed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: resolvedWatches is derived each render; the id list is the trigger and the ref guards repeats
  useEffect(() => {
    const fresh = resolvedWatches.filter((entry) => !celebratedRef.current.has(entry.id));
    if (!fresh.length) return;
    for (const entry of fresh) celebratedRef.current.add(entry.id);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const styles = getComputedStyle(document.documentElement);
    const colors = ["--cobalt-cta", "--cobalt-badge", "--cobalt-success"]
      .map((token) => styles.getPropertyValue(token).trim())
      .filter(Boolean);
    void import("canvas-confetti").then(({ default: confetti }) =>
      confetti({
        particleCount: 70,
        spread: 80,
        startVelocity: 36,
        origin: { y: 0.35 },
        colors: colors.length ? colors : undefined,
        disableForReducedMotion: true,
        zIndex: 90,
      }),
    );
  }, [resolvedWatches.map((entry) => entry.id).join(",")]);

  const pendingMatches = useMemo(
    () => suggestedMatches(items).filter((match) => !matchDecisions[matchKey(match)]),
    [items, matchDecisions],
  );
  const confirmedMatches = useMemo(
    () => suggestedMatches(items).filter((match) => matchDecisions[matchKey(match)] === "confirmed"),
    [items, matchDecisions],
  );
  const decideMatch = (key: string, decision: "confirmed" | "dismissed") => {
    setMatchDecisions((previous) => {
      const next = { ...previous, [key]: decision };
      saveMatchDecisions(next);
      return next;
    });
  };
  const watchByItemId = new Map(
    watches
      .filter((entry) => !entry.resolved_at && entry.item_id)
      .map((entry) => [entry.item_id as string, entry]),
  );

  const openReport = () => {
    setReportOpen(true);
    requestAnimationFrame(() => document.getElementById("lfTitle")?.focus());
  };

  return (
    <section className="wrap flex flex-col gap-[var(--section-gap)] page-shell">
      <header>
        <p className="kicker">Campus community</p>
        <h1 className="mt-1 text-[length:var(--page-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
          Lost &amp; <Annotate>Found</Annotate>
        </h1>
        <p className="mt-1 text-[length:var(--type-body)] font-medium text-cobalt-muted">
          Browse approved posts or report an item. New posts appear after approval.
        </p>
        <StateLine
          text={
            itemsQuery.isError && itemsQuery.data
              ? "Showing the last loaded listings; live updates could not be loaded."
              : null
          }
          onRetry={itemsQuery.isError ? () => void itemsQuery.refetch() : undefined}
        />
      </header>

      <section aria-labelledby="lfListingsTitle" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="kicker">Approved posts</p>
            <h2
              id="lfListingsTitle"
              className="text-[length:var(--type-section)] font-extrabold tracking-tight"
            >
              Campus listings
            </h2>
          </div>
          <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
            <legend className="sr-only">Listing filter</legend>
            {FILTERS.map((option) => (
              <Button
                key={option.id}
                type="button"
                variant={filter === option.id ? "primary" : "secondary"}
                size="compact"
                className={
                  filter === option.id
                    ? "pill-active px-[var(--pill-pad-x)] text-xs"
                    : "px-[var(--pill-pad-x)] text-xs text-cobalt-text"
                }
                aria-pressed={filter === option.id}
                onClick={() => setFilter(option.id)}
              >
                {option.label}
              </Button>
            ))}
          </fieldset>
        </div>

        {resolvedWatches.length > 0 ? (
          <div className="flex flex-col gap-2" aria-live="polite">
            {resolvedWatches.map((entry) => (
              <Card key={entry.id} className="glass">
                <CardContent className="flex flex-wrap items-center gap-3 p-4">
                  <p className="min-w-0 flex-1 text-sm font-medium">
                    <span aria-hidden>🎉</span> <strong>{LOST_FOUND_COPY.watch.resolvedTitle}:</strong>{" "}
                    {LOST_FOUND_COPY.watch.resolvedText.replace("{title}", entry.item_title)}
                  </p>
                  <button
                    type="button"
                    className="inline-flex min-h-11 shrink-0 cursor-pointer items-center border-0 bg-transparent px-0 py-2 share-text-btn outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-cta disabled:cursor-not-allowed disabled:opacity-55"
                    disabled={dismissWatch.isPending}
                    onClick={() => dismissWatch.mutate(entry.id)}
                  >
                    {LOST_FOUND_COPY.watch.dismissLabel}
                  </button>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : null}

        {pendingMatches.length > 0 || confirmedMatches.length > 0 ? (
          <div className="flex flex-col gap-2">
            {confirmedMatches.map((match) => (
              <Card key={matchKey(match)} className="glass">
                <CardContent className="flex flex-wrap items-center gap-3 p-4">
                  <p className="min-w-0 flex-1 text-sm font-medium">
                    <span aria-hidden>🎉</span> <strong>Match confirmed:</strong> “{match.lost.title}” and “
                    {match.found.title}” — contact {match.found.contact} to arrange the handover.
                  </p>
                </CardContent>
              </Card>
            ))}
            {pendingMatches.map((match) => (
              <Card key={matchKey(match)} className="glass">
                <CardContent className="flex flex-col gap-3 p-4">
                  <p className="text-sm font-medium">
                    <strong>Possible match:</strong> lost “{match.lost.title}” and found “{match.found.title}”
                    share {match.shared.join(", ")}. Is this the same item?
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="compact"
                      className="flex-1 compact:flex-none"
                      onClick={() => decideMatch(matchKey(match), "confirmed")}
                    >
                      Yes, that&apos;s a match
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="compact"
                      className="flex-1 compact:flex-none"
                      onClick={() => decideMatch(matchKey(match), "dismissed")}
                    >
                      Not the same item
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : null}

        {!itemsQuery.data ? (
          <Card className="glass">
            <CardContent className="">
              <p className="text-[length:var(--type-body)] font-medium text-cobalt-muted">
                {itemsQuery.isError
                  ? "Listings are temporarily unavailable. Please try again later."
                  : "Loading listings…"}
              </p>
              <StateLine
                text={refreshStateText(false, itemsQuery.isError)}
                onRetry={itemsQuery.isError ? () => void itemsQuery.refetch() : undefined}
              />
            </CardContent>
          </Card>
        ) : filtered.length === 0 ? (
          <Card className="glass">
            <CardContent className="flex flex-col items-start gap-3">
              <p className="text-[length:var(--type-body)] font-medium text-cobalt-muted">
                {items.length
                  ? "No listings in this category."
                  : "No approved listings yet. Be the first to post."}
              </p>
              {submissionsEnabled ? (
                <Button type="button" onClick={openReport}>
                  Report an item
                </Button>
              ) : null}
            </CardContent>
          </Card>
        ) : (
          <MasonryGrid ariaLabel="Campus listings">
            {filtered.map((item) => (
              <ItemCard
                key={item.id}
                item={item}
                onEnlargePhoto={
                  item.photo_url ? () => openGallery(photoIndexById.get(item.id) ?? 0) : undefined
                }
                isSharedTarget={item.id === sharedItemId}
                shareEnabled={shareEnabled}
                watchEnabled={watchEnabled}
                userId={userId}
                existingWatch={watchByItemId.get(item.id)}
              />
            ))}
          </MasonryGrid>
        )}
      </section>

      <section aria-label="Report an item" className="flex flex-col gap-3">
        <Card className="glass">
          <CardContent className="flex flex-col gap-3 px-5 py-4.5 compact:flex-row compact:items-center compact:justify-between">
            <div>
              <p className="kicker">Have an item to report?</p>
              <p className="mt-1 text-[length:var(--type-body)] font-medium">
                Share a lost or found item with the campus.
              </p>
            </div>
            {submissionsEnabled ? (
              <Button
                type="button"
                aria-expanded={reportOpen}
                aria-controls="lfReportPanel"
                className="w-full shrink-0 compact:w-auto"
                onClick={() => (reportOpen ? setReportOpen(false) : openReport())}
              >
                {reportOpen ? "Close form" : "Report an item"}
              </Button>
            ) : (
              <p role="status" className="text-sm font-semibold text-cobalt-muted">
                Submissions are currently closed.
              </p>
            )}
          </CardContent>
        </Card>

        {submissionsEnabled && reportOpen ? (
          <Card className="glass" id="lfReportPanel">
            <CardContent className="flex flex-col gap-4">
              <h2 className="text-[length:var(--type-section)] font-extrabold tracking-tight">
                Submit an item
              </h2>
              <ReportForm />
            </CardContent>
          </Card>
        ) : null}
      </section>
    </section>
  );
}
