-- ONE-PASTE VERSION of the four pending migrations, in the required order:
--   0016 revoke_anon_unit_validation -> 0017 payout_reconciliation_consistency ->
--   202612110001 menu_price_promotions -> 202612110002 price_quote_bulk_tiers
-- How: Supabase Dashboard -> SQL Editor -> New query -> paste this whole file -> Run.
-- Every part is safe to run twice. If it stops with an error, send the error text and the line
-- "-- ===== file: ..." just above it to whoever maintains the app; parts before it have already been applied.
-- This file is a copy of the files in supabase/migrations/ (npm run test:sql checks that it still matches them).
-- Delete it once the migrations have run (the migrations folder stays the source of truth).
-- Then run scripts/audit-security.sql: checks 31, 53, 54 and 55 should say OK.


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
