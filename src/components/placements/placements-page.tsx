"use client";

// Placements (legacy placements.html + scripts/placements.js):
// Batch 2027 headline stats and company records from the live
// tracker, filterable by search/status/branch. Every matching
// record renders, exactly like legacy — no paging.
// A failed refresh keeps the current data visible and only notes it.
import { ExternalLink } from "lucide-react";
import { useMemo, useState } from "react";
import { Bar, BarChart, LabelList, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { CHART } from "@/components/ui/chart";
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
  const cells: [string, string][] = [
    ["Students placed", stats.studentsPlaced?.toLocaleString("en-IN") ?? "—"],
    ["Placement rate", stats.placementPercentage === null ? "—" : `${stats.placementPercentage}%`],
    ["Unique companies", stats.totalUniqueCompanies?.toLocaleString("en-IN") ?? "—"],
    ["Avg. CTC secured", formatLpa(stats.averageCTCSecured)],
  ];
  return (
    <section aria-label="Placement statistics" className="grid w-full grid-cols-2 gap-3 wide:grid-cols-4">
      {cells.map(([label, value]) => (
        <Card key={label} className="glass">
          <CardContent className="flex flex-col gap-1 p-4.5">
            <span className="text-[length:var(--type-caption)] font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-muted uppercase">
              {label}
            </span>
            <strong className="text-[length:var(--type-stat)] font-extrabold tracking-tight tabular-nums">
              {value}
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
          <div key={label} className={fieldIndex === 0 ? "col-span-3 min-w-0 compact:col-span-1" : "min-w-0"}>
            <span className="block text-xs font-extrabold tracking-[length:var(--tracking-label)] text-cobalt-muted uppercase">
              {label}
            </span>
            <b className="text-sm font-bold break-words">{value}</b>
          </div>
        ))}
        <Badge
          variant="secondary"
          className={
            item.status === "Completed"
              ? "self-end justify-self-end border-transparent bg-cobalt-cta text-[length:var(--type-caption)] font-extrabold text-cobalt-cta-ink wide:self-center"
              : "self-end justify-self-end text-[length:var(--type-caption)] font-extrabold text-cobalt-text wide:self-center"
          }
        >
          {item.status}
        </Badge>
        <Button
          type="button"
          variant={selected ? "primary" : "secondary"}
          size="compact"
          aria-pressed={selected}
          className="col-span-3 justify-self-start compact:col-span-2 wide:col-span-1 wide:justify-self-end"
          onClick={onToggleCompare}
        >
          {selected ? "In compare" : "Compare"}
        </Button>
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
    <section className="wrap flex flex-col gap-5 page-shell">
      <header>
        <p className="kicker">{PLACEMENTS_BATCH}</p>
        <h1 className="mt-1 text-[length:var(--page-title-size)] leading-[var(--leading-display)] font-extrabold tracking-[length:var(--tracking-tight)]">
          Placements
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
        <StatsGrid stats={placements.data.stats} />
      ) : (
        <Card className="glass">
          <CardContent className="p-6">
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
        <CardContent className="grid w-full grid-cols-1 gap-3 p-4.5 compact:grid-cols-2 wide:grid-cols-[var(--grid-placement-row)] wide:items-end">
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
            <Select value={status} onValueChange={setStatus}>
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
            <Select value={branch} onValueChange={setBranch}>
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
          <a
            href={PLACEMENTS_SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-1.5 self-center text-base font-extrabold underline-offset-2 hover:underline wide:justify-self-end"
          >
            Open source tracker
            <ExternalLink aria-hidden className="size-4" />
          </a>
        </CardContent>
      </Card>

      {compared.length >= 2 ? (
        <Card className="glass">
          <CardContent className="grid gap-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-extrabold tracking-tight">Compare companies</h2>
              <Button type="button" variant="secondary" size="compact" onClick={() => setCompareKeys([])}>
                Clear compare
              </Button>
            </div>
            <div
              role="img"
              aria-label={`CTC comparison: ${compared.map((item) => `${item.companyName} ${formatLpa(item.ctc)}`).join(", ")}`}
            >
              <ResponsiveContainer width="100%" height={176}>
                <BarChart
                  data={compared.map((item) => ({ company: item.companyName, ctc: item.ctc ?? 0 }))}
                  margin={CHART.margin}
                  barCategoryGap="30%"
                >
                  <XAxis
                    dataKey="company"
                    axisLine={false}
                    tickLine={false}
                    tick={CHART.tick}
                  />
                  <YAxis hide />
                  <Bar
                    dataKey="ctc"
                    fill={CHART.barFill}
                    background={CHART.barBackground}
                    radius={CHART.barRadiusTop}
                    isAnimationActive={false}
                  >
                    <LabelList
                      dataKey="ctc"
                      position="top"
                      formatter={(value) => (Number(value ?? 0) ? `${Number(value)} LPA` : "—")}
                      style={CHART.labelStyle}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th scope="col">Company</th>
                    <th scope="col">Role</th>
                    <th scope="col">CTC</th>
                    <th scope="col">Stipend</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {compared.map((item) => (
                    <tr key={recordKey(item)} className="border-b border-border/60 last:border-0">
                      <th scope="row" className="font-extrabold">
                        {item.companyName}
                      </th>
                      <td>{item.role}</td>
                      <td>{formatLpa(item.ctc)}</td>
                      <td>{formatStipend(item.stipend)}</td>
                      <td>{item.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : compareKeys.length === 1 ? (
        <p className="font-medium text-cobalt-muted" aria-live="polite">
          Pick one more company to compare.
        </p>
      ) : null}

      <section aria-label="Company records" aria-live="polite" className="flex flex-col gap-3">
        {!placements.data ? (
          <Card className="glass">
            <CardContent className="p-6">
              <p className="text-[length:var(--type-body)] font-medium text-cobalt-muted">
                {placements.isError
                  ? "Could not load company records. Please try again shortly."
                  : "Loading company records…"}
              </p>
            </CardContent>
          </Card>
        ) : visible.length === 0 ? (
          <Card className="glass">
            <CardContent className="flex flex-col items-start gap-3 p-6">
              <p className="text-[length:var(--type-body)] font-medium text-cobalt-muted">
                No company records match those filters.
              </p>
              <Button type="button" onClick={clearFilters}>
                Clear filters
              </Button>
            </CardContent>
          </Card>
        ) : (
          visible.map((item, index) => (
            <RecordCard
              // biome-ignore lint/suspicious/noArrayIndexKey: tracker records carry no stable id
              key={`${item.companyName}-${item.role}-${index}`}
              item={item}
              selected={compareKeys.includes(recordKey(item))}
              onToggleCompare={() => toggleCompare(item)}
            />
          ))
        )}
      </section>
    </section>
  );
}
