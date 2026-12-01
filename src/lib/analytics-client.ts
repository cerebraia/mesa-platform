// Browser-only analytics client.
// Fire-and-forget: never throws, never blocks the UI, never affects navigation.
// All functions are no-ops during SSR.
//
// Session ID: random UUID stored in sessionStorage.
//   · Clears when the tab or browser is closed → new session on next visit.
//   · Cannot track users across sessions, tabs, or devices.
//   · Methodology: distinct session_ids ≈ estimated unique visitors per period.
//
// UTM attribution: stored in sessionStorage on first pageview.
//   Values are preserved and attached to all subsequent events in the same session.

const API_ENDPOINT = "/api/analytics/event";

// ── Session ID ────────────────────────────────────────────────────────────────

const SESSION_KEY = "wca_sid";

function getSessionId(): string | null {
  if (typeof sessionStorage === "undefined") return null;
  try {
    let sid = sessionStorage.getItem(SESSION_KEY);
    if (!sid) {
      sid = crypto.randomUUID();
      sessionStorage.setItem(SESSION_KEY, sid);
    }
    return sid;
  } catch {
    return null;
  }
}

// ── UTM attribution ───────────────────────────────────────────────────────────

const UTM_KEY = "wca_utm";

type UtmData = {
  utm_source?:   string;
  utm_medium?:   string;
  utm_campaign?: string;
  utm_content?:  string;
  utm_term?:     string;
};

function getOrStoreUtms(): UtmData {
  if (typeof sessionStorage === "undefined") return {};
  try {
    const stored = sessionStorage.getItem(UTM_KEY);
    if (stored) return JSON.parse(stored) as UtmData;

    const params = new URLSearchParams(window.location.search);
    const utms: UtmData = {};
    const keys: (keyof UtmData)[] = ["utm_source","utm_medium","utm_campaign","utm_content","utm_term"];
    for (const k of keys) {
      const v = params.get(k)?.trim().slice(0, 100);
      if (v) utms[k] = v;
    }
    if (Object.keys(utms).length > 0) {
      sessionStorage.setItem(UTM_KEY, JSON.stringify(utms));
    }
    return utms;
  } catch {
    return {};
  }
}

// ── Referrer ──────────────────────────────────────────────────────────────────

function getReferrerDomain(): string | null {
  if (typeof document === "undefined") return null;
  try {
    if (!document.referrer) return null;
    return new URL(document.referrer).hostname || null;
  } catch {
    return null;
  }
}

// ── Page path ─────────────────────────────────────────────────────────────────

function getCurrentPath(): string {
  if (typeof window === "undefined") return "";
  return window.location.pathname.slice(0, 500);
}

// ── Core send ─────────────────────────────────────────────────────────────────

type EventPayload = {
  event_type:      string;
  restaurant_slug?: string;
  product_id?:     string;
  page_path?:      string;
  referrer_domain?: string;
  metadata?:       Record<string, string | number | boolean>;
};

function send(payload: EventPayload): void {
  if (typeof fetch === "undefined") return;
  const sid = getSessionId();
  const utms = getOrStoreUtms();
  const body = JSON.stringify({
    ...payload,
    session_id:      sid,
    page_path:       payload.page_path ?? getCurrentPath(),
    referrer_domain: payload.referrer_domain ?? getReferrerDomain(),
    ...utms,
  });

  fetch(API_ENDPOINT, {
    method:    "POST",
    headers:   { "Content-Type": "application/json" },
    body,
    keepalive: true,  // survives page unload
  }).catch(() => {});  // never throws
}

// ── Deduplication guard ───────────────────────────────────────────────────────
// Prevents duplicate events from React Strict Mode double-effect or hydration.

const firedEvents = new Set<string>();

function sendOnce(key: string, payload: EventPayload): void {
  if (firedEvents.has(key)) return;
  firedEvents.add(key);
  send(payload);
}

// ── Public API ────────────────────────────────────────────────────────────────

/** Landing page view. No restaurant context. */
export function trackPlatformPageView(): void {
  sendOnce("platform_page_view", { event_type: "page_view" });
}

/** Catalog open — fires once per catalog mount. */
export function trackCatalogView(restaurantSlug: string): void {
  sendOnce(`catalog_view:${restaurantSlug}`, {
    event_type:      "catalog_view",
    restaurant_slug: restaurantSlug,
  });
}

/** Product modal / product page open. */
export function trackProductView(restaurantSlug: string, productId: string): void {
  // Product views are NOT deduplicated per session — a user can view the same
  // product multiple times. Use a time-based cooldown instead.
  const key = `product_view:${restaurantSlug}:${productId}:${Math.floor(Date.now() / 30_000)}`;
  sendOnce(key, {
    event_type:      "product_view",
    restaurant_slug: restaurantSlug,
    product_id:      productId,
  });
}

/** WhatsApp button click. target distinguishes platform vs business. */
export function trackWaClick(opts: {
  restaurantSlug?: string;
  productId?:      string;
  target:          "platform" | "business" | "product" | "footer";
}): void {
  send({
    event_type:      "wa_click",
    restaurant_slug: opts.restaurantSlug,
    product_id:      opts.productId,
    metadata:        { target: opts.target },
  });
}

/** Phone link click. */
export function trackPhoneClick(restaurantSlug: string): void {
  send({ event_type: "phone_click", restaurant_slug: restaurantSlug });
}

/** Instagram link click. */
export function trackInstagramClick(restaurantSlug?: string): void {
  send({ event_type: "instagram_click", restaurant_slug: restaurantSlug });
}

/** Google Maps link click. */
export function trackMapsClick(restaurantSlug?: string): void {
  send({ event_type: "maps_click", restaurant_slug: restaurantSlug });
}

/** Plan CTA click on one-page. */
export function trackPlanClick(planCode: string): void {
  send({ event_type: "plan_click", metadata: { plan_code: planCode } });
}
