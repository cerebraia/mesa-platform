"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronRight, Upload, X, RefreshCw, AlertTriangle, GripVertical, BookOpen } from "lucide-react";

// ── Types ──────────────────────────────────────────────────────────────────

type Plan = {
  id: string; name: string; price_cents: number; currency: string;
  max_products: number | null; max_members: number | null;
  is_active: boolean; is_test: boolean; plan_code: string | null;
};

type SessionData = {
  id?: string;
  shop_name?: string | null;
  slug_candidate?: string | null;
  owner_email?: string | null;
  whatsapp?: string | null;
  instagram_url?: string | null;
  city?: string | null;
  address?: string | null;
  delivery_notes?: string | null;
  primary_color?: string | null;
  secondary_color?: string | null;
  bg_color?: string | null;
  currency?: string;
  timezone?: string;
  plan_id?: string | null;
  client_brief?: string | null;
  style_notes?: string | null;
  images?: ImageEntry[];
  status?: string;
  updated_at?: string;
};

type ImageEntry = {
  id: string;             // stable client-generated UUID
  filename: string;
  size_bytes: number;
  proc_path?: string;
  orig_path?: string;
  bucket?: string;
  dimensions?: { width: number; height: number; origWidth?: number; origHeight?: number };
  status: "pending" | "uploading" | "ready" | "error";
  error?: string;
  warning?: string;
  position: number;
  localUrl?: string;      // object URL for preview before upload
};

type RecentSession = {
  id: string; shop_name: string | null; slug_candidate: string | null;
  status: string; updated_at: string; images: unknown[];
};

interface WizardProps {
  plans: Plan[];
  initialSession: SessionData | null;
  recentSessions: RecentSession[];
  supabaseUrl: string;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

function slugify(name: string): string {
  return name.toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 63);
}

function formatDate(iso: string): string {
  try { return new Date(iso).toLocaleString("es", { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" }); }
  catch { return iso; }
}

function formatPrice(cents: number, currency: string): string {
  if (cents === 0) return "Gratis";
  try { return new Intl.NumberFormat("es", { style:"currency", currency, minimumFractionDigits:0 }).format(cents/100); }
  catch { return `${(cents/100).toFixed(2)} ${currency}`; }
}

// ── Step indicator ─────────────────────────────────────────────────────────

function StepNav({ step }: { step: number }) {
  const steps = ["Cliente y plan", "Fotos e info", "Resumen"];
  return (
    <div className="ccw-steps">
      {steps.map((label, i) => {
        const n = i + 1;
        const done = step > n; const active = step === n;
        return (
          <div key={label} className={`ccw-step${done?" ccw-step--done":""}${active?" ccw-step--active":""}`}>
            <span className="ccw-step-num">{done ? <Check size={13}/> : n}</span>
            <span className="ccw-step-label">{label}</span>
            {n < steps.length && <ChevronRight size={14} className="ccw-step-sep" />}
          </div>
        );
      })}
    </div>
  );
}

// ── Slug field with availability check ────────────────────────────────────

function SlugField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [status, setStatus] = useState<"idle"|"checking"|"ok"|"taken"|"invalid">("idle");
  const [reason, setReason] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function handleChange(v: string) {
    const slug = v.toLowerCase().replace(/[^a-z0-9-]/g, "");
    onChange(slug);
    clearTimeout(timer.current);
    if (!slug) { setStatus("idle"); return; }
    if (!SLUG_RE.test(slug)) { setStatus("invalid"); setReason("3–63 chars: minúsculas, dígitos y guiones."); return; }
    setStatus("checking");
    timer.current = setTimeout(async () => {
      try {
        const r = await fetch(`/api/admin/check-slug?slug=${encodeURIComponent(slug)}`);
        const j = await r.json() as { available: boolean; reason?: string };
        setStatus(j.available ? "ok" : "taken");
        setReason(j.reason ?? "");
      } catch { setStatus("idle"); }
    }, 500);
  }

  return (
    <div>
      <div style={{ position:"relative" }}>
        <input
          value={value}
          onChange={e => handleChange(e.target.value)}
          placeholder="nombre-de-la-tienda"
          className={`panel-input ccw-slug-input${status==="ok"?" ccw-slug-ok":status==="taken"||status==="invalid"?" ccw-slug-err":""}`}
        />
        <span className="ccw-slug-suffix">.wacatalogo.com</span>
      </div>
      {status === "checking" && <p className="ccw-field-hint">Verificando disponibilidad…</p>}
      {status === "ok"       && <p className="ccw-field-hint ccw-hint-ok">✓ Disponible</p>}
      {status === "taken"    && <p className="ccw-field-hint ccw-hint-err">{reason || "No disponible."}</p>}
      {status === "invalid"  && <p className="ccw-field-hint ccw-hint-err">{reason}</p>}
    </div>
  );
}

// ── Image drop zone & thumbnail grid ──────────────────────────────────────

function ImageZone({
  sessionId,
  images,
  onImagesChange,
  bgColor,
}: {
  sessionId: string;
  images: ImageEntry[];
  onImagesChange: (imgs: ImageEntry[]) => void;
  bgColor: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [dragIdx, setDragIdx] = useState<number|null>(null);

  async function uploadFile(img: ImageEntry, file: File) {
    // Set uploading state
    onImagesChange(images.map(i => i.id === img.id ? { ...i, status: "uploading" } : i));

    const fd = new FormData();
    fd.append("file", file);
    fd.append("image_id", img.id);

    try {
      const r = await fetch(`/api/admin/sessions/${sessionId}/upload`, { method: "POST", body: fd });
      const j = await r.json() as { imageId?: string; procPath?: string; origPath?: string; dimensions?: object; savedBytes?: number; warning?: string; error?: string };
      if (!r.ok || j.error) {
        onImagesChange(images.map(i => i.id === img.id ? { ...i, status:"error", error: j.error ?? "Error desconocido." } : i));
        return;
      }
      onImagesChange(images.map(i => i.id === img.id ? {
        ...i, status:"ready",
        proc_path: j.procPath, orig_path: j.origPath,
        dimensions: j.dimensions as ImageEntry["dimensions"],
        warning: j.warning,
      } : i));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Error de red.";
      onImagesChange(images.map(i => i.id === img.id ? { ...i, status:"error", error: msg } : i));
    }
  }

  const addFiles = useCallback((files: File[]) => {
    const newEntries: ImageEntry[] = files.map((f, fi) => ({
      id: crypto.randomUUID(),
      filename: f.name,
      size_bytes: f.size,
      status: "pending",
      position: images.length + fi,
      localUrl: URL.createObjectURL(f),
    }));
    const updated = [...images, ...newEntries];
    onImagesChange(updated);
    // Start uploads one at a time (sequential per file, parallel across files)
    newEntries.forEach((entry, i) => uploadFile(entry, files[i]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [images, sessionId, bgColor]);

  function handleRetry(img: ImageEntry) {
    // Re-trigger upload from input — user picks the file again.
    // We flag the entry as pending so the UI reflects the retry.
    onImagesChange(images.map(i => i.id === img.id ? { ...i, status:"pending", error:undefined } : i));
    // Can't re-upload without the file object — prompt user via input.
    inputRef.current?.click();
  }

  function handleRemove(id: string) {
    const updated = images.filter(i => i.id !== id).map((img, fi) => ({ ...img, position: fi }));
    onImagesChange(updated);
  }

  // Drag-to-reorder
  function handleDragStart(idx: number) { setDragIdx(idx); }
  function handleDragOver(e: React.DragEvent, idx: number) {
    e.preventDefault();
    if (dragIdx === null || dragIdx === idx) return;
    const reordered = [...images];
    const [moved] = reordered.splice(dragIdx, 1);
    reordered.splice(idx, 0, moved);
    onImagesChange(reordered.map((img, fi) => ({ ...img, position: fi })));
    setDragIdx(idx);
  }
  function handleDragEnd() { setDragIdx(null); }

  return (
    <div>
      <div
        className={`ccw-dropzone${over?" ccw-dropzone--over":""}`}
        onDragOver={e => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={e => {
          e.preventDefault(); setOver(false);
          const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith("image/"));
          if (files.length) addFiles(files);
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        aria-label="Área de carga de imágenes"
        onKeyDown={e => { if (e.key === "Enter" || e.key === " ") inputRef.current?.click(); }}
      >
        <Upload size={28} className="ccw-dz-icon" />
        <p className="ccw-dz-title">Arrastra las fotos aquí o haz clic para elegir</p>
        <p className="ccw-dz-hint">JPEG, PNG o WebP · Hasta 15 MB por archivo · Sin límite de archivos en esta fase</p>
        <input
          ref={inputRef} type="file" multiple accept="image/jpeg,image/png,image/webp"
          style={{ display:"none" }}
          onChange={e => { const files = Array.from(e.target.files ?? []); if (files.length) addFiles(files); e.target.value = ""; }}
        />
      </div>

      {images.length > 0 && (
        <div className="ccw-thumbgrid">
          {images.map((img, idx) => (
            <div
              key={img.id}
              className={`ccw-thumb${img.status==="error"?" ccw-thumb--error":""}`}
              draggable
              onDragStart={() => handleDragStart(idx)}
              onDragOver={e => handleDragOver(e, idx)}
              onDragEnd={handleDragEnd}
              title={img.filename}
            >
              <span className="ccw-thumb-pos">{idx + 1}</span>
              <GripVertical size={12} className="ccw-thumb-grip" aria-hidden />

              {img.localUrl && img.status !== "error" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={img.localUrl} alt={img.filename} className="ccw-thumb-img" />
              )}
              {img.status === "uploading" && (
                <div className="ccw-thumb-overlay"><RefreshCw size={16} className="ccw-spin" /></div>
              )}
              {img.status === "error" && (
                <div className="ccw-thumb-overlay ccw-thumb-err-ov">
                  <AlertTriangle size={16} />
                  <span>{img.error}</span>
                </div>
              )}
              {img.status === "ready" && img.warning && (
                <div className="ccw-thumb-warn" title={img.warning}>⚠</div>
              )}

              <div className="ccw-thumb-footer">
                <span className="ccw-thumb-name">{img.filename}</span>
                {img.status === "error" && (
                  <button type="button" className="ccw-thumb-retry" onClick={() => handleRetry(img)}
                    title="Reintentar">↺</button>
                )}
                <button type="button" className="ccw-thumb-remove" onClick={() => handleRemove(img.id)}
                  aria-label={`Eliminar ${img.filename}`}>
                  <X size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {images.length > 0 && (
        <p className="ccw-field-hint" style={{ marginTop: 8 }}>
          {images.filter(i => i.status === "ready").length} de {images.length} procesadas
          {images.filter(i => i.status === "error").length > 0 &&
            ` · ${images.filter(i=>i.status==="error").length} con error`}
        </p>
      )}
    </div>
  );
}

// ── Main wizard ────────────────────────────────────────────────────────────

export function CatalogCreatorWizard({ plans, initialSession, recentSessions, supabaseUrl }: WizardProps) {
  void supabaseUrl;
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");

  // Session state
  const [sessionId, setSessionId] = useState<string | null>(initialSession?.id ?? null);
  const [lastSaved, setLastSaved] = useState<string>(initialSession?.updated_at ?? "");

  // Step 1 fields
  const [shopName, setShopName]         = useState(initialSession?.shop_name ?? "");
  const [slug, setSlug]                 = useState(initialSession?.slug_candidate ?? "");
  const [slugEdited, setSlugEdited]     = useState(false);
  const [ownerEmail, setOwnerEmail]     = useState(initialSession?.owner_email ?? "");
  const [whatsapp, setWhatsapp]         = useState(initialSession?.whatsapp ?? "");
  const [instagram, setInstagram]       = useState(initialSession?.instagram_url ?? "");
  const [city, setCity]                 = useState(initialSession?.city ?? "");
  const [address, setAddress]           = useState(initialSession?.address ?? "");
  const [deliveryNotes, setDeliveryNotes] = useState(initialSession?.delivery_notes ?? "");
  const [primaryColor, setPrimaryColor] = useState(initialSession?.primary_color ?? "#703BE6");
  const [bgColor, setBgColor]           = useState(initialSession?.bg_color ?? "#ffffff");
  const [currency, setCurrency]         = useState(initialSession?.currency ?? "USD");
  const [timezone, setTimezone]         = useState(initialSession?.timezone ?? "America/Caracas");
  const [planId, setPlanId]             = useState(initialSession?.plan_id ?? "");

  // Step 2 fields
  const [images, setImages]             = useState<ImageEntry[]>(
    Array.isArray(initialSession?.images) ? (initialSession.images as ImageEntry[]) : []
  );
  const [clientBrief, setClientBrief]   = useState(initialSession?.client_brief ?? "");
  const [styleNotes, setStyleNotes]     = useState(initialSession?.style_notes ?? "");

  // Auto-generate slug from name (while not manually edited)
  useEffect(() => {
    if (!slugEdited && shopName) setSlug(slugify(shopName));
  }, [shopName, slugEdited]);

  // Auto-save on images change (debounced)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (!sessionId) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void saveSession(), 2000);
    return () => clearTimeout(saveTimer.current);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [images]);

  function buildPayload() {
    return {
      shop_name: shopName || null,
      slug_candidate: slug || null,
      owner_email: ownerEmail || null,
      whatsapp: whatsapp || null,
      instagram_url: instagram || null,
      city: city || null,
      address: address || null,
      delivery_notes: deliveryNotes || null,
      primary_color: primaryColor || null,
      bg_color: bgColor || null,
      currency,
      timezone,
      plan_id: planId || null,
      client_brief: clientBrief || null,
      style_notes: styleNotes || null,
      images,
    };
  }

  async function saveSession(): Promise<string | null> {
    setSaving(true);
    setSaveMsg("");
    try {
      if (!sessionId) {
        const r = await fetch("/api/admin/sessions", { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(buildPayload()) });
        const j = await r.json() as { session?: { id: string; updated_at: string }; error?: string };
        if (!r.ok || j.error) { setSaveMsg(`Error: ${j.error}`); return null; }
        const id = j.session!.id;
        setSessionId(id);
        setLastSaved(j.session!.updated_at ?? new Date().toISOString());
        router.replace(`/admin/catalogo-nuevo?session=${id}`, { scroll: false });
        return id;
      } else {
        const r = await fetch(`/api/admin/sessions/${sessionId}`, { method:"PATCH", headers:{"Content-Type":"application/json"}, body: JSON.stringify(buildPayload()) });
        const j = await r.json() as { session?: { updated_at: string }; error?: string };
        if (!r.ok || j.error) { setSaveMsg(`Error: ${j.error}`); return null; }
        setLastSaved(j.session?.updated_at ?? new Date().toISOString());
        return sessionId;
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleNext() {
    const id = await saveSession();
    if (id) setStep(s => s + 1);
  }

  function handleBack() { setStep(s => s - 1); }

  const imagesReady = images.filter(i => i.status === "ready").length;
  const imagesTotal = images.length;
  const hasErrors   = images.some(i => i.status === "error");

  const activePlans = plans.filter(p => p.is_active && !p.is_test);
  const selectedPlan = activePlans.find(p => p.id === planId);

  return (
    <div className="ccw-root">
      {/* Header */}
      <div className="panel-page-header">
        <div>
          <h1 className="panel-page-title">Creador de catálogos</h1>
          <p className="panel-page-desc">
            Prepara un catálogo paso a paso sin crear la tienda pública hasta que esté listo.
          </p>
        </div>
        {lastSaved && (
          <p className="ccw-save-status">
            {saving ? "Guardando…" : `Guardado ${formatDate(lastSaved)}`}
          </p>
        )}
      </div>

      <div className="panel-content">
        <StepNav step={step} />

        {/* ── PASO 1: CLIENTE Y PLAN ─────────────────────────── */}
        {step === 1 && (
          <div className="ccw-layout">
            <div className="ccw-main">

              {/* Resume existing sessions */}
              {!sessionId && recentSessions.length > 0 && (
                <div className="dashboard-card" style={{ marginBottom: 20 }}>
                  <h2 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>Sesiones en curso</h2>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {recentSessions.map(s => (
                      <a key={s.id} href={`/admin/catalogo-nuevo?session=${s.id}`}
                        className="ccw-session-row">
                        <span className="ccw-session-name">{s.shop_name || "(sin nombre)"}</span>
                        <span className="ccw-session-slug">{s.slug_candidate ?? ""}</span>
                        <span className="ccw-session-date">{formatDate(s.updated_at)}</span>
                        <span className="ccw-session-imgs">{(Array.isArray(s.images) ? s.images : []).length} fotos</span>
                        <span className={`order-status-badge badge-${s.status === "ready" ? "ready" : "accepted"}`}>{s.status}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {/* Identity */}
              <div className="dashboard-card" style={{ marginBottom: 20 }}>
                <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 20 }}>Datos del cliente</h2>
                <div className="ccw-fields">
                  <div className="field ccw-field-full">
                    <label>Nombre comercial *</label>
                    <input value={shopName} onChange={e => setShopName(e.target.value)}
                      placeholder="Ej. Pulseras Aurora" />
                  </div>

                  <div className="field">
                    <label>Slug / subdominio *</label>
                    <SlugField value={slug} onChange={v => { setSlug(v); setSlugEdited(true); }} />
                  </div>

                  <div className="field">
                    <label>Correo del propietario</label>
                    <input type="email" value={ownerEmail} onChange={e => setOwnerEmail(e.target.value)}
                      placeholder="propietario@ejemplo.com" />
                    <span className="caption">Para vincular acceso al panel (fase posterior).</span>
                  </div>

                  <div className="field">
                    <label>WhatsApp</label>
                    <input value={whatsapp} onChange={e => setWhatsapp(e.target.value)}
                      placeholder="584121234567" />
                  </div>

                  <div className="field">
                    <label>Instagram</label>
                    <input value={instagram} onChange={e => setInstagram(e.target.value)}
                      placeholder="https://instagram.com/tienda" />
                  </div>

                  <div className="field">
                    <label>Ciudad</label>
                    <input value={city} onChange={e => setCity(e.target.value)} placeholder="Caracas" />
                  </div>

                  <div className="field ccw-field-full">
                    <label>Dirección / ubicación</label>
                    <input value={address} onChange={e => setAddress(e.target.value)}
                      placeholder="Ej. Centro Comercial Sambil, local B-12" />
                  </div>

                  <div className="field ccw-field-full">
                    <label>Notas de entrega</label>
                    <textarea value={deliveryNotes} onChange={e => setDeliveryNotes(e.target.value)}
                      rows={2} placeholder="Delivery en Caracas, envíos a todo el país, etc." />
                  </div>
                </div>
              </div>

              {/* Identity / colors */}
              <div className="dashboard-card" style={{ marginBottom: 20 }}>
                <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 20 }}>Identidad visual</h2>
                <div className="ccw-fields">
                  <div className="field">
                    <label>Color principal</label>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <input type="color" value={primaryColor} onChange={e => setPrimaryColor(e.target.value)}
                        style={{ width: 44, height: 36, padding: 2, border: "1px solid var(--border)", borderRadius: 6, cursor: "pointer" }} />
                      <input value={primaryColor} onChange={e => setPrimaryColor(e.target.value)}
                        placeholder="#703BE6" style={{ flex: 1 }} />
                    </div>
                  </div>
                  <div className="field">
                    <label>Color de fondo del catálogo</label>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <input type="color" value={bgColor} onChange={e => setBgColor(e.target.value)}
                        style={{ width: 44, height: 36, padding: 2, border: "1px solid var(--border)", borderRadius: 6, cursor: "pointer" }} />
                      <input value={bgColor} onChange={e => setBgColor(e.target.value)}
                        placeholder="#ffffff" style={{ flex: 1 }} />
                    </div>
                  </div>
                  <div className="field">
                    <label>Moneda</label>
                    <select value={currency} onChange={e => setCurrency(e.target.value)}>
                      {["USD","EUR","VES","COP","MXN","PEN","GBP"].map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label>Zona horaria</label>
                    <select value={timezone} onChange={e => setTimezone(e.target.value)}>
                      {["America/Caracas","America/Bogota","America/Lima","America/Santiago",
                        "America/Mexico_City","America/New_York","America/Los_Angeles","UTC"]
                        .map(tz => <option key={tz} value={tz}>{tz}</option>)}
                    </select>
                  </div>
                </div>
              </div>

              {/* Plan */}
              <div className="dashboard-card">
                <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>Plan contratado</h2>
                <p style={{ fontSize: 12, color: "var(--muted)", marginBottom: 20 }}>
                  Seleccionar un plan no registra un pago ni activa la suscripción automáticamente.
                </p>
                <div className="ccw-plans">
                  {activePlans.length === 0 && (
                    <p style={{ fontSize: 13, color: "var(--muted)" }}>No hay planes activos. Crea uno en <a href="/admin/planes" className="text-link">Planes</a>.</p>
                  )}
                  {activePlans.map(p => (
                    <label key={p.id}
                      className={`ccw-plan-option${planId === p.id ? " ccw-plan-option--selected" : ""}`}>
                      <input type="radio" name="plan" value={p.id} checked={planId === p.id}
                        onChange={() => setPlanId(p.id)} />
                      <div className="ccw-plan-info">
                        <span className="ccw-plan-name">{p.name}</span>
                        <span className="ccw-plan-meta">
                          {formatPrice(p.price_cents, p.currency)}/mes
                          {p.max_products != null && ` · ${p.max_products} productos`}
                        </span>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            {/* Sidebar summary */}
            <aside className="ccw-side">
              <div className="dashboard-card">
                <h3 style={{ fontSize: 13, fontWeight: 600, marginBottom: 16 }}>Resumen</h3>
                {shopName && <p style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>{shopName}</p>}
                {slug && <p style={{ fontSize: 11, color: "var(--muted)", marginBottom: 12 }}>{slug}.wacatalogo.com</p>}
                {selectedPlan && (
                  <div style={{ background: "var(--soft)", borderRadius: 8, padding: "10px 12px", fontSize: 12 }}>
                    <span style={{ fontWeight: 600 }}>{selectedPlan.name}</span>
                    <span style={{ color: "var(--muted)", marginLeft: 8 }}>
                      {formatPrice(selectedPlan.price_cents, selectedPlan.currency)}/mes
                    </span>
                    {selectedPlan.max_products != null && (
                      <p style={{ color: "var(--muted)", marginTop: 4 }}>Hasta {selectedPlan.max_products} productos</p>
                    )}
                  </div>
                )}
                {primaryColor && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, fontSize: 12 }}>
                    <div style={{ width: 20, height: 20, borderRadius: 4, background: primaryColor, border: "1px solid var(--border)" }} />
                    <span>{primaryColor}</span>
                  </div>
                )}
                {!sessionId && (
                  <p style={{ fontSize: 11, color: "var(--muted)", marginTop: 16 }}>
                    La sesión se guarda al continuar. No crea una tienda pública.
                  </p>
                )}
              </div>
            </aside>
          </div>
        )}

        {/* ── PASO 2: FOTOS E INFO ───────────────────────────── */}
        {step === 2 && sessionId && (
          <div className="ccw-layout">
            <div className="ccw-main">
              <div className="dashboard-card" style={{ marginBottom: 20 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
                  <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>Fotos del cliente</h2>
                  <span className={`order-status-badge ${imagesReady === imagesTotal && imagesTotal > 0 ? "badge-ready" : "badge-accepted"}`}>
                    {imagesReady}/{imagesTotal} listas
                  </span>
                </div>
                <ImageZone
                  sessionId={sessionId}
                  images={images}
                  onImagesChange={setImages}
                  bgColor={bgColor}
                />
                {hasErrors && (
                  <div className="auth-error" role="alert" style={{ marginTop: 12 }}>
                    Algunas imágenes tienen error. Puedes reintentarlas individualmente.
                  </div>
                )}
              </div>

              <div className="dashboard-card" style={{ marginBottom: 20 }}>
                <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>Texto del cliente</h2>
                <p style={{ fontSize: 12, color: "var(--muted)", marginBottom: 12 }}>
                  Pega el mensaje completo: nombres, precios, colores, tallas, variantes. La IA lo interpretará en la siguiente fase.
                </p>
                <div className="field">
                  <label>Mensaje / catálogo del cliente</label>
                  <textarea value={clientBrief} onChange={e => setClientBrief(e.target.value)}
                    rows={8} placeholder="Pulsera negra $15&#10;Pulsera roja $15&#10;Combo 2x1 $25&#10;..." />
                </div>
                <div className="field" style={{ marginTop: 12 }}>
                  <label>Instrucciones de estilo (opcional)</label>
                  <textarea value={styleNotes} onChange={e => setStyleNotes(e.target.value)}
                    rows={3} placeholder="Ej. descripciones cortas, tono elegante, no inventar garantías" />
                </div>
              </div>
            </div>

            <aside className="ccw-side">
              <div className="dashboard-card">
                <h3 style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>Estado de fotos</h3>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {[
                    { label: "Procesadas", count: images.filter(i=>i.status==="ready").length, color: "var(--green, #2e7d32)" },
                    { label: "En proceso", count: images.filter(i=>i.status==="uploading"||i.status==="pending").length, color: "#f59e0b" },
                    { label: "Con error",  count: images.filter(i=>i.status==="error").length, color: "#dc2626" },
                  ].map(r => (
                    <div key={r.label} style={{ display:"flex", justifyContent:"space-between", fontSize: 12 }}>
                      <span style={{ color: "var(--muted)" }}>{r.label}</span>
                      <span style={{ fontWeight: 600, color: r.count > 0 ? r.color : "var(--muted)" }}>{r.count}</span>
                    </div>
                  ))}
                </div>
                {images.some(i => i.warning) && (
                  <div style={{ marginTop: 12, padding: "8px 10px", background: "#fef3c7", borderRadius: 8, fontSize: 11, color: "#92400e" }}>
                    <strong>⚠ Fotos con baja resolución</strong>
                    <p style={{ margin: "4px 0 0" }}>Ampliar no recupera detalle ausente. Se subirán tal como están.</p>
                  </div>
                )}
                <div style={{ marginTop: 16, padding: "10px 12px", background: "var(--soft)", borderRadius: 8, fontSize: 11, color: "var(--muted)" }}>
                  <BookOpen size={12} style={{ display: "inline", marginRight: 4 }} />
                  Las fotos se procesan individualmente. Un error no bloquea las demás. Los originales se guardan para revisión.
                </div>
              </div>
            </aside>
          </div>
        )}

        {/* ── PASO 3: RESUMEN ───────────────────────────────── */}
        {step === 3 && (
          <div className="ccw-layout">
            <div className="ccw-main">
              <div className="dashboard-card" style={{ marginBottom: 20 }}>
                <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 20 }}>Resumen de la sesión</h2>

                <div className="ccw-summary">
                  <div className="ccw-summary-row"><span>Tienda</span><strong>{shopName || "—"}</strong></div>
                  <div className="ccw-summary-row"><span>Slug</span><strong>{slug || "—"}.wacatalogo.com</strong></div>
                  <div className="ccw-summary-row"><span>Propietario</span><strong>{ownerEmail || "Pendiente"}</strong></div>
                  <div className="ccw-summary-row"><span>WhatsApp</span><strong>{whatsapp || "—"}</strong></div>
                  <div className="ccw-summary-row"><span>Moneda</span><strong>{currency}</strong></div>
                  <div className="ccw-summary-row"><span>Plan</span><strong>{selectedPlan?.name ?? "Sin asignar"}</strong></div>
                  <div className="ccw-summary-row"><span>Fotos procesadas</span>
                    <strong style={{ color: imagesReady === imagesTotal && imagesTotal > 0 ? "var(--green, #2e7d32)" : "inherit" }}>
                      {imagesReady} / {imagesTotal}
                    </strong>
                  </div>
                  <div className="ccw-summary-row"><span>Texto del cliente</span>
                    <strong>{clientBrief.trim() ? `${clientBrief.trim().slice(0,40)}…` : "Sin texto"}</strong>
                  </div>
                </div>

                <div style={{ marginTop: 24, padding: "16px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 10, fontSize: 13 }}>
                  <p style={{ fontWeight: 600, marginBottom: 6, color: "#15803d" }}>Sesión guardada correctamente</p>
                  <p style={{ color: "#166534", margin: 0 }}>
                    La sesión queda disponible para retomar desde "Creador de catálogos". La tienda pública no se crea hasta que completes la revisión de fichas y ejecutes la publicación (fases 2 y 3).
                  </p>
                </div>

                <div style={{ marginTop: 20, padding: "14px 16px", background: "var(--soft)", borderRadius: 10, fontSize: 12, color: "var(--muted)" }}>
                  <strong>Próximas fases (no disponibles aún):</strong>
                  <ul style={{ margin: "8px 0 0", paddingLeft: 20, lineHeight: 1.8 }}>
                    <li>Interpretación con IA: propuesta automática de fichas de producto</li>
                    <li>Revisión editable: confirmar, ajustar y agrupar fichas</li>
                    <li>Vista previa y publicación: crear catálogo en borrador y publicar</li>
                  </ul>
                </div>
              </div>
            </div>

            <aside className="ccw-side">
              <div className="dashboard-card">
                <h3 style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>Sesión</h3>
                <p style={{ fontSize: 11, color: "var(--muted)", wordBreak: "break-all" }}>{sessionId}</p>
                {lastSaved && (
                  <p style={{ fontSize: 11, color: "var(--muted)", marginTop: 8 }}>
                    Última actualización: {formatDate(lastSaved)}
                  </p>
                )}
                <a href="/admin/catalogo-nuevo" className="button secondary small" style={{ marginTop: 16, display: "block", textAlign: "center", textDecoration: "none" }}>
                  Crear nueva sesión
                </a>
              </div>
            </aside>
          </div>
        )}

        {/* Footer navigation */}
        {saveMsg && (
          <div className="auth-error" role="alert" style={{ marginBottom: 12 }}>{saveMsg}</div>
        )}

        <div className="ccw-footer">
          {step > 1 && (
            <button type="button" className="button secondary" onClick={handleBack}>
              Atrás
            </button>
          )}
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            {step < 3 && (
              <button type="button" className="button secondary small" onClick={() => void saveSession()}
                disabled={saving}>
                {saving ? "Guardando…" : "Guardar progreso"}
              </button>
            )}
            {step === 1 && (
              <button type="button" className="button" onClick={() => void handleNext()}
                disabled={saving || !shopName.trim()}>
                {saving ? "Guardando…" : "Continuar a fotos"} →
              </button>
            )}
            {step === 2 && (
              <button type="button" className="button" onClick={() => void handleNext()} disabled={saving}>
                {saving ? "Guardando…" : "Ver resumen"} →
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
