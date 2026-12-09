BEGIN;

REVOKE INSERT, UPDATE ON public.price_compare_folders, public.price_quotes FROM authenticated;
GRANT INSERT (organization_id, name, description, ingredient_id)
ON public.price_compare_folders TO authenticated;
GRANT UPDATE (name, description, ingredient_id, updated_at)
ON public.price_compare_folders TO authenticated;

GRANT INSERT (organization_id, folder_id, source_type, source_name, product_name, price,
    pack_qty, unit_code, observed_on, url, note)
ON public.price_quotes TO authenticated;
GRANT UPDATE (source_type, source_name, product_name, price, pack_qty, unit_code, observed_on, url, note)
ON public.price_quotes TO authenticated;

ALTER TABLE public.price_quotes ADD CONSTRAINT price_quotes_finite_values
    CHECK (price < 'NaN'::numeric AND pack_qty < 'NaN'::numeric) NOT VALID;

COMMIT;
