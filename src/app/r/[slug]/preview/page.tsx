/**
 * /r/[slug]/preview — Vista previa de borradores protegida por token HMAC con vencimiento.
 *
 * Token = HMAC-SHA256(`${restaurantId}:${slug}:${expiresEpochSeconds}`, CATALOG_PREVIEW_SECRET)
 *         codificado como `${hex}.${expiresEpochSeconds}`
 *
 * El token incluye la fecha de expiración firmada. Un token sin vencer pero con
 * la firma alterada → 404. Un token con firma válida pero expirado → 404.
 *
 * Secreto dedicado: CATALOG_PREVIEW_SECRET en variables de entorno de servidor.
 * Si no existe, cae al secreto de respaldo derivado del service-role key (compatibilidad
 * con tokens ya generados). Migrar a CATALOG_PREVIEW_SECRET en producción.
 *
 * Seguridad:
 *  - Secreto separado del service-role key; rotable sin afectar otras funciones.
 *  - Vencimiento firmado dentro del token; no se puede extender sin el secreto.
 *  - Validación exclusivamente en servidor; el token no autoriza ninguna API.
 *  - Solo muestra el restaurante cuyo slug está en la URL — nunca otra tienda.
 *  - noindex + no carrito activo (preview forzado a catalogOnly).
 *  - Token inválido o expirado → 404 (sin revelar cuál es el motivo).
 *
 * Generar token: scripts/gen-preview-token.ts
 */

import { notFound }             from "next/navigation";
import { createHmac, timingSafeEqual } from "crypto";
import { createServerClient }   from "@supabase/ssr";
import type { Metadata }        from "next";
import type {
  PublicRestaurantConfig,
  BusinessOpenStatus,
} from "@/lib/catalog-types";
import { getPlatformBase }      from "@/lib/canonical";
import { PublicMenuClient }     from "../public-menu-client";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

// ── Service-role Supabase client (bypasses RLS) ──────────────────────────────
function createSvcClient() {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { cookies: { getAll: () => [], setAll: () => {} } },
  );
}

// ── Token validation ──────────────────────────────────────────────────────────
// Token format: "<hmac_hex>.<expires_epoch_seconds>"
// HMAC covers: restaurantId + ":" + slug + ":" + expiresEpochSeconds
// Secret: CATALOG_PREVIEW_SECRET env var (dedicated, rotatable).
//         Falls back to first 32 chars of SUPABASE_SERVICE_ROLE_KEY for
//         backward-compat with tokens issued before this change.

function getPreviewSecret(): string {
  return process.env.CATALOG_PREVIEW_SECRET ??
         process.env.SUPABASE_SERVICE_ROLE_KEY!.slice(0, 32);
}

function computeHmac(restaurantId: string, slug: string, expires: number): string {
  return createHmac("sha256", getPreviewSecret())
    .update(`${restaurantId}:${slug}:${expires}`)
    .digest("hex");
}

// Legacy token format (plain hex, no expiry): still accepted for existing links,
// but new tokens must use the <hmac>.<expires> format.
function computeLegacyHmac(restaurantId: string, slug: string): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!.slice(0, 32);
  return createHmac("sha256", key)
    .update(`${restaurantId}:${slug}:preview`)
    .digest("hex");
}

function validateToken(token: string, restaurantId: string, slug: string): boolean {
  // New format: "<hmac>.<expiresEpoch>"
  const dot = token.lastIndexOf(".");
  if (dot > 0) {
    const hmacPart    = token.slice(0, dot);
    const expiresPart = token.slice(dot + 1);
    const expires     = parseInt(expiresPart, 10);
    if (!isFinite(expires)) return false;
    if (Math.floor(Date.now() / 1000) > expires) return false;   // expired
    const expected = computeHmac(restaurantId, slug, expires);
    try {
      return timingSafeEqual(Buffer.from(hmacPart, "hex"), Buffer.from(expected, "hex"));
    } catch { return false; }
  }
  // Legacy format: plain 64-hex string (no expiry — still accepted)
  if (/^[0-9a-f]{64}$/.test(token)) {
    const expected = computeLegacyHmac(restaurantId, slug);
    try {
      return timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(expected, "hex"));
    } catch { return false; }
  }
  return false;
}

// ── Type aliases (matches PublicMenuClient props) ─────────────────────────────
type AnonProductImage  = { id:string; product_id:string; restaurant_id:string; storage_path:string; thumbnail_path:string|null; alt_text:string|null; position:number };
type AnonVariant       = { id:string; product_id:string; restaurant_id:string; name:string; price_cents:number; position:number };
type AnonOption        = { id:string; option_group_id:string; restaurant_id:string; name:string; price_delta_cents:number; position:number };
type AnonOptionGroup   = { id:string; product_id:string; restaurant_id:string; name:string; min_selections:number; max_selections:number; position:number; options:AnonOption[] };
type AnonProduct = {
  id:string; restaurant_id:string; category_id:string; name:string; description:string|null;
  base_price_cents:number; promo_price_cents:number|null; position:number; image_fit:string|null;
  product_images:AnonProductImage[]; product_variants:AnonVariant[]; option_groups:AnonOptionGroup[];
};
type AnonCategory = { id:string; restaurant_id:string; name:string; position:number; products:AnonProduct[] };

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function PreviewPage({
  params,
  searchParams,
}: {
  params:       Promise<{ slug: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const { slug } = await params;
  const { t: token } = await searchParams;

  if (!token) notFound();

  const svc = createSvcClient();

  // 1. Load restaurant (service role — bypasses status filter too)
  const { data: restaurant, error: restErr } = await svc
    .from("restaurants")
    .select("id, name, slug, status, currency")
    .eq("slug", slug)
    .maybeSingle();

  if (restErr) throw new Error("preview_db_error");
  if (!restaurant) notFound();

  // 2. Validate token — constant-time, checks expiry if present
  if (!validateToken(token, restaurant.id as string, slug)) {
    notFound();
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;

  // 3. Load config (service role)
  const { data: config } = await svc
    .from("restaurant_config")
    .select(
      "restaurant_id, description, logo_path, cover_path, primary_color, " +
      "background_color, secondary_color, font_family, " +
      "phone, whatsapp, instagram_url, facebook_url, twitter_url, " +
      "address, pickup_enabled, pickup_address, pickup_notes, " +
      "delivery_enabled, is_temporarily_closed, closed_message, orders_enabled, " +
      "header_gradient, show_prices, checkout_mode",
    )
    .eq("restaurant_id", restaurant.id)
    .maybeSingle<PublicRestaurantConfig>();

  // 4. Load ALL categories + ALL products (no RLS filter, service role)
  const { data: rawCategories, error: catErr } = await svc
    .from("categories")
    .select(`
      id, restaurant_id, name, position,
      products (
        id, restaurant_id, category_id, name, description,
        base_price_cents, promo_price_cents, position, image_fit,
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

  if (catErr) throw new Error(`preview_cat_error: ${catErr.message}`);

  const categories = (rawCategories ?? [])
    .map((cat) => ({
      ...cat,
      products: (cat.products ?? [])
        .sort((a, b) => a.position - b.position)
        .map((p) => ({
          ...p,
          product_images:   (p.product_images   ?? []).sort((a, b) => a.position - b.position),
          product_variants: (p.product_variants  ?? []).sort((a, b) => a.position - b.position),
          option_groups:    (p.option_groups     ?? []).sort((a, b) => a.position - b.position).map((g) => ({
            ...g,
            options: (g.options ?? []).sort((a, b) => a.position - b.position),
          })),
        })),
    }))
    .filter((c) => c.products.length > 0);

  // 5. Social links — keep same structure as page.tsx
  function sanitizeUrl(raw: string | null | undefined): string | null {
    if (!raw?.trim()) return null;
    const s = raw.trim();
    const withProto = /^https?:\/\//i.test(s) ? s : `https://${s}`;
    try { const u = new URL(withProto); return u.protocol === "http:" || u.protocol === "https:" ? u.href : null; }
    catch { return null; }
  }
  const socialLinks = {
    instagram: sanitizeUrl(config?.instagram_url) ?? null,
    facebook:  sanitizeUrl(config?.facebook_url)  ?? null,
    twitter:   sanitizeUrl(config?.twitter_url)   ?? null,
    whatsapp:  config?.whatsapp ?? null,
  };

  const platformBase = getPlatformBase();
  const catalogUrl   = `https://${slug}.${process.env.PLATFORM_SUBDOMAIN_BASE ?? "wacatalog.com"}`;

  // Preview: disable ordering (don't let reviewers send WA messages by mistake)
  const previewConfig = config
    ? { ...config, orders_enabled: false }
    : config;

  return (
    <>
      {/* ── Preview banner — fixed, doesn't scroll ─────────────────── */}
      <div
        style={{
          position:        "fixed",
          top:             0,
          left:            0,
          right:           0,
          zIndex:          9999,
          background:      "#1a1a2e",
          color:           "#ffd700",
          padding:         "8px 16px",
          display:         "flex",
          alignItems:      "center",
          justifyContent:  "space-between",
          fontSize:        "13px",
          fontFamily:      "system-ui, sans-serif",
          gap:             "8px",
          flexWrap:        "wrap",
          boxShadow:       "0 2px 8px rgba(0,0,0,.4)",
        }}
      >
        <span>
          <strong>VISTA PREVIA — BORRADOR</strong>
          {" · "}Todos los productos son borradores no publicados
          {" · "}Revisar fotografías y datos comerciales contra la documentación del cliente
        </span>
        <span style={{ opacity: 0.7, fontSize: "11px" }}>
          No publicar hasta validar precios y datos comerciales
        </span>
      </div>

      {/* ── Offset for the fixed banner ──────────────────────────────── */}
      <div style={{ paddingTop: "40px" }}>
        <PublicMenuClient
          restaurant={restaurant as Parameters<typeof PublicMenuClient>[0]["restaurant"]}
          config={previewConfig}
          isOpen={false}
          openStatus={null}
          categories={categories}
          deliveryZones={[]}
          paymentMethods={[]}
          businessHours={[]}
          sellers={[]}
          supabaseUrl={supabaseUrl}
          ordersEnabled={false}
          showPrices={true}
          socialLinks={socialLinks}
          catalogUrl={catalogUrl}
        />
      </div>
    </>
  );
}
