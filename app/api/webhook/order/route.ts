import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createHmac, timingSafeEqual } from 'crypto';
import { copyToShippingPanel } from '@/lib/shippingSync';
import { sendOrderConfirmation } from '@/lib/orderEmail';

const ALLOWED_STATUSES = new Set([
  'Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered',
  'Cancelled', 'Returned', 'Failed',
]);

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

    // Checkout's "Order Placed" message names the cart, not the order (no
    // order_id, and its cart_id differs from the order ID). Keep it under the
    // cart and acknowledge it: the order itself is picked up by /api/order/register
    // from the order-success page, which does carry the order ID.
    const cartId = typeof body.cart_id === 'string' ? body.cart_id.trim().slice(0, 90) : '';
    if (!order_id && cartId) {
      const { error: cartError } = await supabase
        .from('order_events')
        .insert({ order_id: `cart:${cartId}`, payload: body });
      if (cartError) console.error('[webhook/order] order_events insert failed:', cartError.message);
      return NextResponse.json({ received: true }, { status: 200 });
    }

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
    // The same goes for the customer's confirmation email (sent once per order).
    await Promise.all([copyToShippingPanel(supabase, order_id), sendOrderConfirmation(supabase, order_id)]);

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (err) {
    console.error('[webhook/order]', err);
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }
}
