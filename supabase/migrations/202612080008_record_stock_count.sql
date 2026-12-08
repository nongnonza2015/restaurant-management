BEGIN;

-- A physical count can reveal more units than the original receipt recorded.
-- Keep the original receipt quantity and cost intact for purchasing history.
ALTER TABLE public.inventory_lots
    DROP CONSTRAINT IF EXISTS inventory_lots_qty_check;

CREATE TABLE IF NOT EXISTS public.stock_count_requests (
    organization_id uuid NOT NULL,
    request_id uuid NOT NULL,
    lot_id uuid NOT NULL,
    expected_qty_base numeric(14,3) NOT NULL CHECK (expected_qty_base >= 0),
    counted_qty_base numeric(14,3) NOT NULL CHECK (counted_qty_base >= 0),
    reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
    created_by uuid NOT NULL REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, request_id),
    FOREIGN KEY (organization_id, lot_id)
        REFERENCES public.inventory_lots (organization_id, id) ON DELETE RESTRICT
);

ALTER TABLE public.stock_count_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.stock_count_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.stock_count_requests TO authenticated;

DROP POLICY IF EXISTS stock_count_select_managers ON public.stock_count_requests;
CREATE POLICY stock_count_select_managers ON public.stock_count_requests
    FOR SELECT TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager']::text[])));

CREATE UNIQUE INDEX IF NOT EXISTS stock_movements_stock_count_request_idx
    ON public.stock_movements (organization_id, reference_id)
    WHERE reference_type = 'STOCK_COUNT';

CREATE OR REPLACE FUNCTION public.record_stock_count(
    p_lot_id uuid,
    p_expected_qty numeric,
    p_counted_qty numeric,
    p_reason text,
    p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user uuid := (SELECT auth.uid());
    v_lot public.inventory_lots%ROWTYPE;
    v_existing_count public.stock_count_requests%ROWTYPE;
    v_balance numeric;
    v_lot_total numeric;
    v_delta numeric;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF p_request_id IS NULL OR p_lot_id IS NULL
        OR p_expected_qty IS NULL OR p_counted_qty IS NULL
        OR p_expected_qty NOT BETWEEN 0 AND 99999999999.999
        OR p_counted_qty NOT BETWEEN 0 AND 99999999999.999
        OR p_expected_qty <> round(p_expected_qty, 3)
        OR p_counted_qty <> round(p_counted_qty, 3)
        OR nullif(trim(p_reason), '') IS NULL OR length(trim(p_reason)) > 500
    THEN
        RAISE EXCEPTION 'Invalid stock count.';
    END IF;

    SELECT l.* INTO v_lot
    FROM public.inventory_lots l
    JOIN public.warehouses w
      ON w.organization_id = l.organization_id AND w.id = l.warehouse_id
    WHERE l.id = p_lot_id AND w.is_active;

    IF NOT FOUND OR NOT coalesce(
        private.has_org_role(v_lot.organization_id, ARRAY['owner', 'manager']::text[]),
        false
    ) THEN
        RAISE EXCEPTION 'Stock count not permitted for this lot.';
    END IF;

    v_delta := p_counted_qty - p_expected_qty;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'stock-count:' || v_lot.organization_id::text || ':' || p_request_id::text, 0
    ));

    SELECT * INTO v_existing_count
    FROM public.stock_count_requests
    WHERE organization_id = v_lot.organization_id
      AND request_id = p_request_id;

    IF FOUND THEN
        IF v_existing_count.lot_id <> p_lot_id
            OR v_existing_count.created_by <> v_user
            OR v_existing_count.expected_qty_base <> p_expected_qty
            OR v_existing_count.counted_qty_base <> p_counted_qty
            OR v_existing_count.reason <> trim(p_reason)
        THEN
            RAISE EXCEPTION 'Request ID already used.';
        END IF;
        RETURN jsonb_build_object('delta', v_delta, 'duplicate', true);
    END IF;

    -- Match the balance-then-lot locking order used by stock issues.
    SELECT on_hand_qty_base INTO v_balance
    FROM public.inventory_balances
    WHERE organization_id = v_lot.organization_id
      AND warehouse_id = v_lot.warehouse_id AND ingredient_id = v_lot.ingredient_id
    FOR UPDATE;

    SELECT * INTO v_lot
    FROM public.inventory_lots WHERE id = p_lot_id FOR UPDATE;

    IF v_lot.remaining_qty_base <> p_expected_qty THEN
        RAISE EXCEPTION 'Stock changed since the count form was opened.';
    END IF;

    SELECT coalesce(sum(remaining_qty_base), 0) INTO v_lot_total
    FROM public.inventory_lots
    WHERE organization_id = v_lot.organization_id
      AND warehouse_id = v_lot.warehouse_id AND ingredient_id = v_lot.ingredient_id;

    IF v_balance IS DISTINCT FROM v_lot_total THEN
        RAISE EXCEPTION 'Inventory balance and lot totals do not match.';
    END IF;

    INSERT INTO public.stock_count_requests (
        organization_id, request_id, lot_id, expected_qty_base, counted_qty_base, reason, created_by
    ) VALUES (
        v_lot.organization_id, p_request_id, p_lot_id, p_expected_qty, p_counted_qty, trim(p_reason), v_user
    );

    IF v_delta = 0 THEN
        RETURN jsonb_build_object('delta', 0, 'duplicate', false);
    END IF;

    UPDATE public.inventory_lots
    SET remaining_qty_base = p_counted_qty
    WHERE id = p_lot_id;

    UPDATE public.inventory_balances
    SET on_hand_qty_base = v_balance + v_delta, updated_at = now()
    WHERE organization_id = v_lot.organization_id
      AND warehouse_id = v_lot.warehouse_id AND ingredient_id = v_lot.ingredient_id;

    INSERT INTO public.stock_movements (
        organization_id, warehouse_id, ingredient_id, lot_id,
        movement_type, qty_delta_base, unit_cost_base, reference_type,
        reference_id, notes, created_by
    ) VALUES (
        v_lot.organization_id, v_lot.warehouse_id, v_lot.ingredient_id, v_lot.id,
        CASE WHEN v_delta > 0 THEN 'ADJUSTMENT_IN' ELSE 'ADJUSTMENT_OUT' END,
        v_delta, v_lot.unit_cost_base, 'STOCK_COUNT', p_request_id, trim(p_reason), v_user
    );

    RETURN jsonb_build_object('delta', v_delta, 'duplicate', false);
END;
$$;

REVOKE ALL ON FUNCTION public.record_stock_count(uuid, numeric, numeric, text, uuid)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_stock_count(uuid, numeric, numeric, text, uuid)
    TO authenticated;

COMMIT;
