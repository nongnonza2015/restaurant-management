BEGIN;

-- Run after 202612090006 (and 0007, which widens the channel list).
-- Two guards that so far existed only on the screen. Both are safe to run twice.

-- =====================================================================
-- 1. save_daily_sales: refuse a NEW day for an app whose GP is not set.
--    Without GP and without the real payout, the estimate would use 0% and
--    show a profit that is too high. The /sales page already blocks this;
--    this makes the database refuse it too.
--
--    Patches the installed function instead of copying it, like 0007, so it
--    cannot undo later fixes to the same function.
-- =====================================================================
DO $$
DECLARE
    v_old text := 'v_gp := COALESCE(v_gp, 0);';
    v_new text := 'IF v_gp IS NULL AND p_payout_amount IS NULL AND jsonb_array_length(p_items) > 0 THEN'
        || E'\n            RAISE EXCEPTION ''GP is not set for this app.'' USING ERRCODE = ''22023'';'
        || E'\n        END IF;'
        || E'\n        v_gp := COALESCE(v_gp, 0);';
    v_src text;
BEGIN
    v_src := pg_get_functiondef(
        'public.save_daily_sales(uuid, text, date, integer, numeric, numeric, text, jsonb)'::regprocedure
    );

    IF position('GP is not set for this app.' IN v_src) > 0 THEN
        RETURN; -- already patched
    END IF;

    IF (length(v_src) - length(replace(v_src, v_old, ''))) / length(v_old) <> 1 THEN
        RAISE EXCEPTION 'save_daily_sales has an unexpected GP default; update it by hand.';
    END IF;

    EXECUTE replace(v_src, v_old, v_new);
END;
$$;

-- =====================================================================
-- 2. An ingredient's base unit cannot change once it has any stock lot.
--    Lots, movements and recipes store quantities in the base unit, so
--    changing it would silently relabel every old quantity.
-- =====================================================================
CREATE OR REPLACE FUNCTION private.prevent_base_unit_change_with_stock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.base_unit_code IS DISTINCT FROM OLD.base_unit_code
       AND EXISTS (
           SELECT 1
           FROM public.inventory_lots l
           WHERE l.organization_id = OLD.organization_id
             AND l.ingredient_id = OLD.id
       )
    THEN
        RAISE EXCEPTION 'The base unit cannot change once an ingredient has stock history.'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.prevent_base_unit_change_with_stock() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ingredients_keep_base_unit ON public.ingredients;
CREATE TRIGGER ingredients_keep_base_unit
BEFORE UPDATE OF base_unit_code ON public.ingredients
FOR EACH ROW
EXECUTE FUNCTION private.prevent_base_unit_change_with_stock();

COMMIT;
