// The nutrition card of one menu: which figures may be shown to customers, and how its text is laid out. The picture
// itself is drawn in components/nutrition-card.tsx. Pure, no imports: node --test.

/**
 * Only these four are shown. Sauces and seasonings have no nutrition data yet, so sodium and sugar would come out far
 * below the real figures.
 */
export const CARD_NUTRIENTS = [
  { key: "calories_kcal", label: "พลังงาน", unit: "กิโลแคลอรี" },
  { key: "protein_g", label: "โปรตีน", unit: "กรัม" },
  { key: "carbohydrate_g", label: "คาร์โบไฮเดรต", unit: "กรัม" },
  { key: "fat_g", label: "ไขมัน", unit: "กรัม" },
] as const;

export type CardNutrient = (typeof CARD_NUTRIENTS)[number]["key"];

/** One ingredient of the whole recipe, as calculate_recipe_nutrition returns it. */
export type CardLine = {
  ingredient_name: string;
  quantity_base: number;
  base_unit_code: string;
} & Record<CardNutrient, number | null>;

export type CardData = {
  /** Per serving, rounded to whole numbers. */
  values: Record<CardNutrient, number>;
  /** Ingredients left out of at least one figure, with the quantity in one serving. */
  uncounted: { name: string; quantity: number; unit: string; lacks: string[] }[];
};

/** The figures of the card, or the nutrients that no ingredient has data for (then there is no card). */
export function cardData(lines: readonly CardLine[], servings: number): { data: CardData } | { missing: string[] } {
  const missing = CARD_NUTRIENTS.filter(({ key }) => lines.every((line) => line[key] === null)).map(({ label }) => label);
  if (missing.length || !(servings > 0)) return { missing };
  const perServing = (key: CardNutrient) => Math.round(lines.reduce((sum, line) => sum + Number(line[key] ?? 0), 0) / servings);
  return {
    data: {
      values: {
        calories_kcal: perServing("calories_kcal"), protein_g: perServing("protein_g"),
        carbohydrate_g: perServing("carbohydrate_g"), fat_g: perServing("fat_g"),
      },
      uncounted: lines.flatMap((line) => {
        const lacks = CARD_NUTRIENTS.filter(({ key }) => line[key] === null).map(({ label }) => label);
        return lacks.length
          ? [{ name: line.ingredient_name, quantity: Number(line.quantity_base) / servings, unit: line.base_unit_code, lacks }]
          : [];
      }),
    },
  };
}

export const ESTIMATE_NOTE = "ค่าโดยประมาณ คำนวณจากวัตถุดิบในสูตร";
export const UNCOUNTED_NOTE = "ยังไม่รวมเครื่องปรุงบางอย่าง";

/** One line for the menu description in a delivery app. */
export function cardText({ values, uncounted }: CardData) {
  return `พลังงานประมาณ ${values.calories_kcal} กิโลแคลอรี · โปรตีน ${values.protein_g} ก. · คาร์บ ${values.carbohydrate_g} ก. · ` +
    `ไขมัน ${values.fat_g} ก. ต่อกล่อง${uncounted.length ? ` (${UNCOUNTED_NOTE})` : ""}`;
}

/**
 * Breaks at a space first ("สลัดกะหล่ำไก่ย่าง" / "น้ำแจ่วมะขาม"), then between Thai words, which have no space between
 * them, and inside a word only when it is wider than a line.
 */
export function wrapThai(text: string, maxWidth: number, measure: (text: string) => number) {
  const split = (granularity: "word" | "grapheme", value: string) =>
    [...new Intl.Segmenter("th", { granularity }).segment(value)].map(({ segment }) => segment);
  const parts = text.trim().split(/\s+/).flatMap((phrase, index) => [...(index ? [" "] : []), ...(measure(phrase) <= maxWidth
    ? [phrase]
    : split("word", phrase).flatMap((word) => (measure(word) > maxWidth ? split("grapheme", word) : [word])))]);
  const lines: string[] = [];
  let line = "";
  for (const part of parts) {
    if (line.trim() && measure((line + part).trimEnd()) > maxWidth) {
      lines.push(line.trim());
      line = "";
    }
    line += part;
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

/** The largest size at which the text fits in the lines there is room for. At the smallest size, what does not fit ends in "…". */
export function fitText(text: string, maxWidth: number, linesAt: (size: number) => number, sizes: readonly number[], measure: (text: string, size: number) => number) {
  let size = sizes[0], lines: string[] = [];
  for (size of sizes) {
    lines = wrapThai(text, maxWidth, (value) => measure(value, size));
    if (lines.length <= linesAt(size)) return { size, lines };
  }
  const maxLines = linesAt(size);
  const last = [...new Intl.Segmenter("th", { granularity: "grapheme" }).segment(lines[maxLines - 1])].map(({ segment }) => segment);
  while (last.length > 1 && measure(`${last.join("")}…`, size) > maxWidth) last.pop();
  return { size, lines: [...lines.slice(0, maxLines - 1), `${last.join("").trimEnd()}…`] };
}

/** A file name Windows accepts: "เพิ่มไข่ดาว / ไข่ต้ม" has a slash. */
export function cardFileName(menuName: string) {
  const name = menuName.normalize("NFC").replace(/[\\/:*?"<>|\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim();
  // Short enough for a deep folder: Windows counts the whole path.
  const safe = [...new Intl.Segmenter("th", { granularity: "grapheme" }).segment(name)].slice(0, 40).map(({ segment }) => segment).join("");
  return `โภชนาการ ${safe.replace(/[. ]+$/, "") || "เมนู"}.png`;
}
