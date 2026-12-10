import { NextRequest, NextResponse } from 'next/server';
import { supabaseService } from '@/lib/adminAuth';
import { paymentMode } from '@/lib/shiprocketShipping';

export const dynamic = 'force-dynamic';

/** Most recent orders shown for one number. */
const MAX_ORDERS = 10;

/** "+91 98765 43210", "09876543210", "9876543210" → "9876543210"; null if not an Indian mobile. */
function normalizePhone(raw: unknown): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  const last10 = digits.slice(-10);
  const prefix = digits.slice(0, -10);
  if (!/^[6-9]\d{9}$/.test(last10)) return null;
  if (prefix && prefix !== '91' && prefix !== '0') return null;
  return last10;
}

function formatIstDate(value: unknown): string {
  const date = new Date(String(value ?? ''));
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

function paymentLabel(raw: unknown): string {
  // Same reading of the payment type as the shipping panel order and the email.
  const mode = paymentMode({ payment_type: String(raw ?? '') });
  return { partial: 'Partially paid', cod: 'Cash on Delivery', prepaid: 'Paid', unknown: '' }[mode];
}

/**
 * Lists a mobile number's orders, newest first, from the copies our Shiprocket
 * webhook saves. Anyone can type any number, so each order comes back with
 * only its date, amount, payment type, the last 6 characters of its order ID,
 * and a `ref` the tracking page uses to show status without personal details.
 */
export async function POST(req: NextRequest) {
  let phone: string | null = null;
  try {
    phone = normalizePhone((await req.json()).phone);
  } catch {
    // Falls through to the validation error below.
  }
  if (!phone) {
    return NextResponse.json({ error: 'Please enter a valid 10-digit mobile number.' }, { status: 400 });
  }

  const { data, error } = await supabaseService()
    .from('orders')
    .select('id, order_id, created_at, total_amount, payment_type')
    .like('customer_phone', `%${phone}`)
    .order('created_at', { ascending: false })
    .limit(MAX_ORDERS);

  if (error) {
    console.error('[track-by-phone]', error.message);
    return NextResponse.json(
      { error: 'Tracking is temporarily unavailable. Please try again in a moment.', retryable: true },
      { status: 500 },
    );
  }

  return NextResponse.json({
    orders: (data || []).map((row) => ({
      ref: row.id,
      orderIdTail: String(row.order_id).slice(-6),
      date: formatIstDate(row.created_at),
      total: typeof row.total_amount === 'number' || typeof row.total_amount === 'string' ? `Rs. ${Number(row.total_amount)}` : '',
      payment: paymentLabel(row.payment_type),
    })),
  });
}
