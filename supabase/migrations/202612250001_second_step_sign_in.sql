BEGIN;

-- Two-step sign-in (MFA) that the database enforces. Run after 202612230001. Safe to run twice.
-- An account that has linked an authenticator app reads and writes shop data only after the 6-digit code. Without
-- this file the pages ask for the code, but a password alone still opens the data to anyone who calls the API.
-- Accounts that have not linked an app notice nothing.
--   1. private.second_step_done(): false for an account with a linked app that has given only its password
--   2. private.has_org_role and private.is_org_member ask it first. The shop's policies and functions check
--      membership through these two. What they did before is kept, as it is installed, in *_base.
--   3. every table gets a restrictive policy that asks it as well. A policy may let people in without the two helpers
--      ("created_by = auth.uid() OR ..."), and the tables made by hand before the first migration are not in these
--      files. Run this file again after adding a table: scripts/audit-security.sql names the ones that lack it.
--   4. public.second_step_enforced(): tells the page /security that 1 and 2 are in place
--
-- Lost phone: Supabase Dashboard -> Authentication -> Users -> the account -> Danger zone -> Remove MFA factors.

DO $$
BEGIN
    -- With row security in the way the list of linked apps would look empty, and the check would pass everybody.
    IF to_regclass('auth.mfa_factors') IS NULL
        OR NOT has_table_privilege('auth.mfa_factors', 'SELECT')
        OR row_security_active('auth.mfa_factors')
    THEN
        RAISE EXCEPTION 'The role % cannot read auth.mfa_factors. Run this file in the Supabase SQL Editor with the role postgres.', current_user;
    END IF;
END;
$$;

-- =====================================================================
-- 1. Has this sign-in given everything the account asks for?
--    Policies ask once per row. plpgsql keeps the plan between rows, a SQL function would make it again each time.
-- =====================================================================
CREATE OR REPLACE FUNCTION private.second_step_done()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN COALESCE(auth.jwt() ->> 'aal', '') = 'aal2'
        OR NOT EXISTS (
            SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified');
END;
$$;

REVOKE ALL ON FUNCTION private.second_step_done() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.second_step_done() TO authenticated;

-- =====================================================================
-- 2. Membership counts only after that
-- =====================================================================
DO $$
DECLARE
    v_helper record;
    v_count integer := 0;
BEGIN
    FOR v_helper IN
        SELECT f.proname AS name, f.proname || '_base' AS base, f.prosrc AS source,
               pg_get_functiondef(f.oid) AS definition,
               pg_get_function_arguments(f.oid) AS arguments,
               pg_get_function_identity_arguments(f.oid) AS identity,
               (SELECT string_agg('$' || i, ', ' ORDER BY i) FROM generate_series(1, f.pronargs) i) AS passed
        FROM pg_proc f
        JOIN pg_namespace n ON n.oid = f.pronamespace
        WHERE n.nspname = 'private' AND f.proname IN ('has_org_role', 'is_org_member')
    LOOP
        v_count := v_count + 1;
        CONTINUE WHEN position('second_step_done' IN v_helper.source) > 0;

        EXECUTE regexp_replace(v_helper.definition,
            '^CREATE OR REPLACE FUNCTION private\.' || v_helper.name || '\(',
            'CREATE OR REPLACE FUNCTION private.' || v_helper.base || '(');
        EXECUTE format('REVOKE ALL ON FUNCTION private.%I(%s) FROM PUBLIC, anon, authenticated',
            v_helper.base, v_helper.identity);
        -- Replacing keeps the owner and the privileges, and every policy that names the function.
        EXECUTE format('CREATE OR REPLACE FUNCTION private.%I(%s) RETURNS boolean
            LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''''
            AS $f$ BEGIN RETURN private.second_step_done() AND private.%I(%s); END $f$',
            v_helper.name, v_helper.arguments, v_helper.base, v_helper.passed);
    END LOOP;

    IF v_count < 2 THEN
        RAISE EXCEPTION 'private.has_org_role and private.is_org_member were expected, % found. Nothing was changed.', v_count;
    END IF;
END;
$$;

-- =====================================================================
-- 3. Every table asks it once per query, whatever its own policies say
-- =====================================================================
DO $$
DECLARE
    v_table record;
BEGIN
    FOR v_table IN
        SELECT DISTINCT p.tablename AS name
        FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.permissive = 'PERMISSIVE'
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS second_step ON public.%I', v_table.name);
        EXECUTE format('CREATE POLICY second_step ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
            USING ((SELECT private.second_step_done()))', v_table.name);
    END LOOP;
END;
$$;

-- =====================================================================
-- 4. The page /security warns when this file is missing, or a later file replaced the helpers
-- =====================================================================
CREATE OR REPLACE FUNCTION public.second_step_enforced()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT count(*) = 2
    FROM pg_proc f
    JOIN pg_namespace n ON n.oid = f.pronamespace
    WHERE n.nspname = 'private' AND f.proname IN ('has_org_role', 'is_org_member')
      AND position('second_step_done' IN f.prosrc) > 0;
$$;

REVOKE ALL ON FUNCTION public.second_step_enforced() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.second_step_enforced() TO authenticated;

COMMIT;
