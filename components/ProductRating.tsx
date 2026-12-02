'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { EMPTY_SUMMARY, RatingSummary } from '@/lib/ratings';

const DEVICE_KEY = 'mlt300:device-id';
const mineKey = (productId: string) => `mlt300:rating:${productId}`;

/** A random id this browser keeps, so each browser can rate a product once. */
function deviceId(): string {
  try {
    const saved = window.localStorage.getItem(DEVICE_KEY);
    if (saved) return saved;
  } catch {
    // Storage blocked: still rate, just without remembering it.
  }
  let id: string;
  if (typeof crypto.randomUUID === 'function') {
    id = crypto.randomUUID();
  } else {
    // Safari before 15.4 has getRandomValues but not randomUUID.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  try {
    window.localStorage.setItem(DEVICE_KEY, id);
  } catch {
    // Ignored
  }
  return id;
}

function readMine(productId: string): number | null {
  try {
    const stars = Number(window.localStorage.getItem(mineKey(productId)));
    return stars >= 1 && stars <= 5 ? stars : null;
  } catch {
    return null;
  }
}

function saveMine(productId: string, stars: number) {
  try {
    window.localStorage.setItem(mineKey(productId), String(stars));
  } catch {
    // Ignored
  }
}

export interface ProductRatingState {
  /** null while loading. */
  summary: RatingSummary | null;
  /** false when ratings could not be loaded; the widgets then hide themselves. */
  available: boolean;
  /** Stars this browser gave, or null if it hasn't rated yet. */
  myStars: number | null;
  saving: boolean;
  message: string | null;
  rate: (stars: number) => void;
}

export function useProductRating(productId: string): ProductRatingState {
  const [summary, setSummary] = useState<RatingSummary | null>(null);
  const [available, setAvailable] = useState(true);
  const [myStars, setMyStars] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setMyStars(readMine(productId));
    let cancelled = false;
    fetch(`/api/ratings?product=${encodeURIComponent(productId)}`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
      .then((data: RatingSummary) => {
        if (!cancelled) setSummary(data);
      })
      .catch(() => {
        if (!cancelled) setAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [productId]);

  const rate = useCallback(
    async (stars: number) => {
      if (saving || myStars) return;
      setSaving(true);
      setMessage(null);
      try {
        const res = await fetch('/api/ratings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ productId, stars, deviceId: deviceId() }),
        });
        const data = await res.json().catch(() => ({}));
        if (data.summary) setSummary(data.summary);
        if (res.ok || res.status === 409) {
          saveMine(productId, stars);
          setMyStars(stars);
          if (res.status === 409) setMessage('You have already rated this product from this browser.');
        } else {
          setMessage(data.error || 'Could not save your rating. Please try again.');
        }
      } catch {
        setMessage('Could not save your rating. Please check your connection and try again.');
      } finally {
        setSaving(false);
      }
    },
    [productId, saving, myStars],
  );

  return { summary, available, myStars, saving, message, rate };
}

const STAR_PATH =
  'M12 2.5l2.94 5.96 6.56.95-4.75 4.63 1.12 6.54L12 17.5l-5.87 3.08 1.12-6.54L2.5 9.41l6.56-.95L12 2.5z';

/** Five stars filled to `value` (fractions show as a partly filled star). */
export function Stars({ value, size = 20 }: { value: number; size?: number }) {
  const clipBase = useId();
  return (
    <span className="rating-stars" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((index) => {
        const fill = Math.max(0, Math.min(1, value - index));
        const clipId = `${clipBase}-${index}`;
        return (
          <svg key={index} width={size} height={size} viewBox="0 0 24 24">
            <defs>
              <clipPath id={clipId}>
                <rect x="0" y="0" width={24 * fill} height="24" />
              </clipPath>
            </defs>
            <path d={STAR_PATH} fill="#DEDEDE" />
            <path d={STAR_PATH} fill="#FFCF47" clipPath={`url(#${clipId})`} />
          </svg>
        );
      })}
    </span>
  );
}

function ratingsLabel(count: number) {
  return `${count} ${count === 1 ? 'rating' : 'ratings'}`;
}

/** Small "★★★★☆ 4.3 (12 ratings)" line for under a product title. */
export function RatingSummaryInline({ rating }: { rating: ProductRatingState }) {
  const { summary, available } = rating;
  if (!available) return null;
  if (!summary) return <div className="rating-inline rating-inline--loading" aria-hidden="true" />;

  if (summary.count === 0) {
    return (
      <a className="rating-inline" href="#rate">
        <Stars value={0} size={18} />
        <span>No ratings yet — be the first to rate</span>
      </a>
    );
  }

  return (
    <a className="rating-inline" href="#rate" aria-label={`Rated ${summary.average.toFixed(1)} out of 5 from ${ratingsLabel(summary.count)}`}>
      <Stars value={summary.average} size={18} />
      <span>
        {summary.average.toFixed(1)} ({ratingsLabel(summary.count)})
      </span>
    </a>
  );
}

/** The "Rate 300ml Tea" section: live average plus five stars to tap, once per browser. */
export function RateProductSection({
  rating,
  productName,
}: {
  rating: ProductRatingState;
  productName: string;
}) {
  const { summary, available, myStars, saving, message, rate } = rating;
  const [hover, setHover] = useState(0);

  if (!available) return null;

  const current = summary ?? EMPTY_SUMMARY;
  const shown = hover || myStars || 0;

  return (
    <section className="rate" id="rate" aria-labelledby="rate-heading">
      <h2 id="rate-heading" className="hp-heading">
        Rate {productName}
      </h2>

      <div className="rate__card">
        <div className="rate__score">
          <strong className="rate__average">{current.count > 0 ? current.average.toFixed(1) : '–'}</strong>
          <Stars value={current.average} size={26} />
          <p>
            {summary === null
              ? 'Loading ratings…'
              : current.count > 0
                ? `Based on ${ratingsLabel(current.count)} from customers`
                : 'No ratings yet — be the first!'}
          </p>
          {current.count > 0 && (
            <ul className="rate__bars">
              {[5, 4, 3, 2, 1].map((star) => {
                const n = current.breakdown[star - 1];
                return (
                  <li key={star}>
                    <span>{star}★</span>
                    <span className="rate__bar">
                      <span style={{ width: `${(n / current.count) * 100}%` }} />
                    </span>
                    <span>{n}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="rate__form">
          <p className="rate__prompt">
            {myStars ? 'Thank you for rating!' : 'Tried our chai? Tap a star to rate it.'}
          </p>
          <div
            className="rate__picker"
            role="radiogroup"
            aria-label="Your rating"
            onMouseLeave={() => setHover(0)}
          >
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                role="radio"
                aria-checked={myStars === star}
                aria-label={`${star} ${star === 1 ? 'star' : 'stars'}`}
                className={`rate__star${star <= shown ? ' rate__star--on' : ''}`}
                disabled={Boolean(myStars) || saving || summary === null}
                onMouseEnter={() => !myStars && setHover(star)}
                onFocus={() => !myStars && setHover(star)}
                onBlur={() => setHover(0)}
                onClick={() => rate(star)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={STAR_PATH} />
                </svg>
              </button>
            ))}
          </div>
          <p className="rate__note" aria-live="polite">
            {saving
              ? 'Saving your rating…'
              : message ??
                (myStars
                  ? `You gave it ${myStars} ${myStars === 1 ? 'star' : 'stars'}.`
                  : 'One rating per browser — no sign-up needed.')}
          </p>
        </div>
      </div>
    </section>
  );
}
