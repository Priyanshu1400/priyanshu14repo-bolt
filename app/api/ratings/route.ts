import { NextRequest, NextResponse } from 'next/server';
import { createHmac } from 'crypto';
import { supabaseService } from '@/lib/adminAuth';
import { EMPTY_SUMMARY, RatingSummary, isRateable } from '@/lib/ratings';

export const dynamic = 'force-dynamic';

/** Most ratings one network (hashed IP) may send per day. Many Indian mobile users
 *  share an IP behind the carrier, so this is a spam cap, not one-per-person. */
const DAILY_LIMIT_PER_IP = 20;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function clientIpHash(req: NextRequest): string | null {
  const ip =
    req.headers.get('x-nf-client-connection-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip');
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!ip || !secret) return null;
  return createHmac('sha256', secret).update(`ratings:${ip}`).digest('hex');
}

async function readSummary(productId: string): Promise<RatingSummary> {
  const { data, error } = await supabaseService()
    .from('product_rating_summary')
    .select('rating_count, average, one, two, three, four, five')
    .eq('product_id', productId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return EMPTY_SUMMARY;
  return {
    count: data.rating_count,
    average: Number(data.average) || 0,
    breakdown: [data.one, data.two, data.three, data.four, data.five],
  };
}

export async function GET(req: NextRequest) {
  const productId = req.nextUrl.searchParams.get('product');
  if (!isRateable(productId)) {
    return NextResponse.json({ error: 'Unknown product' }, { status: 400 });
  }

  try {
    return NextResponse.json(await readSummary(productId), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('[ratings] summary failed', error);
    return NextResponse.json({ error: 'Ratings are unavailable right now' }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  let body: { productId?: unknown; stars?: unknown; deviceId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  const { productId, stars, deviceId } = body;
  if (!isRateable(productId)) {
    return NextResponse.json({ error: 'Unknown product' }, { status: 400 });
  }
  if (typeof stars !== 'number' || !Number.isInteger(stars) || stars < 1 || stars > 5) {
    return NextResponse.json({ error: 'Pick between 1 and 5 stars' }, { status: 400 });
  }
  if (typeof deviceId !== 'string' || !UUID_RE.test(deviceId)) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }

  const db = supabaseService();
  const ipHash = clientIpHash(req);

  try {
    if (ipHash) {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const { count, error } = await db
        .from('product_ratings')
        .select('id', { count: 'exact', head: true })
        .eq('ip_hash', ipHash)
        .gte('created_at', since);
      if (error) throw error;
      if ((count ?? 0) >= DAILY_LIMIT_PER_IP) {
        return NextResponse.json(
          { error: 'Too many ratings from your network today. Please try again tomorrow.' },
          { status: 429 },
        );
      }
    }

    const { error } = await db
      .from('product_ratings')
      .insert({ product_id: productId, device_id: deviceId, stars, ip_hash: ipHash });

    // 23505 = this browser already rated this product.
    if (error && error.code === '23505') {
      return NextResponse.json(
        { error: 'You have already rated this product.', summary: await readSummary(productId) },
        { status: 409 },
      );
    }
    if (error) throw error;

    return NextResponse.json({ summary: await readSummary(productId) });
  } catch (error) {
    console.error('[ratings] save failed', error);
    return NextResponse.json({ error: 'Could not save your rating. Please try again.' }, { status: 500 });
  }
}
