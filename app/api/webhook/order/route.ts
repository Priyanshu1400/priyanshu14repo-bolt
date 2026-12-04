import { NextRequest, NextResponse } from 'next/server';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { createHmac, timingSafeEqual } from 'crypto';
import { fetchFastrrDetails, unwrapOrder } from '@/lib/shiprocketCheckout';
import { createShippingOrder, shippingSetupMissing } from '@/lib/shiprocketShipping';

/** Placeholder in shipping_order_id while one webhook is creating the order. */
const CLAIMED = 'pending';

const ALLOWED_STATUSES = new Set([
  'Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered',
  'Cancelled', 'Returned', 'Failed',
]);

/**
 * Checkout orders don't reach the Shiprocket shipping panel on their own, so
 * each new one is created there (Orders → New) once. Checkout sends several
 * webhooks per order; the order row's shipping_order_id stops repeats.
 */
async function copyToShippingPanel(supabase: SupabaseClient, orderId: string) {
  try {
    // Until the API user, pickup address and box size are set, do nothing at all.
    const missing = shippingSetupMissing();
    if (missing) {
      console.info(`[webhook/order] not copying ${orderId} to shipping panel: ${missing}`);
      return;
    }

    // Claim the order first so two webhooks arriving together can't both create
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
        `[webhook/order] not copying ${orderId}: run supabase/migrations/20261203120000_orders_shipping_sync.sql (${claimError.message})`,
      );
      return;
    }
    if (!claimed?.length) return; // already in the shipping panel, or being added right now

    // The webhook body lacks the full address, so read the order back from checkout.
    const fetched = await fetchFastrrDetails(orderId);
    const order = fetched.ok ? unwrapOrder(fetched.payload) : null;
    const result = order
      ? await createShippingOrder(orderId, order)
      : { ok: false as const, skipped: false, error: `Could not read the order from checkout (${fetched.status})` };

    // On failure release the claim, so the next webhook for this order tries again.
    const update = result.ok
      ? {
          shipping_order_id: result.shippingOrderId,
          shipping_shipment_id: result.shipmentId || null,
          shipping_synced_at: new Date().toISOString(),
          shipping_error: null,
        }
      : { shipping_order_id: null, shipping_synced_at: null, shipping_error: result.error.slice(0, 500) };
    if (!result.ok) console.error(`[webhook/order] not copied to shipping panel: ${orderId}: ${result.error}`);

    const { error } = await supabase.from('orders').update(update).eq('order_id', orderId);
    if (error) console.error('[webhook/order] saving shipping result failed:', error.message);
  } catch (err) {
    console.error('[webhook/order] copy to shipping panel failed:', err);
  }
}

export async function POST(req: NextRequest) {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
  try {
    const webhookSecret = process.env.SHIPROCKET_WEBHOOK_SECRET;
    if (!webhookSecret) {
      console.error('[webhook/order] SHIPROCKET_WEBHOOK_SECRET not configured');
      return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
    }

    const rawBody = await req.text();
    const signature = req.headers.get('x-shiprocket-signature') || req.headers.get('x-webhook-signature') || '';

    const expected = createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expected);
    const signaturesMatch =
      sigBuf.length === expBuf.length && timingSafeEqual(sigBuf, expBuf);

    // Shiprocket Checkout doesn't sign its webhooks; instead it sends a custom
    // header (Settings → Webhooks → Headers) carrying the shared secret as-is.
    // The dashboard is configured with it in x-shiprocket-signature.
    const secretBuf = Buffer.from(webhookSecret);
    const tokenMatches = [req.headers.get('x-webhook-token'), signature].some((value) => {
      const token = Buffer.from(value || '');
      return token.length === secretBuf.length && timingSafeEqual(token, secretBuf);
    });

    if (!signaturesMatch && !tokenMatches) {
      // Header names and the token's length only, never its value: enough to
      // tell a missing header from a wrong one in the Netlify function log.
      console.warn(
        `[webhook/order] rejected: headers [${Array.from(req.headers.keys()).join(', ')}], ` +
          `signature length ${signature.length}, expected ${webhookSecret.length}`,
      );
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBody);
      body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : { value: parsed };
    } catch {
      body = { unparsed_body: rawBody.slice(0, 20000) };
    }

    const { status, phone, email, payment_type, total_amount_payable, cart_data } = body;
    const rawOrderId = body.order_id;
    const order_id =
      typeof rawOrderId === 'string' ? rawOrderId.trim() : typeof rawOrderId === 'number' ? String(rawOrderId) : '';

    if (!order_id || order_id.length > 100) {
      // Keep what checkout sent even when it isn't understood, so the order can
      // be recovered and the webhook fixed instead of being lost without trace.
      console.error(`[webhook/order] no usable order_id; payload keys: ${Object.keys(body).join(', ')}`);
      const { error: keepError } = await supabase
        .from('order_events')
        .insert({ order_id: '(unrecognised)', payload: body });
      if (keepError) console.error('[webhook/order] order_events insert failed:', keepError.message);
      return NextResponse.json({ error: 'Invalid order_id' }, { status: 400 });
    }

    const safeStatus = typeof status === 'string' && ALLOWED_STATUSES.has(status)
      ? status
      : 'Confirmed';

    // Keep the raw payload first, so partner codes can be matched to orders even
    // if saving the order row below fails. A failure here never fails the webhook.
    const { error: eventError } = await supabase
      .from('order_events')
      .insert({ order_id, payload: body });
    if (eventError) {
      console.error('[webhook/order] order_events insert failed:', eventError.message);
    }

    const { error } = await supabase.from('orders').upsert(
      {
        order_id,
        customer_phone: typeof phone === 'string' ? phone.slice(0, 20) : null,
        customer_email: typeof email === 'string' ? email.slice(0, 254) : null,
        payment_type: typeof payment_type === 'string' ? payment_type.slice(0, 50) : null,
        total_amount: typeof total_amount_payable === 'number' ? total_amount_payable : null,
        status: safeStatus,
        cart_data: cart_data ?? null,
      },
      { onConflict: 'order_id' }
    );

    if (error) {
      console.error('[webhook/order] Supabase error:', error.message);
      return NextResponse.json({ error: 'DB error' }, { status: 500 });
    }

    // The order is saved; copying it to the shipping panel is a bonus that must
    // never fail the webhook (its outcome is kept on the order row instead).
    await copyToShippingPanel(supabase, order_id);

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (err) {
    console.error('[webhook/order]', err);
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }
}
