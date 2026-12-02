'use client';

import { useEffect, useState } from 'react';
import FAQSection from '@/components/FAQSection';
import { useCart, TEA_PRODUCT } from '@/components/CartContext';
import { RateProductSection, RatingSummaryInline, useProductRating } from '@/components/ProductRating';

const GALLERY = [
  '/product/box-hero.webp',
  '/product/box-front.webp',
  '/product/box-back.webp',
  '/product/box-side.webp',
  '/product/nutrition.webp',
  '/product/how-to-brew.webp',
  '/product/scan-and-brew.webp',
];

const FEATURES = [
  { icon: '/figma-shop/icon-clock.svg', label: 'Brews in 5½ mins' },
  { icon: '/figma-shop/icon-leaf.svg', label: 'Premium Tea Blend' },
  { icon: '/figma-shop/icon-no-entry.svg', label: 'Nothing Artificial' },
  { icon: '/figma-shop/icon-masala.svg', label: 'Authentic Adrak & Elaichi masala' },
  { icon: '/figma-shop/icon-cups.svg', label: '1 Sachet = 2 Cup' },
  { icon: '/figma-shop/icon-pack.svg', label: '10 Sachets in one pack' },
];

export default function ProductPage() {
  const { addItem, updateQuantity, items, openDrawer } = useCart();
  const cartQty = items.find((item) => item.id === TEA_PRODUCT.id)?.quantity ?? 0;
  const [draftQty, setDraftQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [galleryIndex, setGalleryIndex] = useState(0);
  const rating = useProductRating(TEA_PRODUCT.id);

  useEffect(() => {
    setDraftQty(cartQty > 0 ? cartQty : 1);
  }, [cartQty]);

  const quantity = cartQty > 0 ? cartQty : draftQty;

  const changeQty = (next: number) => {
    const nextQty = Math.max(1, Math.min(10, next));
    if (cartQty > 0) updateQuantity(TEA_PRODUCT.id, nextQty);
    else setDraftQty(nextQty);
  };

  const handleAdd = () => {
    if (cartQty === 0) addItem(TEA_PRODUCT, draftQty);
    setAdded(true);
    setTimeout(() => setAdded(false), 2000);
  };

  return (
    <div className="sp">
      <section className="sp-hero">
        <div className="sp-gallery">
          <div className="sp-gallery__main">
            <img src={GALLERY[galleryIndex]} alt="300ml Tea — Adrak & Elaichi" />
            <button
              type="button"
              className="sp-gallery__arrow sp-gallery__arrow--prev"
              aria-label="Previous image"
              onClick={() => setGalleryIndex((value) => (value + GALLERY.length - 1) % GALLERY.length)}
            >
              <img src="/figma-shop/icon-chevron.svg" alt="" width={30} height={30} />
            </button>
            <button
              type="button"
              className="sp-gallery__arrow sp-gallery__arrow--next"
              aria-label="Next image"
              onClick={() => setGalleryIndex((value) => (value + 1) % GALLERY.length)}
            >
              <img src="/figma-shop/icon-chevron.svg" alt="" width={30} height={30} />
            </button>
            <div className="sp-gallery__dots">
              {GALLERY.map((src, index) => (
                <button
                  key={src}
                  type="button"
                  className={`sp-gallery__dot${index === galleryIndex ? ' sp-gallery__dot--active' : ''}`}
                  aria-label={`Show image ${index + 1}`}
                  onClick={() => setGalleryIndex(index)}
                />
              ))}
            </div>
          </div>
          <div className="sp-gallery__thumbs">
            {GALLERY.map((src, index) => (
              <button
                key={src}
                type="button"
                className={`sp-gallery__thumb${index === galleryIndex ? ' sp-gallery__thumb--active' : ''}`}
                onClick={() => setGalleryIndex(index)}
              >
                <img src={src} alt="" />
              </button>
            ))}
          </div>
        </div>

        <div className="sp-info">
          <p className="sp-info__eyebrow">Premium Raw Chai Blend</p>
          <h1 className="sp-info__title">300ml Tea — Adrak &amp; Elaichi</h1>
          <RatingSummaryInline rating={rating} />
          <p className="sp-info__desc">
            Pre-measured raw chai blend with tea powder, sugar, and our signature Adrak &amp; Elaichi masala. NOT instant — just pour 300ml milk, add sachet, stir for 5 minutes 30 seconds, strain, and enjoy maa ke hath ki chai. 10 Sachets included in this pack.
          </p>

          <div className="sp-features">
            {FEATURES.map((feature) => (
              <div className="sp-feature" key={feature.label}>
                <span className="sp-feature__icon">
                  <img src={feature.icon} alt="" />
                </span>
                <span>{feature.label}</span>
              </div>
            ))}
          </div>

          <div className="sp-buy">
            <div className="sp-price">
              <strong>₹{TEA_PRODUCT.price}</strong>
              <s>₹{TEA_PRODUCT.originalPrice}</s>
            </div>
            <div className="hp-qty">
              <span>Qty :</span>
              <div className="hp-qty__control">
                <button type="button" aria-label="Decrease quantity" onClick={() => changeQty(quantity - 1)}>
                    <img src="/figma-shop/icon-minus.svg" alt="" width={20} height={20} />
                  </button>
                  <span>{quantity}</span>
                  <button type="button" aria-label="Increase quantity" onClick={() => changeQty(quantity + 1)}>
                  <img src="/figma-shop/icon-add.svg" alt="" width={20} height={20} />
                </button>
              </div>
            </div>
          </div>

          <div className="sp-actions">
            <button
              type="button"
              className="hp-btn sp-btn"
              onClick={() => {
                handleAdd();
                openDrawer();
              }}
            >
              BUY NOW
            </button>
            <button type="button" className="hp-btn hp-btn--ghost sp-btn" onClick={handleAdd}>
              {added ? 'Added' : 'Add to cart'}
            </button>
          </div>

          <p className="sp-ship">
            <img src="/figma-shop/icon-truck.svg" alt="" width={41} height={41} />
            Ships Within 24 hours
          </p>
        </div>
      </section>

      <section className="hp-brew">
        <h2 className="hp-heading">Watch How to Brew</h2>
        <div className="hp-brew__frame">
          <img src="/figma-shop/brew-export.png" alt="A cup of chai and a biscuit" />
          <span className="hp-brew__play" aria-hidden="true">
            <svg viewBox="0 0 12 14"><path d="M0 0v14l12-7z" /></svg>
          </span>
        </div>
        <p>See how easy it is to make the perfect cup of chai with 300ml Tea.</p>
      </section>

      <section className="sp-banner" aria-label="Product highlights">
        <img src="/figma-shop/banner-export.png" alt="Precision crafted chai — fresh, not leftover, perfect for two" />
      </section>

      <RateProductSection rating={rating} productName="300ml Tea" />

      <section className="hp-faq sp-faq" id="faq">
        <div className="hp-faq__inner">
          <h2>Know Before You Sip</h2>
          <FAQSection />
        </div>
      </section>
    </div>
  );
}
