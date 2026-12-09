# ลับแล (lablarr) — Restaurant Management System · Handover (ฉบับล่าสุด)

อัปเดตล่าสุด: 9 ธ.ค. 2569 (2026-12-09) — ไฟล์นี้คือฉบับปัจจุบันเสมอ แก้ไฟล์นี้แทนการสร้างไฟล์ใหม่ (ฉบับเก่าดูได้จากประวัติ git: `docs/HANDOVER-2026-12-08-session2.md`)

Repo: `nongnonza2015/restaurant-management` · branch `main` · Supabase project ref `bpzmfoyqzojbphqdrrzv`
ร้าน: **ลับแล (lablarr)** ร้านอาหารคลีน ขายผ่าน **LINE MAN, Grab Food และ ShopeeFood** (ไม่มีหน้าร้าน/สั่งตรง) — ชื่อร้านอยู่ที่ `lib/brand.ts`
Stack: Next.js 16.5 (App Router + Cache Components) · React 19 · Supabase (`@supabase/ssr`) · Tailwind 3 · shadcn/ui

---

## 0. สถานะสั้นที่สุด

- ฟีเจอร์ในแผนเดิมทำครบแล้ว ได้แก่ แจ้งเตือนสต็อก, นับสต็อก, สูตรย่อย, รายงาน และบรรจุภัณฑ์แบบทานที่ร้าน/กลับบ้านในสูตรเดียว
- 9 ธ.ค.: ตั้งเครื่องใหม่ → `npm install` สำเร็จ, `tsc` ผ่าน, `eslint` ผ่าน (ลบตัวแปรไม่ได้ใช้ 2 ตัวใน `app/stock-receiving/page.tsx`), `next build` ผ่าน (ทดสอบด้วยค่า env ชั่วคราว), ลบ `restaurant-management-1.zip` (สำเนาโปรเจกต์เก่าที่เผลอ commit ไว้) ออกจาก repo
- 9 ธ.ค. (ต่อ): ทำ **ระยะ 1** ของแผนลับแลเสร็จ — ชื่อร้านในเมนู/แท็บ, หน้า `/cost-analysis` (กราฟสลับ วงกลม/แท่ง/เส้น/ตาราง), หน้า `/price-compare` (แฟ้มเปรียบเทียบราคา), ไลบรารีกราฟ `recharts` 3.11, migration ใหม่ `202612090001_cost_analysis_and_price_compare.sql` — build ผ่านแล้ว แต่ **ยังไม่ได้ทดสอบกับข้อมูลจริง** (ผู้ใช้ต้องรัน migration ก่อน)
- 9 ธ.ค. (ต่อ): ทำ **ระยะ 2 (ยอดขาย) และระยะ 3 (บัญชีบริหาร)** เสร็จ — หน้า `/finance`, `/sales`, `/expenses`, `/sales-channels` + migration `202612090002_sales_and_accounting.sql` · build ผ่าน · SQL ทั้ง 20261209-0001/0002 **ทดสอบใน PGlite แล้ว** (รันได้ รันซ้ำได้ ตัวเลขถูก ข้อมูลผิดถูกปฏิเสธ) แต่ยังไม่ได้ทดสอบกับ Supabase จริง
- คู่มือการใช้งานสำหรับเจ้าของร้าน: `docs/USER-GUIDE.md`
- 9 ธ.ค.: ผู้ใช้ยืนยันว่า **รัน migration ครบทุกไฟล์ถึง `202612090008` บน Supabase จริงแล้ว** และเปิดเว็บแล้วไม่มีปัญหา · ขั้นต่อไปคือทดสอบปิดยอดด้วยข้อมูลร้านจริง

---

## 1. ตั้งเครื่องใหม่ (Windows)

1. ติดตั้ง Node.js (ตอนนี้ใช้ v26) — ถ้า terminal ใน VS Code หา `node`/`npm` ไม่เจอหลังติดตั้ง ให้ปิด-เปิด VS Code ใหม่ (หรือรีสตาร์ทเครื่อง)
2. สร้าง `.env.local` ที่ root (ไฟล์นี้ถูก gitignore ไม่ขึ้น GitHub):
   ```
   NEXT_PUBLIC_SUPABASE_URL=https://bpzmfoyqzojbphqdrrzv.supabase.co
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<Supabase Dashboard → Project Settings → API Keys → publishable key>
   ```
   ใส่แค่ 2 ค่านี้ **ห้ามใส่ service role key**
3. `npm install`
4. `npm run dev` → http://localhost:3000 (`/` จะ redirect ไป `/dashboard`)

ถ้าไม่มี `.env.local` แล้วสั่ง `npm run build` จะล้มตอน prerender (`/production`, `/ingredients` ฯลฯ สร้าง Supabase client ใน `useMemo`) — อาการนี้ไม่ใช่บั๊กในโค้ด แค่ต้องมี env

---

## 2. Migrations (รันผ่าน Supabase Dashboard → SQL Editor เท่านั้น — ไม่มี Supabase CLI)

| ไฟล์ | ทำอะไร | สถานะ |
|---|---|---|
| `20261204*` (0001–0007) | stock receiving, FEFO, PO, recipe BOM | ✅ รันแล้ว |
| `202612080001` prep_yield_and_nutrition | prep yield + ตาราง ingredient_nutrition | ✅ รันแล้ว (**อย่ารันซ้ำ**) |
| `202612080002` recipe_costing | views/ฟังก์ชันต้นทุน | ✅ รันแล้ว (**อย่ารันซ้ำ**) |
| `202612080003` ingredient_nutrition_rls | RLS ของ ingredient_nutrition | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612080004` cost_views_security_invoker | ปิดช่องโหว่ views ข้าม RLS | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612080005` production_batches | ตารางการผลิต + `record_production` | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612080006` packaging_price_nutrition | item_type, selling_price, grams_per_piece ฯลฯ | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612080007` update_menu_recipe | RPC `update_menu_recipe` (ตอนนี้แอปไม่ได้เรียกแล้ว แทนด้วย `save_menu_recipe_with_packaging`) | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612080008` record_stock_count | ตาราง `stock_count_requests` + RPC `record_stock_count` (ปรับ ADJUSTMENT_IN/OUT) | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612080009` subrecipes | `menu_recipe_components`, `menu_recipes.yield_unit_code`, `save_menu_recipe`, ปรับฟังก์ชันต้นทุน/โภชนาการ/การผลิตให้รองรับสูตรย่อย | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612080010` production_reports | `get_production_cost_report`, `get_recipe_profit_report` | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612080011` service_mode_packaging | `menu_recipe_items.packaging_for`, `production_batches.service_mode`, `save_menu_recipe_with_packaging` | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612090001` cost_analysis_and_price_compare | RPC `get_cost_analysis_report` (owner/manager), ตาราง `price_compare_folders` + `price_quotes` (อ่าน/เพิ่ม: ทุกคนในร้าน, แก้/ลบ: owner/manager/purchasing) | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612090002` sales_and_accounting | ตาราง `sales_channel_settings` (GP %), `channel_menu_prices`, `daily_sales_summaries` + `daily_sales_items` (เขียนผ่าน RPC `save_daily_sales` เท่านั้น), `expenses` · RPC `get_finance_report` · ทุกตาราง owner/manager เท่านั้น | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612090003` receiving_conversion | รับสินค้าตาม PO ด้วยอัตราแปลงที่บันทึกในใบสั่งซื้อ และป้องกันการบันทึกคำขอเดิมซ้ำ | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612090004` price_quote_permissions | จำกัดคอลัมน์ที่แก้ไขได้ในแฟ้มราคา และตรวจค่าราคาที่บันทึก | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612090005` require_production_consumption | กันการบันทึกรอบผลิตที่ไม่มีรายการตัดสต็อก | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612090006` sales_history | รักษา GP และต้นทุนต่อจานเดิมเมื่อแก้ยอดโอนย้อนหลัง | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612090007` shopee_channel | เพิ่ม ShopeeFood: ขยาย CHECK `channel` ใน 3 ตาราง และ**แก้เฉพาะจุด**รายการแอปใน `save_daily_sales` ที่ติดตั้งอยู่ (ไม่เขียนทับทั้งฟังก์ชัน) · รันซ้ำได้ | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |
| `202612090008` atomic_channel_settings | บันทึก GP และราคาเมนูที่แก้พร้อมกัน ถ้าข้อมูลส่วนหนึ่งผิดให้ยกเลิกทั้งชุด และแยก 0% ออกจากยังไม่ได้ตั้งค่า | ✅ รันแล้ว (ผู้ใช้ยืนยัน 9 ธ.ค.) |

ใช้ผลตรวจด้านล่างเลือก migration ที่ยังขาด แล้วรันตามลำดับชื่อไฟล์

**SQL เช็กว่ารันอะไรไปแล้วบ้าง** (วางใน SQL Editor แล้วกด Run — `ran = false` คือยังไม่ได้รัน):

```sql
SELECT '0003' AS migration, EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ingredient_nutrition') AS ran
UNION ALL SELECT '0007', EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'update_menu_recipe')
UNION ALL SELECT '0008', to_regclass('public.stock_count_requests') IS NOT NULL
UNION ALL SELECT '0009', to_regclass('public.menu_recipe_components') IS NOT NULL
UNION ALL SELECT '0010', EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'get_recipe_profit_report')
UNION ALL SELECT '0011', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'menu_recipe_items' AND column_name = 'packaging_for')
UNION ALL SELECT '20261209-0001', to_regclass('public.price_quotes') IS NOT NULL
UNION ALL SELECT '20261209-0002', to_regclass('public.daily_sales_summaries') IS NOT NULL
UNION ALL SELECT '20261209-0003', to_regprocedure('private.receive_stock(uuid,uuid,text,text,uuid,jsonb,boolean)') IS NOT NULL
UNION ALL SELECT '20261209-0004', EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.price_quotes') AND conname = 'price_quotes_finite_values')
UNION ALL SELECT '20261209-0005', EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('public.production_batches') AND tgname = 'production_batch_has_consumption')
UNION ALL SELECT '20261209-0006', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'daily_sales_items' AND column_name = 'has_missing_cost')
UNION ALL SELECT '20261209-0007', EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.daily_sales_summaries') AND pg_get_constraintdef(oid) LIKE '%shopee%')
UNION ALL SELECT '20261209-0008', to_regprocedure('public.save_sales_channel_settings(uuid,jsonb,jsonb)') IS NOT NULL;
```

---

## 3. หน้าต่าง ๆ ในระบบ (เมนูด้านข้าง `components/app-sidebar.tsx`)

| เส้นทาง | หน้า | ใครเห็น |
|---|---|---|
| `/dashboard` | หน้าหลัก: วัตถุดิบใกล้หมด (ต่ำกว่า `min_stock_qty`), ล็อตใกล้หมดอายุ (ทุก role) + ส่วน "ยอดขายและกำไร" เฉพาะ owner/manager: ยอดขายเมื่อวาน, เดือนนี้เทียบเดือนก่อนถึงวันเดียวกัน, กำไรสุทธิเดือนนี้ (ใช้ `get_finance_report`), เตือนแอปที่ยังไม่บันทึกยอดเมื่อวาน (แอปที่มียอดใน 14 วัน), เมนูขาดทุนหลัง GP | ทุก role |
| `/reports` | รายงานต้นทุนการผลิตตามช่วงวันที่ + กำไรรายเมนู | owner, manager |
| `/cost-analysis` | กราฟวิเคราะห์ต้นทุน: ค่าซื้อตามหมวด/รายเดือน/ผู้จำหน่าย/วัตถุดิบ, ต้นทุนผลิตจริงตามหมวด/วัตถุดิบ, สัดส่วนต้นทุนในเมนูเดียว | owner, manager |
| `/price-compare` | แฟ้มเปรียบเทียบราคา: แฟ้มต่อสินค้า, จดราคาหลายแหล่ง, คิดเป็น ฿/กก. ฿/ลิตร ฿/ชิ้น, ไฮไลต์ถูกสุด, เทียบราคาซื้อจริงล่าสุด, กราฟราคาย้อนหลัง | ทุก role (แก้/ลบ: owner, manager, purchasing) |
| `/finance` | บัญชีและสถิติ: กำไรสุทธิ, "ขาย 100 บาท เงินไปไหน", งบกำไรขาดทุนรายเดือน, ยอดขายรายวัน/ตามแอป, GP ที่จ่าย, เมนูขายดี, กำไรต่อเมนู, ค่าใช้จ่ายตามหมวด, ดาวน์โหลด CSV (เปิดใน Excel) | owner, manager |
| `/sales` | บันทึกยอดขายรายวัน: เลือกวัน + แอป → จำนวนจานต่อเมนู (ปุ่ม +/−), จำนวนออเดอร์, ส่วนลดร้าน, ยอดโอนจริง (ถ้ารู้) — **ไม่ตัดสต็อก** | owner, manager |
| `/expenses` | รายจ่ายของร้านตามหมวด (ค่าเช่า น้ำไฟ แก๊ส ค่าแรง โฆษณา ฯลฯ) ดูรายเดือน | owner, manager |
| `/sales-channels` | ตั้ง GP % ต่อแอป + ราคาเมนูในแต่ละแอป พร้อมกำไร/จานหลัง GP และ "ราคาแนะนำ" (food cost ≤ 35% ของเงินที่ได้จริง) | owner, manager |
| `/production` | บันทึกการผลิต เลือกทานที่ร้าน/กลับบ้าน ตัดสต็อกแบบ FEFO | ฝั่งครัว |
| `/inventory` | สต็อกคงเหลือ + ฟอร์มนับสต็อกจริง (`stock-count-form.tsx`) | ทุก role |
| `/stock-receiving` | รับสินค้าเข้าคลัง (ปกติ / ตาม PO) | ฝั่งจัดซื้อ |
| `/stock-movements` | เบิก / เคลื่อนไหวสต็อก | ฝั่งครัว |
| `/purchase-orders`, `/purchase-orders/new` | ใบสั่งซื้อ | ฝั่งจัดซื้อ |
| `/suppliers` | ผู้จำหน่าย | ฝั่งจัดซื้อ |
| `/ingredients` | วัตถุดิบ (+ yield % ตั้งต้น, item_type ingredient/packaging) | ทุก role |
| `/unit-conversions` | การแปลงหน่วย | ฝั่งจัดซื้อ |
| `/recipes`, `/recipes/new`, `/recipes/[id]`, `/recipes/[id]/edit` | สูตรอาหาร, สูตรย่อย, บรรจุภัณฑ์ตามรูปแบบเสิร์ฟ, ต้นทุน, ราคาขาย, food cost %, โภชนาการ | ทุก role |
| `/nutrition` | ข้อมูลโภชนาการต่อ 100 g/ml | ทุก role |

Role จริงมี `owner | manager | purchasing | kitchen` (ไม่ใช่ kitchen_staff)

### ฟีเจอร์ที่เพิ่มใน commit `fa0bb25` และ `cff03a9` (หลังบันทึกฉบับก่อน)
- **Dashboard** แทนหน้า starter ของ Supabase (`/` redirect ไป `/dashboard`)
- **นับสต็อก** ทีละล็อต ใส่จำนวนที่นับได้ + เหตุผล → RPC `record_stock_count` สร้าง ADJUSTMENT_IN/OUT (เห็นประวัติเฉพาะ owner/manager) ล็อตมีจำนวนมากกว่าที่รับเข้าได้ (ลบ CHECK เดิมออกแล้ว)
- **สูตรย่อย** สูตรหนึ่งใส่สูตรอื่นเป็นส่วนประกอบได้ (`menu_recipe_components`) ผลผลิตของสูตรตั้งหน่วยได้เป็น serving/g/ml/pcs (`yield_unit_code`) และฟอร์มใช้ร่วมกันที่ `app/recipes/recipe-composition-fields.tsx`
- **รายงาน** `/reports` เลือกช่วงวันที่ได้ (`date-range-form.tsx`)
- **ทานที่ร้าน / กลับบ้านในสูตรเดียว** บรรจุภัณฑ์แต่ละรายการตั้ง `packaging_for` = all / dine_in / takeaway (`lib/service-modes.ts`, `components/service-mode-select.tsx`) ตอนบันทึกการผลิตเลือก service_mode ได้ batch เก่าจะมีค่าเป็น null — **ไม่ต้องแยกเป็น 2 สูตรแล้ว**
- หน้า `/production` นับ "มีในคลัง" เฉพาะล็อตที่ยังไม่หมดอายุแล้ว (ตรงกับ RPC)

### RPC ที่แอปเรียกอยู่ตอนนี้ (หน้าสูตร/การผลิต/รายงาน)
`calculate_recipe_cost`, `calculate_recipe_nutrition`, `get_production_cost_report`, `get_recipe_profit_report`, `record_production`, `record_stock_count`, `save_menu_recipe_with_packaging`, `set_recipe_item_prep_yield`, `set_recipe_selling_price` (และ RPC เดิมของรับสินค้า/PO/เบิกสต็อก)

---

### บัญชีบริหาร (`lib/finance.ts`) — วิธีคิด
- ยอดขาย = Σ จำนวน × ราคาในแอป (ราคา: `channel_menu_prices` → ถ้าไม่มีใช้ `menu_recipes.selling_price`)
- เงินที่ร้านได้จริง = ยอดโอนจริงที่กรอก **หรือ** ยอดขาย − ส่วนลดร้าน − ยอดขาย × GP% · ค่าธรรมเนียมแอป = ยอดขาย − ส่วนลด − เงินที่ได้จริง
- ต้นทุนอาหาร = Σ จำนวน × ต้นทุน/จานแบบ **กลับบ้าน** (รวมบรรจุภัณฑ์) ที่ snapshot ตอนบันทึก — แก้สูตรทีหลังไม่กระทบยอดเก่า (กดบันทึกวันนั้นใหม่เพื่ออัปเดต)
- กำไรสุทธิ = เงินที่ได้จริง − ต้นทุนอาหาร − รายจ่าย · ค่าวัตถุดิบ **ไม่** ต้องจดในรายจ่าย (กันนับซ้ำ) — หน้า `/finance` แสดงยอดซื้อเข้าคลังเทียบต้นทุนตามสูตรไว้ดูของเสีย/ค้างสต็อก
- บันทึกวัน+แอปเดิมซ้ำ = แทนที่ของเดิม · ส่งรายการว่างและตัวเลขเป็น 0 = ลบวันนั้น · ห้ามวันที่ในอนาคต
- แอปที่รองรับ: `lineman`, `grab`, `shopee` · เพิ่มแอปใหม่ในอนาคต: ทำ migration แบบ `202612090007_shopee_channel.sql` (ขยาย CHECK 3 ตาราง + แก้รายการใน `save_daily_sales`) แล้วเพิ่มใน `SALES_CHANNELS` / `CHANNEL_LABELS` ใน `lib/finance.ts` — หน้าเว็บทุกหน้าวนจากค่าคงที่นี้
- "รูปแบบการเสิร์ฟ" (`lib/service-modes.ts`) คือการเลือก**บรรจุภัณฑ์**เท่านั้น ไม่ใช่แอป — ป้ายชื่อเป็น "กลับบ้าน / เดลิเวอรี" และมีคำอธิบายใต้ช่องเลือก (`components/service-mode-select.tsx`) เพราะผู้ใช้เคยสับสน

### คำแนะนำที่ให้ผู้ใช้แล้ว (9 ธ.ค.)
- **ข้าวหุง** (5 กก. หุงได้ 11,000 g ใช้ 150 g/จาน): ใช้**สูตรย่อย** "ข้าวสวย (หุงแล้ว)" ผลผลิต 11000 กรัม วัตถุดิบข้าวสาร 5000 g แล้วใส่สูตรย่อย 150 g ในเมนู — ห้ามใช้ yield % (สูงสุด 100%)
- **หน่วยฐาน** คงเป็นกรัม รับสินค้าเป็นกิโลกรัมได้
- **ไม่แนะนำแยกคลัง** สินค้าสด/ช่องแข็ง เพราะบันทึกการผลิตตัดได้ทีละคลัง → ใช้หมวดวัตถุดิบแทน
- ผู้จำหน่าย Go Wholesale / Makro / Lotus's → ผู้ใช้เพิ่มเองที่หน้าผู้จำหน่าย

### ธีมลับแล
- มีการปรับธีม (ไม่ได้มาจากเซสชันนี้) เพิ่มคลาส `lablarr-workspace` (พื้นหลังหน้า), `lablarr-hero` (หัวหน้าสีเขียวเข้ม), `lablarr-panel` (การ์ด) ใน `app/globals.css` — หน้าใหม่ใช้คลาสเหล่านี้
- หน้าเก่าทุกหน้า (คลัง สูตร จัดซื้อ รายงาน ฯลฯ) เปลี่ยนพื้นเป็น `lablarr-workspace` และเปลี่ยนสีน้ำเงิน (`blue-*`) เป็นเขียว (`emerald-*`) แล้ว แต่ยังคงโครงหัวหน้าแบบเดิม (ไม่ได้ใช้ `lablarr-hero` เพราะมีปุ่ม/ป้ายสถานะสีอ่อนอยู่ในหัว) ป้ายภาษาอังกฤษ เช่น "RESTAURANT MANAGEMENT / INVENTORY" เปลี่ยนเป็นภาษาไทยแล้ว
- หน้าใหม่: ใช้ปุ่มหลัก `bg-emerald-800 hover:bg-emerald-900` ห้ามกลับไปใช้ `blue-*` (ยกเว้นลิงก์ภายนอกในแฟ้มราคา)

### กราฟ (`components/charts/flexible-chart.tsx`)
- คอมโพเนนต์เดียวใช้ทุกที่: `kinds` = `bar` (แท่งแนวนอนเรียงมากไปน้อย — ค่าเริ่มต้นของสัดส่วน), `pie`, `column`, `line` + ปุ่ม "ตาราง" เสมอ
- `unit="จาน"` แสดงเป็นจำนวนแทนบาท
- `measure="rate"` สำหรับราคาต่อหน่วย (ไม่แสดง % และไม่ยุบรวม "อื่น ๆ"), `highlightFirst` ทำแท่งแรกเป็นสีเขียว ที่เหลือเทา
- สีใช้ชุด categorical ที่ผ่าน validator ของ dataviz skill (ลำดับคงที่ ห้ามสุ่มสีเพิ่ม); วงกลมยุบเกิน 6 ชิ้นเป็น "อื่น ๆ", แท่งเกิน 9
- Next 16 + Cache Components: ห้ามเรียก `new Date()` ระหว่าง render ใน client component (build ล้ม) → ตั้งค่าใน `useEffect` แบบ `/price-compare`

## 4. แผนร้านลับแล (ผู้ใช้เลือกแล้ว 9 ธ.ค.)

ทั้ง 3 ระยะทำเสร็จแล้ว (รอผู้ใช้รัน migration และทดสอบกับข้อมูลจริง)

- **ระยะ 1:** ชื่อร้าน, กราฟวิเคราะห์ต้นทุน, แฟ้มเปรียบเทียบราคา
- **ระยะ 2 ยอดขาย:** ช่องทาง = **LINE MAN, Grab Food, ShopeeFood** (เพิ่ม ShopeeFood ใน `202612090007_shopee_channel.sql`) · บันทึกแบบ **กรอกสรุปรายวัน** (เลือกวัน + แอป → ใส่จำนวนที่ขายต่อเมนู) · ตั้งค่า % GP ของแต่ละแอป และราคาขายต่อแอป (ต่างจาก `menu_recipes.selling_price` ได้) · กราฟยอดขายตามแอป, เมนูขายดี, GP ที่จ่าย · การนำเข้าไฟล์จากแอปยังไม่ทำ (ทำได้ถ้าผู้ใช้ส่งไฟล์ตัวอย่างรายงานจาก LINE MAN/Grab Merchant)
- **ระยะ 3 บัญชี:** ระดับ **บัญชีบริหาร** (ไม่ต้องแยก VAT/ภาษีหัก ณ ที่จ่าย) · บันทึกรายจ่ายตามหมวด (ค่าเช่า ค่าไฟ แก๊ส ค่าแรง ค่าโฆษณาในแอป ฯลฯ) · งบกำไรขาดทุนรายเดือน: ยอดขาย − GP − ต้นทุนอาหาร − ค่าใช้จ่าย = กำไรสุทธิ · export Excel

## 5. เทียบฟังก์ชันกับโจทย์และแผนพัฒนาต่อ

| โจทย์ร้านลับแล | ระบบที่มี | ช่องว่างที่ต้องปิด |
|---|---|---|
| ขายและปิดยอดหลายแอป | LINE MAN, Grab Food, ShopeeFood มี GP และราคาต่อเมนู บันทึกจำนวนจาน ส่วนลด และยอดโอนต่อวัน | ใบโอนที่รวมหลายวันยังต้องแบ่งยอดเอง การคืนเงินและยอดปรับต่างวันยังไม่มีรายการแยก |
| รู้กำไรจริงและต้นทุนต่อเมนู | รายจ่ายเป็นหมวด กำไรขาดทุนตามช่วงเวลา ประวัติ GP/ต้นทุนต่อจาน และ CSV | รายงานรวมยอดรับจริงกับประมาณการ ต้นทุนสูตรที่ขาดและค่าธรรมเนียมที่จดซ้ำทำให้กำไรคลาดเคลื่อนได้ |
| เห็นสัดส่วนและแนวโน้ม | สลับวงกลม แท่ง เส้น หรือตารางตามชนิดข้อมูล มีกราฟต้นทุนและยอดขาย | เพิ่มสรุปที่ชี้ว่ารายการใดต้องตรวจ เช่น วันยังไม่กรอกยอดโอน เมนูต้นทุนไม่ครบ และกำไรต่ำหลัง GP |
| เทียบราคาจากหลายแหล่ง | แฟ้มต่อสินค้า ประวัติราคาตามแหล่ง เทียบต่อกิโล ลิตร หรือชิ้น และเลือกหน่วยได้เมื่อแฟ้มมีหลายหน่วย | ราคาที่ใช้งานจริงยังควรแยกค่าขนส่ง ส่วนลด และอายุของใบเสนอราคา |
| ใช้ง่ายและดูแลต่อได้ | ธีมร่วม ภาษาไทย หน้าเข้าสู่ระบบรองรับจอเล็ก และคู่มือเจ้าของร้าน | ทดสอบเส้นทางหลังล็อกอินกับแต่ละบทบาทบนมือถือ และเก็บโครงฐานข้อมูลตั้งต้นเพื่อสร้างระบบทดสอบใหม่ได้จาก repo |

### 5.1 ยืนยันระบบกับข้อมูลจริง

- [ ] ตรวจสถานะ migration ตามข้อ 2 ติดตั้งไฟล์ที่ขาดตามลำดับ และยืนยันว่าระบบเปิดใช้ได้ด้วยสิทธิ์ของเจ้าของร้าน ผู้จัดการ จัดซื้อ และครัว ทดสอบงานตามบทบาทบนมือถือด้วย
- [ ] ทดสอบรับของตามใบสั่งซื้อบางส่วน ตัดสต็อกเมื่อผลิต เทียบราคาต่างขนาดในหน่วยเดียวกัน และบันทึกยอดขายของแต่ละช่องทางที่ร้านใช้งาน
- **เกณฑ์เสร็จ** ปิดยอดจากข้อมูลจริงครบอย่างน้อยหนึ่งรอบโอน ตรวจยอดขาย ส่วนลด ยอดโอน ต้นทุน และกำไรเทียบกับหลักฐาน และบันทึกคำอธิบายของส่วนต่างที่พบ

### 5.2 กระทบยอดเงินโอนจากแอป

- [ ] เพิ่มบันทึกรอบโอนพร้อมช่องทาง วันที่โอน เลขอ้างอิง ยอดโอน และวันที่ขายที่ครอบคลุม รองรับใบโอนเดียวที่รวมหลายวันขาย
- [ ] แสดงยอดประมาณการ ยอดที่ยืนยันจากใบโอน และส่วนต่างในหน้าบัญชี พร้อมเปิดดูที่มาของค่าธรรมเนียม เงินคืน และยอดปรับได้
- **เกณฑ์เสร็จ** ยอดของแต่ละรอบโอนตรวจสอบกับหลักฐานได้ และรายการขายหนึ่งรายการถูกนับในยอดกระทบเพียงครั้งเดียว

### 5.3 นำเข้ายอดขายและแจ้งรายการที่ต้องตรวจ

- [ ] ใช้ไฟล์ตัวอย่างจากช่องทางที่ร้านใช้งานจริงเพื่อกำหนดรูปแบบนำเข้า ให้ตรวจวันที่ เมนู และยอดรวมก่อนยืนยัน
- [x] หน้าหลักเตือนแอปที่ยังไม่บันทึกยอดเมื่อวาน และเมนูที่ขาดทุนหลังหัก GP (ไม่ต้องรัน SQL เพิ่ม)
- [ ] เพิ่มรายการที่ต้องจัดการบนหน้าหลักต่อ: วันขายที่ยังไม่ยืนยันยอดโอน (รอ 5.2) และเมนูต้นทุนไม่ครบ
- **เกณฑ์เสร็จ** นำเข้าไฟล์เดิมซ้ำแล้วยอดขายและจำนวนจานเท่าเดิม รายการที่ต้องตรวจเปิดไปยังข้อมูลต้นทางได้

### 5.4 เทียบต้นทุนซื้อสุทธิในแฟ้มราคา

- [ ] เก็บส่วนลด ค่าขนส่ง และวันที่ตรวจราคา แล้วคำนวณราคาสุทธิต่อกิโล ลิตร หรือชิ้น
- **เกณฑ์เสร็จ** เทียบสินค้าต่างขนาดแพ็กในหน่วยเดียวกันได้ และดูรายการต้นทาง การคำนวณ และวันที่ตรวจราคาของแต่ละอันดับได้

## 6. ข้อควรระวัง / วิธีทำงานกับผู้ใช้

- ผู้ใช้สื่อสารภาษาไทยและไม่ใช่โปรแกรมเมอร์ → อธิบายทีละขั้น ใช้ศัพท์เทคนิคให้น้อย ให้ SQL ที่วางรันได้เลย
- ไม่มี Supabase CLI และไม่มี `gh` CLI → migration ทุกไฟล์รันใน **SQL Editor**
- `.env.local` มีแค่ URL + publishable key → Claude query DB ตรงไม่ได้ ต้องให้ผู้ใช้รัน SELECT แล้วแปะผลกลับมา
- เครื่องนี้ไม่มี git identity แบบ global → commit ด้วย `git -c user.name=nongnonza2015 -c user.email=<อีเมลจาก git log>` ผู้ใช้อนุญาตให้ push `main` ได้
- Next.js 16 + Cache Components: อ่าน `node_modules/next/dist/docs/` ก่อนเขียนโค้ด (AGENTS.md); ต้องห่อ `usePathname` ด้วย `<Suspense>` และห้ามสร้าง Supabase client ระหว่าง render ใน layout
- ชื่อตารางสูตร: `menu_recipes` / `menu_recipe_items` / `menu_recipe_components` เสมอ; `prep_yield_percentage` ≠ `yield_servings`
- เขียนข้อมูลตารางสูตรผ่าน RPC เท่านั้น (authenticated ได้แค่สิทธิ์ SELECT)
- ผู้ใช้กรอกปีเป็น พ.ศ. → ห้ามใช้ `<input type="date">` ตรง ๆ ให้ใช้ `components/thai-date-input.tsx`
- บรรจุภัณฑ์ = วัตถุดิบ `item_type = 'packaging'` (หน่วย pcs) ไม่นับในโภชนาการ
- ทดสอบ SQL ก่อนส่งให้ผู้ใช้: ใช้ `@electric-sql/pglite` ใน scratchpad สร้างตาราง/ฟังก์ชันจำลองที่ migration อ้างถึง (`auth.uid`, `private.has_org_role`, `menu_recipes` ฯลฯ) แล้วรันไฟล์ 2 รอบ + เรียก RPC ดูผล

## 7. ข้อมูลจริงที่ยืนยันแล้ว

- สูตร "ข้าวหมูผัดกะหล่ำปลี" (`a83c6c24-2c39-475c-b26a-aa29758820ef`): ต้นทุน 26.98 บาท/ที่ (ณ 8 ธ.ค.)
- ผู้ใช้ทดสอบบันทึกการผลิตแล้ว สต็อกถูกตัดจริงอย่างน้อย 1 batch
