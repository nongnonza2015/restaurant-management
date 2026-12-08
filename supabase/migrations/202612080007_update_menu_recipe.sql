-- ==========================================================
-- 202612080007 UPDATE MENU RECIPE (atomic edit)
--
-- update_menu_recipe(recipe, name, code, category, description,
--                    yield_servings, is_active, items)
--
-- items: [{ ingredient_id, quantity_base, notes,
--           prep_yield_percentage_override? }]
--   * ingredient already in the recipe → quantity / notes updated
--     (its prep-yield override is kept unless the key is sent)
--   * new ingredient → inserted
--   * ingredient no longer listed → removed from the recipe
--
-- Owner / manager only, same as create_menu_recipe. Past production
-- batches keep their own snapshot and are not affected.
-- Requires 202612080001 (prep_yield_percentage_override). Safe to re-run.
-- ==========================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.update_menu_recipe(
    p_recipe_id uuid,
    p_name text,
    p_recipe_code text,
    p_category text,
    p_description text,
    p_yield_servings numeric,
    p_is_active boolean,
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
    v_item jsonb;
    v_ingredient_id uuid;
    v_quantity numeric(14,3);
    v_override numeric;
    v_base_unit text;
    v_keep uuid[] := ARRAY[]::uuid[];
    v_removed integer;
BEGIN
    v_user_id := (SELECT auth.uid());

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    -- Recipe → organization (lock the row while editing)
    SELECT r.organization_id
    INTO v_org_id
    FROM public.menu_recipes r
    WHERE r.id = p_recipe_id
    FOR UPDATE;

    IF v_org_id IS NULL THEN
        RAISE EXCEPTION 'Recipe not found.';
    END IF;

    IF NOT (
        SELECT private.has_org_role(v_org_id, ARRAY['owner', 'manager']::text[])
    ) THEN
        RAISE EXCEPTION 'Permission denied.';
    END IF;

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

    IF (
        SELECT count(*) <> count(DISTINCT x->>'ingredient_id')
        FROM jsonb_array_elements(p_items) x
    ) THEN
        RAISE EXCEPTION 'Each ingredient can appear only once in a recipe.';
    END IF;

    -- Header
    UPDATE public.menu_recipes
    SET name = trim(p_name),
        recipe_code = NULLIF(trim(p_recipe_code), ''),
        category = NULLIF(trim(p_category), ''),
        description = NULLIF(trim(p_description), ''),
        yield_servings = p_yield_servings,
        is_active = COALESCE(p_is_active, is_active),
        updated_at = now()
    WHERE id = p_recipe_id;

    -- Items: upsert
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
    LOOP
        v_ingredient_id := NULLIF(v_item->>'ingredient_id', '')::uuid;
        v_quantity := NULLIF(v_item->>'quantity_base', '')::numeric;

        IF v_ingredient_id IS NULL OR v_quantity IS NULL OR v_quantity <= 0 THEN
            RAISE EXCEPTION 'Each ingredient requires a positive quantity.';
        END IF;

        SELECT i.base_unit_code
        INTO v_base_unit
        FROM public.ingredients i
        WHERE i.id = v_ingredient_id
          AND i.organization_id = v_org_id;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Ingredient not found: %', v_ingredient_id;
        END IF;

        IF v_item ? 'prep_yield_percentage_override' THEN
            v_override := NULLIF(v_item->>'prep_yield_percentage_override', '')::numeric;
            IF v_override IS NOT NULL AND (v_override <= 0 OR v_override > 100) THEN
                RAISE EXCEPTION 'Prep yield must be between 0 and 100.';
            END IF;
        END IF;

        INSERT INTO public.menu_recipe_items (
            organization_id, recipe_id, ingredient_id,
            quantity_base, base_unit_code, notes,
            prep_yield_percentage_override
        )
        VALUES (
            v_org_id, p_recipe_id, v_ingredient_id,
            v_quantity, v_base_unit, NULLIF(trim(v_item->>'notes'), ''),
            CASE WHEN v_item ? 'prep_yield_percentage_override' THEN v_override END
        )
        ON CONFLICT (organization_id, recipe_id, ingredient_id)
        DO UPDATE SET
            quantity_base = EXCLUDED.quantity_base,
            base_unit_code = EXCLUDED.base_unit_code,
            notes = EXCLUDED.notes,
            prep_yield_percentage_override = CASE
                WHEN v_item ? 'prep_yield_percentage_override'
                    THEN EXCLUDED.prep_yield_percentage_override
                ELSE public.menu_recipe_items.prep_yield_percentage_override
            END;

        v_keep := v_keep || v_ingredient_id;
    END LOOP;

    -- Items: remove the ones no longer listed
    DELETE FROM public.menu_recipe_items
    WHERE organization_id = v_org_id
      AND recipe_id = p_recipe_id
      AND NOT (ingredient_id = ANY (v_keep));

    GET DIAGNOSTICS v_removed = ROW_COUNT;

    RETURN jsonb_build_object(
        'recipe_id', p_recipe_id,
        'items_count', array_length(v_keep, 1),
        'removed_count', v_removed
    );
END;
$$;

REVOKE ALL ON FUNCTION public.update_menu_recipe(
    uuid, text, text, text, text, numeric, boolean, jsonb
)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.update_menu_recipe(
    uuid, text, text, text, text, numeric, boolean, jsonb
)
TO authenticated;

COMMIT;
