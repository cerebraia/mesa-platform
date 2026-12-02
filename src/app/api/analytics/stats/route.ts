// GET /api/analytics/stats
// Protected: requires authenticated admin or restaurant owner.
// Admin: sees all data (optional restaurant_id filter).
// Owner: sees only their restaurant's data (restaurant_id enforced server-side).
// ?export=1: returns CSV instead of JSON.

import { type NextRequest, NextResponse } from "next/server";
import { createServerClient }             from "@/lib/supabase/server";
import {
  getAnalyticsSummary,
  getTimeSeries,
  getTopProducts,
  getTopSources,
  getStatsByRestaurant,
  getPreviousRange,
  exportEventsCsv,
  type DateRange,
} from "@/lib/analytics-server";

function today(): string {
  const d = new Date();
  d.setUTCHours(d.getUTCHours() - 4);
  return d.toISOString().slice(0, 10);
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  // Auth check
  const supabase = await createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Role check: platform_admins table is the authoritative source (user_profiles has no role column).
  const { data: adminRow } = await supabase
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();

  const isAdmin = !!adminRow;

  // Parse params
  const sp = request.nextUrl.searchParams;
  const tod = today();
  const from = sp.get("from") ?? tod;
  const to   = sp.get("to")   ?? tod;
  const isExport = sp.get("export") === "1";

  // Validate date format
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return NextResponse.json({ error: "Invalid date format" }, { status: 400 });
  }

  const range: DateRange = { from, to };

  // Restaurant filter — admins can filter by any restaurant_id;
  // owners are restricted to their own restaurant.
  let restaurantId: string | null = null;

  if (isAdmin) {
    restaurantId = sp.get("restaurant_id") ?? null;
  } else {
    // Find the owner's restaurant (use the panel_restaurant_id cookie or first active membership)
    const { data: memberships } = await supabase
      .from("restaurant_members")
      .select("restaurant_id")
      .eq("user_id", user.id)
      .eq("role", "owner")
      .limit(1);
    restaurantId = memberships?.[0]?.restaurant_id ?? null;
    if (!restaurantId) {
      return NextResponse.json({ error: "No restaurant found" }, { status: 403 });
    }
  }

  // CSV export
  if (isExport) {
    const csv = await exportEventsCsv(range, restaurantId);
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="analytics_${from}_${to}.csv"`,
      },
    });
  }

  // Parallel data fetch
  const prevRange = getPreviousRange(range);

  const [summary, prevSummary, timeSeries, topSources] = await Promise.all([
    getAnalyticsSummary(range, restaurantId),
    getAnalyticsSummary(prevRange, restaurantId),
    getTimeSeries(range, restaurantId),
    getTopSources(range, restaurantId),
  ]);

  const byRestaurant = isAdmin && !restaurantId
    ? await getStatsByRestaurant(range)
    : [];

  const topProducts = restaurantId
    ? await getTopProducts(range, restaurantId)
    : [];

  return NextResponse.json({
    summary,
    prev_summary:  prevSummary,
    time_series:   timeSeries,
    by_restaurant: byRestaurant,
    top_products:  topProducts,
    top_sources:   topSources,
    range,
    prev_range:    prevRange,
  }, {
    headers: { "Cache-Control": "no-store" },
  });
}
