"use client";

import { useState, useTransition, useRef, useActionState } from "react";
import { parseAndPreview, applyBatch, cancelBatch, type PreviewState, type ApplyState } from "./actions";
import type { ImportPreview, ImportPreviewRow } from "@/lib/catalog-import";

type BatchRecord = {
  id: string;
  filename: string;
  mode: string;
  status: string;
  summary: Record<string, number> | null;
  applied_at: string | null;
  created_at: string;
};

interface ImportClientProps {
  batches: BatchRecord[];
}

function money(cents: number | null | undefined, currency = "USD"): string {
  if (cents === null || cents === undefined) return "Consultar";
  return new Intl.NumberFormat("es-VE", { style: "currency", currency, minimumFractionDigits: 2 }).format(cents / 100);
}

function ModeSelector({ mode, onChange }: { mode: string; onChange: (m: string) => void }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 20 }}>
      <p style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)", margin: 0 }}>Modo de importación *</p>
      {[
        { value: "partial", label: "Actualizar productos de esta lista (modo predeterminado)", desc: "Crea o actualiza solo los artículos incluidos en el archivo. Los productos que no aparecen quedan sin cambios." },
        { value: "complete", label: "Esta es mi lista completa de productos disponibles", desc: "Además de crear y actualizar, marca como no disponibles los artículos activos que NO estén en el archivo. Revisa el resumen de bajas antes de aplicar." },
      ].map(opt => (
        <label key={opt.value} style={{
          display: "flex", alignItems: "flex-start", gap: 10,
          padding: "12px 14px", border: `1.5px solid ${mode === opt.value ? "var(--purple,#703BE6)" : "var(--border)"}`,
          borderRadius: 10, cursor: "pointer",
          background: mode === opt.value ? "rgba(112,59,230,.05)" : "transparent",
        }}>
          <input type="radio" name="mode" value={opt.value} checked={mode === opt.value}
            onChange={() => onChange(opt.value)}
            style={{ marginTop: 2, flexShrink: 0, accentColor: "var(--purple,#703BE6)" }} />
          <div>
            <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: "var(--ink)" }}>{opt.label}</p>
            <p style={{ margin: "3px 0 0", fontSize: 12, color: "var(--muted)" }}>{opt.desc}</p>
          </div>
        </label>
      ))}
    </div>
  );
}

function PreviewTable({ rows, type, currency = "USD" }: { rows: ImportPreviewRow[]; type: string; currency?: string }) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? rows : rows.slice(0, 5);
  if (rows.length === 0) return null;

  const colors: Record<string, string> = {
    create: "#16a34a", update: "#2563eb", no_change: "#6b7280", mark_unavailable: "#dc2626",
  };

  return (
    <details open={rows.length <= 10} style={{ marginBottom: 12 }}>
      <summary style={{ fontSize: 13, fontWeight: 600, cursor: "pointer", padding: "8px 0", color: colors[type] || "var(--ink)" }}>
        {type === "create" && `✚ ${rows.length} nuevos`}
        {type === "update" && `✎ ${rows.length} a actualizar`}
        {type === "no_change" && `· ${rows.length} sin cambios`}
        {type === "mark_unavailable" && `✕ ${rows.length} se marcarán como no disponibles`}
      </summary>
      <div style={{ overflowX: "auto", marginTop: 8 }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
          <thead>
            <tr style={{ background: "var(--bg-surface,#f8f8f8)", borderBottom: "1px solid var(--border)" }}>
              <th style={{ padding: "6px 8px", textAlign: "left", fontWeight: 600 }}>Código</th>
              <th style={{ padding: "6px 8px", textAlign: "left", fontWeight: 600 }}>Nombre</th>
              {type !== "no_change" && <th style={{ padding: "6px 8px", textAlign: "left", fontWeight: 600 }}>Categoría</th>}
              <th style={{ padding: "6px 8px", textAlign: "right", fontWeight: 600 }}>USD</th>
              <th style={{ padding: "6px 8px", textAlign: "right", fontWeight: 600 }}>EUR</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row, i) => (
              <tr key={i} style={{ borderBottom: "1px solid var(--border)", background: i % 2 === 0 ? "transparent" : "var(--bg-surface,#f8f8f8)" }}>
                <td style={{ padding: "5px 8px", fontFamily: "monospace", whiteSpace: "nowrap" }}>{row.sku}</td>
                <td style={{ padding: "5px 8px", maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.name}</td>
                {type !== "no_change" && <td style={{ padding: "5px 8px", color: "var(--muted)" }}>{row.category ?? "—"}</td>}
                <td style={{ padding: "5px 8px", textAlign: "right", fontFamily: "monospace" }}>
                  {row.priceChanged?.usd
                    ? <><span style={{ textDecoration: "line-through", color: "var(--muted)" }}>{money(row.priceChanged.usd.from, "USD")}</span> → {money(row.priceChanged.usd.to, "USD")}</>
                    : money(row.usd_price_cents, "USD")}
                </td>
                <td style={{ padding: "5px 8px", textAlign: "right", fontFamily: "monospace" }}>
                  {row.priceChanged?.eur
                    ? <><span style={{ textDecoration: "line-through", color: "var(--muted)" }}>{money(row.priceChanged.eur.from, "EUR")}</span> → {money(row.priceChanged.eur.to, "EUR")}</>
                    : money(row.eur_price_cents, "EUR")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > 5 && !expanded && (
          <button type="button" onClick={() => setExpanded(true)}
            style={{ background: "none", border: "none", color: "var(--purple,#703BE6)", cursor: "pointer", fontSize: 12, padding: "6px 0" }}>
            Ver {rows.length - 5} más…
          </button>
        )}
      </div>
    </details>
  );
}

function HistoryTable({ batches }: { batches: BatchRecord[] }) {
  if (batches.length === 0) return <p style={{ color: "var(--muted)", fontSize: 13 }}>No hay importaciones anteriores.</p>;
  const statusLabel: Record<string, string> = {
    done: "✅ Aplicado", failed: "❌ Fallido", cancelled: "⊘ Cancelado",
    preview_ready: "🔍 En revisión", applying: "⏳ Aplicando", pending: "⏳ Pendiente",
  };
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
        <thead>
          <tr style={{ background: "var(--bg-surface,#f8f8f8)", borderBottom: "1px solid var(--border)" }}>
            <th style={{ padding: "7px 10px", textAlign: "left" }}>Archivo</th>
            <th style={{ padding: "7px 10px", textAlign: "left" }}>Modo</th>
            <th style={{ padding: "7px 10px", textAlign: "left" }}>Estado</th>
            <th style={{ padding: "7px 10px", textAlign: "right" }}>Creados</th>
            <th style={{ padding: "7px 10px", textAlign: "right" }}>Actualizados</th>
            <th style={{ padding: "7px 10px", textAlign: "right" }}>Bajas</th>
            <th style={{ padding: "7px 10px", textAlign: "left" }}>Fecha</th>
          </tr>
        </thead>
        <tbody>
          {batches.map(b => (
            <tr key={b.id} style={{ borderBottom: "1px solid var(--border)" }}>
              <td style={{ padding: "6px 10px", maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={b.filename}>{b.filename}</td>
              <td style={{ padding: "6px 10px" }}>{b.mode === "complete" ? "Lista completa" : "Parcial"}</td>
              <td style={{ padding: "6px 10px" }}>{statusLabel[b.status] ?? b.status}</td>
              <td style={{ padding: "6px 10px", textAlign: "right" }}>{b.summary?.created ?? b.summary?.toCreate ?? "—"}</td>
              <td style={{ padding: "6px 10px", textAlign: "right" }}>{b.summary?.updated ?? b.summary?.toUpdate ?? "—"}</td>
              <td style={{ padding: "6px 10px", textAlign: "right" }}>{b.summary?.markedUnavailable ?? b.summary?.toMarkUnavailable ?? "—"}</td>
              <td style={{ padding: "6px 10px", whiteSpace: "nowrap" }}>
                {new Date(b.applied_at ?? b.created_at).toLocaleString("es-VE", { dateStyle: "short", timeStyle: "short" })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ImportClient({ batches: initialBatches }: ImportClientProps) {
  const [mode, setMode] = useState<"partial" | "complete">("partial");
  const [step, setStep] = useState<"upload" | "preview" | "done">("upload");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [applyResult, setApplyResult] = useState<ApplyState | null>(null);
  const [isPending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  const initPreview: PreviewState = { preview: null, error: null, batchId: null, planLimit: null };
  const [previewState, parseAction] = useActionState(parseAndPreview, initPreview);

  const initApply: ApplyState = { success: false, error: null, applied: { created: 0, updated: 0, markedUnavailable: 0 } };
  const [applyState, applyAction] = useActionState(applyBatch, initApply);

  // When parseAction completes
  if (previewState.preview && previewState.batchId && step === "upload" && !isPending) {
    setPreview(previewState.preview);
    setBatchId(previewState.batchId);
    setStep("preview");
  }

  if (applyState.success && step === "preview" && !isPending) {
    setApplyResult(applyState);
    setStep("done");
  }

  function handleCancel() {
    if (batchId) {
      startTransition(() => { cancelBatch(batchId!).catch(() => {}); });
    }
    setStep("upload");
    setPreview(null);
    setBatchId(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <div style={{ maxWidth: 820 }}>
      {/* ── Step 1: Upload ─────────────────────────────────────── */}
      {step === "upload" && (
        <>
          <div style={{ background: "var(--card-bg,white)", border: "1px solid var(--border)", borderRadius: 14, padding: "24px 28px", marginBottom: 24 }}>
            <h2 style={{ fontSize: 15, fontWeight: 700, margin: "0 0 6px" }}>Subir archivo Excel</h2>
            <p style={{ fontSize: 13, color: "var(--muted)", margin: "0 0 20px" }}>
              El archivo debe tener columnas de Código, Nombre y al menos uno de los precios. Las filas de membrete, encabezado y totales se omiten automáticamente.
            </p>

            <form action={parseAction}>
              <ModeSelector mode={mode} onChange={m => setMode(m as "partial" | "complete")} />
              <input type="hidden" name="mode" value={mode} />

              <div style={{ marginBottom: 16 }}>
                <label style={{ fontSize: 13, fontWeight: 600, display: "block", marginBottom: 6 }}>
                  Archivo Excel *
                </label>
                <input
                  ref={fileRef}
                  type="file"
                  name="file"
                  accept=".xlsx,.xls"
                  required
                  style={{ fontSize: 13 }}
                />
                <p style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
                  .xlsx o .xls · máximo 10 MB
                </p>
              </div>

              {previewState.error && (
                <div role="alert" style={{ padding: "10px 14px", background: "#fef2f2", border: "1px solid #fca5a5", borderRadius: 8, color: "#b91c1c", fontSize: 13, marginBottom: 16 }}>
                  {previewState.error}
                </div>
              )}

              <button
                type="submit"
                disabled={isPending}
                className="btn-primary"
                style={{ padding: "10px 20px", borderRadius: 8, fontSize: 14 }}
              >
                {isPending ? "Analizando archivo…" : "Analizar y previsualizar cambios"}
              </button>
            </form>
          </div>

          {/* Instructions */}
          <div style={{ background: "var(--bg-surface,#f8f8f8)", border: "1px solid var(--border)", borderRadius: 12, padding: "18px 22px", marginBottom: 24, fontSize: 13 }}>
            <p style={{ fontWeight: 600, margin: "0 0 10px" }}>Formato esperado del Excel</p>
            <ul style={{ margin: 0, paddingLeft: 18, color: "var(--ink)", lineHeight: 1.9 }}>
              <li>Columna <strong>Código / SKU</strong> — ej. "ASI0116"</li>
              <li>Columna <strong>Nombre / Artículo</strong></li>
              <li>Columna <strong>Categoría</strong> (opcional)</li>
              <li>Columna <strong>PRECIO ESPECIAL</strong> o USD — precio en dólares</li>
              <li>Columna <strong>PRECIO €</strong> o EUR — precio en euros (opcional)</li>
              <li>Los precios pueden tener coma o punto decimal.</li>
              <li>Celdas vacías en precio = "Consultar" (no se guardan como cero).</li>
            </ul>
          </div>

          {/* History */}
          {initialBatches.length > 0 && (
            <div style={{ background: "var(--card-bg,white)", border: "1px solid var(--border)", borderRadius: 14, padding: "20px 24px" }}>
              <h3 style={{ fontSize: 14, fontWeight: 700, margin: "0 0 14px" }}>Historial de importaciones</h3>
              <HistoryTable batches={initialBatches} />
            </div>
          )}
        </>
      )}

      {/* ── Step 2: Preview ────────────────────────────────────── */}
      {step === "preview" && preview && (
        <div style={{ background: "var(--card-bg,white)", border: "1px solid var(--border)", borderRadius: 14, padding: "24px 28px" }}>
          <h2 style={{ fontSize: 15, fontWeight: 700, margin: "0 0 6px" }}>Previsualización de cambios</h2>
          <p style={{ fontSize: 13, color: "var(--muted)", margin: "0 0 20px" }}>
            Revisa los cambios antes de aplicar. El modo <strong>{preview.mode === "complete" ? "Lista completa" : "Parcial"}</strong> está activo.
          </p>

          {/* Summary cards */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: 10, marginBottom: 24 }}>
            {[
              { label: "Nuevos", value: preview.toCreate.length, color: "#16a34a" },
              { label: "Actualizados", value: preview.toUpdate.length, color: "#2563eb" },
              { label: "Sin cambios", value: preview.unchanged.length, color: "#6b7280" },
              ...(preview.mode === "complete" ? [{ label: "Se marcan N/D", value: preview.toMarkUnavailable.length, color: "#dc2626" }] : []),
              { label: "Filas omitidas", value: preview.parseErrors.filter(e => e.skipped).length, color: "#92400e" },
            ].map(item => (
              <div key={item.label} style={{ padding: "14px 16px", background: "var(--bg-surface,#f8f8f8)", border: "1px solid var(--border)", borderRadius: 10, textAlign: "center" }}>
                <p style={{ margin: 0, fontSize: 24, fontWeight: 700, color: item.color }}>{item.value}</p>
                <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--muted)" }}>{item.label}</p>
              </div>
            ))}
          </div>

          {/* Plan limit info */}
          {previewState.planLimit && (
            <div
              role="status"
              style={{
                padding: "12px 16px", borderRadius: 10, marginBottom: 16, fontSize: 13,
                background: previewState.planLimit.wouldExceed ? "#fef2f2" : "#f0fdf4",
                border: `1px solid ${previewState.planLimit.wouldExceed ? "#fca5a5" : "#bbf7d0"}`,
                color: previewState.planLimit.wouldExceed ? "#7f1d1d" : "#14532d",
              }}
            >
              {previewState.planLimit.wouldExceed ? (
                <>
                  <strong>⛔ Límite de plan superado:</strong>{" "}
                  este lote añadiría {previewState.planLimit.newCreates} productos nuevos
                  (total previsto: {previewState.planLimit.projectedTotal}),
                  pero el plan permite máximo {previewState.planLimit.maxProducts}.
                  Faltan <strong>{previewState.planLimit.missingSlots} cupos</strong>.
                  El lote será rechazado si intentas aplicarlo.
                </>
              ) : (
                <>
                  <strong>Cupos del plan:</strong>{" "}
                  {previewState.planLimit.currentCount} productos actuales
                  {previewState.planLimit.maxProducts !== null
                    ? ` · Límite: ${previewState.planLimit.maxProducts} · Disponibles: ${previewState.planLimit.slotsAvailable}`
                    : " · Sin límite de plan"}.
                  {previewState.planLimit.newCreates > 0 &&
                    ` Altas nuevas: ${previewState.planLimit.newCreates} → Total previsto: ${previewState.planLimit.projectedTotal}.`}
                </>
              )}
            </div>
          )}

          {/* Warnings for complete mode */}
          {preview.mode === "complete" && preview.toMarkUnavailable.length > 0 && (
            <div role="alert" style={{ padding: "12px 16px", background: "#fef2f2", border: "1px solid #fca5a5", borderRadius: 10, marginBottom: 16, fontSize: 13, color: "#7f1d1d" }}>
              <strong>⚠️ Modo lista completa:</strong> {preview.toMarkUnavailable.length} producto{preview.toMarkUnavailable.length !== 1 ? "s" : ""} actualmente publicado{preview.toMarkUnavailable.length !== 1 ? "s" : ""} y disponible{preview.toMarkUnavailable.length !== 1 ? "s" : ""} se marcarán como <em>no disponibles</em> porque no aparecen en el archivo. Los datos, imágenes e historial se conservan; puedes volver a publicarlos manualmente.
            </div>
          )}

          {/* Detail tables */}
          <PreviewTable rows={preview.toCreate} type="create" />
          <PreviewTable rows={preview.toUpdate} type="update" />
          {preview.mode === "complete" && <PreviewTable rows={preview.toMarkUnavailable} type="mark_unavailable" />}
          <PreviewTable rows={preview.unchanged} type="no_change" />

          {/* Parse errors */}
          {preview.parseErrors.length > 0 && (
            <details style={{ marginBottom: 16 }}>
              <summary style={{ fontSize: 13, color: "var(--muted)", cursor: "pointer" }}>
                {preview.parseErrors.length} advertencias de lectura (ver detalle)
              </summary>
              <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 12, color: "var(--muted)" }}>
                {preview.parseErrors.map((e, i) => <li key={i}>{e.message}</li>)}
              </ul>
            </details>
          )}

          {/* Apply error from server */}
          {applyState.error && (
            <div role="alert" style={{ padding: "10px 14px", background: "#fef2f2", border: "1px solid #fca5a5", borderRadius: 8, color: "#b91c1c", fontSize: 13, marginBottom: 16 }}>
              {applyState.error}
            </div>
          )}

          {/* Action buttons */}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 20, paddingTop: 16, borderTop: "1px solid var(--border)" }}>
            <form action={applyAction}>
              <input type="hidden" name="batchId" value={batchId ?? ""} />
              <button
                type="submit"
                disabled={isPending}
                style={{
                  padding: "10px 24px", borderRadius: 8, border: "none",
                  background: "var(--purple,#703BE6)", color: "white",
                  fontSize: 14, fontWeight: 600, cursor: isPending ? "not-allowed" : "pointer",
                  opacity: isPending ? 0.7 : 1,
                }}
              >
                {isPending ? "Aplicando…" : `Aplicar ${preview.toCreate.length + preview.toUpdate.length} cambios`}
              </button>
            </form>
            <button
              type="button"
              onClick={handleCancel}
              disabled={isPending}
              style={{ padding: "10px 20px", borderRadius: 8, border: "1px solid var(--border)", background: "transparent", fontSize: 14, cursor: "pointer" }}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* ── Step 3: Done ──────────────────────────────────────── */}
      {step === "done" && applyResult && (
        <div style={{ background: "var(--card-bg,white)", border: "1px solid var(--border)", borderRadius: 14, padding: "32px 28px", textAlign: "center" }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>✅</div>
          <h2 style={{ fontSize: 18, fontWeight: 700, margin: "0 0 8px" }}>Importación completada</h2>
          <div style={{ display: "flex", justifyContent: "center", gap: 24, margin: "16px 0", flexWrap: "wrap" }}>
            <div style={{ textAlign: "center" }}>
              <p style={{ fontSize: 32, fontWeight: 700, color: "#16a34a", margin: 0 }}>{applyResult.applied.created}</p>
              <p style={{ fontSize: 13, color: "var(--muted)", margin: "2px 0 0" }}>productos creados</p>
            </div>
            <div style={{ textAlign: "center" }}>
              <p style={{ fontSize: 32, fontWeight: 700, color: "#2563eb", margin: 0 }}>{applyResult.applied.updated}</p>
              <p style={{ fontSize: 13, color: "var(--muted)", margin: "2px 0 0" }}>precios/nombres actualizados</p>
            </div>
            {applyResult.applied.markedUnavailable > 0 && (
              <div style={{ textAlign: "center" }}>
                <p style={{ fontSize: 32, fontWeight: 700, color: "#dc2626", margin: 0 }}>{applyResult.applied.markedUnavailable}</p>
                <p style={{ fontSize: 13, color: "var(--muted)", margin: "2px 0 0" }}>marcados no disponibles</p>
              </div>
            )}
          </div>
          <div style={{ display: "flex", gap: 10, justifyContent: "center", marginTop: 20, flexWrap: "wrap" }}>
            <a href="/panel/menu" style={{
              padding: "10px 24px", borderRadius: 8, border: "none",
              background: "var(--purple,#703BE6)", color: "white", textDecoration: "none",
              fontSize: 14, fontWeight: 600, display: "inline-block",
            }}>
              Ver catálogo
            </a>
            <button
              type="button"
              onClick={() => { setStep("upload"); setPreview(null); setBatchId(null); setApplyResult(null); if (fileRef.current) fileRef.current.value = ""; }}
              style={{ padding: "10px 20px", borderRadius: 8, border: "1px solid var(--border)", background: "transparent", fontSize: 14, cursor: "pointer" }}
            >
              Nueva importación
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
