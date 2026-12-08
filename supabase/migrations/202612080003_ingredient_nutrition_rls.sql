-- ==========================================================
-- RLS policies for ingredient_nutrition
-- (closes the TODO left in 202612080001_prep_yield_and_nutrition.sql)
--
-- Read  : any member of the organization
-- Write : owner / manager / purchasing (same roles that can edit
--         ingredients in app/ingredients/page.tsx)
-- Rows must belong to the same organization as their ingredient.
--
-- Safe to re-run: policies are dropped before being created.
-- ==========================================================

BEGIN;

ALTER TABLE public.ingredient_nutrition
ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ingredient_nutrition_select_members"
ON public.ingredient_nutrition;

DROP POLICY IF EXISTS "ingredient_nutrition_insert_managers"
ON public.ingredient_nutrition;

DROP POLICY IF EXISTS "ingredient_nutrition_update_managers"
ON public.ingredient_nutrition;

DROP POLICY IF EXISTS "ingredient_nutrition_delete_managers"
ON public.ingredient_nutrition;


CREATE POLICY "ingredient_nutrition_select_members"
ON public.ingredient_nutrition
FOR SELECT TO authenticated
USING (
    (SELECT private.is_org_member(organization_id))
);


CREATE POLICY "ingredient_nutrition_insert_managers"
ON public.ingredient_nutrition
FOR INSERT TO authenticated
WITH CHECK (
    (SELECT private.has_org_role(
        organization_id,
        ARRAY['owner', 'manager', 'purchasing']::text[]
    ))
    AND EXISTS (
        SELECT 1
        FROM public.ingredients i
        WHERE i.id = ingredient_id
          AND i.organization_id = ingredient_nutrition.organization_id
    )
);


CREATE POLICY "ingredient_nutrition_update_managers"
ON public.ingredient_nutrition
FOR UPDATE TO authenticated
USING (
    (SELECT private.has_org_role(
        organization_id,
        ARRAY['owner', 'manager', 'purchasing']::text[]
    ))
)
WITH CHECK (
    (SELECT private.has_org_role(
        organization_id,
        ARRAY['owner', 'manager', 'purchasing']::text[]
    ))
    AND EXISTS (
        SELECT 1
        FROM public.ingredients i
        WHERE i.id = ingredient_id
          AND i.organization_id = ingredient_nutrition.organization_id
    )
);


CREATE POLICY "ingredient_nutrition_delete_managers"
ON public.ingredient_nutrition
FOR DELETE TO authenticated
USING (
    (SELECT private.has_org_role(
        organization_id,
        ARRAY['owner', 'manager', 'purchasing']::text[]
    ))
);


REVOKE ALL ON TABLE public.ingredient_nutrition
FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE public.ingredient_nutrition
TO authenticated;

COMMIT;
