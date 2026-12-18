"use client";

import { useState, useTransition } from "react";
import { setRestaurantStatus, type SuspensionReason } from "../../actions";

const STATUS_LABEL: Record<string, string> = {
  onboarding: "En configuración",
  active:     "Activo",
  suspended:  "Suspendido",
};

const SUSPENSION_REASONS: { value: SuspensionReason; label: string }[] = [
  { value: "payment",    label: "Falta de pago" },
  { value: "policy",     label: "Incumplimiento de términos" },
  { value: "admin_hold", label: "Retención administrativa" },
  { value: "other",      label: "Otro (indicar en el motivo)" },
];

export function StatusForm({
  restaurantId,
  restaurantName,
  currentStatus,
}: {
  restaurantId:   string;
  restaurantName: string;
  currentStatus:  string;
}) {
  const [pending, startTransition] = useTransition();
  const [error,   setError]   = useState<string | null>(null);
  const [saved,   setSaved]   = useState(false);
  const [note,    setNote]    = useState("");
  const [reason,  setReason]  = useState<SuspensionReason>("payment");
  const [confirm, setConfirm] = useState(false);  // confirmation gate for suspend

  const isSuspended = currentStatus === "suspended";

  function handleSuspend(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!confirm) { setError("Activa la casilla de confirmación antes de continuar."); return; }
    if (!note.trim() || note.trim().length < 3) {
      setError("El motivo debe tener al menos 3 caracteres."); return;
    }
    setError(null); setSaved(false);
    startTransition(async () => {
      const result = await setRestaurantStatus(restaurantId, "suspended", note, reason);
      if (result.error) setError(result.error);
      else { setSaved(true); setNote(""); setConfirm(false); }
    });
  }

  function handleReactivate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!note.trim() || note.trim().length < 3) {
      setError("El motivo debe tener al menos 3 caracteres."); return;
    }
    setError(null); setSaved(false);
    startTransition(async () => {
      const result = await setRestaurantStatus(restaurantId, "active", note);
      if (result.error) setError(result.error);
      else { setSaved(true); setNote(""); }
    });
  }

  return (
    <div style={{ maxWidth: 520 }}>
      <p style={{ fontSize: 13, marginBottom: 20 }}>
        Estado actual:{" "}
        <strong
          style={{ color: isSuspended ? "#dc2626" : currentStatus === "active" ? "#2e7d32" : "#6B7280" }}
        >
          {STATUS_LABEL[currentStatus] ?? currentStatus}
        </strong>
      </p>

      {/* ── SUSPEND form ── */}
      {!isSuspended && (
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
            <div className="field" style={{ marginBottom: 14 }}>
              <label>Detalle interno (obligatorio)</label>
              <input
                type="text" required minLength={3} maxLength={300}
                value={note} onChange={e => setNote(e.target.value)}
                placeholder='Ej. "Pago vencido desde 2026-12-01"'
              />
              <span className="caption" style={{ marginTop: 4 }}>
                Este texto queda en el log interno. No es visible al propietario ni al público.
              </span>
            </div>
            <label style={{
              display: "flex", alignItems: "flex-start", gap: 10, fontSize: 13,
              cursor: "pointer", marginBottom: 16,
            }}>
              <input
                type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)}
                style={{ marginTop: 2, flexShrink: 0 }}
              />
              <span>
                Confirmo que quiero suspender <strong>{restaurantName}</strong>.
                El catálogo público dejará de estar disponible inmediatamente.
              </span>
            </label>
            {error && (
              <div className="auth-error" role="alert" style={{ marginBottom: 12 }}>{error}</div>
            )}
            {saved && (
              <p style={{ color: "#2e7d32", fontSize: 13, marginBottom: 12 }}>✓ Tienda suspendida.</p>
            )}
            <button
              type="submit" className="button small"
              disabled={pending || !confirm}
              style={{ background: "#dc2626", borderColor: "#dc2626", color: "#fff" }}
            >
              {pending ? "Aplicando…" : "Suspender tienda"}
            </button>
          </form>
        </div>
      )}

      {/* ── REACTIVATE form ── */}
      {isSuspended && (
        <div style={{ border: "1.5px solid #bbf7d0", borderRadius: 12, padding: "20px" }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, color: "#15803d", marginBottom: 16 }}>
            Reactivar tienda
          </h3>
          <form onSubmit={handleReactivate}>
            <div className="field" style={{ marginBottom: 14 }}>
              <label>Motivo de reactivación (obligatorio)</label>
              <input
                type="text" required minLength={3} maxLength={300}
                value={note} onChange={e => setNote(e.target.value)}
                placeholder='Ej. "Pago recibido y confirmado 2026-12-20"'
              />
              <span className="caption" style={{ marginTop: 4 }}>
                Queda en el log. Los productos conservan su estado de publicación previo.
              </span>
            </div>
            {error && (
              <div className="auth-error" role="alert" style={{ marginBottom: 12 }}>{error}</div>
            )}
            {saved && (
              <p style={{ color: "#2e7d32", fontSize: 13, marginBottom: 12 }}>✓ Tienda reactivada.</p>
            )}
            <button type="submit" className="button small" disabled={pending}>
              {pending ? "Aplicando…" : "Reactivar tienda"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
