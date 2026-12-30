"use client";

import { useState, useTransition } from "react";
import {
  setRestaurantStatus,
  setRestaurantTestFlag,
  type SuspensionReason,
} from "../../actions";

const STATUS_LABEL: Record<string, string> = {
  onboarding: "En configuración",
  active:     "Activo",
  suspended:  "Suspendido",
  archived:   "Archivado",
};

const STATUS_COLOR: Record<string, string> = {
  active:     "#2e7d32",
  suspended:  "#dc2626",
  archived:   "#92400e",
  onboarding: "#6B7280",
};

const SUSPENSION_REASONS: { value: SuspensionReason; label: string }[] = [
  { value: "payment",    label: "Falta de pago" },
  { value: "policy",     label: "Incumplimiento de términos" },
  { value: "admin_hold", label: "Retención administrativa" },
  { value: "other",      label: "Otro (indicar en el motivo)" },
];

type Action = "suspend" | "reactivate" | "archive" | "test-flag";

export function StatusForm({
  restaurantId,
  restaurantName,
  currentStatus,
  currentIsTest,
}: {
  restaurantId:   string;
  restaurantName: string;
  currentStatus:  string;
  currentIsTest?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [error,   setError]   = useState<string | null>(null);
  const [saved,   setSaved]   = useState<Action | null>(null);
  const [note,    setNote]    = useState("");
  const [reason,  setReason]  = useState<SuspensionReason>("payment");
  const [confirmSuspend,  setConfirmSuspend]  = useState(false);
  const [confirmArchive,  setConfirmArchive]  = useState(false);

  const isSuspended = currentStatus === "suspended";
  const isArchived  = currentStatus === "archived";
  const isActive    = currentStatus === "active";

  function resetForm() { setNote(""); setConfirmSuspend(false); setConfirmArchive(false); setError(null); }

  function handleSuspend(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!confirmSuspend) { setError("Activa la casilla de confirmación antes de continuar."); return; }
    if (!note.trim() || note.trim().length < 3) { setError("El motivo debe tener al menos 3 caracteres."); return; }
    setError(null); setSaved(null);
    startTransition(async () => {
      const result = await setRestaurantStatus(restaurantId, "suspended", note, reason);
      if (result.error) setError(result.error);
      else { setSaved("suspend"); resetForm(); }
    });
  }

  function handleReactivate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!note.trim() || note.trim().length < 3) { setError("El motivo debe tener al menos 3 caracteres."); return; }
    setError(null); setSaved(null);
    startTransition(async () => {
      const result = await setRestaurantStatus(restaurantId, "active", note);
      if (result.error) setError(result.error);
      else { setSaved("reactivate"); resetForm(); }
    });
  }

  function handleArchive(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!confirmArchive) { setError("Activa la casilla de confirmación antes de continuar."); return; }
    if (!note.trim() || note.trim().length < 3) { setError("El motivo debe tener al menos 3 caracteres."); return; }
    setError(null); setSaved(null);
    startTransition(async () => {
      const result = await setRestaurantStatus(restaurantId, "archived", note);
      if (result.error) setError(result.error);
      else { setSaved("archive"); resetForm(); }
    });
  }

  function handleTestFlag(isTest: boolean) {
    const noteText = isTest ? "Marcado como cuenta de prueba" : "Desmarcado como cuenta de prueba";
    setError(null); setSaved(null);
    startTransition(async () => {
      const result = await setRestaurantTestFlag(restaurantId, isTest, noteText);
      if (result.error) setError(result.error);
      else setSaved("test-flag");
    });
  }

  const sharedNote = (
    <div className="field" style={{ marginBottom: 14 }}>
      <label>Nota interna (obligatoria)</label>
      <input
        type="text" required minLength={3} maxLength={300}
        value={note} onChange={e => setNote(e.target.value)}
      />
      <span className="caption" style={{ marginTop: 4 }}>
        Solo visible para administradores de plataforma. No se muestra al propietario ni al público.
      </span>
    </div>
  );

  return (
    <div style={{ maxWidth: 520 }}>
      <p style={{ fontSize: 13, marginBottom: 20 }}>
        Estado actual:{" "}
        <strong style={{ color: STATUS_COLOR[currentStatus] ?? "#6B7280" }}>
          {STATUS_LABEL[currentStatus] ?? currentStatus}
        </strong>
        {currentIsTest && (
          <span style={{
            marginLeft: 8, fontSize: 11, fontWeight: 600, color: "#7c3aed",
            background: "#ede9fe", borderRadius: 4, padding: "1px 6px",
          }}>
            PRUEBA
          </span>
        )}
      </p>

      {error && (
        <div className="auth-error" role="alert" style={{ marginBottom: 16 }}>{error}</div>
      )}

      {/* ── REACTIVATE (from suspended or archived) ── */}
      {(isSuspended || isArchived) && (
        <div style={{ border: "1.5px solid #bbf7d0", borderRadius: 12, padding: "20px", marginBottom: 20 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, color: "#15803d", marginBottom: 16 }}>
            Reactivar tienda
          </h3>
          <form onSubmit={handleReactivate}>
            {sharedNote}
            {saved === "reactivate" && (
              <p style={{ color: "#2e7d32", fontSize: 13, marginBottom: 12 }}>✓ Tienda reactivada.</p>
            )}
            <button type="submit" className="button small" disabled={pending}>
              {pending ? "Aplicando…" : "Reactivar tienda"}
            </button>
          </form>
        </div>
      )}

      {/* ── SUSPEND (from active or onboarding) ── */}
      {!isSuspended && !isArchived && (
        <div style={{ border: "1.5px solid #fca5a5", borderRadius: 12, padding: "20px", marginBottom: 20 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, color: "#991b1b", marginBottom: 16 }}>
            Suspender tienda
          </h3>
          <form onSubmit={handleSuspend}>
            <div className="field" style={{ marginBottom: 14 }}>
              <label>Motivo de suspensión</label>
              <select value={reason} onChange={e => setReason(e.target.value as SuspensionReason)}>
                {SUSPENSION_REASONS.map(r => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </div>
            {sharedNote}
            <label style={{
              display: "flex", alignItems: "flex-start", gap: 10, fontSize: 13,
              cursor: "pointer", marginBottom: 16,
            }}>
              <input
                type="checkbox" checked={confirmSuspend}
                onChange={e => setConfirmSuspend(e.target.checked)}
                style={{ marginTop: 2, flexShrink: 0 }}
              />
              <span>
                Confirmo que quiero suspender <strong>{restaurantName}</strong>.
                El catálogo público dejará de estar disponible inmediatamente.
              </span>
            </label>
            {saved === "suspend" && (
              <p style={{ color: "#2e7d32", fontSize: 13, marginBottom: 12 }}>✓ Tienda suspendida.</p>
            )}
            <button
              type="submit" className="button small"
              disabled={pending || !confirmSuspend}
              style={{ background: "#dc2626", borderColor: "#dc2626", color: "#fff" }}
            >
              {pending ? "Aplicando…" : "Suspender tienda"}
            </button>
          </form>
        </div>
      )}

      {/* ── ARCHIVE (from active or suspended) ── */}
      {!isArchived && (
        <div style={{ border: "1.5px solid #d97706", borderRadius: 12, padding: "20px", marginBottom: 20 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, color: "#92400e", marginBottom: 8 }}>
            Archivar negocio
          </h3>
          <p style={{ fontSize: 13, color: "#6B7280", marginBottom: 16 }}>
            Uso: negocio que ha cerrado operaciones de forma permanente.
            Los datos, productos y pedidos se conservan intactos.
            Puede reactivarse si el negocio regresa.
          </p>
          <form onSubmit={handleArchive}>
            {sharedNote}
            <label style={{
              display: "flex", alignItems: "flex-start", gap: 10, fontSize: 13,
              cursor: "pointer", marginBottom: 16,
            }}>
              <input
                type="checkbox" checked={confirmArchive}
                onChange={e => setConfirmArchive(e.target.checked)}
                style={{ marginTop: 2, flexShrink: 0 }}
              />
              <span>
                Confirmo que quiero archivar <strong>{restaurantName}</strong>.
              </span>
            </label>
            {saved === "archive" && (
              <p style={{ color: "#2e7d32", fontSize: 13, marginBottom: 12 }}>✓ Negocio archivado.</p>
            )}
            <button
              type="submit" className="button small"
              disabled={pending || !confirmArchive}
              style={{ background: "#92400e", borderColor: "#92400e", color: "#fff" }}
            >
              {pending ? "Aplicando…" : "Archivar negocio"}
            </button>
          </form>
        </div>
      )}

      {/* ── TEST FLAG ── */}
      <div style={{ border: "1.5px solid #e5e7eb", borderRadius: 12, padding: "20px" }}>
        <h3 style={{ fontSize: 14, fontWeight: 700, color: "#374151", marginBottom: 8 }}>
          Clasificación de cuenta
        </h3>
        <p style={{ fontSize: 13, color: "#6B7280", marginBottom: 16 }}>
          Marcar como cuenta de prueba no cambia el estado ni restringe funciones.
          Solo afecta cómo aparece en listados y filtros de administración.
        </p>
        {saved === "test-flag" && (
          <p style={{ color: "#2e7d32", fontSize: 13, marginBottom: 12 }}>✓ Clasificación actualizada.</p>
        )}
        <div style={{ display: "flex", gap: 10 }}>
          {!currentIsTest ? (
            <button
              className="button small"
              disabled={pending}
              onClick={() => handleTestFlag(true)}
              style={{ background: "#7c3aed", borderColor: "#7c3aed", color: "#fff" }}
            >
              {pending ? "Aplicando…" : "Marcar como prueba"}
            </button>
          ) : (
            <button
              className="button small"
              disabled={pending}
              onClick={() => handleTestFlag(false)}
            >
              {pending ? "Aplicando…" : "Quitar marca de prueba"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
