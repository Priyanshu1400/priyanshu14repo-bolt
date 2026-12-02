/*
  # Shipping policy: add the ₹50 COD charge

  The live Shipping Policy page shows the admin-edited copy in site_content
  (key 'shipping_policy'), not the default text in lib/policy-content.ts.
  This adds one paragraph under "4. Shipping Charges", right after the
  free-shipping line. It only runs once: a second run changes nothing.
*/

UPDATE site_content
SET
  value = replace(
    value,
    '<p>We offer free shipping on all orders across India. No minimum order value is required to qualify for free delivery.</p>',
    '<p>We offer free shipping on all orders across India. No minimum order value is required to qualify for free delivery.</p>'
      || E'\n'
      || '<p>Cash on Delivery orders have a ₹50 COD charge, paid online in advance when you place the order. The rest of the amount is paid in cash on delivery.</p>'
  ),
  updated_at = now()
WHERE key = 'shipping_policy'
  AND value NOT LIKE '%₹50 COD charge%';

-- Check: should say true.
SELECT key, value LIKE '%₹50 COD charge%' AS cod_line_added, updated_at
FROM site_content
WHERE key = 'shipping_policy';
