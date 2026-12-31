"use client";

// Shared Admin primitives: panel heading, stat cards, toggle cards,
// identity rows and the refresh-in-place loader every section uses.
// Refresh contract (legacy): only the first load may show a loading
// line; a refresh keeps existing rows visible and swaps fresh data in
// when it arrives — no blanking, no jump. TanStack Query's
// keepPreviousData gives exactly that.
import { keepPreviousData, type UseQueryResult, useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Bar, BarChart, LabelList, ResponsiveContainer, XAxis } from "recharts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { UI_CONSTANTS } from "@/lib/config/site";
import {
  type AdminRecord,
  type AdminToggleDef,
  adminIdentityName,
  branchBatchLabel,
  fetchToggleState,
  saveSettingFlag,
  statValue,
} from "@/lib/data/admin";
import { formatEnInWeekdayNarrow } from "@/lib/data/date-format";
import { getInitials, isSafeAvatarUrl, normalizeUsername } from "@/lib/data/profile";
import { cn } from "@/lib/utils";

export function useAdminQuery<T>(
  key: readonly unknown[],
  queryFn: () => Promise<T>,
  options?: { refetchInterval?: number | false; enabled?: boolean; staleTime?: number },
): UseQueryResult<T> {
  return useQuery({
    queryKey: ["admin", ...key],
    queryFn,
    placeholderData: keepPreviousData,
    staleTime: options?.staleTime ?? 0,
    refetchInterval: options?.refetchInterval,
    refetchIntervalInBackground: false,
    enabled: options?.enabled ?? true,
  });
}

/**
 * Stable render keys for rows that carry no unique id (log lines,
 * error rows, anonymous devices): the natural key, suffixed only
 * when it repeats. Rows are stateless, so identity is display-only.
 */
export function keyed<T>(rows: readonly T[], keyOf: (row: T) => string): { key: string; row: T }[] {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const base = keyOf(row) || "row";
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { key: count ? `${base}-${count}` : base, row };
  });
}

export function Panel({
  kicker,
  title,
  blurb,
  actions,
  children,
}: {
  kicker: string;
  title: string;
  blurb?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="p-5 compact:p-7">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[length:var(--type-label)] font-extrabold tracking-[length:var(--tracking-kicker)] text-cobalt-muted uppercase">
            {kicker}
          </p>
          <h2 className="mt-1 text-[length:var(--card-title-size)] font-extrabold tracking-tight text-cobalt-text">
            {title}
          </h2>
          {blurb ? <p className="mt-1 max-w-2xl text-sm text-cobalt-muted">{blurb}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </Card>
  );
}

export function RefreshButton({
  onRefresh,
  fetching,
  label = "Refresh",
}: {
  onRefresh: () => void;
  fetching?: boolean;
  label?: string;
}) {
  return (
    <Button
      type="button"
      variant="secondary"
      size="compact"
      onClick={onRefresh}
      aria-busy={fetching || undefined}
    >
      <RefreshCw className="size-4" aria-hidden />
      {label}
    </Button>
  );
}

/** Status line that never collapses layout (reserved height). */
export function StatusMessage({
  text,
  tone = "neutral",
}: {
  text: string;
  tone?: "neutral" | "error" | "success";
}) {
  return (
    <p
      role="status"
      aria-live="polite"
      className={cn(
        "min-h-[var(--dimension-icon-lg)] text-sm",
        tone === "error" && "text-cobalt-error",
        tone === "success" && "text-cobalt-text",
        tone === "neutral" && "text-cobalt-muted",
      )}
    >
      {text}
    </p>
  );
}

export function QueryState<T>({
  query,
  loadingLabel,
  children,
}: {
  query: UseQueryResult<T>;
  loadingLabel: string;
  children: (data: T) => ReactNode;
}) {
  if (query.data === undefined) {
    if (query.isError) {
      return (
        <StatusMessage
          tone="error"
          text={query.error instanceof Error ? query.error.message : "Could not load."}
        />
      );
    }
    return <p className="text-sm text-cobalt-muted">{loadingLabel}</p>;
  }
  return (
    <>
      {query.isError ? (
        <StatusMessage
          tone="error"
          text={`Refresh failed: ${query.error instanceof Error ? query.error.message : "unknown error"}`}
        />
      ) : null}
      {children(query.data)}
    </>
  );
}

export function StatGrid({ cards }: { cards: readonly (readonly [string, string | number])[] }) {
  if (!cards.length) return null;
  return (
    <div className="grid grid-cols-2 gap-3 compact:grid-cols-3 wide:grid-cols-4">
      {cards.map(([label, value]) => (
        <div
          key={label}
          className="rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner"
        >
          <strong className="block truncate text-lg font-extrabold text-cobalt-text" title={String(value)}>
            {value}
          </strong>
          <span className="text-xs font-bold text-cobalt-muted">{label}</span>
        </div>
      ))}
    </div>
  );
}

export function statCardsFrom(
  source: AdminRecord,
  defs: readonly (readonly [string, string])[],
): (readonly [string, string])[] {
  return defs.map(([key, label]) => [label, statValue(source, key)] as const);
}

export function ChipRow({ chips, empty }: { chips: string[]; empty?: string }) {
  if (!chips.length) return empty ? <p className="text-sm text-cobalt-muted">{empty}</p> : null;
  return (
    <div className="flex flex-wrap gap-2">
      {chips.map((chip, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: chips are stateless labels that may repeat
        <Badge key={`${chip}-${index}`} variant="secondary" className="max-w-full">
          <span className="truncate">{chip}</span>
        </Badge>
      ))}
    </div>
  );
}

export function SubHeading({ children }: { children: ReactNode }) {
  return <h3 className="mt-6 mb-3 text-base font-extrabold tracking-tight text-cobalt-text">{children}</h3>;
}

/** 7-day trend bars (legacy trendBars), Recharts central chart,
 * values always labelled, colours from central cobalt tokens. */
export function TrendBars({ days }: { days: { label: string; count: number }[] }) {
  return (
    <div role="img" aria-label={days.map((d) => `${d.label}: ${d.count}`).join(", ")}>
      <ResponsiveContainer width="100%" height={124}>
        <BarChart data={[...days]} margin={{ top: 18, right: 0, bottom: 0, left: 0 }} barCategoryGap="18%">
          <XAxis
            dataKey="label"
            axisLine={false}
            tickLine={false}
            tick={{
              fill: "var(--cobalt-muted)",
              fontSize: UI_CONSTANTS.chartTickFontSize,
              fontWeight: UI_CONSTANTS.chartTickFontWeight,
            }}
          />
          <Bar
            dataKey="count"
            fill="var(--cobalt-cta)"
            background={{ fill: "var(--cobalt-inner)", radius: 8 }}
            radius={8}
            minPointSize={4}
            isAnimationActive={false}
          >
            <LabelList
              dataKey="count"
              position="top"
              style={{
                fill: "var(--cobalt-muted)",
                fontSize: UI_CONSTANTS.chartTickFontSize,
                fontWeight: UI_CONSTANTS.chartTickFontWeight,
              }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function last7DayTrend(rows: { day: string; count: number }[]): { label: string; count: number }[] {
  const byDay = new Map(rows.map((row) => [row.day, row.count]));
  const days: { label: string; count: number }[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = new Date();
    date.setDate(date.getDate() - offset);
    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    days.push({
      label: formatEnInWeekdayNarrow(date),
      count: byDay.get(iso) ?? 0,
    });
  }
  return days;
}

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label>{label}</Label>
      {children}
      {hint ? <small className="text-xs text-cobalt-muted">{hint}</small> : null}
    </div>
  );
}

export const textareaClassName =
  "w-full rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 text-sm text-cobalt-text shadow-depth-inner transition-[border-color,box-shadow] duration-[var(--motion-fast)] outline-none placeholder:text-cobalt-muted/70 focus-visible:border-cobalt-cta focus-visible:ring-[length:var(--dimension-dot)] focus-visible:ring-cobalt-cta/25 disabled:cursor-not-allowed disabled:opacity-55 max700:text-base";

export const selectClassName =
  "flex h-11 w-full rounded-full border border-border bg-cobalt-inner px-5 text-sm font-bold text-cobalt-text shadow-depth-inner outline-none focus-visible:border-cobalt-cta focus-visible:ring-[length:var(--dimension-dot)] focus-visible:ring-cobalt-cta/25 disabled:cursor-not-allowed disabled:opacity-55 max700:text-base";

/**
 * One site_settings switch with its legacy copy and stat cards. Loads
 * its own value, saves on flip, rolls back on failure — every toggle
 * in Admin is this component, so none can be a dead control.
 */
export function ToggleCard({ def }: { def: AdminToggleDef }) {
  const query = useAdminQuery(["toggle", def.key], () => fetchToggleState(def));
  const [override, setOverride] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const enabled = override ?? query.data?.enabled ?? true;

  const flip = async (next: boolean) => {
    setOverride(next);
    setSaving(true);
    setMessage("");
    try {
      await saveSettingFlag(def.key, next);
      setMessage(next ? def.onMessage : def.offMessage);
      await query.refetch();
      setOverride(null);
    } catch {
      setOverride(null);
      setMessage(def.failedMessage);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-4 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner">
        <div className="min-w-0">
          <strong className="block text-sm font-extrabold text-cobalt-text">{def.title}</strong>
          <small className="text-xs text-cobalt-muted">{def.detail}</small>
        </div>
        <Switch
          checked={enabled}
          disabled={saving || query.data === undefined}
          onCheckedChange={(next) => void flip(next)}
          aria-label={def.title}
        />
      </div>
      {message ? <StatusMessage text={message} /> : null}
      {def.stats && query.data ? <StatGrid cards={statCardsFrom(query.data.stats, def.stats)} /> : null}
    </div>
  );
}

export function ToggleGrid({ defs }: { defs: readonly AdminToggleDef[] }) {
  return (
    <div className="grid gap-4 wide:grid-cols-2">
      {defs.map((def) => (
        <ToggleCard key={def.key} def={def} />
      ))}
    </div>
  );
}

export function Avatar({
  avatarUrl,
  displayName,
  username,
  email,
  className,
}: {
  avatarUrl: string;
  displayName: string;
  username: string;
  email: string;
  className?: string;
}) {
  const initials = getInitials(displayName, username || null, email);
  return (
    <span
      className={cn(
        "grid size-11 shrink-0 place-items-center overflow-hidden rounded-full border border-border bg-cobalt-badge text-sm font-extrabold text-cobalt-badge-ink shadow-depth-inner",
        className,
      )}
    >
      {isSafeAvatarUrl(avatarUrl) ? (
        // User/Google/storage avatar URLs cannot be covered by
        // next/image remote patterns; legacy used a plain img.
        // biome-ignore lint/performance/noImgElement: user/Google/storage avatar URLs
        <img src={avatarUrl} alt="" className="size-full object-cover" loading="lazy" decoding="async" />
      ) : (
        <span aria-hidden>{initials}</span>
      )}
    </span>
  );
}

/**
 * Identity headline: display name, @username pill (when the name is
 * not already the handle), branch · batch pill, then caller pills.
 */
export function IdentityHeadline({
  displayName,
  username,
  branch,
  batchYear,
  children,
}: {
  displayName: string;
  username: string;
  branch?: string;
  batchYear?: number | null;
  children?: ReactNode;
}) {
  const identity = adminIdentityName({ display_name: displayName, username });
  const handle = normalizeUsername(username);
  const branchBatch = branchBatchLabel({ branch, batch_year: batchYear });
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <strong className="min-w-0 truncate text-sm font-extrabold text-cobalt-text">{identity}</strong>
      {handle && identity !== `@${handle}` ? <Badge variant="secondary">@{handle}</Badge> : null}
      {branchBatch ? <Badge variant="secondary">{branchBatch}</Badge> : null}
      {children}
    </div>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
}) {
  return (
    <Input
      type="search"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      aria-label={label}
    />
  );
}

/** Collapsible block (legacy details.admin-collapsible). */
export function Collapsible({
  summary,
  children,
  defaultOpen,
}: {
  summary: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <details
      open={defaultOpen}
      className="rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 shadow-depth-inner"
    >
      <summary className="cursor-pointer text-sm font-extrabold text-cobalt-text outline-none focus-visible:outline-2 focus-visible:outline-cobalt-cta">
        {summary}
      </summary>
      <div className="mt-4 grid gap-4">{children}</div>
    </details>
  );
}
