BEGIN;

-- The security audit (scripts/audit-security.sql, check 31) found that a person who is not logged in (anon)
-- can call public.validate_ingredient_unit_conversion. It is an internal check used while saving unit
-- conversions, so only signed-in users (and the database itself) need it.
--
-- This removes the right from PUBLIC and anon for every overload of that function and keeps it for signed-in
-- users, so the app behaves exactly as before. If the function is a trigger function, triggers keep working
-- (firing a trigger does not need the caller to hold EXECUTE). Safe to run twice; does nothing if the
-- function does not exist.

DO $$
DECLARE
    f record;
BEGIN
    FOR f IN
        SELECT p.oid::regprocedure AS sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = 'validate_ingredient_unit_conversion'
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f.sig);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    END LOOP;
END;
$$;

COMMIT;
