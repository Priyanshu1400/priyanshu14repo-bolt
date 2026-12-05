import type { SupabaseClient } from '@supabase/supabase-js';
import { Json, fetchFastrrDetails, unwrapOrder } from './shiprocketCheckout';
import { createShippingOrder, shippingSetupMissing } from './shiprocketShipping';

/** Placeholder in shipping_order_id while one request is creating the order. */
const CLAIMED = 'pending';

/**
 * Checkout orders don't reach the Shiprocket shipping panel on their own, so
 * each new one is created there (Orders → New) once. Several requests can ask
 * for the same order; the order row's shipping_order_id stops repeats.
 * Pass `order` when Shiprocket's order details are already at hand. Never throws.
 */
export async function copyToShippingPanel(supabase: SupabaseClient, orderId: string, order?: Json | null) {
  try {
    // Until the API user, pickup address and box size are set, do nothing at all.
    const missing = shippingSetupMissing();
    if (missing) {
      console.info(`[shipping-sync] not copying ${orderId} to shipping panel: ${missing}`);
      return;
    }

    // Claim the order first so two requests arriving together can't both create
    // it. A claim left behind by a run that died is taken over after 5 minutes.
    const claimedAt = new Date().toISOString();
    const claim = { shipping_order_id: CLAIMED, shipping_synced_at: claimedAt, shipping_error: null };
    let { data: claimed, error: claimError } = await supabase
      .from('orders')
      .update(claim)
      .eq('order_id', orderId)
      .is('shipping_order_id', null)
      .select('order_id');
    if (!claimError && !claimed?.length) {
      ({ data: claimed, error: claimError } = await supabase
        .from('orders')
        .update(claim)
        .eq('order_id', orderId)
        .eq('shipping_order_id', CLAIMED)
        .lt('shipping_synced_at', new Date(Date.now() - 5 * 60 * 1000).toISOString())
        .select('order_id'));
    }
    if (claimError) {
      // Most likely the shipping_* columns don't exist yet: copying without them
      // could create the same order more than once, so wait for the migration.
      console.error(
        `[shipping-sync] not copying ${orderId}: run supabase/migrations/20261203120000_orders_shipping_sync.sql (${claimError.message})`,
      );
      return;
    }
    if (!claimed?.length) return; // already in the shipping panel, or being added right now

    let details = order ?? null;
    let readError = '';
    if (!details) {
      const fetched = await fetchFastrrDetails(orderId);
      details = fetched.ok ? unwrapOrder(fetched.payload) : null;
      readError = `Could not read the order from checkout (${fetched.status})`;
    }
    const result = details
      ? await createShippingOrder(orderId, details)
      : { ok: false as const, skipped: false, error: readError };

    // On failure release the claim, so the next request for this order tries again.
    const update = result.ok
      ? {
          shipping_order_id: result.shippingOrderId,
          shipping_shipment_id: result.shipmentId || null,
          shipping_synced_at: new Date().toISOString(),
          shipping_error: null,
        }
      : { shipping_order_id: null, shipping_synced_at: null, shipping_error: result.error.slice(0, 500) };
    if (!result.ok) console.error(`[shipping-sync] not copied to shipping panel: ${orderId}: ${result.error}`);

    const { error } = await supabase.from('orders').update(update).eq('order_id', orderId);
    if (error) console.error('[shipping-sync] saving shipping result failed:', error.message);
  } catch (err) {
    console.error('[shipping-sync] copy to shipping panel failed:', err);
  }
}
