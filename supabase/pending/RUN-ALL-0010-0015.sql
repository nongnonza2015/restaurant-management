-- ONE-PASTE VERSION of the six pending migrations, in the required order:
--   0010 promotions_and_ratings -> 0011 harden_sales_and_units -> 0012 walkin_channel ->
--   0013 payout_reconciliation -> 0014 audit_log_and_period_close -> 0015 sales_quantities_for_prep
-- How: Supabase Dashboard -> SQL Editor -> New query -> paste this whole file -> Run.
-- Every part is safe to run twice. If it stops with an error, send the error text and the line
-- "-- ===== file: ..." just above it to whoever maintains the app; parts before it have already been applied.
-- This file is a copy of the files in supabase/migrations/. Delete it once the migrations have run
-- (the migrations folder stays the source of truth). Then run scripts/audit-security.sql to verify.


-- ===== file: supabase/migrations/202612090010_promotions_and_ratings.sql =====
-- Marketing: promotion periods (to measure their effect) and app rating history.
-- Owners and managers only. Safe to run more than once.

BEGIN;

CREATE TABLE IF NOT EXISTS public.promotions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
    -- NULL = every app
    channel text CHECK (channel IS NULL OR channel IN ('lineman', 'grab', 'shopee')),
    kind text NOT NULL DEFAULT 'discount'
        CHECK (kind IN ('discount', 'ads', 'free_delivery', 'bundle', 'new_menu', 'other')),
    start_date date NOT NULL,
    end_date date NOT NULL,
    note text CHECK (note IS NULL OR length(note) <= 500),
    created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (end_date >= start_date AND end_date - start_date <= 366)
);

CREATE INDEX IF NOT EXISTS promotions_org_dates_idx
    ON public.promotions (organization_id, start_date DESC);

CREATE TABLE IF NOT EXISTS public.channel_ratings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    channel text NOT NULL CHECK (channel IN ('lineman', 'grab', 'shopee')),
    rated_on date NOT NULL,
    rating numeric(3,2) NOT NULL CHECK (rating >= 0 AND rating <= 5),
    review_count integer CHECK (review_count IS NULL OR review_count BETWEEN 0 AND 10000000),
    note text CHECK (note IS NULL OR length(note) <= 500),
    created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT channel_ratings_day_unique UNIQUE (organization_id, channel, rated_on)
);

ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_ratings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.promotions, public.channel_ratings FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.promotions, public.channel_ratings TO authenticated;
-- created_by / created_at are always set by the database.
GRANT INSERT (organization_id, name, channel, kind, start_date, end_date, note) ON public.promotions TO authenticated;
GRANT UPDATE (name, channel, kind, start_date, end_date, note) ON public.promotions TO authenticated;
GRANT INSERT (organization_id, channel, rated_on, rating, review_count, note) ON public.channel_ratings TO authenticated;
GRANT UPDATE (rating, review_count, note) ON public.channel_ratings TO authenticated;

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['promotions', 'channel_ratings']
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_managers', t);
        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR ALL TO authenticated
                USING ((SELECT private.has_org_role(organization_id, ARRAY[''owner'', ''manager'']::text[])))
                WITH CHECK ((SELECT private.has_org_role(organization_id, ARRAY[''owner'', ''manager'']::text[])))',
            t || '_managers', t
        );
    END LOOP;
END;
$$;

COMMIT;

-- ===== file: supabase/migrations/202612090011_harden_sales_and_units.sql =====
BEGIN;

-- Run after 202612090006 (and 0007, which widens the channel list).
-- Two guards that so far existed only on the screen. Both are safe to run twice.

-- =====================================================================
-- 1. save_daily_sales: refuse a NEW day for an app whose GP is not set.
--    Without GP and without the real payout, the estimate would use 0% and
--    show a profit that is too high. The /sales page already blocks this;
--    this makes the database refuse it too.
--
--    Patches the installed function instead of copying it, like 0007, so it
--    cannot undo later fixes to the same function.
-- =====================================================================
DO $$
DECLARE
    v_old text := 'v_gp := COALESCE(v_gp, 0);';
    v_new text := 'IF v_gp IS NULL AND p_payout_amount IS NULL AND jsonb_array_length(p_items) > 0 THEN'
        || E'\n            RAISE EXCEPTION ''GP is not set for this app.'' USING ERRCODE = ''22023'';'
        || E'\n        END IF;'
        || E'\n        v_gp := COALESCE(v_gp, 0);';
    v_src text;
BEGIN
    v_src := pg_get_functiondef(
        'public.save_daily_sales(uuid, text, date, integer, numeric, numeric, text, jsonb)'::regprocedure
    );

    IF position('GP is not set for this app.' IN v_src) > 0 THEN
        RETURN; -- already patched
    END IF;

    IF (length(v_src) - length(replace(v_src, v_old, ''))) / length(v_old) <> 1 THEN
        RAISE EXCEPTION 'save_daily_sales has an unexpected GP default; update it by hand.';
    END IF;

    EXECUTE replace(v_src, v_old, v_new);
END;
$$;

-- =====================================================================
-- 2. An ingredient's base unit cannot change once it has any stock lot.
--    Lots, movements and recipes store quantities in the base unit, so
--    changing it would silently relabel every old quantity.
-- =====================================================================
CREATE OR REPLACE FUNCTION private.prevent_base_unit_change_with_stock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.base_unit_code IS DISTINCT FROM OLD.base_unit_code
       AND EXISTS (
           SELECT 1
           FROM public.inventory_lots l
           WHERE l.organization_id = OLD.organization_id
             AND l.ingredient_id = OLD.id
       )
    THEN
        RAISE EXCEPTION 'The base unit cannot change once an ingredient has stock history.'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.prevent_base_unit_change_with_stock() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ingredients_keep_base_unit ON public.ingredients;
CREATE TRIGGER ingredients_keep_base_unit
BEFORE UPDATE OF base_unit_code ON public.ingredients
FOR EACH ROW
EXECUTE FUNCTION private.prevent_base_unit_change_with_stock();

COMMIT;

-- ===== file: supabase/migrations/202612090012_walkin_channel.sql =====
BEGIN;

-- Add a "walk-in" sales channel ('walkin' = หน้าร้าน / ขายตรง) next to the delivery apps,
-- so cash / QR / card sales at the counter can be recorded in the same place.
--
-- Rules for the new channel:
--   * It never needs a GP %. Leaving it unset is normal and means 0%.
--   * A % can still be saved for it (use it for card / QR fees); it is then applied like a GP.
--   * The delivery apps keep the rule from 202612090011: unset GP is refused unless a real payout is typed.
--
-- Run after 202612090007, 202612090008 and 202612090011. Like those files this patches the
-- installed functions instead of copying them, so it cannot undo later fixes. Safe to run twice.

-- 1. Widen the channel CHECK constraints on every sales table.
DO $$
DECLARE
    c record;
BEGIN
    FOR c IN
        SELECT con.conrelid::regclass AS tbl, con.conname
        FROM pg_constraint con
        WHERE con.contype = 'c'
          AND con.conrelid IN (
              'public.sales_channel_settings'::regclass,
              'public.channel_menu_prices'::regclass,
              'public.daily_sales_summaries'::regclass
          )
          AND pg_get_constraintdef(con.oid) LIKE '%lineman%'
    LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.tbl, c.conname);
    END LOOP;
END;
$$;

ALTER TABLE public.sales_channel_settings
    ADD CONSTRAINT sales_channel_settings_channel_check
    CHECK (channel IN ('lineman', 'grab', 'shopee', 'walkin'));
ALTER TABLE public.channel_menu_prices
    ADD CONSTRAINT channel_menu_prices_channel_check
    CHECK (channel IN ('lineman', 'grab', 'shopee', 'walkin'));
ALTER TABLE public.daily_sales_summaries
    ADD CONSTRAINT daily_sales_summaries_channel_check
    CHECK (channel IN ('lineman', 'grab', 'shopee', 'walkin'));

-- 2. save_daily_sales: accept 'walkin' and exempt it from the "GP is not set" guard.
-- The channel list is matched loosely (any spacing / case / extra apps) because the installed function
-- may have been formatted differently from the file that created it. If it still cannot be found the
-- error shows the channel lines of the installed function so the patch can be adjusted.
DO $$
DECLARE
    v_src text;
    v_new text;
    v_guard_old text := 'IF v_gp IS NULL AND p_payout_amount IS NULL AND jsonb_array_length(p_items) > 0 THEN';
    v_guard_new text := 'IF v_gp IS NULL AND p_channel <> ''walkin'' AND p_payout_amount IS NULL AND jsonb_array_length(p_items) > 0 THEN';
    v_pattern text := 'p_channel\s+NOT\s+IN\s*\(([^)]*)\)';
BEGIN
    v_src := pg_get_functiondef(
        'public.save_daily_sales(uuid, text, date, integer, numeric, numeric, text, jsonb)'::regprocedure
    );

    IF v_src !~* v_pattern THEN
        RAISE EXCEPTION 'save_daily_sales has an unexpected channel check. Channel lines found: %',
            (SELECT left(string_agg(btrim(l), ' || '), 900)
             FROM unnest(string_to_array(v_src, E'\n')) AS l WHERE l ILIKE '%channel%');
    END IF;

    IF substring(v_src FROM v_pattern) !~* 'walkin' THEN
        v_src := regexp_replace(v_src, v_pattern, 'p_channel NOT IN (\1, ''walkin'')', 'i');
    END IF;

    IF position(v_guard_new IN v_src) = 0 THEN
        IF position(v_guard_old IN v_src) = 0 THEN
            RAISE EXCEPTION 'save_daily_sales has no GP guard; run 202612090011 first.';
        END IF;
        v_src := replace(v_src, v_guard_old, v_guard_new);
    END IF;

    EXECUTE v_src;
END;
$$;

-- 3. save_sales_channel_settings: accept 'walkin' (the channel list may appear more than once).
DO $$
DECLARE
    v_src text;
    v_pattern text := '\(\s*''lineman''\s*,\s*''grab''\s*,\s*''shopee''\s*\)';
BEGIN
    v_src := pg_get_functiondef('public.save_sales_channel_settings(uuid, jsonb, jsonb)'::regprocedure);

    IF v_src ~* 'walkin' THEN
        RETURN; -- already patched
    END IF;
    IF v_src !~* v_pattern THEN
        RAISE EXCEPTION 'save_sales_channel_settings has an unexpected channel check. Channel lines found: %',
            (SELECT left(string_agg(btrim(l), ' || '), 900)
             FROM unnest(string_to_array(v_src, E'\n')) AS l WHERE l ILIKE '%channel%');
    END IF;

    EXECUTE regexp_replace(v_src, v_pattern, '(''lineman'', ''grab'', ''shopee'', ''walkin'')', 'gi');
END;
$$;

COMMIT;

-- ===== file: supabase/migrations/202612090013_payout_reconciliation.sql =====
BEGIN;

-- Payout reconciliation: match what a delivery app really transferred with what the books estimated.
--
-- Until now a day's "net received" is an estimate (sales - discount - GP %) unless the shop types the
-- real payout for that single day. Apps pay one lump sum for several days, so:
--   * the owner records the transfer (channel, period, date received, amount),
--   * the amount is spread over the still-estimated days of that period in proportion to the
--     estimate, so every report from then on uses the real money,
--   * the difference against the estimate is kept, which shows whether the GP % is right.
-- Days that belong to a transfer are locked (they cannot be re-saved) until the transfer is removed,
-- otherwise a later edit would silently overwrite the real amount with a new estimate.
--
-- Run after 202612090012. Safe to run twice.

CREATE TABLE IF NOT EXISTS public.payout_batches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    channel text NOT NULL CHECK (channel IN ('lineman', 'grab', 'shopee')),
    period_start date NOT NULL,
    period_end date NOT NULL,
    received_on date NOT NULL,
    amount numeric(14,2) NOT NULL CHECK (amount >= 0 AND amount <= 99999999),
    expected_amount numeric(14,2) NOT NULL,
    day_count integer NOT NULL CHECK (day_count > 0),
    note text CHECK (note IS NULL OR length(note) <= 500),
    created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT payout_batches_period_check CHECK (period_start <= period_end),
    CONSTRAINT payout_batches_org_id_unique UNIQUE (organization_id, id)
);

CREATE INDEX IF NOT EXISTS payout_batches_received_idx
    ON public.payout_batches (organization_id, received_on DESC);

ALTER TABLE public.daily_sales_summaries ADD COLUMN IF NOT EXISTS payout_batch_id uuid;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'daily_sales_summaries_payout_batch_fk'
          AND conrelid = 'public.daily_sales_summaries'::regclass
    ) THEN
        ALTER TABLE public.daily_sales_summaries
            ADD CONSTRAINT daily_sales_summaries_payout_batch_fk
            FOREIGN KEY (organization_id, payout_batch_id)
            REFERENCES public.payout_batches (organization_id, id)
            ON DELETE RESTRICT;
    END IF;
END;
$$;

-- Days still waiting for a transfer: the list the payouts page and the dashboard read.
CREATE INDEX IF NOT EXISTS daily_sales_summaries_unreconciled_idx
    ON public.daily_sales_summaries (organization_id, channel, sale_date)
    WHERE payout_batch_id IS NULL AND payout_amount IS NULL;

-- Money data: owners and managers only. Writes go through the functions below.
ALTER TABLE public.payout_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.payout_batches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.payout_batches TO authenticated;

DROP POLICY IF EXISTS payout_batches_managers ON public.payout_batches;
CREATE POLICY payout_batches_managers ON public.payout_batches FOR SELECT TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager']::text[])));

-- A day that belongs to a transfer cannot be changed or deleted, except by the two functions below
-- (they switch the transaction-local flag app.payout_reconcile on).
CREATE OR REPLACE FUNCTION private.guard_payout_locked_days()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF OLD.payout_batch_id IS NOT NULL
       AND COALESCE(current_setting('app.payout_reconcile', true), '') <> 'on'
    THEN
        RAISE EXCEPTION 'This day is part of a confirmed payout. Remove the payout reconciliation first.'
            USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS daily_sales_summaries_payout_lock ON public.daily_sales_summaries;
CREATE TRIGGER daily_sales_summaries_payout_lock
    BEFORE UPDATE OR DELETE ON public.daily_sales_summaries
    FOR EACH ROW EXECUTE FUNCTION private.guard_payout_locked_days();

-- Record a transfer and spread it over the estimated days of the period.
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
    v_days integer;
    v_expected numeric;
    v_batch_id uuid;
    v_diff numeric;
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

    SELECT count(*), COALESCE(sum(s.net_received), 0)
    INTO v_days, v_expected
    FROM public.daily_sales_summaries s
    WHERE s.organization_id = p_organization_id
      AND s.channel = p_channel
      AND s.sale_date BETWEEN p_period_start AND p_period_end
      AND s.payout_batch_id IS NULL
      AND s.payout_amount IS NULL;

    IF v_days = 0 THEN
        RAISE EXCEPTION 'No unreconciled sales in this period.' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.payout_batches (
        organization_id, channel, period_start, period_end, received_on,
        amount, expected_amount, day_count, note, created_by
    ) VALUES (
        p_organization_id, p_channel, p_period_start, p_period_end, p_received_on,
        round(p_amount, 2), round(v_expected, 2), v_days, nullif(trim(p_note), ''), v_user
    )
    RETURNING id INTO v_batch_id;

    -- Spread the real amount in proportion to each day's estimate (equally if every estimate is 0).
    -- Rounding cents are added to the largest day so the days add up to the transfer exactly.
    PERFORM set_config('app.payout_reconcile', 'on', true);

    WITH base AS (
        SELECT s.id,
               CASE WHEN v_expected > 0 THEN round(p_amount * s.net_received / v_expected, 2)
                    ELSE round(p_amount / v_days, 2) END AS share
        FROM public.daily_sales_summaries s
        WHERE s.organization_id = p_organization_id
          AND s.channel = p_channel
          AND s.sale_date BETWEEN p_period_start AND p_period_end
          AND s.payout_batch_id IS NULL
          AND s.payout_amount IS NULL
    ),
    biggest AS (
        SELECT b.id, round(p_amount, 2) - (SELECT sum(share) FROM base) AS remainder
        FROM base b
        ORDER BY b.share DESC, b.id
        LIMIT 1
    )
    UPDATE public.daily_sales_summaries s
    SET net_received = b.share + CASE WHEN s.id = (SELECT id FROM biggest) THEN (SELECT remainder FROM biggest) ELSE 0 END,
        payout_batch_id = v_batch_id,
        updated_at = now()
    FROM base b
    WHERE s.id = b.id;

    PERFORM set_config('app.payout_reconcile', 'off', true);

    v_diff := round(p_amount, 2) - round(v_expected, 2);
    RETURN jsonb_build_object(
        'batch_id', v_batch_id,
        'days', v_days,
        'expected_amount', round(v_expected, 2),
        'amount', round(p_amount, 2),
        'difference', v_diff
    );
END;
$$;

-- Undo a transfer: its days go back to the estimate from their own saved GP %.
CREATE OR REPLACE FUNCTION public.delete_payout_batch(
    p_organization_id uuid,
    p_batch_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user uuid := (SELECT auth.uid());
    v_channel text;
    v_days integer;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners and managers can reconcile payouts.' USING ERRCODE = '42501';
    END IF;

    SELECT b.channel INTO v_channel
    FROM public.payout_batches b
    WHERE b.organization_id = p_organization_id AND b.id = p_batch_id;

    IF v_channel IS NULL THEN
        RAISE EXCEPTION 'Payout not found.' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text || v_channel || 'payout', 0));
    PERFORM set_config('app.payout_reconcile', 'on', true);

    UPDATE public.daily_sales_summaries s
    SET net_received = round(s.gross_amount - s.shop_discount - s.gross_amount * s.gp_percent / 100, 2),
        payout_batch_id = NULL,
        updated_at = now()
    WHERE s.organization_id = p_organization_id AND s.payout_batch_id = p_batch_id;
    GET DIAGNOSTICS v_days = ROW_COUNT;

    DELETE FROM public.payout_batches WHERE organization_id = p_organization_id AND id = p_batch_id;

    PERFORM set_config('app.payout_reconcile', 'off', true);

    RETURN jsonb_build_object('deleted', true, 'days', v_days);
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_payout(uuid, text, date, date, date, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reconcile_payout(uuid, text, date, date, date, numeric, text) TO authenticated;
REVOKE ALL ON FUNCTION public.delete_payout_batch(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_payout_batch(uuid, uuid) TO authenticated;

COMMIT;

-- ===== file: supabase/migrations/202612090014_audit_log_and_period_close.sql =====
BEGIN;

-- Audit log + closing accounting periods.
--
--  * audit_log: who changed which money record, and what it was before. Filled by triggers, so no
--    page or function can forget to write it. Only the owner can read it; nobody can edit it.
--  * accounting_locks: the owner closes the books "through" a date (e.g. end of last month). Sales days and
--    expenses on or before that date can no longer be added, edited or deleted until the owner
--    reopens the period, so a report that was handed to an accountant stays the same.
--
-- Independent of 202612090013: payout batches and organization_members are audited only if they exist.
-- Safe to run twice.

-- 1. Closing the books ------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.accounting_locks (
    organization_id uuid PRIMARY KEY,
    closed_through date NOT NULL,
    updated_by uuid DEFAULT auth.uid() REFERENCES auth.users(id),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.accounting_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.accounting_locks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.accounting_locks TO authenticated;

DROP POLICY IF EXISTS accounting_locks_managers ON public.accounting_locks;
CREATE POLICY accounting_locks_managers ON public.accounting_locks FOR SELECT TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager']::text[])));

CREATE OR REPLACE FUNCTION private.guard_closed_period()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_org uuid;
    v_through date;
    v_old date;
    v_new date;
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        v_org := (to_jsonb(OLD) ->> 'organization_id')::uuid;
        v_old := (to_jsonb(OLD) ->> TG_ARGV[0])::date;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        v_org := (to_jsonb(NEW) ->> 'organization_id')::uuid;
        v_new := (to_jsonb(NEW) ->> TG_ARGV[0])::date;
    END IF;

    SELECT l.closed_through INTO v_through
    FROM public.accounting_locks l
    WHERE l.organization_id = v_org;

    IF v_through IS NOT NULL AND (v_old <= v_through OR v_new <= v_through) THEN
        RAISE EXCEPTION 'The accounting period is closed through %. Reopen it first.', v_through
            USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS daily_sales_summaries_period_lock ON public.daily_sales_summaries;
CREATE TRIGGER daily_sales_summaries_period_lock
    BEFORE INSERT OR UPDATE OR DELETE ON public.daily_sales_summaries
    FOR EACH ROW EXECUTE FUNCTION private.guard_closed_period('sale_date');

DROP TRIGGER IF EXISTS expenses_period_lock ON public.expenses;
CREATE TRIGGER expenses_period_lock
    BEFORE INSERT OR UPDATE OR DELETE ON public.expenses
    FOR EACH ROW EXECUTE FUNCTION private.guard_closed_period('expense_date');

-- Owner only. A NULL date reopens everything.
CREATE OR REPLACE FUNCTION public.set_accounting_lock(
    p_organization_id uuid,
    p_closed_through date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user uuid := (SELECT auth.uid());
    v_today date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners can close or reopen accounting periods.' USING ERRCODE = '42501';
    END IF;

    IF p_closed_through IS NULL THEN
        DELETE FROM public.accounting_locks WHERE organization_id = p_organization_id;
        RETURN jsonb_build_object('closed_through', NULL);
    END IF;

    IF NOT isfinite(p_closed_through) OR p_closed_through < DATE '2020-01-01' OR p_closed_through > v_today THEN
        RAISE EXCEPTION 'Invalid closing date.' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.accounting_locks (organization_id, closed_through, updated_by, updated_at)
    VALUES (p_organization_id, p_closed_through, v_user, now())
    ON CONFLICT (organization_id) DO UPDATE
    SET closed_through = EXCLUDED.closed_through, updated_by = EXCLUDED.updated_by, updated_at = now();

    RETURN jsonb_build_object('closed_through', p_closed_through);
END;
$$;

REVOKE ALL ON FUNCTION public.set_accounting_lock(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_accounting_lock(uuid, date) TO authenticated;

-- 2. Audit log --------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_log (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id uuid NOT NULL,
    at timestamptz NOT NULL DEFAULT now(),
    user_id uuid,
    table_name text NOT NULL,
    action text NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
    row_key text,
    label text,
    old_data jsonb,
    new_data jsonb,
    txid bigint NOT NULL DEFAULT txid_current()
);

CREATE INDEX IF NOT EXISTS audit_log_org_at_idx ON public.audit_log (organization_id, at DESC);
-- One UPDATE row per record per transaction: a save that touches the same row twice is merged.
CREATE UNIQUE INDEX IF NOT EXISTS audit_log_txn_row_idx
    ON public.audit_log (txid, table_name, row_key) WHERE action = 'UPDATE';

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.audit_log TO authenticated;

DROP POLICY IF EXISTS audit_log_owner ON public.audit_log;
CREATE POLICY audit_log_owner ON public.audit_log FOR SELECT TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner']::text[])));

CREATE OR REPLACE FUNCTION private.write_audit_log()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
    v_org uuid := NULLIF(v_row ->> 'organization_id', '')::uuid;
    v_key text;
    v_label text;
    v_old jsonb;
    v_new jsonb;
    v_old_changed jsonb;
    v_new_changed jsonb;
BEGIN
    IF v_org IS NULL THEN
        RETURN NULL;
    END IF;

    v_key := COALESCE(
        v_row ->> 'id',
        NULLIF(concat_ws('/', v_row ->> 'channel', v_row ->> 'recipe_id'), ''),
        v_row ->> 'user_id',
        v_org::text
    );
    v_label := NULLIF(concat_ws(' · ',
        v_row ->> 'channel',
        COALESCE(v_row ->> 'sale_date', v_row ->> 'expense_date', v_row ->> 'received_on'),
        v_row ->> 'description'
    ), '');

    -- Auditing must never block real work: on any failure keep the business change and warn.
    BEGIN
        IF TG_OP = 'INSERT' THEN
            -- A new sales day is written as INSERT and then UPDATEd with its figures by the same function;
            -- the UPDATE row carries them, so the empty INSERT is skipped.
            IF TG_TABLE_NAME = 'daily_sales_summaries' THEN
                RETURN NULL;
            END IF;
            INSERT INTO public.audit_log (organization_id, user_id, table_name, action, row_key, label, new_data)
            VALUES (v_org, (SELECT auth.uid()), TG_TABLE_NAME, 'INSERT', v_key, v_label, v_row - 'updated_at');
        ELSIF TG_OP = 'DELETE' THEN
            INSERT INTO public.audit_log (organization_id, user_id, table_name, action, row_key, label, old_data)
            VALUES (v_org, (SELECT auth.uid()), TG_TABLE_NAME, 'DELETE', v_key, v_label, v_row - 'updated_at');
        ELSE
            v_old := to_jsonb(OLD) - 'updated_at';
            v_new := v_row - 'updated_at';
            SELECT jsonb_object_agg(n.key, n.value), jsonb_object_agg(n.key, v_old -> n.key)
            INTO v_new_changed, v_old_changed
            FROM jsonb_each(v_new) AS n
            WHERE (v_old -> n.key) IS DISTINCT FROM n.value;

            IF v_new_changed IS NULL THEN
                RETURN NULL; -- only updated_at moved
            END IF;

            INSERT INTO public.audit_log (organization_id, user_id, table_name, action, row_key, label, old_data, new_data)
            VALUES (v_org, (SELECT auth.uid()), TG_TABLE_NAME, 'UPDATE', v_key, v_label, v_old_changed, v_new_changed)
            ON CONFLICT (txid, table_name, row_key) WHERE action = 'UPDATE' DO UPDATE
            SET new_data = public.audit_log.new_data || EXCLUDED.new_data,
                old_data = EXCLUDED.old_data || public.audit_log.old_data,
                at = now();
        END IF;
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'audit_log write failed for %: %', TG_TABLE_NAME, SQLERRM;
    END;

    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.write_audit_log() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'daily_sales_summaries', 'expenses', 'sales_channel_settings', 'channel_menu_prices',
        'payout_batches', 'accounting_locks', 'organization_members'
    ]
    LOOP
        IF to_regclass('public.' || t) IS NOT NULL THEN
            EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_audit', t);
            EXECUTE format(
                'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I
                 FOR EACH ROW EXECUTE FUNCTION private.write_audit_log()',
                t || '_audit', t
            );
        END IF;
    END LOOP;
END;
$$;

COMMIT;

-- ===== file: supabase/migrations/202612090015_sales_quantities_for_prep.sql =====
BEGIN;

-- Quantities sold per menu per day, with no prices and no costs.
--
-- The sales tables are owner/manager only (they hold money). The kitchen and purchasing staff still need to
-- know how many plates are usually sold so they can prepare and buy the right amount, so this function
-- hands out the counts and nothing else. Used by the "แผนเตรียมของ" page.
--
-- Run after 202612090002. Safe to run twice.

CREATE OR REPLACE FUNCTION public.get_sales_quantities(
    p_organization_id uuid,
    p_start_date date,
    p_end_date date
)
RETURNS TABLE (sale_date date, recipe_id uuid, recipe_name text, quantity bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF (SELECT auth.uid()) IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT COALESCE(private.has_org_role(
        p_organization_id, ARRAY['owner', 'manager', 'purchasing', 'kitchen']::text[]), false)
    THEN
        RAISE EXCEPTION 'Not a member of this shop.' USING ERRCODE = '42501';
    END IF;

    IF p_start_date IS NULL OR p_end_date IS NULL
        OR NOT isfinite(p_start_date) OR NOT isfinite(p_end_date)
        OR p_start_date > p_end_date OR p_end_date - p_start_date > 92
    THEN
        RAISE EXCEPTION 'Invalid date range.' USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    SELECT s.sale_date, i.recipe_id, max(i.recipe_name), sum(i.quantity)::bigint
    FROM public.daily_sales_summaries s
    JOIN public.daily_sales_items i
      ON i.organization_id = s.organization_id AND i.summary_id = s.id
    WHERE s.organization_id = p_organization_id
      AND s.sale_date BETWEEN p_start_date AND p_end_date
    GROUP BY s.sale_date, i.recipe_id
    ORDER BY s.sale_date, i.recipe_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_sales_quantities(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sales_quantities(uuid, date, date) TO authenticated;

COMMIT;
