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
