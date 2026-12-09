BEGIN;

-- Requires 202612080011_service_mode_packaging.sql (get_recipe_total_cost with service mode).
-- Lablarr sells only through delivery apps, so food cost uses the takeaway recipe cost.

-- =====================================================================
-- 1. Delivery app settings: GP % per app and menu price per app
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.sales_channel_settings (
    organization_id uuid NOT NULL,
    channel text NOT NULL CHECK (channel IN ('lineman', 'grab')),
    gp_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (gp_percent BETWEEN 0 AND 100),
    is_active boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, channel)
);

CREATE TABLE IF NOT EXISTS public.channel_menu_prices (
    organization_id uuid NOT NULL,
    channel text NOT NULL CHECK (channel IN ('lineman', 'grab')),
    recipe_id uuid NOT NULL,
    price numeric(12,2) NOT NULL CHECK (price >= 0 AND price <= 999999),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, channel, recipe_id),
    CONSTRAINT channel_menu_prices_recipe_fk
        FOREIGN KEY (organization_id, recipe_id)
        REFERENCES public.menu_recipes (organization_id, id)
        ON DELETE CASCADE
);

-- =====================================================================
-- 2. Daily sales: one summary per app per day + one line per menu
-- Snapshots (GP %, price, cost per serving) keep history correct when
-- settings or recipes change later.
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.daily_sales_summaries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    channel text NOT NULL CHECK (channel IN ('lineman', 'grab')),
    sale_date date NOT NULL,
    order_count integer NOT NULL DEFAULT 0 CHECK (order_count BETWEEN 0 AND 100000),
    gross_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (gross_amount >= 0),
    shop_discount numeric(14,2) NOT NULL DEFAULT 0 CHECK (shop_discount >= 0),
    gp_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (gp_percent BETWEEN 0 AND 100),
    -- What the app actually paid out, if known. Otherwise estimated from GP %.
    payout_amount numeric(14,2) CHECK (payout_amount IS NULL OR payout_amount >= 0),
    net_received numeric(14,2) NOT NULL DEFAULT 0,
    food_cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (food_cost >= 0),
    has_missing_cost boolean NOT NULL DEFAULT false,
    note text CHECK (note IS NULL OR length(note) <= 500),
    created_by uuid NOT NULL REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT daily_sales_summaries_org_id_unique UNIQUE (organization_id, id),
    CONSTRAINT daily_sales_summaries_day_unique UNIQUE (organization_id, channel, sale_date)
);

CREATE TABLE IF NOT EXISTS public.daily_sales_items (
    organization_id uuid NOT NULL,
    summary_id uuid NOT NULL,
    recipe_id uuid NOT NULL,
    recipe_name text NOT NULL,
    quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 100000),
    unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
    cost_per_serving numeric(12,2),
    PRIMARY KEY (organization_id, summary_id, recipe_id),
    CONSTRAINT daily_sales_items_summary_fk
        FOREIGN KEY (organization_id, summary_id)
        REFERENCES public.daily_sales_summaries (organization_id, id)
        ON DELETE CASCADE,
    CONSTRAINT daily_sales_items_recipe_fk
        FOREIGN KEY (organization_id, recipe_id)
        REFERENCES public.menu_recipes (organization_id, id)
        ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS daily_sales_summaries_date_idx
    ON public.daily_sales_summaries (organization_id, sale_date);

-- =====================================================================
-- 3. Expenses (management accounting, no VAT split)
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.expenses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    expense_date date NOT NULL,
    category text NOT NULL CHECK (category IN (
        'rent', 'utilities', 'gas', 'labor', 'marketing', 'equipment', 'transport', 'fees', 'other'
    )),
    description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 200),
    amount numeric(14,2) NOT NULL CHECK (amount > 0 AND amount <= 99999999),
    note text CHECK (note IS NULL OR length(note) <= 500),
    created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS expenses_date_idx ON public.expenses (organization_id, expense_date);

-- =====================================================================
-- 4. Row level security: money data is for owners and managers only
-- =====================================================================
ALTER TABLE public.sales_channel_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_menu_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_sales_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_sales_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
    public.sales_channel_settings, public.channel_menu_prices,
    public.daily_sales_summaries, public.daily_sales_items, public.expenses
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.sales_channel_settings, public.channel_menu_prices, public.expenses
TO authenticated;
-- Sales are written only through save_daily_sales().
GRANT SELECT ON TABLE public.daily_sales_summaries, public.daily_sales_items TO authenticated;

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['sales_channel_settings', 'channel_menu_prices', 'expenses',
                             'daily_sales_summaries', 'daily_sales_items']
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

-- =====================================================================
-- 5. save_daily_sales: replace one app's sales for one day, atomically
-- p_items = [{"recipe_id": uuid, "quantity": int, "unit_price": numeric}, ...]
-- Empty items and zero orders clears that day.
-- =====================================================================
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

    DELETE FROM public.daily_sales_summaries
    WHERE organization_id = p_organization_id AND channel = p_channel AND sale_date = p_sale_date;

    IF jsonb_array_length(p_items) = 0 AND p_order_count = 0 AND p_shop_discount = 0 AND p_payout_amount IS NULL THEN
        RETURN jsonb_build_object('cleared', true);
    END IF;

    SELECT s.gp_percent INTO v_gp
    FROM public.sales_channel_settings s
    WHERE s.organization_id = p_organization_id AND s.channel = p_channel;
    v_gp := COALESCE(v_gp, 0);

    INSERT INTO public.daily_sales_summaries (
        organization_id, channel, sale_date, order_count, shop_discount, gp_percent,
        payout_amount, note, created_by
    ) VALUES (
        p_organization_id, p_channel, p_sale_date, p_order_count, round(p_shop_discount, 2), v_gp,
        round(p_payout_amount, 2), nullif(trim(p_note), ''), v_user
    )
    RETURNING id INTO v_summary_id;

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

        v_cost_per_serving := NULL;
        v_cost_missing := NULL;
        SELECT c.cost_per_serving, c.has_missing_cost_data
        INTO v_cost_per_serving, v_cost_missing
        FROM public.get_recipe_total_cost(v_recipe.id, 'takeaway') c;

        IF v_cost_per_serving IS NULL OR COALESCE(v_cost_missing, true) THEN
            v_missing := true;
        END IF;

        INSERT INTO public.daily_sales_items (
            organization_id, summary_id, recipe_id, recipe_name, quantity, unit_price, cost_per_serving
        ) VALUES (
            p_organization_id, v_summary_id, v_recipe.id, v_recipe.name, v_qty, v_price, v_cost_per_serving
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

REVOKE ALL ON FUNCTION public.save_daily_sales(uuid, text, date, integer, numeric, numeric, text, jsonb)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_daily_sales(uuid, text, date, integer, numeric, numeric, text, jsonb)
    TO authenticated;

-- =====================================================================
-- 6. get_finance_report: profit & loss + data for the charts on /finance
-- app_fees = gross - shop discount - money received (GP and other app charges)
-- =====================================================================
CREATE OR REPLACE FUNCTION public.get_finance_report(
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
        RAISE EXCEPTION 'Invalid finance report date range.' USING ERRCODE = '22023';
    END IF;

    WITH s AS (
        SELECT d.*, d.gross_amount - d.shop_discount - d.net_received AS app_fees
        FROM public.daily_sales_summaries d
        WHERE d.organization_id = p_organization_id
          AND d.sale_date BETWEEN p_start_date AND p_end_date
    ), items AS (
        SELECT
            i.recipe_name,
            i.quantity,
            i.quantity * i.unit_price AS gross,
            i.quantity * COALESCE(i.cost_per_serving, 0) AS food_cost,
            -- share of the day's money actually received, allocated by line value
            CASE WHEN s.gross_amount > 0
                THEN i.quantity * i.unit_price * s.net_received / s.gross_amount
                ELSE 0 END AS net
        FROM public.daily_sales_items i
        JOIN s ON s.organization_id = i.organization_id AND s.id = i.summary_id
    ), e AS (
        SELECT x.*
        FROM public.expenses x
        WHERE x.organization_id = p_organization_id
          AND x.expense_date BETWEEN p_start_date AND p_end_date
    ), months AS (
        SELECT date_trunc('month', s.sale_date::timestamp)::date AS m FROM s
        UNION
        SELECT date_trunc('month', e.expense_date::timestamp)::date FROM e
    ), monthly AS (
        SELECT
            mo.m AS period_start,
            COALESCE((SELECT sum(gross_amount) FROM s WHERE date_trunc('month', s.sale_date::timestamp)::date = mo.m), 0) AS gross_sales,
            COALESCE((SELECT sum(shop_discount) FROM s WHERE date_trunc('month', s.sale_date::timestamp)::date = mo.m), 0) AS shop_discount,
            COALESCE((SELECT sum(app_fees) FROM s WHERE date_trunc('month', s.sale_date::timestamp)::date = mo.m), 0) AS app_fees,
            COALESCE((SELECT sum(net_received) FROM s WHERE date_trunc('month', s.sale_date::timestamp)::date = mo.m), 0) AS net_received,
            COALESCE((SELECT sum(food_cost) FROM s WHERE date_trunc('month', s.sale_date::timestamp)::date = mo.m), 0) AS food_cost,
            COALESCE((SELECT sum(amount) FROM e WHERE date_trunc('month', e.expense_date::timestamp)::date = mo.m), 0) AS expenses,
            COALESCE((SELECT sum(order_count) FROM s WHERE date_trunc('month', s.sale_date::timestamp)::date = mo.m), 0) AS order_count
        FROM months mo
    )
    SELECT jsonb_build_object(
        'totals', jsonb_build_object(
            'gross_sales', COALESCE((SELECT sum(gross_amount) FROM s), 0),
            'shop_discount', COALESCE((SELECT sum(shop_discount) FROM s), 0),
            'app_fees', COALESCE((SELECT sum(app_fees) FROM s), 0),
            'net_received', COALESCE((SELECT sum(net_received) FROM s), 0),
            'food_cost', COALESCE((SELECT sum(food_cost) FROM s), 0),
            'expenses', COALESCE((SELECT sum(amount) FROM e), 0),
            'order_count', COALESCE((SELECT sum(order_count) FROM s), 0),
            'items_sold', COALESCE((SELECT sum(quantity) FROM items), 0),
            'sales_days', (SELECT count(DISTINCT sale_date) FROM s),
            'has_missing_cost', COALESCE((SELECT bool_or(has_missing_cost) FROM s), false),
            'purchases', COALESCE((
                SELECT sum(ri.total_cost)
                FROM public.stock_receipt_items ri
                JOIN public.stock_receipts r ON r.organization_id = ri.organization_id AND r.id = ri.receipt_id
                WHERE ri.organization_id = p_organization_id
                  AND r.received_at >= (p_start_date::timestamp AT TIME ZONE 'Asia/Bangkok')
                  AND r.received_at < ((p_end_date::timestamp + interval '1 day') AT TIME ZONE 'Asia/Bangkok')
            ), 0)
        ),
        'monthly', COALESCE((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.period_start) FROM monthly m), '[]'::jsonb),
        'daily_sales', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('label', g.d, 'value', g.v) ORDER BY g.d)
            FROM (SELECT to_char(sale_date, 'YYYY-MM-DD') AS d, sum(gross_amount) AS v FROM s GROUP BY 1) g
        ), '[]'::jsonb),
        'daily_net', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('label', g.d, 'value', g.v) ORDER BY g.d)
            FROM (SELECT to_char(sale_date, 'YYYY-MM-DD') AS d, sum(net_received) AS v FROM s GROUP BY 1) g
        ), '[]'::jsonb),
        'sales_by_channel', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('label', g.c, 'value', g.v) ORDER BY g.v DESC)
            FROM (SELECT channel AS c, sum(gross_amount) AS v FROM s GROUP BY 1) g
        ), '[]'::jsonb),
        'fees_by_channel', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('label', g.c, 'value', g.v) ORDER BY g.v DESC)
            FROM (SELECT channel AS c, sum(app_fees) AS v FROM s GROUP BY 1) g
        ), '[]'::jsonb),
        'menus', COALESCE((
            SELECT jsonb_agg(to_jsonb(g) ORDER BY g.quantity DESC, g.recipe_name)
            FROM (
                SELECT recipe_name,
                       sum(quantity) AS quantity,
                       round(sum(gross), 2) AS gross,
                       round(sum(net), 2) AS net,
                       round(sum(food_cost), 2) AS food_cost,
                       round(sum(net) - sum(food_cost), 2) AS profit
                FROM items GROUP BY recipe_name
            ) g
        ), '[]'::jsonb),
        'expenses_by_category', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('label', g.c, 'value', g.v) ORDER BY g.v DESC)
            FROM (SELECT category AS c, sum(amount) AS v FROM e GROUP BY 1) g
        ), '[]'::jsonb)
    )
    INTO v_report;

    RETURN v_report;
END;
$$;

REVOKE ALL ON FUNCTION public.get_finance_report(uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_finance_report(uuid, date, date) TO authenticated;

COMMIT;
