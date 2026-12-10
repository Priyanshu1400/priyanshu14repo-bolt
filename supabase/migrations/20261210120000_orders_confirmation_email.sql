/*
  # Record each order's confirmation email

  The site emails customers an order confirmation itself (lib/orderEmail.ts),
  once per order:

  - confirmation_email_sent_at: when it was sent. A filled value also stops
    the same order from being emailed twice.
  - confirmation_email_error: why the last attempt failed, else null.
*/

ALTER TABLE orders ADD COLUMN IF NOT EXISTS confirmation_email_sent_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS confirmation_email_error text;

-- Check: the two columns above should be listed.
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'orders' AND column_name LIKE 'confirmation_email_%'
ORDER BY column_name;
