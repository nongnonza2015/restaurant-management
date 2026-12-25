"use client";

import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { bahtWhole } from "@/lib/format";
import type { WeekdaySales } from "@/lib/weekday-sales";

// The last 28 days in the brand green, the 28 days before them in grey: context, not a second subject.
const CURRENT = "#0f7a5a", PREVIOUS = "#94a3b8";
const TEXT = "#64748b", GRID = "#e2e8f0";
const whole = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat("th-TH", { notation: "compact", maximumFractionDigits: 1 });

type Point = { label: string; short: string; current: number | null; previous: number | null; currentDays: number; previousDays: number; cap: string };

const NAMES = { current: "28 วันล่าสุด", previous: "28 วันก่อนหน้า" };

function WeekdayTooltip({ active, payload }: { active?: boolean; payload?: readonly { payload?: Point }[] }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm shadow-md">
      <p className="font-medium text-slate-900">วัน{point.label}</p>
      {(["current", "previous"] as const).map((key) => {
        const value = point[key];
        return (
          <p key={key} className="flex items-center gap-2 text-slate-600">
            <span aria-hidden="true" className="h-0.5 w-3" style={{ background: key === "current" ? CURRENT : PREVIOUS }} />
            <strong className="tabular-nums text-slate-900">{value === null ? "ข้อมูลยังไม่พอ" : bahtWhole.format(value)}</strong>
            <span className="text-xs">{NAMES[key]} ({point[`${key}Days`]} วัน)</span>
          </p>
        );
      })}
    </div>
  );
}

/** Average sales per open day, Monday to Sunday. `named` are the weekdays that get their amount written on the bar. */
export function WeekdayChart({ days, named }: { days: readonly WeekdaySales[]; named: readonly string[] }) {
  const data: Point[] = days.map(({ label, short, current, previous }) => ({
    label, short, current: current.average, previous: previous.average, currentDays: current.days, previousDays: previous.days,
    cap: named.includes(label) && current.average !== null ? bahtWhole.format(current.average) : "",
  }));
  // One style along the axis: 800 / 1,600, or 10K / 20K once it gets that far.
  const axis = Math.max(...data.map((day) => Math.max(day.current ?? 0, day.previous ?? 0))) < 10_000 ? whole : compact;
  return (
    <figure>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700">
        {(["previous", "current"] as const).map((key) => (
          <span key={key} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-3 rounded-sm" style={{ background: key === "current" ? CURRENT : PREVIOUS }} />
            {NAMES[key]}
          </span>
        ))}
      </figcaption>
      <div className="mt-2 h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 20, right: 16, bottom: 4, left: 0 }} barGap={2} barCategoryGap="20%"
            title="ยอดขายเฉลี่ยต่อวันที่เปิดขาย แยกตามวันในสัปดาห์">
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="short" interval={0} tickLine={false} axisLine={{ stroke: GRID }} tick={{ fill: TEXT, fontSize: 12 }} />
            <YAxis tickLine={false} axisLine={false} width={48} tick={{ fill: TEXT, fontSize: 12 }} tickFormatter={(value: number) => axis.format(value)} />
            <Tooltip cursor={{ fill: "#f1f5f9" }} content={<WeekdayTooltip />} />
            <Bar dataKey="previous" fill={PREVIOUS} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            <Bar dataKey="current" fill={CURRENT} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false}>
              <LabelList dataKey="cap" position="top" style={{ fill: "#1e293b", fontSize: 12, fontWeight: 600 }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
