"use client";

import { useEffect, useRef, useState } from "react";

// Date picker that shows Thai month names and Buddhist-era (พ.ศ.) years,
// while `value` / `onChange` stay as ISO "YYYY-MM-DD" (ค.ศ.) strings, which
// is what the database and the rest of the code expect.
//
// Emits "" until day, month and year are all chosen. A date with a part missing, or later than `max`, says so and
// stops the form it is in from being sent, so it is never dropped without a word. Outside a form, look at the second
// argument of onChange.

const THAI_MONTHS = [
  "มกราคม",
  "กุมภาพันธ์",
  "มีนาคม",
  "เมษายน",
  "พฤษภาคม",
  "มิถุนายน",
  "กรกฎาคม",
  "สิงหาคม",
  "กันยายน",
  "ตุลาคม",
  "พฤศจิกายน",
  "ธันวาคม",
];

const BE_OFFSET = 543;

type Parts = { d: string; m: string; y: string }; // y is ค.ศ.

const EMPTY: Parts = { d: "", m: "", y: "" };

function parseIso(value: string): Parts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  return {
    y: String(Number(match[1])),
    m: String(Number(match[2])),
    d: String(Number(match[3])),
  };
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function toIso(parts: Parts): string {
  if (!parts.d || !parts.m || !parts.y) return "";
  return `${parts.y.padStart(4, "0")}-${parts.m.padStart(2, "0")}-${parts.d.padStart(2, "0")}`;
}

function bangkokYear() {
  return Number(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Bangkok",
      year: "numeric",
    }).format(new Date())
  );
}

function bangkokToday(): Parts {
  const iso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return parseIso(iso) ?? EMPTY;
}

type Props = {
  value: string;
  /** `complete` is false while some but not all of day, month and year are chosen. */
  onChange: (value: string, complete: boolean) => void;
  required?: boolean;
  /** Years before this year to offer (default 5). */
  yearsBack?: number;
  /** Years after this year to offer (default 5). */
  yearsForward?: number;
  /** Last day allowed (ISO), e.g. today for something that already happened. */
  max?: string;
  /** Show a "วันนี้" shortcut button. */
  showToday?: boolean;
  disabled?: boolean;
  /** Accessible name, e.g. "วันหมดอายุ". */
  label?: string;
};

const SELECT_CLASS =
  "w-full rounded-lg border border-slate-300 bg-white px-2 py-2.5 text-sm text-slate-800 disabled:bg-slate-100";

export function ThaiDateInput({
  value,
  onChange,
  required = false,
  yearsBack = 5,
  yearsForward = 5,
  max = "",
  showToday = false,
  disabled = false,
  label = "วันที่",
}: Props) {
  const [draft, setDraft] = useState<Parts>(() => parseIso(value) ?? EMPTY);
  const [lastValue, setLastValue] = useState(value);

  // Follow changes made by the parent (e.g. the form being reset).
  if (value !== lastValue) {
    setLastValue(value);
    setDraft(parseIso(value) ?? EMPTY);
  }

  function update(next: Parts) {
    // Keep the day valid when the month or year changes (e.g. 31 → 29 Feb).
    if (next.d && next.m && next.y) {
      const max = daysInMonth(Number(next.y), Number(next.m));
      if (Number(next.d) > max) next = { ...next, d: String(max) };
    }

    const iso = toIso(next);
    setDraft(next);
    setLastValue(iso);
    onChange(iso, iso !== "" || !(next.d || next.m || next.y));
  }

  const thisYear = bangkokYear();
  const years: number[] = [];
  for (let y = thisYear + yearsForward; y >= thisYear - yearsBack; y--) {
    years.push(y);
  }
  // Keep an existing value selectable even if it is outside the range.
  if (draft.y && !years.includes(Number(draft.y))) {
    years.push(Number(draft.y));
    years.sort((a, b) => b - a);
  }

  const maxDay =
    draft.m && draft.y ? daysInMonth(Number(draft.y), Number(draft.m)) : 31;

  const hasAny = Boolean(draft.d || draft.m || draft.y);
  const chosen = toIso(draft);
  const problem = hasAny && !chosen
    ? "เลือกให้ครบทั้งวัน เดือน และปี"
    : max && chosen > max ? "วันที่นี้ยังมาไม่ถึง" : "";

  const daySelect = useRef<HTMLSelectElement>(null);
  useEffect(() => { daySelect.current?.setCustomValidity(problem); }, [problem]);

  return (
    <div>
      <div className="grid grid-cols-[1fr_1.6fr_1.2fr] gap-2">
        <select
          ref={daySelect}
          aria-label={`${label} — วัน`}
          required={required}
          disabled={disabled}
          value={draft.d}
          onChange={(e) => update({ ...draft, d: e.target.value })}
          className={SELECT_CLASS}
        >
          <option value="">วัน</option>
          {Array.from({ length: maxDay }, (_, i) => i + 1).map((d) => (
            <option key={d} value={String(d)}>
              {d}
            </option>
          ))}
        </select>

        <select
          aria-label={`${label} — เดือน`}
          required={required}
          disabled={disabled}
          value={draft.m}
          onChange={(e) => update({ ...draft, m: e.target.value })}
          className={SELECT_CLASS}
        >
          <option value="">เดือน</option>
          {THAI_MONTHS.map((name, i) => (
            <option key={name} value={String(i + 1)}>
              {name}
            </option>
          ))}
        </select>

        <select
          aria-label={`${label} — ปี พ.ศ.`}
          required={required}
          disabled={disabled}
          value={draft.y}
          onChange={(e) => update({ ...draft, y: e.target.value })}
          className={SELECT_CLASS}
        >
          <option value="">ปี พ.ศ.</option>
          {years.map((y) => (
            <option key={y} value={String(y)}>
              {y + BE_OFFSET}
            </option>
          ))}
        </select>
      </div>

      {problem && !disabled && (
        <p className={`mt-1.5 text-xs ${chosen ? "font-medium text-red-700" : "text-slate-600"}`}>{problem}</p>
      )}

      {(showToday || (!required && hasAny)) && !disabled && (
        <div className="mt-1.5 flex gap-3 text-xs">
          {showToday && (
            <button
              type="button"
              onClick={() => update(bangkokToday())}
              className="font-medium text-emerald-700 hover:underline"
            >
              วันนี้
            </button>
          )}
          {!required && hasAny && (
            <button
              type="button"
              onClick={() => update(EMPTY)}
              className="text-slate-500 hover:underline"
            >
              ล้าง
            </button>
          )}
        </div>
      )}
    </div>
  );
}
