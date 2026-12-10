/**
 * Emails the customer an order confirmation once their order is saved.
 * Shiprocket only sends these on a paid plan (Engage 360), so the site sends its
 * own through Resend (resend.com), whose key lives in the Netlify environment
 * variable RESEND_API_KEY. The sender address's domain must be verified in Resend.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { Json, asString, fetchFastrrDetails, orderCreatedAt, toDate, unwrapOrder } from './shiprocketCheckout';
import { paymentBreakdown, shippingOrderRequest } from './shiprocketShipping';

const SITE = 'https://300mltea.com';
const FROM = process.env.ORDER_EMAIL_FROM || '300ml Tea <orders@300mltea.com>';
const REPLY_TO = 'tcd@thechaidealer.com';
const SUPPORT_PHONE = '+91 70424 01496';
const BRAND = '#c44b35';
/** Orders older than this are never emailed, e.g. when an old order-success page is reopened. */
const MAX_ORDER_AGE_MS = 3 * 24 * 60 * 60 * 1000;
const API_TIMEOUT_MS = 8000;

export type OrderEmail = { to: string; subject: string; html: string; text: string };

/** Why emails can't be sent yet, or null once they can. Cheap: no network. */
export function orderEmailSetupMissing(): string | null {
  return process.env.RESEND_API_KEY ? null : 'RESEND_API_KEY not set in Netlify yet';
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function rupees(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/** Builds the confirmation email, or null when the order has no usable email address. */
export function orderConfirmationEmail(orderId: string, order: Json): OrderEmail | null {
  const req = shippingOrderRequest(orderId, order);
  const to = req.billing_email.trim();
  if (!/^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i.test(to)) return null;

  const firstName = req.billing_customer_name && req.billing_customer_name !== 'Customer' ? req.billing_customer_name : '';
  const itemsTotal = req.order_items.reduce((sum, item) => sum + item.units * item.selling_price, 0);
  const payment = paymentBreakdown(order, itemsTotal);
  const { total, paidOnline, dueOnDelivery } = payment;
  const cod = payment.mode === 'partial' || payment.mode === 'cod';
  // Whatever separates the items from the total: the COD charge, or a checkout discount.
  const difference = Math.round((total - itemsTotal) * 100) / 100;
  const adjustment: [string, string] | null =
    difference > 0
      ? [cod ? 'Cash on delivery charge' : 'Other charges', rupees(difference)]
      : difference < 0
        ? ['Discount', `−${rupees(-difference)}`]
        : null;
  const addressLines = [
    [req.billing_customer_name, req.billing_last_name].filter(Boolean).join(' '),
    req.billing_address,
    req.billing_address_2,
    [req.billing_city, req.billing_state].filter(Boolean).join(', ') + (req.billing_pincode ? ` – ${req.billing_pincode}` : ''),
    req.billing_phone ? `Phone: ${req.billing_phone}` : '',
  ].filter((line) => line.trim());
  const trackUrl = `${SITE}/track-order?order_id=${encodeURIComponent(orderId)}`;
  const brewUrl = `${SITE}/tea`;

  // Amounts only when they add up: a COD order with nothing left to pay, or a
  // payment type we don't recognise, shows no amounts rather than wrong ones.
  const paymentRows: [string, string][] =
    payment.mode === 'prepaid'
      ? [['Paid online', rupees(total)]]
      : cod && dueOnDelivery > 0 && Math.abs(paidOnline + dueOnDelivery - total) < 0.01
        ? [
            ...(paidOnline > 0 ? ([['Paid online', rupees(paidOnline)]] as [string, string][]) : []),
            ['To pay on delivery (cash/UPI)', rupees(dueOnDelivery)],
          ]
        : cod
          ? [['Payment', 'Cash on Delivery']]
          : [];

  const subject = `Your 300ml Tea order is confirmed (Order ${orderId})`;

  const text = [
    `Hi${firstName ? ` ${firstName}` : ''},`,
    '',
    'Thank you for your order! It is confirmed and we are getting it ready. Orders ship within 24 hours.',
    '',
    `Order ID: ${orderId}`,
    ...req.order_items.map((item) => `${item.name} × ${item.units} – ${rupees(item.units * item.selling_price)}`),
    ...(adjustment ? [`${adjustment[0]}: ${adjustment[1]}`] : []),
    `Order total: ${rupees(total)}`,
    ...paymentRows.map(([label, value]) => `${label}: ${value}`),
    '',
    'Delivering to:',
    ...addressLines,
    '',
    `Track your order: ${trackUrl}`,
    `How to brew: ${brewUrl}`,
    '',
    `Questions? Reply to this email or call/WhatsApp ${SUPPORT_PHONE}.`,
    '',
    'The Chai Dealer Pvt. Ltd. · 300mltea.com',
  ].join('\n');

  const e = escapeHtml;
  const cell = 'padding:10px 0;border-bottom:1px solid #f0e8e0;font-size:15px;color:#2b1d14;';
  const itemRows = req.order_items
    .map(
      (item) => `<tr>
        <td style="${cell}">${e(item.name)} <span style="color:#8a7a6e;">× ${item.units}</span></td>
        <td style="${cell}text-align:right;white-space:nowrap;">${rupees(item.units * item.selling_price)}</td>
      </tr>`,
    )
    .join('') +
    (adjustment
      ? `<tr>
        <td style="${cell}">${e(adjustment[0])}</td>
        <td style="${cell}text-align:right;white-space:nowrap;">${adjustment[1]}</td>
      </tr>`
      : '');
  const payRows = paymentRows
    .map(
      ([label, value]) => `<tr>
        <td style="padding:4px 0;font-size:14px;color:#5c4b3f;">${e(label)}</td>
        <td style="padding:4px 0;font-size:14px;color:#5c4b3f;text-align:right;white-space:nowrap;">${value}</td>
      </tr>`,
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(subject)}</title></head>
<body style="margin:0;padding:0;background:#faf6f1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;">Order ${e(orderId)} is confirmed. Ships within 24 hours.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#faf6f1;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;">
  <tr><td align="center" style="background:${BRAND};padding:24px;">
    <img src="${SITE}/brand/icon-512.png" width="88" height="88" alt="300ml Tea" style="display:block;border:0;border-radius:12px;">
  </td></tr>
  <tr><td style="padding:28px 28px 8px;">
    <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#2b1d14;">${firstName ? `Hi ${e(firstName)}, your` : 'Your'} order is confirmed!</h1>
    <p style="margin:0;font-size:15px;line-height:1.6;color:#5c4b3f;">Thank you for choosing 300ml Tea. We're getting your chai ready, and orders ship within 24 hours.</p>
  </td></tr>
  <tr><td style="padding:16px 28px 0;">
    <div style="background:#faf6f1;border-radius:10px;padding:12px 16px;font-size:14px;color:#5c4b3f;">Order ID<br><strong style="font-size:16px;color:#2b1d14;word-break:break-all;">${e(orderId)}</strong></div>
  </td></tr>
  <tr><td style="padding:12px 28px 0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      ${itemRows}
      <tr>
        <td style="padding:12px 0 4px;font-size:16px;font-weight:bold;color:#2b1d14;">Order total</td>
        <td style="padding:12px 0 4px;font-size:16px;font-weight:bold;color:#2b1d14;text-align:right;white-space:nowrap;">${rupees(total)}</td>
      </tr>
      ${payRows}
    </table>
  </td></tr>
  <tr><td style="padding:20px 28px 0;">
    <p style="margin:0 0 6px;font-size:13px;font-weight:bold;letter-spacing:.04em;text-transform:uppercase;color:#8a7a6e;">Delivering to</p>
    <p style="margin:0;font-size:15px;line-height:1.6;color:#2b1d14;">${addressLines.map(e).join('<br>')}</p>
  </td></tr>
  <tr><td align="center" style="padding:28px 28px 8px;">
    <a href="${e(trackUrl)}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;font-size:16px;font-weight:bold;padding:14px 32px;border-radius:999px;">Track your order</a>
  </td></tr>
  <tr><td align="center" style="padding:4px 28px 24px;">
    <a href="${brewUrl}" style="font-size:14px;color:${BRAND};">Watch how to brew the perfect cup →</a>
  </td></tr>
  <tr><td style="padding:18px 28px;background:#faf6f1;font-size:13px;line-height:1.6;color:#8a7a6e;text-align:center;">
    Questions? Just reply to this email, or call/WhatsApp <a href="tel:+917042401496" style="color:#8a7a6e;">${SUPPORT_PHONE}</a>.<br>
    The Chai Dealer Pvt. Ltd. · <a href="${SITE}" style="color:#8a7a6e;">300mltea.com</a>
  </td></tr>
</table>
</td></tr>
</table>
</body></html>`;

  return { to, subject, html, text };
}

async function sendWithResend(orderId: string, email: OrderEmail): Promise<string | null> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      // Resend drops a repeat with the same key for 24 hours: a second guard against duplicates.
      'Idempotency-Key': `order-confirmation/${orderId}`.slice(0, 256),
    },
    body: JSON.stringify({
      from: FROM,
      to: [email.to],
      reply_to: REPLY_TO,
      subject: email.subject,
      html: email.html,
      text: email.text,
    }),
  });
  if (res.ok) return null;
  const data = await res.json().catch(() => ({}));
  return `Resend refused the email (${res.status}): ${asString(data?.message) || 'no message'}`;
}

/**
 * Sends the order's confirmation email once. Several requests can ask for the
 * same order; the order row's confirmation_email_sent_at stops repeats.
 * Pass `order` when Shiprocket's order details are already at hand. Never throws.
 */
export async function sendOrderConfirmation(supabase: SupabaseClient, orderId: string, order?: Json | null) {
  try {
    const missing = orderEmailSetupMissing();
    if (missing) {
      console.info(`[order-email] not emailing ${orderId}: ${missing}`);
      return;
    }

    let details = order ?? null;
    if (!details) {
      const fetched = await fetchFastrrDetails(orderId);
      details = fetched.ok ? unwrapOrder(fetched.payload) : null;
      if (!details) {
        console.error(`[order-email] not emailing ${orderId}: could not read the order (${fetched.status})`);
        return;
      }
    }

    const placedAt = toDate(orderCreatedAt(details));
    if (placedAt && Date.now() - placedAt.getTime() > MAX_ORDER_AGE_MS) return;

    const email = orderConfirmationEmail(orderId, details);
    if (!email) {
      console.info(`[order-email] not emailing ${orderId}: no email address on the order`);
      return;
    }

    // Claim the order first so two requests arriving together can't both send.
    const { data: claimed, error: claimError } = await supabase
      .from('orders')
      .update({ confirmation_email_sent_at: new Date().toISOString(), confirmation_email_error: null })
      .eq('order_id', orderId)
      .is('confirmation_email_sent_at', null)
      .select('order_id');
    if (claimError) {
      console.error(
        `[order-email] not emailing ${orderId}: run supabase/migrations/20261210120000_orders_confirmation_email.sql (${claimError.message})`,
      );
      return;
    }
    if (!claimed?.length) return; // already sent, or being sent right now

    const error = await sendWithResend(orderId, email).catch((err) => `Sending failed: ${String(err)}`);
    if (!error) return;

    // On failure release the claim, so the next request for this order tries again.
    console.error(`[order-email] ${orderId}: ${error}`);
    const { error: saveError } = await supabase
      .from('orders')
      .update({ confirmation_email_sent_at: null, confirmation_email_error: error.slice(0, 500) })
      .eq('order_id', orderId);
    if (saveError) console.error('[order-email] saving email result failed:', saveError.message);
  } catch (err) {
    console.error('[order-email] sending confirmation failed:', err);
  }
}
