import { notFound } from "next/navigation";
import { createServerClient as createSsrClient } from "@supabase/ssr";
import type { Metadata } from "next";
import type {
  PublicCategory,
  PublicProduct,
  PublicProductVariant,
  PublicOptionGroup,
  PublicOption,
  PublicProductImage,
  PublicRestaurantConfig,
  PublicDeliveryZone,
  PublicPaymentMethod,
  PublicBusinessHour,
  BusinessOpenStatus,
  PublicSeller,
} from "@/lib/catalog-types";
import { getRestaurantCanonical, getPlatformBase } from "@/lib/canonical";
import { PublicMenuClient } from "./public-menu-client";

// Creates an anonymous Supabase client (no session cookie).
// RLS restricts reads to active restaurants and published content.
// Column-level grants (migration 009) further limit what anon can read:
// no timestamps, no is_active/is_published/is_available flags, no timezone.
function createAnonClient() {
  return createSsrClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookies: { getAll: () => [], setAll: () => {} } },
  );
}

// Row types as returned by the anon query (only public columns).
type AnonProductImage = Pick<PublicProductImage, "id" | "product_id" | "restaurant_id" | "storage_path" | "thumbnail_path" | "alt_text" | "position">;
type AnonVariant = Pick<PublicProductVariant, "id" | "product_id" | "restaurant_id" | "name" | "price_cents" | "position">;
type AnonOption = Pick<PublicOption, "id" | "option_group_id" | "restaurant_id" | "name" | "price_delta_cents" | "position">;
type AnonOptionGroup = Pick<PublicOptionGroup, "id" | "product_id" | "restaurant_id" | "name" | "min_selections" | "max_selections" | "position"> & { options: AnonOption[] };
type AnonProduct = Pick<PublicProduct, "id" | "restaurant_id" | "category_id" | "name" | "description" | "base_price_cents" | "promo_price_cents" | "position" | "image_fit" | "alt_price_cents" | "alt_price_currency" | "price_original" | "alt_price_original" | "sku"> & {
  product_images: AnonProductImage[];
  product_variants: AnonVariant[];
  option_groups: AnonOptionGroup[];
};
type AnonCategory = { id: string; restaurant_id: string; name: string; position: number; products: AnonProduct[] };

// ── SEO metadata ─────────────────────────────────────────────────

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const supabase  = createAnonClient();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const assetBase   = `${supabaseUrl}/storage/v1/object/public/restaurant-assets`;

  const { data: restaurant } = await supabase
    .from("restaurants")
    .select("id, name, slug, status")
    .eq("slug", slug)
    .eq("status", "active")
    .maybeSingle();

  if (!restaurant) return { title: "Catálogo — Wacatalog", robots: { index: false } };

  type MetaConfig = {
    description: string | null; logo_path: string | null; cover_path: string | null;
    seo_title: string | null;   seo_description: string | null;
    seo_image_path: string | null; allow_indexing: boolean | null;
  };
  const { data: config } = await supabase
    .from("restaurant_config")
    .select(
      "description, logo_path, cover_path, " +
      "seo_title, seo_description, seo_image_path, allow_indexing",
    )
    .eq("restaurant_id", restaurant.id)
    .maybeSingle<MetaConfig>();

  // Active custom domain for canonical
  const { data: domainRow } = await supabase
    .from("restaurant_domains")
    .select("host")
    .eq("restaurant_id", restaurant.id)
    .eq("status", "active")
    .maybeSingle();
  const activeDomain = domainRow?.host ?? null;

  const canonical  = getRestaurantCanonical(slug, activeDomain);
  const allowIndex = config?.allow_indexing ?? true;
  const title      = config?.seo_title?.trim()       || restaurant.name;
  const description = config?.seo_description?.trim() || config?.description?.trim() || null;

  const ogImgPath = config?.seo_image_path ?? config?.cover_path ?? null;
  const ogImgUrl  = ogImgPath ? `${assetBase}/${ogImgPath}` : null;
  const logoPath  = config?.logo_path ?? null;
  const logoUrl   = logoPath ? `${assetBase}/${logoPath}` : null;

  // Favicon and apple-touch-icon pointing to our icon route.
  // `v` is a stable cache-buster derived from the start of logo_path —
  // it changes when the logo changes, but is identical for the same logo
  // so browsers cache the icon without re-fetching every page load.
  const iconBase = `${getPlatformBase()}/api/catalog-icon`;
  const iconV    = logoPath ? logoPath.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12) : "";
  const iconParams = logoPath
    ? `?id=${restaurant.id}&v=${iconV}`
    : "";
  const icon32  = `${iconBase}${iconParams}&sz=32`;
  const icon180 = `${iconBase}${iconParams}&sz=180`;

  const siteName = "Wacatalog";
  const platformBase = getPlatformBase();

  return {
    title,
    ...(description && { description }),
    robots: allowIndex ? { index: true, follow: true } : { index: false, follow: false },
    alternates: { canonical },
    icons: {
      icon:             [{ url: icon32,  sizes: "32x32",   type: "image/png" }],
      apple:            [{ url: icon180, sizes: "180x180", type: "image/png" }],
      shortcut:         [{ url: icon32,  type: "image/png" }],
    },
    openGraph: {
      title,
      ...(description && { description }),
      url: canonical,
      type:     "website",
      siteName,
      ...(ogImgUrl && { images: [{ url: ogImgUrl, width: 1200, height: 630, alt: restaurant.name }] }),
    },
    twitter: {
      card:  ogImgUrl ? "summary_large_image" : "summary",
      title,
      ...(description && { description }),
      ...(ogImgUrl && { images: [ogImgUrl] }),
    },
    ...(platformBase && {
      metadataBase: new URL(platformBase),
    }),
    other: {
      ...(logoUrl ? { "og:logo": logoUrl } : {}),
      // Adult-content rating classification for Search engines.
      // Signals appropriate SafeSearch behaviour without blocking indexing.
      ...(restaurant.slug === "sexsiteccs" ? { rating: "adult" } : {}),
    },
  };
}

// ── URL validation (server-side) ─────────────────────────────────
// Only accepts http / https. Prepends https:// when the scheme is missing.
// Returns null for blank values, invalid URLs, or non-http(s) schemes
// (javascript:, data:, etc.).
function sanitizeUrl(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  const s = raw.trim();
  const withProto = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withProto);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

// ── Page ──────────────────────────────────────────────────────────

export default async function PublicMenuPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const supabase = createAnonClient();

  // Step 1: anon SELECT — policy (migration 005) restricts to status = 'active'.
  // Column grant (migration 009): id, name, slug, status, currency.
  // This query returns nothing for suspended, archived, onboarding or deleted slugs.
  const { data: restaurant, error: restaurantError } = await supabase
    .from("restaurants")
    .select("id, name, slug, status, currency")
    .eq("slug", slug)
    .maybeSingle();

  // A database or infrastructure error (quota exceeded, network, bad grant, etc.)
  // must NOT surface as 404 — that would mask outages as "not found".
  // Throw so Next.js renders the error boundary (500) instead.
  if (restaurantError) throw new Error("catalog_db_error");

  // Step 2: if no active restaurant found, check whether the slug belongs to a
  // suspended or archived restaurant.  Uses get_catalog_status() (SECURITY DEFINER,
  // migration 066) which performs a targeted slug lookup without mass enumeration.
  // Returns 'suspended' | 'archived' | null (onboarding / deleted / not found → 404).
  if (!restaurant) {
    const { data: catalogStatus } = await supabase.rpc("get_catalog_status", {
      p_slug: slug,
    });

    if (catalogStatus === "suspended" || catalogStatus === "archived") {
      const isArchived = catalogStatus === "archived";
      return (
        <>
          {/* noindex: do not index unavailability pages */}
          <meta name="robots" content="noindex, nofollow" />
          <div style={{
            minHeight: "100vh", display: "flex", flexDirection: "column",
            alignItems: "center", justifyContent: "center",
            background: "#f7f7fa", padding: "32px 20px", textAlign: "center",
          }}>
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none"
              stroke="#9CA3AF" strokeWidth="1.5" strokeLinecap="round"
              strokeLinejoin="round"
              style={{ marginBottom: 20 }} aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
            </svg>
            <h1 style={{ fontSize: 20, fontWeight: 700, color: "#374151", marginBottom: 8 }}>
              {isArchived
                ? "Este catálogo ya no está disponible"
                : "Este catálogo no está disponible temporalmente"}
            </h1>
            <p style={{ fontSize: 14, color: "#6B7280", maxWidth: 360 }}>
              {isArchived
                ? "Esta tienda ha cerrado operaciones."
                : "Si eres el propietario, inicia sesión para más información."}
            </p>
          </div>
        </>
      );
    }

    // Truly not found (or onboarding): 404.
    notFound();
  }

  // Active restaurant — keep legacy guard in case this code path is somehow
  // reached with a non-active row; prevents loading the full catalog by mistake.
  if (restaurant.status !== "active") {
    const isArchived = restaurant.status === "archived";
    return (
      <>
        <meta name="robots" content="noindex, nofollow" />
        <div style={{
          minHeight: "100vh", display: "flex", flexDirection: "column",
          alignItems: "center", justifyContent: "center",
          background: "#f7f7fa", padding: "32px 20px", textAlign: "center",
        }}>
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none"
            stroke="#9CA3AF" strokeWidth="1.5" strokeLinecap="round"
            strokeLinejoin="round"
            style={{ marginBottom: 20 }} aria-hidden="true">
            <circle cx="12" cy="12" r="10" />
            <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
          </svg>
          <h1 style={{ fontSize: 20, fontWeight: 700, color: "#374151", marginBottom: 8 }}>
            {isArchived
              ? "Este catálogo ya no está disponible"
              : "Este catálogo no está disponible temporalmente"}
          </h1>
          <p style={{ fontSize: 14, color: "#6B7280", maxWidth: 360 }}>
            {isArchived
              ? "Esta tienda ha cerrado operaciones."
              : "Si eres el propietario, inicia sesión para más información."}
          </p>
        </div>
      </>
    );
  }

  // Fetch public config and open/closed status in parallel.
  // Column grants (migration 012) restrict anon to non-internal fields only.
  // is_restaurant_open is a SECURITY DEFINER function accessible to anon.
  const [
    { data: config },
    { data: openStatusRaw },
    { data: deliveryZones },
    { data: paymentMethods },
    { data: businessHours },
    { data: sellers },
  ] = await Promise.all([
    supabase
      .from("restaurant_config")
      .select(
        "restaurant_id, description, logo_path, cover_path, primary_color, " +
        "background_color, secondary_color, font_family, " +
        "phone, whatsapp, instagram_url, facebook_url, twitter_url, " +
        "address, pickup_enabled, pickup_address, pickup_notes, " +
        "delivery_enabled, is_temporarily_closed, closed_message, orders_enabled, " +
        "header_gradient, show_prices, checkout_mode, catalog_columns, catalog_info_section, sells_by_weight, " +
        "weight_rules_note, delivery_schedule_note, delivery_cutoff_hour, iva_notice",
      )
      .eq("restaurant_id", restaurant.id)
      .maybeSingle<PublicRestaurantConfig>(),
    // get_business_open_status (migration 036): timezone-aware status + close/open time.
    // Returns null when no business hours are configured → UI omits the indicator.
    supabase.rpc("get_business_open_status", { p_restaurant_id: restaurant.id }),
    supabase
      .from("delivery_zones")
      .select("id, restaurant_id, name, fee_cents, minimum_order_cents, position")
      .eq("restaurant_id", restaurant.id)
      .order("position")
      .returns<PublicDeliveryZone[]>(),
    supabase
      .from("payment_methods")
      .select("id, restaurant_id, name, type, position")
      .eq("restaurant_id", restaurant.id)
      .order("position")
      .returns<PublicPaymentMethod[]>(),
    supabase
      .from("business_hours")
      .select("id, restaurant_id, day_of_week, opens_at, closes_at, is_active")
      .eq("restaurant_id", restaurant.id)
      .eq("is_active", true)
      .order("day_of_week")
      .returns<PublicBusinessHour[]>(),
    supabase
      .from("restaurant_sellers")
      .select("id, restaurant_id, name, whatsapp, position")
      .eq("restaurant_id", restaurant.id)
      .order("position")
      .returns<PublicSeller[]>(),
  ]);

  const openStatus = (openStatusRaw ?? null) as BusinessOpenStatus | null;
  const isOpen = openStatus?.status === "open";

  // Fetch published categories with products, images, variants and options.
  // Row filtering is entirely done by RLS — no app-level status filters needed.
  // Column selection matches the grants in migration 009 exactly.
  const { data: rawCategories, error } = await supabase
    .from("categories")
    .select(`
      id, restaurant_id, name, position,
      products (
        id, restaurant_id, category_id, name, description,
        base_price_cents, promo_price_cents, position, image_fit,
        alt_price_cents, alt_price_currency, price_original, alt_price_original, sku,
        product_images ( id, product_id, restaurant_id, storage_path, thumbnail_path, alt_text, position ),
        product_variants ( id, product_id, restaurant_id, name, price_cents, position ),
        option_groups (
          id, product_id, restaurant_id, name, min_selections, max_selections, position,
          options ( id, option_group_id, restaurant_id, name, price_delta_cents, position )
        )
      )
    `)
    .eq("restaurant_id", restaurant.id)
    .order("position", { ascending: true })
    .returns<AnonCategory[]>();

  if (error) {
    throw new Error(`Error al cargar el menú: ${error.message}`);
  }

  // Sort nested arrays by position.
  // RLS already filters: only active categories, published+available products,
  // available variants and options. No application-level status checks needed.
  const categories = (rawCategories ?? []).map((cat) => ({
    ...cat,
    products: (cat.products ?? [])
      .sort((a, b) => a.position - b.position)
      .map((p) => ({
        ...p,
        product_images: (p.product_images ?? []).sort((a, b) => a.position - b.position),
        product_variants: (p.product_variants ?? []).sort((a, b) => a.position - b.position),
        option_groups: (p.option_groups ?? [])
          .sort((a, b) => a.position - b.position)
          .map((g) => ({
            ...g,
            options: (g.options ?? []).sort((a, b) => a.position - b.position),
          })),
      })),
  }));

  // Only show categories that have at least one product returned by RLS.
  const activeCats = categories.filter((c) => c.products.length > 0);

  // orders_enabled: migration 024. Null row (new businesses) defaults to true (backward compat).
  const ordersEnabled = config?.orders_enabled ?? true;

  // show_prices: migration 047. When false, zero-out all monetary fields before the RSC payload
  // is serialised so no real prices reach the browser (HTML, __RSC_PAYLOAD__, JS bundles).
  // Prices are preserved in the database; only the public rendering is affected.
  const showPrices = config?.show_prices ?? true;
  const sanitisedCats = showPrices
    ? activeCats
    : activeCats.map((cat) => ({
        ...cat,
        products: cat.products.map((p) => ({
          ...p,
          base_price_cents:  0,
          promo_price_cents: null,
          alt_price_cents:    null,
          price_original:     null,
          alt_price_original: null,
          // sku is not a price — keep it visible even when show_prices=false
          product_variants: (p.product_variants ?? []).map((v) => ({
            ...v,
            price_cents: 0,
          })),
          option_groups: (p.option_groups ?? []).map((g) => ({
            ...g,
            options: (g.options ?? []).map((o) => ({
              ...o,
              price_delta_cents: 0,
            })),
          })),
        })),
      }));

  // Validate and normalise social / contact URLs server-side.
  // WhatsApp is stored as a phone number — construct the wa.me URL here.
  const waDigits = config?.whatsapp?.replace(/\D/g, "") ?? "";
  const socialLinks = {
    instagram: sanitizeUrl(config?.instagram_url),
    facebook:  sanitizeUrl(config?.facebook_url),
    twitter:   sanitizeUrl(config?.twitter_url),
    whatsapp:  waDigits.length >= 7
      ? `https://wa.me/${waDigits}?text=${encodeURIComponent(`Hola, me interesa conocer más sobre ${restaurant.name}`)}`
      : null,
  };

  // JSON-LD: LocalBusiness when address is available, Organization otherwise.
  // No price/offer data here — that lives on individual product pages.
  const supabaseUrl2 = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const assetBase2   = `${supabaseUrl2}/storage/v1/object/public/restaurant-assets`;
  const canonicalUrl = getRestaurantCanonical(restaurant.slug);
  const hasAddress   = !!config?.address?.trim();
  const jsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type":    hasAddress ? "LocalBusiness" : "Organization",
    name:       restaurant.name,
    url:        canonicalUrl,
    ...(config?.description && { description: config.description }),
    ...(config?.logo_path    && { logo: `${assetBase2}/${config.logo_path}` }),
    ...(hasAddress           && { address: { "@type": "PostalAddress", streetAddress: config!.address! } }),
    ...(config?.phone        && { telephone: `+${config.phone.replace(/\D/g, "")}` }),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      {config?.font_family === "PlayfairDisplay" && (
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700&display=swap"
        />
      )}
      <PublicMenuClient
        restaurant={restaurant}
        config={config ?? null}
        isOpen={isOpen}
        openStatus={openStatus}
        categories={sanitisedCats}
        deliveryZones={deliveryZones ?? []}
        paymentMethods={paymentMethods ?? []}
        businessHours={businessHours ?? []}
        sellers={sellers ?? []}
        supabaseUrl={supabaseUrl2}
        ordersEnabled={ordersEnabled}
        showPrices={showPrices}
        socialLinks={socialLinks}
        catalogUrl={canonicalUrl}
      />
    </>
  );
}

// force-dynamic: never share cache across restaurants or publication states.
export const dynamic = "force-dynamic";
