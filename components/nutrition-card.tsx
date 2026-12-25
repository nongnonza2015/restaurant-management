"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { SHOP_NAME, SHOP_NAME_EN } from "@/lib/brand";
import {
  CARD_NUTRIENTS, ESTIMATE_NOTE, UNCOUNTED_NOTE, cardData, cardFileName, cardText, fitText, type CardData, type CardLine,
} from "@/lib/nutrition-card";
import { RECIPE_UNIT_LABELS } from "@/lib/recipe-units";

const SIZE = 1080, MARGIN = 80, INNER = SIZE - MARGIN * 2;
const COLORS = { paper: "#fbfaf3", ink: "#0b3b2c", soft: "#4b6358", panel: "#0b4a36", tile: "#e8f0e2" };

/** Canvas cannot read CSS variables, so take the real font names, and wait for the letters this card needs. */
async function loadFonts(text: string) {
  const style = getComputedStyle(document.body);
  const family = [style.getPropertyValue("--font-geist-sans"), style.getPropertyValue("--font-noto-thai"), "sans-serif"]
    .map((name) => name.trim()).filter(Boolean).join(", ");
  await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 40px ${family}`, text)));
  return family;
}

function draw(canvas: HTMLCanvasElement, name: string, { values, uncounted }: CardData, family: string) {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no canvas");
  const font = (weight: number, size: number) => { context.font = `${weight} ${size}px ${family}`; };
  const box = (x: number, y: number, width: number, height: number, color: string) => {
    context.fillStyle = color;
    context.beginPath();
    context.roundRect(x, y, width, height, 36);
    context.fill();
  };
  const write = (text: string, x: number, y: number, weight: number, size: number, color: string) => {
    font(weight, size);
    context.fillStyle = color;
    context.fillText(text, x, y);
  };

  context.fillStyle = COLORS.paper;
  context.fillRect(0, 0, SIZE, SIZE);
  context.textBaseline = "alphabetic";
  context.textAlign = "center";
  const middle = SIZE / 2;
  write(`${SHOP_NAME} ${SHOP_NAME_EN}`, middle, 116, 600, 38, COLORS.soft);

  // The name sits in the middle of the space between the shop's name and the figures.
  const title = fitText(name, INNER, (size) => (size >= 68 ? 2 : 3), [84, 76, 68, 60, 54, 48, 42], (text, size) => {
    font(700, size);
    return context.measureText(text).width;
  });
  const step = title.size * 1.45;
  const first = 292 - ((title.lines.length - 1) * step) / 2 + title.size * 0.3;
  title.lines.forEach((text, index) => write(text, middle, first + index * step, 700, title.size, COLORS.ink));

  const [energy, ...macros] = CARD_NUTRIENTS;
  box(MARGIN, 450, INNER, 230, COLORS.panel);
  write(energy.label, middle, 510, 600, 36, "#d9e8d2");
  const number = String(values[energy.key]);
  font(700, 120);
  const numberWidth = context.measureText(number).width;
  font(600, 44);
  const left = middle - (numberWidth + 20 + context.measureText(energy.unit).width) / 2;
  context.textAlign = "left";
  write(number, left, 636, 700, 120, "#ffffff");
  write(energy.unit, left + numberWidth + 20, 636, 600, 44, "#ffffff");
  context.textAlign = "center";

  const gap = 24, tile = (INNER - gap * 2) / 3;
  macros.forEach(({ key, label, unit }, index) => {
    const x = MARGIN + index * (tile + gap);
    box(x, 704, tile, 190, COLORS.tile);
    write(label, x + tile / 2, 758, 600, 34, COLORS.soft);
    write(`${values[key]} ${unit}`, x + tile / 2, 844, 700, 56, COLORS.ink);
  });

  write("ต่อ 1 ที่", middle, 952, 600, 34, COLORS.ink);
  write(ESTIMATE_NOTE, middle, 1000, 400, 28, COLORS.soft);
  if (uncounted.length) write(UNCOUNTED_NOTE, middle, 1042, 400, 28, COLORS.soft);
}

const quantity = new Intl.NumberFormat("th-TH", { maximumFractionDigits: 1 });
const unitLabel = (code: string) => (code in RECIPE_UNIT_LABELS ? RECIPE_UNIT_LABELS[code as keyof typeof RECIPE_UNIT_LABELS] : code);

/** For a recipe sold by the serving. Everything happens in the browser: nothing is sent or stored. */
export function NutritionCard({ name, lines, servings }: { name: string; lines: readonly CardLine[]; servings: number }) {
  const result = cardData(lines, servings);
  return (
    <details className="mt-5 rounded-lg border border-slate-200 p-4">
      <summary className="cursor-pointer font-semibold text-slate-900">การ์ดโภชนาการสำหรับลูกค้า</summary>
      {"data" in result ? (
        // Other figures or ingredients have to be checked again.
        <CardMaker key={JSON.stringify([name, result.data])} name={name} data={result.data} />
      ) : (
        <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          ยังทำการ์ดไม่ได้ เพราะไม่มีข้อมูล{result.missing.join(", ")}ของวัตถุดิบในสูตรนี้เลย{" "}
          <Link href="/nutrition" className="font-semibold underline">กรอกข้อมูลโภชนาการ</Link>
        </p>
      )}
    </details>
  );
}

function CardMaker({ name, data }: { name: string; data: CardData }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [checked, setChecked] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const allowed = data.uncounted.length === 0 || checked;
  const text = cardText(data);

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    (async () => {
      try {
        const labels = CARD_NUTRIENTS.map(({ label, unit }) => label + unit).join("");
        const family = await loadFonts(`${name}${SHOP_NAME}${SHOP_NAME_EN}${labels}${ESTIMATE_NOTE}${UNCOUNTED_NOTE}ต่อที่…0123456789`);
        if (cancelled || !canvasRef.current) return;
        draw(canvasRef.current, name, data, family);
        setDrawn(true);
      } catch {
        if (!cancelled) setMessage({ ok: false, text: "สร้างรูปไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วโหลดหน้าใหม่" });
      }
    })();
    return () => { cancelled = true; };
    // `data` is a new object on every render; the parent remounts this component when its content changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed]);

  function download() {
    canvasRef.current?.toBlob((blob) => {
      if (!blob) { setMessage({ ok: false, text: "สร้างไฟล์รูปไม่สำเร็จ ลองอีกครั้ง" }); return; }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = cardFileName(name);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setMessage({ ok: true, text: "ดาวน์โหลดรูปแล้ว" });
    }, "image/png");
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setMessage({ ok: true, text: "คัดลอกข้อความแล้ว" });
    } catch {
      setMessage({ ok: false, text: "คัดลอกไม่ได้ ให้เลือกข้อความด้านบนแล้วคัดลอกเอง" });
    }
  }

  const button = "min-h-11 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50";
  return (
    <div className="mt-3 space-y-4">
      {data.uncounted.length > 0 && (
        <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">วัตถุดิบที่ยังนับไม่ครบ (ปริมาณต่อ 1 ที่)</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {data.uncounted.map((item) => (
              <li key={item.name}>
                {item.name} {quantity.format(item.quantity)} {unitLabel(item.unit)}
                {item.lacks.length < CARD_NUTRIENTS.length && ` (ไม่มีข้อมูล${item.lacks.join(", ")})`}
              </li>
            ))}
          </ul>
          <p className="mt-2">
            ถ้ามีวัตถุดิบหลัก เช่น เนื้อสัตว์ ข้าว หรือน้ำมัน อยู่ในรายการนี้ ให้{" "}
            <Link href="/nutrition" className="font-semibold underline">กรอกข้อมูลโภชนาการ</Link>ก่อน
          </p>
          <label className="mt-2 flex min-h-11 items-center gap-3 font-medium">
            <input type="checkbox" className="h-5 w-5 shrink-0" checked={checked}
              onChange={(event) => { setChecked(event.target.checked); setDrawn(false); setMessage(null); }} />
            ดูรายการแล้ว วัตถุดิบเหล่านี้มีผลต่อตัวเลขน้อย
          </label>
        </div>
      )}

      {allowed && (
        <>
          <canvas ref={canvasRef} width={SIZE} height={SIZE} role="img" aria-label={`การ์ดโภชนาการ ${name}: ${text}`}
            className="aspect-square h-auto w-full max-w-sm rounded-lg border border-slate-200" />
          <p className="select-all rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{text}</p>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={download} disabled={!allowed || !drawn} className={`${button} bg-emerald-800 text-white hover:bg-emerald-900`}>
          ดาวน์โหลดรูป
        </button>
        <button type="button" onClick={copy} disabled={!allowed} className={`${button} border border-emerald-800 text-emerald-900 hover:bg-emerald-50`}>
          คัดลอกข้อความ
        </button>
      </div>
      {message && <p role="status" className={`text-sm ${message.ok ? "text-emerald-800" : "text-red-700"}`}>{message.text}</p>}
      <p className="text-xs text-slate-600">
        บางแอปไม่รับรูปเมนูที่มีตัวหนังสือ รูปนี้จึงเหมาะกับ LINE, Facebook หรือพิมพ์ใส่ถุง ส่วนในแอปให้วางข้อความในคำอธิบายเมนู
      </p>
    </div>
  );
}
