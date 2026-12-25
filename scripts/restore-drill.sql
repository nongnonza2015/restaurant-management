-- Lays out an empty database like a new Supabase project, for scripts/restore-drill.sh. Run as "supabase_admin".
-- What matters for a restore: "postgres" owns the shop's objects but is no superuser, "supabase_admin" is one, and
-- both give the API roles everything in the public schema by default.
CREATE ROLE postgres LOGIN CREATEROLE CREATEDB REPLICATION BYPASSRLS;
CREATE ROLE anon NOLOGIN NOINHERIT;
CREATE ROLE authenticated NOLOGIN NOINHERIT;
CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
CREATE ROLE supabase_auth_admin NOLOGIN;
GRANT anon, authenticated, service_role TO postgres;

CREATE DATABASE shop OWNER postgres;
\connect shop

GRANT ALL ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
DO $$
DECLARE owner_role text; kind text;
BEGIN
    FOREACH owner_role IN ARRAY ARRAY['postgres', 'supabase_admin'] LOOP
        FOREACH kind IN ARRAY ARRAY['TABLES', 'FUNCTIONS', 'SEQUENCES'] LOOP
            EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT ALL ON %s TO postgres, anon, authenticated, service_role',
                owner_role, kind);
        END LOOP;
    END LOOP;
END $$;

CREATE SCHEMA extensions AUTHORIZATION postgres;
CREATE SCHEMA auth AUTHORIZATION supabase_auth_admin;
CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA extensions, auth, storage TO postgres, anon, authenticated, service_role;
CREATE PUBLICATION supabase_realtime;
ALTER PUBLICATION supabase_realtime OWNER TO postgres;

-- Used by the policies and by scripts/audit-security.sql. auth.users and auth.identities come out of the backup.
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT (auth.jwt() ->> 'sub')::uuid $$;
CREATE TABLE auth.mfa_factors (id uuid PRIMARY KEY, user_id uuid NOT NULL, status text NOT NULL);
CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean);
GRANT ALL ON auth.mfa_factors, storage.buckets TO postgres;
