"use client";

// Error boundary for /r/[slug] — catches server-component throws from page.tsx.
// Triggered by DB/infrastructure errors (quota exceeded, bad grants, network).
// 404s (genuine not-found slugs) still use the not-found.tsx route — this only
// activates when page.tsx throws instead of calling notFound().

import { useEffect } from "react";

export default function CatalogError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Log to console so it shows up in Railway logs without leaking to the user.
    console.error("[catalog] render error:", error.digest ?? "(no digest)");
  }, [error]);

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "24px",
        fontFamily: "system-ui, sans-serif",
        background: "#faf9fc",
      }}
    >
      <div
        style={{
          maxWidth: 420,
          width: "100%",
          background: "white",
          border: "1px solid #eae6ef",
          borderRadius: 16,
          padding: "40px 32px",
          textAlign: "center",
        }}
      >
        <p style={{ fontSize: 32, margin: "0 0 16px" }}>⚠️</p>
        <h1 style={{ fontSize: 20, margin: "0 0 10px", color: "#292234" }}>
          No pudimos cargar el catálogo
        </h1>
        <p style={{ fontSize: 13, color: "#777", margin: "0 0 24px", lineHeight: 1.5 }}>
          Estamos experimentando un problema temporal. Por favor intenta de nuevo en unos momentos.
        </p>
        {error.digest && (
          <p style={{ fontSize: 11, color: "#bbb", margin: "0 0 20px" }}>
            Ref: {error.digest}
          </p>
        )}
        <button
          onClick={reset}
          style={{
            background: "#703be6",
            color: "white",
            border: "none",
            borderRadius: 9,
            padding: "10px 20px",
            fontSize: 13,
            cursor: "pointer",
            fontWeight: 600,
          }}
        >
          Reintentar
        </button>
      </div>
    </div>
  );
}
