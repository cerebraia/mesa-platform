// Individual product page — /r/[slug]/p/[productId]
// Served on subdomains as /p/[productId] via proxy rewrite.
// Fully SSR: crawlable HTML, no JS required for core content.
//
// - 404 for missing, unpublished or deleted products.
// - Respects show_prices=false (no monetary data in HTML or JSON-LD).
// - Product JSON-LD with optional Offer (only when show_prices=true).
// - BreadcrumbList: Catalog → Category → Product.

import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createClient }  from "@supabase/supabase-js";
import { getRestaurantCanonical, getProductCanonical } from "@/lib/canonical";

function createServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}

const IMG_BASE = (url: string) =>
  `${url}/storage/v1/object/public/product-images`;
const ASSET_BASE = (url: string) =>
  `${url}/storage/v1/object/public/restaurant-assets`;

function money(cents: number, currency = "USD") {
  return new Intl.NumberFormat("es-VE", { style: "currency", currency }).format(
    cents / 100,
  );
}

function truncate(s: string | null | undefined, max: number): string {
  if (!s) return "";
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

// ── Data fetching ─────────────────────────────────────────────

type ProductData = {
  id: string;
  name: string;
  description: string | null;
  base_price_cents: number | null;
  promo_price_cents: number | null;
  image_fit: string | null;
  is_available: boolean;
  category: { id: string; name: string } | null;
  images: { id: string; storage_path: string; thumbnail_path: string | null; alt_text: string | null; position: number }[];
  variants: { id: string; name: string; price_cents: number; position: number }[];
};

type RestaurantData = {
  id: string;
  name: string;
  slug: string;
  currency: string;
  config: {
    show_prices: boolean;
    primary_color: string | null;
    logo_path: string | null;
    description: string | null;
    allow_indexing: boolean | null;
    whatsapp: string | null;
  } | null;
  activeDomain: string | null;
};

async function fetchProductPage(
  slug: string,
  productId: string,
): Promise<{ restaurant: RestaurantData; product: ProductData } | null> {
  const supabase = createServiceClient();

  const { data: restaurant } = await supabase
    .from("restaurants")
    .select("id, name, slug, currency")
    .eq("slug", slug)
    .eq("status", "active")
    .is("deleted_at", null)
    .maybeSingle();

  if (!restaurant) return null;

  const [{ data: product }, { data: config }, { data: domain }] =
    await Promise.all([
      supabase
        .from("products")
        .select(`
          id, name, description, base_price_cents, promo_price_cents,
          image_fit, is_available, category_id,
          categories (id, name),
          product_images (id, storage_path, thumbnail_path, alt_text, position),
          product_variants (id, name, price_cents, position)
        `)
        .eq("id", productId)
        .eq("restaurant_id", restaurant.id)
        .eq("is_published", true)
        .is("deleted_at", null)
        .maybeSingle(),
      supabase
        .from("restaurant_config")
        .select("show_prices, primary_color, logo_path, description, allow_indexing, whatsapp")
        .eq("restaurant_id", restaurant.id)
        .maybeSingle(),
      supabase
        .from("restaurant_domains")
        .select("host")
        .eq("restaurant_id", restaurant.id)
        .eq("status", "active")
        .maybeSingle<{ host: string }>(),
    ]);

  if (!product) return null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = product as any;
  const productData: ProductData = {
    id:                raw.id,
    name:              raw.name,
    description:       raw.description,
    base_price_cents:  raw.base_price_cents,
    promo_price_cents: raw.promo_price_cents,
    image_fit:         raw.image_fit,
    is_available:      raw.is_available,
    category:          raw.categories ?? null,
    images: (raw.product_images ?? []).sort(
      (a: { position: number }, b: { position: number }) => a.position - b.position,
    ),
    variants: (raw.product_variants ?? []).sort(
      (a: { position: number }, b: { position: number }) => a.position - b.position,
    ),
  };

  return {
    restaurant: {
      ...restaurant,
      config: config
        ? {
            show_prices:   config.show_prices ?? true,
            primary_color: config.primary_color,
            logo_path:     config.logo_path,
            description:   config.description,
            allow_indexing: config.allow_indexing,
            whatsapp:      config.whatsapp,
          }
        : null,
      activeDomain: domain?.host ?? null,
    },
    product: productData,
  };
}

// ── Metadata ──────────────────────────────────────────────────

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; productId: string }>;
}): Promise<Metadata> {
  const { slug, productId } = await params;
  const data = await fetchProductPage(slug, productId);

  if (!data) return { title: "Producto no encontrado", robots: { index: false } };

  const { restaurant, product } = data;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const showPrices  = restaurant.config?.show_prices ?? true;
  const allowIndex  = restaurant.config?.allow_indexing ?? true;

  const title = truncate(`${product.name} — ${restaurant.name}`, 70);
  const description = truncate(
    product.description || restaurant.config?.description || restaurant.name,
    160,
  );

  const catalogUrl  = getRestaurantCanonical(slug, restaurant.activeDomain);
  const canonicalUrl = getProductCanonical(slug, productId, restaurant.activeDomain);

  const firstImg = product.images[0];
  const ogImgUrl = firstImg
    ? `${IMG_BASE(supabaseUrl)}/${firstImg.storage_path}`
    : null;

  // Avoid indexing pages for businesses that have opted out
  if (!allowIndex) {
    return { title, robots: { index: false } };
  }

  return {
    title,
    ...(description && { description }),
    robots: { index: true, follow: true },
    alternates: { canonical: canonicalUrl },
    openGraph: {
      title,
      ...(description && { description }),
      url:      canonicalUrl,
      type:     "website",
      siteName: restaurant.name,
      ...(ogImgUrl && {
        images: [{ url: ogImgUrl, width: 1200, height: 1200, alt: product.name }],
      }),
    },
    twitter: {
      card:  ogImgUrl ? "summary_large_image" : "summary",
      title,
      ...(description && { description }),
      ...(ogImgUrl && { images: [ogImgUrl] }),
    },
    // Adult content classification for businesses with mature content
    other: {
      ...(slug === "sexsiteccs" ? { rating: "adult" } : {}),
    },
    // Suppress prices from meta entirely when show_prices=false
    ...(showPrices && product.base_price_cents
      ? { }   // prices shown inline in the page; not in meta
      : { }),
  };
}

// ── Page ──────────────────────────────────────────────────────

export default async function ProductPage({
  params,
}: {
  params: Promise<{ slug: string; productId: string }>;
}) {
  const { slug, productId } = await params;
  const data = await fetchProductPage(slug, productId);

  if (!data) notFound();

  const { restaurant, product } = data;
  const supabaseUrl  = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const showPrices   = restaurant.config?.show_prices ?? true;
  const primaryColor = restaurant.config?.primary_color ?? "#703BE6";
  const catalogUrl   = getRestaurantCanonical(slug, restaurant.activeDomain);
  const canonicalUrl = getProductCanonical(slug, productId, restaurant.activeDomain);
  const logoUrl      = restaurant.config?.logo_path
    ? `${ASSET_BASE(supabaseUrl)}/${restaurant.config.logo_path}`
    : null;
  const imgBase      = IMG_BASE(supabaseUrl);

  const sizeGuideImg = product.images.find(
    (img) => img.alt_text?.toLowerCase().startsWith("guía de tallas"),
  );
  const galleryImages = product.images.filter(
    (img) => img.alt_text?.toLowerCase().startsWith("guía de tallas") === false,
  );

  const firstImg = galleryImages[0] ?? product.images[0];
  const imgUrl   = firstImg ? `${imgBase}/${firstImg.storage_path}` : null;

  const waDigits = (restaurant.config?.whatsapp ?? "").replace(/\D/g, "");
  const waLines  = [`Hola, me interesa el producto *${product.name}* de *${restaurant.name}*.`];
  if (product.variants.length > 0) waLines.push("¿Qué variantes tienen disponibles?");
  waLines.push(`Puedes verlo aquí: ${canonicalUrl}`);
  const waUrl = waDigits.length >= 7
    ? `https://wa.me/${waDigits}?text=${encodeURIComponent(waLines.join("\n"))}`
    : null;

  // ── JSON-LD ─────────────────────────────────────────────────
  const categoryItem = product.category
    ? {
        "@type": "ListItem",
        position: 2,
        name: product.category.name,
        item: `${catalogUrl}#cat-${product.category.id}`,
      }
    : null;

  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: restaurant.name, item: catalogUrl },
      ...(categoryItem ? [categoryItem] : []),
      { "@type": "ListItem", position: categoryItem ? 3 : 2, name: product.name },
    ],
  };

  // Product JSON-LD — no price when show_prices=false
  const displayPriceCents = product.promo_price_cents ?? product.base_price_cents;
  const productLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    ...(product.description ? { description: product.description } : {}),
    ...(imgUrl ? { image: imgUrl } : {}),
    brand: { "@type": "Brand", name: restaurant.name },
  };

  if (showPrices && displayPriceCents != null && displayPriceCents > 0) {
    productLd.offers = {
      "@type":        "Offer",
      price:          (displayPriceCents / 100).toFixed(2),
      priceCurrency:  restaurant.currency,
      availability:   product.is_available
        ? "https://schema.org/InStock"
        : "https://schema.org/OutOfStock",
      url: canonicalUrl,
    };
  }

  const imgFit = product.image_fit === "contain" ? "contain" : "cover";

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(productLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumb) }}
      />

      <div className="pd-page" lang="es">
        {/* ── Topbar ── */}
        <header className="pd-page-header">
          <a href={catalogUrl} className="pd-page-back" aria-label={`Volver a ${restaurant.name}`}>
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt={restaurant.name} className="pd-page-logo" />
            ) : (
              <span className="pd-page-initials">{restaurant.name.slice(0, 2).toUpperCase()}</span>
            )}
            <span className="pd-page-biz-name">{restaurant.name}</span>
          </a>
          <a href={catalogUrl} className="pd-page-catalog-link">
            ← Ver catálogo completo
          </a>
        </header>

        <main className="pd-page-main container">
          {/* Breadcrumb */}
          <nav className="pd-page-breadcrumb" aria-label="Ruta">
            <a href={catalogUrl}>{restaurant.name}</a>
            {product.category && (
              <>
                {" › "}
                <a href={`${catalogUrl}#cat-${product.category.id}`}>
                  {product.category.name}
                </a>
              </>
            )}
            {" › "}
            <span aria-current="page">{product.name}</span>
          </nav>

          <div className="pd-page-layout">
            {/* ── Gallery ── */}
            <div className="pd-page-gallery">
              {imgUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={imgUrl}
                  alt={firstImg?.alt_text ?? product.name}
                  className={`pd-page-main-img${imgFit === "contain" ? " pd-page-img--contain" : ""}`}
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
              {galleryImages.length > 1 && (
                <div className="pd-page-thumbs" aria-label="Galería">
                  {galleryImages.map((img, i) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={img.id}
                      src={`${imgBase}/${img.thumbnail_path ?? img.storage_path}`}
                      alt={img.alt_text ?? `${product.name} imagen ${i + 1}`}
                      className={`pd-page-thumb${i === 0 ? " pd-page-thumb--active" : ""}`}
                      loading="lazy"
                    />
                  ))}
                </div>
              )}
            </div>

            {/* ── Info ── */}
            <div className="pd-page-info">
              {product.category && (
                <p className="pd-page-cat">
                  <a href={`${catalogUrl}#cat-${product.category.id}`}>
                    {product.category.name}
                  </a>
                </p>
              )}

              <h1 className="pd-page-name">{product.name}</h1>

              {/* Price — only when show_prices=true */}
              {showPrices && (
                <>
                  {product.base_price_cents != null && product.base_price_cents > 0 ? (
                    <p className="pd-page-price" style={{ color: primaryColor }}>
                      {product.promo_price_cents != null ? (
                        <>
                          <span className="pd-page-price-orig">
                            {money(product.base_price_cents, restaurant.currency)}
                          </span>
                          {" "}
                          {money(product.promo_price_cents, restaurant.currency)}
                        </>
                      ) : (
                        money(product.base_price_cents, restaurant.currency)
                      )}
                    </p>
                  ) : (
                    <p className="pd-page-price-tbc">Precio por confirmar</p>
                  )}
                </>
              )}

              {/* Stock notice */}
              {!product.is_available && (
                <p className="pd-page-oos">Agotado temporalmente</p>
              )}

              {/* Description */}
              {product.description && (
                <p className="pd-page-desc">{product.description}</p>
              )}

              {/* Variants */}
              {product.variants.length > 0 && (
                <div className="pd-page-variants">
                  <p className="pd-page-variants-label">Variantes disponibles</p>
                  <ul className="pd-page-variants-list">
                    {product.variants.map((v) => (
                      <li key={v.id} className="pd-page-variant-item">
                        <span>{v.name}</span>
                        {showPrices && v.price_cents > 0 && (
                          <span className="pd-page-variant-price" style={{ color: primaryColor }}>
                            {money(v.price_cents, restaurant.currency)}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Size guide */}
              {sizeGuideImg && (
                <details className="pd-size-guide">
                  <summary className="pd-size-guide-trigger">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
                      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                      aria-hidden="true">
                      <path d="M2 12h20M2 6l4 6-4 6M22 6l-4 6 4 6" />
                    </svg>
                    Guía de tallas
                    <span className="pd-size-guide-chevron">▾</span>
                  </summary>
                  <div className="pd-size-guide-body">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`${imgBase}/${sizeGuideImg.storage_path}`}
                      alt={sizeGuideImg.alt_text ?? "Guía de tallas"}
                      className="pd-size-guide-img"
                      loading="lazy"
                    />
                  </div>
                </details>
              )}

              {/* CTA */}
              {waUrl ? (
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="pd-page-wa-btn"
                >
                  <svg width="18" height="18" viewBox="0 0 448 512" fill="currentColor"
                    aria-hidden="true">
                    <path d="M380.9 97.1C339 55.1 283.2 32 223.9 32c-122.4 0-222 99.6-222 222 0 39.1 10.2 77.3 29.6 111L0 480l117.7-30.9c32.4 17.7 68.9 27 106.1 27h.1c122.3 0 224.1-99.6 224.1-222 0-59.3-25.2-115-67.1-157zm-157 341.6c-33.2 0-65.7-8.9-94-25.7l-6.7-4-69.8 18.3L72 359.2l-4.4-7c-18.5-29.4-28.2-63.3-28.2-98.2 0-101.7 82.8-184.5 184.6-184.5 49.3 0 95.6 19.2 130.4 54.1 34.8 34.9 56.2 81.2 56.1 130.5 0 101.8-84.9 184.6-186.6 184.6zm101.2-138.2c-5.5-2.8-32.8-16.2-37.9-18-5.1-1.9-8.8-2.8-12.5 2.8-3.7 5.6-14.3 18-17.6 21.8-3.2 3.7-6.5 4.2-12 1.4-32.6-16.3-54-29.1-75.5-66-5.7-9.8 5.7-9.1 16.3-30.3 1.8-3.7.9-6.9-.5-9.7-1.4-2.8-12.5-30.1-17.1-41.2-4.5-10.8-9.1-9.3-12.5-9.5-3.2-.2-6.9-.2-10.6-.2-3.7 0-9.7 1.4-14.8 6.9-5.1 5.6-19.4 19-19.4 46.3 0 27.3 19.9 53.7 22.6 57.4 2.8 3.7 39.1 59.7 94.8 83.8 35.2 15.2 49 16.5 66.6 13.9 10.7-1.6 32.8-13.4 37.4-26.4 4.6-13 4.6-24.1 3.2-26.4-1.3-2.5-5-3.9-10.5-6.6z"/>
                  </svg>
                  Consultar por WhatsApp
                </a>
              ) : (
                <a href={catalogUrl} className="pd-page-back-link">
                  ← Ver más productos en {restaurant.name}
                </a>
              )}
            </div>
          </div>
        </main>

        {/* Footer mínimo */}
        <footer className="pd-page-footer">
          <a href={catalogUrl}>← Ver catálogo de {restaurant.name}</a>
        </footer>
      </div>
    </>
  );
}

export const dynamic = "force-dynamic";
