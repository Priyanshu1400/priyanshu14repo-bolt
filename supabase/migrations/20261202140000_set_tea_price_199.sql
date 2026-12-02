/*
  # Price change: ₹160 → ₹199 (free delivery included)

  /api/get-checkout-token reads `products.price` and sends it to Shiprocket
  Checkout, so this row is what customers are actually charged. The site's
  displayed price lives in lib/pricing.ts and must match.
*/

UPDATE products
SET price = 199
WHERE slug = '300ml-tea-adrak-elaichi';

-- Check: the active product should now show price 199.
SELECT numeric_id, name, slug, price, original_price, is_active
FROM products
ORDER BY numeric_id;
