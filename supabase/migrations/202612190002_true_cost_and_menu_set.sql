BEGIN;

-- Menu costing before the first delivery, and beyond the recipe.
--
--  1. Estimated prices. An ingredient that was never received can carry an estimated price and a note of where it
--     came from. Recipe costs use it only while there is no received price, and label it. Sales recorded with an
--     estimate stay flagged as "cost not complete", so the books never present a guess as a fact.
--  2. True cost per box. What a box needs besides its recipe: bags, stickers, the rubber stamp and its ink, and
--     averaged electricity, water, gas, kitchen paper... Planning figures only. Nothing here is added to the
--     books: bills are still recorded in expenses, so they are never counted twice.
--  3. import_menu_set(): adds a designed set of ingredients (with kilogram / litre as purchase units), subrecipes
--     and menus in one transaction. Whatever the shop already has is kept as it is, so it can be run again.
--
-- Run after 202612080011 (service modes), 202612090012 (walk-in) and 202612090014 (audit log). Safe to run twice.

-- 1. Estimated prices ---------------------------------------------------------------------------
ALTER TABLE public.ingredients
    ADD COLUMN IF NOT EXISTS estimated_unit_cost_base numeric(14,6),
    ADD COLUMN IF NOT EXISTS estimated_cost_note text;

ALTER TABLE public.ingredients
    DROP CONSTRAINT IF EXISTS ingredients_estimated_unit_cost_check,
    DROP CONSTRAINT IF EXISTS ingredients_estimated_cost_note_check;
ALTER TABLE public.ingredients
    ADD CONSTRAINT ingredients_estimated_unit_cost_check
        CHECK (estimated_unit_cost_base > 0 AND estimated_unit_cost_base < 1000000),
    ADD CONSTRAINT ingredients_estimated_cost_note_check
        CHECK (length(estimated_cost_note) <= 300);

COMMENT ON COLUMN public.ingredients.estimated_unit_cost_base IS
    'ราคาประเมินต่อหน่วยฐาน (บาทต่อ g/ml/ชิ้น) ใช้เฉพาะตอนที่ยังไม่เคยรับวัตถุดิบนี้เข้าคลัง';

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
        COALESCE(cur.avg_unit_cost_base, lat.unit_cost_base, g.estimated_unit_cost_base, 0),
        CASE
            WHEN cur.avg_unit_cost_base IS NOT NULL THEN 'current_stock_avg'
            WHEN lat.unit_cost_base IS NOT NULL THEN 'latest_receipt_fallback'
            WHEN g.estimated_unit_cost_base IS NOT NULL THEN 'estimate'
            ELSE 'no_cost_data'
        END,
        round(round(i.raw_quantity_to_deduct_base
            * COALESCE(cur.avg_unit_cost_base, lat.unit_cost_base, g.estimated_unit_cost_base, 0), 40), 2),
        i.item_type
    FROM public.calculate_recipe_ingredients(p_recipe_id, p_service_mode) i
    JOIN public.menu_recipes r ON r.id = p_recipe_id
    JOIN public.ingredients g
      ON g.organization_id = r.organization_id AND g.id = i.ingredient_id
    LEFT JOIN public.ingredient_current_unit_cost cur
      ON cur.organization_id = r.organization_id AND cur.ingredient_id = i.ingredient_id
    LEFT JOIN public.ingredient_latest_unit_cost lat
      ON lat.organization_id = r.organization_id AND lat.ingredient_id = i.ingredient_id
    ORDER BY i.ingredient_name, i.ingredient_id;
$$;

-- save_daily_sales() copies this into the day's record: an estimate counts as "not complete" there.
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
        bool_or(c.cost_source IN ('estimate', 'no_cost_data'))
    FROM public.menu_recipes r
    JOIN public.calculate_recipe_cost(p_recipe_id, p_service_mode) c ON true
    WHERE r.id = p_recipe_id
    GROUP BY r.id, r.name, r.yield_servings;
$$;

-- The same report as before, plus three fields: has_estimated_cost, packaging_cost (part of cost_per_serving) and
-- has_packaging. cost_per_serving is still NULL while an ingredient has no price at all.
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
            CASE WHEN c.missing_lines = 0 THEN c.cost_per_serving END AS cost_per_serving,
            CASE WHEN c.missing_lines = 0 THEN c.packaging_cost END AS packaging_cost,
            c.packaging_lines > 0 AS has_packaging,
            c.estimated_lines > 0 AS has_estimated_cost
        FROM public.menu_recipes r
        CROSS JOIN LATERAL (
            SELECT
                round(sum(l.line_cost) / NULLIF(r.yield_servings, 0), 2) AS cost_per_serving,
                round(COALESCE(sum(l.line_cost) FILTER (WHERE l.item_type = 'packaging'), 0)
                    / NULLIF(r.yield_servings, 0), 2) AS packaging_cost,
                count(*) FILTER (WHERE l.item_type = 'packaging') AS packaging_lines,
                count(*) FILTER (WHERE l.cost_source = 'estimate') AS estimated_lines,
                count(*) FILTER (WHERE l.cost_source = 'no_cost_data') AS missing_lines
            FROM public.calculate_recipe_cost(r.id, p_service_mode) l
        ) c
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

REVOKE ALL ON FUNCTION public.calculate_recipe_cost(uuid, text), public.get_recipe_total_cost(uuid, text),
    public.get_recipe_profit_report(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_recipe_cost(uuid, text), public.get_recipe_total_cost(uuid, text),
    public.get_recipe_profit_report(uuid, text) TO authenticated;

-- 2. True cost per box --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.true_cost_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    -- Named like expenses.description so the audit log can show which item was changed.
    description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 120),
    -- How the price is spread: every box, every order, every month, or over the boxes one purchase lasts for.
    basis text NOT NULL CHECK (basis IN ('box', 'order', 'month', 'uses')),
    -- Cost = price / pack_qty * qty_used, per box, order or month.
    price numeric(12,2) NOT NULL CHECK (price BETWEEN 0 AND 9999999),
    pack_qty numeric(14,3) NOT NULL DEFAULT 1 CHECK (pack_qty > 0),
    qty_used numeric(14,3) NOT NULL DEFAULT 1 CHECK (qty_used > 0),
    -- Boxes, cutlery, sauce cups: a menu that already has packaging in its recipe is not charged a second time.
    skip_if_packaged boolean NOT NULL DEFAULT false,
    is_estimate boolean NOT NULL DEFAULT false,
    is_active boolean NOT NULL DEFAULT true,
    note text CHECK (note IS NULL OR length(note) <= 500),
    created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT true_cost_items_description_unique UNIQUE (organization_id, description)
);

-- NULL = work it out from the sales recorded in the last 30 days.
CREATE TABLE IF NOT EXISTS public.true_cost_settings (
    organization_id uuid PRIMARY KEY,
    boxes_per_month integer CHECK (boxes_per_month BETWEEN 1 AND 1000000),
    boxes_per_order numeric(6,2) CHECK (boxes_per_order BETWEEN 1 AND 1000),
    waste_percent numeric(5,2) NOT NULL DEFAULT 3 CHECK (waste_percent BETWEEN 0 AND 100),
    updated_by uuid DEFAULT auth.uid() REFERENCES auth.users(id),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.true_cost_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.true_cost_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.true_cost_items, public.true_cost_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.true_cost_items, public.true_cost_settings TO authenticated;

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['true_cost_items', 'true_cost_settings']
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_managers', t);
        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR ALL TO authenticated
                USING ((SELECT private.has_org_role(organization_id, ARRAY[''owner'', ''manager'']::text[])))
                WITH CHECK ((SELECT private.has_org_role(organization_id, ARRAY[''owner'', ''manager'']::text[])))',
            t || '_managers', t
        );
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_audit', t);
        EXECUTE format(
            'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I
                FOR EACH ROW EXECUTE FUNCTION private.write_audit_log()',
            t || '_audit', t
        );
    END LOOP;
END;
$$;

-- 3. Adding a designed menu set -----------------------------------------------------------------
-- p_ingredients = [{"key", "ingredient_id" (the shop's own item, or null), "name", "base_unit_code", "item_type",
--                   "category_id", "prep_yield_percentage", "shelf_life_days", "notes",
--                   "estimated_unit_cost_base", "estimated_cost_note", "nutrition": {...} or null}]
-- p_recipes     = [{"code", "recipe_id" (the shop's own recipe, or null), "name", "category", "description",
--                   "yield", "unit", "selling_price", "channel_prices": {"lineman": 129},
--                   "items": [{"key", "quantity", "notes"}],
--                   "components": [{"code", "quantity"}]}]  -- a subrecipe comes before the recipes that use it
--
-- SECURITY INVOKER: every write goes through the same row level security and functions as the pages.
CREATE OR REPLACE FUNCTION public.import_menu_set(p_organization_id uuid, p_ingredients jsonb, p_recipes jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_row jsonb;
    v_id uuid;
    v_unit text;
    v_lines jsonb;
    v_components jsonb;
    v_unknown text;
    v_ingredient_ids jsonb := '{}'::jsonb; -- key -> ingredient id
    v_recipe_ids jsonb := '{}'::jsonb;     -- code -> recipe id
    v_ingredients_added integer := 0;
    v_recipes_added integer := 0;
    v_recipes_kept integer := 0;
BEGIN
    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners and managers can add a menu set.' USING ERRCODE = '42501';
    END IF;

    IF jsonb_typeof(p_ingredients) IS DISTINCT FROM 'array' OR jsonb_typeof(p_recipes) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid menu set.' USING ERRCODE = '22023';
    END IF;

    -- Pressed twice: the second call waits, then finds everything already there.
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('menu-set:' || p_organization_id::text, 0));

    FOR v_row IN SELECT e.value FROM jsonb_array_elements(p_ingredients) AS e
    LOOP
        v_id := nullif(v_row ->> 'ingredient_id', '')::uuid;
        IF v_id IS NULL THEN
            SELECT i.id INTO v_id
            FROM public.ingredients i
            WHERE i.organization_id = p_organization_id AND lower(trim(i.name)) = lower(trim(v_row ->> 'name'))
            LIMIT 1;
        END IF;

        IF v_id IS NULL THEN
            INSERT INTO public.ingredients (
                organization_id, category_id, name, base_unit_code, item_type, prep_yield_percentage, min_stock_qty,
                shelf_life_days, notes, estimated_unit_cost_base, estimated_cost_note, created_by
            ) VALUES (
                p_organization_id, nullif(v_row ->> 'category_id', '')::uuid, trim(v_row ->> 'name'),
                v_row ->> 'base_unit_code', COALESCE(v_row ->> 'item_type', 'food'),
                COALESCE((v_row ->> 'prep_yield_percentage')::numeric, 100), 0,
                (v_row ->> 'shelf_life_days')::integer, nullif(trim(v_row ->> 'notes'), ''),
                (v_row ->> 'estimated_unit_cost_base')::numeric, v_row ->> 'estimated_cost_note', (SELECT auth.uid())
            )
            RETURNING id INTO v_id;
            v_ingredients_added := v_ingredients_added + 1;
        ELSE
            SELECT i.base_unit_code INTO v_unit
            FROM public.ingredients i
            WHERE i.organization_id = p_organization_id AND i.id = v_id;

            IF v_unit IS DISTINCT FROM (v_row ->> 'base_unit_code') THEN
                RAISE EXCEPTION 'Ingredient unit does not match: %', v_row ->> 'name' USING ERRCODE = '22023';
            END IF;

            -- The shop's own item keeps its values. Only an empty estimate is filled in.
            UPDATE public.ingredients i
            SET is_active = true,
                estimated_cost_note = CASE WHEN i.estimated_unit_cost_base IS NULL
                    THEN v_row ->> 'estimated_cost_note' ELSE i.estimated_cost_note END,
                estimated_unit_cost_base = COALESCE(
                    i.estimated_unit_cost_base, (v_row ->> 'estimated_unit_cost_base')::numeric)
            WHERE i.organization_id = p_organization_id AND i.id = v_id
              AND (NOT i.is_active OR i.estimated_unit_cost_base IS NULL);
        END IF;

        -- Bought by the kilogram or litre: without this, receiving accepts grams and millilitres only.
        INSERT INTO public.ingredient_unit_conversions (organization_id, ingredient_id, unit_code, factor_to_base)
        SELECT p_organization_id, v_id, u.code, u.factor_to_base
        FROM public.units u
        JOIN public.units base ON base.code = v_row ->> 'base_unit_code' AND base.dimension = u.dimension
        WHERE u.factor_to_base = 1000
        ON CONFLICT DO NOTHING;

        IF jsonb_typeof(v_row -> 'nutrition') = 'object' THEN
            INSERT INTO public.ingredient_nutrition (
                organization_id, ingredient_id, calories_kcal, protein_g, carbohydrate_g, fat_g, sodium_mg,
                grams_per_piece, source_note
            )
            SELECT p_organization_id, v_id, n.calories_kcal, n.protein_g, n.carbohydrate_g, n.fat_g, n.sodium_mg,
                   n.grams_per_piece, n.source_note
            FROM jsonb_to_record(v_row -> 'nutrition') AS n(
                calories_kcal numeric, protein_g numeric, carbohydrate_g numeric, fat_g numeric, sodium_mg numeric,
                grams_per_piece numeric, source_note text)
            ON CONFLICT (ingredient_id) DO NOTHING;
        END IF;

        v_ingredient_ids := v_ingredient_ids || jsonb_build_object(v_row ->> 'key', v_id);
    END LOOP;

    FOR v_row IN SELECT e.value FROM jsonb_array_elements(p_recipes) WITH ORDINALITY AS e(value, position) ORDER BY e.position
    LOOP
        SELECT r.id INTO v_id
        FROM public.menu_recipes r
        WHERE r.organization_id = p_organization_id
          AND (r.id = nullif(v_row ->> 'recipe_id', '')::uuid OR r.recipe_code = v_row ->> 'code')
        ORDER BY (r.id = nullif(v_row ->> 'recipe_id', '')::uuid) DESC NULLS LAST
        LIMIT 1;

        IF v_id IS NOT NULL THEN
            v_recipes_kept := v_recipes_kept + 1;
        ELSE
            -- Two lines of a recipe can point to one item of the shop (two kinds of rice, one sack): add them up.
            SELECT jsonb_agg(jsonb_build_object(
                       'ingredient_id', l.ingredient_id, 'quantity_base', l.quantity, 'notes', l.notes)),
                   string_agg(l.keys, ', ') FILTER (WHERE l.ingredient_id IS NULL)
            INTO v_lines, v_unknown
            FROM (
                SELECT v_ingredient_ids ->> (x.value ->> 'key') AS ingredient_id,
                       sum((x.value ->> 'quantity')::numeric) AS quantity,
                       string_agg(nullif(trim(x.value ->> 'notes'), ''), '; ') AS notes,
                       string_agg(x.value ->> 'key', ', ') AS keys
                FROM jsonb_array_elements(COALESCE(v_row -> 'items', '[]'::jsonb)) AS x
                GROUP BY 1
            ) l;

            SELECT jsonb_agg(jsonb_build_object(
                       'child_recipe_id', v_recipe_ids ->> (x.value ->> 'code'),
                       'quantity', (x.value ->> 'quantity')::numeric)),
                   concat_ws(', ', v_unknown, string_agg(x.value ->> 'code', ', ')
                       FILTER (WHERE v_recipe_ids ->> (x.value ->> 'code') IS NULL))
            INTO v_components, v_unknown
            FROM jsonb_array_elements(COALESCE(v_row -> 'components', '[]'::jsonb)) AS x;

            IF v_unknown <> '' THEN
                RAISE EXCEPTION 'Menu set refers to unknown items: %', v_unknown USING ERRCODE = '22023';
            END IF;

            v_id := (public.save_menu_recipe(
                NULL, v_row ->> 'name', v_row ->> 'code', v_row ->> 'category', v_row ->> 'description',
                (v_row ->> 'yield')::numeric, v_row ->> 'unit', true,
                COALESCE(v_lines, '[]'::jsonb), COALESCE(v_components, '[]'::jsonb),
                (v_row ->> 'selling_price')::numeric
            ) ->> 'recipe_id')::uuid;

            INSERT INTO public.channel_menu_prices (organization_id, channel, recipe_id, price)
            SELECT p_organization_id, p.key, v_id, p.value::numeric
            FROM jsonb_each_text(COALESCE(v_row -> 'channel_prices', '{}'::jsonb)) AS p;

            v_recipes_added := v_recipes_added + 1;
        END IF;

        v_recipe_ids := v_recipe_ids || jsonb_build_object(v_row ->> 'code', v_id);
    END LOOP;

    RETURN jsonb_build_object(
        'ingredients_added', v_ingredients_added,
        'recipes_added', v_recipes_added,
        'recipes_kept', v_recipes_kept
    );
END;
$$;

REVOKE ALL ON FUNCTION public.import_menu_set(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_menu_set(uuid, jsonb, jsonb) TO authenticated;

COMMIT;
