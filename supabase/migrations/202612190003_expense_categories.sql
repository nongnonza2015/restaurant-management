-- More specific expense categories, so that "other" is only for what fits nowhere else.
-- Existing rows keep their category; move them on /expenses. Run after 202612090002. Safe to run twice.
-- The list must match EXPENSE_CATEGORIES in lib/finance.ts (npm run test:sql checks it).
BEGIN;

ALTER TABLE public.expenses DROP CONSTRAINT IF EXISTS expenses_category_check;
ALTER TABLE public.expenses ADD CONSTRAINT expenses_category_check CHECK (category IN (
    'rent', 'utilities', 'gas', 'labor', 'supplies', 'bags', 'equipment', 'transport', 'marketing', 'software',
    'testing', 'fees', 'refund', 'other'
));

COMMIT;
