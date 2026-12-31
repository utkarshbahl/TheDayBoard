"use client";

// Placements (legacy placements.html + scripts/placements.js):
// Batch 2027 headline stats and company records from the live
// tracker, filterable by search/status/branch. Records render in
// load-more pages with the filtered total — every record stays
// reachable, nothing is capped. A failed refresh keeps the current
// data visible and only notes it.
import { ExternalLink } from "lucide-react";
import { useMemo, useState } from "react";
import { refreshStateText, StateLine } from "@/components/home/state-line";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  filterPlacements,
  formatLpa,
  formatStipend,
  formatUpdatedIst,
  PLACEMENT_BRANCHES,
  PLACEMENT_STATUSES,
  PLACEMENTS_SOURCE_URL,
  type PlacementRecord,
  type PlacementStats,
  usePlacements,
} from "@/lib/data/placements";

const PAGE_SIZE = 30;
const ALL = "all";

function StatsGrid({ stats }: { stats: PlacementStats }) {
  const cells: [string, string][] = [
    ["Students placed", stats.studentsPlaced?.toLocaleString("en-IN") ?? "—"],
    ["Placement rate", stats.placementPercentage === null ? "—" : `${stats.placementPercentage}%`],
    ["Unique companies", stats.totalUniqueCompanies?.toLocaleString("en-IN") ?? "—"],
    ["Avg. CTC secured", formatLpa(stats.averageCTCSecured)],
  ];
  return (
    <section aria-label="Placement statistics" className="grid w-full grid-cols-2 gap-3 lg:grid-cols-4">
      {cells.map(([label, value]) => (
        <Card key={label} className="glass">
          <CardContent className="flex flex-col gap-1 p-5">
            <span className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
              {label}
            </span>
            <strong className="text-2xl font-extrabold tracking-tight tabular-nums">{value}</strong>
          </CardContent>
        </Card>
      ))}
    </section>
  );
}

function RecordCard({ item }: { item: PlacementRecord }) {
  const fields: [string, string][] = [
    ["Type / branches", `${item.type ?? "—"} · ${item.eligibleBranches?.join(", ") || "All"}`],
    ["CTC", formatLpa(item.ctc)],
    ["Stipend", formatStipend(item.stipend)],
  ];
  return (
    <Card className="glass">
      <CardContent className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2 lg:grid-cols-[1.4fr_1.2fr_0.8fr_0.8fr_auto] lg:items-center">
        <div className="min-w-0">
          <strong className="block truncate text-base font-extrabold tracking-tight">
            {item.companyName}
          </strong>
          <span className="text-sm font-medium text-cobalt-muted">{item.role}</span>
        </div>
        {fields.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <span className="block text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">
              {label}
            </span>
            <b className="text-sm font-bold break-words">{value}</b>
          </div>
        ))}
        <Badge
          variant={item.status === "Completed" ? "default" : "secondary"}
          className="self-start lg:self-center"
        >
          {item.status}
        </Badge>
      </CardContent>
    </Card>
  );
}

export function PlacementsPage() {
  const placements = usePlacements();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState(ALL);
  const [branch, setBranch] = useState(ALL);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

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

  const clearFilters = () => {
    setSearch("");
    setStatus(ALL);
    setBranch(ALL);
  };
  const shown = visible.slice(0, visibleCount);

  return (
    <section className="wrap flex w-full flex-col gap-5 py-6 sm:py-8">
      <header>
        <p className="text-xs font-extrabold tracking-widest text-cobalt-muted uppercase">Batch 2027</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight sm:text-4xl">Placements</h1>
        <p className="mt-1 text-[15px] font-medium text-cobalt-muted">
          Live placement updates, companies, roles and compensation details.
        </p>
        {placements.data ? (
          <p className="mt-2 text-sm font-semibold text-cobalt-muted" aria-live="polite">
            Live data · updated {formatUpdatedIst(placements.data.fetchedAt)} IST
          </p>
        ) : placements.isError ? (
          <p className="mt-2 text-sm font-semibold text-cobalt-muted">Live tracker unavailable.</p>
        ) : (
          <p className="mt-2 text-sm font-semibold text-cobalt-muted">Loading live data…</p>
        )}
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
        <StatsGrid stats={placements.data.stats} />
      ) : (
        <Card className="glass">
          <CardContent className="p-6">
            <p className="text-[15px] font-medium text-cobalt-muted">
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

      <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr_auto] lg:items-end">
        <div className="grid gap-1.5">
          <Label htmlFor="placementSearch">Search</Label>
          <Input
            id="placementSearch"
            type="search"
            placeholder="Company or role"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="placementStatus">Status</Label>
          <Select
            value={status}
            onValueChange={(value) => {
              setStatus(value);
              setVisibleCount(PAGE_SIZE);
            }}
          >
            <SelectTrigger id="placementStatus" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All drives</SelectItem>
              {PLACEMENT_STATUSES.map((option) => (
                <SelectItem key={option} value={option}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="placementBranch">Branch</Label>
          <Select
            value={branch}
            onValueChange={(value) => {
              setBranch(value);
              setVisibleCount(PAGE_SIZE);
            }}
          >
            <SelectTrigger id="placementBranch" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All branches</SelectItem>
              {PLACEMENT_BRANCHES.map((option) => (
                <SelectItem key={option} value={option}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button asChild variant="secondary" className="w-full lg:w-auto">
          <a href={PLACEMENTS_SOURCE_URL} target="_blank" rel="noopener noreferrer">
            Open source tracker
            <ExternalLink aria-hidden />
          </a>
        </Button>
      </div>

      <section aria-label="Company records" aria-live="polite" className="flex flex-col gap-3">
        {!placements.data ? (
          <Card className="glass">
            <CardContent className="p-6">
              <p className="text-[15px] font-medium text-cobalt-muted">
                {placements.isError
                  ? "Could not load company records. Please try again shortly."
                  : "Loading company records…"}
              </p>
            </CardContent>
          </Card>
        ) : visible.length === 0 ? (
          <Card className="glass">
            <CardContent className="flex flex-col items-start gap-3 p-6">
              <p className="text-[15px] font-medium text-cobalt-muted">
                No company records match those filters.
              </p>
              <Button type="button" onClick={clearFilters}>
                Clear filters
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            {shown.map((item, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: tracker records carry no stable id
              <RecordCard key={`${item.companyName}-${item.role}-${index}`} item={item} />
            ))}
            <p className="text-sm font-semibold text-cobalt-muted">
              Showing {shown.length} of {visible.length} records
            </p>
            {shown.length < visible.length ? (
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
              >
                Load more records
              </Button>
            ) : null}
          </>
        )}
      </section>
    </section>
  );
}
