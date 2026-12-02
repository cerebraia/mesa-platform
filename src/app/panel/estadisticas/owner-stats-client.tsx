"use client";

// Owner stats client — shows catalog traffic, top products, WA clicks and sources.
// Fetches /api/analytics/stats which enforces restaurant isolation server-side.

import { useState, useEffect, useCallback } from "react";

type Summary   = { catalog_views: number; sessions: number; wa_clicks: number; wa_click_rate: number | null; product_views: number; mobile_pct: number };
type TimeRow   = { date: string; catalog_views: number; wa_clicks: number; sessions: number };
type ProdRow   = { product_id: string; product_name: string | null; views: number };
type SrcRow    = { utm_source: string | null; utm_medium: string | null; sessions: number };
type StatsPayload = { summary: Summary; prev_summary: Summary; time_series: TimeRow[]; top_products: ProdRow[]; top_sources: SrcRow[] };

type Preset = "today" | "7d" | "30d" | "custom";

function todayCaracas() {
  const d = new Date(); d.setUTCHours(d.getUTCHours() - 4);
  return d.toISOString().slice(0, 10);
}
function daysAgo(n: number) {
  const d = new Date(); d.setUTCHours(d.getUTCHours() - 4); d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

function MetricCard({ label, value, prev, suffix = "" }: { label: string; value: number; prev: number; suffix?: string }) {
  const delta = prev > 0 ? Math.round(((value - prev) / prev) * 100) : null;
  const color = delta == null ? "#888" : delta >= 0 ? "#16a34a" : "#dc2626";
  return (
    <div className="dashboard-card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={{ fontSize: 11, color: "#667085", textTransform: "uppercase", letterSpacing: ".5px" }}>{label}</span>
      <span style={{ fontSize: 26, fontWeight: 700, color: "#202337" }}>{value.toLocaleString()}{suffix}</span>
      {delta !== null && (
        <span style={{ fontSize: 11, color, fontWeight: 600 }}>
          {delta >= 0 ? `+${delta}` : delta}% vs período anterior
        </span>
      )}
    </div>
  );
}

export function OwnerStatsClient({ restaurantId }: { restaurantId: string }) {
  const [preset,  setPreset]  = useState<Preset>("7d");
  const [from,    setFrom]    = useState(daysAgo(6));
  const [to,      setTo]      = useState(todayCaracas());
  const [data,    setData]    = useState<StatsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState<string | null>(null);

  const fetchStats = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await fetch(`/api/analytics/stats?from=${from}&to=${to}`);
      if (!res.ok) throw new Error(await res.text());
      setData(await res.json() as StatsPayload);
    } catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, [from, to]);

  useEffect(() => { fetchStats(); }, [fetchStats]);
  void restaurantId; // server enforces the filter

  function applyPreset(p: Preset) {
    setPreset(p);
    const t = todayCaracas();
    if (p === "today") { setFrom(t); setTo(t); }
    if (p === "7d")    { setFrom(daysAgo(6)); setTo(t); }
    if (p === "30d")   { setFrom(daysAgo(29)); setTo(t); }
  }

  async function exportCsv() {
    const res  = await fetch(`/api/analytics/stats?from=${from}&to=${to}&export=1`);
    const text = await res.text();
    const a    = document.createElement("a");
    a.href     = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
    a.download = `estadisticas_${from}_${to}.csv`;
    a.click();
  }

  const s  = data?.summary;
  const ps = data?.prev_summary;

  return (
    <div>
      {/* Controls */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 20, marginTop: 8 }}>
        {(["today","7d","30d","custom"] as Preset[]).map((p) => (
          <button key={p} onClick={() => applyPreset(p)}
            style={{
              padding: "6px 14px", borderRadius: 8, fontSize: 12, cursor: "pointer",
              background: preset === p ? "#703BE6" : "#F6F7FB",
              color: preset === p ? "#fff" : "#202337",
              border: "1px solid " + (preset === p ? "#703BE6" : "#E5E7EB"),
            }}>
            {p === "today" ? "Hoy" : p === "7d" ? "7 días" : p === "30d" ? "30 días" : "Personalizado"}
          </button>
        ))}
        {preset === "custom" && (
          <>
            <input type="date" value={from} max={to}
              onChange={(e) => setFrom(e.target.value)}
              style={{ fontSize: 12, border: "1px solid #E5E7EB", borderRadius: 6, padding: "4px 8px" }} />
            <input type="date" value={to} min={from} max={todayCaracas()}
              onChange={(e) => setTo(e.target.value)}
              style={{ fontSize: 12, border: "1px solid #E5E7EB", borderRadius: 6, padding: "4px 8px" }} />
          </>
        )}
        <button onClick={exportCsv} disabled={!data}
          style={{ padding: "6px 14px", borderRadius: 8, fontSize: 12, cursor: "pointer", border: "1px solid #E5E7EB", background: "#F6F7FB" }}>
          Exportar CSV
        </button>
      </div>

      {error && (
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 8, padding: "10px 14px", marginBottom: 16 }}>
          <span style={{ color: "#c62828", fontSize: 13, flex: 1 }}>{error}</span>
          <button onClick={fetchStats} style={{ padding: "5px 12px", borderRadius: 6, fontSize: 12, cursor: "pointer", border: "1px solid #c62828", background: "#c62828", color: "#fff", flexShrink: 0 }}>
            Reintentar
          </button>
        </div>
      )}
      {loading && !data && <p style={{ color: "#667085", fontSize: 13 }}>Cargando…</p>}

      {s && ps && (
        <>
          {/* Summary */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 16, marginBottom: 20 }}>
            <MetricCard label="Vistas de catálogo"  value={s.catalog_views}  prev={ps.catalog_views} />
            <MetricCard label="Sesiones estimadas"  value={s.sessions}       prev={ps.sessions} />
            <MetricCard label="Clics en WhatsApp"   value={s.wa_clicks}      prev={ps.wa_clicks} />
            <MetricCard label="Tasa WA / catálogo"  value={s.wa_click_rate ?? 0} prev={ps.wa_click_rate ?? 0} suffix="%" />
            <MetricCard label="Vistas de producto"  value={s.product_views}  prev={ps.product_views} />
            <MetricCard label="Desde móvil"         value={s.mobile_pct}     prev={ps.mobile_pct} suffix="%" />
          </div>

          <p style={{ fontSize: 11, color: "#9CA3AF", marginBottom: 20 }}>
            Sesiones estimadas = IDs de sesión distintos (sessionStorage, se renueva al cerrar pestaña).
            Tasa WA = clics WhatsApp ÷ vistas de catálogo × 100.
          </p>

          {/* Time series */}
          {data!.time_series.length > 0 && (
            <div className="dashboard-card" style={{ marginBottom: 20 }}>
              <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Por día</h2>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid #E5E7EB" }}>
                      {["Fecha","Vistas","Clics WA","Sesiones"].map((h) => (
                        <th key={h} style={{ padding: "5px 10px", textAlign: "left", fontSize: 11, color: "#667085", textTransform: "uppercase", fontWeight: 600 }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data!.time_series.map((r) => (
                      <tr key={r.date} style={{ borderBottom: "1px solid #F6F7FB" }}>
                        <td style={{ padding: "5px 10px" }}>{r.date}</td>
                        <td style={{ padding: "5px 10px" }}>{r.catalog_views}</td>
                        <td style={{ padding: "5px 10px" }}>{r.wa_clicks}</td>
                        <td style={{ padding: "5px 10px" }}>{r.sessions}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Top products */}
          {data!.top_products.length > 0 && (
            <div className="dashboard-card" style={{ marginBottom: 20 }}>
              <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Productos más vistos</h2>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid #E5E7EB" }}>
                    {["Producto","Vistas"].map((h) => (
                      <th key={h} style={{ padding: "5px 10px", textAlign: "left", fontSize: 11, color: "#667085", textTransform: "uppercase", fontWeight: 600 }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data!.top_products.map((r) => (
                    <tr key={r.product_id} style={{ borderBottom: "1px solid #F6F7FB" }}>
                      <td style={{ padding: "5px 10px" }}>{r.product_name ?? r.product_id.slice(0, 8)}</td>
                      <td style={{ padding: "5px 10px" }}>{r.views}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Sources */}
          {data!.top_sources.length > 0 && (
            <div className="dashboard-card">
              <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Fuentes de tráfico</h2>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid #E5E7EB" }}>
                    {["Fuente","Medio","Sesiones"].map((h) => (
                      <th key={h} style={{ padding: "5px 10px", textAlign: "left", fontSize: 11, color: "#667085", textTransform: "uppercase", fontWeight: 600 }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data!.top_sources.map((r, i) => (
                    <tr key={i} style={{ borderBottom: "1px solid #F6F7FB" }}>
                      <td style={{ padding: "5px 10px" }}>{r.utm_source ?? "(directo/desconocido)"}</td>
                      <td style={{ padding: "5px 10px" }}>{r.utm_medium ?? "—"}</td>
                      <td style={{ padding: "5px 10px" }}>{r.sessions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data!.time_series.length === 0 && (
            <div className="dashboard-card" style={{ textAlign: "center", color: "#667085", padding: "32px 24px" }}>
              <p style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>Aún no hay datos para este período</p>
              <p style={{ fontSize: 13 }}>
                Las estadísticas se acumulan desde la activación de la medición.
                Genera una visita al catálogo para ver los primeros datos.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
