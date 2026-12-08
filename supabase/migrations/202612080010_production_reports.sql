BEGIN;

-- Keep the existing recipe total callable with an empty search path.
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
    SELECT
        r.id,
        r.name,
        r.yield_servings,
        round(sum(c.line_cost), 2),
        round(sum(c.line_cost) / NULLIF(r.yield_servings, 0), 2),
        bool_or(c.cost_source = 'no_cost_data')
    FROM public.menu_recipes r
    JOIN public.calculate_recipe_cost(p_recipe_id) c ON true
    WHERE r.id = p_recipe_id
    GROUP BY r.id, r.name, r.yield_servings;
$$;

-- The date filter uses Bangkok midnights and keeps the timestamp index usable.
-- Totals come from the historical cost recorded on each production batch.
CREATE OR REPLACE FUNCTION public.get_production_cost_report(
    p_organization_id uuid,
    p_start_date date,
    p_end_date date
)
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

    IF p_start_date IS NULL OR p_end_date IS NULL
        OR NOT isfinite(p_start_date) OR NOT isfinite(p_end_date)
        OR p_start_date > p_end_date
    THEN
        RAISE EXCEPTION 'Invalid production report date range.' USING ERRCODE = '22023';
    END IF;

    WITH daily AS (
        SELECT
            (b.created_at AT TIME ZONE 'Asia/Bangkok')::date AS period_start,
            count(*) AS batch_count,
            sum(b.servings) AS servings,
            sum(b.total_cost) AS total_cost
        FROM public.production_batches b
        WHERE b.organization_id = p_organization_id
          AND b.created_at >= (p_start_date::timestamp AT TIME ZONE 'Asia/Bangkok')
          AND b.created_at < ((p_end_date::timestamp + interval '1 day') AT TIME ZONE 'Asia/Bangkok')
        GROUP BY 1
    ), monthly AS (
        SELECT
            date_trunc('month', d.period_start::timestamp)::date AS period_start,
            sum(d.batch_count) AS batch_count,
            sum(d.servings) AS servings,
            sum(d.total_cost) AS total_cost
        FROM daily d
        GROUP BY 1
    )
    SELECT jsonb_build_object(
        'batch_count', COALESCE(sum(d.batch_count), 0),
        'servings', COALESCE(sum(d.servings), 0),
        'total_cost', COALESCE(sum(d.total_cost), 0),
        'daily', COALESCE(jsonb_agg(to_jsonb(d) ORDER BY d.period_start DESC), '[]'::jsonb),
        'monthly', COALESCE(
            (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.period_start DESC) FROM monthly m),
            '[]'::jsonb
        )
    )
    INTO v_report
    FROM daily d;

    RETURN v_report;
END;
$$;

-- Menu profit is an estimate per serving at the currently configured price.
-- An incomplete ingredient cost stays null so the menu never ranks as profitable by default.
CREATE OR REPLACE FUNCTION public.get_recipe_profit_report(p_organization_id uuid)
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

    WITH menu_costs AS (
        SELECT
            r.id AS recipe_id,
            r.name AS recipe_name,
            r.selling_price,
            CASE WHEN c.has_missing_cost_data = false THEN c.cost_per_serving END AS cost_per_serving
        FROM public.menu_recipes r
        LEFT JOIN LATERAL public.get_recipe_total_cost(r.id) c ON true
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

REVOKE ALL ON FUNCTION
    public.get_production_cost_report(uuid, date, date),
    public.get_recipe_profit_report(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.get_production_cost_report(uuid, date, date),
    public.get_recipe_profit_report(uuid)
TO authenticated;

COMMIT;
