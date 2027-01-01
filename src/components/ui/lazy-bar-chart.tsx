"use client";

// Recharts is ~400KB raw: pages whose chart is secondary (laundry
// queue/busy, placements compare) import THIS via next/dynamic so
// the chart library loads only when a chart actually renders,
// never in the page's first bundle (2027-01-01 speed fix).
import { Bar, BarChart, LabelList, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { CHART } from "@/components/ui/chart";

export interface LazyBarDatum {
  label: string;
  value: number;
}

export function LazyBarChart({
  data,
  height,
  valueSuffix = "",
}: {
  data: LazyBarDatum[];
  height: number;
  valueSuffix?: string;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={CHART.margin} barCategoryGap="35%">
        <XAxis dataKey="label" axisLine={false} tickLine={false} tick={CHART.tick} />
        <YAxis hide domain={[0, "dataMax"]} />
        <Bar
          dataKey="value"
          fill={CHART.barFill}
          background={CHART.barBackground}
          radius={CHART.barRadiusTop}
          isAnimationActive={false}
        >
          <LabelList
            dataKey="value"
            position="top"
            formatter={(value: unknown) =>
              valueSuffix
                ? Number(value ?? 0)
                  ? `${Number(value)}${valueSuffix}`
                  : "—"
                : String(value ?? "")
            }
            style={CHART.labelStyle}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
