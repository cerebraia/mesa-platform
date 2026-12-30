import { redirect } from "next/navigation";
import { createServerClient } from "@/lib/supabase/server";
import { getActiveMembership } from "@/lib/panel-context";
import { PageHeader } from "@/components/panel/page-header";
import { ImportClient } from "./import-client";
import Link from "next/link";

export default async function ImportarPage() {
  const supabase = await createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { active } = await getActiveMembership();
  if (!active) redirect("/panel");
  if (active.role !== "owner") redirect("/panel/menu");

  const restaurantId = active.restaurantId;

  // Load recent batches for history
  const { data: batches } = await supabase
    .from("catalog_import_batches")
    .select("id, filename, mode, status, summary, applied_at, created_at")
    .eq("restaurant_id", restaurantId)
    .order("created_at", { ascending: false })
    .limit(10);

  return (
    <>
      <PageHeader
        title="Importar lista de productos"
        description="Sube tu Excel semanal para actualizar precios, agregar artículos o marcar los agotados."
        actions={
          <Link href="/panel/menu" className="panel-quick-action">
            ← Volver al catálogo
          </Link>
        }
      />
      <div className="panel-content">
        <ImportClient batches={batches ?? []} />
      </div>
    </>
  );
}
