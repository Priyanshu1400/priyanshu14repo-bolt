/*
  # Product star ratings

  1. New table
    - `product_ratings`: one row per browser per product. `device_id` is a random
      id the browser keeps in localStorage, so each browser can rate a product
      once (UNIQUE product_id + device_id). `ip_hash` is a salted hash of the
      visitor's IP, kept only to cap how many ratings one network can send per day.

  2. New view
    - `product_rating_summary`: count, average and per-star counts per product,
      so the site never has to load every row to show the average.

  3. Security
    - RLS enabled with no policies, and the view is revoked from anon and
      authenticated: only the server (service role) reads or writes, through
      /api/ratings.
*/

CREATE TABLE IF NOT EXISTS product_ratings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id text NOT NULL,
  device_id uuid NOT NULL,
  stars smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, device_id)
);

CREATE INDEX IF NOT EXISTS product_ratings_product_id_idx ON product_ratings (product_id);
CREATE INDEX IF NOT EXISTS product_ratings_ip_hash_idx ON product_ratings (ip_hash, created_at);

ALTER TABLE product_ratings ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE VIEW product_rating_summary AS
SELECT
  product_id,
  count(*)::int AS rating_count,
  round(avg(stars)::numeric, 2)::float AS average,
  count(*) FILTER (WHERE stars = 5)::int AS five,
  count(*) FILTER (WHERE stars = 4)::int AS four,
  count(*) FILTER (WHERE stars = 3)::int AS three,
  count(*) FILTER (WHERE stars = 2)::int AS two,
  count(*) FILTER (WHERE stars = 1)::int AS one
FROM product_ratings
GROUP BY product_id;

REVOKE ALL ON product_rating_summary FROM anon, authenticated;
