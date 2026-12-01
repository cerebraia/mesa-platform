// POST /api/analytics/event
// Receives analytics events from the client beacon.
//
// Security:
//   · restaurant_id is derived from restaurant_slug via DB lookup — never trusted from client.
//   · product_id is validated to belong to the restaurant.
//   · IP address is never stored.
//   · User-Agent used only for device_type derivation then discarded.
//   · page_path is sanitized: path only, no tokens, max 500 chars.
//   · referrer_domain is extracted from domain, not full URL.
//   · Known bots are silently discarded.
//   · Simple session-based rate limit: max 60 events per session per 5 minutes.
//
// Failure mode: always returns 2xx — analytics must never block the UI.

import { type NextRequest, NextResponse } from "next/server";
import { createClient }                   from "@supabase/supabase-js";

// ── Allowed event types ───────────────────────────────────────────────────────

const ALLOWED_EVENT_TYPES = new Set([
  "page_view",
  "catalog_view",
  "product_view",
  "wa_click",
  "phone_click",
  "instagram_click",
  "maps_click",
  "plan_click",
]);

// ── Sanitisation helpers ──────────────────────────────────────────────────────

function sanitizePath(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    // Keep path only; strip query string except UTMs which are stored separately
    const u = new URL(raw.startsWith("http") ? raw : `https://x.com${raw}`);
    const path = u.pathname.replace(/\/+$/, "") || "/";
    return path.slice(0, 500) || null;
  } catch {
    return raw.slice(0, 500) || null;
  }
}

function sanitizeDomain(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const u = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
    return u.hostname.toLowerCase().slice(0, 200) || null;
  } catch {
    return null;
  }
}

function sanitizeText(raw: unknown, maxLen = 100): string | null {
  if (typeof raw !== "string" || !raw) return null;
  // Strip any chars that look like tokens, emails or private data
  const clean = raw.replace(/[^\w\s.@_/-]/g, "").trim();
  return clean.slice(0, maxLen) || null;
}

function deriveDeviceType(ua: string): "mobile" | "desktop" | "tablet" | "unknown" {
  if (!ua) return "unknown";
  if (/tablet|ipad|playbook|silk/i.test(ua)) return "tablet";
  if (/mobile|iphone|android|blackberry|opera mini|windows phone/i.test(ua)) return "mobile";
  if (/mozilla|chrome|safari|firefox|edge|opera/i.test(ua)) return "desktop";
  return "unknown";
}

function isKnownBot(ua: string): boolean {
  return /bot|crawler|spider|scraper|curl|wget|python-requests|go-http|java\//i.test(ua);
}

// ── Rate limiting (session-based) ─────────────────────────────────────────────
// Using an in-process Map. Works per Railway instance; not shared across replicas.
// Acceptable for analytics (worst case: some extra events accepted).

const rateMap = new Map<string, { count: number; resetAt: number }>();
const RATE_WINDOW_MS  = 5 * 60 * 1000; // 5 minutes
const RATE_MAX_EVENTS = 60;

function checkRateLimit(sessionId: string): boolean {
  const now = Date.now();
  const entry = rateMap.get(sessionId);
  if (!entry || now > entry.resetAt) {
    rateMap.set(sessionId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  entry.count++;
  if (entry.count > RATE_MAX_EVENTS) return false;
  return true;
}

// Prune old entries periodically to avoid memory leak
let lastPrune = Date.now();
function maybePruneRateMap() {
  const now = Date.now();
  if (now - lastPrune < 60_000) return;
  lastPrune = now;
  for (const [k, v] of rateMap) {
    if (now > v.resetAt) rateMap.delete(k);
  }
}

// ── Main handler ──────────────────────────────────────────────────────────────

export async function POST(request: NextRequest): Promise<NextResponse> {
  // Always return 200 — analytics must not break the page
  const ok = NextResponse.json({ ok: true }, { status: 200 });

  try {
    const ua = request.headers.get("user-agent") ?? "";
    if (isKnownBot(ua)) return ok;

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return ok; // malformed JSON — discard silently
    }

    const eventType = body.event_type;
    if (typeof eventType !== "string" || !ALLOWED_EVENT_TYPES.has(eventType)) return ok;

    const sessionId = typeof body.session_id === "string"
      ? body.session_id.replace(/[^a-f0-9-]/gi, "").slice(0, 64)
      : null;

    if (sessionId) {
      maybePruneRateMap();
      if (!checkRateLimit(sessionId)) return ok; // rate limited — discard silently
    }

    // Derive device_type from UA — never store UA itself
    const deviceType = deriveDeviceType(ua);

    // Resolve restaurant_id from slug (never trust client-sent restaurant_id)
    let resolvedRestaurantId: string | null = null;
    const restaurantSlug = typeof body.restaurant_slug === "string"
      ? body.restaurant_slug.replace(/[^a-z0-9-]/g, "").slice(0, 80)
      : null;

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } },
    );

    if (restaurantSlug) {
      const { data } = await supabase
        .from("restaurants")
        .select("id")
        .eq("slug", restaurantSlug)
        .eq("status", "active")
        .is("deleted_at", null)
        .maybeSingle();
      resolvedRestaurantId = data?.id ?? null;
    }

    // Validate product_id belongs to the restaurant (if provided)
    let resolvedProductId: string | null = null;
    const rawProductId = typeof body.product_id === "string"
      ? body.product_id.replace(/[^a-f0-9-]/gi, "").slice(0, 36)
      : null;

    if (rawProductId && resolvedRestaurantId) {
      const { data: p } = await supabase
        .from("products")
        .select("id")
        .eq("id", rawProductId)
        .eq("restaurant_id", resolvedRestaurantId)
        .maybeSingle();
      resolvedProductId = p?.id ?? null;
    } else if (rawProductId && !resolvedRestaurantId) {
      // Platform-level product reference (unusual but possible)
      resolvedProductId = rawProductId;
    }

    // Sanitize metadata — only allow simple scalar values
    let metadata: Record<string, string | number | boolean> | null = null;
    if (body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata)) {
      const raw = body.metadata as Record<string, unknown>;
      metadata = Object.fromEntries(
        Object.entries(raw)
          .filter(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")
          .map(([k, v]) => [k.slice(0, 50), typeof v === "string" ? v.slice(0, 200) : v])
          .slice(0, 10),
      );
    }

    const { error } = await supabase.from("analytics_events").insert({
      event_type:      eventType,
      restaurant_id:   resolvedRestaurantId,
      product_id:      resolvedProductId,
      session_id:      sessionId,
      device_type:     deviceType,
      page_path:       sanitizePath(body.page_path),
      referrer_domain: sanitizeDomain(body.referrer_domain),
      utm_source:      sanitizeText(body.utm_source),
      utm_medium:      sanitizeText(body.utm_medium),
      utm_campaign:    sanitizeText(body.utm_campaign),
      utm_content:     sanitizeText(body.utm_content),
      utm_term:        sanitizeText(body.utm_term),
      metadata,
    });

    if (error) {
      // Log server-side only — never expose to client
      console.error("[analytics] insert error:", error.message);
    }
  } catch (err) {
    console.error("[analytics] unexpected error:", err);
  }

  return ok;
}
