import { NextRequest, NextResponse } from 'next/server';
import { supabaseService } from '@/lib/adminAuth';
import { shippingInvoiceUrl } from '@/lib/shiprocketShipping';

const ORDER_ID_RE = /^[a-zA-Z0-9_-]{6,100}$/;

export const dynamic = 'force-dynamic';

/** A small page for when there is no invoice to open yet. */
function notReady(message: string, status: number) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Invoice - 300ml Tea</title><style>body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#fffaf2;color:#1f2d2b;padding:0 16px}main{box-sizing:border-box;width:100%;max-width:420px;margin:28vh auto 0;text-align:center;overflow-wrap:anywhere}h1{font-size:22px;margin:0 0 12px}p{line-height:1.5;margin:0 0 20px}a{display:inline-block;background:#e07d26;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600}</style></head><body><main><h1>Invoice not ready yet</h1><p>${message}</p><a href="/contact">Contact us</a></main></body></html>`;
  return new NextResponse(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/**
 * Opens an order's invoice: the PDF the Shiprocket shipping panel generates for
 * the copy of this order created there. Like tracking by order ID, knowing the
 * full order ID is what grants access.
 */
export async function GET(_req: NextRequest, { params }: { params: { orderId: string } }) {
  const orderId = decodeURIComponent(params.orderId || '').trim();
  if (!ORDER_ID_RE.test(orderId)) {
    return notReady('That order ID doesn’t look right. Please open the invoice from your order page.', 400);
  }

  try {
    const { data, error } = await supabaseService()
      .from('orders')
      .select('shipping_order_id')
      .eq('order_id', orderId)
      .maybeSingle();
    if (error) console.error('[invoice] order lookup failed:', error.message);

    const shippingOrderId = String(data?.shipping_order_id ?? '');
    const url = /^\d+$/.test(shippingOrderId) ? await shippingInvoiceUrl(shippingOrderId) : null;
    if (url) {
      return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'no-store' } });
    }
  } catch (err) {
    console.error('[invoice]', err);
  }
  return notReady(
    'Your invoice is created once your order is being prepared. Please check again in a little while, or contact us if you need it sooner.',
    404,
  );
}
