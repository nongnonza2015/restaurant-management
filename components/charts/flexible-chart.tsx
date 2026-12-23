"use client";

import { useId, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export type ChartDatum = { label: string; value: number };

/**
 * bar    = ranked horizontal bars (compare parts, largest first)
 * pie    = share of a whole (folds the tail into "อื่น ๆ")
 * column = vertical bars over time
 * line   = trend over time
 */
export type ChartKind = "bar" | "pie" | "column" | "line";

type LabelType = "text" | "month" | "day";

const KIND_LABELS: Record<ChartKind, string> = {
  bar: "แท่งแนวนอน",
  pie: "วงกลม",
  column: "แท่ง",
  line: "เส้น",
};

// Categorical order starts with the brand emerald, then hues that stay apart from it
// (orange, blue, amber, pink, violet, cyan). Colour follows the entity's position in
// the data, never re-cycled.
const SERIES = ["#0f7a5a", "#f47230", "#257de0", "#f2a600", "#ee7fac", "#6a4ce2", "#0e9fbc"];
const OTHER_COLOR = "#a3a3a3";
const SINGLE_HUE = "#0f7a5a";
const TEXT_PRIMARY = "#1e293b";
const TEXT_SECONDARY = "#64748b";
const GRID = "#e2e8f0";
const EMPHASIS = "#008a17";
const DEEMPHASIS = "#94a3b8";

const baht = new Intl.NumberFormat("th-TH", { style: "currency", currency: "THB", maximumFractionDigits: 2 });
const plainNumber = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 2 });
const bahtShort = new Intl.NumberFormat("th-TH", { notation: "compact", maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("th-TH", { style: "percent", maximumFractionDigits: 1 });
/** Share of the total. Nothing to divide (every value is 0) is a dash, not "NaN%". */
const shareText = (value: number, total: number) => (total > 0 ? percent.format(value / total) : "—");
const thaiMonth = new Intl.DateTimeFormat("th-TH", { month: "short", year: "2-digit", timeZone: "UTC" });
const thaiDay = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", timeZone: "UTC" });

function formatLabel(label: string, type: LabelType) {
  if (type === "text" || !/^\d{4}-\d{2}-\d{2}$/.test(label)) return label;
  const date = new Date(`${label}T00:00:00Z`);
  return (type === "month" ? thaiMonth : thaiDay).format(date);
}

/** Keep the largest `keep` items and fold the rest into one "อื่น ๆ" item. */
function foldTail(data: ChartDatum[], keep: number): ChartDatum[] {
  if (data.length <= keep + 1) return data;
  const head = data.slice(0, keep);
  const rest = data.slice(keep).reduce((sum, d) => sum + d.value, 0);
  return [...head, { label: `อื่น ๆ (${data.length - keep} รายการ)`, value: rest }];
}

type TooltipPayload = { payload?: ChartDatum & { display?: string } };

function ChartTooltip({ active, payload, total, suffix = "", format = (v: number) => baht.format(v) }: {
  active?: boolean;
  payload?: TooltipPayload[];
  total: number;
  suffix?: string;
  format?: (value: number) => string;
}) {
  const item = payload?.[0]?.payload;
  if (!active || !item) return null;
  return (
    <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm shadow-md">
      <p className="font-medium text-slate-900">{item.display ?? item.label}</p>
      <p className="tabular-nums text-slate-700">{format(item.value)}{suffix}</p>
      {total > 0 && <p className="text-xs text-slate-500">{percent.format(item.value / total)} ของทั้งหมด</p>}
    </div>
  );
}

export function FlexibleChart({
  title,
  description,
  data,
  kinds,
  defaultKind,
  labelType = "text",
  emptyText = "ยังไม่มีข้อมูลในช่วงนี้",
  measure = "amount",
  valueSuffix = "",
  highlightFirst = false,
  unit,
}: {
  title: string;
  description?: string;
  data: ChartDatum[];
  kinds: ChartKind[];
  defaultKind?: ChartKind;
  labelType?: LabelType;
  emptyText?: string;
  /** amount = parts of a total (shows share %); rate = prices per unit (no share, no folding) */
  measure?: "amount" | "rate";
  valueSuffix?: string;
  /** Emphasis: colour the first bar (e.g. the cheapest) and grey the rest. */
  highlightFirst?: boolean;
  /** Show plain numbers with this unit (e.g. "จาน") instead of baht. */
  unit?: string;
}) {
  const fmt = (value: number) => (unit ? `${plainNumber.format(value)} ${unit}` : baht.format(value));
  const [selectedKind, setKind] = useState<ChartKind>(defaultKind ?? kinds[0]);
  const kind = kinds.includes(selectedKind) ? selectedKind : kinds[0];
  const [showTable, setShowTable] = useState(false);
  const headingId = useId();

  const clean = useMemo(
    () => data
      .map((d) => ({ label: d.label, value: Number(d.value) }))
      .filter((d) => Number.isFinite(d.value) && (kind === "line" || kind === "column" || d.value > 0)),
    [data, kind]
  );
  const isRate = measure === "rate";
  const total = isRate ? 0 : clean.reduce((sum, d) => sum + d.value, 0);

  const shown = useMemo(() => {
    const folded = isRate ? clean : kind === "pie" ? foldTail(clean, 6) : kind === "bar" ? foldTail(clean, 9) : clean;
    return folded.map((d) => ({ ...d, display: formatLabel(d.label, labelType) }));
  }, [clean, kind, labelType, isRate]);

  const barColor = (index: number, label: string) =>
    label.startsWith("อื่น ๆ") ? OTHER_COLOR : highlightFirst ? (index === 0 ? EMPHASIS : DEEMPHASIS) : SINGLE_HUE;

  const colorFor = (index: number, label: string) =>
    label.startsWith("อื่น ๆ") ? OTHER_COLOR : SERIES[index % SERIES.length];

  return (
    <section aria-labelledby={headingId} className="lablarr-panel min-w-0 space-y-4 rounded-2xl p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id={headingId} className="text-lg font-semibold text-slate-900">{title}</h2>
          {description && <p className="mt-1 text-sm text-slate-600">{description}</p>}
        </div>
        <div className="flex flex-wrap gap-1 rounded-xl bg-[#eef3e9] p-1" role="group" aria-label="เลือกรูปแบบกราฟ">
          {kinds.length > 1 && kinds.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => { setKind(k); setShowTable(false); }}
              aria-pressed={!showTable && kind === k}
              className={`min-h-9 rounded-lg px-3 py-1.5 text-sm font-medium ${!showTable && kind === k
                ? "bg-emerald-800 text-white shadow-sm"
                : "text-emerald-950 hover:bg-white"}`}
            >
              {KIND_LABELS[k]}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setShowTable((v) => !v)}
            aria-pressed={showTable}
            className={`min-h-9 rounded-lg px-3 py-1.5 text-sm font-medium ${showTable
              ? "bg-emerald-800 text-white shadow-sm"
              : "text-emerald-950 hover:bg-white"}`}
          >
            ตาราง
          </button>
        </div>
      </div>

      {clean.length === 0 ? (
        <p className="rounded-lg bg-slate-50 p-6 text-center text-sm text-slate-600">{emptyText}</p>
      ) : showTable ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" aria-label={title}>
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th scope="col" className="px-3 py-2 text-left">รายการ</th>
                <th scope="col" className="px-3 py-2 text-right">{isRate ? "ราคา" : unit ? "จำนวน" : "จำนวนเงิน"}</th>
                {!isRate && <th scope="col" className="px-3 py-2 text-right">สัดส่วน</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {clean.map((d) => (
                <tr key={d.label}>
                  <th scope="row" className="px-3 py-2 text-left font-medium">{formatLabel(d.label, labelType)}</th>
                  <td className="px-3 py-2 text-right">{fmt(d.value)}{valueSuffix}</td>
                  {!isRate && <td className="px-3 py-2 text-right">{shareText(d.value, total)}</td>}
                </tr>
              ))}
              {!isRate && <tr className="bg-slate-50 font-semibold">
                <th scope="row" className="px-3 py-2 text-left">รวม</th>
                <td className="px-3 py-2 text-right">{fmt(total)}</td>
                <td className="px-3 py-2 text-right">{shareText(total, total)}</td>
              </tr>}
            </tbody>
          </table>
        </div>
      ) : kind === "pie" ? (
        <div className="grid items-center gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={shown}
                  dataKey="value"
                  nameKey="display"
                  innerRadius="0%"
                  outerRadius="90%"
                  stroke="#ffffff"
                  strokeWidth={2}
                  isAnimationActive={false}
                >
                  {shown.map((d, i) => <Cell key={d.label} fill={colorFor(i, d.label)} />)}
                </Pie>
                <Tooltip content={<ChartTooltip total={total} suffix={valueSuffix} format={fmt} />} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <ul className="space-y-2 text-sm">
            {shown.map((d, i) => (
              <li key={d.label} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-2">
                <span aria-hidden className="h-3 w-3 shrink-0 translate-y-0.5 rounded-sm" style={{ background: colorFor(i, d.label) }} />
                <span className="text-slate-800 [overflow-wrap:anywhere]">{d.display}</span>
                <span className="text-right tabular-nums font-medium text-slate-900">{fmt(d.value)}</span>
                <span aria-hidden />
                <span className="col-span-2 text-xs tabular-nums text-slate-500">{shareText(d.value, total)} ของทั้งหมด</span>
              </li>
            ))}
          </ul>
        </div>
      ) : kind === "bar" ? (
        <div style={{ height: Math.max(120, shown.length * 40 + 24) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={shown} layout="vertical" margin={{ top: 4, right: valueSuffix ? 120 : 96, bottom: 4, left: 4 }} barCategoryGap={8}>
              <CartesianGrid horizontal={false} stroke={GRID} />
              <XAxis type="number" hide domain={[0, "dataMax"]} />
              <YAxis
                type="category"
                dataKey="display"
                width={150}
                tickLine={false}
                axisLine={false}
                tick={{ fill: TEXT_PRIMARY, fontSize: 13 }}
              />
              <Tooltip cursor={{ fill: "#f1f5f9" }} content={<ChartTooltip total={total} suffix={valueSuffix} format={fmt} />} />
              <Bar dataKey="value" fill={SINGLE_HUE} radius={[0, 4, 4, 0]} maxBarSize={26} isAnimationActive={false}>
                {shown.map((d, i) => <Cell key={d.label} fill={barColor(i, d.label)} />)}
                <LabelList
                  dataKey="value"
                  position="right"
                  formatter={(v: unknown) => fmt(Number(v)) + valueSuffix}
                  style={{ fill: TEXT_SECONDARY, fontSize: 12 }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            {kind === "column" ? (
              <BarChart data={shown} margin={{ top: 12, right: 8, bottom: 4, left: 8 }}>
                <CartesianGrid vertical={false} stroke={GRID} />
                <XAxis dataKey="display" tickLine={false} axisLine={{ stroke: GRID }} tick={{ fill: TEXT_SECONDARY, fontSize: 12 }} />
                <YAxis tickLine={false} axisLine={false} width={48} tick={{ fill: TEXT_SECONDARY, fontSize: 12 }}
                  tickFormatter={(v: number) => bahtShort.format(v)} />
                <Tooltip cursor={{ fill: "#f1f5f9" }} content={<ChartTooltip total={total} suffix={valueSuffix} format={fmt} />} />
                <Bar dataKey="value" fill={SINGLE_HUE} radius={[4, 4, 0, 0]} maxBarSize={48} isAnimationActive={false} />
              </BarChart>
            ) : (
              <LineChart data={shown} margin={{ top: 12, right: 16, bottom: 4, left: 8 }}>
                <CartesianGrid vertical={false} stroke={GRID} />
                <XAxis dataKey="display" tickLine={false} axisLine={{ stroke: GRID }} tick={{ fill: TEXT_SECONDARY, fontSize: 12 }} />
                <YAxis tickLine={false} axisLine={false} width={48} tick={{ fill: TEXT_SECONDARY, fontSize: 12 }}
                  tickFormatter={(v: number) => bahtShort.format(v)} />
                <Tooltip cursor={{ stroke: TEXT_SECONDARY, strokeDasharray: "3 3" }} content={<ChartTooltip total={total} suffix={valueSuffix} format={fmt} />} />
                <Line type="monotone" dataKey="value" stroke={SINGLE_HUE} strokeWidth={2}
                  dot={{ r: 4, fill: SINGLE_HUE, stroke: "#ffffff", strokeWidth: 2 }} isAnimationActive={false} />
              </LineChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
