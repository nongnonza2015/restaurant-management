
-- =====================================================
-- 019 PURCHASE ORDER FOUNDATION
-- =====================================================

BEGIN;

-- -----------------------------------------------------
-- 1. PURCHASE ORDER HEADER
-- -----------------------------------------------------

CREATE TABLE public.purchase_orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    organization_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    supplier_id uuid NOT NULL,

    po_number text NOT NULL,

    status text NOT NULL DEFAULT 'draft'
        CHECK (
            status IN (
                'draft',
                'submitted',
                'approved',
                'partially_received',
                'received',
                'cancelled'
            )
        ),

    expected_delivery_date date,
    notes text,

    created_by uuid NOT NULL
        REFERENCES auth.users(id),

    submitted_by uuid
        REFERENCES auth.users(id),

    submitted_at timestamptz,

    approved_by uuid
        REFERENCES auth.users(id),

    approved_at timestamptz,

    cancelled_by uuid
        REFERENCES auth.users(id),

    cancelled_at timestamptz,

    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT purchase_orders_org_id_unique
        UNIQUE (organization_id, id),

    CONSTRAINT purchase_orders_number_unique
        UNIQUE (organization_id, po_number),

    CONSTRAINT purchase_orders_warehouse_fk
        FOREIGN KEY (organization_id, warehouse_id)
        REFERENCES public.warehouses(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT purchase_orders_supplier_fk
        FOREIGN KEY (organization_id, supplier_id)
        REFERENCES public.suppliers(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT purchase_orders_number_check
        CHECK (length(trim(po_number)) > 0)
);


-- -----------------------------------------------------
-- 2. PURCHASE ORDER ITEMS
-- -----------------------------------------------------

CREATE TABLE public.purchase_order_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    organization_id uuid NOT NULL,
    purchase_order_id uuid NOT NULL,
    ingredient_id uuid NOT NULL,

    purchase_unit_code text NOT NULL
        REFERENCES public.units(code),

    ordered_qty numeric(14,3) NOT NULL
        CHECK (ordered_qty > 0),

    conversion_factor numeric(14,6) NOT NULL
        CHECK (conversion_factor > 0),

    ordered_qty_base numeric(14,3) NOT NULL
        CHECK (ordered_qty_base > 0),

    received_qty_base numeric(14,3) NOT NULL DEFAULT 0
        CHECK (received_qty_base >= 0),

    unit_price numeric(14,4) NOT NULL
        CHECK (unit_price >= 0),

    line_total numeric(16,2)
        GENERATED ALWAYS AS (
            round(ordered_qty * unit_price, 2)
        ) STORED,

    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT purchase_order_items_org_id_unique
        UNIQUE (organization_id, id),

    CONSTRAINT purchase_order_items_order_fk
        FOREIGN KEY (organization_id, purchase_order_id)
        REFERENCES public.purchase_orders(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT purchase_order_items_ingredient_fk
        FOREIGN KEY (organization_id, ingredient_id)
        REFERENCES public.ingredients(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT purchase_order_items_received_check
        CHECK (received_qty_base <= ordered_qty_base)
);


-- -----------------------------------------------------
-- 3. LINK STOCK RECEIVING TO PURCHASE ORDER ITEMS
-- Existing receipt records remain unchanged.
-- -----------------------------------------------------

ALTER TABLE public.stock_receipt_items
ADD COLUMN purchase_order_item_id uuid;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'stock_receipt_items_po_item_fk'
          AND conrelid =
              'public.stock_receipt_items'::regclass
    ) THEN

        ALTER TABLE public.stock_receipt_items
        ADD CONSTRAINT stock_receipt_items_po_item_fk
        FOREIGN KEY (
            organization_id,
            purchase_order_item_id
        )
        REFERENCES public.purchase_order_items(
            organization_id,
            id
        )
        ON DELETE RESTRICT;

    END IF;
END $$;


-- -----------------------------------------------------
-- 4. INDEXES
-- -----------------------------------------------------

CREATE INDEX purchase_orders_status_idx
ON public.purchase_orders (
    organization_id,
    status,
    created_at DESC
);

CREATE INDEX purchase_orders_supplier_idx
ON public.purchase_orders (
    organization_id,
    supplier_id,
    created_at DESC
);

CREATE INDEX purchase_order_items_order_idx
ON public.purchase_order_items (
    purchase_order_id
);

CREATE INDEX purchase_order_items_ingredient_idx
ON public.purchase_order_items (
    organization_id,
    ingredient_id
);


-- -----------------------------------------------------
-- 5. ROW LEVEL SECURITY
-- -----------------------------------------------------

ALTER TABLE public.purchase_orders
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.purchase_order_items
ENABLE ROW LEVEL SECURITY;


CREATE POLICY "purchase_orders_select_members"
ON public.purchase_orders
FOR SELECT TO authenticated
USING (
    (SELECT private.is_org_member(organization_id))
);


CREATE POLICY "purchase_order_items_select_members"
ON public.purchase_order_items
FOR SELECT TO authenticated
USING (
    (SELECT private.is_org_member(organization_id))
);


REVOKE ALL ON TABLE
    public.purchase_orders,
    public.purchase_order_items
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE
    public.purchase_orders,
    public.purchase_order_items
TO authenticated;


-- -----------------------------------------------------
-- 6. CREATE PURCHASE ORDER FUNCTION
-- Creates one draft PO with multiple items.
-- -----------------------------------------------------

CREATE OR REPLACE FUNCTION public.create_purchase_order(
    p_warehouse_id uuid,
    p_supplier_id uuid,
    p_expected_delivery_date date,
    p_notes text,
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

    v_po_id uuid;
    v_po_number text;

    v_item jsonb;
    v_item_count integer := 0;

    v_ingredient_id uuid;
    v_base_unit text;

    v_purchase_unit text;
    v_purchase_qty numeric(14,3);
    v_unit_price numeric(14,4);

    v_base_dimension text;
    v_purchase_dimension text;
    v_factor numeric(14,6);
    v_base_qty numeric(14,3);

BEGIN

    -- 1. Authentication
    v_user_id := (SELECT auth.uid());

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;


    -- 2. Find organization from warehouse
    SELECT w.organization_id
    INTO v_org_id
    FROM public.warehouses w
    WHERE w.id = p_warehouse_id
      AND w.is_active = true;

    IF v_org_id IS NULL THEN
        RAISE EXCEPTION 'Warehouse not found or inactive.';
    END IF;


    -- 3. Permission
    IF NOT (
        SELECT private.has_org_role(
            v_org_id,
            ARRAY['owner', 'manager', 'purchasing']::text[]
        )
    ) THEN
        RAISE EXCEPTION
            'You do not have permission to create purchase orders.';
    END IF;


    -- 4. Supplier validation
    IF NOT EXISTS (
        SELECT 1
        FROM public.suppliers s
        WHERE s.id = p_supplier_id
          AND s.organization_id = v_org_id
          AND s.is_active = true
    ) THEN
        RAISE EXCEPTION 'Supplier not found or inactive.';
    END IF;


    -- 5. Validate items
    IF p_items IS NULL
       OR jsonb_typeof(p_items) <> 'array'
    THEN
        RAISE EXCEPTION 'Items must be a JSON array.';
    END IF;

    IF jsonb_array_length(p_items) < 1
       OR jsonb_array_length(p_items) > 30
    THEN
        RAISE EXCEPTION
            'A purchase order must contain 1 to 30 items.';
    END IF;


    -- 6. Generate PO number
    v_po_number :=
        'PO-' ||
        to_char(
            now() AT TIME ZONE 'Asia/Bangkok',
            'YYYYMMDD'
        ) ||
        '-' ||
        upper(
            substr(
                replace(gen_random_uuid()::text, '-', ''),
                1,
                6
            )
        );


    -- 7. Create header
    INSERT INTO public.purchase_orders (
        organization_id,
        warehouse_id,
        supplier_id,
        po_number,
        status,
        expected_delivery_date,
        notes,
        created_by
    )
    VALUES (
        v_org_id,
        p_warehouse_id,
        p_supplier_id,
        v_po_number,
        'draft',
        p_expected_delivery_date,
        NULLIF(trim(p_notes), ''),
        v_user_id
    )
    RETURNING id INTO v_po_id;


    -- 8. Process items
    FOR v_item IN
        SELECT value
        FROM jsonb_array_elements(p_items)
    LOOP

        v_ingredient_id :=
            NULLIF(v_item->>'ingredient_id', '')::uuid;

        v_purchase_unit :=
            NULLIF(
                trim(v_item->>'purchase_unit_code'),
                ''
            );

        v_purchase_qty :=
            NULLIF(v_item->>'ordered_qty', '')::numeric;

        v_unit_price :=
            NULLIF(v_item->>'unit_price', '')::numeric;


        IF v_ingredient_id IS NULL
           OR v_purchase_unit IS NULL
           OR v_purchase_qty IS NULL
           OR v_unit_price IS NULL
        THEN
            RAISE EXCEPTION
                'Each item requires ingredient, purchase unit, quantity and unit price.';
        END IF;

        IF v_purchase_qty <= 0 OR v_unit_price < 0 THEN
            RAISE EXCEPTION
                'Quantity must be positive and price cannot be negative.';
        END IF;


        -- 9. Get ingredient base unit
        SELECT i.base_unit_code
        INTO v_base_unit
        FROM public.ingredients i
        WHERE i.id = v_ingredient_id
          AND i.organization_id = v_org_id
          AND i.is_active = true;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Ingredient not found or inactive.';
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
            RAISE EXCEPTION 'Incompatible purchase unit.';
        END IF;


        -- 11. Resolve conversion factor
        IF v_purchase_unit = v_base_unit THEN

            v_factor := 1;

        ELSE

            SELECT c.factor_to_base
            INTO v_factor
            FROM public.ingredient_unit_conversions c
            WHERE c.organization_id = v_org_id
              AND c.ingredient_id = v_ingredient_id
              AND c.unit_code = v_purchase_unit;

            IF NOT FOUND THEN
                RAISE EXCEPTION
                    'Conversion not configured for ingredient %. ',
                    v_ingredient_id;
            END IF;

        END IF;


        -- 12. Convert to stock base unit
        v_base_qty :=
            round(v_purchase_qty * v_factor, 3);

        IF v_base_qty <= 0 THEN
            RAISE EXCEPTION 'Base quantity must be positive.';
        END IF;


        -- 13. Save item
        INSERT INTO public.purchase_order_items (
            organization_id,
            purchase_order_id,
            ingredient_id,
            purchase_unit_code,
            ordered_qty,
            conversion_factor,
            ordered_qty_base,
            received_qty_base,
            unit_price
        )
        VALUES (
            v_org_id,
            v_po_id,
            v_ingredient_id,
            v_purchase_unit,
            v_purchase_qty,
            v_factor,
            v_base_qty,
            0,
            v_unit_price
        );

        v_item_count := v_item_count + 1;

    END LOOP;


    RETURN jsonb_build_object(
        'purchase_order_id', v_po_id,
        'po_number', v_po_number,
        'status', 'draft',
        'items_count', v_item_count
    );

END;
$$;


-- -----------------------------------------------------
-- 7. SUBMIT PURCHASE ORDER
-- Draft -> Submitted
-- -----------------------------------------------------

CREATE OR REPLACE FUNCTION public.submit_purchase_order(
    p_purchase_order_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid;
    v_org_id uuid;
    v_status text;
BEGIN

    v_user_id := (SELECT auth.uid());

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    SELECT organization_id, status
    INTO v_org_id, v_status
    FROM public.purchase_orders
    WHERE id = p_purchase_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Purchase order not found.';
    END IF;

    IF NOT (
        SELECT private.has_org_role(
            v_org_id,
            ARRAY['owner', 'manager', 'purchasing']::text[]
        )
    ) THEN
        RAISE EXCEPTION 'Permission denied.';
    END IF;

    IF v_status <> 'draft' THEN
        RAISE EXCEPTION
            'Only draft purchase orders can be submitted.';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.purchase_order_items
        WHERE purchase_order_id = p_purchase_order_id
    ) THEN
        RAISE EXCEPTION 'Cannot submit an empty purchase order.';
    END IF;

    UPDATE public.purchase_orders
    SET
        status = 'submitted',
        submitted_by = v_user_id,
        submitted_at = now(),
        updated_at = now()
    WHERE id = p_purchase_order_id;

    RETURN jsonb_build_object(
        'purchase_order_id', p_purchase_order_id,
        'status', 'submitted'
    );

END;
$$;


-- -----------------------------------------------------
-- 8. APPROVE PURCHASE ORDER
-- Submitted -> Approved
-- Only owner and manager.
-- -----------------------------------------------------

CREATE OR REPLACE FUNCTION public.approve_purchase_order(
    p_purchase_order_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid;
    v_org_id uuid;
    v_status text;
BEGIN

    v_user_id := (SELECT auth.uid());

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    SELECT organization_id, status
    INTO v_org_id, v_status
    FROM public.purchase_orders
    WHERE id = p_purchase_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Purchase order not found.';
    END IF;

    IF NOT (
        SELECT private.has_org_role(
            v_org_id,
            ARRAY['owner', 'manager']::text[]
        )
    ) THEN
        RAISE EXCEPTION
            'Only owner or manager can approve purchase orders.';
    END IF;

    IF v_status <> 'submitted' THEN
        RAISE EXCEPTION
            'Only submitted purchase orders can be approved.';
    END IF;

    UPDATE public.purchase_orders
    SET
        status = 'approved',
        approved_by = v_user_id,
        approved_at = now(),
        updated_at = now()
    WHERE id = p_purchase_order_id;

    RETURN jsonb_build_object(
        'purchase_order_id', p_purchase_order_id,
        'status', 'approved'
    );

END;
$$;


-- -----------------------------------------------------
-- 9. FUNCTION PERMISSIONS
-- -----------------------------------------------------

REVOKE ALL ON FUNCTION public.create_purchase_order(
    uuid, uuid, date, text, jsonb
)
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.submit_purchase_order(uuid)
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.approve_purchase_order(uuid)
FROM PUBLIC, anon, authenticated;


GRANT EXECUTE ON FUNCTION public.create_purchase_order(
    uuid, uuid, date, text, jsonb
)
TO authenticated;

GRANT EXECUTE ON FUNCTION public.submit_purchase_order(uuid)
TO authenticated;

GRANT EXECUTE ON FUNCTION public.approve_purchase_order(uuid)
TO authenticated;


-- -----------------------------------------------------
-- 10. REALTIME PUBLICATION
-- -----------------------------------------------------

DO $$
BEGIN

    IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'purchase_orders'
    ) THEN
        ALTER PUBLICATION supabase_realtime
        ADD TABLE public.purchase_orders;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'purchase_order_items'
    ) THEN
        ALTER PUBLICATION supabase_realtime
        ADD TABLE public.purchase_order_items;
    END IF;

END $$;


COMMIT;

-- =====================================================
-- FINISHED
-- =====================================================
