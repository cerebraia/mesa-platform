// Platform-level sitemap for Wacatalog.
//
// Lists each active, indexable restaurant catalog at its canonical URL.
// Uses service role to avoid column-grant restrictions on the anon role
// (anon cannot read restaurants.updated_at, which silently breaks the query).
//
// Per-business product URLs are listed in each restaurant's own sitemap
// at <canonicalBase>/sitemap.xml, served by /r/[slug]/sitemap.ts.
//
// Rules:
//   · status = 'active'
//   · allow_indexing = true (default when null)
//   · Uses canonical URL: custom domain > subdomain > /r/slug

import type { MetadataRoute } from "next";
import { createClient } from "@supabase/supabase-js";
import { getRestaurantCanonical, getPlatformBase } from "@/lib/canonical";

function createServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = getPlatformBase();
  if (!base) return [];

  const supabase = createServiceClient();

  const { data: restaurants, error } = await supabase
    .from("restaurants")
    .select("id, slug")
    .eq("status", "active");

  if (error || !restaurants?.length) return [];

  const ids = restaurants.map((r) => r.id);

  const [{ data: configs }, { data: domains }, { data: latestProducts }] =
    await Promise.all([
      supabase
        .from("restaurant_config")
        .select("restaurant_id, allow_indexing")
        .in("restaurant_id", ids),
      supabase
        .from("restaurant_domains")
        .select("restaurant_id, host")
        .in("restaurant_id", ids)
        .eq("status", "active"),
      // Most-recent updated_at per restaurant as proxy for lastmod
      supabase
        .from("products")
        .select("restaurant_id, updated_at")
        .in("restaurant_id", ids)
        .eq("is_published", true)
        .is("deleted_at", null)
        .order("updated_at", { ascending: false }),
    ]);

  type ConfigRow  = { restaurant_id: string; allow_indexing: boolean | null };
  type DomainRow  = { restaurant_id: string; host: string };
  type ProductRow = { restaurant_id: string; updated_at: string | null };

  const configMap = Object.fromEntries(
    (configs as ConfigRow[] ?? []).map((c) => [
      c.restaurant_id,
      { allow_indexing: c.allow_indexing ?? true },
    ]),
  );
  const domainMap = Object.fromEntries(
    (domains as DomainRow[] ?? []).map((d) => [d.restaurant_id, d.host]),
  );
  // Keep only the most-recent product timestamp per restaurant
  const lastmodMap: Record<string, Date> = {};
  for (const p of (latestProducts as ProductRow[] ?? [])) {
    if (!lastmodMap[p.restaurant_id] && p.updated_at) {
      lastmodMap[p.restaurant_id] = new Date(p.updated_at);
    }
  }

  const entries: MetadataRoute.Sitemap = [];

  for (const r of restaurants) {
    const cfg = configMap[r.id];
    if (cfg && cfg.allow_indexing === false) continue;

    const canonical = getRestaurantCanonical(r.slug, domainMap[r.id]);
    entries.push({
      url:             canonical,
      lastModified:    lastmodMap[r.id] ?? new Date(),
      changeFrequency: "weekly",
      priority:        0.8,
    });
  }

  return entries;
}
