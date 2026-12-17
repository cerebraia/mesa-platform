// /admin/catalogo-nuevo — Creador de catálogos, Fase 1
// Auth: verificado en el layout del /admin (platform_admin).
// Este server component carga los datos necesarios y renderiza el wizard client.

import { createServerClient } from "@/lib/supabase/server";
import { createServerClient as createSsrClient } from "@supabase/ssr";
import { redirect } from "next/navigation";
import { CatalogCreatorWizard } from "./wizard";

function svc() {
  return createSsrClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { cookies: { getAll: () => [], setAll: () => {} } },
  );
}

export const dynamic = "force-dynamic";

export default async function CatalogoNuevoPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  // Double-check admin (layout already guards, but defence in depth).
  const supabase = await createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: adminRow } = await supabase
    .from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (!adminRow) redirect("/admin");

  const sp = await searchParams;
  const sessionId = sp.session ?? null;

  const db = svc();

  // Load active plans for step-1 selector.
  const { data: plans } = await db
    .from("plans")
    .select("id, name, price_cents, currency, max_products, max_members, is_active, is_test, plan_code")
    .eq("is_active", true)
    .order("price_cents");

  // Load session if resuming.
  let session = null;
  if (sessionId) {
    const { data } = await db
      .from("catalog_sessions")
      .select("*")
      .eq("id", sessionId)
      .eq("created_by", user.id)
      .maybeSingle();
    session = data;
  }

  // Load recent draft sessions for the resume panel.
  const { data: recentSessions } = await db
    .from("catalog_sessions")
    .select("id, shop_name, slug_candidate, status, updated_at, images")
    .eq("created_by", user.id)
    .not("status", "in", '("published","archived")')
    .order("updated_at", { ascending: false })
    .limit(10);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;

  return (
    <CatalogCreatorWizard
      plans={plans ?? []}
      initialSession={session}
      recentSessions={recentSessions ?? []}
      supabaseUrl={supabaseUrl}
    />
  );
}
