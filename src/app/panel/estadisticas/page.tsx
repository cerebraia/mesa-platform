// /panel/estadisticas — Owner analytics page (filtered to their restaurant)
// PanelShell is provided by the panel layout.tsx — no need to wrap here.

import { redirect } from "next/navigation";
import { getActiveMembership }  from "@/lib/panel-context";
import { PageHeader }           from "@/components/panel/page-header";
import { OwnerStatsClient }     from "./owner-stats-client";

export const dynamic = "force-dynamic";

export default async function PanelEstadisticasPage() {
  const { active } = await getActiveMembership();
  if (!active) redirect("/seleccionar-negocio");

  return (
    <>
      <PageHeader
        title="Estadísticas"
        description="Tráfico y acciones de contacto de tu catálogo."
      />
      <div style={{ padding: "0 24px 64px" }}>
        <OwnerStatsClient restaurantId={active.restaurantId} />
      </div>
    </>
  );
}
