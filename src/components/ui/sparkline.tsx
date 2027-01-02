"use client";

/**
 * Visx sparkline — its one job: tiny real-data trend lines (here the
 * semester SGPA trend beside the Recharts bars). Tree-shaken
 * @visx/shape + @visx/scale, lazy chunk via dynamic import at the
 * call site, fixed size so no layout shift.
 */
import { scaleLinear } from "@visx/scale";
import { LinePath } from "@visx/shape";

export function Sparkline({
  values,
  label,
  width = 160,
  height = 44,
}: {
  values: readonly number[];
  label: string;
  width?: number;
  height?: number;
}) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const x = scaleLinear({ domain: [0, values.length - 1], range: [4, width - 4] });
  const y = scaleLinear({ domain: [min === max ? min - 1 : min, max], range: [height - 5, 5] });
  const points = values.map((value, index) => ({ x: x(index), y: y(value) }));
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
      className="shrink-0"
    >
      <LinePath
        data={points}
        x={(point) => point.x}
        y={(point) => point.y}
        stroke="var(--cobalt-cta)"
        strokeWidth={2.5}
        strokeLinecap="round"
      />
      {points.map((point, index) => (
        <circle
          // biome-ignore lint/suspicious/noArrayIndexKey: sparkline points are positional
          key={index}
          cx={point.x}
          cy={point.y}
          r={3}
          fill="var(--cobalt-cta)"
        />
      ))}
    </svg>
  );
}
