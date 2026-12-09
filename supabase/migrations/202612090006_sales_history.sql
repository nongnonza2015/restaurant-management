BEGIN;

ALTER TABLE public.daily_sales_items ADD COLUMN has_missing_cost boolean NOT NULL DEFAULT false;

-- Legacy days only tracked missing costs at day level. Carry the warning
-- forward conservatively until line-level flags are captured for new sales.
UPDATE public.daily_sales_items i
SET has_missing_cost = true
FROM public.daily_sales_summaries s
WHERE i.organization_id = s.organization_id AND i.summary_id = s.id
  AND (s.has_missing_cost OR i.cost_per_serving IS NULL);

-- Keep the saved GP and per-menu costs when revising a recorded day's payout.
CREATE OR REPLACE FUNCTION public.save_daily_sales(
    p_organization_id uuid,
    p_channel text,
    p_sale_date date,
    p_order_count integer,
    p_shop_discount numeric,
    p_payout_amount numeric,
    p_note text,
    p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user uuid := (SELECT auth.uid());
    v_gp numeric;
    v_summary_id uuid;
    v_item jsonb;
    v_recipe public.menu_recipes%ROWTYPE;
    v_previous_id uuid;
    v_previous_items jsonb := '{}'::jsonb;
    v_previous_item jsonb;
    v_recipe_name text;
    v_qty integer;
    v_price numeric;
    v_cost_per_serving numeric;
    v_cost_missing boolean;
    v_gross numeric := 0;
    v_food_cost numeric := 0;
    v_missing boolean := false;
    v_net numeric;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners and managers can record sales.' USING ERRCODE = '42501';
    END IF;

    IF p_channel IS NULL OR p_channel NOT IN ('lineman', 'grab')
        OR p_sale_date IS NULL OR NOT isfinite(p_sale_date)
        OR p_sale_date > (now() AT TIME ZONE 'Asia/Bangkok')::date
        OR p_order_count IS NULL OR p_order_count NOT BETWEEN 0 AND 100000
        OR p_shop_discount IS NULL OR p_shop_discount NOT BETWEEN 0 AND 99999999
        OR (p_payout_amount IS NOT NULL AND p_payout_amount NOT BETWEEN 0 AND 99999999)
        OR (p_note IS NOT NULL AND length(p_note) > 500)
        OR p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 500
    THEN
        RAISE EXCEPTION 'Invalid daily sales.' USING ERRCODE = '22023';
    END IF;

    -- Serialise saves of the same app/day.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text || p_channel || p_sale_date::text, 0));

    SELECT s.id, s.gp_percent INTO v_previous_id, v_gp
    FROM public.daily_sales_summaries s
    WHERE s.organization_id = p_organization_id AND s.channel = p_channel AND s.sale_date = p_sale_date;

    IF jsonb_array_length(p_items) = 0 AND p_order_count = 0 AND p_shop_discount = 0 AND p_payout_amount IS NULL THEN
        DELETE FROM public.daily_sales_summaries WHERE id = v_previous_id;
        RETURN jsonb_build_object('cleared', true);
    END IF;

    IF v_previous_id IS NULL THEN
        SELECT s.gp_percent INTO v_gp
        FROM public.sales_channel_settings s
        WHERE s.organization_id = p_organization_id AND s.channel = p_channel;
        v_gp := COALESCE(v_gp, 0);
    ELSE
        SELECT COALESCE(jsonb_object_agg(i.recipe_id, to_jsonb(i)), '{}'::jsonb)
        INTO v_previous_items
        FROM public.daily_sales_items i
        WHERE i.organization_id = p_organization_id AND i.summary_id = v_previous_id;
    END IF;

    INSERT INTO public.daily_sales_summaries (
        organization_id, channel, sale_date, order_count, shop_discount, gp_percent,
        payout_amount, note, created_by
    ) VALUES (
        p_organization_id, p_channel, p_sale_date, p_order_count, round(p_shop_discount, 2), v_gp,
        round(p_payout_amount, 2), nullif(trim(p_note), ''), v_user
    )
    ON CONFLICT (organization_id, channel, sale_date) DO UPDATE
    SET order_count = EXCLUDED.order_count,
        shop_discount = EXCLUDED.shop_discount,
        payout_amount = EXCLUDED.payout_amount,
        note = EXCLUDED.note
    RETURNING id INTO v_summary_id;

    DELETE FROM public.daily_sales_items WHERE organization_id = p_organization_id AND summary_id = v_summary_id;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        BEGIN
            v_qty := (v_item ->> 'quantity')::integer;
            v_price := round((v_item ->> 'unit_price')::numeric, 2);
        EXCEPTION WHEN others THEN
            RAISE EXCEPTION 'Invalid sales item.' USING ERRCODE = '22023';
        END;

        IF v_qty IS NULL OR v_qty NOT BETWEEN 1 AND 100000 OR v_price IS NULL OR v_price NOT BETWEEN 0 AND 999999 THEN
            RAISE EXCEPTION 'Invalid sales item.' USING ERRCODE = '22023';
        END IF;

        SELECT r.* INTO v_recipe
        FROM public.menu_recipes r
        WHERE r.organization_id = p_organization_id
          AND r.id = (v_item ->> 'recipe_id')::uuid;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Menu not found.' USING ERRCODE = '22023';
        END IF;

        v_previous_item := v_previous_items -> v_recipe.id::text;
        IF v_previous_item IS NOT NULL THEN
            v_recipe_name := v_previous_item ->> 'recipe_name';
            v_cost_per_serving := (v_previous_item ->> 'cost_per_serving')::numeric;
            v_cost_missing := (v_previous_item ->> 'has_missing_cost')::boolean;
        ELSE
            IF NOT v_recipe.is_active THEN
                RAISE EXCEPTION 'Menu is inactive.' USING ERRCODE = '22023';
            END IF;
            v_recipe_name := v_recipe.name;
            SELECT c.cost_per_serving, c.has_missing_cost_data
            INTO v_cost_per_serving, v_cost_missing
            FROM public.get_recipe_total_cost(v_recipe.id, 'takeaway') c;
        END IF;

        v_cost_missing := v_cost_per_serving IS NULL OR COALESCE(v_cost_missing, true);
        v_missing := v_missing OR v_cost_missing;

        INSERT INTO public.daily_sales_items (
            organization_id, summary_id, recipe_id, recipe_name, quantity, unit_price, cost_per_serving, has_missing_cost
        ) VALUES (
            p_organization_id, v_summary_id, v_recipe.id, v_recipe_name, v_qty, v_price, v_cost_per_serving, v_cost_missing
        );

        v_gross := v_gross + v_qty * v_price;
        v_food_cost := v_food_cost + v_qty * COALESCE(v_cost_per_serving, 0);
    END LOOP;

    v_net := COALESCE(round(p_payout_amount, 2), round(v_gross - p_shop_discount - v_gross * v_gp / 100, 2));

    UPDATE public.daily_sales_summaries
    SET gross_amount = round(v_gross, 2),
        food_cost = round(v_food_cost, 2),
        has_missing_cost = v_missing,
        net_received = v_net,
        updated_at = now()
    WHERE id = v_summary_id;

    RETURN jsonb_build_object(
        'summary_id', v_summary_id,
        'gross_amount', round(v_gross, 2),
        'net_received', v_net,
        'food_cost', round(v_food_cost, 2),
        'has_missing_cost', v_missing
    );
END;
$$;

COMMIT;
