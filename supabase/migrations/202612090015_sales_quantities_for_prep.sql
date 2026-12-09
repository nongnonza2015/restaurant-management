BEGIN;

-- Quantities sold per menu per day, with no prices and no costs.
--
-- The sales tables are owner/manager only (they hold money). The kitchen and purchasing staff still need to
-- know how many plates are usually sold so they can prepare and buy the right amount, so this function
-- hands out the counts and nothing else. Used by the "แผนเตรียมของ" page.
--
-- Run after 202612090002. Safe to run twice.

CREATE OR REPLACE FUNCTION public.get_sales_quantities(
    p_organization_id uuid,
    p_start_date date,
    p_end_date date
)
RETURNS TABLE (sale_date date, recipe_id uuid, recipe_name text, quantity bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF (SELECT auth.uid()) IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT COALESCE(private.has_org_role(
        p_organization_id, ARRAY['owner', 'manager', 'purchasing', 'kitchen']::text[]), false)
    THEN
        RAISE EXCEPTION 'Not a member of this shop.' USING ERRCODE = '42501';
    END IF;

    IF p_start_date IS NULL OR p_end_date IS NULL
        OR NOT isfinite(p_start_date) OR NOT isfinite(p_end_date)
        OR p_start_date > p_end_date OR p_end_date - p_start_date > 92
    THEN
        RAISE EXCEPTION 'Invalid date range.' USING ERRCODE = '22023';
    END IF;

    RETURN QUERY
    SELECT s.sale_date, i.recipe_id, max(i.recipe_name), sum(i.quantity)::bigint
    FROM public.daily_sales_summaries s
    JOIN public.daily_sales_items i
      ON i.organization_id = s.organization_id AND i.summary_id = s.id
    WHERE s.organization_id = p_organization_id
      AND s.sale_date BETWEEN p_start_date AND p_end_date
    GROUP BY s.sale_date, i.recipe_id
    ORDER BY s.sale_date, i.recipe_id;
END;
$$;

REVOKE ALL ON FUNCTION public.get_sales_quantities(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sales_quantities(uuid, date, date) TO authenticated;

COMMIT;
