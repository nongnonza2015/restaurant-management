BEGIN;

-- =====================================================================
-- 1. Cost analysis report (graphs on /cost-analysis)
-- Purchases come from stock receipts (what money was spent on);
-- usage comes from production batch items (what the kitchen consumed).
-- Packaging is reported as its own group regardless of category.
-- =====================================================================
CREATE OR REPLACE FUNCTION public.get_cost_analysis_report(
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
    v_start timestamptz;
    v_end timestamptz;
    v_report jsonb;
BEGIN
    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners and managers can view reports.' USING ERRCODE = '42501';
    END IF;

    IF p_start_date IS NULL OR p_end_date IS NULL
        OR NOT isfinite(p_start_date) OR NOT isfinite(p_end_date)
        OR p_start_date > p_end_date
    THEN
        RAISE EXCEPTION 'Invalid cost analysis date range.' USING ERRCODE = '22023';
    END IF;

    v_start := p_start_date::timestamp AT TIME ZONE 'Asia/Bangkok';
    v_end := (p_end_date::timestamp + interval '1 day') AT TIME ZONE 'Asia/Bangkok';

    WITH purchase_lines AS (
        SELECT
            ri.total_cost AS amount,
            (r.received_at AT TIME ZONE 'Asia/Bangkok')::date AS day,
            i.name AS ingredient_name,
            CASE
                WHEN i.item_type = 'packaging' THEN 'บรรจุภัณฑ์'
                ELSE COALESCE(c.name, 'ไม่ระบุหมวด')
            END AS category_name,
            COALESCE(s.name, 'ไม่ระบุผู้จำหน่าย') AS supplier_name
        FROM public.stock_receipt_items ri
        JOIN public.stock_receipts r
          ON r.organization_id = ri.organization_id AND r.id = ri.receipt_id
        JOIN public.ingredients i
          ON i.organization_id = ri.organization_id AND i.id = ri.ingredient_id
        LEFT JOIN public.ingredient_categories c
          ON c.organization_id = i.organization_id AND c.id = i.category_id
        LEFT JOIN public.suppliers s
          ON s.organization_id = r.organization_id AND s.id = r.supplier_id
        WHERE ri.organization_id = p_organization_id
          AND r.received_at >= v_start
          AND r.received_at < v_end
    ), usage_lines AS (
        SELECT
            bi.cost AS amount,
            i.name AS ingredient_name,
            CASE
                WHEN i.item_type = 'packaging' THEN 'บรรจุภัณฑ์'
                ELSE COALESCE(c.name, 'ไม่ระบุหมวด')
            END AS category_name
        FROM public.production_batch_items bi
        JOIN public.production_batches b
          ON b.organization_id = bi.organization_id AND b.id = bi.batch_id
        JOIN public.ingredients i
          ON i.organization_id = bi.organization_id AND i.id = bi.ingredient_id
        LEFT JOIN public.ingredient_categories c
          ON c.organization_id = i.organization_id AND c.id = i.category_id
        WHERE bi.organization_id = p_organization_id
          AND b.created_at >= v_start
          AND b.created_at < v_end
    )
    SELECT jsonb_build_object(
        'purchase_total', (SELECT COALESCE(sum(amount), 0) FROM purchase_lines),
        'usage_total', (SELECT COALESCE(sum(amount), 0) FROM usage_lines),
        'purchases_by_category', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('label', g.label, 'value', g.value) ORDER BY g.value DESC, g.label)
            FROM (SELECT category_name AS label, sum(amount) AS value FROM purchase_lines GROUP BY 1) g
        ), '[]'::jsonb),
        'purchases_by_supplier', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('label', g.label, 'value', g.value) ORDER BY g.value DESC, g.label)
            FROM (SELECT supplier_name AS label, sum(amount) AS value FROM purchase_lines GROUP BY 1) g
        ), '[]'::jsonb),
        'purchases_by_ingredient', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('label', g.label, 'value', g.value) ORDER BY g.value DESC, g.label)
            FROM (SELECT ingredient_name AS label, sum(amount) AS value FROM purchase_lines GROUP BY 1) g
        ), '[]'::jsonb),
        'purchases_by_month', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('label', g.label, 'value', g.value) ORDER BY g.label)
            FROM (
                SELECT to_char(date_trunc('month', day::timestamp), 'YYYY-MM-DD') AS label, sum(amount) AS value
                FROM purchase_lines GROUP BY 1
            ) g
        ), '[]'::jsonb),
        'usage_by_category', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('label', g.label, 'value', g.value) ORDER BY g.value DESC, g.label)
            FROM (SELECT category_name AS label, sum(amount) AS value FROM usage_lines GROUP BY 1) g
        ), '[]'::jsonb),
        'usage_by_ingredient', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('label', g.label, 'value', g.value) ORDER BY g.value DESC, g.label)
            FROM (SELECT ingredient_name AS label, sum(amount) AS value FROM usage_lines GROUP BY 1) g
        ), '[]'::jsonb)
    )
    INTO v_report;

    RETURN v_report;
END;
$$;

REVOKE ALL ON FUNCTION public.get_cost_analysis_report(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_cost_analysis_report(uuid, date, date) TO authenticated;

-- =====================================================================
-- 2. Price comparison folders (/price-compare)
-- A folder groups quotes for one kind of product (e.g. "อกไก่") from many
-- sources (Makro, ตลาด, Shopee, a supplier...). Quotes are price snapshots;
-- the app normalises them to price per kg / litre / piece.
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.price_compare_folders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
    description text CHECK (description IS NULL OR length(description) <= 500),
    ingredient_id uuid,
    created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT price_compare_folders_org_id_unique UNIQUE (organization_id, id),
    CONSTRAINT price_compare_folders_ingredient_fk
        FOREIGN KEY (organization_id, ingredient_id)
        REFERENCES public.ingredients (organization_id, id)
        ON DELETE SET NULL (ingredient_id)
);

CREATE TABLE IF NOT EXISTS public.price_quotes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    folder_id uuid NOT NULL,
    source_type text NOT NULL DEFAULT 'other'
        CHECK (source_type IN ('wholesale', 'supermarket', 'market', 'online', 'supplier', 'other')),
    source_name text NOT NULL CHECK (length(trim(source_name)) BETWEEN 1 AND 120),
    product_name text CHECK (product_name IS NULL OR length(product_name) <= 200),
    price numeric(14,2) NOT NULL CHECK (price > 0),
    pack_qty numeric(14,3) NOT NULL CHECK (pack_qty > 0),
    unit_code text NOT NULL REFERENCES public.units(code),
    observed_on date NOT NULL DEFAULT current_date,
    url text CHECK (url IS NULL OR (url ~* '^https?://' AND length(url) <= 1000)),
    note text CHECK (note IS NULL OR length(note) <= 500),
    created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT price_quotes_folder_fk
        FOREIGN KEY (organization_id, folder_id)
        REFERENCES public.price_compare_folders (organization_id, id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS price_compare_folders_org_idx
    ON public.price_compare_folders (organization_id, name);
CREATE INDEX IF NOT EXISTS price_quotes_folder_idx
    ON public.price_quotes (organization_id, folder_id, observed_on DESC);

ALTER TABLE public.price_compare_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.price_quotes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.price_compare_folders, public.price_quotes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.price_compare_folders, public.price_quotes TO authenticated;

-- Everyone in the shop can read and add prices (staff see prices at the market);
-- only owner / manager / purchasing can edit or delete.
DROP POLICY IF EXISTS price_compare_folders_select ON public.price_compare_folders;
CREATE POLICY price_compare_folders_select ON public.price_compare_folders
    FOR SELECT TO authenticated
    USING ((SELECT private.is_org_member(organization_id)));

DROP POLICY IF EXISTS price_compare_folders_insert ON public.price_compare_folders;
CREATE POLICY price_compare_folders_insert ON public.price_compare_folders
    FOR INSERT TO authenticated
    WITH CHECK ((SELECT private.is_org_member(organization_id)) AND created_by = (SELECT auth.uid()));

DROP POLICY IF EXISTS price_compare_folders_update ON public.price_compare_folders;
CREATE POLICY price_compare_folders_update ON public.price_compare_folders
    FOR UPDATE TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager', 'purchasing']::text[])))
    WITH CHECK ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager', 'purchasing']::text[])));

DROP POLICY IF EXISTS price_compare_folders_delete ON public.price_compare_folders;
CREATE POLICY price_compare_folders_delete ON public.price_compare_folders
    FOR DELETE TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager', 'purchasing']::text[])));

DROP POLICY IF EXISTS price_quotes_select ON public.price_quotes;
CREATE POLICY price_quotes_select ON public.price_quotes
    FOR SELECT TO authenticated
    USING ((SELECT private.is_org_member(organization_id)));

DROP POLICY IF EXISTS price_quotes_insert ON public.price_quotes;
CREATE POLICY price_quotes_insert ON public.price_quotes
    FOR INSERT TO authenticated
    WITH CHECK ((SELECT private.is_org_member(organization_id)) AND created_by = (SELECT auth.uid()));

DROP POLICY IF EXISTS price_quotes_update ON public.price_quotes;
CREATE POLICY price_quotes_update ON public.price_quotes
    FOR UPDATE TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager', 'purchasing']::text[])))
    WITH CHECK ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager', 'purchasing']::text[])));

DROP POLICY IF EXISTS price_quotes_delete ON public.price_quotes;
CREATE POLICY price_quotes_delete ON public.price_quotes
    FOR DELETE TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager', 'purchasing']::text[])));

COMMIT;
