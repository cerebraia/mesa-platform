"use client";

// Admin stats client component.
// Fetches analytics data server-side via fetch('/api/analytics/stats').
// Renders summary cards, time series, by-restaurant table, sources, devices.
// All dates displayed in America/Caracas (UTC-4).

import { useState, useEffect, useCallback } from "react";

// ── Types ─────────────────────────────────────────────────────────────────────

type Summary = {
  page_views: number; sessions: number; wa_clicks: number;
  wa_click_rate: number | null; catalog_views: number; product_views: number;
  mobile_pct: number;
};
type TimeRow  = { date: string; catalog_views: number; wa_clicks: number; sessions: number };
type BizRow   = { restaurant_id: string; restaurant_name: string | null; slug: string | null; catalog_views: number; wa_clicks: number; sessions: number };
type SrcRow   = { utm_source: string | null; utm_medium: string | null; sessions: number };

type StatsPayload = {
  summary:        Summary;
  prev_summary:   Summary;
  time_series:    TimeRow[];
  by_restaurant:  BizRow[];
  top_sources:    SrcRow[];
};

// ── Date helpers ──────────────────────────────────────────────────────────────

function todayCaracas(): string {
  const d = new Date();
  d.setUTCHours(d.getUTCHours() - 4);
  return d.toISOString().slice(0, 10);
}

function daysAgo(n: number): string {
  const d = new Date();
  d.setUTCHours(d.getUTCHours() - 4);
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function pct(a: number, b: number): string {
  if (b === 0) return "—";
  const delta = ((a - b) / b) * 100;
  const sign  = delta >= 0 ? "+" : "";
  return `${sign}${delta.toFixed(0)}%`;
}

function deltaColor(a: number, b: number): string {
  if (b === 0) return "#888";
  return a >= b ? "#16a34a" : "#dc2626";
}

// ── Sparkline ─────────────────────────────────────────────────────────────────

function Sparkline({ data, color = "#703BE6" }: { data: number[]; color?: string }) {
  if (data.length < 2) return null;
  const max  = Math.max(...data);
  const min  = Math.min(...data);
  const range = max - min || 1;
  const W = 120; const H = 32;
  const pts = data.map((v, i) => {
    const x = (i / (data.length - 1)) * W;
    const y = H - ((v - min) / range) * H;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");

  return (
    <svg width={W} height={H} style={{ overflow: "visible" }}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.8"
        strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

// ── Card ──────────────────────────────────────────────────────────────────────

function StatCard({ label, value, prev, suffix = "", sparkData }: {
  label: string; value: number; prev: number; suffix?: string; sparkData?: number[];
}) {
  const delta = pct(value, prev);
  const color = deltaColor(value, prev);
  return (
    <div className="dashboard-card" style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 160 }}>
      <span style={{ fontSize: 11, color: "#667085", textTransform: "uppercase", letterSpacing: ".5px" }}>{label}</span>
      <span style={{ fontSize: 28, fontWeight: 700, color: "#202337", lineHeight: 1 }}>
        {value.toLocaleString()}{suffix}
      </span>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
        <span style={{ fontSize: 11, color, fontWeight: 600 }}>
          {prev === 0 ? "sin datos previos" : `${delta} vs período ant.`}
        </span>
        {sparkData && <Sparkline data={sparkData} />}
      </div>
    </div>
  );
}

// ── Main ──────────────────────────────────────────────────────────────────────

type Preset = "today" | "7d" | "30d" | "custom";

export function AdminStatsClient() {
  const [preset, setPreset]       = useState<Preset>("7d");
  const [from,   setFrom]         = useState(daysAgo(6));
  const [to,     setTo]           = useState(todayCaracas());
  const [bizFilter, setBizFilter] = useState("");
  const [data,   setData]         = useState<StatsPayload | null>(null);
  const [loading, setLoading]     = useState(false);
  const [error,   setError]       = useState<string | null>(null);

  const fetchStats = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams({ from, to });
      if (bizFilter) params.set("restaurant_id", bizFilter);
      const res  = await fetch(`/api/analytics/stats?${params}`);
      if (!res.ok) throw new Error(await res.text());
      setData(await res.json() as StatsPayload);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [from, to, bizFilter]);

  useEffect(() => { fetchStats(); }, [fetchStats]);

  function applyPreset(p: Preset) {
    setPreset(p);
    const today = todayCaracas();
    if (p === "today") { setFrom(today); setTo(today); }
    if (p === "7d")    { setFrom(daysAgo(6)); setTo(today); }
    if (p === "30d")   { setFrom(daysAgo(29)); setTo(today); }
  }

  async function exportCsv() {
    const params = new URLSearchParams({ from, to, export: "1" });
    if (bizFilter) params.set("restaurant_id", bizFilter);
    const res  = await fetch(`/api/analytics/stats?${params}`);
    const text = await res.text();
    const a    = document.createElement("a");
    a.href     = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
    a.download = `analytics_${from}_${to}.csv`;
    a.click();
  }

  const s  = data?.summary;
  const ps = data?.prev_summary;
  const catViews = data?.time_series.map((r) => r.catalog_views) ?? [];
  const waSeries = data?.time_series.map((r) => r.wa_clicks) ?? [];

  return (
    <div style={{ padding: "24px 24px 64px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24, flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>Estadísticas</h1>
          <p style={{ fontSize: 13, color: "#667085", marginTop: 2 }}>
            Medición de tráfico propia · America/Caracas · sesiones estimadas por session_id
          </p>
        </div>
        <button
          onClick={exportCsv}
          className="button small"
          style={{ fontSize: 12 }}
          disabled={!data}
        >
          Exportar CSV
        </button>
      </div>

      {/* Filters */}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 24 }}>
        {(["today","7d","30d","custom"] as Preset[]).map((p) => (
          <button key={p}
            onClick={() => applyPreset(p)}
            className={preset === p ? "button small" : "button small"}
            style={{
              background: preset === p ? "#703BE6" : "#F6F7FB",
              color: preset === p ? "#fff" : "#202337",
              border: "1px solid " + (preset === p ? "#703BE6" : "#E5E7EB"),
              fontSize: 12,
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
      </div>

      {error && (
        <div className="dashboard-card" style={{ background: "#fef2f2", color: "#c62828", marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <span>Error al cargar estadísticas: {error}</span>
          <button onClick={fetchStats} className="button small" style={{ background: "#c62828", border: "none", color: "#fff", flexShrink: 0 }}>
            Reintentar
          </button>
        </div>
      )}

      {loading && !data && (
        <p style={{ color: "#667085", fontSize: 13 }}>Cargando…</p>
      )}

      {s && ps && (
        <>
          {/* Summary cards */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 16, marginBottom: 24 }}>
            <StatCard label="Vistas de catálogo" value={s.catalog_views} prev={ps.catalog_views} sparkData={catViews} />
            <StatCard label="Sesiones estimadas" value={s.sessions} prev={ps.sessions} />
            <StatCard label="Clics en WhatsApp"  value={s.wa_clicks}     prev={ps.wa_clicks}     sparkData={waSeries} />
            <StatCard label="Tasa WA / catálogo"
              value={s.wa_click_rate ?? 0}
              prev={ps.wa_click_rate ?? 0}
              suffix="%"
            />
            <StatCard label="Vistas de producto" value={s.product_views}  prev={ps.product_views} />
            <StatCard label="Móvil"               value={s.mobile_pct}    prev={ps.mobile_pct}    suffix="%" />
          </div>

          <p style={{ fontSize: 11, color: "#9CA3AF", marginBottom: 24 }}>
            <strong>Sesiones estimadas</strong> = session_ids distintos (sessionStorage; se renueva por pestaña o cierre).
            {" "}<strong>Visitantes estimados</strong> no se recopila; la sesión es la unidad más cercana.
            {" "}<strong>Tasa WA</strong> = clics WhatsApp ÷ vistas de catálogo × 100. Un clic no equivale a una conversación ni a una venta.
            {" "}<strong>Tráfico de la landing</strong> se registra con restaurant_id = null; los catálogos llevan su restaurant_id.
          </p>

          {/* Time series */}
          {data!.time_series.length > 0 && (
            <div className="dashboard-card" style={{ marginBottom: 24 }}>
              <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Evolución diaria</h2>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid #E5E7EB" }}>
                      {["Fecha","Vistas catálogo","Clics WA","Sesiones"].map((h) => (
                        <th key={h} style={{ padding: "6px 12px", textAlign: "left", color: "#667085", fontWeight: 600, fontSize: 11, textTransform: "uppercase" }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data!.time_series.map((row) => (
                      <tr key={row.date} style={{ borderBottom: "1px solid #F6F7FB" }}>
                        <td style={{ padding: "6px 12px" }}>{row.date}</td>
                        <td style={{ padding: "6px 12px" }}>{row.catalog_views}</td>
                        <td style={{ padding: "6px 12px" }}>{row.wa_clicks}</td>
                        <td style={{ padding: "6px 12px" }}>{row.sessions}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* By restaurant */}
          {data!.by_restaurant.length > 0 && (
            <div className="dashboard-card" style={{ marginBottom: 24 }}>
              <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Por negocio</h2>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid #E5E7EB" }}>
                      {["Negocio","Slug","Vistas catálogo","Clics WA","Sesiones"].map((h) => (
                        <th key={h} style={{ padding: "6px 12px", textAlign: "left", color: "#667085", fontWeight: 600, fontSize: 11, textTransform: "uppercase" }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data!.by_restaurant.map((row) => (
                      <tr key={row.restaurant_id} style={{ borderBottom: "1px solid #F6F7FB" }}>
                        <td style={{ padding: "6px 12px" }}>{row.restaurant_name ?? "—"}</td>
                        <td style={{ padding: "6px 12px" }}>{row.slug ?? "—"}</td>
                        <td style={{ padding: "6px 12px" }}>{row.catalog_views}</td>
                        <td style={{ padding: "6px 12px" }}>{row.wa_clicks}</td>
                        <td style={{ padding: "6px 12px" }}>{row.sessions}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Sources */}
          {data!.top_sources.length > 0 && (
            <div className="dashboard-card">
              <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Fuentes de tráfico</h2>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid #E5E7EB" }}>
                    {["utm_source","utm_medium","Sesiones"].map((h) => (
                      <th key={h} style={{ padding: "6px 12px", textAlign: "left", color: "#667085", fontWeight: 600, fontSize: 11, textTransform: "uppercase" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data!.top_sources.map((row, i) => (
                    <tr key={i} style={{ borderBottom: "1px solid #F6F7FB" }}>
                      <td style={{ padding: "6px 12px" }}>{row.utm_source ?? "(directo)"}</td>
                      <td style={{ padding: "6px 12px" }}>{row.utm_medium ?? "—"}</td>
                      <td style={{ padding: "6px 12px" }}>{row.sessions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data!.by_restaurant.length === 0 && data!.time_series.length === 0 && (
            <div className="dashboard-card" style={{ textAlign: "center", color: "#667085", padding: "32px 24px" }}>
              <p style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>Aún no hay datos para este período</p>
              <p style={{ fontSize: 13 }}>
                Las estadísticas se acumulan desde la activación de la medición.
                Genera una visita a un catálogo para ver los primeros eventos.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
