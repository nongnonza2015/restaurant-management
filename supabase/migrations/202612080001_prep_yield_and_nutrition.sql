-- Migration: 202612080001_prep_yield_and_nutrition.sql
-- แก้ไขจากร่างแรก: ใช้ชื่อตารางจริง menu_recipes / menu_recipe_items
-- และเปลี่ยนชื่อคอลัมน์เป็น prep_yield_percentage เพื่อไม่ชนกับ
-- menu_recipes.yield_servings ที่มีอยู่แล้ว (yield_servings = จำนวนที่เสิร์ฟได้,
-- prep_yield_percentage = เปอร์เซ็นต์วัตถุดิบที่ใช้ได้จริงหลังตัดแต่ง — คนละความหมาย)
--
-- หมายเหตุ: ไฟล์นี้แทนที่ร่างเดิม (202612080001_yield_and_nutrition.sql) ทั้งหมด
-- ถ้ายังไม่เคยรันร่างเดิม ให้ใช้ไฟล์นี้แทน ไม่ต้องรันทั้งสองไฟล์

-- ==========================================================
-- 1) Ingredients: ค่า default ของ prep yield ต่อวัตถุดิบ
-- ==========================================================
ALTER TABLE ingredients
  ADD COLUMN IF NOT EXISTS prep_yield_percentage NUMERIC(5,2) NOT NULL DEFAULT 100.00
    CHECK (prep_yield_percentage > 0 AND prep_yield_percentage <= 100);

COMMENT ON COLUMN ingredients.prep_yield_percentage IS
  'เปอร์เซ็นต์ของวัตถุดิบที่ใช้ได้จริงหลังตัดแต่ง/ปอกเปลือก (ไม่เกี่ยวกับ yield_servings ของสูตร) เป็นค่า default ที่ menu_recipe_items จะอ้างอิงถ้าไม่ override';

-- ==========================================================
-- 2) Menu Recipe Items: override ต่อสูตร (nullable = ใช้ default จาก ingredients)
-- ==========================================================
ALTER TABLE menu_recipe_items
  ADD COLUMN IF NOT EXISTS prep_yield_percentage_override NUMERIC(5,2)
    CHECK (prep_yield_percentage_override IS NULL
           OR (prep_yield_percentage_override > 0 AND prep_yield_percentage_override <= 100));

COMMENT ON COLUMN menu_recipe_items.prep_yield_percentage_override IS
  'ถ้าไม่เป็น NULL จะ override ค่า default prep yield ของ ingredient สำหรับรายการนี้ในสูตรนี้โดยเฉพาะ';

-- View ช่วยคำนวณปริมาณดิบที่ต้องเบิกจริงต่อหนึ่งรายการในสูตร
CREATE OR REPLACE VIEW menu_recipe_item_effective_yield AS
SELECT
  mri.id AS menu_recipe_item_id,
  mri.recipe_id,
  mri.ingredient_id,
  mri.quantity_base,                         -- ปริมาณ "ใช้ได้จริง" ตามสูตร (หน่วยฐาน)
  COALESCE(mri.prep_yield_percentage_override, i.prep_yield_percentage) AS effective_prep_yield_percentage,
  -- ปริมาณดิบที่ต้องเบิกจากสต็อก = ปริมาณที่ใช้ได้จริง / (prep_yield% / 100)
  ROUND(
    mri.quantity_base / (COALESCE(mri.prep_yield_percentage_override, i.prep_yield_percentage) / 100.0),
    4
  ) AS raw_quantity_to_deduct_base
FROM menu_recipe_items mri
JOIN ingredients i ON i.id = mri.ingredient_id;

-- ==========================================================
-- 3) Nutrition: ค่าอ้างอิงต่อวัตถุดิบ ต่อ 100g/100ml ของ "ของดิบ" ก่อนคิด prep yield
--    กรอกเองต่อวัตถุดิบ ไม่ auto-fetch จากฐานข้อมูลภายนอก
-- ==========================================================
CREATE TABLE IF NOT EXISTS ingredient_nutrition (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  ingredient_id UUID NOT NULL UNIQUE REFERENCES ingredients(id) ON DELETE CASCADE,

  calories_kcal        NUMERIC(8,2),
  protein_g            NUMERIC(8,2),
  carbohydrate_g       NUMERIC(8,2),
  fat_g                NUMERIC(8,2),

  sodium_mg            NUMERIC(8,2),
  sugar_g              NUMERIC(8,2),
  fiber_g              NUMERIC(8,2),
  calcium_mg           NUMERIC(8,2),
  iron_mg              NUMERIC(8,2),

  source_note          TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE ingredient_nutrition IS
  'ค่าโภชนาการอ้างอิง (ค่ากลาง) ต่อวัตถุดิบ ต่อ 100g หรือ 100ml ก่อนคิด prep yield — กรอกเองไม่ auto-fetch';

ALTER TABLE ingredient_nutrition ENABLE ROW LEVEL SECURITY;
-- TODO: เพิ่ม policy ให้ตรงกับ policy ของตาราง ingredients ที่มีอยู่
-- (ส่ง policy เดิมของ ingredients มาให้ผม mirror ให้ตรงกันได้)
