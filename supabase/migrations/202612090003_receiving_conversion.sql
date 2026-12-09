-- Reuse the inventory transaction for both standalone and PO receipts.
-- PO receipts carry forward the locked line's saved conversion factor.
BEGIN;

CREATE OR REPLACE FUNCTION private.receive_stock(
    p_warehouse_id uuid,
    p_supplier_id uuid,
    p_supplier_invoice_no text,
    p_notes text,
    p_idempotency_key uuid,
    p_items jsonb,
    p_use_po_conversion boolean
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
    IF NOT COALESCE((
        SELECT private.has_org_role(
            v_org_id,
            ARRAY['owner', 'manager', 'purchasing']::text[]
        )
    ), false) THEN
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
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'receipt:' || v_org_id::text || ':' || p_idempotency_key::text, 0
    ));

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
        IF p_use_po_conversion THEN
            v_conversion_factor := (v_item->>'po_conversion_factor')::numeric(14,6);
            IF v_conversion_factor IS NULL OR v_conversion_factor <= 0 THEN
                RAISE EXCEPTION 'Invalid purchase order conversion factor.';
            END IF;
        ELSIF v_purchase_unit = v_base_unit THEN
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

REVOKE ALL ON FUNCTION private.receive_stock(uuid, uuid, text, text, uuid, jsonb, boolean)
FROM PUBLIC, anon, authenticated;

-- Keep the public receiving contract. Only the PO function can supply a saved factor.
CREATE OR REPLACE FUNCTION public.receive_stock(
    p_warehouse_id uuid,
    p_supplier_id uuid,
    p_supplier_invoice_no text,
    p_notes text,
    p_idempotency_key uuid,
    p_items jsonb
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT private.receive_stock(
        p_warehouse_id, p_supplier_id, p_supplier_invoice_no,
        p_notes, p_idempotency_key, p_items, false
    );
$$;

CREATE OR REPLACE FUNCTION public.receive_purchase_order_stock(
    p_purchase_order_id uuid,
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
    v_warehouse_id uuid;
    v_supplier_id uuid;
    v_status text;
    v_receipt jsonb;
    v_receipt_items jsonb := '[]'::jsonb;
    v_receipt_id uuid;
    v_existing_id uuid;
    v_item jsonb;
    v_po_item_id uuid;
    v_qty numeric(14,3);
    v_lot_code text;
    v_expiry date;
    v_manufacture date;
    v_po_item record;
    v_base_qty numeric(14,3);
    v_item_count integer := 0;
    v_received_total numeric(14,3);
    v_all_received boolean;
    v_any_received boolean;
BEGIN
    v_user_id := (SELECT auth.uid());
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;
    IF p_idempotency_key IS NULL THEN
        RAISE EXCEPTION 'Request ID is required.';
    END IF;
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array'
       OR jsonb_array_length(p_items) < 1
       OR jsonb_array_length(p_items) > 30 THEN
        RAISE EXCEPTION 'Items must be an array containing 1 to 30 lines.';
    END IF;

    -- Lock the PO first to serialize all receiving attempts for this order.
    SELECT po.organization_id, po.warehouse_id, po.supplier_id, po.status
      INTO v_org_id, v_warehouse_id, v_supplier_id, v_status
    FROM public.purchase_orders po
    WHERE po.id = p_purchase_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Purchase order not found.';
    END IF;

    IF NOT COALESCE((SELECT private.has_org_role(
        v_org_id, ARRAY['owner','manager','purchasing']::text[]
    )), false) THEN
        RAISE EXCEPTION 'You do not have permission to receive this PO.';
    END IF;

    -- Idempotent retry: return the prior receipt without applying quantities twice.
    SELECT sr.id INTO v_existing_id
    FROM public.stock_receipts sr
    WHERE sr.organization_id = v_org_id
      AND sr.idempotency_key = p_idempotency_key;
    IF v_existing_id IS NOT NULL THEN
        RETURN (
            SELECT jsonb_build_object(
                'receipt_id', sr.id,
                'receipt_number', sr.receipt_number,
                'items_count', (SELECT count(*) FROM public.stock_receipt_items si
                                WHERE si.receipt_id = sr.id),
                'duplicate', true
            )
            FROM public.stock_receipts sr
            WHERE sr.id = v_existing_id
        );
    END IF;

    IF v_status NOT IN ('approved','partially_received') THEN
        RAISE EXCEPTION 'Only approved or partially received POs can receive stock.';
    END IF;

    -- Lock every PO line; this also protects received_qty_base from concurrent receiving.
    PERFORM 1
    FROM public.purchase_order_items poi
    WHERE poi.organization_id = v_org_id
      AND poi.purchase_order_id = p_purchase_order_id
    FOR UPDATE;

    -- Reject duplicate PO line IDs in one receipt.
    IF (
        SELECT count(*) <> count(DISTINCT (x->>'purchase_order_item_id'))
        FROM jsonb_array_elements(p_items) x
    ) THEN
        RAISE EXCEPTION 'Each PO line may appear only once per receipt.';
    END IF;

    -- The existing receive_stock() creates receipt lines using ingredient + lot.
    -- Require unique lot codes in this receipt so each generated line can be linked
    -- deterministically to its corresponding PO line.
    IF (
        SELECT count(*) <> count(DISTINCT lower(trim(x->>'lot_code')))
        FROM jsonb_array_elements(p_items) x
    ) THEN
        RAISE EXCEPTION 'Lot codes must be unique within one PO receipt.';
    END IF;

    -- Build and validate receipt payload from trusted PO data, not client-supplied
    -- ingredient, unit, conversion factor, or cost.
    BEGIN
        FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
        LOOP
            v_po_item_id := NULLIF(v_item->>'purchase_order_item_id','')::uuid;
            v_qty := NULLIF(v_item->>'purchase_qty','')::numeric(14,3);
            v_lot_code := NULLIF(trim(v_item->>'lot_code'),'');
            v_expiry := NULLIF(v_item->>'expiry_date','')::date;
            v_manufacture := NULLIF(v_item->>'manufacture_date','')::date;

            IF v_po_item_id IS NULL OR v_qty IS NULL OR v_qty <= 0
               OR v_lot_code IS NULL OR v_expiry IS NULL THEN
                RAISE EXCEPTION 'Each line requires PO item, positive quantity, lot and expiry.';
            END IF;

            SELECT poi.* INTO v_po_item
            FROM public.purchase_order_items poi
            WHERE poi.id = v_po_item_id
              AND poi.organization_id = v_org_id
              AND poi.purchase_order_id = p_purchase_order_id;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'PO item does not belong to this purchase order.';
            END IF;

            IF round(v_qty * v_po_item.conversion_factor, 3)
               > v_po_item.ordered_qty_base - v_po_item.received_qty_base THEN
                RAISE EXCEPTION 'Receiving quantity exceeds remaining quantity for PO item %.',
                    v_po_item_id;
            END IF;

            v_base_qty := round(v_qty * v_po_item.conversion_factor, 3);
            IF v_base_qty <= 0 THEN
                RAISE EXCEPTION 'Converted quantity must be positive.';
            END IF;

            v_receipt_items := v_receipt_items || jsonb_build_array(
                jsonb_build_object(
                    'ingredient_id', v_po_item.ingredient_id,
                    'purchase_unit_code', v_po_item.purchase_unit_code,
                    'purchase_qty', v_qty,
                    'po_conversion_factor', v_po_item.conversion_factor,
                    'total_cost', round(v_qty * v_po_item.unit_price, 2),
                    'lot_code', v_lot_code,
                    'manufacture_date', v_manufacture,
                    'expiry_date', v_expiry
                )
            );
            v_item_count := v_item_count + 1;
        END LOOP;
    END;

    v_receipt := private.receive_stock(
        v_warehouse_id,
        v_supplier_id,
        p_supplier_invoice_no,
        p_notes,
        p_idempotency_key,
        v_receipt_items,
        true
    );

    v_receipt_id := (v_receipt->>'receipt_id')::uuid;

    -- Link generated receipt lines to PO lines by ingredient + lot.
    -- The same ingredient may be received on multiple lines only with distinct lot codes.
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
    LOOP
        v_po_item_id := (v_item->>'purchase_order_item_id')::uuid;
        v_lot_code := trim(v_item->>'lot_code');

        UPDATE public.stock_receipt_items sri
        SET purchase_order_item_id = v_po_item_id
        FROM public.inventory_lots il
        WHERE sri.receipt_id = v_receipt_id
          AND sri.lot_id = il.id
          AND il.ingredient_id = (
              SELECT poi.ingredient_id
              FROM public.purchase_order_items poi
              WHERE poi.id = v_po_item_id
          )
          AND il.lot_code = v_lot_code
          AND sri.purchase_order_item_id IS NULL;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not link received lot % to PO line %.', v_lot_code, v_po_item_id;
        END IF;
    END LOOP;

    -- Recalculate cumulative received base quantity from immutable receipt lines.
    UPDATE public.purchase_order_items poi
    SET received_qty_base = COALESCE((
        SELECT sum(sri.base_qty)
        FROM public.stock_receipt_items sri
        WHERE sri.purchase_order_item_id = poi.id
          AND sri.organization_id = v_org_id
    ), 0)
    WHERE poi.purchase_order_id = p_purchase_order_id
      AND poi.organization_id = v_org_id;

    SELECT
        bool_and(poi.received_qty_base >= poi.ordered_qty_base),
        bool_or(poi.received_qty_base > 0)
    INTO v_all_received, v_any_received
    FROM public.purchase_order_items poi
    WHERE poi.purchase_order_id = p_purchase_order_id
      AND poi.organization_id = v_org_id;

    UPDATE public.purchase_orders po
    SET status = CASE
            WHEN COALESCE(v_all_received, false) THEN 'received'
            WHEN COALESCE(v_any_received, false) THEN 'partially_received'
            ELSE 'approved'
        END,
        updated_at = now()
    WHERE po.id = p_purchase_order_id
      AND po.organization_id = v_org_id;

    RETURN v_receipt || jsonb_build_object(
        'purchase_order_id', p_purchase_order_id,
        'status', CASE
            WHEN COALESCE(v_all_received, false) THEN 'received'
            WHEN COALESCE(v_any_received, false) THEN 'partially_received'
            ELSE 'approved'
        END
    );
END;
$$;

COMMIT;
