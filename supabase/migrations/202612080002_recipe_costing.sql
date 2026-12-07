-- Migration: 202612080002_recipe_costing.sql
-- ต้องรัน 202612080001_prep_yield_and_nutrition.sql ก่อน (ต้องมี prep_yield_percentage แล้ว)
--
-- สร้าง:
--   1) view ingredient_current_unit_cost  -> ราคาเฉลี่ยถ่วงน้ำหนักของ lot ที่เหลืออยู่
--   2) view ingredient_latest_unit_cost   -> ราคาจาก lot ล่าสุดที่เคยรับ (fallback)
--   3) RPC calculate_recipe_cost(recipe_id) -> ต้นทุนแยกรายวัตถุดิบ
--   4) RPC get_recipe_total_cost(recipe_id) -> ต้นทุนรวม + ต้นทุนต่อหนึ่งเสิร์ฟ

-- ==========================================================
-- 1) ราคาเฉลี่ยถ่วงน้ำหนักจาก lot ที่ยังมีของเหลืออยู่จริง (สะท้อนมูลค่าสต็อกปัจจุบัน)
-- ==========================================================
CREATE OR REPLACE VIEW ingredient_current_unit_cost AS
SELECT
  ingredient_id,
  organization_id,
  SUM(remaining_qty_base * unit_cost_base) / NULLIF(SUM(remaining_qty_base), 0) AS avg_unit_cost_base
FROM inventory_lots
WHERE remaining_qty_base > 0
GROUP BY ingredient_id, organization_id;

COMMENT ON VIEW ingredient_current_unit_cost IS
  'ราคาต่อหน่วยฐานเฉลี่ยถ่วงน้ำหนัก คำนวณจาก lot ที่ยังมีของเหลืออยู่จริงเท่านั้น';

-- ==========================================================
-- 2) Fallback: ราคาจาก lot ล่าสุดที่เคยรับ (เผื่อไม่มีของเหลือในสต็อกเลย)
-- ==========================================================
CREATE OR REPLACE VIEW ingredient_latest_unit_cost AS
SELECT DISTINCT ON (ingredient_id)
  ingredient_id,
  organization_id,
  unit_cost_base,
  received_at
FROM inventory_lots
ORDER BY ingredient_id, received_at DESC;

COMMENT ON VIEW ingredient_latest_unit_cost IS
  'ราคาต่อหน่วยฐานจาก lot ล่าสุดที่เคยรับเข้า ใช้เป็น fallback เมื่อไม่มีสต็อกเหลือให้คำนวณเฉลี่ย';

-- ==========================================================
-- 3) RPC: ต้นทุนแยกรายวัตถุดิบของสูตรหนึ่งสูตร
-- ==========================================================
CREATE OR REPLACE FUNCTION calculate_recipe_cost(p_recipe_id UUID)
RETURNS TABLE (
  ingredient_id UUID,
  ingredient_name TEXT,
  quantity_needed_base NUMERIC,
  base_unit_code TEXT,
  prep_yield_percentage NUMERIC,
  raw_quantity_to_deduct_base NUMERIC,
  unit_cost_base NUMERIC,
  cost_source TEXT,
  line_cost NUMERIC
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    mri.ingredient_id,
    i.name AS ingredient_name,
    mri.quantity_base AS quantity_needed_base,
    mri.base_unit_code,
    COALESCE(mri.prep_yield_percentage_override, i.prep_yield_percentage) AS prep_yield_percentage,
    ROUND(
      mri.quantity_base / (COALESCE(mri.prep_yield_percentage_override, i.prep_yield_percentage) / 100.0),
      4
    ) AS raw_quantity_to_deduct_base,
    COALESCE(cur.avg_unit_cost_base, lat.unit_cost_base, 0) AS unit_cost_base,
    CASE
      WHEN cur.avg_unit_cost_base IS NOT NULL THEN 'current_stock_avg'
      WHEN lat.unit_cost_base IS NOT NULL THEN 'latest_receipt_fallback'
      ELSE 'no_cost_data'
    END AS cost_source,
    ROUND(
      (mri.quantity_base / (COALESCE(mri.prep_yield_percentage_override, i.prep_yield_percentage) / 100.0))
      * COALESCE(cur.avg_unit_cost_base, lat.unit_cost_base, 0),
      2
    ) AS line_cost
  FROM menu_recipe_items mri
  JOIN ingredients i ON i.id = mri.ingredient_id
  LEFT JOIN ingredient_current_unit_cost cur ON cur.ingredient_id = mri.ingredient_id
  LEFT JOIN ingredient_latest_unit_cost lat ON lat.ingredient_id = mri.ingredient_id
  WHERE mri.recipe_id = p_recipe_id;
$$;

COMMENT ON FUNCTION calculate_recipe_cost(UUID) IS
  'คืนต้นทุนแยกรายวัตถุดิบของสูตรหนึ่งสูตร รวม cost_source บอกว่าราคาที่ใช้มาจากไหน (ช่วยตรวจสอบความน่าเชื่อถือของตัวเลข)';

-- ==========================================================
-- 4) RPC: ต้นทุนรวม + ต้นทุนต่อหนึ่งเสิร์ฟของสูตรหนึ่งสูตร
-- ==========================================================
CREATE OR REPLACE FUNCTION get_recipe_total_cost(p_recipe_id UUID)
RETURNS TABLE (
  recipe_id UUID,
  recipe_name TEXT,
  yield_servings NUMERIC,
  total_cost NUMERIC,
  cost_per_serving NUMERIC,
  has_missing_cost_data BOOLEAN
)
LANGUAGE sql
STABLE
AS $$
  SELECT
    mr.id AS recipe_id,
    mr.name AS recipe_name,
    mr.yield_servings,
    ROUND(SUM(c.line_cost), 2) AS total_cost,
    ROUND(SUM(c.line_cost) / NULLIF(mr.yield_servings, 0), 2) AS cost_per_serving,
    BOOL_OR(c.cost_source = 'no_cost_data') AS has_missing_cost_data
  FROM menu_recipes mr
  JOIN calculate_recipe_cost(p_recipe_id) c ON true
  WHERE mr.id = p_recipe_id
  GROUP BY mr.id, mr.name, mr.yield_servings;
$$;

COMMENT ON FUNCTION get_recipe_total_cost(UUID) IS
  'ต้นทุนรวมและต้นทุนต่อหนึ่งเสิร์ฟของสูตร has_missing_cost_data = true แปลว่ามีวัตถุดิบบางตัวยังไม่เคยมีการรับเข้าสต็อกเลย ตัวเลขจึงอาจไม่สมบูรณ์';
