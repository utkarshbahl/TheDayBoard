"use client";

/**
 * Coding Compare charts (Recharts) — loaded only when Compare opens
 * with a pair picked (2027-01-02 first-load trim), so the chart
 * library never weighs the leaderboard first paint. Same central
 * Cobalt chart tokens, same data, same aria summaries.
 */
import { useEffect, useState } from "react";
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
import { CHART } from "@/components/ui/chart";
import {
  CODING,
  codingCompareValue,
  fetchRatingHistory,
  formatCodingNumber,
  mergeRatingHistories,
  type RankedCodingEntry,
  type RatingPoint,
} from "@/lib/data/coding";
import { cn } from "@/lib/utils";

const { labels } = CODING;
const compareLabels = CODING.compare.labels;

/**
 * Compare bars (Recharts, central cobalt tokens, no gradient/glow):
 * the same metrics/values as the table above it. Metrics live on
 * different scales (campus percentile vs rating vs solved), so each
 * row's bars are scaled to the higher of the pair and labelled with
 * the actual value; the table keeps the exact figures (including
 * the "distinct OK" solved label).
 */
export function CompareChart({ pair }: { pair: RankedCodingEntry[] }) {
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
export function RatingHistoryChart({ pair }: { pair: RankedCodingEntry[] }) {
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
