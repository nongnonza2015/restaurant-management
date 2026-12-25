BEGIN;

-- Two phones, or a phone and the computer, with the same sales day open: the last one to save replaced the whole day
-- with what its own screen showed, and the other one's figures were gone without a word. Run after 202612090017.
-- Safe to run twice.
--
-- save_daily_sales_if_unchanged() saves like save_daily_sales(), but only when the day is still as the form was filled.
-- The page then shows what was saved in the meantime next to what was typed. Without this file it saves as before.
CREATE OR REPLACE FUNCTION public.save_daily_sales_if_unchanged(
    p_organization_id uuid,
    p_channel text,
    p_sale_date date,
    p_order_count integer,
    p_shop_discount numeric,
    p_payout_amount numeric,
    p_note text,
    p_items jsonb,
    p_loaded_version timestamptz -- updated_at of the day when the form was filled, NULL when nothing was saved yet
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_version timestamptz;
BEGIN
    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner', 'manager']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners and managers can record sales.' USING ERRCODE = '42501';
    END IF;

    -- The key that save_daily_sales and reconcile_payout take: nobody changes this day between the look and the save.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text || p_channel || p_sale_date::text, 0));

    SELECT s.updated_at INTO v_version
    FROM public.daily_sales_summaries s
    WHERE s.organization_id = p_organization_id AND s.channel = p_channel AND s.sale_date = p_sale_date;

    IF v_version IS DISTINCT FROM p_loaded_version THEN
        -- PT409: the API answers with HTTP 409, "conflict".
        RAISE EXCEPTION 'This day was saved somewhere else after it was loaded.' USING ERRCODE = 'PT409';
    END IF;

    RETURN public.save_daily_sales(p_organization_id, p_channel, p_sale_date, p_order_count, p_shop_discount,
        p_payout_amount, p_note, p_items);
END;
$$;

REVOKE ALL ON FUNCTION public.save_daily_sales_if_unchanged(uuid, text, date, integer, numeric, numeric, text, jsonb, timestamptz)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_daily_sales_if_unchanged(uuid, text, date, integer, numeric, numeric, text, jsonb, timestamptz)
    TO authenticated;

COMMIT;
