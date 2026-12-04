-- Purchase-order receiving integration.
-- Keeps the existing receive_stock() as the inventory transaction engine.
-- This wrapper locks the PO and its lines, validates quantities, calls receive_stock,
-- links receipt lines back to PO lines, and updates received quantities/status atomically.

BEGIN;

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

    IF NOT (SELECT private.has_org_role(
        v_org_id, ARRAY['owner','manager','purchasing']::text[]
    )) THEN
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
            v_qty := NULLIF(v_item->>'purchase_qty','')::numeric;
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
                    'total_cost', round(v_qty * v_po_item.unit_price, 2),
                    'lot_code', v_lot_code,
                    'manufacture_date', v_manufacture,
                    'expiry_date', v_expiry
                )
            );
            v_item_count := v_item_count + 1;
        END LOOP;
    END;

    v_receipt := public.receive_stock(
        v_warehouse_id,
        v_supplier_id,
        p_supplier_invoice_no,
        p_notes,
        p_idempotency_key,
        v_receipt_items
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

REVOKE ALL ON FUNCTION public.receive_purchase_order_stock(uuid,text,text,uuid,jsonb)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_purchase_order_stock(uuid,text,text,uuid,jsonb)
TO authenticated;

COMMIT;
