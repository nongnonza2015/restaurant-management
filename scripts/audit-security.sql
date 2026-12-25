-- Security and install audit for the Supabase database. READ-ONLY: it changes nothing.
--
-- How to run: Supabase Dashboard -> SQL Editor -> paste this whole file -> Run.
-- You get one table. Every row is a check; read the "status" column:
--   OK      nothing to do
--   REVIEW  not necessarily wrong, look at "detail" and decide
--   FAIL    fix it (the "fix" column says how)
-- Send the result (or a screenshot) to whoever maintains the app. Run it again after every migration.
--
-- It is also run against a throw-away database by `npm run test:sql`, so the script itself stays valid.

WITH
public_tables AS (
    SELECT c.oid, c.relname, c.relrowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
),
public_functions AS (
    SELECT p.oid, p.proname, p.prosecdef, p.proconfig, p.prosrc,
           pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prokind = 'f'
),
-- Tables that must only be written through functions (money and history).
rpc_only(name) AS (
    VALUES ('daily_sales_summaries'), ('daily_sales_items'), ('payout_batches'), ('audit_log'), ('accounting_locks')
),
expected_functions(name, migration) AS (
    VALUES
        ('get_finance_report', '202612090002_sales_and_accounting.sql'),
        ('save_daily_sales', '202612090002_sales_and_accounting.sql'),
        ('save_sales_channel_settings', '202612090008_atomic_channel_settings.sql'),
        ('reconcile_payout', '202612090013_payout_reconciliation.sql'),
        ('delete_payout_batch', '202612090013_payout_reconciliation.sql'),
        ('set_accounting_lock', '202612090014_audit_log_and_period_close.sql'),
        ('get_sales_quantities', '202612090015_sales_quantities_for_prep.sql'),
        ('delete_unused_item', '202612190001_delete_unused_items.sql'),
        ('import_menu_set', '202612190002_true_cost_and_menu_set.sql'),
        ('close_purchase_order', '202612230001_orders_gp_and_costs.sql'),
        ('save_daily_sales_if_unchanged', '202612250002_sales_saved_elsewhere.sql')
),
results AS (

    -- 1. Row level security ---------------------------------------------------------------------
    SELECT 10 AS no, 'ตารางที่ยังไม่เปิด RLS' AS check_name,
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END AS status,
           COALESCE(string_agg(relname, ', ' ORDER BY relname), '-') AS detail,
           'ALTER TABLE public.<ชื่อ> ENABLE ROW LEVEL SECURITY; แล้วสร้าง policy' AS fix
    FROM public_tables WHERE NOT relrowsecurity

    UNION ALL
    SELECT 11, 'ตารางที่เปิด RLS แต่ไม่มี policy (ไม่มีใครอ่านได้นอกจาก service role)',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'REVIEW' END,
           COALESCE(string_agg(t.relname, ', ' ORDER BY t.relname), '-'),
           'ตรวจว่าตั้งใจให้เป็นแบบนั้นหรือไม่'
    FROM public_tables t
    WHERE t.relrowsecurity
      AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t.relname)

    UNION ALL
    SELECT 12, 'policy ที่เปิดให้ anon / public หรือใช้เงื่อนไข true',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'REVIEW' END,
           COALESCE(string_agg(p.tablename || '.' || p.policyname, ', ' ORDER BY p.tablename), '-'),
           'ข้อมูลร้านควรเข้าถึงได้เฉพาะสมาชิกที่ล็อกอิน (private.has_org_role / is_org_member)'
    FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND (p.roles && ARRAY['public', 'anon']::name[]
           OR lower(COALESCE(p.qual, '')) IN ('true', '(true)')
           OR lower(COALESCE(p.with_check, '')) IN ('true', '(true)'))

    -- 2. Table privileges -----------------------------------------------------------------------
    UNION ALL
    SELECT 20, 'ตารางที่ผู้ใช้ที่ยังไม่ล็อกอิน (anon) แตะต้องได้',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(relname, ', ' ORDER BY relname), '-'),
           'REVOKE ALL ON TABLE public.<ชื่อ> FROM anon;'
    FROM public_tables
    WHERE has_table_privilege('anon', oid, 'SELECT') OR has_table_privilege('anon', oid, 'INSERT')
       OR has_table_privilege('anon', oid, 'UPDATE') OR has_table_privilege('anon', oid, 'DELETE')

    UNION ALL
    SELECT 21, 'ตารางการเงิน/ประวัติที่ผู้ใช้เขียนตรง ๆ ได้ (ควรเขียนผ่านฟังก์ชันเท่านั้น)',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(t.relname, ', ' ORDER BY t.relname), '-'),
           'REVOKE INSERT, UPDATE, DELETE ON TABLE public.<ชื่อ> FROM authenticated;'
    FROM public_tables t JOIN rpc_only r ON r.name = t.relname
    WHERE has_table_privilege('authenticated', t.oid, 'INSERT')
       OR has_table_privilege('authenticated', t.oid, 'UPDATE')
       OR has_table_privilege('authenticated', t.oid, 'DELETE')

    -- 3. Functions ------------------------------------------------------------------------------
    UNION ALL
    SELECT 30, 'ฟังก์ชัน SECURITY DEFINER ที่ไม่ได้ตั้ง search_path (เสี่ยงถูกหลอกให้เรียกฟังก์ชันปลอม)',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(proname || '(' || args || ')', ', ' ORDER BY proname), '-'),
           'ALTER FUNCTION ... SET search_path = '''';'
    FROM public_functions
    WHERE prosecdef AND NOT COALESCE(proconfig::text, '') LIKE '%search_path%'

    UNION ALL
    SELECT 31, 'ฟังก์ชันที่ผู้ใช้ที่ยังไม่ล็อกอิน (anon) เรียกได้',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(proname, ', ' ORDER BY proname), '-'),
           'REVOKE ALL ON FUNCTION public.<ชื่อ>(...) FROM PUBLIC, anon;'
    FROM public_functions
    WHERE has_function_privilege('anon', oid, 'EXECUTE')

    UNION ALL
    SELECT 32, 'view ที่ไม่ใช่ security_invoker (ผู้ใช้อ่านข้อมูลข้ามสิทธิ์ผ่าน view ได้)',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(c.relname, ', ' ORDER BY c.relname), '-'),
           'ALTER VIEW public.<ชื่อ> SET (security_invoker = true);'
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'v'
      AND NOT COALESCE(c.reloptions::text, '') LIKE '%security_invoker=true%'

    -- 4. People ---------------------------------------------------------------------------------
    UNION ALL
    SELECT 40, 'ร้านที่ไม่มีเจ้าของ (owner) เลย',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(organization_id::text, ', '), '-'),
           'กำหนดบทบาท owner ให้อย่างน้อย 1 คน'
    FROM (
        SELECT organization_id FROM public.organization_members
        GROUP BY organization_id HAVING NOT bool_or(role = 'owner')
    ) no_owner

    UNION ALL
    SELECT 41, 'จำนวนสมาชิกแยกตามบทบาท (ตรวจว่าไม่มี owner/manager เกินจำเป็น)', 'REVIEW',
           COALESCE(string_agg(role || '=' || n, ', ' ORDER BY role), '-'), '-'
    FROM (SELECT role, count(*) AS n FROM public.organization_members GROUP BY role) roles

    UNION ALL
    SELECT 42, 'ที่เก็บไฟล์ (storage bucket) ที่เปิดสาธารณะ',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'REVIEW' END,
           COALESCE(string_agg(name, ', ' ORDER BY name), '-'),
           'แอปนี้ไม่ได้ใช้ storage ถ้ามี bucket สาธารณะ ตรวจว่าใครสร้างและทำไม'
    FROM storage.buckets WHERE public

    -- 5. Is every migration installed? ------------------------------------------------------------
    UNION ALL
    SELECT 50, 'ฟังก์ชันที่แอปเรียกใช้แต่ยังไม่มีในฐานข้อมูล',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(e.name, ', ' ORDER BY e.name), '-'),
           'รันไฟล์: ' || COALESCE(string_agg(DISTINCT e.migration, ', '), '-')
    FROM expected_functions e
    WHERE NOT EXISTS (SELECT 1 FROM public_functions f WHERE f.proname = e.name)

    UNION ALL
    SELECT 51, 'save_daily_sales ยังเป็นเวอร์ชันเก่า',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(
               CASE WHEN f.prosrc NOT LIKE '%GP is not set%' THEN 'ไม่มีตัวกันค่า GP ว่าง (0011) ' ELSE '' END
               || CASE WHEN f.prosrc NOT LIKE '%walkin%' THEN 'ไม่รู้จักช่องทางหน้าร้าน (0012) ' ELSE '' END
               || CASE WHEN f.prosrc NOT LIKE '%shopee%' THEN 'บันทึกยอด ShopeeFood ไม่ได้ (0006 รันหลัง 0007)' ELSE '' END, '; '), '-'),
           'รัน 202612090011_harden_sales_and_units.sql และ 202612090012_walkin_channel.sql · ถ้าขาด ShopeeFood รัน 202612230001_orders_gp_and_costs.sql'
    FROM public_functions f
    WHERE f.proname = 'save_daily_sales'
      AND (f.prosrc NOT LIKE '%GP is not set%' OR f.prosrc NOT LIKE '%walkin%' OR f.prosrc NOT LIKE '%shopee%')

    UNION ALL
    SELECT 52, 'trigger ป้องกันข้อมูลที่ยังไม่ได้ติดตั้ง',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(w.name, ', ' ORDER BY w.name), '-'),
           'รัน migration 0011, 0013, 0014 ตามลำดับ (menu_price_promotions_audit: รัน 202612110003, ..._delete_audit: รัน 202612190001, true_cost_..._audit: รัน 202612190002)'
    FROM (VALUES
        ('ingredients_keep_base_unit'), ('daily_sales_summaries_payout_lock'),
        ('daily_sales_summaries_period_lock'), ('expenses_period_lock'), ('daily_sales_summaries_audit'),
        ('menu_price_promotions_audit'),
        ('ingredients_delete_audit'), ('suppliers_delete_audit'), ('menu_recipes_delete_audit'),
        ('true_cost_items_audit'), ('true_cost_settings_audit')
    ) AS w(name)
    WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgname = w.name AND NOT t.tgisinternal)

    UNION ALL
    SELECT 53, 'reconcile_payout ยังเป็นเวอร์ชันเก่า',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           CASE WHEN count(*) = 0 THEN '-' ELSE 'ยังไม่ได้ติดตั้งการล็อกวันขายและวิธีกระจายเศษสตางค์' END,
           'รัน 202612090017_payout_reconciliation_consistency.sql'
    FROM public_functions f
    WHERE f.proname = 'reconcile_payout'
      AND (f.prosrc NOT LIKE '%v_day_ids%' OR f.prosrc NOT LIKE '%v_amount_cents%')

    UNION ALL
    SELECT 54, 'ราคาโปรตามช่วงวันที่ยังติดตั้งไม่ครบ',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(w.name, ', ' ORDER BY w.name), '-'),
           'รัน 202612110001_menu_price_promotions.sql'
    FROM (VALUES
        ('ตาราง menu_price_promotions', to_regclass('public.menu_price_promotions') IS NOT NULL),
        ('ตัวกันช่วงวันที่ซ้อน menu_price_promotions_no_overlap', EXISTS (
            SELECT 1 FROM pg_constraint k
            WHERE k.conrelid = to_regclass('public.menu_price_promotions')
              AND k.conname = 'menu_price_promotions_no_overlap' AND k.contype = 'x')),
        ('สิทธิ์ menu_price_promotions_managers', EXISTS (
            SELECT 1 FROM pg_policies p
            WHERE p.schemaname = 'public' AND p.tablename = 'menu_price_promotions'
              AND p.policyname = 'menu_price_promotions_managers'))
    ) AS w(name, present)
    WHERE NOT w.present

    UNION ALL
    SELECT 55, 'ราคาตามจำนวนที่ซื้อ (ซื้อมากได้ราคาถูก) ยังติดตั้งไม่ครบ',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(w.name, ', ' ORDER BY w.name), '-'),
           'รัน 202612110002_price_quote_bulk_tiers.sql'
    FROM (VALUES
        ('คอลัมน์ price_quotes.min_order_qty', EXISTS (
            SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = to_regclass('public.price_quotes')
              AND a.attname = 'min_order_qty' AND NOT a.attisdropped)),
        ('ตัวตรวจค่า price_quotes_min_order_qty_check', EXISTS (
            SELECT 1 FROM pg_constraint k
            WHERE k.conrelid = to_regclass('public.price_quotes')
              AND k.conname = 'price_quotes_min_order_qty_check'))
    ) AS w(name, present)
    WHERE NOT w.present

    UNION ALL
    SELECT 56, 'ราคาประเมิน ต้นทุนแท้จริง หรือหมวดรายจ่ายใหม่ ยังติดตั้งไม่ครบ',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(w.name, ', ' ORDER BY w.name), '-'),
           'รัน 202612190002_true_cost_and_menu_set.sql และ 202612190003_expense_categories.sql'
    FROM (VALUES
        ('คอลัมน์ ingredients.estimated_unit_cost_base', EXISTS (
            SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = to_regclass('public.ingredients')
              AND a.attname = 'estimated_unit_cost_base' AND NOT a.attisdropped)),
        ('ตาราง true_cost_items', to_regclass('public.true_cost_items') IS NOT NULL),
        ('ตาราง true_cost_settings', to_regclass('public.true_cost_settings') IS NOT NULL),
        ('หมวดรายจ่ายใหม่ expenses_category_check', EXISTS (
            SELECT 1 FROM pg_constraint k
            WHERE k.conrelid = to_regclass('public.expenses')
              AND k.conname = 'expenses_category_check'
              AND pg_get_constraintdef(k.oid) LIKE '%supplies%'))
    ) AS w(name, present)
    WHERE NOT w.present

    UNION ALL
    SELECT 57, 'ราคาโปรโมชันของผู้จำหน่ายในแฟ้มราคายังติดตั้งไม่ครบ',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(w.name, ', ' ORDER BY w.name), '-'),
           'รัน 202612190004_price_quote_promotions.sql'
    FROM (VALUES
        ('คอลัมน์ price_quotes.promo_starts_on', EXISTS (
            SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = to_regclass('public.price_quotes')
              AND a.attname = 'promo_starts_on' AND NOT a.attisdropped)),
        ('คอลัมน์ price_quotes.promo_ends_on', EXISTS (
            SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = to_regclass('public.price_quotes')
              AND a.attname = 'promo_ends_on' AND NOT a.attisdropped)),
        ('ตัวตรวจวันที่ price_quotes_promo_dates_check', EXISTS (
            SELECT 1 FROM pg_constraint k
            WHERE k.conrelid = to_regclass('public.price_quotes')
              AND k.conname = 'price_quotes_promo_dates_check'))
    ) AS w(name, present)
    WHERE NOT w.present

    UNION ALL
    SELECT 58, 'ปิดใบสั่งซื้อ GP ที่ยังไม่ตั้ง ต้นทุนล็อตหมดอายุ และชื่อผู้จำหน่าย ยังติดตั้งไม่ครบ',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(w.name, ', ' ORDER BY w.name), '-'),
           'รัน 202612230001_orders_gp_and_costs.sql'
    FROM (VALUES
        ('ฟังก์ชัน close_purchase_order', EXISTS (SELECT 1 FROM public_functions f WHERE f.proname = 'close_purchase_order')),
        ('GP ที่ยังไม่ตั้งใน save_daily_sales', EXISTS (
            SELECT 1 FROM public_functions f
            WHERE f.proname = 'save_daily_sales' AND f.prosrc LIKE '%gp_percent = EXCLUDED.gp_percent%')),
        ('ต้นทุนไม่รวมล็อตหมดอายุ ingredient_current_unit_cost', COALESCE(
            pg_get_viewdef(to_regclass('public.ingredient_current_unit_cost')) LIKE '%expiry_date%', false)),
        ('หน่วยหลักของวัตถุดิบที่อยู่ในสูตร prevent_base_unit_change_with_stock', EXISTS (
            SELECT 1 FROM pg_proc f JOIN pg_namespace n ON n.oid = f.pronamespace
            WHERE n.nspname = 'private' AND f.proname = 'prevent_base_unit_change_with_stock'
              AND f.prosrc LIKE '%menu_recipe_items%')),
        ('เลขล็อตซ้ำต่างวัตถุดิบใน receive_purchase_order_stock', EXISTS (
            SELECT 1 FROM public_functions f
            WHERE f.proname = 'receive_purchase_order_stock' AND f.prosrc LIKE '%unique per ingredient%')),
        ('trigger suppliers_rename_price_quotes', EXISTS (
            SELECT 1 FROM pg_trigger t WHERE t.tgname = 'suppliers_rename_price_quotes' AND NOT t.tgisinternal))
    ) AS w(name, present)
    WHERE NOT w.present

    UNION ALL
    SELECT 59, 'ไฟล์ SQL รุ่นแรก ๆ ที่ยังติดตั้งไม่ครบ',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(w.name, ', ' ORDER BY w.migration), '-'),
           'รันไฟล์ตามลำดับ: ' || COALESCE(string_agg(DISTINCT w.migration, ', '), '-')
    FROM (VALUES
        ('202612040002', 'อัปเดตหน้าผู้จำหน่ายทันที (realtime)', EXISTS (
            SELECT 1 FROM pg_publication_tables p
            WHERE p.pubname = 'supabase_realtime' AND p.schemaname = 'public' AND p.tablename = 'suppliers')),
        ('202612040004', 'ตารางใบสั่งซื้อ', to_regclass('public.purchase_order_items') IS NOT NULL),
        ('202612040007', 'ฟังก์ชัน create_menu_recipe', EXISTS (SELECT 1 FROM public_functions f WHERE f.proname = 'create_menu_recipe')),
        ('202612080007', 'ฟังก์ชัน update_menu_recipe', EXISTS (SELECT 1 FROM public_functions f WHERE f.proname = 'update_menu_recipe')),
        ('202612080008', 'ฟังก์ชัน record_stock_count', EXISTS (SELECT 1 FROM public_functions f WHERE f.proname = 'record_stock_count')),
        ('202612090003', 'private.receive_stock ที่ใช้ตัวคูณหน่วยของใบสั่งซื้อ', EXISTS (
            SELECT 1 FROM pg_proc f JOIN pg_namespace n ON n.oid = f.pronamespace
            WHERE n.nspname = 'private' AND f.proname = 'receive_stock' AND f.pronargs = 7)),
        ('202612090004', 'ตัวตรวจค่า price_quotes_finite_values', EXISTS (
            SELECT 1 FROM pg_constraint k WHERE k.conrelid = to_regclass('public.price_quotes')
              AND k.conname = 'price_quotes_finite_values')),
        ('202612090005', 'trigger production_batch_has_consumption', EXISTS (
            SELECT 1 FROM pg_trigger t WHERE t.tgname = 'production_batch_has_consumption' AND NOT t.tgisinternal)),
        ('202612090006', 'คอลัมน์ daily_sales_items.has_missing_cost', EXISTS (
            SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.daily_sales_items')
              AND a.attname = 'has_missing_cost' AND NOT a.attisdropped)),
        ('202612090007', 'ช่องทาง ShopeeFood', EXISTS (
            SELECT 1 FROM pg_constraint k WHERE k.conrelid = to_regclass('public.daily_sales_summaries')
              AND k.contype = 'c' AND pg_get_constraintdef(k.oid) LIKE '%shopee%')),
        ('202612090009', 'คอลัมน์ price_quotes.shipping_amount', EXISTS (
            SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.price_quotes')
              AND a.attname = 'shipping_amount' AND NOT a.attisdropped)),
        ('202612090010', 'ตารางโปรโมชันและคะแนนร้าน', to_regclass('public.promotions') IS NOT NULL
            AND to_regclass('public.channel_ratings') IS NOT NULL),
        ('202612090016', 'สิทธิ์ของ validate_ingredient_unit_conversion', NOT EXISTS (
            SELECT 1 FROM public_functions f WHERE f.proname = 'validate_ingredient_unit_conversion'
              AND has_function_privilege('anon', f.oid, 'EXECUTE')))
    ) AS w(migration, name, present)
    WHERE NOT w.present

    -- The second sign-in step is worth nothing if one way in does not ask for it.
    UNION ALL
    SELECT 60, 'รหัสชั้นที่สอง (แอปยืนยันตัวตน) ที่ฐานข้อมูลยังไม่บังคับครบ',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FAIL' END,
           COALESCE(string_agg(w.name, ', ' ORDER BY w.name), '-'),
           'รัน supabase/pending/RUN-2026-12-25.sql อีกครั้ง (รันซ้ำได้)'
    FROM (
        SELECT 'ฟังก์ชัน ' || e.name AS name
        FROM (VALUES ('private', 'second_step_done'), ('public', 'second_step_enforced')) AS e(schema, name)
        WHERE NOT EXISTS (
            SELECT 1 FROM pg_proc f JOIN pg_namespace n ON n.oid = f.pronamespace
            WHERE n.nspname = e.schema AND f.proname = e.name)
        UNION ALL
        SELECT 'private.' || h.name || ' ที่ไม่ถามรหัสชั้นที่สอง'
        FROM (VALUES ('has_org_role'), ('is_org_member')) AS h(name)
        WHERE (SELECT COALESCE(bool_and(f.prosrc LIKE '%second_step_done%'), false)
               FROM pg_proc f JOIN pg_namespace n ON n.oid = f.pronamespace
               WHERE n.nspname = 'private' AND f.proname = h.name) IS NOT TRUE
        UNION ALL
        SELECT 'private.' || f.proname || ' ที่ผู้ใช้เรียกตรง ๆ ได้'
        FROM pg_proc f JOIN pg_namespace n ON n.oid = f.pronamespace
        WHERE n.nspname = 'private' AND f.proname IN ('has_org_role_base', 'is_org_member_base')
          AND (has_function_privilege('anon', f.oid, 'EXECUTE') OR has_function_privilege('authenticated', f.oid, 'EXECUTE'))
        UNION ALL
        SELECT 'ตารางที่ไม่ถามรหัส: ' || string_agg(DISTINCT p.tablename, ' ')
        FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.permissive = 'PERMISSIVE'
          AND NOT EXISTS (
            SELECT 1 FROM pg_policies s
            WHERE s.schemaname = 'public' AND s.tablename = p.tablename AND s.policyname = 'second_step'
              AND s.permissive = 'RESTRICTIVE' AND s.cmd = 'ALL' AND s.qual LIKE '%second_step_done%')
        HAVING count(*) > 0
    ) AS w

    UNION ALL
    SELECT 61, 'บัญชีเจ้าของที่ยังไม่ผูกแอปยืนยันตัวตน (รหัสผ่านหลุดแล้วเข้าได้ทันที)',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'REVIEW' END,
           CASE WHEN count(*) = 0 THEN '-' ELSE count(*) || ' บัญชี' END,
           'ให้เจ้าของล็อกอิน แล้วผูกแอปที่หน้า /security'
    FROM (
        SELECT DISTINCT m.user_id FROM public.organization_members m
        WHERE m.role = 'owner'
          AND NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = m.user_id AND f.status = 'verified')
    ) AS o

    -- receive_stock and save_menu_recipe_with_packaging pass the work to a function that checks (see test-costing.mjs).
    UNION ALL
    SELECT 62, 'ฟังก์ชัน SECURITY DEFINER ที่ผู้ใช้เรียกได้ แต่ไม่ได้เช็กว่าเป็นสมาชิกร้าน',
           CASE WHEN count(*) = 0 THEN 'OK' ELSE 'REVIEW' END,
           COALESCE(string_agg(f.proname || '(' || f.args || ')', ', ' ORDER BY f.proname), '-'),
           'เพิ่ม private.has_org_role หรือ private.is_org_member ในฟังก์ชัน หรือปิดสิทธิ์เรียก'
    FROM public_functions f
    WHERE f.prosecdef AND has_function_privilege('authenticated', f.oid, 'EXECUTE')
      AND f.prosrc !~ '(has_org_role|is_org_member)'
      AND f.proname NOT IN ('receive_stock', 'save_menu_recipe_with_packaging')
      AND NOT EXISTS (SELECT 1 FROM pg_proc t WHERE t.oid = f.oid AND t.prorettype = 'trigger'::regtype)
)
SELECT no, check_name, status, detail, fix
FROM results
UNION ALL
SELECT 99, 'สรุป: ข้อที่ต้องแก้ (FAIL) / ข้อที่ควรดู (REVIEW)',
       CASE WHEN count(*) FILTER (WHERE status = 'FAIL') = 0 THEN 'OK' ELSE 'FAIL' END,
       count(*) FILTER (WHERE status = 'FAIL') || ' / ' || count(*) FILTER (WHERE status = 'REVIEW'), '-'
FROM results
ORDER BY no;
