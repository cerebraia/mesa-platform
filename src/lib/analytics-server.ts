// Server-side analytics query functions.
// All queries use service role — never expose to the client directly.
// All date ranges are UTC in the DB; output is formatted for America/Caracas display.

import { createClient } from "@supabase/supabase-js";

function svc() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}

export type DateRange = { from: string; to: string }; // ISO date strings "YYYY-MM-DD"

function toUtcFrom(date: string): string {
  // Start of day in America/Caracas = UTC-4 → add 4 hours
  return `${date}T04:00:00.000Z`;
}
function toUtcTo(date: string): string {
  // End of day in America/Caracas
  return `${date}T03:59:59.999Z`;
}

// ── Summary metrics ───────────────────────────────────────────────────────────

export type AnalyticsSummary = {
  page_views:     number;
  sessions:       number;  // distinct session_ids
  wa_clicks:      number;
  wa_click_rate:  number | null;  // wa_clicks / catalog_views, null if no views
  catalog_views:  number;
  product_views:  number;
  mobile_pct:     number;  // 0-100
};

export async function getAnalyticsSummary(
  range: DateRange,
  restaurantId?: string | null,
): Promise<AnalyticsSummary> {
  const supabase = svc();

  let q = supabase
    .from("analytics_events")
    .select("event_type, session_id, device_type")
    .gte("created_at", toUtcFrom(range.from))
    .lte("created_at", toUtcTo(range.to));

  if (restaurantId) {
    q = q.eq("restaurant_id", restaurantId);
  }

  const { data } = await q;
  const events = data ?? [];

  const pageViews    = events.filter((e) => e.event_type === "page_view").length;
  const catalogViews = events.filter((e) => e.event_type === "catalog_view").length;
  const productViews = events.filter((e) => e.event_type === "product_view").length;
  const waClicks     = events.filter((e) => e.event_type === "wa_click").length;
  const sessions     = new Set(events.map((e) => e.session_id).filter(Boolean)).size;
  const mobileCount  = events.filter((e) => e.device_type === "mobile").length;
  const mobilePct    = events.length > 0 ? Math.round((mobileCount / events.length) * 100) : 0;
  const waRate       = catalogViews > 0 ? Math.round((waClicks / catalogViews) * 100) : null;

  return { page_views: pageViews, sessions, wa_clicks: waClicks, wa_click_rate: waRate, catalog_views: catalogViews, product_views: productViews, mobile_pct: mobilePct };
}

// ── Time series ───────────────────────────────────────────────────────────────

export type TimeSeriesRow = { date: string; catalog_views: number; wa_clicks: number; sessions: number };

export async function getTimeSeries(
  range: DateRange,
  restaurantId?: string | null,
): Promise<TimeSeriesRow[]> {
  const supabase = svc();

  let q = supabase
    .from("analytics_events")
    .select("event_type, session_id, created_at")
    .gte("created_at", toUtcFrom(range.from))
    .lte("created_at", toUtcTo(range.to))
    .in("event_type", ["catalog_view", "wa_click"]);

  if (restaurantId) {
    q = q.eq("restaurant_id", restaurantId);
  }

  const { data } = await q;
  const events = data ?? [];

  // Group by America/Caracas date (UTC-4)
  const byDate = new Map<string, { catalog: number; wa: number; sessions: Set<string> }>();

  for (const e of events) {
    const d = new Date(e.created_at);
    // Offset by -4h for America/Caracas
    d.setUTCHours(d.getUTCHours() - 4);
    const dateKey = d.toISOString().slice(0, 10);

    if (!byDate.has(dateKey)) {
      byDate.set(dateKey, { catalog: 0, wa: 0, sessions: new Set() });
    }
    const row = byDate.get(dateKey)!;
    if (e.event_type === "catalog_view") row.catalog++;
    if (e.event_type === "wa_click")     row.wa++;
    if (e.session_id)                    row.sessions.add(e.session_id);
  }

  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, v]) => ({
      date,
      catalog_views: v.catalog,
      wa_clicks:     v.wa,
      sessions:      v.sessions.size,
    }));
}

// ── Top products ──────────────────────────────────────────────────────────────

export type TopProduct = { product_id: string; product_name: string | null; views: number };

export async function getTopProducts(
  range: DateRange,
  restaurantId: string,
  limit = 10,
): Promise<TopProduct[]> {
  const supabase = svc();

  const { data: events } = await supabase
    .from("analytics_events")
    .select("product_id")
    .eq("event_type", "product_view")
    .eq("restaurant_id", restaurantId)
    .not("product_id", "is", null)
    .gte("created_at", toUtcFrom(range.from))
    .lte("created_at", toUtcTo(range.to));

  const counts = new Map<string, number>();
  for (const e of events ?? []) {
    if (e.product_id) counts.set(e.product_id, (counts.get(e.product_id) ?? 0) + 1);
  }

  const topIds = Array.from(counts.entries())
    .sort(([, a], [, b]) => b - a)
    .slice(0, limit)
    .map(([id]) => id);

  if (!topIds.length) return [];

  const { data: products } = await supabase
    .from("products")
    .select("id, name")
    .in("id", topIds);

  const nameMap = new Map((products ?? []).map((p) => [p.id, p.name as string]));

  return topIds.map((id) => ({
    product_id:   id,
    product_name: nameMap.get(id) ?? null,
    views:        counts.get(id)!,
  }));
}

// ── Sources ───────────────────────────────────────────────────────────────────

export type SourceRow = { utm_source: string | null; utm_medium: string | null; sessions: number };

export async function getTopSources(
  range: DateRange,
  restaurantId?: string | null,
  limit = 10,
): Promise<SourceRow[]> {
  const supabase = svc();

  let q = supabase
    .from("analytics_events")
    .select("utm_source, utm_medium, session_id")
    .eq("event_type", "catalog_view")
    .gte("created_at", toUtcFrom(range.from))
    .lte("created_at", toUtcTo(range.to));

  if (restaurantId) q = q.eq("restaurant_id", restaurantId);

  const { data } = await q;
  const events = data ?? [];

  type Key = string;
  const map = new Map<Key, { utm_source: string | null; utm_medium: string | null; sessions: Set<string> }>();

  for (const e of events) {
    const key = `${e.utm_source ?? ""}|${e.utm_medium ?? ""}`;
    if (!map.has(key)) {
      map.set(key, { utm_source: e.utm_source, utm_medium: e.utm_medium, sessions: new Set() });
    }
    if (e.session_id) map.get(key)!.sessions.add(e.session_id);
  }

  return Array.from(map.values())
    .sort((a, b) => b.sessions.size - a.sessions.size)
    .slice(0, limit)
    .map((r) => ({ utm_source: r.utm_source, utm_medium: r.utm_medium, sessions: r.sessions.size }));
}

// ── Admin: by restaurant ──────────────────────────────────────────────────────

export type RestaurantStatsRow = {
  restaurant_id:   string;
  restaurant_name: string | null;
  slug:            string | null;
  catalog_views:   number;
  wa_clicks:       number;
  sessions:        number;
};

export async function getStatsByRestaurant(
  range: DateRange,
  limit = 20,
): Promise<RestaurantStatsRow[]> {
  const supabase = svc();

  const { data: events } = await supabase
    .from("analytics_events")
    .select("restaurant_id, event_type, session_id")
    .not("restaurant_id", "is", null)
    .gte("created_at", toUtcFrom(range.from))
    .lte("created_at", toUtcTo(range.to))
    .in("event_type", ["catalog_view", "wa_click"]);

  const map = new Map<string, { catalog: number; wa: number; sessions: Set<string> }>();
  for (const e of events ?? []) {
    const rid = e.restaurant_id;
    if (!map.has(rid)) map.set(rid, { catalog: 0, wa: 0, sessions: new Set() });
    const row = map.get(rid)!;
    if (e.event_type === "catalog_view") row.catalog++;
    if (e.event_type === "wa_click")     row.wa++;
    if (e.session_id)                    row.sessions.add(e.session_id);
  }

  const topRids = Array.from(map.entries())
    .sort(([, a], [, b]) => b.catalog - a.catalog)
    .slice(0, limit)
    .map(([id]) => id);

  if (!topRids.length) return [];

  const { data: restaurants } = await supabase
    .from("restaurants")
    .select("id, name, slug")
    .in("id", topRids);

  const infoMap = new Map((restaurants ?? []).map((r) => [r.id, { name: r.name as string, slug: r.slug as string }]));

  return topRids.map((rid) => {
    const v = map.get(rid)!;
    const info = infoMap.get(rid);
    return {
      restaurant_id:   rid,
      restaurant_name: info?.name ?? null,
      slug:            info?.slug ?? null,
      catalog_views:   v.catalog,
      wa_clicks:       v.wa,
      sessions:        v.sessions.size,
    };
  });
}

// ── Comparison period ─────────────────────────────────────────────────────────

export function getPreviousRange(range: DateRange): DateRange {
  const from = new Date(range.from);
  const to   = new Date(range.to);
  const days = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
  const prevTo   = new Date(from.getTime() - 86_400_000);
  const prevFrom = new Date(prevTo.getTime() - (days - 1) * 86_400_000);
  return {
    from: prevFrom.toISOString().slice(0, 10),
    to:   prevTo.toISOString().slice(0, 10),
  };
}

// ── CSV export ────────────────────────────────────────────────────────────────

export async function exportEventsCsv(
  range: DateRange,
  restaurantId?: string | null,
): Promise<string> {
  const supabase = svc();

  let q = supabase
    .from("analytics_events")
    .select("event_type, restaurant_id, product_id, session_id, device_type, page_path, referrer_domain, utm_source, utm_medium, utm_campaign, created_at")
    .gte("created_at", toUtcFrom(range.from))
    .lte("created_at", toUtcTo(range.to))
    .order("created_at", { ascending: false })
    .limit(10_000);

  if (restaurantId) q = q.eq("restaurant_id", restaurantId);

  const { data } = await q;
  const rows = data ?? [];

  const header = "fecha,event_type,restaurant_id,product_id,session_id,device_type,page_path,referrer_domain,utm_source,utm_medium,utm_campaign\n";
  const body = rows
    .map((r) => [
      r.created_at,
      r.event_type,
      r.restaurant_id ?? "",
      r.product_id ?? "",
      r.session_id ?? "",
      r.device_type ?? "",
      r.page_path ?? "",
      r.referrer_domain ?? "",
      r.utm_source ?? "",
      r.utm_medium ?? "",
      r.utm_campaign ?? "",
    ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
    .join("\n");

  return header + body;
}
