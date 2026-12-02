/**
 * Prices shown on the site. The amount actually charged comes from the
 * `products.price` column in Supabase (see /api/get-checkout-token), and the COD
 * charge and advance are set in the Shiprocket Checkout dashboard — keep all three
 * in step when a price changes.
 */

/** Selling price of one pack, delivery included. */
export const TEA_UNIT_PRICE = 199;
/** MRP shown struck through next to the selling price. */
export const TEA_LIST_PRICE = 250;
/** Extra charge on Cash on Delivery orders, collected online in advance. */
export const COD_CHARGE = 50;
