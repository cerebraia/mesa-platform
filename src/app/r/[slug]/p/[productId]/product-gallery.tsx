"use client";

// ProductGallery — interactive gallery + variant selector for the product detail page.
//
// When a product has variants AND the variant positions map 1:1 to gallery image
// positions (e.g. Hush 2: XS→pos0, S→pos1, L→pos2), selecting a variant:
//   · jumps the main image to that position
//   · highlights the matching thumbnail
//   · highlights the selected variant chip
//
// Manual thumbnail navigation works independently and does NOT change the selected
// variant — the two controls are complementary, not exclusive.
//
// The selected variant name is surfaced via a data attribute on the outer div so
// the parent page (which builds the WhatsApp URL) can read it via JS. This component
// does NOT modify the WhatsApp URL itself; the WA link in the static page already
// includes "¿Qué variantes tienen disponibles?" and links to the product page so
// the customer can share the full detail.

import { useState, useCallback } from "react";

type GalleryImage = {
  id:            string;
  storage_path:  string;
  thumbnail_path: string | null;
  alt_text:       string | null;
  position:       number;
};

type Variant = {
  id:          string;
  name:        string;
  price_cents: number;
  position:    number;
};

interface Props {
  images:       GalleryImage[];
  variants:     Variant[];
  imgBase:      string;
  imgFit:       "contain" | "cover";
  productName:  string;
  primaryColor: string;
  showPrices:   boolean;
  currency:     string;
}

function money(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat("es-VE", { style: "currency", currency }).format(cents / 100);
  } catch {
    return `$${(cents / 100).toFixed(2)}`;
  }
}

// Heuristic: variants map to images when there are ≥2 variants and each variant
// position has a corresponding image at the same position.
function variantsMappedToImages(variants: Variant[], images: GalleryImage[]): boolean {
  if (variants.length < 2 || images.length < 2) return false;
  return variants.every(v => images.some(img => img.position === v.position));
}

export function ProductGallery({
  images, variants, imgBase, imgFit, productName, primaryColor, showPrices, currency,
}: Props) {
  const [activeIdx, setActiveIdx]       = useState(0);
  const [selectedVariantId, setSelected] = useState<string | null>(null);

  const mapped = variantsMappedToImages(variants, images);

  const selectVariant = useCallback((v: Variant) => {
    setSelected(v.id);
    if (mapped) {
      const imgIdx = images.findIndex(img => img.position === v.position);
      if (imgIdx >= 0) setActiveIdx(imgIdx);
    }
  }, [images, mapped]);

  const activeImg = images[activeIdx];
  const selectedVariant = variants.find(v => v.id === selectedVariantId);

  return (
    <div
      className="pdg-root"
      data-selected-variant={selectedVariant?.name ?? ""}
    >
      {/* ── Main image ── */}
      <div className="pd-page-gallery">
        {activeImg ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={activeImg.id}
            src={`${imgBase}/${activeImg.storage_path}`}
            alt={activeImg.alt_text ?? productName}
            className={`pd-page-main-img${imgFit === "contain" ? " pd-page-img--contain" : ""} pdg-main-img`}
            fetchPriority="high"
          />
        ) : (
          <div className="pd-page-img-ph" aria-hidden="true">
            <svg width="64" height="64" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="1" strokeLinecap="round">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <polyline points="21 15 16 10 5 21" />
            </svg>
          </div>
        )}

        {/* ── Thumbnail strip — always navigable manually ── */}
        {images.length > 1 && (
          <div className="pd-page-thumbs" aria-label="Galería de imágenes" role="list">
            {images.map((img, i) => (
              <button
                key={img.id}
                type="button"
                role="listitem"
                aria-label={img.alt_text ?? `Imagen ${i + 1}`}
                aria-pressed={i === activeIdx}
                className={`pd-page-thumb pdg-thumb-btn${i === activeIdx ? " pd-page-thumb--active" : ""}`}
                style={i === activeIdx ? { borderColor: primaryColor } : undefined}
                onClick={() => setActiveIdx(i)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`${imgBase}/${img.thumbnail_path ?? img.storage_path}`}
                  alt={img.alt_text ?? `${productName} imagen ${i + 1}`}
                  loading="lazy"
                />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── Variant selector ── */}
      {variants.length > 0 && (
        <div className="pd-page-variants pdg-variants" aria-label="Selecciona variante">
          <p className="pd-page-variants-label">
            {mapped ? "Elige tu talla" : "Variantes disponibles"}
          </p>
          <div className="pdg-chips" role="group" aria-label="Variantes">
            {variants.map((v) => {
              const isSelected = v.id === selectedVariantId;
              return (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={isSelected}
                  className={`pdg-chip${isSelected ? " pdg-chip--on" : ""}`}
                  style={isSelected ? { borderColor: primaryColor, color: primaryColor, background: `${primaryColor}14` } : undefined}
                  onClick={() => selectVariant(v)}
                >
                  {v.name}
                  {showPrices && v.price_cents > 0 && (
                    <span className="pdg-chip-price">{" "}· {money(v.price_cents, currency)}</span>
                  )}
                </button>
              );
            })}
          </div>
          {selectedVariant && (
            <p className="pdg-selected-label">
              Seleccionado: <strong>{selectedVariant.name}</strong>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
