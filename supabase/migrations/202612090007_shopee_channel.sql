BEGIN;

-- Add ShopeeFood as a third delivery app.
-- Run after 202612090002 (and 202612090006 if present).
-- Instead of copying save_daily_sales here, this patches the channel list in
-- whatever version of the function is installed, so it cannot undo later fixes.

-- 1. Widen the channel CHECK constraints on every sales table.
DO $$
DECLARE
    c record;
BEGIN
    FOR c IN
        SELECT con.conrelid::regclass AS tbl, con.conname
        FROM pg_constraint con
        WHERE con.contype = 'c'
          AND con.conrelid IN (
              'public.sales_channel_settings'::regclass,
              'public.channel_menu_prices'::regclass,
              'public.daily_sales_summaries'::regclass
          )
          AND pg_get_constraintdef(con.oid) LIKE '%lineman%'
    LOOP
        EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.tbl, c.conname);
    END LOOP;
END;
$$;

ALTER TABLE public.sales_channel_settings
    ADD CONSTRAINT sales_channel_settings_channel_check CHECK (channel IN ('lineman', 'grab', 'shopee'));
ALTER TABLE public.channel_menu_prices
    ADD CONSTRAINT channel_menu_prices_channel_check CHECK (channel IN ('lineman', 'grab', 'shopee'));
ALTER TABLE public.daily_sales_summaries
    ADD CONSTRAINT daily_sales_summaries_channel_check CHECK (channel IN ('lineman', 'grab', 'shopee'));

-- 2. Let save_daily_sales accept 'shopee'.
DO $$
DECLARE
    v_old text := 'p_channel NOT IN (''lineman'', ''grab'')';
    v_new text := 'p_channel NOT IN (''lineman'', ''grab'', ''shopee'')';
    v_src text;
BEGIN
    v_src := pg_get_functiondef(
        'public.save_daily_sales(uuid, text, date, integer, numeric, numeric, text, jsonb)'::regprocedure
    );

    IF position(v_new IN v_src) > 0 THEN
        RETURN; -- already patched
    END IF;

    IF position(v_old IN v_src) = 0 THEN
        RAISE EXCEPTION 'save_daily_sales has an unexpected channel check; update it by hand to allow shopee.';
    END IF;

    EXECUTE replace(v_src, v_old, v_new);
END;
$$;

COMMIT;
