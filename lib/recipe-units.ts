export const RECIPE_UNIT_LABELS = {
  serving: "ที่",
  g: "กรัม",
  ml: "มล.",
  pcs: "ชิ้น",
} as const;

export type RecipeUnit = keyof typeof RECIPE_UNIT_LABELS;
