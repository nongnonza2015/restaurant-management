-- Supplier promotions in price-compare folders (/price-compare): a recorded price can be a promotion that only
-- holds for a while, e.g. "69 ฿/kg until 31 December". promo_ends_on is the promotion's last day, promo_starts_on
-- its first day (NULL = from observed_on, the day the price was seen). Both NULL = a normal price.
-- The app counts a promotion only from its first to its last day, then goes back to the normal price.
-- Safe to run more than once.

BEGIN;

ALTER TABLE public.price_quotes
    ADD COLUMN IF NOT EXISTS promo_starts_on date,
    ADD COLUMN IF NOT EXISTS promo_ends_on date;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'price_quotes_promo_dates_check'
          AND conrelid = 'public.price_quotes'::regclass
    ) THEN
        -- A first day needs a last day; the last day is not before the first one, and a promotion lasts at most
        -- a year (a typed year far off would otherwise make a promotion look like the normal price for ever).
        ALTER TABLE public.price_quotes ADD CONSTRAINT price_quotes_promo_dates_check CHECK (
            (promo_starts_on IS NULL AND promo_ends_on IS NULL)
            OR (
                promo_ends_on IS NOT NULL
                AND promo_ends_on >= COALESCE(promo_starts_on, observed_on)
                AND promo_ends_on - COALESCE(promo_starts_on, observed_on) <= 366
            )
        );
    END IF;
END $$;

-- Column-level grants (see 202612090004): allow the new columns only. Row access stays with the existing policies:
-- every member may record a price, only owner / manager / purchasing may change one.
GRANT INSERT (promo_starts_on, promo_ends_on) ON public.price_quotes TO authenticated;
GRANT UPDATE (promo_starts_on, promo_ends_on) ON public.price_quotes TO authenticated;

COMMIT;
