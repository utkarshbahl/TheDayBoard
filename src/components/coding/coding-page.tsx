"use client";

// Coding leaderboard (legacy coding-leaderboard.html +
// scripts/coding-leaderboard.js): live Codeforces board ranked by
// campus percentile of rating, Add your profile, Compare by
// @username, Refresh in place (rows stay visible while fresh stats
// land), and a one-line expanded detail on mobile. Codeforces only,
// no public aggregate counts.
import { RefreshCw, UserPlus } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  LabelList,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { CHART } from "@/components/ui/chart";
import { type DataColumn, dataColumnHelper, useDataTable } from "@/components/ui/data-table";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { VirtualList } from "@/components/ui/virtual-list";
import {
  CODING,
  CODING_URLS,
  type CodingProfile,
  type CodingScore,
  codingCompareValue,
  codingIdentity,
  fetchCodingCompareEnabled,
  fetchCodingProfiles,
  fetchOwnUserId,
  fetchRatingHistory,
  formatCodingNumber,
  formatRank,
  loadCodingScores,
  mergeRatingHistories,
  type RankedCodingEntry,
  type RatingPoint,
  rankCodingProfiles,
  recordCodingCompare,
  watchOwnUserId,
} from "@/lib/data/coding";
import { cn } from "@/lib/utils";

const { labels } = CODING;
const compareLabels = CODING.compare.labels;

/** The one expanded detail line (mobile): everything, one line only. */
function detailLine(entry: RankedCodingEntry): string {
  const parts = [
    entry.campus == null ? labels.unranked : `${labels.campusRating} ${entry.campus.toFixed(1)}`,
    entry.profile.codeforcesHandle ?? labels.codeforces,
    entry.score.cfLabel ?? "—",
    `${formatCodingNumber(entry.score.cfSolved)} solved${
      entry.score.solvedSource === "derived" ? ` (${labels.derivedSolved})` : ""
    }`,
  ];
  return parts.join(" · ");
}

function BoardRow({
  entry,
  ranked,
  isOwn,
  expanded,
  onToggle,
}: {
  entry: RankedCodingEntry;
  ranked: boolean;
  isOwn: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { profile, score } = entry;
  const name = profile.displayName || codingIdentity(profile);
  return (
    <div className={cn("border-t border-border", isOwn && "bg-cobalt-inner/60")}>
      <div className="grid grid-cols-[var(--grid-bar)] items-center gap-x-3 px-2.75 py-3 medium:grid-cols-[var(--grid-coding-row)] medium:gap-x-4 medium:px-4 medium:py-3.75">
        <span className="font-mono text-sm font-extrabold text-cobalt-cta tabular-nums">
          <span className="sr-only">{ranked ? `Rank ${entry.rank}` : "Rank pending"}</span>
          <span aria-hidden>{ranked ? formatRank(entry.rank) : "—"}</span>
        </span>
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0">
            {/* Mobile shows @username only; desktop name + @username. */}
            <strong
              className={cn(
                "block truncate text-[length:var(--type-body)] font-extrabold",
                profile.username && "max-medium:hidden",
              )}
            >
              {name}
            </strong>
            {profile.username ? (
              <small
                className={cn(
                  "block truncate text-[length:var(--type-small)] font-medium text-cobalt-muted",
                  "max-medium:text-[length:var(--type-body)] max-medium:font-extrabold max-medium:text-cobalt-text",
                )}
              >
                @{profile.username}
              </small>
            ) : null}
          </span>
          {isOwn ? (
            <Badge variant="default" className="shrink-0">
              {labels.you}
            </Badge>
          ) : null}
        </span>
        <Button
          type="button"
          variant="secondary"
          size="compact"
          className="medium:hidden"
          aria-expanded={expanded}
          aria-label={`${expanded ? "Hide" : "Show"} coding details for ${codingIdentity(profile)}`}
          onClick={onToggle}
        >
          {expanded ? labels.hideDetails : labels.details}
        </Button>
        <span className="hidden font-mono text-sm font-extrabold text-cobalt-cta tabular-nums medium:block">
          {ranked ? (
            entry.campus == null ? (
              <span className="font-sans text-[length:var(--type-small)] font-bold text-cobalt-muted">
                {labels.unranked}
              </span>
            ) : (
              <>
                {entry.campus.toFixed(1)}
                <small className="block font-sans text-[length:var(--type-label)] font-medium text-cobalt-muted">
                  {labels.codeforces}
                </small>
              </>
            )
          ) : (
            "—"
          )}
        </span>
        <span className="hidden min-w-0 medium:block">
          {profile.codeforcesHandle ? (
            <>
              <a
                href={`${CODING_URLS.codeforcesProfile}${encodeURIComponent(profile.codeforcesHandle)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="block truncate text-sm font-extrabold underline-offset-2 hover:underline"
              >
                {profile.codeforcesHandle}
              </a>
              <small className="block truncate text-[length:var(--type-small)] font-medium text-cobalt-muted">
                {score.cfLabel ?? "—"}
              </small>
            </>
          ) : (
            "—"
          )}
        </span>
        <span className="hidden text-sm font-bold tabular-nums medium:block">
          {formatCodingNumber(score.cfSolved)}
          {score.solvedSource === "derived" && score.cfSolved != null ? (
            <small className="block text-[length:var(--type-label)] font-medium text-cobalt-muted">
              {labels.derivedSolved}
            </small>
          ) : null}
        </span>
      </div>
      {expanded ? (
        <p className="truncate px-2.75 pb-3 pl-[var(--coding-row-indent)] text-xs font-medium whitespace-nowrap text-cobalt-muted medium:hidden">
          {detailLine(entry)}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Compare bars (Recharts, central cobalt tokens, no gradient/glow):
 * the same metrics/values as the table above it. Metrics live on
 * different scales (campus percentile vs rating vs solved), so each
 * row's bars are scaled to the higher of the pair and labelled with
 * the actual value; the table keeps the exact figures (including
 * the "distinct OK" solved label).
 */
function CompareChart({ pair }: { pair: RankedCodingEntry[] }) {
  const data = CODING.compare.rows.map((row) => {
    const values = pair.map((entry) => codingCompareValue(entry, row.key));
    const top = Math.max(...values.map((value) => value ?? 0));
    const scaled = values.map((value) => (value == null || top === 0 ? 0 : (value / top) * 100));
    const text = pair.map((entry, index) => {
      const hasProfile = row.key.startsWith("cf") ? Boolean(entry.profile.codeforcesHandle) : true;
      if (!hasProfile) return compareLabels.noProfile;
      return values[index] == null ? compareLabels.loading : formatCodingNumber(values[index]);
    });
    // Bar labels stay short ("—" while loading / no profile); the
    // full wording lives in the table above and the aria summary.
    const short = values.map((value) => (value == null ? "—" : formatCodingNumber(value)));
    return {
      metric: row.label,
      first: scaled[0],
      second: scaled[1],
      firstText: text[0],
      secondText: text[1],
      firstLabel: short[0],
      secondLabel: short[1],
    };
  });
  const tick = CHART.tick;
  const labelStyle = { ...CHART.tick, fill: "var(--cobalt-text)" };
  const summary = CODING.compare.rows
    .map((row, rowIndex) => {
      const sides = pair.map((entry, index) => {
        const value = codingCompareValue(entry, row.key);
        const derived =
          row.key === "cfSolved" && entry.score.solvedSource === "derived" && value != null
            ? ` (${labels.derivedSolved})`
            : "";
        const text = index === 0 ? data[rowIndex].firstText : data[rowIndex].secondText;
        return `@${entry.profile.username} ${text}${derived}`;
      });
      return `${row.label}: ${sides.join(", ")}`;
    })
    .join(". ");
  return (
    <div className="grid gap-2 pt-3">
      <div aria-hidden className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-bold text-cobalt-text">
        {pair.map((entry, index) => (
          <span key={entry.profile.userId} className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                "size-2.5 shrink-0 rounded-full",
                index === 0 ? "bg-cobalt-cta" : "bg-cobalt-badge",
              )}
            />
            <span className="truncate">@{entry.profile.username}</span>
          </span>
        ))}
      </div>
      <div
        role="img"
        aria-label={`${compareLabels.title} chart. ${summary}. Bars in each row are scaled to the higher value.`}
      >
        <ResponsiveContainer width="100%" height={176}>
          <BarChart
            data={data}
            layout="vertical"
            margin={{ top: 0, right: 64, bottom: 0, left: 0 }}
            barCategoryGap="25%"
            barGap={4}
          >
            <XAxis type="number" domain={[0, 100]} hide />
            <YAxis
              type="category"
              dataKey="metric"
              width={118}
              axisLine={false}
              tickLine={false}
              tick={tick}
            />
            <Bar
              dataKey="first"
              name={`@${pair[0].profile.username}`}
              fill={CHART.barFill}
              background={CHART.barBackground}
              radius={CHART.barRadiusRight}
              isAnimationActive={false}
            >
              <LabelList dataKey="firstLabel" position="right" style={labelStyle} />
            </Bar>
            <Bar
              dataKey="second"
              name={`@${pair[1].profile.username}`}
              fill="var(--cobalt-badge)"
              background={CHART.barBackground}
              radius={CHART.barRadiusRight}
              isAnimationActive={false}
            >
              <LabelList dataKey="secondLabel" position="right" style={labelStyle} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/**
 * Rating history for the compared pair: real Codeforces contest
 * updates only (user.rating). A person with no rated contests gets
 * an honest empty line of text, never an invented graph.
 */
function RatingHistoryChart({ pair }: { pair: RankedCodingEntry[] }) {
  const [histories, setHistories] = useState<(RatingPoint[] | null)[]>([null, null]);
  const [failed, setFailed] = useState(false);
  const handles = pair.map((entry) => entry.profile.codeforcesHandle);
  const handlesKey = handles.join("|");

  // biome-ignore lint/correctness/useExhaustiveDependencies: handlesKey captures the pair identity
  useEffect(() => {
    let cancelled = false;
    setHistories([null, null]);
    setFailed(false);
    void Promise.all(
      handles.map((handle) => (handle ? fetchRatingHistory(handle).catch(() => null) : Promise.resolve([]))),
    ).then((results) => {
      if (cancelled) return;
      if (results.some((result) => result === null)) setFailed(true);
      setHistories(results.map((result) => result ?? []));
    });
    return () => {
      cancelled = true;
    };
  }, [handlesKey]);

  const [first, second] = histories;
  if (first === null || second === null) {
    return <p className="pt-3 text-sm font-medium">Loading rating history…</p>;
  }
  const data = mergeRatingHistories(first, second);
  const summary = pair
    .map((entry, index) => {
      const points = histories[index] ?? [];
      const latest = points[points.length - 1];
      return latest
        ? `@${entry.profile.username}: ${points.length} rated contests, latest rating ${latest.rating}`
        : `@${entry.profile.username}: no rated contests yet`;
    })
    .join(". ");
  return (
    <div className="grid gap-2 pt-3">
      <p className="font-extrabold text-cobalt-text">Rating history</p>
      {data.length === 0 ? (
        <p className="text-sm font-medium">
          {failed
            ? "Rating history could not be loaded from Codeforces."
            : "Neither person has a rated Codeforces contest yet, so there is no history to graph."}
        </p>
      ) : (
        <div role="img" aria-label={`Codeforces rating history chart. ${summary}.`}>
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
              <XAxis
                dataKey="at"
                type="number"
                domain={["dataMin", "dataMax"]}
                tickFormatter={(value: number) =>
                  new Date(value).toLocaleDateString("en-IN", { month: "short", year: "2-digit" })
                }
                tick={CHART.tick}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                domain={["auto", "auto"]}
                tick={CHART.tick}
                axisLine={false}
                tickLine={false}
                width={44}
              />
              <Tooltip
                labelFormatter={(value) => new Date(Number(value)).toLocaleDateString("en-IN")}
                formatter={(value, name) => [value ?? "—", name]}
              />
              <Line
                type="monotone"
                dataKey="first"
                name={`@${pair[0].profile.username}`}
                stroke="var(--cobalt-cta)"
                strokeWidth={2}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="second"
                name={`@${pair[1].profile.username}`}
                stroke="var(--cobalt-badge)"
                strokeWidth={2}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      <p className="text-sm font-medium">{summary}.</p>
    </div>
  );
}

export function CodingPage() {
  const [profiles, setProfiles] = useState<CodingProfile[] | null>(null);
  const [scores, setScores] = useState<Map<string, CodingScore>>(new Map());
  const [ranked, setRanked] = useState(false);
  const [status, setStatus] = useState<string>(labels.loading);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [compareEnabled, setCompareEnabled] = useState(true);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareFirst, setCompareFirst] = useState("");
  const [compareSecond, setCompareSecond] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [ownUserId, setOwnUserId] = useState<string | null>(null);

  const profilesRef = useRef<CodingProfile[] | null>(null);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastStatsAtRef = useRef(0);
  const compareCountedKeyRef = useRef("");

  const load = useCallback((force: boolean): Promise<void> => {
    // In-flight dedupe: page open + Refresh together make one load.
    if (inFlightRef.current) return inFlightRef.current;
    const run = (async () => {
      // Refresh in place: existing rows stay visible until new data lands.
      setStatus(labels.updating);
      let next: CodingProfile[];
      try {
        next = await fetchCodingProfiles();
      } catch {
        if (profilesRef.current?.length) {
          setStatus(labels.refreshFailed);
          return;
        }
        setLoadError(true);
        setStatus("");
        return;
      }
      setLoadError(false);
      profilesRef.current = next;
      setProfiles(next);
      if (!next.length) {
        setStatus("");
        lastStatsAtRef.current = Date.now();
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      await loadCodingScores(next, {
        force,
        signal: controller.signal,
        onUpdate: (nextScores, phase) => {
          if (controller.signal.aborted) return;
          setScores(nextScores);
          if (phase !== "cache") setRanked(true);
          if (phase === "done") {
            lastStatsAtRef.current = Date.now();
            setStatus(labels.ranked);
          }
        },
      });
    })().finally(() => {
      inFlightRef.current = null;
    });
    inFlightRef.current = run;
    return run;
  }, []);

  useEffect(() => {
    void load(false);
    void fetchCodingCompareEnabled()
      .then((enabled) => {
        setCompareEnabled(enabled);
        if (!enabled) setCompareOpen(false);
      })
      .catch(() => {});
    void fetchOwnUserId()
      .then(setOwnUserId)
      .catch(() => {});
    const unwatch = watchOwnUserId(setOwnUserId);
    return () => {
      unwatch();
      abortRef.current?.abort();
    };
  }, [load]);

  const entries = useMemo(() => (profiles ? rankCodingProfiles(profiles, scores) : []), [profiles, scores]);
  const boardColumns = useMemo<DataColumn<RankedCodingEntry>[]>(() => {
    const helper = dataColumnHelper<RankedCodingEntry>();
    return helper.columns([
      helper.accessor((entry) => entry.rank, { id: "rank", header: labels.rank }),
      helper.accessor((entry) => codingIdentity(entry.profile), {
        id: "student",
        header: labels.studentColumn,
      }),
      helper.accessor((entry) => entry.campus, { id: "campus", header: labels.campusRating }),
      helper.accessor((entry) => entry.profile.codeforcesHandle, {
        id: "codeforces",
        header: labels.codeforces,
      }),
      helper.accessor((entry) => entry.score.cfSolved, { id: "solved", header: labels.cfSolved }),
    ]);
  }, []);
  const boardTable = useDataTable({ data: entries, columns: boardColumns });
  const ownOnBoard = Boolean(
    ownUserId && profiles?.some((profile) => profile.userId === ownUserId && profile.codeforcesHandle),
  );
  const comparePeople = useMemo(() => entries.filter((entry) => entry.profile.username), [entries]);
  const showCompareButton = compareEnabled && comparePeople.length >= 2;
  const comparePair = useMemo(() => {
    if (!compareFirst || !compareSecond || compareFirst === compareSecond) return null;
    const pair = [compareFirst, compareSecond].map((id) =>
      entries.find((entry) => entry.profile.userId === id),
    );
    return pair.every((entry): entry is RankedCodingEntry => Boolean(entry)) ? pair : null;
  }, [compareFirst, compareSecond, entries]);

  // Record each distinct compared pair once for Admin (count only).
  useEffect(() => {
    if (!comparePair) return;
    const key = comparePair
      .map((entry) => entry.profile.userId)
      .sort()
      .join(":");
    if (key !== compareCountedKeyRef.current) {
      compareCountedKeyRef.current = key;
      recordCodingCompare();
    }
  }, [comparePair]);

  const onRefresh = useCallback(() => {
    // Rate-safe: a Refresh inside the central min gap reuses the
    // live values just fetched instead of hammering Codeforces.
    if (!inFlightRef.current && Date.now() - lastStatsAtRef.current < CODING.refreshMinGapMs) {
      setStatus(labels.justUpdated);
      return;
    }
    setRefreshing(true);
    void load(true).finally(() => setRefreshing(false));
  }, [load]);

  const toggleExpanded = useCallback((userId: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  }, []);

  const clearCompare = useCallback(() => {
    setCompareFirst("");
    setCompareSecond("");
    compareCountedKeyRef.current = "";
  }, []);

  return (
    <section className="wrap flex flex-col gap-[var(--section-gap)] page-shell">
      <header className="min-w-0">
        <p className="kicker">{labels.kicker}</p>
        <h1 className="mt-1 text-[length:var(--page-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
          {labels.title}
        </h1>
        <p className="mt-1 text-[length:var(--type-body)] font-medium text-cobalt-muted">{labels.subtitle}</p>
      </header>

      <div className="flex flex-wrap items-stretch gap-2">
        {ownOnBoard ? (
          <>
            <span className="flex min-h-12 flex-1 items-center gap-2 rounded-full border border-border bg-cobalt-inner px-5 text-sm font-bold shadow-depth-inner max-compact:basis-full">
              {labels.onBoard}
            </span>
            <Button asChild variant="secondary" size="wide" className="max-compact:flex-1">
              <Link href={CODING_URLS.profilePage}>{labels.editProfile}</Link>
            </Button>
          </>
        ) : (
          <Button
            asChild
            size="wide"
            className="flex-1 max-compact:basis-full compact:min-w-56 compact:flex-none compact:px-10"
          >
            <Link href={CODING_URLS.profilePage}>
              <UserPlus aria-hidden />
              {labels.addProfile}
            </Link>
          </Button>
        )}
        <span className="flex-1 max-compact:hidden" aria-hidden />
        {showCompareButton ? (
          <Button
            type="button"
            variant="secondary"
            size="wide"
            className="max-compact:flex-1"
            aria-expanded={compareOpen}
            aria-controls="coding-compare"
            onClick={() => setCompareOpen((open) => !open)}
          >
            {compareOpen ? compareLabels.hide : compareLabels.button}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          size="wide"
          className="max-compact:flex-1"
          disabled={refreshing}
          onClick={onRefresh}
        >
          <RefreshCw aria-hidden />
          {refreshing ? labels.refreshing : labels.refresh}
        </Button>
      </div>

      {showCompareButton && compareOpen ? (
        <Card className="glass" id="coding-compare">
          <CardContent className="grid gap-3 p-4">
            <p className="font-extrabold">{compareLabels.title}</p>
            <div className="grid items-end gap-2 compact:grid-cols-[var(--grid-coding-compare)]">
              <div className="grid gap-1.5">
                <Label htmlFor="coding-compare-first" className="sr-only">
                  {compareLabels.firstLabel}
                </Label>
                <NativeSelect
                  value={compareFirst || undefined}
                  onValueChange={setCompareFirst}
                  placeholder={compareLabels.pickFirst}
                  id="coding-compare-first"
                  aria-label={compareLabels.firstLabel}
                >
                  {comparePeople.map((entry) => (
                    <option key={entry.profile.userId} value={entry.profile.userId}>
                      @{entry.profile.username}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <span className="pb-2 text-center text-sm font-extrabold text-cobalt-muted max-compact:py-0">
                {compareLabels.versus}
              </span>
              <div className="grid gap-1.5">
                <Label htmlFor="coding-compare-second" className="sr-only">
                  {compareLabels.secondLabel}
                </Label>
                <NativeSelect
                  value={compareSecond || undefined}
                  onValueChange={setCompareSecond}
                  placeholder={compareLabels.pickSecond}
                  id="coding-compare-second"
                  aria-label={compareLabels.secondLabel}
                >
                  {comparePeople.map((entry) => (
                    <option key={entry.profile.userId} value={entry.profile.userId}>
                      @{entry.profile.username}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              {compareFirst || compareSecond ? (
                <Button type="button" variant="ghost" size="wide" onClick={clearCompare}>
                  {compareLabels.clear}
                </Button>
              ) : null}
            </div>
            <div aria-live="polite" className="text-sm text-cobalt-muted">
              {!compareFirst || !compareSecond ? (
                <p className="font-medium">{compareLabels.pickBoth}</p>
              ) : compareFirst === compareSecond ? (
                <p className="font-medium">{compareLabels.samePerson}</p>
              ) : comparePair ? (
                <div>
                  <div className="grid min-h-[var(--row-min-height)] grid-cols-3 items-center gap-3 border-b border-border py-3">
                    <span aria-hidden />
                    {comparePair.map((entry) => (
                      <strong key={entry.profile.userId} className="min-w-0 truncate text-cobalt-text">
                        @{entry.profile.username}
                      </strong>
                    ))}
                  </div>
                  {CODING.compare.rows.map((row) => {
                    const values = comparePair.map((entry) => codingCompareValue(entry, row.key));
                    return (
                      <div
                        key={row.key}
                        className="grid min-h-[var(--row-min-height)] grid-cols-3 items-center gap-3 border-b border-border py-3 last:border-b-0"
                      >
                        <span className="font-medium">{row.label}</span>
                        {comparePair.map((entry, index) => {
                          const hasProfile = row.key.startsWith("cf")
                            ? Boolean(entry.profile.codeforcesHandle)
                            : true;
                          const value = values[index];
                          const other = values[1 - index];
                          const ahead = value != null && other != null && value > other;
                          return (
                            <strong
                              key={entry.profile.userId}
                              className={cn(
                                "min-w-0 truncate tabular-nums",
                                ahead ? "text-cobalt-cta" : "text-cobalt-text",
                              )}
                            >
                              {!hasProfile
                                ? compareLabels.noProfile
                                : value == null
                                  ? compareLabels.loading
                                  : `${formatCodingNumber(value)}${
                                      row.key === "cfSolved" && entry.score.solvedSource === "derived"
                                        ? ` (${labels.derivedSolved})`
                                        : ""
                                    }`}
                            </strong>
                          );
                        })}
                      </div>
                    );
                  })}
                  <CompareChart pair={comparePair} />
                  <RatingHistoryChart pair={comparePair} />
                </div>
              ) : (
                <p className="font-medium">{compareLabels.pickBoth}</p>
              )}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card className="glass overflow-hidden" aria-label="Campus coding leaderboard">
        {loadError && !profiles ? (
          <CardContent className="grid gap-4 py-8">
            <p role="alert" className="text-sm font-bold text-cobalt-error">
              {labels.loadFailed}
            </p>
            <Button type="button" size="wide" className="w-full" onClick={() => void load(true)}>
              {labels.tryAgain}
            </Button>
          </CardContent>
        ) : profiles === null ? (
          <CardContent className="py-8 text-sm font-bold text-cobalt-muted" role="status">
            {labels.loading}
          </CardContent>
        ) : entries.length === 0 ? (
          <CardContent className="py-8 text-sm font-bold text-cobalt-muted">{labels.empty}</CardContent>
        ) : (
          <>
            <div
              aria-hidden
              className="hidden grid-cols-[var(--grid-coding-row)] gap-x-4 px-4 py-3.75 font-mono text-[length:var(--type-caption)] font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-muted uppercase medium:grid"
            >
              {boardTable.getHeaderGroups()[0]?.headers.map((header) => (
                <span key={header.id}>{String(header.column.columnDef.header ?? "")}</span>
              ))}
            </div>
            <VirtualList
              items={boardTable.getRowModel().rows}
              estimateSize={72}
              getKey={(row) => row.original.profile.userId}
              ariaLabel="Campus coding leaderboard"
              className="max-h-[min(70dvh,calc(var(--row-min-height)*12))] overscroll-contain"
              renderItem={(row) => {
                const entry = row.original;
                return (
                  <BoardRow
                    entry={entry}
                    ranked={ranked}
                    isOwn={entry.profile.userId === ownUserId}
                    expanded={expanded.has(entry.profile.userId)}
                    onToggle={() => toggleExpanded(entry.profile.userId)}
                  />
                );
              }}
            />
          </>
        )}
      </Card>

      <div className="grid gap-1">
        <p role="status" className="min-h-5 text-sm font-medium text-cobalt-muted">
          {status}
        </p>
        <p className="text-xs font-medium text-cobalt-muted">{labels.solvedHonesty}</p>
      </div>
    </section>
  );
}
