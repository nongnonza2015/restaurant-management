// The part of the shop's database that was created by hand in Supabase and is not in supabase/migrations: roles,
// auth, organisation members, units, ingredients, suppliers and warehouses. Written from what the migrations and the
// pages use, so it is a stand-in, not a copy: the real tables may have more columns and stricter policies.
//
// Used by scripts/test-costing.mjs (tests) and scripts/preview.mjs (the app with sample data on this computer).
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** File names in supabase/migrations in the order they are run. */
export const migrations = readdirSync(resolve(root, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort();
export const readMigration = (f) => readFileSync(resolve(root, "supabase/migrations", f), "utf8");

/**
 * Row level security works on `app.uid`, the signed-in user, which a session sets before SET ROLE authenticated.
 * What the sign-in token says (auth.jwt(), such as `aal`) comes from `request.jwt.claims`, as in Supabase.
 */
export async function createBaseTables(db) {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA storage;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated; GRANT USAGE ON SCHEMA private TO authenticated;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    CREATE TABLE storage.buckets (name text, public boolean);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
      AS $$ SELECT nullif(current_setting('app.uid', true), '')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
      AS $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    CREATE TYPE auth.factor_type AS ENUM ('totp', 'webauthn', 'phone');
    CREATE TYPE auth.factor_status AS ENUM ('unverified', 'verified');
    CREATE TABLE auth.mfa_factors (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, friendly_name text,
      factor_type auth.factor_type NOT NULL, status auth.factor_status NOT NULL, secret text,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
    CREATE PUBLICATION supabase_realtime;

    CREATE TABLE public.organization_members (organization_id uuid NOT NULL, user_id uuid NOT NULL, role text NOT NULL,
      PRIMARY KEY (organization_id, user_id));
    CREATE FUNCTION private.has_org_role(o uuid, roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
      SET search_path = '' AS $$ SELECT EXISTS (SELECT 1 FROM public.organization_members m
        WHERE m.organization_id = o AND m.user_id = auth.uid() AND m.role = ANY(roles)) $$;
    CREATE FUNCTION private.is_org_member(o uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
      SET search_path = '' AS $$ SELECT EXISTS (SELECT 1 FROM public.organization_members m
        WHERE m.organization_id = o AND m.user_id = auth.uid()) $$;

    CREATE TABLE public.units (code text PRIMARY KEY, name_th text, symbol text, dimension text, factor_to_base numeric, is_base boolean);
    INSERT INTO public.units VALUES ('g', 'กรัม', 'g', 'mass', 1, true), ('kg', 'กิโลกรัม', 'kg', 'mass', 1000, false),
      ('ml', 'มิลลิลิตร', 'ml', 'volume', 1, true), ('l', 'ลิตร', 'l', 'volume', 1000, false), ('pcs', 'ชิ้น', 'ชิ้น', 'count', 1, true);
    CREATE TABLE public.ingredient_categories (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
      name text NOT NULL, is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (organization_id, id));
    CREATE TABLE public.ingredients (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
      category_id uuid, name text NOT NULL, sku text, base_unit_code text NOT NULL REFERENCES public.units(code),
      min_stock_qty numeric(14,3) NOT NULL DEFAULT 0, shelf_life_days integer, is_active boolean NOT NULL DEFAULT true,
      notes text, created_by uuid REFERENCES auth.users(id), created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (organization_id, id), UNIQUE (organization_id, name), UNIQUE (organization_id, sku));
    CREATE TABLE public.ingredient_unit_conversions (id uuid NOT NULL DEFAULT gen_random_uuid(), organization_id uuid NOT NULL, ingredient_id uuid NOT NULL,
      unit_code text NOT NULL REFERENCES public.units(code), factor_to_base numeric NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (organization_id, ingredient_id, unit_code));
    CREATE TABLE public.suppliers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
      name text NOT NULL, contact_name text, phone text, line_id text, address text, notes text, is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (organization_id, id), UNIQUE (organization_id, name));
    CREATE TABLE public.warehouses (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
      name text NOT NULL, is_active boolean NOT NULL DEFAULT true, UNIQUE (organization_id, id));
  `);
  for (const t of ["organization_members", "units", "ingredient_categories", "ingredients", "ingredient_unit_conversions", "suppliers", "warehouses"]) {
    const scope = t === "units" ? "auth.uid() IS NOT NULL" : "(SELECT private.is_org_member(organization_id))";
    const write = t === "units" || t === "organization_members" ? "false" : "(SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager', 'purchasing']))";
    await db.exec(`
      ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY;
      GRANT SELECT, INSERT, UPDATE, DELETE ON public.${t} TO authenticated;
      CREATE POLICY ${t}_read ON public.${t} FOR SELECT TO authenticated USING (${scope});
      CREATE POLICY ${t}_write ON public.${t} FOR ALL TO authenticated USING (${write}) WITH CHECK (${write});`);
  }
}
