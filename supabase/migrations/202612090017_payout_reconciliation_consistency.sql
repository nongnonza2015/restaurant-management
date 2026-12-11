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
