"use client";

// Plan CTA link with analytics tracking.
// Tracks plan_click and wa_click on each plan button.

import type { PlanCode } from "@/lib/plan-catalog";

export function PlanCtaLink({
  href,
  planCode,
  featured,
  isPro,
}: {
  href:     string;
  planCode: PlanCode;
  featured: boolean;
  isPro:    boolean;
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
      {isPro ? "Consultar plan Negocio" : "Consultar por WhatsApp"}
    </a>
  );
}
