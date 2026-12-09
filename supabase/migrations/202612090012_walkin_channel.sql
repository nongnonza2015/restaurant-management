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
-- The channel list is matched loosely (any spacing / case / extra apps) because the installed function
-- may have been formatted differently from the file that created it. If it still cannot be found the
-- error shows the channel lines of the installed function so the patch can be adjusted.
DO $$
DECLARE
    v_src text;
    v_new text;
    v_guard_old text := 'IF v_gp IS NULL AND p_payout_amount IS NULL AND jsonb_array_length(p_items) > 0 THEN';
    v_guard_new text := 'IF v_gp IS NULL AND p_channel <> ''walkin'' AND p_payout_amount IS NULL AND jsonb_array_length(p_items) > 0 THEN';
    v_pattern text := 'p_channel\s+NOT\s+IN\s*\(([^)]*)\)';
BEGIN
    v_src := pg_get_functiondef(
        'public.save_daily_sales(uuid, text, date, integer, numeric, numeric, text, jsonb)'::regprocedure
    );

    IF v_src !~* v_pattern THEN
        RAISE EXCEPTION 'save_daily_sales has an unexpected channel check. Channel lines found: %',
            (SELECT left(string_agg(btrim(l), ' || '), 900)
             FROM unnest(string_to_array(v_src, E'\n')) AS l WHERE l ILIKE '%channel%');
    END IF;

    IF substring(v_src FROM v_pattern) !~* 'walkin' THEN
        v_src := regexp_replace(v_src, v_pattern, 'p_channel NOT IN (\1, ''walkin'')', 'i');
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

-- 3. save_sales_channel_settings: accept 'walkin' (the channel list may appear more than once).
DO $$
DECLARE
    v_src text;
    v_pattern text := '\(\s*''lineman''\s*,\s*''grab''\s*,\s*''shopee''\s*\)';
BEGIN
    v_src := pg_get_functiondef('public.save_sales_channel_settings(uuid, jsonb, jsonb)'::regprocedure);

    IF v_src ~* 'walkin' THEN
        RETURN; -- already patched
    END IF;
    IF v_src !~* v_pattern THEN
        RAISE EXCEPTION 'save_sales_channel_settings has an unexpected channel check. Channel lines found: %',
            (SELECT left(string_agg(btrim(l), ' || '), 900)
             FROM unnest(string_to_array(v_src, E'\n')) AS l WHERE l ILIKE '%channel%');
    END IF;

    EXECUTE regexp_replace(v_src, v_pattern, '(''lineman'', ''grab'', ''shopee'', ''walkin'')', 'gi');
END;
$$;

COMMIT;
