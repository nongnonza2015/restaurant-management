BEGIN;

-- A dated selling price for one menu item and sales channel.
-- The exclusion constraint prevents overlapping dates even when two users save together.
SET LOCAL search_path = pg_catalog;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- Resolve the installed operator classes without moving an existing extension.
DO $$
BEGIN
    PERFORM set_config('search_path', format('pg_catalog, %I', n.nspname), true)
    FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'btree_gist';
END;
$$;

CREATE TABLE IF NOT EXISTS public.menu_price_promotions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    recipe_id uuid NOT NULL,
    channel text NOT NULL CHECK (channel IN ('lineman', 'grab', 'shopee', 'walkin')),
    start_date date NOT NULL,
    end_date date NOT NULL,
    price numeric(12,2) NOT NULL CHECK (price BETWEEN 0 AND 999999),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT menu_price_promotions_recipe_fk FOREIGN KEY (organization_id, recipe_id)
        REFERENCES public.menu_recipes (organization_id, id) ON DELETE CASCADE,
    CONSTRAINT menu_price_promotions_valid_period
        CHECK (isfinite(start_date) AND isfinite(end_date) AND end_date >= start_date),
    CONSTRAINT menu_price_promotions_no_overlap
        EXCLUDE USING gist (
            organization_id WITH =,
            channel WITH =,
            recipe_id WITH =,
            daterange(start_date, end_date, '[]') WITH &&
        )
);

CREATE INDEX IF NOT EXISTS menu_price_promotions_sales_lookup_idx
    ON public.menu_price_promotions (organization_id, channel, start_date DESC);

ALTER TABLE public.menu_price_promotions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.menu_price_promotions FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.menu_price_promotions TO authenticated;
GRANT INSERT (organization_id, recipe_id, channel, start_date, end_date, price)
    ON public.menu_price_promotions TO authenticated;
GRANT UPDATE (recipe_id, channel, start_date, end_date, price)
    ON public.menu_price_promotions TO authenticated;

DROP POLICY IF EXISTS menu_price_promotions_managers ON public.menu_price_promotions;
CREATE POLICY menu_price_promotions_managers ON public.menu_price_promotions
    FOR ALL TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager']::text[])))
    WITH CHECK ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager']::text[])));

COMMIT;
