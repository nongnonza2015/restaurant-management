BEGIN;

CREATE OR REPLACE FUNCTION public.save_sales_channel_settings(
    p_organization_id uuid,
    p_settings jsonb,
    p_prices jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners and managers can configure sales channels.' USING ERRCODE = '42501';
    END IF;
    IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'array'
        OR p_prices IS NULL OR jsonb_typeof(p_prices) <> 'array'
    THEN
        RAISE EXCEPTION 'Invalid sales channel settings.' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
        SELECT 1 FROM jsonb_to_recordset(p_settings) AS s(channel text, gp_percent numeric)
        WHERE s.channel IS NULL OR s.channel NOT IN ('lineman', 'grab', 'shopee')
    ) OR EXISTS (
        SELECT 1 FROM jsonb_to_recordset(p_prices) AS p(channel text, recipe_id uuid, price numeric)
        WHERE p.channel IS NULL OR p.channel NOT IN ('lineman', 'grab', 'shopee') OR p.recipe_id IS NULL
    ) THEN
        RAISE EXCEPTION 'Invalid sales channel or menu.' USING ERRCODE = '22023';
    END IF;

    DELETE FROM public.sales_channel_settings a
    USING jsonb_to_recordset(p_settings) AS s(channel text, gp_percent numeric)
    WHERE a.organization_id = p_organization_id AND a.channel = s.channel AND s.gp_percent IS NULL;

    INSERT INTO public.sales_channel_settings (organization_id, channel, gp_percent)
    SELECT p_organization_id, s.channel, s.gp_percent
    FROM jsonb_to_recordset(p_settings) AS s(channel text, gp_percent numeric)
    WHERE s.gp_percent IS NOT NULL
    ON CONFLICT (organization_id, channel) DO UPDATE
    SET gp_percent = EXCLUDED.gp_percent, updated_at = now();

    DELETE FROM public.channel_menu_prices a
    USING jsonb_to_recordset(p_prices) AS p(channel text, recipe_id uuid, price numeric)
    WHERE a.organization_id = p_organization_id AND a.channel = p.channel
      AND a.recipe_id = p.recipe_id AND p.price IS NULL;

    INSERT INTO public.channel_menu_prices (organization_id, channel, recipe_id, price)
    SELECT p_organization_id, p.channel, p.recipe_id, p.price
    FROM jsonb_to_recordset(p_prices) AS p(channel text, recipe_id uuid, price numeric)
    WHERE p.price IS NOT NULL
    ON CONFLICT (organization_id, channel, recipe_id) DO UPDATE
    SET price = EXCLUDED.price, updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.save_sales_channel_settings(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_sales_channel_settings(uuid, jsonb, jsonb) TO authenticated;

COMMIT;
