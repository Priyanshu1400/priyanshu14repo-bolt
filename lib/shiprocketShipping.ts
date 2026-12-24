/**
 * Copies a Shiprocket Checkout order into the Shiprocket shipping panel
 * (app.shiprocket.in), where it waits under Orders → New to be shipped.
 *
 * Shiprocket confirmed (ticket 9853981) that checkout orders on a custom
 * website never reach the shipping panel by themselves; they must be created
 * there through the shipping API. That API logs in with an "API user"
 * (Settings → API in the shipping panel), whose login lives in the Netlify
 * environment variables SHIPROCKET_SHIPPING_EMAIL / SHIPROCKET_SHIPPING_PASSWORD.
 */
import { COD_CHARGE, TEA_UNIT_PRICE } from './pricing';
import { Json, asNumber, asRecord, asString, customerName, orderCreatedAt, pick, toDate } from './shiprocketCheckout';

const API = 'https://apiv2.shiprocket.in/v1/external';

/**
 * The pickup address's nickname exactly as saved under Settings → Pick Up
 * Address, and one packed box (kg and cm). Orders are not sent until both are set.
 */
export const SHIPPING_SETUP: {
  pickupLocation: string | null;
  box: { weightKg: number; lengthCm: number; breadthCm: number; heightCm: number } | null;
} = {
  pickupLocation: 'work',
  // The printed tea box, measured: 24.5 × 10.5 × 7.5 cm and 390 g with the tea in it
  // (0.386 kg volumetric, ÷5000). If it ships inside an outer carton, use the carton's
  // outside size and packed weight instead.
  box: { weightKg: 0.39, lengthCm: 24.5, breadthCm: 10.5, heightCm: 7.5 },
};

export type ShippingResult =
  | { ok: true; shippingOrderId: string; shipmentId: string }
  | { ok: false; skipped: boolean; error: string };

/** Why orders can't be sent yet, or null once everything is set up. Cheap: no network. */
export function shippingSetupMissing(): string | null {
  if (!process.env.SHIPROCKET_SHIPPING_EMAIL || !process.env.SHIPROCKET_SHIPPING_PASSWORD) {
    return 'Shipping API user not set in Netlify yet';
  }
  if (!SHIPPING_SETUP.pickupLocation || !SHIPPING_SETUP.box) {
    return 'Pickup address nickname or box size not set yet';
  }
  return null;
}

/** No shipping API call may hold up the order webhook for long. */
const API_TIMEOUT_MS = 8000;

let cachedToken: { value: string; expires: number } | null = null;

/** Shiprocket tokens last 10 days; refresh after 9 so one never expires mid-call. */
async function token(forceNew = false): Promise<string> {
  if (!forceNew && cachedToken && cachedToken.expires > Date.now()) return cachedToken.value;
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: process.env.SHIPROCKET_SHIPPING_EMAIL,
      password: process.env.SHIPROCKET_SHIPPING_PASSWORD,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) {
    throw new Error(`Shipping API login failed (${res.status}): ${asString(data.message) || 'no token'}`);
  }
  cachedToken = { value: data.token, expires: Date.now() + 9 * 24 * 60 * 60 * 1000 };
  return data.token;
}

/** "2026-12-02 22:07" in Indian time, the format the shipping API expects. */
function shippingDate(value: unknown): string {
  const date = toDate(value) ?? new Date();
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

function lastTenDigits(value: unknown): string {
  return asString(value).replace(/\D/g, '').slice(-10);
}

function addressRecord(order: Json): Json | null {
  return (
    asRecord(order.shipping_address) ||
    asRecord(order.delivery_address) ||
    asRecord(order.address) ||
    asRecord(order.customer_address) ||
    asRecord(asRecord(order.customer)?.address)
  );
}

export type PaymentMode = 'prepaid' | 'partial' | 'cod' | 'unknown';

/**
 * How the order was paid, read from every payment field checkout sends (one of
 * them alone can be just "PENDING" or "SUCCESS"). Partial COD is checked first:
 * "PARTIAL_PAID" also contains "paid". Anything not clearly recognised is
 * 'unknown', so it is never guessed as prepaid (the courier would collect ₹0).
 */
export function paymentMode(order: Json): PaymentMode {
  const raw = ['payment_type', 'payment_method', 'payment_mode', 'payment_status']
    .map((key) => asString(order[key]))
    .join(' ')
    .toLowerCase()
    .replace(/[_-]+/g, ' ');
  if (raw.includes('partial')) return 'partial';
  // Whole words only: "cashfree" is an online gateway, "unpaid" is not paid.
  if (/\b(cod|cash|postpaid)\b|on ?delivery/.test(raw)) return 'cod';
  if (/\b(prepaid|paid|online|upi|card|credit|debit|net ?banking|wallet|emi|captured|razorpay|payu|cashfree|phonepe|gpay|paytm)\b|success/.test(raw)) {
    return 'prepaid';
  }
  return 'unknown';
}

/**
 * Online payments already collected (the advance on partial COD, if any).
 * Checkout's `payments` list can also carry the cash-on-delivery part, or one
 * entry for the whole order, so summing it once told the courier to collect ₹0
 * on a partial COD order. Only successful online entries count, and a partial
 * COD advance that isn't clearly less than the total falls back to the fixed
 * advance set in the checkout dashboard (COD_CHARGE).
 */
function advancePaid(order: Json, total: number, mode: 'partial' | 'cod'): number {
  const payments = Array.isArray(order.payments) ? order.payments : [];
  const sum = payments.reduce<number>((acc, payment) => {
    const rec = asRecord(payment);
    const kind = asString(pick(rec, ['payment_mode', 'payment_method', 'payment_type', 'method', 'mode', 'type'])).toLowerCase();
    const status = asString(pick(rec, ['status', 'payment_status'])).toLowerCase();
    if (kind.includes('cod') || kind.includes('cash')) return acc;
    if (/fail|pending|initiat|cancel|refund|declin/.test(status)) return acc;
    return acc + (asNumber(pick(rec, ['amount', 'paid_amount', 'payment_amount'])) ?? 0);
  }, 0);
  if (sum > 0 && sum < total) return sum;
  return mode === 'partial' ? Math.min(COD_CHARGE, total) : 0;
}

export type PaymentBreakdown = {
  mode: PaymentMode;
  total: number;
  /** Online so far: the whole total if prepaid, the advance on partial COD. */
  paidOnline: number;
  /** What the courier collects; 0 for prepaid and unknown. */
  dueOnDelivery: number;
};

/**
 * The one place that decides who pays what. The shipping panel order, the
 * confirmation email, the order page and tracking all use it, so they agree.
 * `itemsTotal` is the fallback when checkout sends no order total.
 */
export function paymentBreakdown(order: Json, itemsTotal: number): PaymentBreakdown {
  const mode = paymentMode(order);
  const total = asNumber(pick(order, ['total_amount_payable', 'total', 'amount', 'total_amount'])) ?? itemsTotal;
  const round = (n: number) => Math.max(0, Math.round(n * 100) / 100);
  if (mode === 'prepaid') return { mode, total, paidOnline: total, dueOnDelivery: 0 };
  if (mode === 'unknown') return { mode, total, paidOnline: 0, dueOnDelivery: 0 };
  const advance = advancePaid(order, total, mode);
  return { mode, total, paidOnline: round(advance), dueOnDelivery: round(total - advance) };
}

/** "Partially paid: ₹50 online, ₹199 on delivery", "Paid online", … for the order and tracking pages. */
export function paymentSummary(breakdown: PaymentBreakdown, raw = ''): string {
  const r = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  switch (breakdown.mode) {
    case 'prepaid':
      return 'Paid online';
    case 'partial':
      return `Partially paid: ${r(breakdown.paidOnline)} online, ${r(breakdown.dueOnDelivery)} on delivery`;
    case 'cod':
      return breakdown.paidOnline > 0
        ? `Cash on Delivery: ${r(breakdown.paidOnline)} paid online, ${r(breakdown.dueOnDelivery)} on delivery`
        : `Cash on Delivery: ${r(breakdown.dueOnDelivery)} on delivery`;
    default:
      return raw || '—';
  }
}

/** Builds the shipping panel's "create order" request from a checkout order. */
export function shippingOrderRequest(orderId: string, order: Json) {
  const address = addressRecord(order) ?? {};
  const customer = asRecord(order.customer) || asRecord(order.customer_details) || {};
  const [firstName, ...rest] = (customerName(order) || 'Customer').split(' ');

  const cartItems = Array.isArray(order.items)
    ? order.items
    : Array.isArray(asRecord(order.cart_data)?.items)
      ? (asRecord(order.cart_data)?.items as unknown[])
      : [];
  const items = cartItems.map((item, index) => {
    const rec = asRecord(item) ?? {};
    return {
      name: asString(pick(rec, ['name', 'product_name', 'title'])) || '300ml Tea – Adrak & Elaichi',
      sku: asString(pick(rec, ['sku', 'variant_id', 'product_id'])) || `300ML-TEA-${index + 1}`,
      units: Math.max(1, Math.round(asNumber(pick(rec, ['quantity', 'qty'])) ?? 1)),
      selling_price: asNumber(pick(rec, ['price', 'unit_price', 'selling_price'])) ?? TEA_UNIT_PRICE,
    };
  });
  if (items.length === 0) {
    items.push({ name: '300ml Tea – Adrak & Elaichi', sku: '300ML-TEA-1', units: 1, selling_price: TEA_UNIT_PRICE });
  }
  const itemsTotal = items.reduce((sum, item) => sum + item.units * item.selling_price, 0);

  const payment = paymentBreakdown(order, itemsTotal);
  const packs = items.reduce((sum, item) => sum + item.units, 0);

  return {
    order_id: orderId,
    order_date: shippingDate(orderCreatedAt(order)),
    pickup_location: SHIPPING_SETUP.pickupLocation,
    billing_customer_name: firstName,
    billing_last_name: rest.join(' '),
    billing_address: asString(pick(address, ['address', 'address_1', 'address1', 'line1', 'street'])),
    billing_address_2: asString(pick(address, ['address_2', 'address2', 'line2', 'landmark'])),
    billing_city: asString(pick(address, ['city'])),
    billing_pincode: asString(pick(address, ['pincode', 'zip', 'postal_code'])),
    billing_state: asString(pick(address, ['state'])),
    billing_country: asString(pick(address, ['country'])) || 'India',
    billing_email: asString(pick(customer, ['email', 'customer_email']) || pick(order, ['email', 'customer_email'])),
    billing_phone: lastTenDigits(
      pick(address, ['phone', 'mobile']) || pick(customer, ['phone', 'mobile']) || pick(order, ['phone', 'customer_phone']),
    ),
    shipping_is_billing: true,
    order_items: items,
    payment_method: payment.mode === 'prepaid' ? 'Prepaid' : 'COD',
    // For COD the shipping panel collects sub_total in cash, so it is exactly what is still owed.
    // For prepaid it is the order's value: what was actually paid, after any checkout discount.
    sub_total: payment.mode === 'prepaid' ? payment.total : payment.dueOnDelivery,
    length: SHIPPING_SETUP.box?.lengthCm,
    breadth: SHIPPING_SETUP.box?.breadthCm,
    // One box per pack, stacked: height and weight scale with the number of packs.
    height: SHIPPING_SETUP.box ? SHIPPING_SETUP.box.heightCm * packs : undefined,
    weight: SHIPPING_SETUP.box ? Math.round(SHIPPING_SETUP.box.weightKg * packs * 1000) / 1000 : undefined,
  };
}

/** Creates the order in the shipping panel. Never throws. */
export async function createShippingOrder(orderId: string, order: Json): Promise<ShippingResult> {
  const missing = shippingSetupMissing();
  if (missing) return { ok: false, skipped: true, error: missing };

  // Never guess how an unrecognised order was paid: a wrong guess either lets the
  // courier hand it over for free or charges the customer twice.
  if (paymentMode(order) === 'unknown') {
    const raw = ['payment_type', 'payment_method', 'payment_mode', 'payment_status']
      .map((key) => asString(order[key]))
      .filter(Boolean)
      .join(' / ');
    return {
      ok: false,
      skipped: false,
      error: `Payment type not recognised ("${raw || 'none'}"): add this order in the shipping panel by hand`,
    };
  }

  const body = JSON.stringify(shippingOrderRequest(orderId, order));
  try {
    let res: Response | null = null;
    for (const forceNew of [false, true]) {
      res = await fetch(`${API}/orders/create/adhoc`, {
        method: 'POST',
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token(forceNew)}` },
        body,
      });
      if (res.status !== 401) break; // expired token: log in again once
    }
    const data = await res!.json().catch(() => ({}));
    const shippingOrderId = asString(data.order_id);
    if (res!.ok && shippingOrderId) {
      return { ok: true, shippingOrderId, shipmentId: asString(data.shipment_id) };
    }
    const message = asString(data.message) || JSON.stringify(data.errors ?? data).slice(0, 300);
    return { ok: false, skipped: false, error: `Shipping panel refused the order (${res!.status}): ${message}` };
  } catch (err) {
    return { ok: false, skipped: false, error: err instanceof Error ? err.message : 'Shipping API unreachable' };
  }
}

/**
 * Off until the shipping panel's invoices are right: the buyer name shows as
 * "Not Authorized" for the API user, there is no HSN / GST rate, and the prepaid
 * discount isn't itemised. While off, "View Invoice" stays greyed out and the
 * invoice route shows its "not ready yet" page.
 */
export const INVOICE_LINK_ENABLED = false;

/**
 * The PDF link of an order's invoice, generated by the shipping panel from its
 * own invoice settings (company name, GSTIN, logo). Null when it can't be made
 * (order not in the shipping panel yet, API refused, …). Never throws.
 */
export async function shippingInvoiceUrl(shippingOrderId: string): Promise<string | null> {
  if (!INVOICE_LINK_ENABLED || !/^\d+$/.test(shippingOrderId) || shippingSetupMissing()) return null;
  try {
    let res: Response | null = null;
    for (const forceNew of [false, true]) {
      res = await fetch(`${API}/orders/print/invoice`, {
        method: 'POST',
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token(forceNew)}` },
        body: JSON.stringify({ ids: [shippingOrderId] }),
      });
      if (res.status !== 401) break; // expired token: log in again once
    }
    const data = await res!.json().catch(() => ({}));
    const url = asString(data.invoice_url);
    if (res!.ok && /^https:\/\//.test(url)) return url;
    console.error(`[invoice] shipping panel gave no invoice for ${shippingOrderId} (${res!.status}):`, JSON.stringify(data).slice(0, 300));
    return null;
  } catch (err) {
    console.error(`[invoice] ${shippingOrderId}:`, err instanceof Error ? err.message : err);
    return null;
  }
}
