BEGIN;

CREATE FUNCTION private.require_production_consumption()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.production_batches b
        WHERE b.organization_id = NEW.organization_id AND b.id = NEW.id
    ) AND NOT EXISTS (
        SELECT 1 FROM public.production_batch_items i
        WHERE i.organization_id = NEW.organization_id AND i.batch_id = NEW.id
    ) THEN
        RAISE EXCEPTION 'Production quantity is too small to deduct stock.' USING ERRCODE = '22023';
    END IF;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.require_production_consumption() FROM PUBLIC, anon, authenticated;

CREATE CONSTRAINT TRIGGER production_batch_has_consumption
AFTER INSERT ON public.production_batches
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION private.require_production_consumption();

COMMIT;
