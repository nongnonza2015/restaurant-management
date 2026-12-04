
-- =====================================================
-- 202612040007 RECIPE / BOM RPC
-- Atomic recipe creation
-- =====================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.create_menu_recipe(
    p_name text,
    p_recipe_code text,
    p_category text,
    p_description text,
    p_yield_servings numeric,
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
    v_recipe_id uuid;
    v_item jsonb;
    v_ingredient_id uuid;
    v_quantity numeric(14,3);
    v_base_unit text;
    v_item_count integer := 0;
BEGIN
    -- Authentication
    v_user_id := (SELECT auth.uid());

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    -- Organization
    SELECT om.organization_id
    INTO v_org_id
    FROM public.organization_members om
    WHERE om.user_id = v_user_id
    LIMIT 1;

    IF v_org_id IS NULL THEN
        RAISE EXCEPTION 'Organization not found.';
    END IF;

    -- Permission
    IF NOT (
        SELECT private.has_org_role(
            v_org_id,
            ARRAY['owner', 'manager']::text[]
        )
    ) THEN
        RAISE EXCEPTION 'Permission denied.';
    END IF;

    -- Validate header
    IF p_name IS NULL OR length(trim(p_name)) = 0 THEN
        RAISE EXCEPTION 'Recipe name is required.';
    END IF;

    IF p_yield_servings IS NULL OR p_yield_servings <= 0 THEN
        RAISE EXCEPTION 'Yield servings must be positive.';
    END IF;

    IF p_items IS NULL
       OR jsonb_typeof(p_items) <> 'array'
       OR jsonb_array_length(p_items) < 1
       OR jsonb_array_length(p_items) > 50
    THEN
        RAISE EXCEPTION 'Recipe must contain 1 to 50 ingredients.';
    END IF;

    -- Create recipe header
    INSERT INTO public.menu_recipes (
        organization_id,
        recipe_code,
        name,
        category,
        description,
        yield_servings,
        created_by
    )
    VALUES (
        v_org_id,
        NULLIF(trim(p_recipe_code), ''),
        trim(p_name),
        NULLIF(trim(p_category), ''),
        NULLIF(trim(p_description), ''),
        p_yield_servings,
        v_user_id
    )
    RETURNING id INTO v_recipe_id;

    -- Create recipe items
    FOR v_item IN
        SELECT value
        FROM jsonb_array_elements(p_items)
    LOOP
        v_ingredient_id :=
            NULLIF(v_item->>'ingredient_id', '')::uuid;

        v_quantity :=
            NULLIF(v_item->>'quantity_base', '')::numeric;

        IF v_ingredient_id IS NULL
           OR v_quantity IS NULL
           OR v_quantity <= 0
        THEN
            RAISE EXCEPTION
                'Each ingredient requires a positive quantity.';
        END IF;

        SELECT i.base_unit_code
        INTO v_base_unit
        FROM public.ingredients i
        WHERE i.id = v_ingredient_id
          AND i.organization_id = v_org_id
          AND i.is_active = true;

        IF NOT FOUND THEN
            RAISE EXCEPTION
                'Ingredient not found or inactive: %',
                v_ingredient_id;
        END IF;

        INSERT INTO public.menu_recipe_items (
            organization_id,
            recipe_id,
            ingredient_id,
            quantity_base,
            base_unit_code,
            notes
        )
        VALUES (
            v_org_id,
            v_recipe_id,
            v_ingredient_id,
            v_quantity,
            v_base_unit,
            NULLIF(trim(v_item->>'notes'), '')
        );

        v_item_count := v_item_count + 1;
    END LOOP;

    RETURN jsonb_build_object(
        'recipe_id', v_recipe_id,
        'name', trim(p_name),
        'items_count', v_item_count
    );
END;
$$;

REVOKE ALL ON FUNCTION public.create_menu_recipe(
    text, text, text, text, numeric, jsonb
)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_menu_recipe(
    text, text, text, text, numeric, jsonb
)
TO authenticated;

COMMIT;

-- =====================================================
-- FINISHED
-- =====================================================
