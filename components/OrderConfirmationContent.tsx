'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { FileText, MapPin, Phone } from 'lucide-react';
import { TEA_UNIT_PRICE } from '@/lib/pricing';
import { useCart } from '@/components/CartContext';

/** Query names Shiprocket (or a payment gateway) may use for the order number on the redirect. */
const ORDER_ID_PARAMS = [
  'order_id', 'orderId', 'orderid', 'oid', 'order', 'order_number', 'orderNumber',
  'platform_order_id', 'fastrr_order_id', 'sr_order_id', 'awb',
];

interface StoredOrder {
  order_id: string;
  customer_phone?: string | null;
  customer_email?: string | null;
  payment_type?: string | null;
  total_amount?: number | string | null;
  status?: string | null;
  cart_data?: unknown;
  created_at?: string | null;
}

interface LineItem {
  name: string;
  sachets: string;
  price: string;
  quantity: number;
  image: string;
  invoiceUrl: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' ? value.trim() : '';
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.replace(/[^\d.]/g, ''));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function formatDate(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.getDate()} ${date.toLocaleString('en-IN', { month: 'long' })}, ${date.getFullYear()}`;
}

function paymentLabel(raw?: string | null): string {
  const value = (raw || '').toLowerCase();
  if (!value) return '—';
  if (value.includes('cod') || value.includes('cash')) return 'Cash on Delivery';
  if (value.includes('paid') || value.includes('prepaid') || value.includes('online') || value.includes('success')) {
    return 'Paid';
  }
  return raw || '—';
}

function formatAddress(cartData: unknown): string {
  const cart = asRecord(cartData);
  const shipping =
    asRecord(cart?.shipping_address) ||
    asRecord(cart?.delivery_address) ||
    asRecord(cart?.address) ||
    asRecord(cart?.customer);
  if (shipping) {
    const parts = [
      asString(shipping.address || shipping.address_1 || shipping.line1 || shipping.street),
      asString(shipping.address_2 || shipping.line2),
      asString(shipping.city),
      asString(shipping.state),
      asString(shipping.pincode || shipping.zip),
      asString(shipping.country),
    ].filter(Boolean);
    if (parts.length) return parts.join('\n');
  }
  return 'Delivery details will appear here once the shipment is confirmed.';
}

function parseItems(cartData: unknown, fallbackTotal?: number | null): LineItem[] {
  const cart = asRecord(cartData);
  const rawItems = Array.isArray(cart?.items)
    ? cart?.items ?? []
    : Array.isArray(cartData)
      ? cartData
      : [];

  if (!rawItems.length) {
    const quantity = fallbackTotal && fallbackTotal >= TEA_UNIT_PRICE ? Math.max(1, Math.round(fallbackTotal / TEA_UNIT_PRICE)) : 1;
    return [
      {
        name: '300ml Tea – Adrak & Elaichi',
        sachets: '(10 Sachets)',
        price: `Rs. ${TEA_UNIT_PRICE}`,
        quantity,
        image: '/product/box-hero.webp',
        invoiceUrl: '',
      },
    ];
  }

  return rawItems.map((item) => {
    const rec = asRecord(item) || {};
    const quantity = asNumber(rec.quantity ?? rec.qty) ?? 1;
    const price = asNumber(rec.price ?? rec.unit_price) ?? TEA_UNIT_PRICE;
    return {
      name: asString(rec.name || rec.product_name || rec.title) || '300ml Tea – Adrak & Elaichi',
      sachets: '(10 Sachets)',
      price: `Rs. ${price}`,
      quantity,
      image: asString(rec.image || rec.image_url) || '/product/box-hero.webp',
      invoiceUrl: asString(rec.invoice_url || rec.invoice),
    };
  });
}

function contactName(cartData: unknown): string {
  const cart = asRecord(cartData);
  const customer = asRecord(cart?.customer) || cart;
  return asString(customer?.name || customer?.full_name || customer?.first_name) || '—';
}

/** Everything the page shows about one order, whichever source it came from. */
interface OrderDetails {
  orderId: string;
  orderDate: string;
  totalPaid: string;
  paymentStatus: string;
  items: LineItem[];
  deliveryAddress: string;
  contact: { name: string; mobile: string; email: string };
}

/** "PARTIAL_PAID" -> "Partially paid (rest on delivery)", "COD" -> "Cash on Delivery", … */
function readablePayment(raw: string): string {
  const value = raw.toLowerCase();
  if (value.includes('partial')) return 'Partially paid (rest on delivery)';
  return paymentLabel(raw);
}

/** Looks the order up in Shiprocket through /api/track-order. */
async function fromShiprocket(orderId: string): Promise<OrderDetails | null> {
  try {
    const res = await fetch('/api/track-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: orderId }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const product = asRecord(data.product);
    const contact = asRecord(data.contact);
    return {
      orderId: asString(data.orderId) || orderId,
      orderDate: asString(data.orderDate) && data.orderDate !== '—' ? data.orderDate : formatDate(new Date().toISOString()),
      totalPaid: asString(data.totalPaid),
      // Already worded with amounts by the server ("Partially paid: ₹50 online, ₹199 on delivery").
      paymentStatus: asString(data.paymentStatus),
      items: product
        ? [{
            name: asString(product.name) || '300ml Tea – Adrak & Elaichi',
            sachets: asString(product.sachets) || '(10 Sachets)',
            price: asString(product.price) || `Rs. ${TEA_UNIT_PRICE}`,
            quantity: asNumber(product.quantity) ?? 1,
            image: asString(product.image) || '/product/box-hero.webp',
            invoiceUrl: asString(product.invoiceUrl),
          }]
        : [],
      deliveryAddress: asString(data.deliveryAddress),
      contact: {
        name: asString(contact?.name) || '—',
        mobile: asString(contact?.mobile) || '—',
        email: asString(contact?.email) || '—',
      },
    };
  } catch {
    return null;
  }
}

/** Falls back to the copy of the order our Shiprocket webhook saved in Supabase. */
async function fromOurDatabase(orderId: string): Promise<OrderDetails | null> {
  try {
    const res = await fetch(`/api/order/${encodeURIComponent(orderId)}`);
    if (!res.ok) return null;
    const stored: StoredOrder = await res.json();
    const total = asNumber(stored.total_amount);
    return {
      orderId: stored.order_id,
      orderDate: formatDate(stored.created_at || new Date().toISOString()),
      totalPaid: total !== null ? `Rs. ${total}` : '',
      paymentStatus: stored.payment_type ? readablePayment(stored.payment_type) : '',
      items: parseItems(stored.cart_data, total),
      deliveryAddress: formatAddress(stored.cart_data),
      contact: {
        name: contactName(stored.cart_data),
        mobile: stored.customer_phone || '—',
        email: stored.customer_email || '—',
      },
    };
  } catch {
    return null;
  }
}

export default function OrderConfirmationContent() {
  const searchParams = useSearchParams();
  const { clearCart } = useCart();
  const queryOrderId =
    ORDER_ID_PARAMS.map((name) => (searchParams.get(name) || '').trim()).find(Boolean) || '';

  // Shiprocket only sends shoppers here after an order is placed, so the cart is done with.
  useEffect(() => {
    clearCart();
  }, [clearCart]);

  const queryPayment = searchParams.get('payment_type') || searchParams.get('paymentType') || '';
  const queryAmount =
    searchParams.get('total_amount_payable') ||
    searchParams.get('total') ||
    searchParams.get('amount') ||
    '';
  const queryStatus = searchParams.get('status') || '';
  const queryPhone = searchParams.get('phone') || '';
  const queryEmail = searchParams.get('email') || '';

  const [details, setDetails] = useState<OrderDetails | null>(null);

  // Shiprocket's own order record first (always there once checkout completes),
  // then the copy our webhook saved, if any.
  useEffect(() => {
    if (!queryOrderId) return;
    let cancelled = false;
    // Checkout's webhook doesn't carry the order ID, so this page tells the server
    // about the order: it is read back from Shiprocket, saved, and copied to the
    // shipping panel. Harmless if repeated (reloads).
    const registered = fetch('/api/order/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ order_id: queryOrderId }),
      keepalive: true,
    })
      .then((res) => res.ok)
      .catch(() => false);
    (async () => {
      const found = (await fromShiprocket(queryOrderId)) || (await fromOurDatabase(queryOrderId));
      if (!cancelled && found) setDetails(found);
      // Once it is in the shipping panel its invoice exists: reload to enable the button.
      if ((await registered) && !cancelled && !found?.items.some((item) => item.invoiceUrl)) {
        const again = await fromShiprocket(queryOrderId);
        if (!cancelled && again?.items.some((item) => item.invoiceUrl)) setDetails(again);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [queryOrderId]);

  // Only show what we actually know: no made-up order number, amount or status.
  const orderId = details?.orderId || queryOrderId;
  const orderDate = details?.orderDate || formatDate(new Date().toISOString());
  const queryTotal = asNumber(queryAmount);
  const totalPaid = details?.totalPaid || (queryTotal !== null ? `Rs. ${queryTotal}` : null);
  const rawPayment = queryPayment || queryStatus;
  const paymentStatus = details?.paymentStatus || (rawPayment ? readablePayment(rawPayment) : null);
  const items = details?.items ?? [];
  const deliveryAddress = details?.deliveryAddress || '';
  const name = details?.contact.name || '—';
  const phone = details?.contact.mobile || queryPhone || '—';
  const email = details?.contact.email || queryEmail || '—';
  const trackHref = orderId
    ? `/track-order?order_id=${encodeURIComponent(orderId)}`
    : '/track-order';

  return (
    <div className="oc">
      <section className="oc-hero">
        <div className="oc-hero__art" aria-hidden="true">
          <img src="/figma-home/sticker-1.png" alt="" className="oc-hero__deco oc-hero__deco--left" />
          <img src="/figma-home/tea-glass.png" alt="" className="oc-hero__glass" />
          <img src="/figma-home/stamp.png" alt="" className="oc-hero__stamp" />
        </div>
        <h1>Congratulations!</h1>
        <p>Your order has been placed and will be delivered to you soon.</p>
      </section>

      <section className="tr-body oc-body">
        {!orderId && (
          <p className="oc-note">
            Your order ID and tracking updates are sent to the mobile number and email you entered at
            checkout. Keep that order ID handy to track your order.
          </p>
        )}

        <div className="tr-summary">
          {orderId && (
            <div className="tr-summary__id">
              <span>Order Id</span>
              <strong>#{String(orderId).replace(/^#/, '')}</strong>
            </div>
          )}
          <div>
            <span>Order Date</span>
            <strong>{orderDate}</strong>
          </div>
          {totalPaid && (
            <div>
              <span>Order Total</span>
              <strong>{totalPaid}</strong>
            </div>
          )}
          {paymentStatus && (
            <div>
              <span>Payment</span>
              <strong>{paymentStatus}</strong>
            </div>
          )}
        </div>

        {details && (
        <>
        <h2 className="tr-heading">Order Summary</h2>
        {items.map((item, index) => (
          <div className="tr-product" key={`${item.name}-${index}`}>
            <img src={item.image} alt={item.name} />
            <div className="tr-product__info">
              <div className="tr-product__top">
                <div>
                  <h3>{item.name}</h3>
                  <p>{item.sachets}</p>
                </div>
                {item.invoiceUrl ? (
                  <a className="tr-invoice" href={item.invoiceUrl} target="_blank" rel="noreferrer">
                    <FileText size={18} />
                    View Invoice
                  </a>
                ) : (
                  <span className="tr-invoice tr-invoice--muted">
                    <FileText size={18} />
                    View Invoice
                  </span>
                )}
              </div>
              <div className="tr-product__meta">
                <strong>{item.price}</strong>
                <span>x{item.quantity}</span>
              </div>
            </div>
          </div>
        ))}

        <div className="tr-details">
          <article>
            <h3>
              <MapPin size={22} />
              Delivery Details
            </h3>
            <p>{deliveryAddress}</p>
          </article>
          <article>
            <h3>
              <Phone size={20} />
              Contact Details
            </h3>
            <p>Name : {name}</p>
            <p>Mobile : {phone}</p>
            <p>Email : {email}</p>
          </article>
        </div>
        </>
        )}

        <div className="oc-actions">
          <Link href={trackHref} className="hp-btn">
            TRACK MY ORDER
          </Link>
          <Link href="/product" className="hp-btn hp-btn--ghost">
            CONTINUE SHOPPING
          </Link>
        </div>

        <p className="tr-help">
          Need Help? <Link href="/contact">Contact Us</Link>
        </p>
      </section>
    </div>
  );
}
