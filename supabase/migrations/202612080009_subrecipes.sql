BEGIN;

ALTER TABLE public.menu_recipes
    ADD COLUMN IF NOT EXISTS yield_unit_code text NOT NULL DEFAULT 'serving'
        CHECK (yield_unit_code IN ('serving', 'g', 'ml', 'pcs'));

CREATE TABLE IF NOT EXISTS public.menu_recipe_components (
    organization_id uuid NOT NULL,
    recipe_id uuid NOT NULL,
    child_recipe_id uuid NOT NULL,
    quantity numeric(14,3) NOT NULL CHECK (quantity BETWEEN 0.001 AND 99999999999.999),
    PRIMARY KEY (organization_id, recipe_id, child_recipe_id),
    CONSTRAINT menu_recipe_components_parent_recipe_fk
        FOREIGN KEY (organization_id, recipe_id)
        REFERENCES public.menu_recipes (organization_id, id) ON DELETE CASCADE,
    CONSTRAINT menu_recipe_components_child_recipe_fk
        FOREIGN KEY (organization_id, child_recipe_id)
        REFERENCES public.menu_recipes (organization_id, id) ON DELETE RESTRICT,
    CHECK (recipe_id <> child_recipe_id)
);

CREATE INDEX IF NOT EXISTS menu_recipe_components_child_idx
    ON public.menu_recipe_components (organization_id, child_recipe_id, recipe_id);

ALTER TABLE public.menu_recipe_components ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS menu_recipe_components_select_members ON public.menu_recipe_components;
CREATE POLICY menu_recipe_components_select_members ON public.menu_recipe_components
    FOR SELECT TO authenticated
    USING ((SELECT private.is_org_member(organization_id)));

REVOKE ALL ON TABLE public.menu_recipe_components FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.menu_recipe_components TO authenticated;

CREATE OR REPLACE FUNCTION public.save_menu_recipe(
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
    v_user_id uuid := (SELECT auth.uid());
    v_org_id uuid;
    v_recipe_id uuid := p_recipe_id;
    v_previous_unit text;
    v_item jsonb;
    v_ingredient_id uuid;
    v_child_recipe_id uuid;
    v_base_unit text;
    v_quantity numeric;
    v_override numeric;
    v_ingredient_ids uuid[] := ARRAY[]::uuid[];
    v_previous_child_ids uuid[];
    v_child_ids uuid[] := ARRAY[]::uuid[];
    v_ancestors uuid[];
    v_ancestor uuid;
    v_expanded_count integer;
    v_max_depth integer;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF p_recipe_id IS NULL THEN
        SELECT organization_id INTO v_org_id
        FROM public.organization_members
        WHERE user_id = v_user_id
        LIMIT 1;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Organization not found.';
        END IF;
    ELSE
        SELECT organization_id INTO v_org_id FROM public.menu_recipes WHERE id = p_recipe_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Recipe not found.';
        END IF;
    END IF;

    IF NOT coalesce(private.has_org_role(v_org_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Permission denied.';
    END IF;

    IF nullif(trim(p_name), '') IS NULL THEN
        RAISE EXCEPTION 'Recipe name is required.';
    END IF;
    IF p_yield_servings IS NULL OR p_yield_servings NOT BETWEEN 0.001 AND 99999999999.999
        OR p_yield_servings <> round(p_yield_servings, 3)
    THEN
        RAISE EXCEPTION 'Yield must be positive with up to 3 decimal places.';
    END IF;
    IF p_yield_unit_code IS NULL OR p_yield_unit_code NOT IN ('serving', 'g', 'ml', 'pcs') THEN
        RAISE EXCEPTION 'Invalid yield unit.';
    END IF;
    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array'
        OR jsonb_typeof(p_components) IS DISTINCT FROM 'array'
    THEN
        RAISE EXCEPTION 'Ingredients and components must be arrays.';
    END IF;
    IF jsonb_array_length(p_items) + jsonb_array_length(p_components) NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'Recipe must contain 1 to 50 ingredients and components combined.';
    END IF;

    -- Serialize graph edits throughout the organization before taking recipe row locks.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('menu-recipe-graph:' || v_org_id::text, 0));

    IF p_recipe_id IS NULL THEN
        IF p_selling_price IS NOT NULL AND (
            p_selling_price NOT BETWEEN 0 AND 999999999999.99 OR p_selling_price <> round(p_selling_price, 2)
        ) THEN
            RAISE EXCEPTION 'Selling price must be non-negative with up to 2 decimal places.';
        END IF;

        INSERT INTO public.menu_recipes (
            organization_id, recipe_code, name, category, description,
            yield_servings, yield_unit_code, is_active, selling_price, created_by
        ) VALUES (
            v_org_id, nullif(trim(p_recipe_code), ''), trim(p_name), nullif(trim(p_category), ''),
            nullif(trim(p_description), ''), p_yield_servings, p_yield_unit_code,
            coalesce(p_is_active, true), p_selling_price, v_user_id
        ) RETURNING id INTO v_recipe_id;
    ELSE
        SELECT yield_unit_code INTO v_previous_unit
        FROM public.menu_recipes
        WHERE id = p_recipe_id AND organization_id = v_org_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Recipe not found.';
        END IF;
        IF v_previous_unit <> p_yield_unit_code AND EXISTS (
            SELECT 1 FROM public.menu_recipe_components
            WHERE organization_id = v_org_id AND child_recipe_id = p_recipe_id
        ) THEN
            RAISE EXCEPTION 'Yield unit cannot change while this recipe is used as a component.';
        END IF;

        UPDATE public.menu_recipes
        SET name = trim(p_name),
            recipe_code = nullif(trim(p_recipe_code), ''),
            category = nullif(trim(p_category), ''),
            description = nullif(trim(p_description), ''),
            yield_servings = p_yield_servings,
            yield_unit_code = p_yield_unit_code,
            is_active = coalesce(p_is_active, is_active),
            updated_at = now()
        WHERE id = v_recipe_id;
    END IF;

    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
        v_ingredient_id := nullif(v_item->>'ingredient_id', '')::uuid;
        v_quantity := nullif(v_item->>'quantity_base', '')::numeric;
        v_override := nullif(v_item->>'prep_yield_percentage_override', '')::numeric;

        IF v_ingredient_id IS NULL OR v_quantity IS NULL OR v_quantity NOT BETWEEN 0.001 AND 99999999999.999
            OR v_quantity <> round(v_quantity, 3)
        THEN
            RAISE EXCEPTION 'Each ingredient requires a positive quantity with up to 3 decimal places.';
        END IF;
        IF v_ingredient_id = ANY(v_ingredient_ids) THEN
            RAISE EXCEPTION 'Each ingredient can appear only once in a recipe.';
        END IF;
        IF v_override IS NOT NULL AND (
            v_override NOT BETWEEN 0.01 AND 100 OR v_override <> round(v_override, 2)
        ) THEN
            RAISE EXCEPTION 'Prep yield must be between 0 and 100 with up to 2 decimal places.';
        END IF;

        SELECT i.base_unit_code INTO v_base_unit
        FROM public.ingredients i
        WHERE i.organization_id = v_org_id AND i.id = v_ingredient_id
          AND (i.is_active OR EXISTS (
              SELECT 1 FROM public.menu_recipe_items existing
              WHERE existing.organization_id = v_org_id AND existing.recipe_id = v_recipe_id
                AND existing.ingredient_id = v_ingredient_id
          ));

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Ingredient not found or inactive: %', v_ingredient_id;
        END IF;

        INSERT INTO public.menu_recipe_items AS existing (
            organization_id, recipe_id, ingredient_id, quantity_base, base_unit_code,
            notes, prep_yield_percentage_override
        ) VALUES (
            v_org_id, v_recipe_id, v_ingredient_id, v_quantity, v_base_unit,
            nullif(trim(v_item->>'notes'), ''), v_override
        ) ON CONFLICT (organization_id, recipe_id, ingredient_id) DO UPDATE
        SET quantity_base = EXCLUDED.quantity_base,
            base_unit_code = EXCLUDED.base_unit_code,
            notes = EXCLUDED.notes,
            prep_yield_percentage_override = CASE WHEN v_item ? 'prep_yield_percentage_override'
                THEN EXCLUDED.prep_yield_percentage_override ELSE existing.prep_yield_percentage_override END;

        v_ingredient_ids := array_append(v_ingredient_ids, v_ingredient_id);
    END LOOP;

    DELETE FROM public.menu_recipe_items
    WHERE organization_id = v_org_id AND recipe_id = v_recipe_id AND NOT ingredient_id = ANY(v_ingredient_ids);

    SELECT coalesce(array_agg(child_recipe_id), ARRAY[]::uuid[]) INTO v_previous_child_ids
    FROM public.menu_recipe_components
    WHERE organization_id = v_org_id AND recipe_id = v_recipe_id;

    FOR v_item IN SELECT value FROM jsonb_array_elements(p_components) LOOP
        v_child_recipe_id := nullif(v_item->>'child_recipe_id', '')::uuid;
        v_quantity := nullif(v_item->>'quantity', '')::numeric;

        IF v_child_recipe_id IS NULL OR v_quantity IS NULL OR v_quantity NOT BETWEEN 0.001 AND 99999999999.999
            OR v_quantity <> round(v_quantity, 3)
        THEN
            RAISE EXCEPTION 'Each component requires a positive quantity with up to 3 decimal places.';
        END IF;
        IF v_child_recipe_id = v_recipe_id THEN
            RAISE EXCEPTION 'Recipe components cannot form a cycle.';
        END IF;
        IF v_child_recipe_id = ANY(v_child_ids) THEN
            RAISE EXCEPTION 'Each component can appear only once in a recipe.';
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM public.menu_recipes child
            WHERE child.organization_id = v_org_id AND child.id = v_child_recipe_id
              AND child.yield_unit_code IN ('g', 'ml', 'pcs')
              AND (child.is_active OR child.id = ANY(v_previous_child_ids))
        ) THEN
            RAISE EXCEPTION 'Component recipe not found or unavailable.';
        END IF;

        INSERT INTO public.menu_recipe_components (organization_id, recipe_id, child_recipe_id, quantity)
        VALUES (v_org_id, v_recipe_id, v_child_recipe_id, v_quantity)
        ON CONFLICT (organization_id, recipe_id, child_recipe_id) DO UPDATE
        SET quantity = EXCLUDED.quantity;

        v_child_ids := array_append(v_child_ids, v_child_recipe_id);
    END LOOP;

    DELETE FROM public.menu_recipe_components
    WHERE organization_id = v_org_id AND recipe_id = v_recipe_id AND NOT child_recipe_id = ANY(v_child_ids);

    -- A removal or quantity-only edit leaves the remaining paths within the existing limits.
    IF NOT v_previous_child_ids @> v_child_ids THEN
        WITH RECURSIVE ancestors(id) AS (
            SELECT v_recipe_id
            UNION
            SELECT component.recipe_id
            FROM ancestors
            JOIN public.menu_recipe_components component
              ON component.organization_id = v_org_id AND component.child_recipe_id = ancestors.id
        )
        SELECT array_agg(id) INTO v_ancestors FROM ancestors;

        IF v_ancestors && v_child_ids THEN
            RAISE EXCEPTION 'Recipe components cannot form a cycle.';
        END IF;

        -- Bound work for every affected recipe, including parents of the recipe being edited.
        FOREACH v_ancestor IN ARRAY v_ancestors LOOP
            WITH RECURSIVE expanded(id, depth) AS (
                SELECT v_ancestor, 0
                UNION ALL
                SELECT component.child_recipe_id, expanded.depth + 1
                FROM expanded
                JOIN public.menu_recipe_components component
                  ON component.organization_id = v_org_id AND component.recipe_id = expanded.id
                WHERE expanded.depth < 9
            )
            SELECT count(*), max(depth) INTO v_expanded_count, v_max_depth
            FROM (SELECT depth FROM expanded LIMIT 10001) bounded;

            IF v_expanded_count > 10000 THEN
                RAISE EXCEPTION 'Recipe components expand to too many recipes.';
            END IF;
            IF v_max_depth > 8 THEN
                RAISE EXCEPTION 'Recipe components are nested too deeply.';
            END IF;
        END LOOP;
    END IF;

    RETURN jsonb_build_object('recipe_id', v_recipe_id);
END;
$$;

REVOKE ALL ON FUNCTION public.save_menu_recipe(uuid, text, text, text, text, numeric, text, boolean, jsonb, jsonb, numeric)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_menu_recipe(uuid, text, text, text, text, numeric, text, boolean, jsonb, jsonb, numeric)
    TO authenticated;

-- Expand linked recipes for costing, nutrition and FEFO production.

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
    WITH RECURSIVE recipe_paths AS (
        SELECT
            r.organization_id,
            r.id AS recipe_id,
            1::numeric AS scale_numerator,
            1::numeric AS scale_denominator,
            ARRAY[r.id] AS path
        FROM public.menu_recipes r
        WHERE r.id = p_recipe_id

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
        round(round(i.raw_quantity_to_deduct_base * COALESCE(cur.avg_unit_cost_base, lat.unit_cost_base, 0), 40), 2)
    FROM public.calculate_recipe_ingredients(p_recipe_id) i
    JOIN public.menu_recipes r ON r.id = p_recipe_id
    LEFT JOIN public.ingredient_current_unit_cost cur
      ON cur.organization_id = r.organization_id AND cur.ingredient_id = i.ingredient_id
    LEFT JOIN public.ingredient_latest_unit_cost lat
      ON lat.organization_id = r.organization_id AND lat.ingredient_id = i.ingredient_id
    ORDER BY i.ingredient_name, i.ingredient_id;
$$;

CREATE OR REPLACE FUNCTION public.calculate_recipe_nutrition(p_recipe_id uuid)
RETURNS TABLE (
    ingredient_id uuid,
    ingredient_name text,
    quantity_base numeric,
    base_unit_code text,
    grams_used numeric,
    has_nutrition_data boolean,
    calories_kcal numeric,
    protein_g numeric,
    carbohydrate_g numeric,
    fat_g numeric,
    sodium_mg numeric,
    sugar_g numeric,
    fiber_g numeric,
    calcium_mg numeric,
    iron_mg numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    WITH lines AS (
        SELECT
            i.ingredient_id,
            i.ingredient_name,
            i.quantity_needed_base,
            i.base_unit_code,
            CASE
                WHEN i.base_unit_code IN ('g', 'ml') THEN i.quantity_needed_base
                WHEN i.base_unit_code = 'pcs' THEN i.quantity_needed_base * n.grams_per_piece
            END AS grams_used,
            n.calories_kcal,
            n.protein_g,
            n.carbohydrate_g,
            n.fat_g,
            n.sodium_mg,
            n.sugar_g,
            n.fiber_g,
            n.calcium_mg,
            n.iron_mg
        FROM public.calculate_recipe_ingredients(p_recipe_id) i
        JOIN public.menu_recipes r ON r.id = p_recipe_id
        LEFT JOIN public.ingredient_nutrition n
          ON n.organization_id = r.organization_id AND n.ingredient_id = i.ingredient_id
        WHERE i.item_type = 'food'
    )
    SELECT
        l.ingredient_id,
        l.ingredient_name,
        l.quantity_needed_base,
        l.base_unit_code,
        l.grams_used,
        l.grams_used IS NOT NULL AND num_nonnulls(
            l.calories_kcal, l.protein_g, l.carbohydrate_g, l.fat_g, l.sodium_mg,
            l.sugar_g, l.fiber_g, l.calcium_mg, l.iron_mg
        ) > 0,
        round(round(l.grams_used / 100 * l.calories_kcal, 40), 2),
        round(round(l.grams_used / 100 * l.protein_g, 40), 2),
        round(round(l.grams_used / 100 * l.carbohydrate_g, 40), 2),
        round(round(l.grams_used / 100 * l.fat_g, 40), 2),
        round(round(l.grams_used / 100 * l.sodium_mg, 40), 2),
        round(round(l.grams_used / 100 * l.sugar_g, 40), 2),
        round(round(l.grams_used / 100 * l.fiber_g, 40), 2),
        round(round(l.grams_used / 100 * l.calcium_mg, 40), 2),
        round(round(l.grams_used / 100 * l.iron_mg, 40), 2)
    FROM lines l
    ORDER BY l.ingredient_name, l.ingredient_id;
$$;

REVOKE ALL ON FUNCTION
    public.calculate_recipe_ingredients(uuid),
    public.calculate_recipe_cost(uuid),
    public.calculate_recipe_nutrition(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.calculate_recipe_ingredients(uuid),
    public.calculate_recipe_cost(uuid),
    public.calculate_recipe_nutrition(uuid)
TO authenticated;

CREATE OR REPLACE FUNCTION public.record_production(
    p_warehouse_id uuid,
    p_recipe_id uuid,
    p_servings numeric,
    p_notes text,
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
    v_recipe_name text;
    v_yield numeric;
    v_yield_unit text;
    v_child record;
    v_requirements jsonb;
    v_shortages text;

    v_existing_id uuid;
    v_existing_cost numeric;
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

    SELECT b.id, b.total_cost
    INTO v_existing_id, v_existing_cost
    FROM public.production_batches b
    WHERE b.organization_id = v_org_id AND b.idempotency_key = p_idempotency_key;

    IF v_existing_id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'batch_id', v_existing_id,
            'total_cost', v_existing_cost,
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
    FROM public.calculate_recipe_ingredients(p_recipe_id) i;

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
        servings, notes, idempotency_key, created_by
    )
    VALUES (
        v_org_id, p_warehouse_id, p_recipe_id, v_recipe_name,
        p_servings, NULLIF(trim(p_notes), ''), p_idempotency_key, v_user_id
    )
    RETURNING id INTO v_batch_id;

    v_reason := left(
        'ผลิต ' || v_recipe_name || ' × ' || trim_scale(p_servings)::text || ' ที่',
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
        'items_count', v_item_count,
        'total_cost', round(v_total_cost, 2),
        'cost_per_serving', round(v_total_cost / p_servings, 2),
        'duplicate', false
    );
END;
$$;

REVOKE ALL ON FUNCTION public.record_production(uuid, uuid, numeric, text, uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.record_production(uuid, uuid, numeric, text, uuid)
TO authenticated;

COMMIT;
