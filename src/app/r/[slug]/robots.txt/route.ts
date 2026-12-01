// Per-business robots.txt: GET /r/[slug]/robots.txt
// The proxy rewrites <slug>.wacatalogo.com/robots.txt → /r/<slug>/robots.txt.

import { type NextRequest, NextResponse } from "next/server";
import { createClient }                   from "@supabase/supabase-js";
import { getRestaurantCanonical }          from "@/lib/canonical";

function svc() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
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
    .select("id")
    .eq("slug", slug)
    .eq("status", "active")
    .is("deleted_at", null)
    .maybeSingle();

  if (!restaurant) {
    return new NextResponse("User-agent: *\nDisallow: /\n", {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const [{ data: config }, { data: domain }] = await Promise.all([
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
  ]);

  if (config?.allow_indexing === false) {
    return new NextResponse("User-agent: *\nDisallow: /\n", {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const activeDomain = domain?.host ?? null;
  const canonicalBase = getRestaurantCanonical(slug, activeDomain).replace(/\/$/, "");

  const body =
    `User-agent: *\n` +
    `Allow: /\n` +
    `Disallow: /pedido\n` +
    `Disallow: /pedido/\n\n` +
    `Sitemap: ${canonicalBase}/sitemap.xml\n`;

  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}
