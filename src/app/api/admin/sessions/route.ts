// /api/admin/sessions
// GET  — list sessions for the current admin
// POST — create a new draft session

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

async function requireAdmin() {
  const supabase = await createServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase
    .from("platform_admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (!data) return null;
  return user;
}

export async function GET(): Promise<NextResponse> {
  const user = await requireAdmin();
  if (!user) return NextResponse.json({ error: "No autorizado." }, { status: 401 });

  const db = svc();
  const { data, error } = await db
    .from("catalog_sessions")
    .select("id, shop_name, slug_candidate, status, created_at, updated_at, images")
    .eq("created_by", user.id)
    .not("status", "in", '("published","archived")')
    .order("updated_at", { ascending: false })
    .limit(50);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ sessions: data });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const user = await requireAdmin();
  if (!user) return NextResponse.json({ error: "No autorizado." }, { status: 401 });

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* empty body is ok */ }

  const db = svc();
  const { data, error } = await db
    .from("catalog_sessions")
    .insert({ created_by: user.id, status: "draft", ...sanitizeSessionFields(body) })
    .select("id, status, created_at")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ session: data }, { status: 201 });
}

