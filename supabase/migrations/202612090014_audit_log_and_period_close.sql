BEGIN;

-- Audit log + closing accounting periods.
--
--  * audit_log: who changed which money record, and what it was before. Filled by triggers, so no
--    page or function can forget to write it. Only the owner can read it; nobody can edit it.
--  * accounting_locks: the owner closes the books "through" a date (e.g. end of last month). Sales days and
--    expenses on or before that date can no longer be added, edited or deleted until the owner
--    reopens the period, so a report that was handed to an accountant stays the same.
--
-- Independent of 202612090013: payout batches and organization_members are audited only if they exist.
-- Safe to run twice.

-- 1. Closing the books ------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.accounting_locks (
    organization_id uuid PRIMARY KEY,
    closed_through date NOT NULL,
    updated_by uuid DEFAULT auth.uid() REFERENCES auth.users(id),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.accounting_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.accounting_locks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.accounting_locks TO authenticated;

DROP POLICY IF EXISTS accounting_locks_managers ON public.accounting_locks;
CREATE POLICY accounting_locks_managers ON public.accounting_locks FOR SELECT TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner', 'manager']::text[])));

CREATE OR REPLACE FUNCTION private.guard_closed_period()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_org uuid;
    v_through date;
    v_old date;
    v_new date;
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        v_org := (to_jsonb(OLD) ->> 'organization_id')::uuid;
        v_old := (to_jsonb(OLD) ->> TG_ARGV[0])::date;
    END IF;
    IF TG_OP IN ('INSERT', 'UPDATE') THEN
        v_org := (to_jsonb(NEW) ->> 'organization_id')::uuid;
        v_new := (to_jsonb(NEW) ->> TG_ARGV[0])::date;
    END IF;

    SELECT l.closed_through INTO v_through
    FROM public.accounting_locks l
    WHERE l.organization_id = v_org;

    IF v_through IS NOT NULL AND (v_old <= v_through OR v_new <= v_through) THEN
        RAISE EXCEPTION 'The accounting period is closed through %. Reopen it first.', v_through
            USING ERRCODE = '23514';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS daily_sales_summaries_period_lock ON public.daily_sales_summaries;
CREATE TRIGGER daily_sales_summaries_period_lock
    BEFORE INSERT OR UPDATE OR DELETE ON public.daily_sales_summaries
    FOR EACH ROW EXECUTE FUNCTION private.guard_closed_period('sale_date');

DROP TRIGGER IF EXISTS expenses_period_lock ON public.expenses;
CREATE TRIGGER expenses_period_lock
    BEFORE INSERT OR UPDATE OR DELETE ON public.expenses
    FOR EACH ROW EXECUTE FUNCTION private.guard_closed_period('expense_date');

-- Owner only. A NULL date reopens everything.
CREATE OR REPLACE FUNCTION public.set_accounting_lock(
    p_organization_id uuid,
    p_closed_through date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_user uuid := (SELECT auth.uid());
    v_today date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
BEGIN
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'Authentication required.';
    END IF;

    IF NOT COALESCE(private.has_org_role(p_organization_id, ARRAY['owner']::text[]), false) THEN
        RAISE EXCEPTION 'Only owners can close or reopen accounting periods.' USING ERRCODE = '42501';
    END IF;

    IF p_closed_through IS NULL THEN
        DELETE FROM public.accounting_locks WHERE organization_id = p_organization_id;
        RETURN jsonb_build_object('closed_through', NULL);
    END IF;

    IF NOT isfinite(p_closed_through) OR p_closed_through < DATE '2020-01-01' OR p_closed_through > v_today THEN
        RAISE EXCEPTION 'Invalid closing date.' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.accounting_locks (organization_id, closed_through, updated_by, updated_at)
    VALUES (p_organization_id, p_closed_through, v_user, now())
    ON CONFLICT (organization_id) DO UPDATE
    SET closed_through = EXCLUDED.closed_through, updated_by = EXCLUDED.updated_by, updated_at = now();

    RETURN jsonb_build_object('closed_through', p_closed_through);
END;
$$;

REVOKE ALL ON FUNCTION public.set_accounting_lock(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_accounting_lock(uuid, date) TO authenticated;

-- 2. Audit log --------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_log (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id uuid NOT NULL,
    at timestamptz NOT NULL DEFAULT now(),
    user_id uuid,
    table_name text NOT NULL,
    action text NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
    row_key text,
    label text,
    old_data jsonb,
    new_data jsonb,
    txid bigint NOT NULL DEFAULT txid_current()
);

CREATE INDEX IF NOT EXISTS audit_log_org_at_idx ON public.audit_log (organization_id, at DESC);
-- One UPDATE row per record per transaction: a save that touches the same row twice is merged.
CREATE UNIQUE INDEX IF NOT EXISTS audit_log_txn_row_idx
    ON public.audit_log (txid, table_name, row_key) WHERE action = 'UPDATE';

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.audit_log TO authenticated;

DROP POLICY IF EXISTS audit_log_owner ON public.audit_log;
CREATE POLICY audit_log_owner ON public.audit_log FOR SELECT TO authenticated
    USING ((SELECT private.has_org_role(organization_id, ARRAY['owner']::text[])));

CREATE OR REPLACE FUNCTION private.write_audit_log()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
    v_org uuid := NULLIF(v_row ->> 'organization_id', '')::uuid;
    v_key text;
    v_label text;
    v_old jsonb;
    v_new jsonb;
    v_old_changed jsonb;
    v_new_changed jsonb;
BEGIN
    IF v_org IS NULL THEN
        RETURN NULL;
    END IF;

    v_key := COALESCE(
        v_row ->> 'id',
        NULLIF(concat_ws('/', v_row ->> 'channel', v_row ->> 'recipe_id'), ''),
        v_row ->> 'user_id',
        v_org::text
    );
    v_label := NULLIF(concat_ws(' · ',
        v_row ->> 'channel',
        COALESCE(v_row ->> 'sale_date', v_row ->> 'expense_date', v_row ->> 'received_on'),
        v_row ->> 'description'
    ), '');

    -- Auditing must never block real work: on any failure keep the business change and warn.
    BEGIN
        IF TG_OP = 'INSERT' THEN
            -- A new sales day is written as INSERT and then UPDATEd with its figures by the same function;
            -- the UPDATE row carries them, so the empty INSERT is skipped.
            IF TG_TABLE_NAME = 'daily_sales_summaries' THEN
                RETURN NULL;
            END IF;
            INSERT INTO public.audit_log (organization_id, user_id, table_name, action, row_key, label, new_data)
            VALUES (v_org, (SELECT auth.uid()), TG_TABLE_NAME, 'INSERT', v_key, v_label, v_row - 'updated_at');
        ELSIF TG_OP = 'DELETE' THEN
            INSERT INTO public.audit_log (organization_id, user_id, table_name, action, row_key, label, old_data)
            VALUES (v_org, (SELECT auth.uid()), TG_TABLE_NAME, 'DELETE', v_key, v_label, v_row - 'updated_at');
        ELSE
            v_old := to_jsonb(OLD) - 'updated_at';
            v_new := v_row - 'updated_at';
            SELECT jsonb_object_agg(n.key, n.value), jsonb_object_agg(n.key, v_old -> n.key)
            INTO v_new_changed, v_old_changed
            FROM jsonb_each(v_new) AS n
            WHERE (v_old -> n.key) IS DISTINCT FROM n.value;

            IF v_new_changed IS NULL THEN
                RETURN NULL; -- only updated_at moved
            END IF;

            INSERT INTO public.audit_log (organization_id, user_id, table_name, action, row_key, label, old_data, new_data)
            VALUES (v_org, (SELECT auth.uid()), TG_TABLE_NAME, 'UPDATE', v_key, v_label, v_old_changed, v_new_changed)
            ON CONFLICT (txid, table_name, row_key) WHERE action = 'UPDATE' DO UPDATE
            SET new_data = public.audit_log.new_data || EXCLUDED.new_data,
                old_data = EXCLUDED.old_data || public.audit_log.old_data,
                at = now();
        END IF;
    EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'audit_log write failed for %: %', TG_TABLE_NAME, SQLERRM;
    END;

    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.write_audit_log() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'daily_sales_summaries', 'expenses', 'sales_channel_settings', 'channel_menu_prices',
        'payout_batches', 'accounting_locks', 'organization_members'
    ]
    LOOP
        IF to_regclass('public.' || t) IS NOT NULL THEN
            EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_audit', t);
            EXECUTE format(
                'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I
                 FOR EACH ROW EXECUTE FUNCTION private.write_audit_log()',
                t || '_audit', t
            );
        END IF;
    END LOOP;
END;
$$;

COMMIT;
