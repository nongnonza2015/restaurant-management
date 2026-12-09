"use client";

import { useId, useRef } from "react";
import { RECIPE_UNIT_LABELS, type RecipeUnit } from "@/lib/recipe-units";
import { PACKAGING_USE_LABELS, SERVICE_MODE_MIGRATION_HINT, type PackagingUse } from "@/lib/service-modes";
import type { createClient } from "@/lib/supabase/client";

const SUBRECIPE_UNITS = ["g", "ml", "pcs"] as const;
const INPUT_CLASS = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2";
const LABEL_CLASS = "mb-1 block text-sm font-medium text-slate-700";
const MAX_QUANTITY = 99_999_999_999.999;

export const MAX_RECIPE_LINES = 50;
export const RECIPE_QUANTITY_INPUT = { min: 0.001, max: MAX_QUANTITY, step: 0.001 };

export type SubrecipeOption = {
  id: string;
  name: string;
  yield_unit_code: (typeof SUBRECIPE_UNITS)[number];
  is_active: boolean;
};

export type ComponentRow = {
  key: string;
  child_recipe_id: string;
  quantity: string;
};

export function parseRecipeQuantity(raw: string) {
  const quantity = Number(raw);
  return quantity >= RECIPE_QUANTITY_INPUT.min &&
    quantity <= MAX_QUANTITY &&
    Number(quantity.toFixed(3)) === quantity
    ? quantity
    : null;
}

export function describeRecipeError(error: { code?: string; message: string }) {
  const isMissingMigration = ["42P01", "42703", "PGRST202", "PGRST204", "PGRST205"].includes(error.code ?? "") ||
    /schema cache|(?:column|relation|function) .* does not exist/i.test(error.message);
  const hints: Array<[RegExp, string]> = [
    [/Permission denied/i, "บัญชีนี้ไม่มีสิทธิ์บันทึกสูตร (ต้องเป็น owner หรือ manager)"],
    [/1 to 50/i, "สูตรต้องมีวัตถุดิบและสูตรย่อยรวม 1–50 รายการ"],
    [/menu_recipes_code_unique/i, "รหัสสูตรนี้ถูกใช้แล้ว"],
    [/Component recipe not found or unavailable/i, "สูตรย่อยที่เลือกอาจถูกปิดใช้งาน กรุณาโหลดหน้านี้ใหม่"],
    [/Yield unit cannot change/i, "มีสูตรอื่นใช้สูตรนี้อยู่ จึงเปลี่ยนหน่วยผลผลิตไม่ได้"],
    [/cannot form a cycle/i, "สูตรย่อยที่เลือกอ้างกลับมาที่สูตรนี้ผ่านสูตรอื่น กรุณาเลือกสูตรย่อยใหม่"],
    [/nested too deeply/i, "สูตรย่อยซ้อนกันหลายชั้นเกินไป"],
    [/expand to too many recipes/i, "สูตรนี้อ้างถึงสูตรย่อยรวมกันมากเกินไป"],
    [/Invalid packaging service mode/i, "กรุณาเลือกรูปแบบการใช้บรรจุภัณฑ์"],
    [/Only packaging can be limited/i, "กำหนดรูปแบบการเสิร์ฟได้เฉพาะบรรจุภัณฑ์"],
  ];
  const hint = isMissingMigration
    ? /packaging_for|save_menu_recipe_with_packaging/i.test(error.message)
      ? SERVICE_MODE_MIGRATION_HINT
      : "ต้องติดตั้งไฟล์ 202612080009_subrecipes.sql ก่อนใช้งานสูตรย่อย"
    : hints.find(([pattern]) => pattern.test(error.message))?.[1];

  return hint ? `${hint} (รายละเอียด: ${error.message})` : error.message;
}

export function RecipePackagingField({ name, value, onChange }: {
  name: string;
  value: PackagingUse;
  onChange: (value: PackagingUse) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className={LABEL_CLASS}>ใช้บรรจุภัณฑ์</label>
      <select
        id={id}
        aria-label={`ใช้บรรจุภัณฑ์ ${name}`}
        value={value}
        onChange={(event) => onChange(event.target.value as PackagingUse)}
        className={`${INPUT_CLASS} text-sm`}
      >
        {Object.entries(PACKAGING_USE_LABELS).map(([usage, label]) => (
          <option key={usage} value={usage}>{label}</option>
        ))}
      </select>
    </div>
  );
}

export function prepareRecipeComponents(rows: ComponentRow[], recipeId?: string) {
  const components = [];
  const ids = new Set<string>();

  for (const [index, row] of rows.entries()) {
    const quantity = parseRecipeQuantity(row.quantity);
    if (!row.child_recipe_id || quantity === null) {
      return { error: `กรุณาเลือกสูตรย่อยและกรอกปริมาณรายการที่ ${index + 1} โดยใช้ทศนิยมไม่เกิน 3 ตำแหน่ง` };
    }
    if (row.child_recipe_id === recipeId) {
      return { error: "สูตรอาหารใช้ตัวเองเป็นสูตรย่อยไม่ได้" };
    }
    if (ids.has(row.child_recipe_id)) {
      return { error: "เลือกสูตรย่อยซ้ำในสูตรเดียวกันไม่ได้" };
    }
    ids.add(row.child_recipe_id);
    components.push({ child_recipe_id: row.child_recipe_id, quantity });
  }

  return { components };
}

export async function loadSubrecipeOptions(
  supabase: ReturnType<typeof createClient>,
  organizationId: string,
  recipeId?: string,
) {
  const recipes: SubrecipeOption[] = [];
  let lastId: string | undefined;

  while (true) {
    let query = supabase
      .from("menu_recipes")
      .select("id, name, yield_unit_code, is_active")
      .eq("organization_id", organizationId)
      .eq("is_active", true)
      .in("yield_unit_code", SUBRECIPE_UNITS)
      .order("id")
      .limit(500);

    if (recipeId) query = query.neq("id", recipeId);
    if (lastId) query = query.gt("id", lastId);

    const { data, error } = await query;
    if (error) return { error };
    if (!data?.length) {
      recipes.sort((first, second) => first.name.localeCompare(second.name, "th"));
      return { recipes };
    }

    recipes.push(...(data as SubrecipeOption[]));
    lastId = data[data.length - 1].id;
  }
}

export function RecipeYieldFields({ amount, unit, onAmountChange, onUnitChange }: {
  amount: string;
  unit: RecipeUnit;
  onAmountChange: (amount: string) => void;
  onUnitChange: (unit: RecipeUnit) => void;
}) {
  const id = useId();

  return (
    <>
      <div>
        <label htmlFor={id + "-amount"} className={LABEL_CLASS}>ปริมาณผลผลิตต่อสูตร *</label>
        <input
          id={id + "-amount"}
          type="number"
          {...RECIPE_QUANTITY_INPUT}
          value={amount}
          onChange={(event) => onAmountChange(event.target.value)}
          required
          className={INPUT_CLASS}
        />
      </div>
      <div>
        <label htmlFor={id + "-unit"} className={LABEL_CLASS}>หน่วยผลผลิต *</label>
        <select
          id={id + "-unit"}
          value={unit}
          onChange={(event) => onUnitChange(event.target.value as RecipeUnit)}
          className={INPUT_CLASS}
        >
          {Object.entries(RECIPE_UNIT_LABELS).map(([code, label]) => (
            <option key={code} value={code}>{label}</option>
          ))}
        </select>
        <p className="mt-1 text-xs text-slate-500">เลือกกรัม มล. หรือชิ้น สำหรับสูตรที่ต้องการใช้เป็นสูตรย่อย</p>
      </div>
    </>
  );
}

export function RecipeComponentEditor({ rows, options, disabled, onChange }: {
  rows: ComponentRow[];
  options: SubrecipeOption[];
  disabled: boolean;
  onChange: (rows: ComponentRow[]) => void;
}) {
  const id = useId();
  const nextKey = useRef(0);
  const usedIds = new Set(rows.map((row) => row.child_recipe_id));
  const available = options.some((option) => option.is_active && !usedIds.has(option.id));

  function update(key: string, patch: Partial<ComponentRow>) {
    onChange(rows.map((row) => row.key === key ? { ...row, ...patch } : row));
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-800">สูตรย่อยที่ใช้</h2>
          <p className="mt-1 text-sm text-slate-500">
            กรอกปริมาณตามหน่วยผลผลิตของสูตรย่อย เมื่อบันทึกการผลิตเมนู ระบบจะตัดสต็อกวัตถุดิบจากสูตรย่อยด้วย
          </p>
        </div>
        <button
          type="button"
          onClick={() => onChange([...rows, { key: `component-${++nextKey.current}`, child_recipe_id: "", quantity: "" }])}
          disabled={disabled || !available}
          className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-50"
        >
          + เพิ่มสูตรย่อย
        </button>
      </div>

      {rows.length === 0 && !available && (
        <p className="text-sm text-slate-600">ยังไม่มีสูตรย่อยที่เปิดใช้งาน เพิ่มสูตรที่มีผลผลิตเป็นกรัม มล. หรือชิ้นเพื่อใช้ในส่วนนี้</p>
      )}

      <div className="space-y-3">
        {rows.map((row, index) => {
          const option = options.find((recipe) => recipe.id === row.child_recipe_id);
          const selectId = `${id}-recipe-${index}`;
          const quantityId = `${id}-quantity-${index}`;

          return (
            <div key={row.key} className="grid gap-3 rounded-lg border border-slate-200 p-4 md:grid-cols-12">
              <div className="md:col-span-7">
                <label htmlFor={selectId} className={LABEL_CLASS}>สูตรย่อย {index + 1} *</label>
                <select
                  id={selectId}
                  value={row.child_recipe_id}
                  onChange={(event) => update(row.key, { child_recipe_id: event.target.value })}
                  className={INPUT_CLASS}
                  required
                >
                  <option value="">เลือกสูตรย่อย</option>
                  {row.child_recipe_id && !option && (
                    <option value={row.child_recipe_id}>สูตรย่อยที่ไม่พร้อมใช้งาน</option>
                  )}
                  {options
                    .filter((recipe) => recipe.id === row.child_recipe_id || (recipe.is_active && !usedIds.has(recipe.id)))
                    .map((recipe) => (
                      <option key={recipe.id} value={recipe.id}>
                        {recipe.name} ({RECIPE_UNIT_LABELS[recipe.yield_unit_code]}){recipe.is_active ? "" : " (ปิดใช้งาน)"}
                      </option>
                    ))}
                </select>
              </div>
              <div className="md:col-span-3">
                <label htmlFor={quantityId} className={LABEL_CLASS}>
                  ปริมาณ {option ? `(${RECIPE_UNIT_LABELS[option.yield_unit_code]}) ` : ""}*
                </label>
                <input
                  id={quantityId}
                  type="number"
                  {...RECIPE_QUANTITY_INPUT}
                  value={row.quantity}
                  onChange={(event) => update(row.key, { quantity: event.target.value })}
                  required
                  className={INPUT_CLASS}
                />
              </div>
              <div className="flex items-end md:col-span-2">
                <button
                  type="button"
                  aria-label={`ลบสูตรย่อย ${index + 1}`}
                  onClick={() => onChange(rows.filter((item) => item.key !== row.key))}
                  className="w-full rounded-lg border border-red-200 px-3 py-2 text-sm text-red-600 hover:bg-red-50"
                >
                  ลบ
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
