-- Delete an ingredient, supplier or recipe that was added by mistake and never used.
-- Until now these could only be switched off (is_active = false).
--
-- An item with history (stock, purchase orders, production, sales) or still used in a recipe is NOT deleted:
-- past costs and profit are calculated from it. The function then says where it is used, and the app offers
-- switching it off instead. The foreign keys (ON DELETE RESTRICT) stay the last line of defence.
--
-- Requires 202612090014 for the audit log. Safe to run more than once.

BEGIN;

-- p_kind: 'ingredient' | 'supplier' | 'recipe'
-- Returns {"deleted": true} or {"deleted": false, "used_in": ["stock", "purchase_orders", ...]}.
CREATE OR REPLACE FUNCTION public.delete_unused_item(
    p_organization_id uuid,
    p_kind text,
    p_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_table text;
    v_ref record;
    v_found boolean;
    v_used text[] := ARRAY[]::text[];
    v_deleted integer;
BEGIN
    IF (SELECT auth.uid()) IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners and managers can delete items.' USING ERRCODE = '42501';
    END IF;

    v_table := CASE p_kind
        WHEN 'ingredient' THEN 'ingredients'
        WHEN 'supplier' THEN 'suppliers'
        WHEN 'recipe' THEN 'menu_recipes'
    END;
    IF v_table IS NULL OR p_id IS NULL THEN
        RAISE EXCEPTION 'Invalid item.' USING ERRCODE = '22023';
    END IF;

    FOR v_ref IN
        SELECT r.place, r.table_name, r.column_name
        FROM (VALUES
            ('ingredient', 'recipes', 'menu_recipe_items', 'ingredient_id'),
            ('ingredient', 'stock', 'inventory_lots', 'ingredient_id'),
            ('ingredient', 'stock', 'stock_movements', 'ingredient_id'),
            ('ingredient', 'purchase_orders', 'purchase_order_items', 'ingredient_id'),
            ('ingredient', 'production', 'production_batch_items', 'ingredient_id'),
            ('supplier', 'stock', 'stock_receipts', 'supplier_id'),
            ('supplier', 'purchase_orders', 'purchase_orders', 'supplier_id'),
            ('recipe', 'recipes', 'menu_recipe_components', 'child_recipe_id'),
            ('recipe', 'production', 'production_batches', 'recipe_id'),
            ('recipe', 'sales', 'daily_sales_items', 'recipe_id')
        ) AS r(kind, place, table_name, column_name)
        WHERE r.kind = p_kind AND to_regclass('public.' || r.table_name) IS NOT NULL
    LOOP
        EXECUTE format(
            'SELECT EXISTS (SELECT 1 FROM public.%I WHERE organization_id = $1 AND %I = $2)',
            v_ref.table_name, v_ref.column_name
        ) INTO v_found USING p_organization_id, p_id;
        IF v_found AND NOT v_ref.place = ANY (v_used) THEN
            v_used := v_used || v_ref.place;
        END IF;
    END LOOP;

    IF cardinality(v_used) > 0 THEN
        RETURN jsonb_build_object('deleted', false, 'used_in', to_jsonb(v_used));
    END IF;

    -- Settings that only describe the item go with it. If anything else still refers to the item, the
    -- foreign key stops the delete and this block undoes all of it.
    BEGIN
        IF p_kind = 'ingredient' THEN
            IF to_regclass('public.ingredient_unit_conversions') IS NOT NULL THEN
                DELETE FROM public.ingredient_unit_conversions
                WHERE organization_id = p_organization_id AND ingredient_id = p_id;
            END IF;
            IF to_regclass('public.ingredient_nutrition') IS NOT NULL THEN
                DELETE FROM public.ingredient_nutrition
                WHERE organization_id = p_organization_id AND ingredient_id = p_id;
            END IF;
        END IF;

        EXECUTE format('DELETE FROM public.%I WHERE organization_id = $1 AND id = $2', v_table)
            USING p_organization_id, p_id;
        GET DIAGNOSTICS v_deleted = ROW_COUNT;
    EXCEPTION WHEN foreign_key_violation OR restrict_violation THEN
        RETURN jsonb_build_object('deleted', false, 'used_in', jsonb_build_array('other'));
    END;

    IF v_deleted = 0 THEN
        RAISE EXCEPTION 'Item not found.' USING ERRCODE = 'P0002';
    END IF;

    RETURN jsonb_build_object('deleted', true);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_unused_item(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_unused_item(uuid, text, uuid) TO authenticated;

-- A deletion cannot be undone, so the audit log keeps the deleted row (who, when, every value).
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['ingredients', 'suppliers', 'menu_recipes']
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_delete_audit', t);
        EXECUTE format(
            'CREATE TRIGGER %I AFTER DELETE ON public.%I
             FOR EACH ROW EXECUTE FUNCTION private.write_audit_log()',
            t || '_delete_audit', t
        );
    END LOOP;
END;
$$;

COMMIT;
