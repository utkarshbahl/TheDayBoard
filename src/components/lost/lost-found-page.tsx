"use client";

// Lost & Found (legacy lost-found.html + scripts/lost-found.js):
// approved listings with All/Lost/Found filter, share link and
// watch toggle per listing, resolved-watch notices, and the
// report-for-approval form (React Hook Form + Zod, legacy field
// limits and photo rules). Admin toggles: submissions / share /
// watch site settings, on unless stored "false". Listings load
// every approved row; load-more below is display paging with the
// filtered total, so nothing is capped. A shared ?item= link
// expands the list to that listing, highlights and scrolls to it.
import { zodResolver } from "@hookform/resolvers/zod";
import { Check, HelpCircle, Share2 } from "lucide-react";
import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { refreshStateText, StateLine } from "@/components/home/state-line";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  LOST_FOUND_COPY,
  type LostFoundFilter,
  type LostFoundItem,
  type LostFoundReportValues,
  type LostFoundWatch,
  lostFoundReportSchema,
  lostFoundSubmitError,
  shareLostFoundItem,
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

const PAGE_SIZE = 24;
const FILTERS: { id: LostFoundFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "lost", label: "Lost" },
  { id: "found", label: "Found" },
];

function postedLabel(createdAt: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return "";
  return `Posted ${new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(date)}`;
}

function ItemCard({
  item,
  isSharedTarget,
  shareEnabled,
  watchEnabled,
  userId,
  existingWatch,
}: {
  item: LostFoundItem;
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
      className={cn("glass overflow-hidden", isSharedTarget && "border-cobalt-cta/70")}
      data-lf-id={item.id}
    >
      <div className="flex h-44 items-center justify-center bg-cobalt-inner">
        {item.photo_url ? (
          <Image
            src={item.photo_url}
            alt={item.title}
            width={800}
            height={600}
            unoptimized
            className="h-full w-full object-cover"
          />
        ) : item.item_type === "lost" ? (
          <HelpCircle aria-hidden className="size-10 text-cobalt-muted" />
        ) : (
          <Check aria-hidden className="size-10 text-cobalt-muted" />
        )}
      </div>
      <CardContent className="flex flex-col gap-2 p-5">
        <Badge variant={item.item_type === "lost" ? "alert" : "default"} className="self-start">
          {LOST_FOUND_COPY.share.typeLabels[item.item_type]}
        </Badge>
        <h3 className="text-lg font-extrabold tracking-tight">{item.title}</h3>
        <p className="text-[15px] leading-relaxed font-medium text-cobalt-muted">{item.description}</p>
        <div className="grid gap-0.5">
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
        <time dateTime={item.created_at} className="text-sm font-medium text-cobalt-muted">
          {postedLabel(item.created_at)}
        </time>
        {shareEnabled || (watchEnabled && userId) ? (
          <div className="mt-1 flex flex-wrap gap-2">
            {shareEnabled ? (
              <Button type="button" variant="secondary" size="sm" onClick={() => void onShare()}>
                <Share2 aria-hidden />
                {shareLabel}
              </Button>
            ) : null}
            {watchEnabled && userId ? (
              <Button
                type="button"
                variant={watching ? "primary" : "secondary"}
                size="sm"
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
              </Button>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ReportForm() {
  const submitReport = useSubmitLostFoundReport();
  const [status, setStatus] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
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

  const onPhotoChange = (file: File | null) => {
    setValue("photo", file, { shouldValidate: true });
    setPreviewUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return file ? URL.createObjectURL(file) : "";
    });
  };

  const onSubmit = async (values: LostFoundReportValues) => {
    setStatus("Submitting...");
    try {
      await submitReport.mutateAsync(values);
      reset();
      onPhotoChange(null);
      setStatus("Thanks! Your post is awaiting admin approval and will appear here once approved.");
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
        <legend className="mb-1 text-[13px] font-extrabold">What are you posting?</legend>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["lost", "Lost item"],
              ["found", "Found item"],
            ] as const
          ).map(([value, label]) => (
            <label
              key={value}
              className="flex h-11 cursor-pointer items-center gap-2 rounded-full border border-border bg-cobalt-inner px-5 text-sm font-bold shadow-depth-inner has-checked:border-cobalt-cta has-checked:bg-cobalt-badge has-checked:text-cobalt-badge-ink"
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
          className="w-full rounded-[var(--radius-inner)] border border-border bg-cobalt-inner px-5 py-3 text-sm font-medium text-cobalt-text shadow-depth-inner transition-[border-color,box-shadow] duration-150 outline-none placeholder:text-cobalt-muted/70 focus-visible:border-cobalt-cta focus-visible:ring-[3px] focus-visible:ring-cobalt-cta/25 aria-[invalid=true]:border-cobalt-error max-[700px]:text-base"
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
        <Input
          id="lfPhoto"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-invalid={Boolean(errors.photo)}
          className="file:mr-3 file:font-bold"
          onChange={(event) => onPhotoChange(event.target.files?.[0] ?? null)}
        />
        <small className="text-sm font-medium text-cobalt-muted">
          One JPEG, PNG, or WebP photo, up to 2 MB.
        </small>
        {previewUrl ? (
          // Local object-URL preview of the chosen file (legacy behaviour).
          // biome-ignore lint/performance/noImgElement: blob preview, not a remote asset
          <img
            src={previewUrl}
            alt="Selected upload preview"
            className="max-h-56 w-full rounded-[var(--radius-inner)] object-cover"
            onError={() => {
              onPhotoChange(null);
              setStatus("That photo could not be previewed. Choose a JPEG, PNG, or WebP photo.");
            }}
          />
        ) : null}
        {fieldError(errors.photo?.message)}
      </div>

      <Button type="submit" disabled={isSubmitting} className="w-full">
        {isSubmitting ? "Submitting..." : "Send for approval"}
      </Button>
      <p role="status" aria-live="polite" className="min-h-[20px] text-sm font-semibold">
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
  const [reportOpen, setReportOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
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

  // A shared link must reach its listing even past the first page.
  useEffect(() => {
    if (!sharedItemId) return;
    const index = filtered.findIndex((item) => item.id === sharedItemId);
    if (index >= 0) setVisibleCount((count) => Math.max(count, index + 1));
  }, [sharedItemId, filtered]);

  const shown = filtered.slice(0, visibleCount);

  // biome-ignore lint/correctness/useExhaustiveDependencies: retry once the shared listing is rendered
  useEffect(() => {
    if (!sharedItemId || sharedShown.current) return;
    const target = document.querySelector(`[data-lf-id="${CSS.escape(sharedItemId)}"]`);
    if (target) {
      sharedShown.current = true;
      target.scrollIntoView({ block: "center" });
    }
  }, [sharedItemId, shown]);

  const watches = watchesQuery.data ?? [];
  const resolvedWatches = watchEnabled ? watches.filter((entry) => entry.resolved_at) : [];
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
    <section className="wrap flex w-full flex-col gap-5 py-6 sm:py-8">
      <header>
        <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">Campus community</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight sm:text-4xl">Lost &amp; Found</h1>
        <p className="mt-1 text-[15px] font-medium text-cobalt-muted">
          Browse approved posts or report an item. New posts appear after admin approval.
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

      {resolvedWatches.length > 0 ? (
        <div className="flex flex-col gap-2" aria-live="polite">
          {resolvedWatches.map((entry) => (
            <Card key={entry.id} className="glass">
              <CardContent className="flex flex-wrap items-center gap-3 p-4">
                <p className="min-w-0 flex-1 text-sm font-medium">
                  <strong>{LOST_FOUND_COPY.watch.resolvedTitle}:</strong>{" "}
                  {LOST_FOUND_COPY.watch.resolvedText.replace("{title}", entry.item_title)}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={dismissWatch.isPending}
                  onClick={() => dismissWatch.mutate(entry.id)}
                >
                  {LOST_FOUND_COPY.watch.dismissLabel}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}

      <section aria-labelledby="lfListingsTitle" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
              Approved posts
            </p>
            <h2 id="lfListingsTitle" className="text-xl font-extrabold tracking-tight">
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
                aria-pressed={filter === option.id}
                onClick={() => {
                  setFilter(option.id);
                  setVisibleCount(PAGE_SIZE);
                }}
              >
                {option.label}
              </Button>
            ))}
          </fieldset>
        </div>

        {!itemsQuery.data ? (
          <Card className="glass">
            <CardContent className="p-6">
              <p className="text-[15px] font-medium text-cobalt-muted">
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
            <CardContent className="flex flex-col items-start gap-3 p-6">
              <p className="text-[15px] font-medium text-cobalt-muted">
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
          <>
            <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-live="polite">
              {shown.map((item) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  isSharedTarget={item.id === sharedItemId}
                  shareEnabled={shareEnabled}
                  watchEnabled={watchEnabled}
                  userId={userId}
                  existingWatch={watchByItemId.get(item.id)}
                />
              ))}
            </div>
            <p className="text-sm font-semibold text-cobalt-muted">
              Showing {shown.length} of {filtered.length} listings
            </p>
            {shown.length < filtered.length ? (
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
              >
                Load more listings
              </Button>
            ) : null}
          </>
        )}
      </section>

      <section aria-label="Report an item" className="flex flex-col gap-3">
        <Card className="glass">
          <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
                Have an item to report?
              </p>
              <p className="mt-1 text-[15px] font-medium">Share a lost or found item with the campus.</p>
            </div>
            {submissionsEnabled ? (
              <Button
                type="button"
                aria-expanded={reportOpen}
                aria-controls="lfReportPanel"
                className="w-full shrink-0 sm:w-auto"
                onClick={() => (reportOpen ? setReportOpen(false) : openReport())}
              >
                {reportOpen ? "Close form" : "Report an item"}
              </Button>
            ) : (
              <p role="status" className="text-sm font-semibold text-cobalt-muted">
                Submissions are currently closed by the admin.
              </p>
            )}
          </CardContent>
        </Card>

        {submissionsEnabled && reportOpen ? (
          <Card className="glass" id="lfReportPanel">
            <CardContent className="flex flex-col gap-4 p-5 sm:p-6">
              <h2 className="text-xl font-extrabold tracking-tight">Submit an item</h2>
              <ReportForm />
            </CardContent>
          </Card>
        ) : null}
      </section>
    </section>
  );
}
