// Per-business sitemap: GET /r/[slug]/sitemap.xml
// The proxy rewrites <slug>.wacatalogo.com/sitemap.xml → /r/<slug>/sitemap.xml.
//
// Generates an XML sitemap for a single restaurant including:
//   · The catalog home page
//   · Every published, non-deleted product
//
// Using a Route Handler (route.ts) instead of sitemap.ts to avoid
// Next.js build-time static generation conflicts in dynamic [slug] segments.

import { type NextRequest, NextResponse } from "next/server";
import { createClient }                   from "@supabase/supabase-js";
import { getRestaurantCanonical, getProductCanonical } from "@/lib/canonical";

function svc() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}

function xmlDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function buildUrl(
  loc: string,
  lastmod: Date,
  changefreq: string,
  priority: string,
): string {
  return (
    `  <url>\n` +
    `    <loc>${loc}</loc>\n` +
    `    <lastmod>${xmlDate(lastmod)}</lastmod>\n` +
    `    <changefreq>${changefreq}</changefreq>\n` +
    `    <priority>${priority}</priority>\n` +
    `  </url>\n`
  );
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const supabase = svc();

  const { data: restaurant } = await supabase
    .from("restaurants")
    .select("id, slug")
    .eq("slug", slug)
    .eq("status", "active")
    .is("deleted_at", null)
    .maybeSingle();

  if (!restaurant) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const [{ data: config }, { data: domain }, { data: products }] =
    await Promise.all([
      supabase
        .from("restaurant_config")
        .select("allow_indexing")
        .eq("restaurant_id", restaurant.id)
        .maybeSingle<{ allow_indexing: boolean | null }>(),
      supabase
        .from("restaurant_domains")
        .select("host")
        .eq("restaurant_id", restaurant.id)
        .eq("status", "active")
        .maybeSingle<{ host: string }>(),
      supabase
        .from("products")
        .select("id, updated_at")
        .eq("restaurant_id", restaurant.id)
        .eq("is_published", true)
        .is("deleted_at", null)
        .order("updated_at", { ascending: false }),
    ]);

  if (config?.allow_indexing === false) {
    // Return empty sitemap for non-indexable businesses
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>`;
    return new NextResponse(xml, {
      headers: { "Content-Type": "application/xml; charset=utf-8" },
    });
  }

  const activeDomain = domain?.host ?? null;
  const catalogUrl   = getRestaurantCanonical(slug, activeDomain);
  const catalogLastmod = products?.[0]?.updated_at
    ? new Date(products[0].updated_at)
    : new Date();

  let body =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;

  // Catalog home
  body += buildUrl(catalogUrl, catalogLastmod, "weekly", "1.0");

  // Product pages
  for (const p of products ?? []) {
    body += buildUrl(
      getProductCanonical(slug, p.id, activeDomain),
      p.updated_at ? new Date(p.updated_at) : new Date(),
      "monthly",
      "0.6",
    );
  }

  body += `</urlset>`;

  return new NextResponse(body, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
