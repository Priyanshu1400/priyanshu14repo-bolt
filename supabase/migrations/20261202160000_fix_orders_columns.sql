/*
  # Give `orders` the columns the site actually uses

  Two migrations create `orders`. The 2026-06-27 one ran first (columns phone,
  email, payment_method, total NOT NULL…), so the 2026-06-30 one — whose columns
  the Shiprocket webhook (/api/webhook/order) and the order page (/api/order)
  read and write — was skipped by CREATE TABLE IF NOT EXISTS. Every webhook
  save and order lookup has been failing on the missing columns.

  This only adds what is missing and relaxes the old NOT NULL on `total`, which
  the webhook never sends. Existing rows and columns are left as they are.
*/

ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_phone text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_email text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_type text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS total_amount numeric;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS cart_data jsonb;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'total'
  ) THEN
    ALTER TABLE orders ALTER COLUMN total DROP NOT NULL;
  END IF;
END $$;

-- Check: the five columns above should all be listed.
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'orders'
ORDER BY ordinal_position;
