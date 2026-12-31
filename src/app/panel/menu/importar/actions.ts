"use server";

import { revalidatePath } from "next/cache";
import { createServerClient } from "@/lib/supabase/server";
import { getActiveMembershipForAction } from "@/lib/panel-context";
import { parseXlsx, computePreview, type ParseResult, type ImportPreview, type ProductSnapshot } from "@/lib/catalog-import";

// ── parseAndPreview ───────────────────────────────────────────────────────────
// Receives a FormData with an XLSX file and mode, returns a preview of changes.
// No DB writes — purely for display before the user confirms.

export type PlanLimitInfo = {
  maxProducts: number | null;   // null = sin límite (onboarding libre)
  currentCount: number;
  newCreates: number;           // altas reales del lote (sin contar actualizaciones)
  projectedTotal: number;
  slotsAvailable: number | null;
  wouldExceed: boolean;
  missingSlots: number;         // cuántos cupos faltan si excede
};

export type PreviewState = {
  preview: ImportPreview | null;
  error: string | null;
  batchId: string | null;
  planLimit: PlanLimitInfo | null;
};

export async function parseAndPreview(
  _prev: PreviewState,
  formData: FormData,
): Promise<PreviewState> {
  let restaurantId: string;
  try {
    ({ restaurantId } = await getActiveMembershipForAction({ requiredRole: "owner" }));
  } catch (e) {
    return { preview: null, error: (e as Error).message, batchId: null, planLimit: null };
  }

  const file = formData.get("file") as File | null;
  const mode = (formData.get("mode") as string) === "complete" ? "complete" : "partial";

  if (!file || file.size === 0) {
    return { preview: null, error: "Selecciona un archivo Excel (.xlsx).", batchId: null, planLimit: null };
  }
  if (!file.name.match(/\.(xlsx|xls)$/i)) {
    return { preview: null, error: "Solo se aceptan archivos Excel (.xlsx o .xls).", batchId: null, planLimit: null };
  }
  if (file.size > 10 * 1024 * 1024) {
    return { preview: null, error: "El archivo supera los 10 MB.", batchId: null, planLimit: null };
  }

  // Parse the file
  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  let parsed: ParseResult;
  try {
    parsed = await parseXlsx(buffer);
  } catch (e) {
    return { preview: null, error: `No se pudo leer el archivo: ${(e as Error).message}`, batchId: null, planLimit: null };
  }

  if (parsed.rows.length === 0) {
    const errMsg = parsed.errors[0]?.message ?? "El archivo no contiene filas procesables.";
    return { preview: null, error: errMsg, batchId: null, planLimit: null };
  }

  // Load existing products for this restaurant (sku + prices for comparison)
  const supabase = await createServerClient();
  const { data: existing, error: dbErr } = await supabase
    .from("products")
    .select("id, sku, name, base_price_cents, alt_price_cents, alt_price_currency, price_original, alt_price_original, is_published, is_available, category_id")
    .eq("restaurant_id", restaurantId)
    .is("deleted_at", null);

  if (dbErr) {
    return { preview: null, error: `Error al leer el catálogo: ${dbErr.message}`, batchId: null, planLimit: null };
  }

  const existingSnaps = (existing ?? []) as ProductSnapshot[];
  const preview = computePreview(parsed, existingSnaps, mode);

  // Guard: a complete import with an empty/invalid file must NOT proceed
  if (mode === "complete" && parsed.rows.length === 0) {
    return { preview: null, error: "Un archivo vacío o ilegible no puede usarse en modo lista completa. No se aplicó ninguna baja.", batchId: null, planLimit: null };
  }

  // Query plan limit for this restaurant
  const { data: planRow } = await supabase
    .from("subscriptions")
    .select("plans(max_products)")
    .eq("restaurant_id", restaurantId)
    .eq("status", "active")
    .order("starts_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const maxProducts = (planRow?.plans as { max_products?: number | null } | null)?.max_products ?? null;
  const currentCount = existingSnaps.length;
  const newCreates = preview.toCreate.length;
  const projectedTotal = currentCount + newCreates;
  const slotsAvailable = maxProducts !== null ? Math.max(0, maxProducts - currentCount) : null;
  const wouldExceed = maxProducts !== null && projectedTotal > maxProducts;
  const missingSlots = wouldExceed ? projectedTotal - maxProducts! : 0;
  const planLimit: PlanLimitInfo = { maxProducts, currentCount, newCreates, projectedTotal, slotsAvailable, wouldExceed, missingSlots };

  // Create a batch record in 'previewing' state
  const { data: batch, error: batchErr } = await supabase.from("catalog_import_batches").insert({
    restaurant_id: restaurantId,
    filename: file.name,
    mode,
    status: "preview_ready",
    summary: {
      toCreate: preview.toCreate.length,
      toUpdate: preview.toUpdate.length,
      unchanged: preview.unchanged.length,
      toMarkUnavailable: preview.toMarkUnavailable.length,
      conflicts: preview.conflicts.length,
      parseErrors: preview.parseErrors.filter(e => !e.skipped).length,
      skippedRows: preview.parseErrors.filter(e => e.skipped).length,
      inputRows: preview.inputRows,
    },
    error_log: { parseErrors: preview.parseErrors, conflicts: preview.conflicts },
  }).select("id").single();

  if (batchErr) {
    return { preview: null, error: `Error al crear el lote: ${batchErr.message}`, batchId: null, planLimit };
  }

  // Store the full parsed data in the batch for later apply step
  await supabase.from("catalog_import_batches").update({
    // Reuse error_log to store full preview data for apply step
    error_log: {
      parseErrors: preview.parseErrors,
      conflicts: preview.conflicts,
      parsedRows: parsed.rows,
    },
  }).eq("id", batch.id);

  return { preview, error: null, batchId: batch.id, planLimit };
}

// ── applyBatch ────────────────────────────────────────────────────────────────
// Applies a previously-previewed batch. Verifies ownership, re-parses, and
// writes to DB in a controlled way. Idempotent on retry.

export type ApplyState = {
  success: boolean;
  error: string | null;
  applied: { created: number; updated: number; markedUnavailable: number };
};

export async function applyBatch(
  _prev: ApplyState,
  formData: FormData,
): Promise<ApplyState> {
  let restaurantId: string;
  let supabase: Awaited<ReturnType<typeof createServerClient>>;
  try {
    supabase = await createServerClient();
    ({ restaurantId } = await getActiveMembershipForAction({ requiredRole: "owner" }));
  } catch (e) {
    return { success: false, error: (e as Error).message, applied: { created: 0, updated: 0, markedUnavailable: 0 } };
  }

  const batchId = formData.get("batchId") as string;
  if (!batchId) {
    return { success: false, error: "ID de lote requerido.", applied: { created: 0, updated: 0, markedUnavailable: 0 } };
  }

  // Verify this batch belongs to this restaurant
  const { data: batch, error: batchErr } = await supabase
    .from("catalog_import_batches")
    .select("*")
    .eq("id", batchId)
    .eq("restaurant_id", restaurantId)
    .single();

  if (batchErr || !batch) {
    return { success: false, error: "Lote no encontrado o sin acceso.", applied: { created: 0, updated: 0, markedUnavailable: 0 } };
  }

  if (batch.status === "done") {
    return { success: false, error: "Este lote ya fue aplicado anteriormente.", applied: { created: 0, updated: 0, markedUnavailable: 0 } };
  }

  if (!["preview_ready", "failed"].includes(batch.status)) {
    return { success: false, error: `Estado inválido del lote: ${batch.status}.`, applied: { created: 0, updated: 0, markedUnavailable: 0 } };
  }

  // Atomic state transition: only one apply per batch, even with concurrent requests.
  // The UPDATE only matches if status is still 'preview_ready' — the second request
  // will find no rows and detect the race condition.
  // Atomic state transition: returns the updated row only if status was preview_ready/failed.
  // A second concurrent request will find no matching row and return an error.
  const { data: transitioned } = await supabase
    .from("catalog_import_batches")
    .update({ status: "applying", updated_at: new Date().toISOString() })
    .eq("id", batchId)
    .eq("restaurant_id", restaurantId)
    .in("status", ["preview_ready", "failed"])
    .select("id");

  if (!transitioned || transitioned.length === 0) {
    return { success: false, error: "El lote ya está siendo procesado o ya fue aplicado.", applied: { created: 0, updated: 0, markedUnavailable: 0 } };
  }

  const mode = batch.mode as "partial" | "complete";
  const parsedRows = (batch.error_log as { parsedRows?: unknown[] } | null)?.parsedRows as Array<{
    sku: string; name: string; category?: string | null;
    usd_price_cents: number | null; eur_price_cents: number | null;
    usd_price_original: string | null; eur_price_original: string | null;
  }> ?? [];

  if (parsedRows.length === 0) {
    await supabase.from("catalog_import_batches").update({ status: "failed", error_log: { error: "No hay filas para aplicar." } }).eq("id", batchId);
    return { success: false, error: "No hay filas procesadas que aplicar.", applied: { created: 0, updated: 0, markedUnavailable: 0 } };
  }

  // Guard: in complete mode, do not apply if there are no valid rows
  if (mode === "complete" && parsedRows.length === 0) {
    await supabase.from("catalog_import_batches").update({ status: "cancelled" }).eq("id", batchId);
    return { success: false, error: "Archivo sin filas válidas — no se aplicó ninguna baja masiva.", applied: { created: 0, updated: 0, markedUnavailable: 0 } };
  }

  // Load existing products fresh (may have changed since preview)
  const { data: existing } = await supabase
    .from("products")
    .select("id, sku, name, base_price_cents, alt_price_cents, alt_price_currency, price_original, alt_price_original, is_published, is_available, category_id")
    .eq("restaurant_id", restaurantId)
    .is("deleted_at", null);

  // Build SKU → product[] map to handle duplicate-SKU presentations (e.g. ARO2641 azul+rojo).
  // Both share the same commercial code; both get the same price update.
  const skuToProducts = new Map<string, ProductSnapshot[]>();
  for (const p of (existing ?? []) as ProductSnapshot[]) {
    if (!p.sku) continue;
    if (!skuToProducts.has(p.sku)) skuToProducts.set(p.sku, []);
    skuToProducts.get(p.sku)!.push(p);
  }
  const seenInInput = new Set(parsedRows.map((r) => r.sku));

  // ── Pre-flight plan limit check ───────────────────────────────────────────
  // Count how many NEW products (not updates) this batch would add.
  // Reject the whole batch before writing if it would exceed the plan limit.
  const newSkusInBatch = parsedRows.filter(r => !skuToProducts.has(r.sku));
  const { data: planRow } = await supabase
    .from("subscriptions")
    .select("plans(max_products)")
    .eq("restaurant_id", restaurantId)
    .eq("status", "active")
    .order("starts_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const maxProducts = (planRow?.plans as { max_products?: number | null } | null)?.max_products ?? null;
  if (maxProducts !== null) {
    const currentCount = (existing ?? []).length;
    const newCreatesCount = newSkusInBatch.length;
    const projectedTotal = currentCount + newCreatesCount;
    if (projectedTotal > maxProducts) {
      const missing = projectedTotal - maxProducts;
      await supabase.from("catalog_import_batches")
        .update({ status: "failed", error_log: { error: `Límite de plan superado`, currentCount, maxProducts, newCreatesCount, projectedTotal, missing } })
        .eq("id", batchId);
      return {
        success: false,
        error: `Este lote añadiría ${newCreatesCount} productos nuevos (total previsto: ${projectedTotal}), pero el plan permite un máximo de ${maxProducts}. Faltan ${missing} cupos. No se escribió ningún producto. Contacta al administrador para ampliar el límite.`,
        applied: { created: 0, updated: 0, markedUnavailable: 0 },
      };
    }
  }

  let created = 0, updated = 0, markedUnavailable = 0;
  const errors: string[] = [];

  // Get or create category map
  const { data: catRows } = await supabase.from("categories").select("id, name").eq("restaurant_id", restaurantId);
  const catByName = new Map((catRows ?? []).map((c: { id: string; name: string }) => [c.name.trim().toLowerCase(), c.id]));

  // Helper: get or create category
  async function getOrCreateCategoryId(categoryName: string | null | undefined): Promise<string | null> {
    if (!categoryName) return null;
    const key = categoryName.trim().toLowerCase();
    if (catByName.has(key)) return catByName.get(key)!;
    // Create new category
    const { data: newCat } = await supabase.from("categories").insert({
      restaurant_id: restaurantId,
      name: categoryName.trim().substring(0, 100),
      position: catByName.size,
      is_active: true,
    }).select("id").single();
    if (newCat) {
      catByName.set(key, newCat.id);
      return newCat.id;
    }
    return null;
  }

  // Apply creates and updates
  for (const row of parsedRows) {
    const matches = skuToProducts.get(row.sku) ?? [];

    if (matches.length === 0) {
      // Create new product
      const categoryId = await getOrCreateCategoryId(row.category);

      // Need a category to create a product
      let finalCategoryId = categoryId;
      if (!finalCategoryId && catRows && catRows.length > 0) {
        finalCategoryId = catRows[0].id;  // default to first category
      }
      if (!finalCategoryId) {
        errors.push(`${row.sku}: sin categoría disponible — no creado.`);
        continue;
      }

      const { data: newProd, error: createErr } = await supabase.rpc("upsert_product_admin", {
        p_restaurant_id: restaurantId,
        p_product: {
          category_id:      finalCategoryId,
          name:             row.name,
          description:      null,
          base_price_cents: row.usd_price_cents ?? 0,
          is_available:     true,
          is_published:     true,
          position:         9999,
          image_fit:        "contain",
        },
        p_variants: [],
        p_option_groups: [],
      });

      if (createErr || !newProd) {
        errors.push(`${row.sku}: error al crear — ${createErr?.message ?? "sin ID"}`);
        continue;
      }

      // Set SKU and alt prices
      const updateData: Record<string, unknown> = { sku: row.sku };
      if (row.usd_price_original !== null) updateData.price_original = row.usd_price_original;
      if (row.eur_price_cents !== null) updateData.alt_price_cents = row.eur_price_cents;
      if (row.eur_price_original !== null) updateData.alt_price_original = row.eur_price_original;
      updateData.alt_price_currency = "EUR";

      await supabase.from("products").update(updateData).eq("id", newProd).eq("restaurant_id", restaurantId);
      await supabase.from("catalog_import_refs").insert({
        restaurant_id: restaurantId,
        product_id: newProd,
        source_ref: row.sku,
        batch_key: `import-${batchId.slice(0, 8)}`,
      }).then(() => {});

      created++;
    } else {
      // Update existing product(s) — handle duplicate-SKU presentations (e.g. ARO2641 azul+rojo)
      for (const existing of matches) {
        const updates: Record<string, unknown> = {};

        if (row.usd_price_cents !== null && row.usd_price_cents !== existing.base_price_cents) {
          updates.base_price_cents = row.usd_price_cents;
          updates.price_original = row.usd_price_original;
        }
        if (row.eur_price_cents !== null && row.eur_price_cents !== existing.alt_price_cents) {
          updates.alt_price_cents = row.eur_price_cents;
          updates.alt_price_original = row.eur_price_original;
          updates.alt_price_currency = "EUR";
        }
        // Only update name when there's a 1:1 match (not for multi-presentation SKUs like ARO2641)
        if (matches.length === 1 && row.name !== existing.name) {
          updates.name = row.name;
        }

        if (Object.keys(updates).length > 0) {
          const { error: updErr } = await supabase.from("products")
            .update(updates)
            .eq("id", existing.id)
            .eq("restaurant_id", restaurantId);
          if (updErr) {
            errors.push(`${row.sku} (${existing.id.slice(0,8)}): error al actualizar — ${updErr.message}`);
            continue;
          }
          updated++;
        }
      }
    }
  }

  // Complete mode: mark absent published products as unavailable (soft)
  if (mode === "complete") {
    const toMark = (existing ?? []).filter((p: ProductSnapshot) => {
      return p.sku && !seenInInput.has(p.sku) && p.is_published && p.is_available;
    });

    for (const p of toMark) {
      const { error: markErr } = await supabase.from("products")
        .update({ is_available: false })
        .eq("id", p.id)
        .eq("restaurant_id", restaurantId);
      if (!markErr) markedUnavailable++;
    }
  }

  // Update batch status
  const finalStatus = errors.length > 0 ? "done" : "done";
  await supabase.from("catalog_import_batches").update({
    status: finalStatus,
    applied_at: new Date().toISOString(),
    summary: {
      created, updated, markedUnavailable,
      errors: errors.length,
    },
    error_log: errors.length > 0 ? { applyErrors: errors } : null,
  }).eq("id", batchId);

  revalidatePath("/panel/menu");
  revalidatePath("/r/[slug]", "page");

  return { success: true, error: null, applied: { created, updated, markedUnavailable } };
}

// ── cancelBatch ───────────────────────────────────────────────────────────────

export async function cancelBatch(batchId: string): Promise<void> {
  let restaurantId: string;
  try {
    ({ restaurantId } = await getActiveMembershipForAction({ requiredRole: "owner" }));
  } catch { return; }

  const supabase = await createServerClient();
  await supabase.from("catalog_import_batches")
    .update({ status: "cancelled" })
    .eq("id", batchId)
    .eq("restaurant_id", restaurantId)
    .in("status", ["preview_ready", "failed"]);
}
