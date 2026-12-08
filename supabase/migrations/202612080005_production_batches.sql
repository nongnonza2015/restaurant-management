-- ==========================================================
-- 202612080005 PRODUCTION BATCHES (cook a recipe → deduct stock)
--
-- record_production(warehouse, recipe, servings, notes, request id)
--   1. works out the raw quantity of every ingredient from the recipe,
--      including prep yield (menu_recipe_item_effective_yield logic),
--      scaled by servings / yield_servings
--   2. checks every ingredient has enough non-expired stock first and
--      reports ALL shortages at once (by ingredient name)
--   3. deducts each ingredient with the existing FEFO engine
--      public.issue_stock(..., 'PRODUCTION_OUT', ...)
--   4. records the batch and its real cost (from the lots actually used)
--
-- Everything runs in one transaction: if any ingredient fails, nothing
-- is deducted. Retrying with the same request id returns the first result.
--
-- Requires: 202612040003_stock_movement_fefo.sql (issue_stock),
--           202612080001_prep_yield_and_nutrition.sql (prep_yield columns)
-- ==========================================================

BEGIN;

-- ----------------------------------------------------------
-- 1. TABLES
-- ----------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.production_batches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    organization_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    recipe_id uuid NOT NULL,

    -- Snapshot so history still reads correctly if the recipe is renamed
    recipe_name text NOT NULL,

    servings numeric(14,3) NOT NULL
        CHECK (servings > 0),

    total_cost numeric(14,2) NOT NULL DEFAULT 0
        CHECK (total_cost >= 0),

    notes text,

    idempotency_key uuid NOT NULL,

    created_by uuid NOT NULL
        REFERENCES auth.users(id),

    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT production_batches_org_id_unique
        UNIQUE (organization_id, id),

    CONSTRAINT production_batches_idempotency_unique
        UNIQUE (organization_id, idempotency_key),

    CONSTRAINT production_batches_warehouse_fk
        FOREIGN KEY (organization_id, warehouse_id)
        REFERENCES public.warehouses(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT production_batches_recipe_fk
        FOREIGN KEY (organization_id, recipe_id)
        REFERENCES public.menu_recipes(organization_id, id)
        ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS production_batches_recent_idx
ON public.production_batches (organization_id, created_at DESC);


CREATE TABLE IF NOT EXISTS public.production_batch_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    organization_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    ingredient_id uuid NOT NULL,

    -- Raw quantity taken from stock (after prep yield), base unit
    qty_base numeric(14,3) NOT NULL
        CHECK (qty_base > 0),

    -- Real cost of the lots consumed (FEFO)
    cost numeric(14,2) NOT NULL
        CHECK (cost >= 0),

    issue_id uuid NOT NULL,

    CONSTRAINT production_batch_items_batch_fk
        FOREIGN KEY (organization_id, batch_id)
        REFERENCES public.production_batches(organization_id, id)
        ON DELETE CASCADE,

    CONSTRAINT production_batch_items_ingredient_fk
        FOREIGN KEY (organization_id, ingredient_id)
        REFERENCES public.ingredients(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT production_batch_items_issue_fk
        FOREIGN KEY (organization_id, issue_id)
        REFERENCES public.stock_issue_requests(organization_id, id)
        ON DELETE RESTRICT,

    CONSTRAINT production_batch_items_unique
        UNIQUE (batch_id, ingredient_id)
);

CREATE INDEX IF NOT EXISTS production_batch_items_batch_idx
ON public.production_batch_items (organization_id, batch_id);


-- ----------------------------------------------------------
-- 2. RLS: members can read; writes only through record_production()
-- ----------------------------------------------------------

ALTER TABLE public.production_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_batch_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "production_batches_select_members"
ON public.production_batches;

CREATE POLICY "production_batches_select_members"
ON public.production_batches
FOR SELECT TO authenticated
USING ((SELECT private.is_org_member(organization_id)));

DROP POLICY IF EXISTS "production_batch_items_select_members"
ON public.production_batch_items;

CREATE POLICY "production_batch_items_select_members"
ON public.production_batch_items
FOR SELECT TO authenticated
USING ((SELECT private.is_org_member(organization_id)));

REVOKE ALL ON TABLE
    public.production_batches,
    public.production_batch_items
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE
    public.production_batches,
    public.production_batch_items
TO authenticated;


-- ----------------------------------------------------------
-- 3. RPC
-- ----------------------------------------------------------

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

    v_existing_id uuid;
    v_existing_cost numeric;

    v_batch_id uuid;
    v_item record;
    v_issue jsonb;
    v_issue_id uuid;
    v_line_cost numeric;
    v_total_cost numeric := 0;
    v_item_count integer := 0;

    v_shortages text := '';
    v_reason text;

    v_today date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
BEGIN

    -- 1. Basic checks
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

    -- 2. Warehouse → organization
    SELECT w.organization_id
    INTO v_org_id
    FROM public.warehouses w
    WHERE w.id = p_warehouse_id
      AND w.is_active = true;

    IF v_org_id IS NULL THEN
        RAISE EXCEPTION 'Warehouse not found or inactive.';
    END IF;

    -- 3. Same roles that may issue stock
    IF NOT (
        SELECT private.has_org_role(
            v_org_id,
            ARRAY['owner', 'manager', 'kitchen']::text[]
        )
    ) THEN
        RAISE EXCEPTION 'You do not have permission to record production.';
    END IF;

    -- 4. Recipe
    SELECT r.name, r.yield_servings
    INTO v_recipe_name, v_yield
    FROM public.menu_recipes r
    WHERE r.id = p_recipe_id
      AND r.organization_id = v_org_id
      AND r.is_active = true;

    IF v_recipe_name IS NULL THEN
        RAISE EXCEPTION 'Recipe not found or inactive.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.menu_recipe_items mri
        WHERE mri.organization_id = v_org_id
          AND mri.recipe_id = p_recipe_id
    ) THEN
        RAISE EXCEPTION 'Recipe has no ingredients.';
    END IF;

    -- 5. Idempotency: serialize retries, return the first result
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
            'production:' || v_org_id::text || ':' || p_idempotency_key::text,
            0::bigint
        )
    );

    SELECT b.id, b.total_cost
    INTO v_existing_id, v_existing_cost
    FROM public.production_batches b
    WHERE b.organization_id = v_org_id
      AND b.idempotency_key = p_idempotency_key;

    IF v_existing_id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'batch_id', v_existing_id,
            'total_cost', v_existing_cost,
            'duplicate', true
        );
    END IF;

    -- 6. Check every ingredient first and report all shortages together
    FOR v_item IN
        SELECT
            i.name,
            i.base_unit_code,
            round(
                mri.quantity_base
                / (COALESCE(mri.prep_yield_percentage_override,
                            i.prep_yield_percentage) / 100.0)
                * p_servings / v_yield,
                3
            ) AS need,
            COALESCE((
                SELECT sum(l.remaining_qty_base)
                FROM public.inventory_lots l
                WHERE l.organization_id = v_org_id
                  AND l.warehouse_id = p_warehouse_id
                  AND l.ingredient_id = mri.ingredient_id
                  AND l.remaining_qty_base > 0
                  AND l.expiry_date >= v_today
            ), 0) AS have
        FROM public.menu_recipe_items mri
        JOIN public.ingredients i
          ON i.id = mri.ingredient_id
         AND i.organization_id = v_org_id
        WHERE mri.organization_id = v_org_id
          AND mri.recipe_id = p_recipe_id
        ORDER BY i.name
    LOOP
        IF v_item.need > v_item.have THEN
            v_shortages := v_shortages
                || CASE WHEN v_shortages = '' THEN '' ELSE '; ' END
                || v_item.name
                || ' need ' || trim_scale(v_item.need)::text
                || ' have ' || trim_scale(v_item.have)::text
                || ' ' || v_item.base_unit_code;
        END IF;
    END LOOP;

    IF v_shortages <> '' THEN
        RAISE EXCEPTION 'Insufficient stock for production: %', v_shortages;
    END IF;

    -- 7. Batch header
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
        'ผลิต ' || v_recipe_name || ' × '
        || trim_scale(p_servings)::text || ' ที่',
        500
    );

    -- 8. Deduct each ingredient with the FEFO engine
    FOR v_item IN
        SELECT
            mri.ingredient_id,
            round(
                mri.quantity_base
                / (COALESCE(mri.prep_yield_percentage_override,
                            i.prep_yield_percentage) / 100.0)
                * p_servings / v_yield,
                3
            ) AS need
        FROM public.menu_recipe_items mri
        JOIN public.ingredients i
          ON i.id = mri.ingredient_id
         AND i.organization_id = v_org_id
        WHERE mri.organization_id = v_org_id
          AND mri.recipe_id = p_recipe_id
    LOOP
        -- Tiny quantities can round to 0 for very small batches
        CONTINUE WHEN v_item.need <= 0;

        v_issue := public.issue_stock(
            p_warehouse_id,
            v_item.ingredient_id,
            v_item.need,
            'PRODUCTION_OUT',
            v_reason,
            -- one deterministic request id per (batch request, ingredient)
            pg_catalog.md5(
                p_idempotency_key::text || ':' || v_item.ingredient_id::text
            )::uuid
        );

        v_issue_id := (v_issue->>'issue_id')::uuid;

        SELECT COALESCE(sum(-m.qty_delta_base * m.unit_cost_base), 0)
        INTO v_line_cost
        FROM public.stock_movements m
        WHERE m.organization_id = v_org_id
          AND m.reference_type = 'STOCK_ISSUE'
          AND m.reference_id = v_issue_id;

        v_line_cost := round(v_line_cost, 2);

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

    -- 9. Final cost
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
