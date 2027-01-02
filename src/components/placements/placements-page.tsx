"use client";

import dynamic from "next/dynamic";
import { Annotate } from "@/components/ui/annotate";
import { AnimatedList } from "@/components/ui/auto-animate";

const LazyBarChart = dynamic(() => import("@/components/ui/lazy-bar-chart").then((m) => m.LazyBarChart), {
  ssr: false,
  loading: () => <div aria-hidden className="h-[var(--dimension-compare)]" />,
});
const PlacementsCompare = dynamic(
  () => import("./placements-compare").then((m) => m.PlacementsCompare),
  { ssr: false },
);
const CtcBrushChart = dynamic(
  () => import("@/components/placements/ctc-brush-chart").then((m) => m.CtcBrushChart),
  { ssr: false },
);

// Placements (legacy placements.html + scripts/placements.js):
// Batch 2027 headline stats and company records from the live
// tracker, filterable by search/status/branch. Every matching
// record renders, exactly like legacy — no paging.
// A failed refresh keeps the current data visible and only notes it.
import { ExternalLink } from "lucide-react";
import { useMemo, useState } from "react";
import { refreshStateText, StateLine } from "@/components/home/state-line";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AnimatedNumber, ListItem } from "@/components/ui/motion";
import { NativeSelect } from "@/components/ui/select";
import {
  filterPlacements,
  formatLpa,
  formatStipend,
  PLACEMENT_BRANCHES,
  PLACEMENT_STATUSES,
  PLACEMENTS_BATCH,
  PLACEMENTS_SOURCE_URL,
  type PlacementRecord,
  type PlacementStats,
  usePlacements,
} from "@/lib/data/placements";

const ALL = "all";

function StatsGrid({ stats }: { stats: PlacementStats }) {
  const cells: [string, number | null, ((n: number) => string) | undefined][] = [
    ["Students placed", stats.studentsPlaced, undefined],
    ["Placement rate", stats.placementPercentage, (n) => `${Math.round(n)}%`],
    ["Unique companies", stats.totalUniqueCompanies, undefined],
    ["Avg. CTC secured", stats.averageCTCSecured, (n) => formatLpa(n)],
  ];
  return (
    <section aria-label="Placement statistics" className="grid w-full grid-cols-2 gap-3 wide:grid-cols-4">
      {cells.map(([label, value, format]) => (
        <Card key={label} className="glass">
          <CardContent className="flex flex-col gap-1">
            <span className="text-[length:var(--type-caption)] font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-muted uppercase">
              {label}
            </span>
            <strong className="text-[length:var(--type-stat)] font-extrabold tracking-tight tabular-nums">
              {value === null ? "—" : <AnimatedNumber value={value} format={format} />}
            </strong>
          </CardContent>
        </Card>
      ))}
    </section>
  );
}

const recordKey = (item: PlacementRecord) =>
  `${item.companyName}::${item.role}::${item.ctc ?? ""}::${item.stipend ?? ""}::${item.status}`;

function RecordCard({
  item,
  selected,
  onToggleCompare,
}: {
  item: PlacementRecord;
  selected: boolean;
  onToggleCompare: () => void;
}) {
  const fields: [string, string][] = [
    ["Type / branches", `${item.type ?? "—"} · ${item.eligibleBranches?.join(", ") || "All"}`],
    ["CTC", formatLpa(item.ctc)],
    ["Stipend", formatStipend(item.stipend)],
  ];
  return (
    <Card className="glass">
      <CardContent className="grid grid-cols-3 gap-3 px-4.5 py-[var(--pad-card-sm)] compact:grid-cols-2 min701:gap-3.75 wide:grid-cols-[var(--grid-placement-record)] wide:items-center">
        <div className="col-span-3 min-w-0 compact:col-span-1">
          <strong className="block text-lg font-extrabold tracking-tight break-words">
            {item.companyName}
          </strong>
          <span className="text-sm font-medium text-cobalt-muted">{item.role}</span>
        </div>
        {fields.map(([label, value], fieldIndex) => (
          <div
            key={label}
            className={
              fieldIndex === 0
                ? "col-span-3 min-w-0 compact:col-span-1"
                : fieldIndex === 2
                  ? "min-w-0 text-center compact:text-left"
                  : "min-w-0"
            }
          >
            <span className="block text-xs font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-muted uppercase">
              {label}
            </span>
            {fieldIndex === 0 ? (
              <b className="flex w-full items-baseline justify-between gap-3 text-sm font-bold">
                <span className="break-words">{value.split(" · ")[0]}</span>
                <span className="text-right break-words">{value.split(" · ").slice(1).join(" · ")}</span>
              </b>
            ) : (
              <b className="text-sm font-bold break-words">{value}</b>
            )}
          </div>
        ))}
        <span className="flex flex-col items-end justify-center gap-2 justify-self-end compact:col-span-2 compact:flex-row compact:items-center wide:col-span-2 wide:self-center">
          <Badge
            variant={item.status === "Completed" ? "default" : "secondary"}
            className="text-[length:var(--type-caption)] font-extrabold"
          >
            {item.status}
          </Badge>
          <Button
            type="button"
            variant={selected ? "primary" : "secondary"}
            size="compact"
            aria-pressed={selected}
            className="min-h-11 rounded-full px-4 py-1.5"
            onClick={onToggleCompare}
          >
            {selected ? "In compare" : "Compare"}
          </Button>
        </span>
      </CardContent>
    </Card>
  );
}

export function PlacementsPage() {
  const placements = usePlacements();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState(ALL);
  const [branch, setBranch] = useState(ALL);
  const [compareKeys, setCompareKeys] = useState<string[]>([]);

  const records = placements.data?.records;
  const visible = useMemo(
    () =>
      records
        ? filterPlacements(records, {
            search,
            status: status === ALL ? "" : status,
            branch: branch === ALL ? "" : branch,
          })
        : [],
    [records, search, status, branch],
  );

  const compared = useMemo(
    () => (records ?? []).filter((item) => compareKeys.includes(recordKey(item))),
    [records, compareKeys],
  );
  const toggleCompare = (item: PlacementRecord) =>
    setCompareKeys((keys) =>
      keys.includes(recordKey(item))
        ? keys.filter((key) => key !== recordKey(item))
        : [...keys, recordKey(item)],
    );

  const clearFilters = () => {
    setSearch("");
    setStatus(ALL);
    setBranch(ALL);
  };

  return (
    <section className="wrap flex flex-col gap-[var(--section-gap)] page-shell">
      <header>
        <p className="kicker">{PLACEMENTS_BATCH}</p>
        <h1 className="mt-1 text-[length:var(--page-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
          <Annotate>Placements</Annotate>
        </h1>
        <p className="mt-1 text-[length:var(--type-body)] font-medium text-cobalt-muted">
          Live placement updates, companies, roles and compensation details.
        </p>
        {!placements.data ? (
          <p className="mt-2.5 font-mono text-[length:var(--type-caption)] font-semibold text-cobalt-muted">
            {placements.isError ? "Live tracker unavailable." : "Loading live data…"}
          </p>
        ) : null}
        <StateLine
          text={
            placements.isError && placements.data
              ? "Showing the last loaded data; live updates could not be loaded."
              : null
          }
          onRetry={placements.isError ? () => void placements.refetch() : undefined}
        />
      </header>

      {placements.data ? (
        <>
          <StatsGrid stats={placements.data.stats} />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              size="compact"
              onClick={() => {
                void (async () => {
                  const Papa = (await import("papaparse")).default;
                  const csv = Papa.unparse(
                    (records ?? []).map((item) => ({
                      company: item.companyName,
                      role: item.role,
                      ctc_lpa: item.ctc ?? "",
                      stipend: item.stipend ?? "",
                      status: item.status,
                      type: item.type ?? "",
                      branches: item.eligibleBranches?.join("; ") ?? "",
                    })),
                  );
                  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = "thedayboard-placements.csv";
                  link.click();
                  URL.revokeObjectURL(url);
                })();
              }}
            >
              Export companies CSV
            </Button>
          </div>
          {(records ?? []).some((item) => (item.ctc ?? 0) > 0) ? (
            <Card className="glass">
              <CardContent className="grid gap-2">
                <h2 className="text-lg font-extrabold tracking-tight">CTC explorer</h2>
                <CtcBrushChart
                  data={(records ?? []).map((item) => ({
                    label: item.companyName,
                    value: item.ctc ?? 0,
                  }))}
                />
              </CardContent>
            </Card>
          ) : null}
        </>
      ) : (
        <Card className="glass">
          <CardContent className="">
            <p className="text-[length:var(--type-body)] font-medium text-cobalt-muted">
              {placements.isError
                ? "Live placement statistics are temporarily unavailable."
                : "Loading placement statistics…"}
            </p>
            <StateLine
              text={refreshStateText(false, placements.isError)}
              onRetry={placements.isError ? () => void placements.refetch() : undefined}
            />
          </CardContent>
        </Card>
      )}

      <Card className="glass">
        <CardContent className="grid w-full grid-cols-1 gap-3 compact:grid-cols-2 wide:grid-cols-[var(--grid-placement-row)] wide:items-end">
          <div className="grid gap-1.5">
            <Label htmlFor="placementSearch">Search</Label>
            <Input
              id="placementSearch"
              type="search"
              placeholder="Company or role"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="placementStatus">Status</Label>
            <NativeSelect value={status} onValueChange={setStatus} id="placementStatus" className="w-full">
              <option value={ALL}>All drives</option>
              {PLACEMENT_STATUSES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="placementBranch">Branch</Label>
            <NativeSelect value={branch} onValueChange={setBranch} id="placementBranch" className="w-full">
              <option value={ALL}>All branches</option>
              {PLACEMENT_BRANCHES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </NativeSelect>
          </div>
        </CardContent>
      </Card>
      <div className="flex justify-end">
        <a
          href={PLACEMENTS_SOURCE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[var(--control-height)] items-center gap-1.5 text-base font-extrabold text-cobalt-cta underline-offset-2 hover:underline"
        >
          Open source tracker
          <ExternalLink aria-hidden className="size-4" />
        </a>
      </div>

      {compared.length >= 2 ? (
        <PlacementsCompare compared={compared} onClear={() => setCompareKeys([])} />
      ) : compareKeys.length === 1 ? (
        <p className="font-medium text-cobalt-muted" aria-live="polite">
          Pick one more company to compare.
        </p>
      ) : null}

      <section aria-label="Company records" aria-live="polite" className="flex flex-col gap-3">
        {!placements.data ? (
          <Card className="glass">
            <CardContent className="">
              <p className="text-[length:var(--type-body)] font-medium text-cobalt-muted">
                {placements.isError
                  ? "Could not load company records. Please try again shortly."
                  : "Loading company records…"}
              </p>
            </CardContent>
          </Card>
        ) : visible.length === 0 ? (
          <Card className="glass">
            <CardContent className="flex flex-col items-start gap-3">
              <p className="text-[length:var(--type-body)] font-medium text-cobalt-muted">
                No company records match those filters.
              </p>
              <Button type="button" onClick={clearFilters}>
                Clear filters
              </Button>
            </CardContent>
          </Card>
        ) : (
          <AnimatedList className="grid gap-3.5">
            {visible.map((item, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: tracker records carry no stable id
              <ListItem key={`${item.companyName}-${item.role}-${index}`} index={index}>
                <RecordCard
                  item={item}
                  selected={compareKeys.includes(recordKey(item))}
                  onToggleCompare={() => toggleCompare(item)}
                />
              </ListItem>
            ))}
          </AnimatedList>
        )}
      </section>
    </section>
  );
}
