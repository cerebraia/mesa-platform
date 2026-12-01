"use client";

// Analytics beacon — fires a page_view event once on mount.
// Used by Server Components that need client-side tracking.
// Non-blocking: never throws, never affects rendering.

import { useEffect } from "react";

export function AnalyticsBeacon({
  eventType = "page_view",
  restaurantSlug,
}: {
  eventType?: string;
  restaurantSlug?: string;
}) {
  useEffect(() => {
    import("@/lib/analytics-client")
      .then(({ trackPlatformPageView, trackCatalogView }) => {
        if (restaurantSlug) {
          trackCatalogView(restaurantSlug);
        } else if (eventType === "page_view") {
          trackPlatformPageView();
        }
      })
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
