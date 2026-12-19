-- ONE-PASTE FILE, 19 December 2026. Holds every migration since 9 December, in order:
--   0016 anon rights, 0017 payouts, 202612110001 promotional prices, 202612110002 bulk prices,
--   202612110003 audit of promotional prices, 202612190001 deleting unused items,
--   202612190002 estimated prices + true cost + menu set, 202612190003 expense categories,
--   202612190004 supplier promotions in the price book
-- How: Supabase Dashboard -> SQL Editor -> New query -> paste this whole file -> Run.
-- Every part is safe to run twice, so it does not matter that the first four were already run.
-- If it stops with an error, send the error text and the line "-- ===== file: ..." just above it to whoever
-- maintains the app; the parts before it have been applied.
-- This file is a copy of the files in supabase/migrations/ (npm run test:sql checks that it still matches them).
-- Then run scripts/audit-security.sql: no row should say FAIL. After that this file can be deleted.


-- ===== file: supabase/migrations/202612090016_revoke_anon_unit_validation.sql =====
BEGIN;

-- The security audit (scripts/audit-security.sql, check 31) found that a person who is not logged in (anon)
-- can call public.validate_ingredient_unit_conversion. It is an internal check used while saving unit
-- conversions, so only signed-in users (and the database itself) need it.
--
-- This removes the right from PUBLIC and anon for every overload of that function and keeps it for signed-in
-- users, so the app behaves exactly as before. If the function is a trigger function, triggers keep working
-- (firing a trigger does not need the caller to hold EXECUTE). Safe to run twice; does nothing if the
-- function does not exist.

DO $$
DECLARE
    f record;
BEGIN
    FOR f IN
        SELECT p.oid::regprocedure AS sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'validate_ingredient_unit_conversion'
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    END LOOP;
END;
$$;

COMMIT;


-- ===== file: supabase/migrations/202612090017_payout_reconciliation_consistency.sql =====
BEGIN;

-- Lock the sale dates before deciding which days a transfer covers. The batch figures
-- and allocations both use the same set of sales, even when a sale is being saved.
-- Distribute whole cents by largest remainder so rounding cannot make a positive
-- day's share negative. Already reconciled batches keep their recorded amounts.
-- Run after 202612090013. Safe to run twice.

CREATE OR REPLACE FUNCTION public.reconcile_payout(
    p_organization_id uuid,
    p_channel text,
    p_period_start date,
    p_period_end date,
    p_received_on date,
    p_amount numeric,
    p_note text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user uuid := (SELECT auth.uid());
    v_today date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
    v_day_ids uuid[];
    v_estimates numeric[];
    v_days integer;
    v_expected numeric;
    v_amount numeric;
    v_amount_cents numeric;
    v_weight_total numeric;
    v_batch_id uuid;
    v_updated integer;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners and managers can reconcile payouts.' USING ERRCODE = '42501';
    END IF;

    IF p_channel IS NULL OR p_channel NOT IN ('lineman', 'grab', 'shopee')
        OR p_period_start IS NULL OR p_period_end IS NULL OR p_received_on IS NULL
        OR NOT isfinite(p_period_start) OR NOT isfinite(p_period_end) OR NOT isfinite(p_received_on)
        OR p_period_start > p_period_end
        OR p_period_end - p_period_start > 92
        OR p_period_end > v_today
        OR p_received_on > v_today
        OR p_received_on < p_period_start
        OR p_amount IS NULL OR p_amount NOT BETWEEN 0 AND 99999999
        OR (p_note IS NOT NULL AND length(p_note) > 500)
    THEN
        RAISE EXCEPTION 'Invalid payout.' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text || p_channel || 'payout', 0));
    -- Use the same key as save_daily_sales, including dates with no row yet.
    FOR v_offset IN 0..(p_period_end - p_period_start) LOOP
        PERFORM pg_advisory_xact_lock(hashtextextended(
            p_organization_id::text || p_channel || (p_period_start + v_offset)::text, 0
        ));
    END LOOP;

    SELECT array_agg(d.id ORDER BY d.sale_date), array_agg(d.net_received ORDER BY d.sale_date),
           count(*), COALESCE(sum(d.net_received), 0)
    INTO v_day_ids, v_estimates, v_days, v_expected
    FROM (
        SELECT s.id, s.sale_date, s.net_received
        FROM public.daily_sales_summaries s
        WHERE s.organization_id = p_organization_id
          AND s.channel = p_channel
          AND s.sale_date BETWEEN p_period_start AND p_period_end
          AND s.payout_batch_id IS NULL
          AND s.payout_amount IS NULL
        ORDER BY s.sale_date
        FOR UPDATE
    ) d;

    IF v_days = 0 THEN
        RAISE EXCEPTION 'No unreconciled sales in this period.' USING ERRCODE = '22023';
    END IF;

    v_amount := round(p_amount, 2);
    v_amount_cents := v_amount * 100;
    v_weight_total := CASE WHEN v_expected > 0 THEN v_expected ELSE v_days END;

    INSERT INTO public.payout_batches (
        organization_id, channel, period_start, period_end, received_on,
        amount, expected_amount, day_count, note, created_by
    ) VALUES (
        p_organization_id, p_channel, p_period_start, p_period_end, p_received_on,
        v_amount, v_expected, v_days, nullif(trim(p_note), ''), v_user
    )
    RETURNING id INTO v_batch_id;

    -- Allocate integer cents with exact division and remainder. For a signed estimate,
    -- adjust truncation to floor so the fractional remainder is always nonnegative.
    -- Dates in the same position in both arrays come from the same locked sales row.
    PERFORM set_config('app.payout_reconcile', 'on', true);

    WITH weights AS (
        SELECT d.id, d.day_order,
               v_amount_cents * CASE WHEN v_expected > 0 THEN d.estimate ELSE 1 END AS numerator
        FROM unnest(v_day_ids, v_estimates) WITH ORDINALITY AS d(id, estimate, day_order)
    ), shares AS (
        SELECT w.*, mod(w.numerator, v_weight_total) AS remainder
        FROM weights w
    ), ranked AS (
        SELECT id,
               div(numerator, v_weight_total) - (remainder < 0)::integer AS base_cents,
               row_number() OVER (
                   ORDER BY CASE WHEN remainder < 0 THEN remainder + v_weight_total ELSE remainder END DESC, day_order
               ) AS remainder_rank
        FROM shares
    ), allocations AS (
        SELECT id, (base_cents + CASE WHEN remainder_rank <= v_amount_cents - sum(base_cents) OVER ()
                        THEN 1 ELSE 0 END) * 0.01 AS net_received
        FROM ranked
    )
    UPDATE public.daily_sales_summaries s
    SET net_received = a.net_received,
        payout_batch_id = v_batch_id,
        updated_at = now()
    FROM allocations a
    WHERE s.id = a.id AND s.organization_id = p_organization_id
      AND s.payout_batch_id IS NULL AND s.payout_amount IS NULL;

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    IF v_updated <> v_days THEN
        RAISE EXCEPTION 'Sales changed while reconciling the payout. Try again.' USING ERRCODE = '40001';
    END IF;

    PERFORM set_config('app.payout_reconcile', 'off', true);

    RETURN jsonb_build_object(
        'batch_id', v_batch_id,
        'days', v_days,
        'expected_amount', v_expected,
        'amount', v_amount,
        'difference', v_amount - v_expected
    );
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_payout(uuid, text, date, date, date, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reconcile_payout(uuid, text, date, date, date, numeric, text) TO authenticated;

COMMIT;


-- ===== file: supabase/migrations/202612110001_menu_price_promotions.sql =====
BEGIN;

-- A dated selling price for one menu item and sales channel.
-- The exclusion constraint prevents overlapping dates even when two users save together.
SET LOCAL search_path = pg_catalog;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- Resolve the installed operator classes without moving an existing extension.
DO $$
BEGIN
    PERFORM set_config('search_path', format('pg_catalog, %I', n.nspname), true)
    FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'btree_gist';
END;
$$;

CREATE TABLE IF NOT EXISTS public.menu_price_promotions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    recipe_id uuid NOT NULL,
    channel text NOT NULL CHECK (channel IN ('lineman', 'grab', 'shopee', 'walkin')),
    start_date date NOT NULL,
    end_date date NOT NULL,
    price numeric(12,2) NOT NULL CHECK (price BETWEEN 0 AND 999999),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT menu_price_promotions_recipe_fk FOREIGN KEY (organization_id, recipe_id)
        REFERENCES public.menu_recipes (organization_id, id) ON DELETE CASCADE,
    CONSTRAINT menu_price_promotions_valid_period
        CHECK (isfinite(start_date) AND isfinite(end_date) AND end_date >= start_date),
    CONSTRAINT menu_price_promotions_no_overlap
        EXCLUDE USING gist (
            organization_id WITH =,
            channel WITH =,
            recipe_id WITH =,
            daterange(start_date, end_date, '[]') WITH &&
        )
);

CREATE INDEX IF NOT EXISTS menu_price_promotions_sales_lookup_idx
    ON public.menu_price_promotions (organization_id, channel, start_date DESC);

ALTER TABLE public.menu_price_promotions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.menu_price_promotions FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.menu_price_promotions TO authenticated;
GRANT INSERT (organization_id, recipe_id, channel, start_date, end_date, price)
    ON public.menu_price_promotions TO authenticated;
GRANT UPDATE (recipe_id, channel, start_date, end_date, price)
    ON public.menu_price_promotions TO authenticated;

DROP POLICY IF EXISTS menu_price_promotions_managers ON public.menu_price_promotions;
CREATE POLICY menu_price_promotions_managers ON public.menu_price_promotions
    FOR ALL TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager']::text[])))
    WITH CHECK ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager']::text[])));

COMMIT;


-- ===== file: supabase/migrations/202612110002_price_quote_bulk_tiers.sql =====
-- Bulk prices in price-compare folders (/price-compare): a quote can say that its price only holds when the
-- shop buys at least min_order_qty, counted in the quote's own unit (unit_code), e.g. 79 ฿/kg from 5 kg.
-- NULL = the normal price, no minimum. Safe to run more than once.

BEGIN;

ALTER TABLE public.price_quotes
    ADD COLUMN IF NOT EXISTS min_order_qty numeric(14,3);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'price_quotes_min_order_qty_check'
          AND conrelid = 'public.price_quotes'::regclass
    ) THEN
        -- NaN and infinity sort above every number in PostgreSQL, so the upper bound refuses them too.
        ALTER TABLE public.price_quotes ADD CONSTRAINT price_quotes_min_order_qty_check
            CHECK (min_order_qty IS NULL OR (min_order_qty > 0 AND min_order_qty <= 999999));
    END IF;
END $$;

-- Column-level grants (see 202612090004): allow the new column only. Row access stays with the existing policies:
-- every member may record a price, only owner / manager / purchasing may change one.
GRANT INSERT (min_order_qty) ON public.price_quotes TO authenticated;
GRANT UPDATE (min_order_qty) ON public.price_quotes TO authenticated;

COMMIT;


-- ===== file: supabase/migrations/202612110003_audit_menu_price_promotions.sql =====
-- The audit log (202612090014) records who changed the money tables, including channel_menu_prices.
-- Dated promotional prices (202612110001) decide what a new sale is priced at, so their changes are recorded
-- too and show up on /audit. Run after 202612090014 and 202612110001. Safe to run more than once.

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.menu_price_promotions') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS menu_price_promotions_audit ON public.menu_price_promotions;
        CREATE TRIGGER menu_price_promotions_audit
            AFTER INSERT OR UPDATE OR DELETE ON public.menu_price_promotions
            FOR EACH ROW EXECUTE FUNCTION private.write_audit_log();
    END IF;
END;
$$;

COMMIT;


-- ===== file: supabase/migrations/202612190001_delete_unused_items.sql =====
-- Delete an ingredient, supplier or recipe that was added by mistake and never used.
-- Until now these could only be switched off (is_active = false).
--
-- An item with history (stock, purchase orders, production, sales) or still used in a recipe is NOT deleted:
-- past costs and profit are calculated from it. The function then says where it is used, and the app offers
-- switching it off instead. The foreign keys (ON DELETE RESTRICT) stay the last line of defence.
--
-- Requires 202612090014 for the audit log. Safe to run more than once.

BEGIN;

-- p_kind: 'ingredient' | 'supplier' | 'recipe'
-- Returns {"deleted": true} or {"deleted": false, "used_in": ["stock", "purchase_orders", ...]}.
CREATE OR REPLACE FUNCTION public.delete_unused_item(
    p_organization_id uuid,
    p_kind text,
    p_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_table text;
    v_ref record;
    v_found boolean;
    v_used text[] := ARRAY[]::text[];
    v_deleted integer;
BEGIN
    IF (SELECT auth.uid()) IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners and managers can delete items.' USING ERRCODE = '42501';
    END IF;

    v_table := CASE p_kind
        WHEN 'ingredient' THEN 'ingredients'
        WHEN 'supplier' THEN 'suppliers'
        WHEN 'recipe' THEN 'menu_recipes'
    END;
    IF v_table IS NULL OR p_id IS NULL THEN
        RAISE EXCEPTION 'Invalid item.' USING ERRCODE = '22023';
    END IF;

    FOR v_ref IN
        SELECT r.place, r.table_name, r.column_name
        FROM (VALUES
            ('ingredient', 'recipes', 'menu_recipe_items', 'ingredient_id'),
            ('ingredient', 'stock', 'inventory_lots', 'ingredient_id'),
            ('ingredient', 'stock', 'stock_movements', 'ingredient_id'),
            ('ingredient', 'purchase_orders', 'purchase_order_items', 'ingredient_id'),
            ('ingredient', 'production', 'production_batch_items', 'ingredient_id'),
            ('supplier', 'stock', 'stock_receipts', 'supplier_id'),
            ('supplier', 'purchase_orders', 'purchase_orders', 'supplier_id'),
            ('recipe', 'recipes', 'menu_recipe_components', 'child_recipe_id'),
            ('recipe', 'production', 'production_batches', 'recipe_id'),
            ('recipe', 'sales', 'daily_sales_items', 'recipe_id')
        ) AS r(kind, place, table_name, column_name)
        WHERE r.kind = p_kind AND to_regclass('public.' || r.table_name) IS NOT NULL
    LOOP
        EXECUTE format(
            'SELECT EXISTS (SELECT 1 FROM public.%I WHERE organization_id = $1 AND %I = $2)',
            v_ref.table_name, v_ref.column_name
        ) INTO v_found USING p_organization_id, p_id;
        IF v_found AND NOT v_ref.place = ANY (v_used) THEN
            v_used := v_used || v_ref.place;
        END IF;
    END LOOP;

    IF cardinality(v_used) > 0 THEN
        RETURN jsonb_build_object('deleted', false, 'used_in', to_jsonb(v_used));
    END IF;

    -- Settings that only describe the item go with it. If anything else still refers to the item, the
    -- foreign key stops the delete and this block undoes all of it.
    BEGIN
        IF p_kind = 'ingredient' THEN
            IF to_regclass('public.ingredient_unit_conversions') IS NOT NULL THEN
                DELETE FROM public.ingredient_unit_conversions
                WHERE organization_id = p_organization_id AND ingredient_id = p_id;
            END IF;
            IF to_regclass('public.ingredient_nutrition') IS NOT NULL THEN
                DELETE FROM public.ingredient_nutrition
                WHERE organization_id = p_organization_id AND ingredient_id = p_id;
            END IF;
        END IF;

        EXECUTE format('DELETE FROM public.%I WHERE organization_id = $1 AND id = $2', v_table)
            USING p_organization_id, p_id;
        GET DIAGNOSTICS v_deleted = ROW_COUNT;
    EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
        RETURN jsonb_build_object('deleted', false, 'used_in', jsonb_build_array('other'));
    END;

    IF v_deleted = 0 THEN
        RAISE EXCEPTION 'Item not found.' USING ERRCODE = 'P0002';
    END IF;

    RETURN jsonb_build_object('deleted', true);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_unused_item(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_unused_item(uuid, text, uuid) TO authenticated;

-- A deletion cannot be undone, so the audit log keeps the deleted row (who, when, every value).
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['ingredients', 'suppliers', 'menu_recipes']
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_delete_audit', t);
        EXECUTE format(
            'CREATE TRIGGER %I AFTER DELETE ON public.%I
             FOR EACH ROW EXECUTE FUNCTION private.write_audit_log()',
            t || '_delete_audit', t
        );
    END LOOP;
END;
$$;

COMMIT;


-- ===== file: supabase/migrations/202612190002_true_cost_and_menu_set.sql =====
BEGIN;

-- Menu costing before the first delivery, and beyond the recipe.
--
--  1. Estimated prices. An ingredient that was never received can carry an estimated price and a note of where it
--     came from. Recipe costs use it only while there is no received price, and label it. Sales recorded with an
--     estimate stay flagged as "cost not complete", so the books never present a guess as a fact.
--  2. True cost per box. What a box needs besides its recipe: bags, stickers, the rubber stamp and its ink, and
--     averaged electricity, water, gas, kitchen paper... Planning figures only. Nothing here is added to the
--     books: bills are still recorded in expenses, so they are never counted twice.
--  3. import_menu_set(): adds a designed set of ingredients (with kilogram / litre as purchase units), subrecipes
--     and menus in one transaction. Whatever the shop already has is kept as it is, so it can be run again.
--
-- Run after 202612080011 (service modes), 202612090012 (walk-in) and 202612090014 (audit log). Safe to run twice.

-- 1. Estimated prices ---------------------------------------------------------------------------
ALTER TABLE public.ingredients
    ADD COLUMN IF NOT EXISTS estimated_unit_cost_base numeric(14,6),
    ADD COLUMN IF NOT EXISTS estimated_cost_note text;

ALTER TABLE public.ingredients
    DROP CONSTRAINT IF EXISTS ingredients_estimated_unit_cost_check,
    DROP CONSTRAINT IF EXISTS ingredients_estimated_cost_note_check;
ALTER TABLE public.ingredients
    ADD CONSTRAINT ingredients_estimated_unit_cost_check
        CHECK (estimated_unit_cost_base > 0 AND estimated_unit_cost_base < 1000000),
    ADD CONSTRAINT ingredients_estimated_cost_note_check
        CHECK (length(estimated_cost_note) <= 300);

COMMENT ON COLUMN public.ingredients.estimated_unit_cost_base IS
    'ราคาประเมินต่อหน่วยฐาน (บาทต่อ g/ml/ชิ้น) ใช้เฉพาะตอนที่ยังไม่เคยรับวัตถุดิบนี้เข้าคลัง';

CREATE OR REPLACE FUNCTION public.calculate_recipe_cost(p_recipe_id uuid, p_service_mode text)
RETURNS TABLE (
    ingredient_id uuid,
    ingredient_name text,
    quantity_needed_base numeric,
    base_unit_code text,
    prep_yield_percentage numeric,
    raw_quantity_to_deduct_base numeric,
    unit_cost_base numeric,
    cost_source text,
    line_cost numeric,
    item_type text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT
        i.ingredient_id,
        i.ingredient_name,
        i.quantity_needed_base,
        i.base_unit_code,
        i.prep_yield_percentage,
        i.raw_quantity_to_deduct_base,
        COALESCE(cur.avg_unit_cost_base, lat.unit_cost_base, g.estimated_unit_cost_base, 0),
        CASE
            WHEN cur.avg_unit_cost_base IS NOT NULL THEN 'current_stock_avg'
            WHEN lat.unit_cost_base IS NOT NULL THEN 'latest_receipt_fallback'
            WHEN g.estimated_unit_cost_base IS NOT NULL THEN 'estimate'
            ELSE 'no_cost_data'
        END,
        round(round(i.raw_quantity_to_deduct_base
            * COALESCE(cur.avg_unit_cost_base, lat.unit_cost_base, g.estimated_unit_cost_base, 0), 40), 2),
        i.item_type
    FROM public.calculate_recipe_ingredients(p_recipe_id, p_service_mode) i
    JOIN public.menu_recipes r ON r.id = p_recipe_id
    JOIN public.ingredients g
      ON g.organization_id = r.organization_id AND g.id = i.ingredient_id
    LEFT JOIN public.ingredient_current_unit_cost cur
      ON cur.organization_id = r.organization_id AND cur.ingredient_id = i.ingredient_id
    LEFT JOIN public.ingredient_latest_unit_cost lat
      ON lat.organization_id = r.organization_id AND lat.ingredient_id = i.ingredient_id
    ORDER BY i.ingredient_name, i.ingredient_id;
$$;

-- save_daily_sales() copies this into the day's record: an estimate counts as "not complete" there.
CREATE OR REPLACE FUNCTION public.get_recipe_total_cost(p_recipe_id uuid, p_service_mode text)
RETURNS TABLE (
    recipe_id uuid,
    recipe_name text,
    yield_servings numeric,
    total_cost numeric,
    cost_per_serving numeric,
    has_missing_cost_data boolean
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT
        r.id,
        r.name,
        r.yield_servings,
        round(sum(c.line_cost), 2),
        round(sum(c.line_cost) / NULLIF(r.yield_servings, 0), 2),
        bool_or(c.cost_source IN ('estimate', 'no_cost_data'))
    FROM public.menu_recipes r
    JOIN public.calculate_recipe_cost(p_recipe_id, p_service_mode) c ON true
    WHERE r.id = p_recipe_id
    GROUP BY r.id, r.name, r.yield_servings;
$$;

-- The same report as before, plus three fields: has_estimated_cost, packaging_cost (part of cost_per_serving) and
-- has_packaging. cost_per_serving is still NULL while an ingredient has no price at all.
CREATE OR REPLACE FUNCTION public.get_recipe_profit_report(p_organization_id uuid, p_service_mode text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_report jsonb;
BEGIN
    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners and managers can view reports.' USING ERRCODE = '42501';
    END IF;

    IF p_service_mode IS NULL OR p_service_mode NOT IN ('dine_in', 'takeaway') THEN
        RAISE EXCEPTION 'Invalid service mode.' USING ERRCODE = '22023';
    END IF;

    WITH menu_costs AS (
        SELECT
            r.id AS recipe_id,
            r.name AS recipe_name,
            r.selling_price,
            CASE WHEN c.missing_lines = 0 THEN c.cost_per_serving END AS cost_per_serving,
            CASE WHEN c.missing_lines = 0 THEN c.packaging_cost END AS packaging_cost,
            c.packaging_lines > 0 AS has_packaging,
            c.estimated_lines > 0 AS has_estimated_cost
        FROM public.menu_recipes r
        CROSS JOIN LATERAL (
            SELECT
                round(sum(l.line_cost) / NULLIF(r.yield_servings, 0), 2) AS cost_per_serving,
                round(COALESCE(sum(l.line_cost) FILTER (WHERE l.item_type = 'packaging'), 0)
                    / NULLIF(r.yield_servings, 0), 2) AS packaging_cost,
                count(*) FILTER (WHERE l.item_type = 'packaging') AS packaging_lines,
                count(*) FILTER (WHERE l.cost_source = 'estimate') AS estimated_lines,
                count(*) FILTER (WHERE l.cost_source = 'no_cost_data') AS missing_lines
            FROM public.calculate_recipe_cost(r.id, p_service_mode) l
        ) c
        WHERE r.organization_id = p_organization_id
          AND r.is_active
          AND r.yield_unit_code = 'serving'
    ), margins AS (
        SELECT
            m.*,
            m.selling_price - m.cost_per_serving AS estimated_profit,
            round((m.selling_price - m.cost_per_serving) * 100 / NULLIF(m.selling_price, 0), 2) AS margin_percentage
        FROM menu_costs m
    )
    SELECT COALESCE(
        jsonb_agg(to_jsonb(m) ORDER BY m.estimated_profit DESC NULLS LAST, m.recipe_name, m.recipe_id),
        '[]'::jsonb
    )
    INTO v_report
    FROM margins m;

    RETURN v_report;
END;
$$;

REVOKE ALL ON FUNCTION public.calculate_recipe_cost(uuid, text), public.get_recipe_total_cost(uuid, text),
    public.get_recipe_profit_report(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_recipe_cost(uuid, text), public.get_recipe_total_cost(uuid, text),
    public.get_recipe_profit_report(uuid, text) TO authenticated;

-- 2. True cost per box --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.true_cost_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    -- Named like expenses.description so the audit log can show which item was changed.
    description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 120),
    -- How the price is spread: every box, every order, every month, or over the boxes one purchase lasts for.
    basis text NOT NULL CHECK (basis IN ('box', 'order', 'month', 'uses')),
    -- Cost = price / pack_qty * qty_used, per box, order or month.
    price numeric(12,2) NOT NULL CHECK (price BETWEEN 0 AND 9999999),
    pack_qty numeric(14,3) NOT NULL DEFAULT 1 CHECK (pack_qty > 0),
    qty_used numeric(14,3) NOT NULL DEFAULT 1 CHECK (qty_used > 0),
    -- Boxes, cutlery, sauce cups: a menu that already has packaging in its recipe is not charged a second time.
    skip_if_packaged boolean NOT NULL DEFAULT false,
    is_estimate boolean NOT NULL DEFAULT false,
    is_active boolean NOT NULL DEFAULT true,
    note text CHECK (note IS NULL OR length(note) <= 500),
    created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT true_cost_items_description_unique UNIQUE (organization_id, description)
);

-- NULL = work it out from the sales recorded in the last 30 days.
CREATE TABLE IF NOT EXISTS public.true_cost_settings (
    organization_id uuid PRIMARY KEY,
    boxes_per_month integer CHECK (boxes_per_month BETWEEN 1 AND 1000000),
    boxes_per_order numeric(6,2) CHECK (boxes_per_order BETWEEN 1 AND 1000),
    waste_percent numeric(5,2) NOT NULL DEFAULT 3 CHECK (waste_percent BETWEEN 0 AND 100),
    updated_by uuid DEFAULT auth.uid() REFERENCES auth.users(id),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.true_cost_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.true_cost_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.true_cost_items, public.true_cost_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.true_cost_items, public.true_cost_settings TO authenticated;

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['true_cost_items', 'true_cost_settings']
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_managers', t);
        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR ALL TO authenticated
                USING ((SELECT private.has_org_role(organization_id, ARRAY[''owner'', ''manager'']::text[])))
                WITH CHECK ((SELECT private.has_org_role(organization_id, ARRAY[''owner'', ''manager'']::text[])))',
            t || '_managers', t
        );
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_audit', t);
        EXECUTE format(
            'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I
                FOR EACH ROW EXECUTE FUNCTION private.write_audit_log()',
            t || '_audit', t
        );
    END LOOP;
END;
$$;

-- 3. Adding a designed menu set -----------------------------------------------------------------
-- p_ingredients = [{"key", "ingredient_id" (the shop's own item, or null), "name", "base_unit_code", "item_type",
--                   "category_id", "prep_yield_percentage", "shelf_life_days", "notes",
--                   "estimated_unit_cost_base", "estimated_cost_note", "nutrition": {...} or null}]
-- p_recipes     = [{"code", "recipe_id" (the shop's own recipe, or null), "name", "category", "description",
--                   "yield", "unit", "selling_price", "channel_prices": {"lineman": 129},
--                   "items": [{"key", "quantity", "notes"}],
--                   "components": [{"code", "quantity"}]}]  -- a subrecipe comes before the recipes that use it
--
-- SECURITY INVOKER: every write goes through the same row level security and functions as the pages.
CREATE OR REPLACE FUNCTION public.import_menu_set(p_organization_id uuid, p_ingredients jsonb, p_recipes jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_row jsonb;
    v_id uuid;
    v_unit text;
    v_lines jsonb;
    v_components jsonb;
    v_unknown text;
    v_ingredient_ids jsonb := '{}'::jsonb; -- key -> ingredient id
    v_recipe_ids jsonb := '{}'::jsonb;     -- code -> recipe id
    v_ingredients_added integer := 0;
    v_recipes_added integer := 0;
    v_recipes_kept integer := 0;
BEGIN
    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners and managers can add a menu set.' USING ERRCODE = '42501';
    END IF;

    IF jsonb_typeof(p_ingredients) IS DISTINCT FROM 'array' OR jsonb_typeof(p_recipes) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid menu set.' USING ERRCODE = '22023';
    END IF;

    -- Pressed twice: the second call waits, then finds everything already there.
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('menu-set:' || p_organization_id::text, 0));

    FOR v_row IN SELECT e.value FROM jsonb_array_elements(p_ingredients) AS e
    LOOP
        v_id := nullif(v_row ->> 'ingredient_id', '')::uuid;
        IF v_id IS NULL THEN
            SELECT i.id INTO v_id
            FROM public.ingredients i
            WHERE i.organization_id = p_organization_id AND lower(trim(i.name)) = lower(trim(v_row ->> 'name'))
            LIMIT 1;
        END IF;

        IF v_id IS NULL THEN
            INSERT INTO public.ingredients (
                organization_id, category_id, name, base_unit_code, item_type, prep_yield_percentage, min_stock_qty,
                shelf_life_days, notes, estimated_unit_cost_base, estimated_cost_note, created_by
            ) VALUES (
                p_organization_id, nullif(v_row ->> 'category_id', '')::uuid, trim(v_row ->> 'name'),
                v_row ->> 'base_unit_code', COALESCE(v_row ->> 'item_type', 'food'),
                COALESCE((v_row ->> 'prep_yield_percentage')::numeric, 100), 0,
                (v_row ->> 'shelf_life_days')::integer, nullif(trim(v_row ->> 'notes'), ''),
                (v_row ->> 'estimated_unit_cost_base')::numeric, v_row ->> 'estimated_cost_note', (SELECT auth.uid())
            )
            RETURNING id INTO v_id;
            v_ingredients_added := v_ingredients_added + 1;
        ELSE
            SELECT i.base_unit_code INTO v_unit
            FROM public.ingredients i
            WHERE i.organization_id = p_organization_id AND i.id = v_id;

            IF v_unit IS DISTINCT FROM (v_row ->> 'base_unit_code') THEN
                RAISE EXCEPTION 'Ingredient unit does not match: %', v_row ->> 'name' USING ERRCODE = '22023';
            END IF;

            -- The shop's own item keeps its values. Only an empty estimate is filled in.
            UPDATE public.ingredients i
            SET is_active = true,
                estimated_cost_note = CASE WHEN i.estimated_unit_cost_base IS NULL
                    THEN v_row ->> 'estimated_cost_note' ELSE i.estimated_cost_note END,
                estimated_unit_cost_base = COALESCE(
                    i.estimated_unit_cost_base, (v_row ->> 'estimated_unit_cost_base')::numeric)
            WHERE i.organization_id = p_organization_id AND i.id = v_id
              AND (NOT i.is_active OR i.estimated_unit_cost_base IS NULL);
        END IF;

        -- Bought by the kilogram or litre: without this, receiving accepts grams and millilitres only.
        INSERT INTO public.ingredient_unit_conversions (organization_id, ingredient_id, unit_code, factor_to_base)
        SELECT p_organization_id, v_id, u.code, u.factor_to_base
        FROM public.units u
        JOIN public.units base ON base.code = v_row ->> 'base_unit_code' AND base.dimension = u.dimension
        WHERE u.factor_to_base = 1000
        ON CONFLICT DO NOTHING;

        IF jsonb_typeof(v_row -> 'nutrition') = 'object' THEN
            INSERT INTO public.ingredient_nutrition (
                organization_id, ingredient_id, calories_kcal, protein_g, carbohydrate_g, fat_g, sodium_mg,
                grams_per_piece, source_note
            )
            SELECT p_organization_id, v_id, n.calories_kcal, n.protein_g, n.carbohydrate_g, n.fat_g, n.sodium_mg,
                   n.grams_per_piece, n.source_note
            FROM jsonb_to_record(v_row -> 'nutrition') AS n(
                calories_kcal numeric, protein_g numeric, carbohydrate_g numeric, fat_g numeric, sodium_mg numeric,
                grams_per_piece numeric, source_note text)
            ON CONFLICT (ingredient_id) DO NOTHING;
        END IF;

        v_ingredient_ids := v_ingredient_ids || jsonb_build_object(v_row ->> 'key', v_id);
    END LOOP;

    FOR v_row IN SELECT e.value FROM jsonb_array_elements(p_recipes) WITH ORDINALITY AS e(value, position) ORDER BY e.position
    LOOP
        SELECT r.id INTO v_id
        FROM public.menu_recipes r
        WHERE r.organization_id = p_organization_id
          AND (r.id = nullif(v_row ->> 'recipe_id', '')::uuid OR r.recipe_code = v_row ->> 'code')
        ORDER BY (r.id = nullif(v_row ->> 'recipe_id', '')::uuid) DESC NULLS LAST
        LIMIT 1;

        IF v_id IS NOT NULL THEN
            v_recipes_kept := v_recipes_kept + 1;
        ELSE
            -- Two lines of a recipe can point to one item of the shop (two kinds of rice, one sack): add them up.
            SELECT jsonb_agg(jsonb_build_object(
                       'ingredient_id', l.ingredient_id, 'quantity_base', l.quantity, 'notes', l.notes)),
                   string_agg(l.keys, ', ') FILTER (WHERE l.ingredient_id IS NULL)
            INTO v_lines, v_unknown
            FROM (
                SELECT v_ingredient_ids ->> (x.value ->> 'key') AS ingredient_id,
                       sum((x.value ->> 'quantity')::numeric) AS quantity,
                       string_agg(nullif(trim(x.value ->> 'notes'), ''), '; ') AS notes,
                       string_agg(x.value ->> 'key', ', ') AS keys
                FROM jsonb_array_elements(COALESCE(v_row -> 'items', '[]'::jsonb)) AS x
                GROUP BY 1
            ) l;

            SELECT jsonb_agg(jsonb_build_object(
                       'child_recipe_id', v_recipe_ids ->> (x.value ->> 'code'),
                       'quantity', (x.value ->> 'quantity')::numeric)),
                   concat_ws(', ', v_unknown, string_agg(x.value ->> 'code', ', ')
                       FILTER (WHERE v_recipe_ids ->> (x.value ->> 'code') IS NULL))
            INTO v_components, v_unknown
            FROM jsonb_array_elements(COALESCE(v_row -> 'components', '[]'::jsonb)) AS x;

            IF v_unknown <> '' THEN
                RAISE EXCEPTION 'Menu set refers to unknown items: %', v_unknown USING ERRCODE = '22023';
            END IF;

            v_id := (public.save_menu_recipe(
                NULL, v_row ->> 'name', v_row ->> 'code', v_row ->> 'category', v_row ->> 'description',
                (v_row ->> 'yield')::numeric, v_row ->> 'unit', true,
                COALESCE(v_lines, '[]'::jsonb), COALESCE(v_components, '[]'::jsonb),
                (v_row ->> 'selling_price')::numeric
            ) ->> 'recipe_id')::uuid;

            INSERT INTO public.channel_menu_prices (organization_id, channel, recipe_id, price)
            SELECT p_organization_id, p.key, v_id, p.value::numeric
            FROM jsonb_each_text(COALESCE(v_row -> 'channel_prices', '{}'::jsonb)) AS p;

            v_recipes_added := v_recipes_added + 1;
        END IF;

        v_recipe_ids := v_recipe_ids || jsonb_build_object(v_row ->> 'code', v_id);
    END LOOP;

    RETURN jsonb_build_object(
        'ingredients_added', v_ingredients_added,
        'recipes_added', v_recipes_added,
        'recipes_kept', v_recipes_kept
    );
END;
$$;

REVOKE ALL ON FUNCTION public.import_menu_set(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_menu_set(uuid, jsonb, jsonb) TO authenticated;

COMMIT;


-- ===== file: supabase/migrations/202612190003_expense_categories.sql =====
-- More specific expense categories, so that "other" is only for what fits nowhere else.
-- Existing rows keep their category; move them on /expenses. Run after 202612090002. Safe to run twice.
-- The list must match EXPENSE_CATEGORIES in lib/finance.ts (npm run test:sql checks it).
BEGIN;

ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_category_check;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_category_check CHECK (category IN (
    'rent', 'utilities', 'gas', 'labor', 'supplies', 'bags', 'equipment', 'transport', 'marketing', 'software',
    'testing', 'fees', 'refund', 'other'
));

COMMIT;


-- ===== file: supabase/migrations/202612190004_price_quote_promotions.sql =====
-- Supplier promotions in price-compare folders (/price-compare): a recorded price can be a promotion that only
-- holds for a while, e.g. "69 ฿/kg until 31 December". promo_ends_on is the promotion's last day, promo_starts_on
-- its first day (NULL = from observed_on, the day the price was seen). Both NULL = a normal price.
-- The app counts a promotion only from its first to its last day, then goes back to the normal price.
-- Safe to run more than once.

BEGIN;

ALTER TABLE public.price_quotes
    ADD COLUMN IF NOT EXISTS promo_starts_on date,
    ADD COLUMN IF NOT EXISTS promo_ends_on date;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'price_quotes_promo_dates_check'
          AND conrelid = 'public.price_quotes'::regclass
    ) THEN
        -- A first day needs a last day; the last day is not before the first one, and a promotion lasts at most
        -- a year (a typed year far off would otherwise make a promotion look like the normal price for ever).
        ALTER TABLE public.price_quotes ADD CONSTRAINT price_quotes_promo_dates_check CHECK (
            (promo_starts_on IS NULL AND promo_ends_on IS NULL)
            OR (
                promo_ends_on IS NOT NULL
                AND promo_ends_on >= COALESCE(promo_starts_on, observed_on)
                AND promo_ends_on - COALESCE(promo_starts_on, observed_on) <= 366
            )
        );
    END IF;
END $$;

-- Column-level grants (see 202612090004): allow the new columns only. Row access stays with the existing policies:
-- every member may record a price, only owner / manager / purchasing may change one.
GRANT INSERT (promo_starts_on, promo_ends_on) ON public.price_quotes TO authenticated;
GRANT UPDATE (promo_starts_on, promo_ends_on) ON public.price_quotes TO authenticated;

COMMIT;
