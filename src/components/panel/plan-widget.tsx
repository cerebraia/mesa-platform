import { createServerClient } from "@/lib/supabase/server";
import { getPlanByCode, isPlanLegacy, PLAN_CATALOG } from "@/lib/plan-catalog";
import Link from "next/link";
import type { PlanCode } from "@/lib/plan-catalog";
import { mesaWaHref } from "@/lib/contact";

type PlanUsage = {
  product_count:                  number;
  member_count:                   number;
  plan_code:                      PlanCode | null;
  plan_name:                      string | null;
  max_products:                   number | null;
  max_members:                    number | null;
  price_cents:                    number | null;
  currency:                       string | null;
  subscription_status:            string | null;
  subscription_ends_at:           string | null;
  subscription_next_billing_at:   string | null;
};

function UsageBar({
  used,
  max,
  label,
  primaryColor,
}: {
  used: number;
  max: number;
  label: string;
  primaryColor: string;
}) {
  const pct    = max > 0 ? Math.min((used / max) * 100, 100) : 0;
  const isHigh = pct >= 90;
  const barColor = isHigh ? "#e63b3b" : primaryColor;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
        <span style={{ fontSize: 13, color: "#202337", fontWeight: 500 }}>{label}</span>
        <span style={{ fontSize: 12, color: isHigh ? "#c62828" : "#667085", fontWeight: isHigh ? 600 : 400 }}>
          {used} de {max}
        </span>
      </div>
      <div style={{ height: 6, background: "#F6F7FB", borderRadius: 3, overflow: "hidden", border: "1px solid #E5E7EB" }}>
        <div
          style={{ height: "100%", width: `${pct}%`, background: barColor, borderRadius: 3, transition: "width .3s" }}
          role="progressbar"
          aria-valuenow={used}
          aria-valuemin={0}
          aria-valuemax={max}
          aria-label={label}
        />
      </div>
      {isHigh && (
        <p style={{ fontSize: 11, color: "#c62828", marginTop: 4 }}>
          Cerca del límite — considera cambiar de plan.
        </p>
      )}
    </div>
  );
}

// Plans that are the "ceiling" — no upgrade suggestion shown.
const MAX_TIER_CODES = new Set([
  "wac-distribuidor-2027",
  "wac-personalizado-2027",
  "wac-negocio",
  "premium",
  "acompanado",
  "baruj-personalizado",
  "baruj-full-50",
]);

export async function PlanWidget({ restaurantId }: { restaurantId: string }) {
  const supabase = await createServerClient();

  const { data: raw, error } = await supabase.rpc("get_plan_usage", {
    p_restaurant_id: restaurantId,
  });

  if (error) {
    return (
      <div className="dashboard-card">
        <h2 style={{ fontSize: 15, fontWeight: 600, color: "#202337", marginBottom: 12 }}>Plan activo</h2>
        <p style={{ fontSize: 13, color: "#667085" }}>
          La información del plan no está disponible. Verifica que la migración 023 ha sido aplicada.
        </p>
      </div>
    );
  }

  const usage = raw as PlanUsage;
  const planDef = getPlanByCode(usage.plan_code);
  const isLegacyPlan = isPlanLegacy(usage.plan_code);
  // Custom plan: has a plan code in DB but no TypeScript definition (e.g. baruj-personalizado)
  const isCustomPlan = !!usage.plan_code && !planDef;
  const primaryColor = "#703BE6";

  // Price display: prefer TypeScript catalog, fall back to DB value for custom/unknown plans
  const displayPriceCents = planDef?.price_cents ?? usage.price_cents;
  const displayPriceLabel = planDef?.price_label;
  const priceStr = displayPriceLabel
    ? displayPriceLabel
    : displayPriceCents != null
      ? `US$${(displayPriceCents / 100).toFixed(0)}`
      : null;

  // Billing / expiry label — prefer next_billing_at over ends_at
  let billingLabel: string | null = null;
  let billingExpired = false;
  if (usage.subscription_next_billing_at) {
    const d = new Date(usage.subscription_next_billing_at);
    billingExpired = d < new Date();
    billingLabel = billingExpired
      ? `Cobro vencido el ${d.toLocaleDateString("es-VE")}`
      : `Próximo cobro: ${d.toLocaleDateString("es-VE")}`;
  } else if (usage.subscription_ends_at) {
    const d = new Date(usage.subscription_ends_at);
    billingExpired = d < new Date();
    billingLabel = billingExpired
      ? `Venció el ${d.toLocaleDateString("es-VE")}`
      : `Vigente hasta ${d.toLocaleDateString("es-VE")}`;
  }

  return (
    <div className="dashboard-card" style={{ display: "flex", flexDirection: "column", gap: 20 }}>

      {/* Header */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h2 style={{ fontSize: 15, fontWeight: 600, color: "#202337", marginBottom: 2 }}>
            {usage.plan_name ?? "Sin plan activo"}
          </h2>
          {priceStr && (
            <p style={{ fontSize: 13, color: "#667085" }}>
              {priceStr}
              {planDef?.periodicity_note ? ` · ${planDef.periodicity_note}` : ""}
            </p>
          )}
          {!usage.plan_code && (
            <p style={{ fontSize: 13, color: "#667085" }}>Modo onboarding — sin límites de cupo</p>
          )}
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
          {usage.subscription_status && (
            <span className={`order-status-badge ${usage.subscription_status === "active" ? "badge-ready" : "badge-rejected"}`}>
              {usage.subscription_status === "active" ? "Activo" : usage.subscription_status}
            </span>
          )}
          {billingLabel && (
            <span style={{ fontSize: 11, color: billingExpired ? "#c62828" : "#667085" }}>
              {billingLabel}
            </span>
          )}
        </div>
      </div>

      {/* Legacy / custom plan notice */}
      {(isLegacyPlan || isCustomPlan) && (
        <p style={{
          fontSize: 12, color: "#667085", background: "#F9F7FE",
          border: "1px solid #E8E1F8", borderRadius: 8, padding: "8px 12px", margin: 0,
        }}>
          Conservas las condiciones de tu plan actual.
        </p>
      )}

      {/* Usage bars — only when limits exist */}
      {usage.max_products != null && (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <UsageBar
            used={usage.product_count}
            max={usage.max_products}
            label="Productos"
            primaryColor={primaryColor}
          />
          {usage.max_members != null && (
            <UsageBar
              used={usage.member_count}
              max={usage.max_members}
              label="Usuarios activos"
              primaryColor={primaryColor}
            />
          )}
        </div>
      )}

      {/* No plan — just show raw counts */}
      {usage.max_products == null && !usage.plan_code && (
        <div style={{ display: "flex", gap: 16 }}>
          <div>
            <div style={{ fontSize: 22, fontWeight: 700, color: "#202337" }}>{usage.product_count}</div>
            <div style={{ fontSize: 11, color: "#667085" }}>Productos</div>
          </div>
          <div>
            <div style={{ fontSize: 22, fontWeight: 700, color: "#202337" }}>{usage.member_count}</div>
            <div style={{ fontSize: 11, color: "#667085" }}>Usuarios activos</div>
          </div>
        </div>
      )}

      {/* Plan features and limits — only for known plans in catalog */}
      {planDef && (
        <div style={{ borderTop: "1px solid #E5E7EB", paddingTop: 16, display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            {[
              { label: "Productos activos", value: planDef.max_products },
              { label: "Fotos por producto", value: planDef.max_images_per_product },
              { label: "Accesos al panel", value: planDef.max_members },
            ].map(({ label, value }) => (
              <div key={label} style={{ background: "var(--soft)", borderRadius: 8, padding: "8px 12px", flex: "1 1 auto", minWidth: 100 }}>
                <div style={{ fontSize: 18, fontWeight: 700, color: "#202337" }}>{value}</div>
                <div style={{ fontSize: 11, color: "#667085" }}>{label}</div>
              </div>
            ))}
          </div>
          {planDef.features.length > 0 && (
            <>
              <p style={{ fontSize: 11, fontWeight: 600, color: "#667085", textTransform: "uppercase", letterSpacing: ".5px", margin: 0 }}>
                Incluido
              </p>
              <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                {planDef.features.map((f) => (
                  <li key={f} style={{ fontSize: 12, color: "#202337", display: "flex", alignItems: "flex-start", gap: 7 }}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#703BE6"
                      strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                      style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    {f}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {/* Change plan / expansion */}
      <div style={{ borderTop: "1px solid #E5E7EB", paddingTop: 16 }}>
        {(MAX_TIER_CODES.has(usage.plan_code ?? "") || usage.plan_code === null) ? (
          <>
            <p style={{ fontSize: 13, fontWeight: 600, color: "#202337", marginBottom: 4 }}>
              {usage.plan_code ? "¿Necesitas ampliar tu catálogo?" : "¿Listo para publicar?"}
            </p>
            <p style={{ fontSize: 12, color: "#667085", marginBottom: 10 }}>
              {usage.plan_code
                ? "Si necesitas más capacidad, escríbenos para consultar una solución personalizada."
                : "Escríbenos para contratar un plan."}
            </p>
            <a
              href={mesaWaHref("Hola, soy cliente de Wacatalog y necesito consultar una ampliación de capacidad para mi catálogo.")}
              target="_blank"
              rel="noopener noreferrer"
              style={{ fontSize: 13, color: "#703BE6", fontWeight: 600, textDecoration: "none" }}
            >
              Consultar →
            </a>
          </>
        ) : (
          <>
            <p style={{ fontSize: 13, fontWeight: 600, color: "#202337", marginBottom: 4 }}>
              ¿Necesitas más capacidad?
            </p>
            {usage.plan_code && (() => {
              // For legacy/custom plans: don't suggest specific new plans — just invite contact
              if (isLegacyPlan || isCustomPlan) {
                return (
                  <p style={{ fontSize: 12, color: "#667085" }}>
                    Escríbenos para consultar tus opciones.
                  </p>
                );
              }
              // For current active plans: show next plan in catalog
              const idx     = PLAN_CATALOG.findIndex((p) => p.code === usage.plan_code);
              const nextPlan = idx >= 0 && idx < PLAN_CATALOG.length - 1 ? PLAN_CATALOG[idx + 1] : null;
              return nextPlan && !nextPlan.is_personalizado ? (
                <>
                  <p style={{ fontSize: 12, color: "#667085", marginBottom: 10 }}>
                    El plan <strong>{nextPlan.name}</strong> te permite hasta{" "}
                    <strong>{nextPlan.max_products} productos</strong> por{" "}
                    US${(nextPlan.price_cents / 100).toFixed(0)}/mes.
                  </p>
                  <a
                    href={mesaWaHref(nextPlan.wa_message)}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontSize: 13, color: "#703BE6", fontWeight: 600, textDecoration: "none" }}
                  >
                    Solicitar {nextPlan.name} →
                  </a>
                </>
              ) : (
                <p style={{ fontSize: 12, color: "#667085" }}>
                  Escríbenos para consultar un cambio de plan.
                </p>
              );
            })()}
          </>
        )}
      </div>
    </div>
  );
}
