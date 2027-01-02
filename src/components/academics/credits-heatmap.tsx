"use client";

import dynamic from "next/dynamic";
/**
 * ECharts animated heatmap (tree-shaken echarts core + heatmap
 * only, lazy chunk): total credits per branch × semester from the
 * real curriculum data — ECharts' one distinct job here (Recharts
 * keeps standard bars, D3 the Placements brush, Visx sparklines).
 */
import * as React from "react";
import { Card, CardContent } from "@/components/ui/card";

const RoughFrame = dynamic(() => import("@/components/ui/rough-frame").then((m) => m.RoughFrame), {
  ssr: false,
});

import { CURRICULUM_ORDER, type Curriculum } from "@/lib/data/academics";

function semesterCredits(courses: readonly { credits: string }[]): number {
  return courses.reduce((sum, course) => sum + (Number.parseFloat(course.credits) || 0), 0);
}

export function CreditsHeatmap({ curriculum }: { curriculum: Curriculum }) {
  const hostRef = React.useRef<HTMLDivElement>(null);

  const { branches, semesters, cells, maxCredits } = React.useMemo(() => {
    const branches = CURRICULUM_ORDER.filter((branch) => curriculum[branch]);
    const semesterCount = Math.max(...branches.map((b) => curriculum[b].semesters.length), 0);
    const semesters = Array.from({ length: semesterCount }, (_, i) => `Sem ${i + 1}`);
    const cells: [number, number, number][] = [];
    let maxCredits = 0;
    branches.forEach((branch, y) => {
      curriculum[branch].semesters.forEach((semester, x) => {
        const credits = semesterCredits(semester.courses);
        maxCredits = Math.max(maxCredits, credits);
        cells.push([x, y, credits]);
      });
    });
    return { branches, semesters, cells, maxCredits };
  }, [curriculum]);

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let chart: { dispose(): void; resize(): void } | null = null;
    let cancelled = false;
    void (async () => {
      const [
        echarts,
        { HeatmapChart },
        { GridComponent, TooltipComponent, VisualMapComponent },
        { CanvasRenderer },
      ] = await Promise.all([
        import("echarts/core"),
        import("echarts/charts"),
        import("echarts/components"),
        import("echarts/renderers"),
      ]);
      if (cancelled) return;
      echarts.use([HeatmapChart, GridComponent, TooltipComponent, VisualMapComponent, CanvasRenderer]);
      const styles = getComputedStyle(document.documentElement);
      const cta = styles.getPropertyValue("--cobalt-cta").trim() || "#b4c5ff";
      const muted = styles.getPropertyValue("--cobalt-muted").trim() || "#a1a1aa";
      const instance = echarts.init(host, undefined, { renderer: "canvas" });
      chart = instance;
      instance.setOption({
        animationDuration: 700,
        tooltip: {
          formatter: (params: { value: [number, number, number] }) =>
            `${branches[params.value[1]]} · ${semesters[params.value[0]]}: ${params.value[2]} credits`,
        },
        grid: { left: 52, right: 16, top: 12, bottom: 52 },
        xAxis: {
          type: "category",
          data: semesters,
          axisLabel: { color: muted, fontWeight: 700 },
          splitArea: { show: false },
        },
        yAxis: {
          type: "category",
          data: branches,
          axisLabel: { color: muted, fontWeight: 700 },
          splitArea: { show: false },
        },
        visualMap: {
          min: 0,
          max: maxCredits || 1,
          calculable: false,
          orient: "horizontal",
          left: "center",
          bottom: 0,
          textStyle: { color: muted },
          inRange: { color: ["rgba(128,128,160,0.12)", cta] },
        },
        series: [
          {
            type: "heatmap",
            data: cells,
            label: { show: true, fontWeight: 700 },
            emphasis: { itemStyle: { shadowBlur: 8 } },
          },
        ],
      });
    })();
    const onResize = () => chart?.resize();
    window.addEventListener("resize", onResize);
    return () => {
      cancelled = true;
      window.removeEventListener("resize", onResize);
      chart?.dispose();
    };
  }, [branches, semesters, cells, maxCredits]);

  return (
    <Card className="glass">
      <CardContent className="grid gap-2">
        <RoughFrame label="Credits heatmap">
          <h2 className="text-lg font-extrabold tracking-tight">Credits heatmap</h2>
          <p className="text-sm font-medium text-cobalt-muted">
            Total credits each branch carries per semester — darker means a heavier semester. Tap a cell for
            the exact number.
          </p>
          <div
            ref={hostRef}
            role="img"
            aria-label={`Credits heatmap: ${branches.join(", ")} across ${semesters.length} semesters, heaviest ${maxCredits} credits.`}
            className="h-72 w-full min-w-0"
          />
        </RoughFrame>
      </CardContent>
    </Card>
  );
}
