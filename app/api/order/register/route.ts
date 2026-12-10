import { NextRequest, NextResponse } from 'next/server';
import { supabaseService } from '@/lib/adminAuth';
import { asNumber, asRecord, asString, fetchFastrrDetails, pick, unwrapOrder } from '@/lib/shiprocketCheckout';
import { copyToShippingPanel } from '@/lib/shippingSync';
import { sendOrderConfirmation } from '@/lib/orderEmail';

const ORDER_ID_RE = /^[a-zA-Z0-9_-]{6,100}$/;

/**
 * Called by the order-success page with the order ID from Shiprocket's redirect.
 * Checkout's own webhook names only the cart, so this is where an order gets
 * saved to our orders table and copied to the shipping panel.
 *
 * Nothing the browser sends is trusted beyond the ID: the order is read back
 * from Shiprocket, so only real orders are saved. Safe to call repeatedly — an
 * existing row is left as it is, and the shipping copy happens once.
 */
export async function POST(req: NextRequest) {
  let orderId = '';
  try {
    const body = await req.json().catch(() => ({}));
    orderId = asString(asRecord(body)?.order_id).trim();
    if (!ORDER_ID_RE.test(orderId)) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    const fetched = await fetchFastrrDetails(orderId);
    const order = fetched.ok ? unwrapOrder(fetched.payload) : null;
    if (!order) {
      return NextResponse.json({ ok: false }, { status: 404 });
    }

    const customer = asRecord(order.customer) || asRecord(order.customer_details) || order;
    const address = asRecord(order.shipping_address) || asRecord(order.billing_address);
    const phone = asString(pick(address, ['phone', 'mobile']) || pick(customer, ['phone', 'mobile', 'customer_phone']));
    const email = asString(pick(customer, ['email', 'customer_email']) || pick(order, ['email', 'customer_email']));
    const payment = asString(pick(order, ['payment_type', 'payment_method', 'payment_status', 'payment_mode']));
    const total = asNumber(pick(order, ['total_amount_payable', 'total', 'amount', 'total_amount', 'paid_amount']));
    const items = Array.isArray(order.items) ? order.items : asRecord(order.cart_data)?.items;

    const supabase = supabaseService();
    const { data: inserted, error } = await supabase.from('orders').upsert(
      {
        order_id: orderId,
        customer_phone: phone ? phone.slice(0, 20) : null,
        customer_email: email ? email.slice(0, 254) : null,
        payment_type: payment ? payment.slice(0, 50) : null,
        total_amount: total,
        status: 'Confirmed',
        cart_data: Array.isArray(items) ? { items } : null,
      },
      { onConflict: 'order_id', ignoreDuplicates: true },
    ).select('order_id');
    if (error) {
      console.error(`[order/register] saving ${orderId} failed:`, error.message);
      return NextResponse.json({ ok: false }, { status: 500 });
    }

    // Keep what Shiprocket reported for a new order, so how each payment method
    // comes through (UPI, card, COD, partial COD) can be checked against real data.
    if (inserted?.length) {
      const { error: eventError } = await supabase
        .from('order_events')
        .insert({ order_id: orderId, payload: { source: 'order-success', details: order } });
      if (eventError) console.error('[order/register] order_events insert failed:', eventError.message);
    }

    // Neither of these ever throws; run together so the request stays quick.
    await Promise.all([
      copyToShippingPanel(supabase, orderId, order),
      sendOrderConfirmation(supabase, orderId, order),
    ]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(`[order/register] ${orderId || 'unknown order'}:`, err);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
