/**
 * Reading orders from Shiprocket Checkout's order-details API. Shared by order
 * tracking (/api/track-order) and the order webhook, which copies each new
 * order into the Shiprocket shipping panel.
 */
import { createHmac } from 'crypto';

const FASTRR_URLS = [
  'https://fastrr-api.pickrr.com/api/v1/custom-platform-order/details',
  'https://fastrr-api-dev.pickrr.com/api/v1/custom-platform-order/details',
  'https://checkout-api.shiprocket.com/api/v1/custom-platform-order/details',
];

export type Json = Record<string, unknown>;

export function asRecord(value: unknown): Json | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
}

export function asString(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' ? value.trim() : '';
}

export function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.replace(/[^\d.]/g, ''));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function pick(source: Json | null, keys: string[]): unknown {
  if (!source) return undefined;
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null && source[key] !== '') {
      return source[key];
    }
  }
  return undefined;
}

export function unwrapOrder(payload: unknown): Json | null {
  const root = asRecord(payload);
  if (!root) return null;
  const nested =
    asRecord(root.data) ||
    asRecord(root.result) ||
    asRecord(root.order) ||
    asRecord(asRecord(root.data)?.order) ||
    asRecord(asRecord(root.result)?.order);
  return nested || root;
}

/**
 * Shiprocket sends dates as ISO strings, "YYYY-MM-DD HH:mm:ss", or Unix
 * timestamps (seconds or milliseconds, sometimes as strings). Null if none of those.
 * Times with no zone are Indian local time; the server itself runs on UTC.
 */
export function toDate(value: unknown): Date | null {
  const raw = asString(value);
  if (!raw) return null;
  let date: Date;
  if (/^\d{9,13}$/.test(raw)) {
    const n = Number(raw);
    date = new Date(raw.length <= 10 ? n * 1000 : n);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    date = new Date(`${raw}T00:00:00+05:30`);
  } else {
    const iso = raw.replace(' ', 'T');
    const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(iso);
    date = new Date(/^\d{4}-\d{2}-\d{2}T/.test(iso) && !hasZone ? `${iso}+05:30` : raw);
  }
  const year = date.getFullYear();
  return Number.isNaN(date.getTime()) || year < 2020 || year > 2100 ? null : date;
}

/**
 * When the order was placed. Shiprocket's details API has no reliable order
 * timestamp: `order_created_date` comes back as the time of the request itself.
 * The first payment's `created_at` is when checkout completed (prepaid, or the
 * advance on partial COD), so that wins; the other keys cover replies that do
 * carry an order time.
 */
export function orderCreatedAt(order: Json): unknown {
  const payments = Array.isArray(order.payments) ? order.payments : [];
  const firstPayment = payments
    .map((payment) => toDate(asRecord(payment)?.created_at))
    .filter((date): date is Date => date !== null)
    .sort((a, b) => a.getTime() - b.getTime())[0];
  if (firstPayment) return firstPayment.toISOString();
  return (
    pick(order, ['order_placed_at', 'placed_at', 'placed_on', 'created_at', 'createdAt', 'created_on']) ||
    asRecord(order.order)?.created_at
  );
}

/** Name from a customer/address record: "name", "full_name", or first + last. */
export function personName(rec: Json | null): string {
  if (!rec) return '';
  const whole = asString(pick(rec, ['name', 'full_name', 'customer_name', 'consignee_name', 'buyer_name', 'billing_name']));
  if (whole) return whole;
  return [asString(pick(rec, ['first_name', 'firstname', 'fname'])), asString(pick(rec, ['last_name', 'lastname', 'lname']))]
    .filter(Boolean)
    .join(' ');
}

export function customerName(order: Json): string {
  const sources = [
    asRecord(order.customer),
    asRecord(order.customer_details),
    asRecord(order.shipping_address),
    asRecord(order.billing_address),
    asRecord(order.delivery_address),
    asRecord(order.address),
    asRecord(order.customer_address),
    order,
  ];
  for (const source of sources) {
    const name = personName(source);
    if (name) return name;
  }
  return '';
}

export function isNotFound(payload: unknown, status: number): boolean {
  if (status === 404) return true;
  const root = asRecord(payload);
  const message = asString(root?.error || root?.message || asRecord(root?.data)?.error).toLowerCase();
  if (message.includes('not found') || message.includes('no order') || message.includes('invalid')) return true;
  const order = unwrapOrder(payload);
  if (!order) return true;
  const hasIdentity = Boolean(
    pick(order, ['order_id', 'awb', 'awb_code', 'shipment_id', 'status', 'current_status'])
  );
  return !hasIdentity;
}

export async function fetchFastrrDetails(id: string): Promise<{ status: number; payload: unknown; ok: boolean }> {
  const apiKey = process.env.SHIPROCKET_API_KEY;
  const secret = process.env.SHIPROCKET_SECRET_KEY;
  if (!apiKey || !secret) {
    throw new Error('missing_keys');
  }

  const bodies = [
    JSON.stringify({ order_id: id, timestamp: new Date().toISOString() }),
    JSON.stringify({ awb: id, timestamp: new Date().toISOString() }),
  ];

  let lastStatus = 500;
  let lastPayload: unknown = null;

  for (const url of FASTRR_URLS) {
    for (const bodyString of bodies) {
      const hmacSignature = createHmac('sha256', secret).update(bodyString).digest('base64');
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Api-Key': apiKey,
            'X-Api-HMAC-SHA256': hmacSignature,
          },
          body: bodyString,
        });
        const payload = await response.json().catch(() => null);
        lastStatus = response.status;
        lastPayload = payload;
        if (response.ok && payload && !isNotFound(payload, response.status)) {
          return { status: response.status, payload, ok: true };
        }
      } catch {
        lastStatus = 500;
      }
    }
  }

  return { status: lastStatus, payload: lastPayload, ok: false };
}
