-- Bulk prices in price-compare folders (/price-compare): a quote can say that its price only holds when the
-- shop buys at least min_order_qty, counted in the quote's own unit (unit_code), e.g. 79 ฿/kg from 5 kg.
-- NULL = the normal price, no minimum. Safe to run more than once.

BEGIN;

ALTER TABLE public.price_quotes
    ADD COLUMN IF NOT EXISTS min_order_qty numeric(14,3);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'price_quotes_min_order_qty_check'
          AND conrelid = 'public.price_quotes'::regclass
    ) THEN
        -- NaN and infinity sort above every number in PostgreSQL, so the upper bound refuses them too.
        ALTER TABLE public.price_quotes ADD CONSTRAINT price_quotes_min_order_qty_check
            CHECK (min_order_qty IS NULL OR (min_order_qty > 0 AND min_order_qty <= 999999));
    END IF;
END $$;

-- Column-level grants (see 202612090004): allow the new column only. Row access stays with the existing policies:
-- every member may record a price, only owner / manager / purchasing may change one.
GRANT INSERT (min_order_qty) ON public.price_quotes TO authenticated;
GRANT UPDATE (min_order_qty) ON public.price_quotes TO authenticated;

COMMIT;
