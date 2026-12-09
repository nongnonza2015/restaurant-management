# Restaurant Management System — Session Handover (รอบที่ 2)

สรุปสำหรับ Claude/วิศวกรคนถัดไป — เขียนเมื่อ 8 ธ.ค. 2569 (2026-12-08)

เอกสารนี้ต่อจาก **Session Handover 2026-12-08 (PDF ฉบับแรก)** และ **Engineering Project Brief** — อ่านคู่กัน
Repo: `nongnonza2015/restaurant-management` · branch `main` (push ครบแล้ว, working tree สะอาด) · Supabase ref `bpzmfoyqzojbphqdrrzv`

---

## 0. สถานะสั้นที่สุด

- โค้ดทุกอย่าง commit + push แล้ว (`12e5e08` → `c4cebd7`), `npm run build` ผ่าน, eslint ไฟล์ใหม่ผ่าน
- งานค้างทั้งหมดจาก PDF ฉบับแรกปิดแล้ว ยกเว้นเรื่องสี/ธีม (ดูข้อ 4)
- **ต้องยืนยันกับผู้ใช้ก่อนทำต่อ:** รัน migration `202612080007_update_menu_recipe.sql` แล้วหรือยัง และทดสอบหน้าแก้ไขสูตรผ่านไหม (ยังไม่ได้รับคำตอบ)

---

## 1. Migrations (รันผ่าน Supabase Dashboard → SQL Editor เท่านั้น)

| ไฟล์ | ทำอะไร | สถานะ |
|---|---|---|
| `202612080001_prep_yield_and_nutrition.sql` | prep_yield_percentage, override, view effective yield, ตาราง ingredient_nutrition | ✅ รันแล้ว (รอบก่อน) |
| `202612080002_recipe_costing.sql` | views ราคา + `calculate_recipe_cost` / `get_recipe_total_cost` | ✅ รันแล้ว (รอบก่อน) |
| `202612080003_ingredient_nutrition_rls.sql` | RLS ingredient_nutrition (อ่าน: สมาชิก, เขียน: owner/manager/purchasing) | ⚠️ แนะนำให้รันแล้ว แต่ผู้ใช้ไม่ได้ยืนยันชัด — ถ้าหน้า /nutrition บันทึกไม่ได้ (RLS error) ให้รันไฟล์นี้ |
| `202612080004_cost_views_security_invoker.sql` | ปิดช่องโหว่: views ราคาเดิมรันด้วยสิทธิ์ owner → ข้าม RLS เห็นราคาทุกร้าน ตอนนี้ `security_invoker = true` + revoke anon | ✅ ผู้ใช้รันและทดสอบผ่าน |
| `202612080005_production_batches.sql` | ตาราง production_batches/items + RPC `record_production` | ✅ ผู้ใช้รันและทดสอบผ่าน |
| `202612080006_packaging_price_nutrition.sql` | `ingredients.item_type`, `menu_recipes.selling_price`, `ingredient_nutrition.grams_per_piece`, `calculate_recipe_nutrition`, `set_recipe_item_prep_yield`, `set_recipe_selling_price` | ✅ ผู้ใช้รันและทดสอบผ่าน |
| `202612080007_update_menu_recipe.sql` | RPC `update_menu_recipe` (แก้หัวสูตร + sync รายการวัตถุดิบ atomic) | ❓ ยังไม่ยืนยัน |

ทุกไฟล์ตั้งแต่ 0003 เขียนให้ **รันซ้ำได้** (DROP POLICY IF EXISTS / CREATE OR REPLACE / ADD COLUMN IF NOT EXISTS) แต่ 0001/0002 อย่ารันซ้ำ

---

## 2. สิ่งที่ทำในเซสชันนี้ (เรียงตาม commit)

1. **Stock Receiving** (`app/stock-receiving/page.tsx`)
   - ปุ่ม submit แสดงทั้งโหมด normal และ PO (บั๊ก 3.2 เดิม)
   - error จาก RPC แปลเป็นไทย (`describeRpcError`) + เก็บข้อความต้นฉบับ
   - ตัวเลขประมาณการใช้ factor จาก `ingredient_unit_conversions` ให้ตรงกับ `receive_stock` (เดิมใช้ `units.factor_to_base` ผิด)
   - **สาเหตุจริงของ "รับสินค้าไม่ได้" (3.3 เดิม): ผู้ใช้กรอกปีเป็น พ.ศ.** ใน `<input type="date">` → เก็บเป็นปี ค.ศ. 2569 → วันผลิต "อยู่ในอนาคต" แก้โดยเปลี่ยนเป็น `components/thai-date-input.tsx` (dropdown วัน/เดือนไทย/ปี พ.ศ., value ยังเป็น ISO ค.ศ.) ใช้ใน stock-receiving และ purchase-orders/new
   - บรรจุภัณฑ์: เลือกแล้วเติมวันหมดอายุ +5 ปีให้อัตโนมัติ (receive_stock บังคับ expiry)
2. **Sidebar** `components/app-sidebar.tsx` + `components/app-shell.tsx` (ต่อใน `app/layout.tsx`)
   - role จริงคือ `owner | manager | purchasing | kitchen` (ไม่ใช่ kitchen_staff)
   - ซ่อนบน `/`, `/auth/*`, `/protected/*`
   - Next 16 + Cache Components: `usePathname` ต้องอยู่ใน `<Suspense>` และ **ห้ามสร้าง Supabase client ระหว่าง render ใน layout** (prerender พังถ้าไม่มี env) — สร้างใน useEffect
3. **Layout**: บังคับ light theme (`forcedTheme="light"`), `lang="th"`, title ไทย
4. **บันทึกการผลิต** `/production` + `record_production`: scale สูตรตาม servings/yield_servings, คิด prep yield, เช็คของไม่พอทุกตัวก่อน (นับเฉพาะ lot ไม่หมดอายุ), ตัดผ่าน `issue_stock` (FEFO) ทีละวัตถุดิบด้วย idempotency key ที่ derive จาก md5(request:ingredient), all-or-nothing, เก็บต้นทุนจริงจาก lot ที่ถูกตัด
5. **บรรจุภัณฑ์** = วัตถุดิบ `item_type = 'packaging'` (หน่วย pcs) ใส่ในสูตรได้ → คิดต้นทุน/ตัดสต็อกปกติ, ไม่นับโภชนาการ, หน้าสูตรแยก food vs packaging cost
6. **Yield %**: ค่าตั้งต้นแก้ที่หน้า `/ingredients`, override รายสูตรแก้ที่หน้าสูตร/หน้าแก้ไขสูตร
7. **โภชนาการ** `/nutrition`: กรอก macro (kcal, P, C, F) + micro (น้ำตาล, ใยอาหาร, โซเดียม, แคลเซียม, เหล็ก) ต่อ 100 g/ml ของดิบ, `grams_per_piece` สำหรับของหน่วยชิ้น — หน้าสูตรแสดงต่อ 1 ที่ (คิดจาก `quantity_base` = ส่วนที่กินได้, ml ถือว่า = g)
8. **หน้าสูตร** `/recipes/[id]`: ต้นทุน/ที่, ราคาขาย (แก้ได้), Food cost % (≤35% เขียว, ≤45% เหลือง), กำไรขั้นต้น, โภชนาการ, ปุ่ม แก้ไขสูตร / ทำสำเนา
9. **แก้ไขสูตร** `/recipes/[id]/edit` + `update_menu_recipe`

## 3. ข้อมูลจริงที่ยืนยันแล้ว

- สูตร "ข้าวหมูผัดกะหล่ำปลี" (`a83c6c24-2c39-475c-b26a-aa29758820ef`): **ต้นทุนรวม 26.98 บาท/ที่, has_missing_cost_data = false** — หมูสับ 150 g ≈ 19.35 (72%), กะหล่ำปลี 2.40, ข้าวหอมมะลิ 2.16, ซอสหอยนางรม 1.60, ข้าวกล้อง 1.47
- ผู้ใช้ทดสอบบันทึกการผลิตแล้ว (สต็อกถูกตัดจริงแล้ว 1 batch ขึ้นไป)

## 4. งานค้าง (เรียงตามลำดับแนะนำ)

1. ยืนยัน migration 0007 + ทดสอบหน้าแก้ไขสูตร
2. **แจ้งเตือนของใกล้หมด/ใกล้หมดอายุ** — dashboard หน้าแรกหลัง login (`ingredients.min_stock_qty` มีอยู่แล้ว, `inventory_lots.expiry_date`) ตอนนี้ `/` ยังเป็นหน้า starter ของ Supabase
3. **นับสต็อกจริง (stock count)** → สร้าง ADJUSTMENT_IN/OUT (movement types มีใน CHECK แล้ว แต่ยังไม่มี RPC)
4. **สูตรย่อย** (น้ำซุป/ซอสทำเอง)
5. **รายงาน** ต้นทุนรายวัน/เดือนจาก production_batches, เมนูกำไรดี/แย่
6. ปรับสี/ธีม — ตอนนี้แต่ละหน้า hardcode slate/blue; ผู้ใช้ยังไม่ได้บอกโทนที่ต้องการ (ถามก่อนทำ)
7. ข้อจำกัดที่รู้: เมนูทานที่ร้าน vs กลับบ้านต้องแยกเป็น 2 สูตร (ใช้ปุ่มทำสำเนา); หน้า `/production` แสดง "มีในคลัง" รวม lot หมดอายุ แต่ RPC นับเฉพาะที่ยังไม่หมดอายุ

## 5. ข้อควรระวัง / วิธีทำงานกับผู้ใช้

- ผู้ใช้สื่อสารภาษาไทย ไม่ใช่โปรแกรมเมอร์ → อธิบายทีละขั้น ศัพท์เทคนิคน้อย ให้ SQL พร้อมวาง
- ไม่มี Supabase CLI → ทุก migration รันใน **SQL Editor**; ไม่มี `gh` CLI
- `.env.local` มีแค่ `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (ผู้ใช้ลบ service role key ออกแล้ว — ดี อย่าขอคืน) → Claude query DB ตรงไม่ได้ ต้องให้ผู้ใช้รัน SELECT แล้วแปะผล
- ผู้ใช้รันเว็บในเครื่องด้วย `npm run dev` (http://localhost:3000)
- เครื่องนี้ไม่มี git identity global → commit ด้วย `git -c user.name=nongnonza2015 -c user.email=<อีเมลจาก git log>`; ผู้ใช้อนุญาตให้ push `main` ได้
- Next.js 16.5 + Cache Components — อ่าน `node_modules/next/dist/docs/` ก่อนเขียนโค้ด Next (AGENTS.md)
- ชื่อตารางสูตร: `menu_recipes` / `menu_recipe_items` เสมอ; คอลัมน์ `prep_yield_percentage` (≠ `yield_servings`)
- การเขียนตาราง recipe ทำผ่าน RPC เท่านั้น (ตารางให้ authenticated แค่ SELECT)
- ผู้ใช้กรอกปี พ.ศ. — ห้ามใช้ `<input type="date">` ตรง ๆ ใช้ `ThaiDateInput`
