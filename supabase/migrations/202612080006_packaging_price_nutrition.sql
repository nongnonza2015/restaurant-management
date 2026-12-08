-- ==========================================================
-- 202612080006 PACKAGING, SELLING PRICE, RECIPE NUTRITION, YIELD EDITING
--
-- 1) ingredients.item_type: 'food' | 'packaging'
--    Packaging (box, spoon, bag...) is stocked, received and costed like
--    any ingredient (base unit pcs), and is deducted by record_production
--    when it is part of a recipe. It is excluded from nutrition.
-- 2) menu_recipes.selling_price: to show food-cost % and gross margin.
-- 3) ingredient_nutrition.grams_per_piece: lets ingredients counted in
--    pieces (eggs, sausages...) contribute to nutrition.
-- 4) calculate_recipe_nutrition(recipe): nutrients contributed by each
--    ingredient for ONE batch of the recipe (divide by yield_servings in
--    the app for per-serving values). Uses the edible quantity in the
--    recipe (quantity_base, i.e. after trimming); ml is treated as g.
-- 5) set_recipe_item_prep_yield / set_recipe_selling_price: write access
--    for owner/manager (menu_recipe_items/menu_recipes are read-only to
--    the API).
--
-- Requires 202612080001 (prep yield + ingredient_nutrition).
-- Safe to re-run.
-- ==========================================================

BEGIN;

-- 1) Item type
ALTER TABLE public.ingredients
  ADD COLUMN IF NOT EXISTS item_type text NOT NULL DEFAULT 'food';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ingredients_item_type_check'
  ) THEN
    ALTER TABLE public.ingredients
      ADD CONSTRAINT ingredients_item_type_check
      CHECK (item_type IN ('food', 'packaging'));
  END IF;
END $$;

COMMENT ON COLUMN public.ingredients.item_type IS
  'food = วัตถุดิบอาหาร, packaging = บรรจุภัณฑ์/อุปกรณ์ (กล่อง ช้อน ถุง) — ไม่นับโภชนาการ';


-- 2) Selling price
ALTER TABLE public.menu_recipes
  ADD COLUMN IF NOT EXISTS selling_price numeric(14,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'menu_recipes_selling_price_check'
  ) THEN
    ALTER TABLE public.menu_recipes
      ADD CONSTRAINT menu_recipes_selling_price_check
      CHECK (selling_price IS NULL OR selling_price >= 0);
  END IF;
END $$;

COMMENT ON COLUMN public.menu_recipes.selling_price IS
  'ราคาขายต่อ 1 ที่ (บาท) ใช้คำนวณ food cost % และกำไรขั้นต้น';


-- 3) Weight per piece for nutrition
ALTER TABLE public.ingredient_nutrition
  ADD COLUMN IF NOT EXISTS grams_per_piece numeric(10,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ingredient_nutrition_grams_per_piece_check'
  ) THEN
    ALTER TABLE public.ingredient_nutrition
      ADD CONSTRAINT ingredient_nutrition_grams_per_piece_check
      CHECK (grams_per_piece IS NULL OR grams_per_piece > 0);
  END IF;
END $$;

COMMENT ON COLUMN public.ingredient_nutrition.grams_per_piece IS
  'น้ำหนักเฉลี่ยต่อ 1 ชิ้น (กรัม) สำหรับวัตถุดิบที่นับเป็นชิ้น เช่น ไข่ 1 ฟอง ≈ 50 g';


-- 4) Recipe nutrition (per batch, per ingredient)
DROP FUNCTION IF EXISTS public.calculate_recipe_nutrition(uuid);

CREATE FUNCTION public.calculate_recipe_nutrition(p_recipe_id uuid)
RETURNS TABLE (
  ingredient_id uuid,
  ingredient_name text,
  quantity_base numeric,
  base_unit_code text,
  grams_used numeric,
  has_nutrition_data boolean,
  calories_kcal numeric,
  protein_g numeric,
  carbohydrate_g numeric,
  fat_g numeric,
  sodium_mg numeric,
  sugar_g numeric,
  fiber_g numeric,
  calcium_mg numeric,
  iron_mg numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH lines AS (
    SELECT
      mri.ingredient_id,
      i.name AS ingredient_name,
      mri.quantity_base,
      mri.base_unit_code,
      n.id IS NOT NULL AS has_row,
      CASE
        WHEN mri.base_unit_code IN ('g', 'ml') THEN mri.quantity_base
        WHEN mri.base_unit_code = 'pcs' THEN mri.quantity_base * n.grams_per_piece
        ELSE NULL
      END AS grams_used,
      n.calories_kcal,
      n.protein_g,
      n.carbohydrate_g,
      n.fat_g,
      n.sodium_mg,
      n.sugar_g,
      n.fiber_g,
      n.calcium_mg,
      n.iron_mg
    FROM public.menu_recipe_items mri
    JOIN public.ingredients i ON i.id = mri.ingredient_id
    LEFT JOIN public.ingredient_nutrition n ON n.ingredient_id = mri.ingredient_id
    WHERE mri.recipe_id = p_recipe_id
      AND i.item_type = 'food'
  )
  SELECT
    l.ingredient_id,
    l.ingredient_name,
    l.quantity_base,
    l.base_unit_code,
    l.grams_used,
    (l.has_row AND l.grams_used IS NOT NULL) AS has_nutrition_data,
    round(l.grams_used / 100.0 * l.calories_kcal, 2),
    round(l.grams_used / 100.0 * l.protein_g, 2),
    round(l.grams_used / 100.0 * l.carbohydrate_g, 2),
    round(l.grams_used / 100.0 * l.fat_g, 2),
    round(l.grams_used / 100.0 * l.sodium_mg, 2),
    round(l.grams_used / 100.0 * l.sugar_g, 2),
    round(l.grams_used / 100.0 * l.fiber_g, 2),
    round(l.grams_used / 100.0 * l.calcium_mg, 2),
    round(l.grams_used / 100.0 * l.iron_mg, 2)
  FROM lines l
  ORDER BY l.ingredient_name;
$$;

REVOKE ALL ON FUNCTION public.calculate_recipe_nutrition(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_recipe_nutrition(uuid) TO authenticated;


-- 5a) Per-recipe prep-yield override (NULL = use ingredient default)
CREATE OR REPLACE FUNCTION public.set_recipe_item_prep_yield(
  p_item_id uuid,
  p_override numeric
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org_id uuid;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT organization_id INTO v_org_id
  FROM public.menu_recipe_items
  WHERE id = p_item_id;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'Recipe item not found.';
  END IF;

  IF NOT (SELECT private.has_org_role(v_org_id, ARRAY['owner', 'manager']::text[])) THEN
    RAISE EXCEPTION 'You do not have permission to edit recipes.';
  END IF;

  IF p_override IS NOT NULL AND (p_override <= 0 OR p_override > 100) THEN
    RAISE EXCEPTION 'Prep yield must be between 0 and 100.';
  END IF;

  UPDATE public.menu_recipe_items
  SET prep_yield_percentage_override = p_override
  WHERE id = p_item_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_recipe_item_prep_yield(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_recipe_item_prep_yield(uuid, numeric) TO authenticated;


-- 5b) Selling price
CREATE OR REPLACE FUNCTION public.set_recipe_selling_price(
  p_recipe_id uuid,
  p_price numeric
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_org_id uuid;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT organization_id INTO v_org_id
  FROM public.menu_recipes
  WHERE id = p_recipe_id;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'Recipe not found.';
  END IF;

  IF NOT (SELECT private.has_org_role(v_org_id, ARRAY['owner', 'manager']::text[])) THEN
    RAISE EXCEPTION 'You do not have permission to edit recipes.';
  END IF;

  IF p_price IS NOT NULL AND p_price < 0 THEN
    RAISE EXCEPTION 'Selling price cannot be negative.';
  END IF;

  UPDATE public.menu_recipes
  SET selling_price = p_price,
      updated_at = now()
  WHERE id = p_recipe_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_recipe_selling_price(uuid, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_recipe_selling_price(uuid, numeric) TO authenticated;

COMMIT;
