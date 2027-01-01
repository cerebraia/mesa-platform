"use client";

// Plan CTA link with analytics tracking.

import type { PlanCode } from "@/lib/plan-catalog";

export function PlanCtaLink({
  href,
  planCode,
  featured,
  ctaLabel,
}: {
  href:      string;
  planCode:  PlanCode;
  featured:  boolean;
  ctaLabel?: string;
}) {
  function handleClick() {
    import("@/lib/analytics-client")
      .then(({ trackPlanClick, trackWaClick }) => {
        trackPlanClick(planCode);
        trackWaClick({ target: "platform" });
      })
      .catch(() => {});
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`lp-plan-cta${featured ? " lp-plan-cta--featured" : ""}`}
      onClick={handleClick}
    >
      {ctaLabel ?? "Consultar por WhatsApp"}
    </a>
  );
}
