"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChefHat, ClipboardCheck, ShoppingBasket, Soup } from "lucide-react";
import { Panel } from "@/components/panel";
import { TRUE_COST_MIGRATION_HINT } from "@/lib/finance";
import { baht, bahtWhole, plainNumber } from "@/lib/format";
import {
  importPayload, isMenu, matchIngredients, matchRecipe, recipeCost, sharedIngredients, withSubrecipes,
  type ExistingIngredient, type ExistingRecipe, type MenuSet, type SetRecipe,
} from "@/lib/menu-set";
import { createClient } from "@/lib/supabase/client";
import { netPrice } from "@/lib/true-cost";
import { describeImportError, type ImportResult } from "./import-result";

const UNITS = { g: "กรัม", ml: "มล.", pcs: "ชิ้น" } as const;

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);

export function MenuSetPlanner({ set, extras, organizationId, ingredients, recipes, categoryIds, gpPercent, needsSql }: {
  set: MenuSet;
  /** Category of the extras that go into another menu's box. */
  extras: string;
  organizationId: string;
  ingredients: ExistingIngredient[];
  recipes: ExistingRecipe[];
  categoryIds: Record<string, string | undefined>;
  gpPercent: number;
  needsSql: boolean;
}) {
  const router = useRouter();
  const menus = useMemo(() => set.recipes.filter(isMenu), [set]);
  const [chosen, setChosen] = useState(() => new Set(menus.map((menu) => menu.code)));
  const [ingredientIds, setIngredientIds] = useState(() => matchIngredients(set, ingredients));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);

  const owned = new Map(menus.flatMap((menu) => {
    const own = matchRecipe(menu, recipes);
    return own ? [[menu.code, own.id]] : [];
  }));
  const open = menus.filter((menu) => !owned.has(menu.code));
  const selected = open.filter((menu) => chosen.has(menu.code));
  const boxes = selected.filter((menu) => menu.category !== extras);
  const shared = sharedIngredients(set, selected);
  const prepared = withSubrecipes(set, selected.map((menu) => menu.code)).filter((recipe) => !isMenu(recipe));
  const categories = [...new Set(menus.map((menu) => menu.category))];

  function toggle(code: string) {
    setChosen((current) => {
      const next = new Set(current);
      if (!next.delete(code)) next.add(code);
      return next;
    });
  }

  async function handleImport() {
    if (saving || selected.length === 0) return;
    setSaving(true); setError(""); setResult(null);
    const { data, error: failed } = await createClient().rpc("import_menu_set", {
      p_organization_id: organizationId,
      ...importPayload(set, selected.map((menu) => menu.code), { ingredientIds, categoryIds, recipes }),
    });
    setSaving(false);
    if (failed) { setError(describeImportError(failed)); return; }
    setResult(data as ImportResult);
    router.refresh(); // the menus that were just added now show as "in the shop"
    window.scrollTo({ top: 0, behavior: "smooth" }); // the message is at the top of a long page
  }

  const tiles = [
    { label: "เมนูที่เลือก", value: `${boxes.length} เมนู`, hint: `ของเพิ่มในกล่องอีก ${selected.length - boxes.length} อย่าง` },
    { label: "ของที่ต้องซื้อทั้งหมด", value: `${shared.length} อย่าง`, hint: "รวมกล่อง ช้อนส้อม ถ้วยน้ำจิ้ม" },
    { label: "ต้นทุนเฉลี่ยต่อกล่อง", value: baht.format(average(boxes.map((menu) => recipeCost(set, menu).total))), hint: "วัตถุดิบและกล่อง ยังไม่รวมค่าไฟ ถุงหิ้ว" },
    { label: "ซื้อครั้งแรกอย่างละแพ็ก", value: bahtWhole.format(shared.reduce((sum, { ingredient }) => sum + ingredient.price, 0)), hint: "แพ็กเล็กสุดที่หาราคาได้" },
  ];

  // At the top and at the bottom: the whole set is chosen already, so it can be added without reading the long page.
  const addButton = (
    <div className="space-y-3">
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button type="button" onClick={handleImport} disabled={saving || needsSql || selected.length === 0}
        className="min-h-12 rounded-xl bg-emerald-800 px-6 text-base font-semibold text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-50">
        {saving ? "กำลังเพิ่ม…" : selected.length === 0 ? "เลือกเมนูก่อน" : `เพิ่ม ${selected.length} รายการเข้าระบบ`}
      </button>
    </div>
  );

  return (
    <div className="space-y-6">
      {needsSql && (
        <p role="alert" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">
          ดูสูตรและต้นทุนได้เลย แต่ปุ่มเพิ่มเข้าระบบจะใช้ได้เมื่อฐานข้อมูลพร้อม {TRUE_COST_MIGRATION_HINT}
        </p>
      )}
      <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">
        ราคาวัตถุดิบเป็น<strong>ราคาประเมิน</strong>ที่หาไว้เดือน ธ.ค. 2569 และสูตรยังไม่ได้ทดลองทำจริง
        ก่อนเปิดขายให้ลองทำ ชิมรส และชั่งน้ำหนักที่ได้ แล้วแก้สูตรให้ตรง พอรับของเข้าคลัง ระบบจะใช้ราคาที่ซื้อจริงแทนเอง
      </p>

      {result && (
        <section role="status" className="space-y-2 rounded-2xl border border-emerald-300 bg-emerald-50 p-5 text-sm text-emerald-950">
          <p className="text-base font-bold">
            เพิ่มแล้ว {result.recipes_added} สูตร และวัตถุดิบใหม่ {result.ingredients_added} รายการ
            {result.recipes_kept > 0 && ` · มีอยู่ก่อนแล้ว ${result.recipes_kept} สูตร ไม่ได้แก้ของเดิม`}
          </p>
          <p>
            ทำต่อ: ดู <Link href="/recipes" className="font-semibold underline">สูตรอาหาร</Link> ·
            ใส่ค่าถุง ค่าไฟ ตรายางที่ <Link href="/true-cost" className="font-semibold underline">ต้นทุนแท้จริงต่อกล่อง</Link> ·
            แก้ราคาแต่ละแอปที่ <Link href="/sales-channels" className="font-semibold underline">ตั้งค่า GP / ราคาในแอป</Link>
          </p>
        </section>
      )}

      {open.length > 0 && (
        <section aria-label="เพิ่มเมนูที่เลือกเข้าระบบ" className="lablarr-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4 sm:p-5">
          <p className="text-sm text-slate-700">
            {selected.length === open.length ? "เลือกไว้ให้ครบทุกเมนูแล้ว กดเพิ่มได้เลย หรือเลื่อนลงไปเลือกเองก่อน" : `เลือกไว้ ${selected.length} จาก ${open.length} รายการ`}
          </p>
          {addButton}
        </section>
      )}

      {open.length > 0 && <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.label} className="lablarr-panel rounded-2xl p-4 sm:p-5">
            <dt className="text-sm text-slate-600">{tile.label}</dt>
            <dd className="mt-1 text-xl font-bold tabular-nums text-emerald-950 sm:text-2xl">{tile.value}</dd>
            <dd className="mt-1 text-xs text-slate-600">{tile.hint}</dd>
          </div>
        ))}
      </dl>}

      <Panel icon={Soup} title={open.length > 0 ? "เลือกเมนูที่จะขาย" : "เมนูในชุดนี้อยู่ในระบบครบแล้ว"}
        description={`กำไรคิดจากราคาขาย ลบวัตถุดิบและกล่อง ราคาในแอปหัก GP ${plainNumber.format(gpPercent)}% แล้ว`}>
        {open.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {([
              ["เลือกทั้งหมด", open], ["เฉพาะที่แนะนำให้เริ่มก่อน", open.filter((menu) => menu.start)], ["ไม่เลือกเลย", []],
            ] as [string, SetRecipe[]][]).map(([label, list]) => (
              <button key={label} type="button" onClick={() => setChosen(new Set(list.map((menu) => menu.code)))}
                className="min-h-10 rounded-xl border border-[#dce5d5] bg-[#fffefa] px-3 text-sm font-semibold text-emerald-900 hover:bg-[#e8f2e6]">
                {label}
              </button>
            ))}
          </div>
        )}
        {categories.map((category) => (
          <fieldset key={category} className="space-y-2">
            <legend className="text-base font-bold text-emerald-950">{category}</legend>
            <ul className="grid gap-3 lg:grid-cols-2">
              {menus.filter((menu) => menu.category === category).map((menu) => (
                <MenuCard key={menu.code} set={set} menu={menu} gpPercent={gpPercent} ownId={owned.get(menu.code)}
                  checked={chosen.has(menu.code)} onToggle={() => toggle(menu.code)} />
              ))}
            </ul>
          </fieldset>
        ))}
      </Panel>

      {prepared.length > 0 && (
        <Panel icon={ChefHat} title={`ของเตรียมล่วงหน้า ${prepared.length} อย่าง`}
          description="ทำทีละหม้อหรือทีละขวด แล้วใช้ต่อได้หลายเมนู ระบบเก็บเป็นสูตรย่อยและคิดต้นทุนให้เอง">
          <ul className="grid gap-3 lg:grid-cols-2">
            {prepared.map((recipe) => {
              const users = selected.filter((menu) => withSubrecipes(set, [menu.code]).includes(recipe));
              return (
                <li key={recipe.code} className="rounded-2xl border border-[#dce5d5] bg-white p-4">
                  <p className="font-semibold text-slate-900">{recipe.name}</p>
                  <p className="mt-1 text-sm text-slate-600">{recipe.blurb}</p>
                  <p className="mt-1 text-sm text-slate-700">
                    ทำครั้งหนึ่งได้ {plainNumber.format(recipe.yield ?? 1)} กรัม ใช้กับ {users.length} เมนู
                  </p>
                  <RecipeDetails set={set} recipe={recipe} />
                </li>
              );
            })}
          </ul>
        </Panel>
      )}

      {shared.length > 0 && (
        <Panel icon={ShoppingBasket} title={`รายการซื้อ ${shared.length} อย่าง`}
          description="ถ้าร้านมีของนี้อยู่แล้วให้เลือกของเดิม ระบบจะใช้สต็อกและราคาของเดิม ไม่สร้างซ้ำ">
          <div className="overflow-x-auto">
            {/* A phone shows the name, the price and the choice; where the price comes from needs a wider screen. */}
            <table className="w-full text-sm sm:min-w-[820px] [&_td]:px-1.5 [&_th]:px-1.5 sm:[&_td]:px-3 sm:[&_th]:px-3">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th scope="col" className="py-2 text-left">ของ</th>
                  <th scope="col" className="hidden py-2 text-right sm:table-cell">ใช้ใน</th>
                  <th scope="col" className="py-2 text-right">ราคาต่อแพ็ก</th>
                  <th scope="col" className="hidden py-2 text-left sm:table-cell">ที่มาของราคา</th>
                  <th scope="col" className="py-2 text-left">ของในร้าน</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shared.map(({ ingredient, usedBy }) => (
                  <tr key={ingredient.key}>
                    <th scope="row" className="py-2 text-left font-medium text-slate-900">{ingredient.name}</th>
                    <td className="hidden whitespace-nowrap py-2 text-right tabular-nums sm:table-cell">{usedBy.length} เมนู</td>
                    <td className="whitespace-nowrap py-2 text-right tabular-nums">
                      {baht.format(ingredient.price)}
                      <span className="block text-xs text-slate-600">{plainNumber.format(ingredient.pack)} {UNITS[ingredient.unit]}</span>
                    </td>
                    <td className="hidden py-2 text-slate-600 sm:table-cell">{ingredient.source}</td>
                    <td className="py-2">
                      <select aria-label={`ของในร้านสำหรับ ${ingredient.name}`} value={ingredientIds[ingredient.key]}
                        onChange={(e) => setIngredientIds((current) => ({ ...current, [ingredient.key]: e.target.value }))}
                        className="w-32 rounded-lg border border-slate-300 bg-white px-2 py-2 sm:w-52">
                        <option value="">เพิ่มเป็นของใหม่</option>
                        {ingredients.filter((row) => row.base_unit_code === ingredient.unit).map((row) => (
                          <option key={row.id} value={row.id}>{row.name}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <Panel icon={ClipboardCheck} title="เพิ่มเข้าระบบ"
        description="เพิ่มสูตร ต้นทุน ราคาขาย และราคาในแอปให้ครั้งเดียว ของที่ร้านมีอยู่แล้วจะไม่ถูกแก้">
        {open.length === 0
          ? <p className="text-sm text-slate-700">เพิ่มครบทุกเมนูในชุดนี้แล้ว แก้สูตรได้ที่หน้า <Link href="/recipes" className="font-semibold text-emerald-800 underline">สูตรอาหาร</Link></p>
          : addButton}
      </Panel>
    </div>
  );
}

function MenuCard({ set, menu, gpPercent, ownId, checked, onToggle }: {
  set: MenuSet; menu: SetRecipe; gpPercent: number; ownId?: string; checked: boolean; onToggle: () => void;
}) {
  const { total } = recipeCost(set, menu);
  const price = menu.price ?? 0;
  const appPrice = menu.appPrice ?? price;
  const figures = [
    ["ต้นทุน", baht.format(total)],
    [`ขายตรง ${bahtWhole.format(price)}`, `กำไร ${bahtWhole.format(price - total)}`],
    [`ในแอป ${bahtWhole.format(appPrice)}`, `กำไร ${bahtWhole.format(netPrice(appPrice, gpPercent) - total)}`],
  ];
  return (
    <li className={`rounded-2xl border bg-white p-4 ${checked && !ownId ? "border-emerald-600" : "border-[#dce5d5]"}`}>
      <label className={`flex items-start gap-3 ${ownId ? "" : "cursor-pointer"}`}>
        <input type="checkbox" checked={checked || Boolean(ownId)} disabled={Boolean(ownId)} onChange={onToggle}
          className="mt-1 size-5 shrink-0 accent-emerald-800" />
        <span>
          <span className="mr-2 font-semibold text-slate-900">{menu.name}</span>
          {menu.start && <span className="inline-block rounded-full bg-[#fbf0d4] px-2 py-0.5 text-xs font-medium text-amber-900">แนะนำให้เริ่มก่อน</span>}
          <span className="mt-1 block text-sm text-slate-600">{menu.blurb}</span>
        </span>
      </label>
      {ownId && (
        <p className="mt-2 text-sm font-medium text-emerald-800">
          มีในร้านแล้ว <Link href={`/recipes/${ownId}`} className="underline">ดูสูตรและต้นทุนปัจจุบัน</Link>
        </p>
      )}
      <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
        {figures.map(([label, value]) => (
          <div key={label} className="rounded-xl bg-[#f7f8f0] px-3 py-2">
            <dt className="text-xs text-slate-600">{label}</dt>
            <dd className="font-semibold tabular-nums text-emerald-950">{value}</dd>
          </div>
        ))}
      </dl>
      <RecipeDetails set={set} recipe={menu} />
    </li>
  );
}

function RecipeDetails({ set, recipe }: { set: MenuSet; recipe: SetRecipe }) {
  const lines = recipeCost(set, recipe).lines.filter((line) => line.cost > 0).sort((a, b) => b.cost - a.cost);
  const batch = lines.reduce((sum, line) => sum + line.cost, 0);
  return (
    <details className="mt-3 text-sm text-slate-700">
      <summary className="cursor-pointer py-1 font-semibold text-emerald-800">ส่วนผสมและวิธีทำ</summary>
      <div className="mt-2 space-y-3">
        <ul className="list-disc space-y-0.5 pl-5">
          {(recipe.components ?? []).map(([code, quantity]) => (
            <li key={code}>{set.recipes.find((row) => row.code === code)?.name} {plainNumber.format(quantity)} กรัม</li>
          ))}
          {recipe.items.map(([key, quantity, note]) => {
            const item = set.ingredients.find((row) => row.key === key);
            return item && <li key={key}>{item.name} {plainNumber.format(quantity)} {UNITS[item.unit]}{note && ` (${note})`}</li>;
          })}
        </ul>
        <ol className="list-decimal space-y-1 pl-5">
          {recipe.steps.map((step) => <li key={step}>{step}</li>)}
        </ol>
        <p>
          <span className="font-semibold">ต้นทุน{isMenu(recipe) ? "" : "ต่อการทำหนึ่งครั้ง"} {baht.format(batch)} มาจาก </span>
          {lines.map((line) => `${line.ingredient.name} ${baht.format(line.cost)}`).join(" · ")}
        </p>
      </div>
    </details>
  );
}
