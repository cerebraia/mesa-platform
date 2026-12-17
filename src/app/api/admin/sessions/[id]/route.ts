// /api/admin/sessions/[id]
// GET   — fetch one session (admin who created it)
// PATCH — update fields (partial)
// DELETE — archive session

import { type NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@/lib/supabase/server";
import { createServerClient as createSsrClient } from "@supabase/ssr";
import { sanitizeSessionFields } from "@/lib/catalog-session-utils";

function svc() {
  return createSsrClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { cookies: { getAll: () => [], setAll: () => {} } },
  );
}

async function requireAdminOwner(sessionId: string) {
  const supabase = await createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { user: null, session: null };
  const { data: adminRow } = await supabase
    .from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (!adminRow) return { user: null, session: null };

  const db = svc();
  const { data: session } = await db
    .from("catalog_sessions")
    .select("*")
    .eq("id", sessionId)
    .eq("created_by", user.id)   // isolation: only own sessions
    .maybeSingle();

  return { user, session };
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await params;
  const { session } = await requireAdminOwner(id);
  if (!session) return NextResponse.json({ error: "No encontrado o sin acceso." }, { status: 404 });
  return NextResponse.json({ session });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await params;
  const { user, session } = await requireAdminOwner(id);
  if (!user || !session) return NextResponse.json({ error: "No encontrado o sin acceso." }, { status: 404 });

  if (session.status === "published" || session.status === "archived") {
    return NextResponse.json({ error: "No se puede modificar una sesión publicada o archivada." }, { status: 409 });
  }

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: "Cuerpo inválido." }, { status: 400 });
  }

  const db = svc();
  const { data, error } = await db
    .from("catalog_sessions")
    .update(sanitizeSessionFields(body))
    .eq("id", id)
    .eq("created_by", user.id)
    .select("id, status, updated_at, images")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ session: data });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await params;
  const { user, session } = await requireAdminOwner(id);
  if (!user || !session) return NextResponse.json({ error: "No encontrado o sin acceso." }, { status: 404 });

  const db = svc();
  const { error } = await db
    .from("catalog_sessions")
    .update({ status: "archived" })
    .eq("id", id)
    .eq("created_by", user.id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
