-- ==========================================================
-- Make recipe-costing views respect row level security
--
-- Views in Postgres run with the privileges of their owner by default,
-- which bypasses RLS on inventory_lots / menu_recipe_items / ingredients.
-- Any signed-in user (or anon) could read every organization's unit costs
-- and recipe quantities through the API. security_invoker = true makes the
-- views run as the caller, so the existing "members only" policies apply.
-- calculate_recipe_cost / get_recipe_total_cost are plain SQL functions
-- (SECURITY INVOKER), so they become org-scoped automatically.
--
-- Does not change any data. Safe to re-run.
-- ==========================================================

BEGIN;

ALTER VIEW public.ingredient_current_unit_cost
SET (security_invoker = true);

ALTER VIEW public.ingredient_latest_unit_cost
SET (security_invoker = true);

ALTER VIEW public.menu_recipe_item_effective_yield
SET (security_invoker = true);


-- Signed-out visitors have no reason to see costs at all.
REVOKE ALL ON TABLE
    public.ingredient_current_unit_cost,
    public.ingredient_latest_unit_cost,
    public.menu_recipe_item_effective_yield
FROM PUBLIC, anon;

GRANT SELECT ON TABLE
    public.ingredient_current_unit_cost,
    public.ingredient_latest_unit_cost,
    public.menu_recipe_item_effective_yield
TO authenticated;

REVOKE ALL ON FUNCTION public.calculate_recipe_cost(uuid)
FROM PUBLIC, anon;

REVOKE ALL ON FUNCTION public.get_recipe_total_cost(uuid)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.calculate_recipe_cost(uuid)
TO authenticated;

GRANT EXECUTE ON FUNCTION public.get_recipe_total_cost(uuid)
TO authenticated;

COMMIT;
