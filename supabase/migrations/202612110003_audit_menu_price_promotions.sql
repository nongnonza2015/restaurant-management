-- The audit log (202612090014) records who changed the money tables, including channel_menu_prices.
-- Dated promotional prices (202612110001) decide what a new sale is priced at, so their changes are recorded
-- too and show up on /audit. Run after 202612090014 and 202612110001. Safe to run more than once.

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.menu_price_promotions') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS menu_price_promotions_audit ON public.menu_price_promotions;
        CREATE TRIGGER menu_price_promotions_audit
            AFTER INSERT OR UPDATE OR DELETE ON public.menu_price_promotions
            FOR EACH ROW EXECUTE FUNCTION private.write_audit_log();
    END IF;
END;
$$;

COMMIT;
