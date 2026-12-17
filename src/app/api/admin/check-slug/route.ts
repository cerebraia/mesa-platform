// /api/admin/check-slug?slug=<value>
// Returns { available: boolean, reason?: string }
// Requires platform_admin auth.

import { type NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@/lib/supabase/server";
import { createServerClient as createSsrClient } from "@supabase/ssr";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

function svc() {
  return createSsrClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { cookies: { getAll: () => [], setAll: () => {} } },
  );
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const supabase = await createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });

  const { data: adminRow } = await supabase
    .from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (!adminRow) return NextResponse.json({ error: "Acceso denegado." }, { status: 403 });

  const slug = req.nextUrl.searchParams.get("slug")?.toLowerCase().trim() ?? "";

  if (!slug) return NextResponse.json({ available: false, reason: "Slug vacío." });
  if (!SLUG_RE.test(slug)) {
    return NextResponse.json({
      available: false,
      reason: "Solo minúsculas, dígitos y guiones. Mínimo 3 y máximo 63 caracteres.",
    });
  }

  // Reserved slugs that must not be used as store identifiers.
  const RESERVED = ["admin", "panel", "login", "api", "app", "www", "mail", "r", "preview"];
  if (RESERVED.includes(slug)) {
    return NextResponse.json({ available: false, reason: "Este slug está reservado." });
  }

  const db = svc();
  const { data: existing } = await db
    .from("restaurants")
    .select("id, status")
    .eq("slug", slug)
    .is("deleted_at", null)
    .maybeSingle();

  if (existing) {
    const reason = existing.status === "onboarding"
      ? "Slug en uso por una tienda en configuración."
      : "Este slug ya está en uso.";
    return NextResponse.json({ available: false, reason });
  }

  return NextResponse.json({ available: true });
}
