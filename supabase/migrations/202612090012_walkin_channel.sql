BEGIN;

-- Add a "walk-in" sales channel ('walkin' = หน้าร้าน / ขายตรง) next to the delivery apps,
-- so cash / QR / card sales at the counter can be recorded in the same place.
--
-- Rules for the new channel:
--   * It never needs a GP %. Leaving it unset is normal and means 0%.
--   * A % can still be saved for it (use it for card / QR fees); it is then applied like a GP.
--   * The delivery apps keep the rule from 202612090011: unset GP is refused unless a real payout is typed.
--
-- Run after 202612090007, 202612090008 and 202612090011. Like those files this patches the
-- installed functions instead of copying them, so it cannot undo later fixes. Safe to run twice.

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
    ADD CONSTRAINT sales_channel_settings_channel_check
    CHECK (channel IN ('lineman', 'grab', 'shopee', 'walkin'));
ALTER TABLE public.channel_menu_prices
    ADD CONSTRAINT channel_menu_prices_channel_check
    CHECK (channel IN ('lineman', 'grab', 'shopee', 'walkin'));
ALTER TABLE public.daily_sales_summaries
    ADD CONSTRAINT daily_sales_summaries_channel_check
    CHECK (channel IN ('lineman', 'grab', 'shopee', 'walkin'));

-- 2. save_daily_sales: accept 'walkin' and exempt it from the "GP is not set" guard.
DO $$
DECLARE
    v_src text;
    v_list_old text := 'p_channel NOT IN (''lineman'', ''grab'', ''shopee'')';
    v_list_new text := 'p_channel NOT IN (''lineman'', ''grab'', ''shopee'', ''walkin'')';
    v_guard_old text := 'IF v_gp IS NULL AND p_payout_amount IS NULL AND jsonb_array_length(p_items) > 0 THEN';
    v_guard_new text := 'IF v_gp IS NULL AND p_channel <> ''walkin'' AND p_payout_amount IS NULL AND jsonb_array_length(p_items) > 0 THEN';
BEGIN
    v_src := pg_get_functiondef(
        'public.save_daily_sales(uuid, text, date, integer, numeric, numeric, text, jsonb)'::regprocedure
    );

    IF position(v_list_new IN v_src) = 0 THEN
        IF position(v_list_old IN v_src) = 0 THEN
            RAISE EXCEPTION 'save_daily_sales has an unexpected channel check; run 202612090007 first.';
        END IF;
        v_src := replace(v_src, v_list_old, v_list_new);
    END IF;

    IF position(v_guard_new IN v_src) = 0 THEN
        IF position(v_guard_old IN v_src) = 0 THEN
            RAISE EXCEPTION 'save_daily_sales has no GP guard; run 202612090011 first.';
        END IF;
        v_src := replace(v_src, v_guard_old, v_guard_new);
    END IF;

    EXECUTE v_src;
END;
$$;

-- 3. save_sales_channel_settings: accept 'walkin' (the channel list appears twice in the function).
DO $$
DECLARE
    v_src text;
    v_old text := '(''lineman'', ''grab'', ''shopee'')';
    v_new text := '(''lineman'', ''grab'', ''shopee'', ''walkin'')';
BEGIN
    v_src := pg_get_functiondef('public.save_sales_channel_settings(uuid, jsonb, jsonb)'::regprocedure);

    IF position(v_new IN v_src) > 0 THEN
        RETURN; -- already patched
    END IF;
    IF position(v_old IN v_src) = 0 THEN
        RAISE EXCEPTION 'save_sales_channel_settings has an unexpected channel check; run 202612090008 first.';
    END IF;

    EXECUTE replace(v_src, v_old, v_new);
END;
$$;

COMMIT;
