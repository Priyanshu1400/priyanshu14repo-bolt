/*
  # Record each order's copy in the Shiprocket shipping panel

  Shiprocket Checkout orders don't reach the shipping panel by themselves
  (Shiprocket ticket 9853981), so the order webhook creates each one there
  through the shipping API and records the outcome here:

  - shipping_order_id / shipping_shipment_id: the shipping panel's ids, once created.
    A filled shipping_order_id also stops the webhook from creating it twice.
  - shipping_synced_at: when it was created there.
  - shipping_error: why it was not (setup missing, address refused, …), else null.
*/

ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipping_order_id text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipping_shipment_id text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipping_synced_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipping_error text;

-- Check: the four columns above should be listed.
SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'orders' AND column_name LIKE 'shipping_%'
ORDER BY column_name;
