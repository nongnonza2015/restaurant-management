-- Marketing: promotion periods (to measure their effect) and app rating history.
-- Owners and managers only. Safe to run more than once.

BEGIN;

CREATE TABLE IF NOT EXISTS public.promotions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
    -- NULL = every app
    channel text CHECK (channel IS NULL OR channel IN ('lineman', 'grab', 'shopee')),
    kind text NOT NULL DEFAULT 'discount'
        CHECK (kind IN ('discount', 'ads', 'free_delivery', 'bundle', 'new_menu', 'other')),
    start_date date NOT NULL,
    end_date date NOT NULL,
    note text CHECK (note IS NULL OR length(note) <= 500),
    created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (end_date >= start_date AND end_date - start_date <= 366)
);

CREATE INDEX IF NOT EXISTS promotions_org_dates_idx
    ON public.promotions (organization_id, start_date DESC);

CREATE TABLE IF NOT EXISTS public.channel_ratings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    channel text NOT NULL CHECK (channel IN ('lineman', 'grab', 'shopee')),
    rated_on date NOT NULL,
    rating numeric(3,2) NOT NULL CHECK (rating >= 0 AND rating <= 5),
    review_count integer CHECK (review_count IS NULL OR review_count BETWEEN 0 AND 10000000),
    note text CHECK (note IS NULL OR length(note) <= 500),
    created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT channel_ratings_day_unique UNIQUE (organization_id, channel, rated_on)
);

ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_ratings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.promotions, public.channel_ratings FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.promotions, public.channel_ratings TO authenticated;
-- created_by / created_at are always set by the database.
GRANT INSERT (organization_id, name, channel, kind, start_date, end_date, note) ON public.promotions TO authenticated;
GRANT UPDATE (name, channel, kind, start_date, end_date, note) ON public.promotions TO authenticated;
GRANT INSERT (organization_id, channel, rated_on, rating, review_count, note) ON public.channel_ratings TO authenticated;
GRANT UPDATE (rating, review_count, note) ON public.channel_ratings TO authenticated;

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['promotions', 'channel_ratings']
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_managers', t);
        EXECUTE format(
            'CREATE POLICY %I ON public.%I FOR ALL TO authenticated
                USING ((SELECT private.has_org_role(organization_id, ARRAY[''owner'', ''manager'']::text[])))
                WITH CHECK ((SELECT private.has_org_role(organization_id, ARRAY[''owner'', ''manager'']::text[])))',
            t || '_managers', t
        );
    END LOOP;
END;
$$;

COMMIT;
