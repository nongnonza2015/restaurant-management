
-- =====================================================
-- 014 STOCK MOVEMENT & FEFO
-- =====================================================

BEGIN;

-- 1. Stock issue request header
CREATE TABLE public.stock_issue_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    organization_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    ingredient_id uuid NOT NULL,

    movement_type text NOT NULL
        CHECK (
            movement_type IN (
                'PRODUCTION_OUT',
                'WASTE_OUT'
            )
        ),

    requested_qty_base numeric(14,3) NOT NULL
        CHECK (requested_qty_base > 0),

    reason text NOT NULL,

    idempotency_key uuid NOT NULL,

    created_by uuid NOT NULL
        REFERENCES auth.users(id),

    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT stock_issue_org_id_unique
        UNIQUE (organization_id, id),

    CONSTRAINT stock_issue_idempotency_unique
        UNIQUE (organization_id, idempotency_key),

    CONSTRAINT stock_issue_warehouse_fk
        FOREIGN KEY (organization_id, warehouse_id)
        REFERENCES public.warehouses(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT stock_issue_ingredient_fk
        FOREIGN KEY (organization_id, ingredient_id)
        REFERENCES public.ingredients(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT stock_issue_reason_check
        CHECK (
            length(trim(reason)) > 0
            AND length(reason) <= 500
        )
);

CREATE INDEX stock_issue_recent_idx
ON public.stock_issue_requests (
    organization_id,
    created_at DESC
);


-- 2. RLS
ALTER TABLE public.stock_issue_requests
ENABLE ROW LEVEL SECURITY;

CREATE POLICY "stock_issue_select_members"
ON public.stock_issue_requests
FOR SELECT TO authenticated
USING (
    (SELECT private.is_org_member(organization_id))
);

REVOKE ALL ON TABLE public.stock_issue_requests
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.stock_issue_requests
TO authenticated;


-- 3. Atomic FEFO issue function
CREATE OR REPLACE FUNCTION public.issue_stock(
    p_warehouse_id uuid,
    p_ingredient_id uuid,
    p_qty_base numeric,
    p_movement_type text,
    p_reason text,
    p_idempotency_key uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid;
    v_org_id uuid;

    v_existing_id uuid;
    v_existing_qty numeric;
    v_existing_type text;
    v_existing_reason text;

    v_balance numeric;
    v_lot_total numeric;

    v_lot record;
    v_issue_id uuid;

    v_remaining numeric;
    v_take numeric;
    v_movement_count integer := 0;

    v_today date :=
        (now() AT TIME ZONE 'Asia/Bangkok')::date;

BEGIN

    -- 1. Authentication
    v_user_id := (SELECT auth.uid());

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF p_idempotency_key IS NULL THEN
        RAISE EXCEPTION 'Request ID is required.';
    END IF;

    IF p_qty_base IS NULL OR p_qty_base <= 0 THEN
        RAISE EXCEPTION 'Issue quantity must be positive.';
    END IF;

    IF p_movement_type NOT IN (
        'PRODUCTION_OUT',
        'WASTE_OUT'
    ) THEN
        RAISE EXCEPTION 'Invalid issue movement type.';
    END IF;

    IF p_reason IS NULL
       OR length(trim(p_reason)) = 0
       OR length(p_reason) > 500
    THEN
        RAISE EXCEPTION 'A valid reason is required.';
    END IF;


    -- 2. Find warehouse
    SELECT w.organization_id
    INTO v_org_id
    FROM public.warehouses w
    WHERE w.id = p_warehouse_id
      AND w.is_active = true;

    IF v_org_id IS NULL THEN
        RAISE EXCEPTION 'Warehouse not found or inactive.';
    END IF;


    -- 3. Role permission
    IF NOT (
        SELECT private.has_org_role(
            v_org_id,
            ARRAY['owner', 'manager', 'kitchen']::text[]
        )
    ) THEN
        RAISE EXCEPTION
            'You do not have permission to issue stock.';
    END IF;


    -- 4. Validate ingredient
    IF NOT EXISTS (
        SELECT 1
        FROM public.ingredients i
        WHERE i.id = p_ingredient_id
          AND i.organization_id = v_org_id
    ) THEN
        RAISE EXCEPTION 'Ingredient not found.';
    END IF;


    -- 5. Serialize identical retry requests
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
            v_org_id::text || ':' || p_idempotency_key::text,
            0::bigint
        )
    );


    -- 6. Return existing request on retry
    SELECT
        id,
        requested_qty_base,
        movement_type,
        reason
    INTO
        v_existing_id,
        v_existing_qty,
        v_existing_type,
        v_existing_reason
    FROM public.stock_issue_requests
    WHERE organization_id = v_org_id
      AND idempotency_key = p_idempotency_key;

    IF v_existing_id IS NOT NULL THEN

        IF v_existing_qty <> p_qty_base
           OR v_existing_type <> p_movement_type
           OR v_existing_reason <> trim(p_reason)
           OR NOT EXISTS (
               SELECT 1
               FROM public.stock_issue_requests r
               WHERE r.id = v_existing_id
                 AND r.warehouse_id = p_warehouse_id
                 AND r.ingredient_id = p_ingredient_id
           )
        THEN
            RAISE EXCEPTION
                'Request ID has already been used with different data.';
        END IF;

        RETURN jsonb_build_object(
            'issue_id', v_existing_id,
            'duplicate', true
        );

    END IF;


    -- 7. Lock the aggregate balance row
    SELECT b.on_hand_qty_base
    INTO v_balance
    FROM public.inventory_balances b
    WHERE b.organization_id = v_org_id
      AND b.warehouse_id = p_warehouse_id
      AND b.ingredient_id = p_ingredient_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'No inventory balance exists for this ingredient.';
    END IF;

    IF v_balance < p_qty_base THEN
        RAISE EXCEPTION
            'Insufficient stock. Available: %, Requested: %.',
            v_balance,
            p_qty_base;
    END IF;


    -- 8. Check ledger / lot consistency
    SELECT COALESCE(SUM(l.remaining_qty_base), 0)
    INTO v_lot_total
    FROM public.inventory_lots l
    WHERE l.organization_id = v_org_id
      AND l.warehouse_id = p_warehouse_id
      AND l.ingredient_id = p_ingredient_id;

    IF v_lot_total <> v_balance THEN
        RAISE EXCEPTION
            'Inventory mismatch. Lot total: %, Balance: %.',
            v_lot_total,
            v_balance;
    END IF;


    -- 9. Create issue request
    INSERT INTO public.stock_issue_requests (
        organization_id,
        warehouse_id,
        ingredient_id,
        movement_type,
        requested_qty_base,
        reason,
        idempotency_key,
        created_by
    )
    VALUES (
        v_org_id,
        p_warehouse_id,
        p_ingredient_id,
        p_movement_type,
        p_qty_base,
        trim(p_reason),
        p_idempotency_key,
        v_user_id
    )
    RETURNING id INTO v_issue_id;


    -- 10. Allocate lots by FEFO
    v_remaining := p_qty_base;

    FOR v_lot IN
        SELECT
            l.id,
            l.remaining_qty_base,
            l.expiry_date,
            l.received_at,
            l.unit_cost_base
        FROM public.inventory_lots l
        WHERE l.organization_id = v_org_id
          AND l.warehouse_id = p_warehouse_id
          AND l.ingredient_id = p_ingredient_id
          AND l.remaining_qty_base > 0
          AND (
              p_movement_type = 'WASTE_OUT'
              OR l.expiry_date >= v_today
          )
        ORDER BY
            l.expiry_date ASC,
            l.received_at ASC,
            l.id ASC
        FOR UPDATE
    LOOP

        EXIT WHEN v_remaining <= 0;

        v_take := LEAST(
            v_remaining,
            v_lot.remaining_qty_base
        );

        -- Reduce lot quantity
        UPDATE public.inventory_lots
        SET remaining_qty_base =
            remaining_qty_base - v_take
        WHERE id = v_lot.id;

        -- Append immutable ledger entry
        INSERT INTO public.stock_movements (
            organization_id,
            warehouse_id,
            ingredient_id,
            lot_id,
            movement_type,
            qty_delta_base,
            unit_cost_base,
            reference_type,
            reference_id,
            notes,
            created_by
        )
        VALUES (
            v_org_id,
            p_warehouse_id,
            p_ingredient_id,
            v_lot.id,
            p_movement_type,
            -v_take,
            v_lot.unit_cost_base,
            'STOCK_ISSUE',
            v_issue_id,
            trim(p_reason),
            v_user_id
        );

        v_remaining := v_remaining - v_take;
        v_movement_count := v_movement_count + 1;

    END LOOP;


    -- 11. Reject if eligible lots were insufficient
    IF v_remaining > 0 THEN
        RAISE EXCEPTION
            'Insufficient eligible lots. Remaining requested quantity: %.',
            v_remaining;
    END IF;


    -- 12. Update inventory balance
    UPDATE public.inventory_balances
    SET
        on_hand_qty_base = on_hand_qty_base - p_qty_base,
        updated_at = now()
    WHERE organization_id = v_org_id
      AND warehouse_id = p_warehouse_id
      AND ingredient_id = p_ingredient_id
      AND on_hand_qty_base >= p_qty_base;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Inventory balance update failed.';
    END IF;


    -- 13. Return result
    RETURN jsonb_build_object(
        'issue_id', v_issue_id,
        'ingredient_id', p_ingredient_id,
        'requested_qty_base', p_qty_base,
        'movement_count', v_movement_count,
        'movement_type', p_movement_type,
        'duplicate', false
    );

END;
$$;


-- 4. Function access
REVOKE ALL ON FUNCTION public.issue_stock(
    uuid, uuid, numeric, text, text, uuid
)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.issue_stock(
    uuid, uuid, numeric, text, text, uuid
)
TO authenticated;


-- 5. Realtime publication
DO $$
DECLARE
    v_table text;
BEGIN
    FOREACH v_table IN ARRAY ARRAY[
        'stock_issue_requests',
        'stock_movements'
    ]
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = v_table
        ) THEN
            ALTER PUBLICATION supabase_realtime
            ADD TABLE public.stock_issue_requests;
        END IF;
    END LOOP;
END $$;

COMMIT;