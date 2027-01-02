"use client";

/**
 * D3 interactive CTC chart (tree-shaken d3-scale/d3-brush/
 * d3-selection/d3-array only, lazy chunk): every company with a CTC
 * as a bar; drag a brush across a CTC range to highlight companies
 * in it and read the count — the interaction Recharts bars don't
 * give. Real tracker data only, touch usable, Cobalt tokens.
 */
import { max } from "d3-array";
import { brushX } from "d3-brush";
import { scaleBand, scaleLinear } from "d3-scale";
import { select } from "d3-selection";
import * as React from "react";

export interface CtcDatum {
  label: string;
  value: number;
}

export function CtcBrushChart({ data }: { data: readonly CtcDatum[] }) {
  const hostRef = React.useRef<HTMLDivElement>(null);
  const [range, setRange] = React.useState<[number, number] | null>(null);
  const sorted = React.useMemo(
    () =>
      [...data]
        .filter((d) => d.value > 0)
        .sort((a, b) => b.value - a.value)
        .slice(0, 40),
    [data],
  );
  const inRange = range ? sorted.filter((d) => d.value >= range[0] && d.value <= range[1]) : sorted;

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host || !sorted.length) return;
    const width = host.clientWidth || 720;
    const height = 220;
    const margin = { top: 26, right: 16, bottom: 34, left: 16 };
    const x = scaleBand<string>()
      .domain(sorted.map((d) => d.label))
      .range([margin.left, width - margin.right])
      .padding(0.25);
    const y = scaleLinear()
      .domain([0, max(sorted, (d) => d.value) ?? 1])
      .range([height - margin.bottom, margin.top]);
    const styles = getComputedStyle(document.documentElement);
    const cta = styles.getPropertyValue("--cobalt-cta").trim() || "#b4c5ff";
    const muted = styles.getPropertyValue("--cobalt-muted").trim() || "#a1a1aa";

    const svg = select(host)
      .html("")
      .append("svg")
      .attr("viewBox", `0 0 ${width} ${height}`)
      .attr("class", "block h-auto w-full max-w-full")
      .attr("role", "img")
      .attr(
        "aria-label",
        `CTC by company, highest ${sorted[0]?.label} ${sorted[0]?.value} LPA. Drag to brush a CTC range.`,
      );

    const bars = svg
      .selectAll("rect")
      .data(sorted)
      .join("rect")
      .attr("x", (d) => x(d.label) ?? 0)
      .attr("y", (d) => y(d.value))
      .attr("width", x.bandwidth())
      .attr("height", (d) => y(0) - y(d.value))
      .attr("rx", 4)
      .attr("fill", cta)
      .attr("opacity", 0.9);
    bars.append("title").text((d) => `${d.label}: ${d.value} LPA`);

    svg
      .selectAll("text.ctc-value")
      .data(sorted.slice(0, 8))
      .join("text")
      .attr("class", "ctc-value")
      .attr("x", (d) => (x(d.label) ?? 0) + x.bandwidth() / 2)
      .attr("y", (d) => y(d.value) - 5)
      .attr("text-anchor", "middle")
      .attr("fill", muted)
      .attr("font-size", 11)
      .attr("font-weight", 700)
      .text((d) => d.value);

    const brush = brushX()
      .extent([
        [margin.left, margin.top],
        [width - margin.right, height - margin.bottom],
      ])
      .on("brush end", (event: { selection: [number, number] | null }) => {
        if (!event.selection) {
          setRange(null);
          bars.attr("opacity", 0.9);
          return;
        }
        const [x0, x1] = event.selection;
        const picked = sorted.filter((d) => {
          const centre = (x(d.label) ?? 0) + x.bandwidth() / 2;
          return centre >= x0 && centre <= x1;
        });
        bars.attr("opacity", (d) => (picked.includes(d) ? 1 : 0.18));
        if (picked.length) {
          const values = picked.map((d) => d.value);
          setRange([Math.min(...values), Math.max(...values)]);
        }
      });
    svg.append("g").call(brush as never);
    const observer = new ResizeObserver(() => {
      if (host.clientWidth && Math.abs(host.clientWidth - width) > 8) setRange((r) => r);
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [sorted]);

  if (!sorted.length) return null;
  return (
    <div className="grid gap-2">
      <div ref={hostRef} className="min-w-0 touch-pan-y overflow-hidden" />
      <p aria-live="polite" className="text-sm font-medium text-cobalt-muted">
        {range
          ? `${inRange.length} compan${inRange.length === 1 ? "y" : "ies"} between ${range[0]} and ${range[1]} LPA: ${inRange.map((d) => d.label).join(", ")}. Tap outside the brush to clear.`
          : "Drag across the bars to highlight a CTC range."}
      </p>
    </div>
  );
}
