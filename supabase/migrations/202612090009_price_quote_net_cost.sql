-- Net purchase cost in price-compare folders: shelf price − discount + delivery fee.
-- Safe to run more than once.

BEGIN;

ALTER TABLE public.price_quotes
    ADD COLUMN IF NOT EXISTS discount_amount numeric(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS shipping_amount numeric(14,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'price_quotes_net_cost_check'
          AND conrelid = 'public.price_quotes'::regclass
    ) THEN
        ALTER TABLE public.price_quotes ADD CONSTRAINT price_quotes_net_cost_check
            CHECK (
                discount_amount >= 0 AND discount_amount < 'NaN'::numeric
                AND shipping_amount >= 0 AND shipping_amount <= 999999
                -- The net price must stay above zero.
                AND discount_amount < price + shipping_amount
            );
    END IF;
END $$;

-- Column-level grants (see 202612090004): allow the new columns only.
GRANT INSERT (discount_amount, shipping_amount) ON public.price_quotes TO authenticated;
GRANT UPDATE (discount_amount, shipping_amount) ON public.price_quotes TO authenticated;

COMMIT;
