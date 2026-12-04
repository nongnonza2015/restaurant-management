-- =====================================================
-- 009 STOCK RECEIVING & LOT MANAGEMENT
-- =====================================================

BEGIN;

-- -----------------------------------------------------
-- 1. STOCK RECEIPTS
-- One document can contain multiple ingredient lots.
-- -----------------------------------------------------

CREATE TABLE public.stock_receipts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    organization_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    supplier_id uuid,

    receipt_number text NOT NULL,
    idempotency_key uuid NOT NULL,

    supplier_invoice_no text,
    received_at timestamptz NOT NULL DEFAULT now(),
    received_by uuid NOT NULL REFERENCES auth.users(id),

    notes text,
    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT stock_receipts_org_id_unique
        UNIQUE (organization_id, id),

    CONSTRAINT stock_receipts_number_unique
        UNIQUE (organization_id, receipt_number),

    CONSTRAINT stock_receipts_request_unique
        UNIQUE (organization_id, idempotency_key),

    CONSTRAINT stock_receipts_warehouse_fk
        FOREIGN KEY (organization_id, warehouse_id)
        REFERENCES public.warehouses(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT stock_receipts_supplier_fk
        FOREIGN KEY (organization_id, supplier_id)
        REFERENCES public.suppliers(organization_id, id)
        ON DELETE RESTRICT
);


-- -----------------------------------------------------
-- 2. INVENTORY LOTS
-- Each receipt item creates a separate lot.
-- -----------------------------------------------------

CREATE TABLE public.inventory_lots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    organization_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    ingredient_id uuid NOT NULL,
    receipt_id uuid NOT NULL,
    supplier_id uuid,

    lot_code text NOT NULL,

    manufacture_date date,
    expiry_date date NOT NULL,

    received_at timestamptz NOT NULL DEFAULT now(),

    received_qty_base numeric(14,3) NOT NULL
        CHECK (received_qty_base > 0),

    remaining_qty_base numeric(14,3) NOT NULL
        CHECK (remaining_qty_base >= 0),

    unit_cost_base numeric(18,8) NOT NULL
        CHECK (unit_cost_base >= 0),

    created_by uuid NOT NULL REFERENCES auth.users(id),

    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT inventory_lots_org_id_unique
        UNIQUE (organization_id, id),

    CONSTRAINT inventory_lots_warehouse_fk
        FOREIGN KEY (organization_id, warehouse_id)
        REFERENCES public.warehouses(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT inventory_lots_ingredient_fk
        FOREIGN KEY (organization_id, ingredient_id)
        REFERENCES public.ingredients(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT inventory_lots_receipt_fk
        FOREIGN KEY (organization_id, receipt_id)
        REFERENCES public.stock_receipts(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT inventory_lots_supplier_fk
        FOREIGN KEY (organization_id, supplier_id)
        REFERENCES public.suppliers(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT inventory_lots_qty_check
        CHECK (remaining_qty_base <= received_qty_base),

    CONSTRAINT inventory_lots_code_check
        CHECK (length(trim(lot_code)) > 0),

    CONSTRAINT inventory_lots_manufacture_check
        CHECK (
            manufacture_date IS NULL
            OR manufacture_date <= expiry_date
        )
);


-- -----------------------------------------------------
-- 3. STOCK RECEIPT ITEMS
-- Purchase quantity and its base-unit conversion.
-- -----------------------------------------------------

CREATE TABLE public.stock_receipt_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    organization_id uuid NOT NULL,
    receipt_id uuid NOT NULL,
    lot_id uuid NOT NULL,
    ingredient_id uuid NOT NULL,

    purchase_unit_code text NOT NULL
        REFERENCES public.units(code),

    purchase_qty numeric(14,3) NOT NULL
        CHECK (purchase_qty > 0),

    conversion_factor numeric(14,6) NOT NULL
        CHECK (conversion_factor > 0),

    base_qty numeric(14,3) NOT NULL
        CHECK (base_qty > 0),

    total_cost numeric(14,2) NOT NULL
        CHECK (total_cost >= 0),

    unit_cost_base numeric(18,8) NOT NULL
        CHECK (unit_cost_base >= 0),

    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT stock_receipt_items_org_receipt_fk
        FOREIGN KEY (organization_id, receipt_id)
        REFERENCES public.stock_receipts(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT stock_receipt_items_lot_fk
        FOREIGN KEY (organization_id, lot_id)
        REFERENCES public.inventory_lots(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT stock_receipt_items_ingredient_fk
        FOREIGN KEY (organization_id, ingredient_id)
        REFERENCES public.ingredients(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT stock_receipt_items_lot_unique
        UNIQUE (receipt_id, lot_id)
);


-- -----------------------------------------------------
-- 4. STOCK MOVEMENTS
-- Positive delta = stock increases.
-- Negative delta = stock decreases.
-- -----------------------------------------------------

CREATE TABLE public.stock_movements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    organization_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    ingredient_id uuid NOT NULL,
    lot_id uuid NOT NULL,

    movement_type text NOT NULL
        CHECK (
            movement_type IN (
                'PURCHASE_IN',
                'PRODUCTION_OUT',
                'WASTE_OUT',
                'ADJUSTMENT_IN',
                'ADJUSTMENT_OUT',
                'RETURN_IN',
                'TRANSFER_IN',
                'TRANSFER_OUT'
            )
        ),

    qty_delta_base numeric(14,3) NOT NULL
        CHECK (qty_delta_base <> 0),

    unit_cost_base numeric(18,8) NOT NULL
        CHECK (unit_cost_base >= 0),

    reference_type text NOT NULL,
    reference_id uuid NOT NULL,

    notes text,

    created_by uuid NOT NULL REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT stock_movements_warehouse_fk
        FOREIGN KEY (organization_id, warehouse_id)
        REFERENCES public.warehouses(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT stock_movements_ingredient_fk
        FOREIGN KEY (organization_id, ingredient_id)
        REFERENCES public.ingredients(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT stock_movements_lot_fk
        FOREIGN KEY (organization_id, lot_id)
        REFERENCES public.inventory_lots(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT stock_movements_direction_check
        CHECK (
            (
                movement_type IN (
                    'PURCHASE_IN',
                    'ADJUSTMENT_IN',
                    'RETURN_IN',
                    'TRANSFER_IN'
                )
                AND qty_delta_base > 0
            )
            OR
            (
                movement_type IN (
                    'PRODUCTION_OUT',
                    'WASTE_OUT',
                    'ADJUSTMENT_OUT',
                    'TRANSFER_OUT'
                )
                AND qty_delta_base < 0
            )
        )
);


-- -----------------------------------------------------
-- 5. INVENTORY BALANCES
-- One aggregate balance per warehouse + ingredient.
-- -----------------------------------------------------

CREATE TABLE public.inventory_balances (
    organization_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    ingredient_id uuid NOT NULL,

    on_hand_qty_base numeric(14,3) NOT NULL DEFAULT 0
        CHECK (on_hand_qty_base >= 0),

    updated_at timestamptz NOT NULL DEFAULT now(),

    PRIMARY KEY (
        organization_id,
        warehouse_id,
        ingredient_id
    ),

    CONSTRAINT inventory_balances_warehouse_fk
        FOREIGN KEY (organization_id, warehouse_id)
        REFERENCES public.warehouses(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT inventory_balances_ingredient_fk
        FOREIGN KEY (organization_id, ingredient_id)
        REFERENCES public.ingredients(organization_id, id)
        ON DELETE RESTRICT
);


-- -----------------------------------------------------
-- 6. INDEXES
-- -----------------------------------------------------

CREATE INDEX inventory_lots_fefo_idx
ON public.inventory_lots (
    organization_id,
    warehouse_id,
    ingredient_id,
    expiry_date
)
WHERE remaining_qty_base > 0;

CREATE INDEX inventory_lots_recent_idx
ON public.inventory_lots (
    organization_id,
    received_at DESC
);

CREATE INDEX stock_receipts_recent_idx
ON public.stock_receipts (
    organization_id,
    received_at DESC
);

CREATE INDEX stock_receipt_items_receipt_idx
ON public.stock_receipt_items(receipt_id);

CREATE INDEX stock_movements_ingredient_idx
ON public.stock_movements (
    organization_id,
    ingredient_id,
    created_at DESC
);


-- -----------------------------------------------------
-- 7. PREVENT EDITING MOVEMENT HISTORY
-- Corrections must use compensating movements.
-- -----------------------------------------------------

CREATE OR REPLACE FUNCTION private.prevent_stock_movement_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    RAISE EXCEPTION
        'Stock movement history cannot be modified or deleted.';
END;
$$;

CREATE TRIGGER trg_stock_movements_immutable
BEFORE UPDATE OR DELETE
ON public.stock_movements
FOR EACH ROW
EXECUTE FUNCTION private.prevent_stock_movement_mutation();


-- -----------------------------------------------------
-- 8. ENABLE RLS
-- -----------------------------------------------------

ALTER TABLE public.stock_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_receipt_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_balances ENABLE ROW LEVEL SECURITY;


-- -----------------------------------------------------
-- 9. SELECT POLICIES
-- Members can only read their own organization.
-- Writes are restricted to the database function.
-- -----------------------------------------------------

CREATE POLICY "receipts_select_members"
ON public.stock_receipts
FOR SELECT TO authenticated
USING (
    (SELECT private.is_org_member(organization_id))
);

CREATE POLICY "receipt_items_select_members"
ON public.stock_receipt_items
FOR SELECT TO authenticated
USING (
    (SELECT private.is_org_member(organization_id))
);

CREATE POLICY "inventory_lots_select_members"
ON public.inventory_lots
FOR SELECT TO authenticated
USING (
    (SELECT private.is_org_member(organization_id))
);

CREATE POLICY "stock_movements_select_members"
ON public.stock_movements
FOR SELECT TO authenticated
USING (
    (SELECT private.is_org_member(organization_id))
);

CREATE POLICY "inventory_balances_select_members"
ON public.inventory_balances
FOR SELECT TO authenticated
USING (
    (SELECT private.is_org_member(organization_id))
);


-- -----------------------------------------------------
-- 10. EXPLICIT TABLE PERMISSIONS
-- Browser can SELECT, but cannot write directly.
-- -----------------------------------------------------

REVOKE ALL ON TABLE
    public.stock_receipts,
    public.stock_receipt_items,
    public.inventory_lots,
    public.stock_movements,
    public.inventory_balances
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE
    public.stock_receipts,
    public.stock_receipt_items,
    public.inventory_lots,
    public.stock_movements,
    public.inventory_balances
TO authenticated;


-- -----------------------------------------------------
-- 11. RECEIVE STOCK DATABASE FUNCTION
-- Atomic operation: receipt + lots + movements
-- + balances. All changes succeed or all roll back.
-- -----------------------------------------------------

CREATE OR REPLACE FUNCTION public.receive_stock(
    p_warehouse_id uuid,
    p_supplier_id uuid,
    p_supplier_invoice_no text,
    p_notes text,
    p_idempotency_key uuid,
    p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid;
    v_org_id uuid;

    v_receipt_id uuid;
    v_receipt_number text;

    v_existing_id uuid;
    v_existing_number text;
    v_existing_count integer;

    v_item jsonb;

    v_ingredient_id uuid;
    v_base_unit text;
    v_base_dimension text;
    v_purchase_dimension text;

    v_purchase_unit text;
    v_purchase_qty numeric(14,3);
    v_conversion_factor numeric(14,6);
    v_base_qty numeric(14,3);

    v_total_cost numeric(14,2);
    v_unit_cost_base numeric(18,8);

    v_lot_code text;
    v_manufacture_date date;
    v_expiry_date date;

    v_lot_id uuid;
    v_item_count integer := 0;
    v_received_at timestamptz := now();

BEGIN

    -- 1. Authenticate
    v_user_id := (SELECT auth.uid());

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF p_idempotency_key IS NULL THEN
        RAISE EXCEPTION 'Request ID is required.';
    END IF;

    -- 2. Find warehouse and organization
    SELECT w.organization_id
    INTO v_org_id
    FROM public.warehouses w
    WHERE w.id = p_warehouse_id
      AND w.is_active = true;

    IF v_org_id IS NULL THEN
        RAISE EXCEPTION 'Warehouse not found or inactive.';
    END IF;

    -- 3. Verify authorization
    IF NOT (
        SELECT private.has_org_role(
            v_org_id,
            ARRAY['owner', 'manager', 'purchasing']::text[]
        )
    ) THEN
        RAISE EXCEPTION
            'You do not have permission to receive stock.';
    END IF;

    -- 4. Check supplier belongs to same organization
    IF p_supplier_id IS NOT NULL
       AND NOT EXISTS (
           SELECT 1
           FROM public.suppliers s
           WHERE s.id = p_supplier_id
             AND s.organization_id = v_org_id
             AND s.is_active = true
       )
    THEN
        RAISE EXCEPTION 'Supplier not found or inactive.';
    END IF;

    -- 5. Validate item list
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
        RAISE EXCEPTION 'Items must be a JSON array.';
    END IF;

    IF jsonb_array_length(p_items) < 1
       OR jsonb_array_length(p_items) > 30
    THEN
        RAISE EXCEPTION
            'A receipt must contain between 1 and 30 items.';
    END IF;

    -- 6. Idempotency: prevent duplicate receipt on retry
    SELECT r.id, r.receipt_number
    INTO v_existing_id, v_existing_number
    FROM public.stock_receipts r
    WHERE r.organization_id = v_org_id
      AND r.idempotency_key = p_idempotency_key;

    IF v_existing_id IS NOT NULL THEN

        SELECT COUNT(*)::integer
        INTO v_existing_count
        FROM public.stock_receipt_items i
        WHERE i.receipt_id = v_existing_id;

        RETURN jsonb_build_object(
            'receipt_id', v_existing_id,
            'receipt_number', v_existing_number,
            'items_count', v_existing_count,
            'duplicate', true
        );
    END IF;

    -- 7. Create receipt header
    v_receipt_number :=
        'RCV-' ||
        to_char(v_received_at AT TIME ZONE 'Asia/Bangkok',
                'YYYYMMDD-HH24MISS') ||
        '-' ||
        upper(substr(
            replace(gen_random_uuid()::text, '-', ''),
            1,
            6
        ));

    INSERT INTO public.stock_receipts (
        organization_id,
        warehouse_id,
        supplier_id,
        receipt_number,
        idempotency_key,
        supplier_invoice_no,
        received_at,
        received_by,
        notes
    )
    VALUES (
        v_org_id,
        p_warehouse_id,
        p_supplier_id,
        v_receipt_number,
        p_idempotency_key,
        NULLIF(trim(p_supplier_invoice_no), ''),
        v_received_at,
        v_user_id,
        NULLIF(trim(p_notes), '')
    )
    RETURNING id INTO v_receipt_id;


    -- 8. Process every receipt item
    FOR v_item IN
        SELECT value
        FROM jsonb_array_elements(p_items)
    LOOP

        v_ingredient_id :=
            NULLIF(v_item->>'ingredient_id', '')::uuid;

        v_purchase_unit :=
            NULLIF(trim(v_item->>'purchase_unit_code'), '');

        v_purchase_qty :=
            NULLIF(v_item->>'purchase_qty', '')::numeric;

        v_total_cost :=
            NULLIF(v_item->>'total_cost', '')::numeric;

        v_lot_code :=
            NULLIF(trim(v_item->>'lot_code'), '');

        v_manufacture_date :=
            NULLIF(v_item->>'manufacture_date', '')::date;

        v_expiry_date :=
            NULLIF(v_item->>'expiry_date', '')::date;


        IF v_ingredient_id IS NULL
           OR v_purchase_unit IS NULL
           OR v_purchase_qty IS NULL
           OR v_total_cost IS NULL
           OR v_lot_code IS NULL
           OR v_expiry_date IS NULL
        THEN
            RAISE EXCEPTION
                'Every item needs ingredient, unit, quantity, cost, lot code and expiry date.';
        END IF;

        IF v_purchase_qty <= 0 OR v_total_cost < 0 THEN
            RAISE EXCEPTION
                'Purchase quantity must be positive and total cost cannot be negative.';
        END IF;

        -- 9. Verify ingredient belongs to organization
        SELECT i.base_unit_code
        INTO v_base_unit
        FROM public.ingredients i
        WHERE i.id = v_ingredient_id
          AND i.organization_id = v_org_id
          AND i.is_active = true;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Ingredient not found or inactive.';
        END IF;

        -- 10. Verify unit dimensions
        SELECT u.dimension
        INTO v_base_dimension
        FROM public.units u
        WHERE u.code = v_base_unit;

        SELECT u.dimension
        INTO v_purchase_dimension
        FROM public.units u
        WHERE u.code = v_purchase_unit;

        IF v_purchase_dimension IS NULL
           OR v_base_dimension <> v_purchase_dimension
        THEN
            RAISE EXCEPTION
                'Purchase unit is incompatible with ingredient base unit.';
        END IF;

        -- 11. Resolve conversion factor
        IF v_purchase_unit = v_base_unit THEN
            v_conversion_factor := 1;
        ELSE
            SELECT c.factor_to_base
            INTO v_conversion_factor
            FROM public.ingredient_unit_conversions c
            WHERE c.organization_id = v_org_id
              AND c.ingredient_id = v_ingredient_id
              AND c.unit_code = v_purchase_unit;

            IF NOT FOUND THEN
                RAISE EXCEPTION
                    'Unit conversion is not configured for ingredient %. ',
                    v_ingredient_id;
            END IF;
        END IF;

        -- 12. Calculate base quantity and unit cost
        v_base_qty :=
            round(v_purchase_qty * v_conversion_factor, 3);

        IF v_base_qty <= 0 THEN
            RAISE EXCEPTION 'Converted quantity must be positive.';
        END IF;

        v_unit_cost_base :=
            round(v_total_cost / v_base_qty, 8);

        -- 13. Validate expiry and manufacture dates
        IF v_expiry_date <
           (v_received_at AT TIME ZONE 'Asia/Bangkok')::date
        THEN
            RAISE EXCEPTION
                'Expired inventory cannot be received.';
        END IF;

        IF v_manufacture_date IS NOT NULL
           AND (
               v_manufacture_date >
               (v_received_at AT TIME ZONE 'Asia/Bangkok')::date
               OR v_manufacture_date > v_expiry_date
           )
        THEN
            RAISE EXCEPTION 'Manufacture date is invalid.';
        END IF;

        -- 14. Create inventory lot
        INSERT INTO public.inventory_lots (
            organization_id,
            warehouse_id,
            ingredient_id,
            receipt_id,
            supplier_id,
            lot_code,
            manufacture_date,
            expiry_date,
            received_at,
            received_qty_base,
            remaining_qty_base,
            unit_cost_base,
            created_by
        )
        VALUES (
            v_org_id,
            p_warehouse_id,
            v_ingredient_id,
            v_receipt_id,
            p_supplier_id,
            v_lot_code,
            v_manufacture_date,
            v_expiry_date,
            v_received_at,
            v_base_qty,
            v_base_qty,
            v_unit_cost_base,
            v_user_id
        )
        RETURNING id INTO v_lot_id;

        -- 15. Save receipt line
        INSERT INTO public.stock_receipt_items (
            organization_id,
            receipt_id,
            lot_id,
            ingredient_id,
            purchase_unit_code,
            purchase_qty,
            conversion_factor,
            base_qty,
            total_cost,
            unit_cost_base
        )
        VALUES (
            v_org_id,
            v_receipt_id,
            v_lot_id,
            v_ingredient_id,
            v_purchase_unit,
            v_purchase_qty,
            v_conversion_factor,
            v_base_qty,
            v_total_cost,
            v_unit_cost_base
        );

        -- 16. Record immutable stock movement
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
            v_ingredient_id,
            v_lot_id,
            'PURCHASE_IN',
            v_base_qty,
            v_unit_cost_base,
            'STOCK_RECEIPT',
            v_receipt_id,
            'รับวัตถุดิบเข้าคลัง',
            v_user_id
        );

        -- 17. Update aggregate inventory balance
        INSERT INTO public.inventory_balances (
            organization_id,
            warehouse_id,
            ingredient_id,
            on_hand_qty_base,
            updated_at
        )
        VALUES (
            v_org_id,
            p_warehouse_id,
            v_ingredient_id,
            v_base_qty,
            now()
        )
        ON CONFLICT (
            organization_id,
            warehouse_id,
            ingredient_id
        )
        DO UPDATE SET
            on_hand_qty_base =
                public.inventory_balances.on_hand_qty_base
                + EXCLUDED.on_hand_qty_base,
            updated_at = now();

        v_item_count := v_item_count + 1;

    END LOOP;

    -- 18. Return receipt summary
    RETURN jsonb_build_object(
        'receipt_id', v_receipt_id,
        'receipt_number', v_receipt_number,
        'items_count', v_item_count,
        'duplicate', false
    );

END;
$$;


-- -----------------------------------------------------
-- 12. RESTRICT FUNCTION EXECUTION
-- -----------------------------------------------------

REVOKE ALL ON FUNCTION public.receive_stock(
    uuid,
    uuid,
    text,
    text,
    uuid,
    jsonb
)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.receive_stock(
    uuid,
    uuid,
    text,
    text,
    uuid,
    jsonb
)
TO authenticated;


-- -----------------------------------------------------
-- 13. ENABLE REALTIME
-- -----------------------------------------------------

DO $$
DECLARE
    v_table text;
BEGIN

    IF EXISTS (
        SELECT 1
        FROM pg_publication
        WHERE pubname = 'supabase_realtime'
    ) THEN

        FOREACH v_table IN ARRAY ARRAY[
            'stock_receipts',
            'inventory_lots',
            'inventory_balances'
        ]
        LOOP

            IF NOT EXISTS (
                SELECT 1
                FROM pg_publication_tables
                WHERE pubname = 'supabase_realtime'
                  AND schemaname = 'public'
                  AND tablename = v_table
            ) THEN

                EXECUTE format(
                    'ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',
                    v_table
                );

            END IF;

        END LOOP;

    END IF;

END $$;


COMMIT;

-- =====================================================
-- FINISHED
-- =====================================================
