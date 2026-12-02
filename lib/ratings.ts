/** Shared between /api/ratings and the rating widget. */

/** Products that can be rated. Must match TEA_PRODUCT.id in CartContext. */
export const RATEABLE_PRODUCTS = ['300ml-tea-adrak-elaichi'] as const;

export interface RatingSummary {
  count: number;
  /** 0 when there are no ratings yet. */
  average: number;
  /** Ratings per star, index 0 = 1 star … index 4 = 5 stars. */
  breakdown: [number, number, number, number, number];
}

export const EMPTY_SUMMARY: RatingSummary = { count: 0, average: 0, breakdown: [0, 0, 0, 0, 0] };

export function isRateable(productId: unknown): productId is (typeof RATEABLE_PRODUCTS)[number] {
  return typeof productId === 'string' && (RATEABLE_PRODUCTS as readonly string[]).includes(productId);
}
