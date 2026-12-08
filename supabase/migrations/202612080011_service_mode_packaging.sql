BEGIN;

-- Requires the subrecipe and reporting migrations (0009 and 0010).
-- Existing packaging continues to apply to both modes. Old batches keep a null
-- mode because their original service type was not recorded.
ALTER TABLE public.menu_recipe_items
    ADD COLUMN IF NOT EXISTS packaging_for text NOT NULL DEFAULT 'all'
        CHECK (packaging_for IN ('all', 'dine_in', 'takeaway'));

ALTER TABLE public.production_batches
    ADD COLUMN IF NOT EXISTS service_mode text
        CHECK (service_mode IN ('dine_in', 'takeaway'));

-- Reuse recipe validation and graph locking. The recipe and its packaging
-- settings must be saved together or rolled back together.
CREATE OR REPLACE FUNCTION public.save_menu_recipe_with_packaging(
    p_recipe_id uuid,
    p_name text,
    p_recipe_code text,
    p_category text,
    p_description text,
    p_yield_servings numeric,
    p_yield_unit_code text,
    p_is_active boolean,
    p_items jsonb,
    p_components jsonb,
    p_selling_price numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_result jsonb;
    v_recipe_id uuid;
    v_item jsonb;
    v_packaging_for text;
BEGIN
    v_result := public.save_menu_recipe(
        p_recipe_id, p_name, p_recipe_code, p_category, p_description,
        p_yield_servings, p_yield_unit_code, p_is_active, p_items, p_components, p_selling_price
    );
    v_recipe_id := (v_result->>'recipe_id')::uuid;

    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) WHERE value ? 'packaging_for' LOOP
        v_packaging_for := v_item->>'packaging_for';
        IF v_packaging_for IS NULL OR v_packaging_for NOT IN ('all', 'dine_in', 'takeaway') THEN
            RAISE EXCEPTION 'Invalid packaging service mode.' USING ERRCODE = '22023';
        END IF;

        UPDATE public.menu_recipe_items m
        SET packaging_for = v_packaging_for
        FROM public.ingredients i
        WHERE m.recipe_id = v_recipe_id
          AND m.ingredient_id = (v_item->>'ingredient_id')::uuid
          AND i.organization_id = m.organization_id
          AND i.id = m.ingredient_id
          AND (v_packaging_for = 'all' OR i.item_type = 'packaging');

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Only packaging can be limited by service mode.' USING ERRCODE = '22023';
        END IF;
    END LOOP;

    RETURN v_result;
END;
$$;

-- Apply the filter before quantities are combined, including in nested recipes.
CREATE OR REPLACE FUNCTION public.calculate_recipe_ingredients(p_recipe_id uuid, p_service_mode text)
RETURNS TABLE (
    ingredient_id uuid,
    ingredient_name text,
    quantity_needed_base numeric,
    base_unit_code text,
    prep_yield_percentage numeric,
    raw_quantity_to_deduct_base numeric,
    item_type text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    WITH RECURSIVE recipe_paths AS (
        SELECT
            r.organization_id,
            r.id AS recipe_id,
            1::numeric AS scale_numerator,
            1::numeric AS scale_denominator,
            ARRAY[r.id] AS path
        FROM public.menu_recipes r
        WHERE r.id = p_recipe_id
          AND p_service_mode IN ('dine_in', 'takeaway')

        UNION ALL

        SELECT
            c.organization_id,
            c.child_recipe_id,
            p.scale_numerator * c.quantity,
            p.scale_denominator * child.yield_servings,
            p.path || child.id
        FROM recipe_paths p
        JOIN public.menu_recipe_components c
          ON c.organization_id = p.organization_id AND c.recipe_id = p.recipe_id
        JOIN public.menu_recipes child
          ON child.organization_id = c.organization_id AND child.id = c.child_recipe_id
        WHERE NOT (child.id = ANY(p.path))
    ), leaf_quantities AS (
        SELECT
            i.id AS ingredient_id,
            i.name AS ingredient_name,
            i.base_unit_code,
            i.item_type,
            -- Carry exact ratios down the tree and divide once per ingredient path.
            -- Extra decimal places keep half-unit cases stable when paths are summed.
            (m.quantity_base * p.scale_numerator)::numeric(220,100)
                / p.scale_denominator AS edible_quantity,
            (m.quantity_base * p.scale_numerator * 100)::numeric(220,100)
                / (p.scale_denominator * COALESCE(
                    m.prep_yield_percentage_override,
                    i.prep_yield_percentage
                )) AS raw_quantity
        FROM recipe_paths p
        JOIN public.menu_recipe_items m
          ON m.organization_id = p.organization_id AND m.recipe_id = p.recipe_id
        JOIN public.ingredients i
          ON i.organization_id = m.organization_id AND i.id = m.ingredient_id
        WHERE i.item_type <> 'packaging' OR m.packaging_for IN ('all', p_service_mode)
    ), totals AS (
        SELECT
            l.ingredient_id,
            l.ingredient_name,
            l.base_unit_code,
            l.item_type,
            sum(l.edible_quantity) AS edible_quantity,
            sum(l.raw_quantity) AS raw_quantity
        FROM leaf_quantities l
        GROUP BY l.ingredient_id, l.ingredient_name, l.base_unit_code, l.item_type
    )
    SELECT
        t.ingredient_id,
        t.ingredient_name,
        t.edible_quantity,
        t.base_unit_code,
        t.edible_quantity * 100 / t.raw_quantity,
        t.raw_quantity,
        t.item_type
    FROM totals t
    ORDER BY t.ingredient_name, t.ingredient_id;
$$;

CREATE OR REPLACE FUNCTION public.calculate_recipe_cost(p_recipe_id uuid, p_service_mode text)
RETURNS TABLE (
    ingredient_id uuid,
    ingredient_name text,
    quantity_needed_base numeric,
    base_unit_code text,
    prep_yield_percentage numeric,
    raw_quantity_to_deduct_base numeric,
    unit_cost_base numeric,
    cost_source text,
    line_cost numeric,
    item_type text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT
        i.ingredient_id,
        i.ingredient_name,
        i.quantity_needed_base,
        i.base_unit_code,
        i.prep_yield_percentage,
        i.raw_quantity_to_deduct_base,
        COALESCE(cur.avg_unit_cost_base, lat.unit_cost_base, 0),
        CASE
            WHEN cur.avg_unit_cost_base IS NOT NULL THEN 'current_stock_avg'
            WHEN lat.unit_cost_base IS NOT NULL THEN 'latest_receipt_fallback'
            ELSE 'no_cost_data'
        END,
        round(round(i.raw_quantity_to_deduct_base * COALESCE(cur.avg_unit_cost_base, lat.unit_cost_base, 0), 40), 2),
        i.item_type
    FROM public.calculate_recipe_ingredients(p_recipe_id, p_service_mode) i
    JOIN public.menu_recipes r ON r.id = p_recipe_id
    LEFT JOIN public.ingredient_current_unit_cost cur
      ON cur.organization_id = r.organization_id AND cur.ingredient_id = i.ingredient_id
    LEFT JOIN public.ingredient_latest_unit_cost lat
      ON lat.organization_id = r.organization_id AND lat.ingredient_id = i.ingredient_id
    ORDER BY i.ingredient_name, i.ingredient_id;
$$;

CREATE OR REPLACE FUNCTION public.get_recipe_total_cost(p_recipe_id uuid, p_service_mode text)
RETURNS TABLE (
    recipe_id uuid,
    recipe_name text,
    yield_servings numeric,
    total_cost numeric,
    cost_per_serving numeric,
    has_missing_cost_data boolean
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT
        r.id,
        r.name,
        r.yield_servings,
        round(sum(c.line_cost), 2),
        round(sum(c.line_cost) / NULLIF(r.yield_servings, 0), 2),
        bool_or(c.cost_source = 'no_cost_data')
    FROM public.menu_recipes r
    JOIN public.calculate_recipe_cost(p_recipe_id, p_service_mode) c ON true
    WHERE r.id = p_recipe_id
    GROUP BY r.id, r.name, r.yield_servings;
$$;

CREATE OR REPLACE FUNCTION public.get_recipe_profit_report(p_organization_id uuid, p_service_mode text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_report jsonb;
BEGIN
    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners and managers can view reports.' USING ERRCODE = '42501';
    END IF;

    IF p_service_mode IS NULL OR p_service_mode NOT IN ('dine_in', 'takeaway') THEN
        RAISE EXCEPTION 'Invalid service mode.' USING ERRCODE = '22023';
    END IF;

    WITH menu_costs AS (
        SELECT
            r.id AS recipe_id,
            r.name AS recipe_name,
            r.selling_price,
            CASE WHEN c.has_missing_cost_data = false THEN c.cost_per_serving END AS cost_per_serving
        FROM public.menu_recipes r
        LEFT JOIN LATERAL public.get_recipe_total_cost(r.id, p_service_mode) c ON true
        WHERE r.organization_id = p_organization_id
          AND r.is_active
          AND r.yield_unit_code = 'serving'
    ), margins AS (
        SELECT
            m.*,
            m.selling_price - m.cost_per_serving AS estimated_profit,
            round((m.selling_price - m.cost_per_serving) * 100 / NULLIF(m.selling_price, 0), 2) AS margin_percentage
        FROM menu_costs m
    )
    SELECT COALESCE(
        jsonb_agg(to_jsonb(m) ORDER BY m.estimated_profit DESC NULLS LAST, m.recipe_name, m.recipe_id),
        '[]'::jsonb
    )
    INTO v_report
    FROM margins m;

    RETURN v_report;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_production(
    p_warehouse_id uuid,
    p_recipe_id uuid,
    p_servings numeric,
    p_notes text,
    p_idempotency_key uuid,
    p_service_mode text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user_id uuid;
    v_org_id uuid;
    v_recipe_name text;
    v_yield numeric;
    v_yield_unit text;
    v_child record;
    v_requirements jsonb;
    v_shortages text;

    v_existing public.production_batches%ROWTYPE;
    v_batch_id uuid;
    v_item record;
    v_issue jsonb;
    v_issue_id uuid;
    v_line_cost numeric;
    v_total_cost numeric := 0;
    v_item_count integer := 0;
    v_reason text;
    v_today date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
BEGIN
    v_user_id := (SELECT auth.uid());

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF p_idempotency_key IS NULL THEN
        RAISE EXCEPTION 'Request ID is required.';
    END IF;

    IF p_service_mode IS NULL OR p_service_mode NOT IN ('dine_in', 'takeaway') THEN
        RAISE EXCEPTION 'Invalid service mode.' USING ERRCODE = '22023';
    END IF;

    IF p_servings IS NULL OR p_servings <= 0 OR p_servings > 100000 THEN
        RAISE EXCEPTION 'Servings must be between 0 and 100000.';
    END IF;

    IF p_notes IS NOT NULL AND length(p_notes) > 500 THEN
        RAISE EXCEPTION 'Notes must be 500 characters or fewer.';
    END IF;

    SELECT w.organization_id
    INTO v_org_id
    FROM public.warehouses w
    WHERE w.id = p_warehouse_id AND w.is_active;

    IF v_org_id IS NULL THEN
        RAISE EXCEPTION 'Warehouse not found or inactive.';
    END IF;

    IF NOT (
        SELECT private.has_org_role(v_org_id, ARRAY['owner', 'manager', 'kitchen']::text[])
    ) THEN
        RAISE EXCEPTION 'You do not have permission to record production.';
    END IF;

    -- Serialize retries before reading recipe data. A completed batch remains
    -- retrievable even when the recipe or its components are edited later.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
        'production:' || v_org_id::text || ':' || p_idempotency_key::text, 0
    ));

    SELECT b.* INTO v_existing
    FROM public.production_batches b
    WHERE b.organization_id = v_org_id AND b.idempotency_key = p_idempotency_key;

    IF FOUND THEN
        IF v_existing.warehouse_id <> p_warehouse_id OR v_existing.recipe_id IS DISTINCT FROM p_recipe_id
            OR v_existing.servings <> round(p_servings, 3)
            OR v_existing.notes IS DISTINCT FROM nullif(trim(p_notes), '')
            OR coalesce(v_existing.service_mode, 'dine_in') <> p_service_mode
        THEN
            RAISE EXCEPTION 'Production request already used with different details.';
        END IF;

        RETURN jsonb_build_object(
            'batch_id', v_existing.id,
            'total_cost', v_existing.total_cost,
            'service_mode', v_existing.service_mode,
            'duplicate', true
        );
    END IF;

    -- Share the graph lock used by save_menu_recipe while resolving the batch.
    PERFORM pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended(
        'menu-recipe-graph:' || v_org_id::text, 0
    ));

    SELECT r.name, r.yield_servings, r.yield_unit_code
    INTO v_recipe_name, v_yield, v_yield_unit
    FROM public.menu_recipes r
    WHERE r.id = p_recipe_id AND r.organization_id = v_org_id AND r.is_active
    FOR SHARE OF r;

    IF v_recipe_name IS NULL THEN
        RAISE EXCEPTION 'Recipe not found or inactive.';
    END IF;

    IF v_yield_unit <> 'serving' THEN
        RAISE EXCEPTION 'Subrecipes are produced as part of a menu recipe.';
    END IF;

    FOR v_child IN
        WITH RECURSIVE descendants(recipe_id) AS (
            SELECT c.child_recipe_id
            FROM public.menu_recipe_components c
            WHERE c.organization_id = v_org_id AND c.recipe_id = p_recipe_id

            UNION

            SELECT c.child_recipe_id
            FROM descendants d
            JOIN public.menu_recipe_components c ON c.recipe_id = d.recipe_id
            WHERE c.organization_id = v_org_id
        )
        SELECT r.name, r.is_active
        FROM descendants d
        JOIN public.menu_recipes r ON r.id = d.recipe_id AND r.organization_id = v_org_id
        ORDER BY r.id
        FOR SHARE OF r
    LOOP
        IF NOT v_child.is_active THEN
            RAISE EXCEPTION 'Recipe uses an inactive subrecipe: %', v_child.name;
        END IF;
    END LOOP;

    -- Calculate one stock requirement per ingredient. The same snapshot drives
    -- the shortage check and FEFO deduction, with one rounding per ingredient.
    SELECT jsonb_agg(jsonb_build_object(
        'ingredient_id', i.ingredient_id,
        'ingredient_name', i.ingredient_name,
        'base_unit_code', i.base_unit_code,
        'need', round(round(i.raw_quantity_to_deduct_base * p_servings / v_yield, 40), 3)
    ))
    INTO v_requirements
    FROM public.calculate_recipe_ingredients(p_recipe_id, p_service_mode) i;

    IF v_requirements IS NULL THEN
        RAISE EXCEPTION 'Recipe has no ingredients.';
    END IF;

    SELECT string_agg(
        i.ingredient_name || ' need ' || trim_scale(i.need)::text
        || ' have ' || trim_scale(stock.have)::text || ' ' || i.base_unit_code,
        '; ' ORDER BY i.ingredient_name, i.ingredient_id
    )
    INTO v_shortages
    FROM jsonb_to_recordset(v_requirements) AS i(
        ingredient_id uuid, ingredient_name text, base_unit_code text, need numeric
    )
    CROSS JOIN LATERAL (
        SELECT COALESCE(sum(l.remaining_qty_base), 0) AS have
        FROM public.inventory_lots l
        WHERE l.organization_id = v_org_id
          AND l.warehouse_id = p_warehouse_id
          AND l.ingredient_id = i.ingredient_id
          AND l.remaining_qty_base > 0
          AND l.expiry_date >= v_today
    ) AS stock
    WHERE i.need > stock.have;

    IF v_shortages IS NOT NULL THEN
        RAISE EXCEPTION 'Insufficient stock for production: %', v_shortages;
    END IF;

    INSERT INTO public.production_batches (
        organization_id, warehouse_id, recipe_id, recipe_name,
        servings, notes, idempotency_key, created_by, service_mode
    )
    VALUES (
        v_org_id, p_warehouse_id, p_recipe_id, v_recipe_name,
        p_servings, NULLIF(trim(p_notes), ''), p_idempotency_key, v_user_id, p_service_mode
    )
    RETURNING id INTO v_batch_id;

    v_reason := left(
        'ผลิต ' || v_recipe_name || ' × ' || trim_scale(p_servings)::text || ' ที่ '
        || CASE p_service_mode WHEN 'takeaway' THEN '(กลับบ้าน)' ELSE '(ทานที่ร้าน)' END,
        500
    );

    -- Keep the same lock order for ingredients shared by concurrent batches.
    FOR v_item IN
        SELECT i.ingredient_id, i.need
        FROM jsonb_to_recordset(v_requirements) AS i(ingredient_id uuid, need numeric)
        WHERE i.need > 0
        ORDER BY i.ingredient_id
    LOOP
        v_issue := public.issue_stock(
            p_warehouse_id,
            v_item.ingredient_id,
            v_item.need,
            'PRODUCTION_OUT',
            v_reason,
            pg_catalog.md5(p_idempotency_key::text || ':' || v_item.ingredient_id::text)::uuid
        );

        v_issue_id := (v_issue->>'issue_id')::uuid;

        SELECT round(COALESCE(sum(-m.qty_delta_base * m.unit_cost_base), 0), 2)
        INTO v_line_cost
        FROM public.stock_movements m
        WHERE m.organization_id = v_org_id
          AND m.reference_type = 'STOCK_ISSUE'
          AND m.reference_id = v_issue_id;

        INSERT INTO public.production_batch_items (
            organization_id, batch_id, ingredient_id, qty_base, cost, issue_id
        )
        VALUES (
            v_org_id, v_batch_id, v_item.ingredient_id,
            v_item.need, v_line_cost, v_issue_id
        );

        v_total_cost := v_total_cost + v_line_cost;
        v_item_count := v_item_count + 1;
    END LOOP;

    UPDATE public.production_batches
    SET total_cost = round(v_total_cost, 2)
    WHERE id = v_batch_id;

    RETURN jsonb_build_object(
        'batch_id', v_batch_id,
        'recipe_name', v_recipe_name,
        'servings', p_servings,
        'service_mode', p_service_mode,
        'items_count', v_item_count,
        'total_cost', round(v_total_cost, 2),
        'cost_per_serving', round(v_total_cost / p_servings, 2),
        'duplicate', false
    );
END;
$$;

-- Callers that omit the mode continue to use dine-in. Existing unclassified packaging remains included.

CREATE OR REPLACE FUNCTION public.calculate_recipe_ingredients(p_recipe_id uuid)
RETURNS TABLE (
    ingredient_id uuid,
    ingredient_name text,
    quantity_needed_base numeric,
    base_unit_code text,
    prep_yield_percentage numeric,
    raw_quantity_to_deduct_base numeric,
    item_type text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT * FROM public.calculate_recipe_ingredients(p_recipe_id, 'dine_in');
$$;

CREATE OR REPLACE FUNCTION public.calculate_recipe_cost(p_recipe_id uuid)
RETURNS TABLE (
    ingredient_id uuid,
    ingredient_name text,
    quantity_needed_base numeric,
    base_unit_code text,
    prep_yield_percentage numeric,
    raw_quantity_to_deduct_base numeric,
    unit_cost_base numeric,
    cost_source text,
    line_cost numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT ingredient_id, ingredient_name, quantity_needed_base, base_unit_code,
           prep_yield_percentage, raw_quantity_to_deduct_base, unit_cost_base, cost_source, line_cost
    FROM public.calculate_recipe_cost(p_recipe_id, 'dine_in');
$$;

CREATE OR REPLACE FUNCTION public.get_recipe_total_cost(p_recipe_id uuid)
RETURNS TABLE (
    recipe_id uuid,
    recipe_name text,
    yield_servings numeric,
    total_cost numeric,
    cost_per_serving numeric,
    has_missing_cost_data boolean
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT * FROM public.get_recipe_total_cost(p_recipe_id, 'dine_in');
$$;

CREATE OR REPLACE FUNCTION public.get_recipe_profit_report(p_organization_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT public.get_recipe_profit_report(p_organization_id, 'dine_in');
$$;

CREATE OR REPLACE FUNCTION public.record_production(
    p_warehouse_id uuid,
    p_recipe_id uuid,
    p_servings numeric,
    p_notes text,
    p_idempotency_key uuid
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT public.record_production(
        p_warehouse_id, p_recipe_id, p_servings, p_notes, p_idempotency_key, 'dine_in'
    );
$$;

-- Existing overloads retain their authenticated grants.
REVOKE ALL ON FUNCTION
    public.save_menu_recipe_with_packaging(uuid, text, text, text, text, numeric, text, boolean, jsonb, jsonb, numeric),
    public.calculate_recipe_ingredients(uuid, text),
    public.calculate_recipe_cost(uuid, text),
    public.get_recipe_total_cost(uuid, text),
    public.get_recipe_profit_report(uuid, text),
    public.record_production(uuid, uuid, numeric, text, uuid, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.save_menu_recipe_with_packaging(uuid, text, text, text, text, numeric, text, boolean, jsonb, jsonb, numeric),
    public.calculate_recipe_ingredients(uuid, text),
    public.calculate_recipe_cost(uuid, text),
    public.get_recipe_total_cost(uuid, text),
    public.get_recipe_profit_report(uuid, text),
    public.record_production(uuid, uuid, numeric, text, uuid, text)
TO authenticated;

COMMIT;
