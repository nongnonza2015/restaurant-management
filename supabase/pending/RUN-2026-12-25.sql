-- ONE-PASTE FILE, 25 December 2026: the fixes of 23 December (purchase orders, GP, recipe costs, stock units, lot
-- codes, supplier names), two-step sign-in that the database enforces, and a warning when two phones save the same
-- sales day.
-- Use this file INSTEAD OF RUN-2026-12-23.sql. If that one was already run, or this one when it had only two parts, run
-- this one all the same.
-- How: Supabase Dashboard -> SQL Editor -> New query -> paste this whole file -> Run.
-- It needs RUN-ALL-2026-12-19.sql to have been run before. Safe to run twice. It has three parts: if it stops with an
-- error, the part with the error has changed nothing. Send the error text to whoever maintains the app, then run
-- the whole file again.
-- This file is a copy of the files in supabase/migrations/ (npm run test:sql checks that it still matches).
-- Then run scripts/audit-security.sql: no row should say FAIL. After that this file can be deleted.


-- ===== file: supabase/migrations/202612230001_orders_gp_and_costs.sql =====
BEGIN;

-- Six fixes for purchase orders, GP and costs. Run after 202612190004. Safe to run twice.
--   1. close_purchase_order: cancel an order, or stop waiting for the rest of a partly received one
--   2. a sales day saved while GP was not set no longer keeps 0% for ever (and ShopeeFood days can be saved
--      whatever the order in which 202612090006 and 0007 were run)
--   3. the recipe cost ignores lots that have expired, like production does
--   4. an ingredient's stock unit is also locked while a recipe or an open purchase order uses it
--   5. different ingredients of one purchase order may arrive with the same lot code
--   6. renaming a supplier renames it in the price book too
-- Installed functions are patched, not copied (like 202612090011), so later fixes to them are kept.

-- =====================================================================
-- 1. Cancel or close a purchase order
--    Nothing received -> cancelled. Partly received -> received, and the rest is no longer awaited;
--    cancelled_by / cancelled_at then tell who closed it.
-- =====================================================================
CREATE OR REPLACE FUNCTION public.close_purchase_order(
    p_purchase_order_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid := (SELECT auth.uid());
    v_org_id uuid;
    v_status text;
    v_new_status text;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    -- Receiving locks the same row, so an order cannot be closed halfway through a delivery.
    SELECT po.organization_id, po.status INTO v_org_id, v_status
    FROM public.purchase_orders po
    WHERE po.id = p_purchase_order_id
    FOR UPDATE;

    -- The same answer for an unknown order and another shop's order.
    IF NOT FOUND OR NOT COALESCE(private.has_org_role(
        v_org_id, ARRAY['owner', 'manager', 'purchasing', 'kitchen']::text[]), false)
    THEN
        RAISE EXCEPTION 'Purchase order not found.' USING ERRCODE = 'P0002';
    END IF;

    IF NOT COALESCE(private.has_org_role(v_org_id, ARRAY['owner', 'manager']::text[]), false)
       AND NOT (v_status = 'draft'
           AND COALESCE(private.has_org_role(v_org_id, ARRAY['purchasing']::text[]), false))
    THEN
        RAISE EXCEPTION 'Only owners and managers can close a purchase order that was sent.'
            USING ERRCODE = '42501';
    END IF;

    IF v_status IN ('received', 'cancelled') THEN
        RAISE EXCEPTION 'This purchase order is already closed.' USING ERRCODE = '22023';
    END IF;

    v_new_status := CASE WHEN EXISTS (
        SELECT 1 FROM public.purchase_order_items poi
        WHERE poi.organization_id = v_org_id
          AND poi.purchase_order_id = p_purchase_order_id
          AND poi.received_qty_base > 0
    ) THEN 'received' ELSE 'cancelled' END;

    UPDATE public.purchase_orders po
    SET status = v_new_status,
        cancelled_by = v_user_id,
        cancelled_at = now(),
        updated_at = now()
    WHERE po.id = p_purchase_order_id;

    RETURN jsonb_build_object(
        'purchase_order_id', p_purchase_order_id,
        'status', v_new_status
    );
END;
$$;

REVOKE ALL ON FUNCTION public.close_purchase_order(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_purchase_order(uuid) TO authenticated;

-- =====================================================================
-- 2. daily_sales_summaries.gp_percent: NULL now means "GP was not set when this day was saved".
--    Such a day takes the GP of the settings the next time it is saved. 0 stays a real 0%.
-- =====================================================================
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid = 'public.daily_sales_summaries'::regclass
          AND a.attname = 'gp_percent' AND a.attnotnull
    ) THEN
        ALTER TABLE public.daily_sales_summaries
            ALTER COLUMN gp_percent DROP NOT NULL,
            ALTER COLUMN gp_percent DROP DEFAULT;

        -- Days already stored with 0% although no 0% is set for the app. Only days whose money does not depend
        -- on it: the app's transfer was typed in, or nothing was sold. No amount changes. Closed periods and
        -- days that belong to a confirmed transfer are left alone.
        UPDATE public.daily_sales_summaries s
        SET gp_percent = NULL
        WHERE s.gp_percent = 0
          AND s.channel <> 'walkin'
          AND (s.payout_amount IS NOT NULL OR s.gross_amount = 0)
          AND s.payout_batch_id IS NULL
          AND NOT EXISTS (
              SELECT 1 FROM public.sales_channel_settings c
              WHERE c.organization_id = s.organization_id AND c.channel = s.channel AND c.gp_percent = 0)
          AND NOT EXISTS (
              SELECT 1 FROM public.accounting_locks l
              WHERE l.organization_id = s.organization_id AND s.sale_date <= l.closed_through);
    END IF;
END;
$$;

-- Changes one line of an installed function. The old text must be there exactly once. Its words and signs are compared,
-- not its spaces and capitals: the function on the real database was formatted differently once before (202612090012).
-- If the text is not found, the error shows the installed lines so this file can be adjusted.
CREATE OR REPLACE FUNCTION pg_temp.patch_once(p_src text, p_old text, p_new text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
    v_pattern text;
    v_longest text;
BEGIN
    SELECT string_agg(
               CASE WHEN t.n = 1 THEN '' WHEN t.word AND t.after_word THEN '\s+' ELSE '\s*' END
               || CASE WHEN t.word THEN '\m' || t.token || '\M' ELSE '\' || t.token END, '' ORDER BY t.n),
           (array_agg(t.token ORDER BY length(t.token) DESC, t.n DESC))[1]
    INTO v_pattern, v_longest
    FROM (
        SELECT m.n, m.part[1] AS token, m.part[1] ~ '\w' AS word, lag(m.part[1] ~ '\w') OVER (ORDER BY m.n) AS after_word
        FROM regexp_matches(p_old, '\w+|[^\w\s]', 'g') WITH ORDINALITY AS m(part, n)
    ) t;

    IF (SELECT count(*) FROM regexp_matches(p_src, v_pattern, 'gi')) <> 1 THEN
        RAISE EXCEPTION 'The installed function differs from what this file expects near: %. Installed lines: %', p_old,
            (SELECT left(string_agg(btrim(l, E' \t\r'), ' || '), 900)
             FROM unnest(string_to_array(p_src, E'\n')) AS l WHERE l ILIKE '%' || v_longest || '%');
    END IF;
    RETURN regexp_replace(p_src, v_pattern, p_new, 'i');
END;
$$;

DO $$
DECLARE
    v_installed text := pg_get_functiondef(
        'public.save_daily_sales(uuid, text, date, integer, numeric, numeric, text, jsonb)'::regprocedure);
    v_src text := v_installed;
    v_channels text := '(?i)p_channel\s+NOT\s+IN\s*\(([^)]*)\)';
BEGIN
    IF position('gp_percent = EXCLUDED.gp_percent' IN v_src) = 0 THEN
        -- A new day: an app without a GP stays NULL instead of becoming 0.
        v_src := pg_temp.patch_once(v_src,
            'v_gp := COALESCE(v_gp, 0);',
            'IF p_channel = ''walkin'' THEN v_gp := COALESCE(v_gp, 0); END IF;');
        -- A day saved before without a GP: ask the settings again. A day with a GP keeps it.
        v_src := pg_temp.patch_once(v_src,
            'INSERT INTO public.daily_sales_summaries (',
            'IF v_previous_id IS NOT NULL AND v_gp IS NULL THEN
        SELECT c.gp_percent INTO v_gp
        FROM public.sales_channel_settings c
        WHERE c.organization_id = p_organization_id AND c.channel = p_channel;
        IF p_channel = ''walkin'' THEN
            v_gp := COALESCE(v_gp, 0);
        ELSIF v_gp IS NULL AND p_payout_amount IS NULL AND jsonb_array_length(p_items) > 0 THEN
            RAISE EXCEPTION ''GP is not set for this app.'' USING ERRCODE = ''22023'';
        END IF;
    END IF;

    INSERT INTO public.daily_sales_summaries (');
        v_src := pg_temp.patch_once(v_src,
            'SET order_count = EXCLUDED.order_count,',
            'SET order_count = EXCLUDED.order_count,
        gp_percent = EXCLUDED.gp_percent,');
        -- Without a GP there is either a typed transfer or no sale at all, so nothing is guessed here.
        v_src := pg_temp.patch_once(v_src, 'v_gross * v_gp / 100', 'v_gross * COALESCE(v_gp, 0) / 100');
    END IF;

    -- 202612090006 rewrites the whole function. Run after 0007, it took ShopeeFood out again and nothing said so.
    IF substring(v_src FROM v_channels) !~* 'shopee' THEN
        v_src := regexp_replace(v_src, v_channels, 'p_channel NOT IN (\1, ''shopee'')');
    END IF;

    IF v_src <> v_installed THEN
        EXECUTE v_src;
    END IF;

    v_src := pg_get_functiondef('public.delete_payout_batch(uuid, uuid)'::regprocedure);
    IF position('COALESCE(s.gp_percent, 0)' IN v_src) = 0 THEN
        EXECUTE pg_temp.patch_once(v_src, 's.gross_amount * s.gp_percent / 100', 's.gross_amount * COALESCE(s.gp_percent, 0) / 100');
    END IF;
END;
$$;

-- =====================================================================
-- 3. Average cost of the stock that can still be used. Production never takes an expired lot, so its price must
--    not be in the recipe cost. With nothing but expired lots left, the last received price is used, as before.
--    security_invoker has to stay: without it every shop could read every other shop's costs.
-- =====================================================================
CREATE OR REPLACE VIEW public.ingredient_current_unit_cost WITH (security_invoker = true) AS
SELECT ingredient_id, organization_id,
       SUM(remaining_qty_base * unit_cost_base) / NULLIF(SUM(remaining_qty_base), 0) AS avg_unit_cost_base
FROM public.inventory_lots
WHERE remaining_qty_base > 0
  AND expiry_date >= (now() AT TIME ZONE 'Asia/Bangkok')::date
GROUP BY ingredient_id, organization_id;

-- =====================================================================
-- 4. The stock unit: recipes and purchase orders store amounts in it as well
-- =====================================================================
CREATE OR REPLACE FUNCTION private.prevent_base_unit_change_with_stock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.base_unit_code IS NOT DISTINCT FROM OLD.base_unit_code THEN
        RETURN NEW;
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.inventory_lots l
        WHERE l.organization_id = OLD.organization_id AND l.ingredient_id = OLD.id
    ) THEN
        RAISE EXCEPTION 'The base unit cannot change once an ingredient has stock history.'
            USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.menu_recipe_items i
        WHERE i.organization_id = OLD.organization_id AND i.ingredient_id = OLD.id
    ) THEN
        RAISE EXCEPTION 'The base unit cannot change while a recipe uses the ingredient.'
            USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.purchase_order_items i
        JOIN public.purchase_orders o ON o.organization_id = i.organization_id AND o.id = i.purchase_order_id
        WHERE i.organization_id = OLD.organization_id AND i.ingredient_id = OLD.id
          AND o.status NOT IN ('received', 'cancelled')
    ) THEN
        RAISE EXCEPTION 'The base unit cannot change while a purchase order for the ingredient is open.'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.prevent_base_unit_change_with_stock() FROM PUBLIC, anon, authenticated;

-- =====================================================================
-- 5. Lot codes in one purchase order receipt: only the same ingredient needs different codes.
--    Suppliers often use the date as the lot code of everything they deliver.
-- =====================================================================
DO $$
DECLARE
    v_src text := pg_get_functiondef(
        'public.receive_purchase_order_stock(uuid, text, text, uuid, jsonb)'::regprocedure);
BEGIN
    IF position('Lot codes must be unique per ingredient' IN v_src) = 0 THEN
        v_src := pg_temp.patch_once(v_src,
            'SELECT count(*) <> count(DISTINCT lower(trim(x->>''lot_code'')))',
            'SELECT count(*) <> count(DISTINCT (
            (SELECT poi.ingredient_id FROM public.purchase_order_items poi
             WHERE poi.organization_id = v_org_id AND poi.id::text = lower(x->>''purchase_order_item_id'')),
            lower(trim(x->>''lot_code''))))');
        EXECUTE pg_temp.patch_once(v_src,
            'Lot codes must be unique within one PO receipt.',
            'Lot codes must be unique per ingredient within one PO receipt.');
    END IF;
END;
$$;

DROP FUNCTION pg_temp.patch_once(text, text, text);

-- =====================================================================
-- 6. The price book refers to a supplier by name (without case or outer spaces, like the pages do)
-- =====================================================================
CREATE OR REPLACE FUNCTION private.rename_supplier_in_price_quotes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    UPDATE public.price_quotes q
    SET source_name = left(trim(NEW.name), 120)
    WHERE q.organization_id = NEW.organization_id
      AND lower(trim(q.source_name)) = lower(trim(OLD.name));
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.rename_supplier_in_price_quotes() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS suppliers_rename_price_quotes ON public.suppliers;
CREATE TRIGGER suppliers_rename_price_quotes
AFTER UPDATE OF name ON public.suppliers
FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name AND trim(NEW.name) <> '')
EXECUTE FUNCTION private.rename_supplier_in_price_quotes();

COMMIT;


-- ===== file: supabase/migrations/202612250001_second_step_sign_in.sql =====
BEGIN;

-- Two-step sign-in (MFA) that the database enforces. Run after 202612230001. Safe to run twice.
-- An account that has linked an authenticator app reads and writes shop data only after the 6-digit code. Without
-- this file the pages ask for the code, but a password alone still opens the data to anyone who calls the API.
-- Accounts that have not linked an app notice nothing.
--   1. private.second_step_done(): false for an account with a linked app that has given only its password
--   2. private.has_org_role and private.is_org_member ask it first. The shop's policies and functions check
--      membership through these two. What they did before is kept, as it is installed, in *_base.
--   3. every table gets a restrictive policy that asks it as well. A policy may let people in without the two helpers
--      ("created_by = auth.uid() OR ..."), and the tables made by hand before the first migration are not in these
--      files. Run this file again after adding a table: scripts/audit-security.sql names the ones that lack it.
--   4. public.second_step_enforced(): tells the page /security that 1 and 2 are in place
--
-- Lost phone: Supabase Dashboard -> Authentication -> Users -> the account -> Danger zone -> Remove MFA factors.

DO $$
BEGIN
    -- With row security in the way the list of linked apps would look empty, and the check would pass everybody.
    IF to_regclass('auth.mfa_factors') IS NULL
        OR NOT has_table_privilege('auth.mfa_factors', 'SELECT')
        OR row_security_active('auth.mfa_factors')
    THEN
        RAISE EXCEPTION 'The role % cannot read auth.mfa_factors. Run this file in the Supabase SQL Editor with the role postgres.', current_user;
    END IF;
END;
$$;

-- =====================================================================
-- 1. Has this sign-in given everything the account asks for?
--    Policies ask once per row. plpgsql keeps the plan between rows, a SQL function would make it again each time.
-- =====================================================================
CREATE OR REPLACE FUNCTION private.second_step_done()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN COALESCE(auth.jwt() ->> 'aal', '') = 'aal2'
        OR NOT EXISTS (
            SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified');
END;
$$;

REVOKE ALL ON FUNCTION private.second_step_done() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.second_step_done() TO authenticated;

-- =====================================================================
-- 2. Membership counts only after that
-- =====================================================================
DO $$
DECLARE
    v_helper record;
    v_count integer := 0;
BEGIN
    FOR v_helper IN
        SELECT f.proname AS name, f.proname || '_base' AS base, f.prosrc AS source,
               pg_get_functiondef(f.oid) AS definition,
               pg_get_function_arguments(f.oid) AS arguments,
               pg_get_function_identity_arguments(f.oid) AS identity,
               (SELECT string_agg('$' || i, ', ' ORDER BY i) FROM generate_series(1, f.pronargs) i) AS passed
        FROM pg_proc f
        JOIN pg_namespace n ON n.oid = f.pronamespace
        WHERE n.nspname = 'private' AND f.proname IN ('has_org_role', 'is_org_member')
    LOOP
        v_count := v_count + 1;
        CONTINUE WHEN position('second_step_done' IN v_helper.source) > 0;

        EXECUTE regexp_replace(v_helper.definition,
            '^CREATE OR REPLACE FUNCTION private\.' || v_helper.name || '\(',
            'CREATE OR REPLACE FUNCTION private.' || v_helper.base || '(');
        EXECUTE format('REVOKE ALL ON FUNCTION private.%I(%s) FROM PUBLIC, anon, authenticated',
            v_helper.base, v_helper.identity);
        -- Replacing keeps the owner and the privileges, and every policy that names the function.
        EXECUTE format('CREATE OR REPLACE FUNCTION private.%I(%s) RETURNS boolean
            LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''''
            AS $f$ BEGIN RETURN private.second_step_done() AND private.%I(%s); END $f$',
            v_helper.name, v_helper.arguments, v_helper.base, v_helper.passed);
    END LOOP;

    IF v_count < 2 THEN
        RAISE EXCEPTION 'private.has_org_role and private.is_org_member were expected, % found. Nothing was changed.', v_count;
    END IF;
END;
$$;

-- =====================================================================
-- 3. Every table asks it once per query, whatever its own policies say
-- =====================================================================
DO $$
DECLARE
    v_table record;
BEGIN
    FOR v_table IN
        SELECT DISTINCT p.tablename AS name
        FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.permissive = 'PERMISSIVE'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS second_step ON public.%I', v_table.name);
        EXECUTE format('CREATE POLICY second_step ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
            USING ((SELECT private.second_step_done()))', v_table.name);
    END LOOP;
END;
$$;

-- =====================================================================
-- 4. The page /security warns when this file is missing, or a later file replaced the helpers
-- =====================================================================
CREATE OR REPLACE FUNCTION public.second_step_enforced()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT count(*) = 2
    FROM pg_proc f
    JOIN pg_namespace n ON n.oid = f.pronamespace
    WHERE n.nspname = 'private' AND f.proname IN ('has_org_role', 'is_org_member')
      AND position('second_step_done' IN f.prosrc) > 0;
$$;

REVOKE ALL ON FUNCTION public.second_step_enforced() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.second_step_enforced() TO authenticated;

COMMIT;


-- ===== file: supabase/migrations/202612250002_sales_saved_elsewhere.sql =====
BEGIN;

-- Two phones, or a phone and the computer, with the same sales day open: the last one to save replaced the whole day
-- with what its own screen showed, and the other one's figures were gone without a word. Run after 202612090017.
-- Safe to run twice.
--
-- save_daily_sales_if_unchanged() saves like save_daily_sales(), but only when the day is still as the form was filled.
-- The page then shows what was saved in the meantime next to what was typed. Without this file it saves as before.
CREATE OR REPLACE FUNCTION public.save_daily_sales_if_unchanged(
    p_organization_id uuid,
    p_channel text,
    p_sale_date date,
    p_order_count integer,
    p_shop_discount numeric,
    p_payout_amount numeric,
    p_note text,
    p_items jsonb,
    p_loaded_version timestamptz -- updated_at of the day when the form was filled, NULL when nothing was saved yet
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_version timestamptz;
BEGIN
    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners and managers can record sales.' USING ERRCODE = '42501';
    END IF;

    -- The key that save_daily_sales and reconcile_payout take: nobody changes this day between the look and the save.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text || p_channel || p_sale_date::text, 0));

    SELECT s.updated_at INTO v_version
    FROM public.daily_sales_summaries s
    WHERE s.organization_id = p_organization_id AND s.channel = p_channel AND s.sale_date = p_sale_date;

    IF v_version IS DISTINCT FROM p_loaded_version THEN
        -- PT409: the API answers with HTTP 409, "conflict".
        RAISE EXCEPTION 'This day was saved somewhere else after it was loaded.' USING ERRCODE = 'PT409';
    END IF;

    RETURN public.save_daily_sales(p_organization_id, p_channel, p_sale_date, p_order_count, p_shop_discount,
        p_payout_amount, p_note, p_items);
END;
$$;

REVOKE ALL ON FUNCTION public.save_daily_sales_if_unchanged(uuid, text, date, integer, numeric, numeric, text, jsonb, timestamptz)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_daily_sales_if_unchanged(uuid, text, date, integer, numeric, numeric, text, jsonb, timestamptz)
    TO authenticated;

COMMIT;
