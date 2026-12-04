"use client";

import { useMemo, useState } from "react";
import clsx from "clsx";
import { MarketingDailyPoint } from "@/lib/types";

type MetricKey = "sent" | "opens" | "clicks" | "auto_replies";

const METRIC_META: Record<
  MetricKey,
  { label: string; color: string; gradId: string; activeBtn: string }
> = {
  sent: {
    label: "Emails Sent",
    color: "#c31432",
    gradId: "mktSentGrad",
    activeBtn: "bg-white text-primary-600 shadow-xs",
  },
  opens: {
    label: "Email Opens",
    color: "#10b981",
    gradId: "mktOpensGrad",
    activeBtn: "bg-white text-emerald-600 shadow-xs",
  },
  clicks: {
    label: "Link Clicks",
    color: "#2563eb",
    gradId: "mktClicksGrad",
    activeBtn: "bg-white text-blue-600 shadow-xs",
  },
  auto_replies: {
    label: "Auto-Replies",
    color: "#d97706",
    gradId: "mktAutoGrad",
    activeBtn: "bg-white text-amber-700 shadow-xs",
  },
};

export function MarketingTrendChart({
  data,
  height = 230,
  className,
}: {
  data: MarketingDailyPoint[];
  height?: number;
  className?: string;
}) {
  const [metric, setMetric] = useState<MetricKey>("opens");
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const meta = METRIC_META[metric];

  const points = useMemo(() => {
    if (!data || data.length === 0) return [];
    return data.map((d) => ({ ...d, value: d[metric] }));
  }, [data, metric]);

  const { maxValue, svgPoints, areaPath, linePath } = useMemo(() => {
    if (points.length === 0) {
      return { maxValue: 0, svgPoints: [], areaPath: "", linePath: "" };
    }

    const max = Math.max(1, ...points.map((p) => p.value));
    const paddingX = 20;
    const paddingY = 22;
    const chartWidth = 700;
    const usableWidth = chartWidth - paddingX * 2;
    const usableHeight = height - paddingY * 2;

    const coords = points.map((p, i) => {
      const x =
        points.length === 1
          ? paddingX + usableWidth / 2
          : paddingX + (i / (points.length - 1)) * usableWidth;
      const y = paddingY + (1 - p.value / max) * usableHeight;
      return { x, y, raw: p };
    });

    if (coords.length === 1) {
      const c = coords[0];
      return {
        maxValue: max,
        svgPoints: coords,
        areaPath: `M ${paddingX},${height} L ${c.x},${c.y} L ${chartWidth - paddingX},${height} Z`,
        linePath: `M ${paddingX},${c.y} L ${chartWidth - paddingX},${c.y}`,
      };
    }

    let line = `M ${coords[0].x},${coords[0].y}`;
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1];
      const curr = coords[i];
      const cpX = prev.x + (curr.x - prev.x) / 2;
      line += ` C ${cpX},${prev.y} ${cpX},${curr.y} ${curr.x},${curr.y}`;
    }

    const first = coords[0];
    const last = coords[coords.length - 1];
    const area = `${line} L ${last.x},${height - 8} L ${first.x},${height - 8} Z`;

    return { maxValue: max, svgPoints: coords, areaPath: area, linePath: line };
  }, [points, height]);

  const activePoint = hoverIndex !== null && svgPoints[hoverIndex] ? svgPoints[hoverIndex] : null;

  return (
    <div className={clsx("flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-surface-sunken p-0.5">
          {(Object.keys(METRIC_META) as MetricKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setMetric(key)}
              className={clsx(
                "rounded-md px-2.5 py-1 text-[11.5px] font-semibold transition-all cursor-pointer",
                metric === key ? METRIC_META[key].activeBtn : "text-ink-muted hover:text-ink",
              )}
            >
              {METRIC_META[key].label}
            </button>
          ))}
        </div>

        {activePoint && (
          <div className="flex items-center gap-2 rounded-md bg-ink px-2.5 py-1 text-xs text-white shadow-md">
            <span className="font-medium text-white/75">{activePoint.raw.label}:</span>
            <span className="font-bold tnum">
              {activePoint.raw.sent} sent · {activePoint.raw.opens} opens · {activePoint.raw.clicks} clicks · {activePoint.raw.auto_replies} auto
            </span>
          </div>
        )}
      </div>

      <div className="relative w-full overflow-hidden" style={{ height }}>
        {points.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs text-ink-faint">
            No marketing activity recorded in this date range
          </div>
        ) : (
          <svg
            key={`${metric}-${points.length}-${maxValue}`}
            viewBox={`0 0 700 ${height}`}
            className="h-full w-full overflow-visible"
            preserveAspectRatio="none"
            onMouseLeave={() => setHoverIndex(null)}
          >
            <defs>
              <linearGradient id="mktSentGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#c31432" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#c31432" stopOpacity="0.0" />
              </linearGradient>
              <linearGradient id="mktOpensGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10b981" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
              </linearGradient>
              <linearGradient id="mktClicksGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2563eb" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#2563eb" stopOpacity="0.0" />
              </linearGradient>
              <linearGradient id="mktAutoGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#d97706" stopOpacity="0.24" />
                <stop offset="100%" stopColor="#d97706" stopOpacity="0.0" />
              </linearGradient>
            </defs>

            {[0.25, 0.5, 0.75, 1].map((p) => {
              const y = 22 + (1 - p) * (height - 44);
              return (
                <line
                  key={p}
                  x1="20"
                  y1={y}
                  x2="680"
                  y2={y}
                  stroke="#e2e8f0"
                  strokeWidth="1"
                  strokeDasharray="4 4"
                />
              );
            })}

            <path d={areaPath} fill={`url(#${meta.gradId})`} />
            <path
              d={linePath}
              fill="none"
              stroke={meta.color}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {svgPoints.map((pt, i) => {
              const isHovered = hoverIndex === i;
              const colWidth = 700 / svgPoints.length;
              return (
                <g key={pt.raw.date}>
                  <rect
                    x={pt.x - colWidth / 2}
                    y={0}
                    width={colWidth}
                    height={height}
                    fill="transparent"
                    className="cursor-pointer"
                    onMouseEnter={() => setHoverIndex(i)}
                  />
                  {isHovered && (
                    <line
                      x1={pt.x}
                      y1={14}
                      x2={pt.x}
                      y2={height - 14}
                      stroke={meta.color}
                      strokeWidth="1.5"
                      strokeDasharray="3 3"
                    />
                  )}
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={isHovered ? 5.5 : svgPoints.length <= 16 ? 3 : 0}
                    fill="#ffffff"
                    stroke={meta.color}
                    strokeWidth={isHovered ? 3 : 2}
                  />
                </g>
              );
            })}
          </svg>
        )}
      </div>

      {svgPoints.length > 0 && (
        <div className="flex items-center justify-between px-3 text-[11px] font-medium text-ink-muted">
          <span>{svgPoints[0]?.raw.label}</span>
          {svgPoints.length > 2 && (
            <span>{svgPoints[Math.floor(svgPoints.length / 2)]?.raw.label}</span>
          )}
          <span>{svgPoints[svgPoints.length - 1]?.raw.label}</span>
        </div>
      )}
    </div>
  );
}
