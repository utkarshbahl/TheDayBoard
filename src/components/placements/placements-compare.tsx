"use client";

/**
 * Placements compare card — loaded only when two companies are
 * picked (2027-01-02 first-load trim). Same resizable split, same
 * chart, same table.
 */
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatLpa, formatStipend, type PlacementRecord } from "@/lib/data/placements";

const LazyBarChart = dynamic(() => import("@/components/ui/lazy-bar-chart").then((m) => m.LazyBarChart), {
  ssr: false,
  loading: () => <div aria-hidden className="h-[var(--dimension-compare)]" />,
});
const ResizableCompare = dynamic(
  () => import("@/components/ui/resizable-compare").then((m) => m.ResizableCompare),
  { ssr: false },
);

const recordKey = (item: PlacementRecord) =>
  `${item.companyName}::${item.role}::${item.ctc ?? ""}::${item.stipend ?? ""}::${item.status}`;

export function PlacementsCompare({
  compared,
  onClear,
}: {
  compared: PlacementRecord[];
  onClear: () => void;
}) {
  return (
    <Card className="glass">
      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-extrabold tracking-tight">Compare companies</h2>
          <Button type="button" variant="secondary" size="compact" onClick={onClear}>
            Clear compare
          </Button>
        </div>
        <ResizableCompare
          label="Compare companies"
          left={
            <div
              role="img"
              aria-label={`CTC comparison: ${compared.map((item) => `${item.companyName} ${formatLpa(item.ctc)}`).join(", ")}`}
            >
              <LazyBarChart
                height={160}
                valueSuffix=" LPA"
                data={compared.map((item) => ({ label: item.companyName, value: item.ctc ?? 0 }))}
              />
            </div>
          }
          right={
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-[length:var(--type-caption)] [&_td]:py-1.5 [&_td]:pr-3 [&_th]:py-1.5 [&_th]:pr-3">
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
          }
        />
      </CardContent>
    </Card>
  );
}
