"use client";

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  buildProductPriceMap,
  syncCartWithPriceMap,
  fetchPriceMapFromApi,
  extractWeightKg,
} from "@/lib/cart-price-sync";
import type { PriceChange, CartSyncResult } from "@/lib/cart-price-sync";
import type {
  PublicCategory,
  PublicRestaurantConfig,
  PublicDeliveryZone,
  PublicPaymentMethod,
  PublicBusinessHour,
  CartEntry,
  CartOption,
  PlaceOrderRequest,
  PlaceOrderResponse,
  PriceChangedResponse,
  BusinessOpenStatus,
  PublicSeller,
} from "@/lib/catalog-types";

// ── Types ─────────────────────────────────────────────────────

interface Restaurant {
  id: string; name: string; slug: string; status: string; currency: string;
}

export interface SocialLinks {
  instagram: string | null;
  facebook:  string | null;
  twitter:   string | null;
  whatsapp:  string | null;
}

interface AnonProduct {
  id: string; restaurant_id: string; category_id: string;
  name: string; description: string | null;
  base_price_cents: number; promo_price_cents: number | null; position: number;
  // null → cover (default). 'contain' → show full product without cropping.
  image_fit: string | null;
  // Migration 063: dual price list (e.g. USD + EUR). null = "Consultar" in that list.
  alt_price_cents?: number | null;
  alt_price_currency?: string | null;
  price_original?: string | null;
  alt_price_original?: string | null;
  // Migration 064: commercial code shown to customers (e.g. "ASI0116").
  sku?: string | null;
  product_images: Array<{ id: string; storage_path: string; thumbnail_path?: string | null; alt_text: string | null; position: number }>;
  product_variants: Array<{ id: string; name: string; price_cents: number; position: number }>;
  option_groups: Array<{
    id: string; name: string; min_selections: number; max_selections: number; position: number;
    options: Array<{ id: string; name: string; price_delta_cents: number; position: number }>;
  }>;
}

// Active price list key — 'especial' = main (USD), 'euro' = secondary
type PriceList = 'especial' | 'euro';

interface Props {
  restaurant: Restaurant;
  config: PublicRestaurantConfig | null;
  isOpen: boolean;
  openStatus: BusinessOpenStatus | null;
  categories: PublicCategory[];
  deliveryZones: PublicDeliveryZone[];
  paymentMethods: PublicPaymentMethod[];
  businessHours: PublicBusinessHour[];
  sellers: PublicSeller[];
  supabaseUrl: string;
  ordersEnabled: boolean;
  showPrices: boolean;
  socialLinks: SocialLinks;
  catalogUrl: string;
}

type Step = "menu" | "checkout";

// ── Helpers ───────────────────────────────────────────────────

function money(cents: number, currency = "USD") {
  return new Intl.NumberFormat("es-VE", { style: "currency", currency }).format(cents / 100);
}

function primaryTint(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  if (isNaN(r)) return "transparent";
  return `rgba(${r},${g},${b},${alpha})`;
}

function cartKey(productId: string, variantId: string | null, options: CartOption[]): string {
  const sorted = [...options]
    .sort((a, b) => a.groupId.localeCompare(b.groupId) || a.optionId.localeCompare(b.optionId))
    .map((o) => `${o.groupId}:${o.optionId}`)
    .join(",");
  return `${productId}:${variantId ?? ""}:${sorted}`;
}

function generateIdempotencyKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// extractWeightKg imported from @/lib/cart-price-sync (see top of file)

// Devuelve true solo cuando la variante es una presentación pura en gramos
// ("X g") y ya aparece como sufijo exacto en el nombre del producto.
//
// Reglas:
//   · "50 g" NO coincide con "150 g": se compara el sufijo " 50 g" completo.
//   · Solo aplica a variantes de peso (dígitos + "g"); nunca a colores u otras.
//   · Si hay varias variantes, el llamador no debe aplicar esta función como
//     criterio de ocultamiento (el selector sigue siendo necesario).
function isRedundantWeightVariant(productName: string, variantName: string | null): boolean {
  if (!variantName) return false;
  // Solo variantes de peso puras: "30 g", "500 g", "120 g"…
  if (!/^\d+\s*g$/i.test(variantName)) return false;
  // Sufijo exacto — evita que "50 g" coincida dentro de "150 g"
  return productName.endsWith(` ${variantName}`);
}

// ── Dual price list helpers ───────────────────────────────────────

// Devuelve los centavos del producto para la lista activa.
// Si el producto no tiene precio en esa lista, devuelve null.
function productPriceCentsForList(p: AnonProduct, list: PriceList): number | null {
  if (list === 'euro') return p.alt_price_cents ?? null;
  return p.base_price_cents;
}

// Recalcula un carrito completo para la lista de precios elegida.
// Requiere acceso al mapa de categorías para buscar el precio alternativo por producto.
function recalcCartForPriceList(
  cart: CartEntry[],
  list: PriceList,
  categories: PublicCategory[],
): CartEntry[] {
  if (list === 'especial') {
    // USD list: use base prices (strip any priceListMissing flags)
    return cart.map(entry => ({ ...entry, priceListMissing: false }));
  }
  // EUR list: look up alt_price_cents per product
  const priceMap = new Map<string, number | null>();
  for (const cat of categories) {
    for (const p of (cat.products as AnonProduct[])) {
      priceMap.set(p.id, p.alt_price_cents ?? null);
    }
  }
  return cart.map(entry => {
    const altCents = priceMap.get(entry.productId);
    if (altCents === undefined) return entry; // product not found — keep as is
    if (altCents === null) {
      return { ...entry, unitPriceCents: 0, priceListMissing: true };
    }
    return { ...entry, unitPriceCents: altCents, priceListMissing: false };
  });
}

// ── Weight-rule helpers ───────────────────────────────────────────

// Detecta tipo de producto de peso a partir de sus variantes
type WeightRule = 'marisco' | 'filete' | 'pescado' | null;

function detectWeightRule(variants: Array<{ name: string }>): WeightRule {
  if (!variants || variants.length === 0) return null;
  const weightedVars = variants
    .map(v => ({ ...v, kg: extractWeightKg(v.name) }))
    .filter(v => v.kg !== null)
    .sort((a, b) => (a.kg ?? 0) - (b.kg ?? 0));
  if (weightedVars.length === 0) return null;
  if ((weightedVars[0].kg ?? 1) < 1) return 'marisco'; // min < 1 kg → 500g min
  const hasHalf = weightedVars.some(v => v.kg !== null && v.kg % 1 !== 0);
  return hasHalf ? 'pescado' : 'filete';
}

// Calcula precio/kg desde variantes de peso
function pricePerKgCents(variants: Array<{ name: string; price_cents: number }>): number | null {
  // Busca variante de 1 kg exacto
  for (const v of variants) {
    const kg = extractWeightKg(v.name);
    if (kg !== null && Math.abs(kg - 1) < 0.001) return v.price_cents;
  }
  // Para mariscos: variante 0.5 kg × 2
  for (const v of variants) {
    const kg = extractWeightKg(v.name);
    if (kg !== null && Math.abs(kg - 0.5) < 0.001) return Math.round(v.price_cents * 2);
  }
  return null;
}

// Corte horario — parameterized por negocio (delivery_cutoff_hour de restaurant_config).
// Evalúa AHORA para evitar datos obsoletos en el mensaje de WhatsApp.
// cutoffHour: hora de corte configurada (0-23). null = sin lógica de corte.
function caracasCutoffInfo(cutoffHour: number): { canOrderToday: boolean; dateLabel: string; cutoffNote: string } {
  if (typeof Intl === 'undefined') {
    return { canOrderToday: false, dateLabel: 'Próxima ruta, sujeta a confirmación', cutoffNote: '' };
  }
  const now = new Date();
  const parts = new Intl.DateTimeFormat('es-VE', {
    timeZone: 'America/Caracas',
    hour: 'numeric', minute: 'numeric', hour12: false,
  }).formatToParts(now);
  const hour = parseInt(parts.find(p => p.type === 'hour')?.value ?? '12', 10);
  // strictly before cutoffHour → can order for today's route
  const canOrderToday = hour < cutoffHour;
  const todayStr = new Intl.DateTimeFormat('es-VE', {
    timeZone: 'America/Caracas',
    weekday: 'long', day: 'numeric', month: 'long',
  }).format(now);
  const dateLabel = canOrderToday ? `Hoy, ${todayStr}` : 'Próxima ruta, sujeta a confirmación';
  const cutoffNote = canOrderToday
    ? `Para incluirte en la ruta del día, envía el pedido antes de las ${cutoffHour}:00 a. m.`
    : `El horario de corte (${cutoffHour}:00 a. m.) ya pasó. Tu pedido se atenderá en la próxima ruta disponible.`;
  return { canOrderToday, dateLabel, cutoffNote };
}

// Formatea kg con coma decimal española: 1.5 → "1,5"; 2.0 → "2"
function fmtKg(kg: number): string {
  if (kg % 1 === 0) return String(kg);
  return kg.toLocaleString('es-VE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

// Nombre de variante para un peso personalizado según la regla del producto
function weightVariantName(kg: number, rule: WeightRule): string {
  const kgStr = fmtKg(kg);
  if (rule === 'marisco') {
    const packs = Math.round(kg / 0.5);
    return `${kgStr} kg (${packs} ${packs === 1 ? 'paquete' : 'paquetes'})`;
  }
  return `${kgStr} kg`;
}

function darkenHex(hex: string, amount: number): string {
  const r = Math.round(parseInt(hex.slice(1, 3), 16) * (1 - amount));
  const g = Math.round(parseInt(hex.slice(3, 5), 16) * (1 - amount));
  const b = Math.round(parseInt(hex.slice(5, 7), 16) * (1 - amount));
  if (isNaN(r)) return hex;
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

function lightenHex(hex: string, amount: number): string {
  const r = Math.round(parseInt(hex.slice(1, 3), 16) + (255 - parseInt(hex.slice(1, 3), 16)) * amount);
  const g = Math.round(parseInt(hex.slice(3, 5), 16) + (255 - parseInt(hex.slice(3, 5), 16)) * amount);
  const b = Math.round(parseInt(hex.slice(5, 7), 16) + (255 - parseInt(hex.slice(5, 7), 16)) * amount);
  if (isNaN(r)) return hex;
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

// Builds the canonical product URL from the catalog base URL and a product ID.
// Handles both trailing-slash (custom domain / subdomain) and path-based URLs.
function buildProductUrl(catalogUrl: string, productId: string): string {
  const base = catalogUrl.endsWith("/") ? catalogUrl : `${catalogUrl}/`;
  return `${base}p/${productId}`;
}

// ── Icons ─────────────────────────────────────────────────────

function ChevronLeftIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

// ── CatBarScroller ─────────────────────────────────────────────
// Wraps the category tab strip with arrow buttons that sit flush
// at the edges of the visible row (not at screen edges).
// Supports: arrow click, mouse drag, Shift+wheel, vertical wheel
// (passes through to page at extremes), and native touch/trackpad.

function CatBarScroller({
  activeCategoryId,
  children,
}: {
  activeCategoryId: string;
  children: React.ReactNode;
}) {
  const scrollRef  = useRef<HTMLDivElement>(null);
  const dragRef    = useRef({ active: false, startX: 0, scrollStart: 0, moved: 0 });
  const didDragRef = useRef(false);
  const [canLeft,  setCanLeft]  = useState(false);
  const [canRight, setCanRight] = useState(false);

  // ── Scroll-position tracking ──────────────────────────────
  const update = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanLeft(scrollLeft > 2);
    setCanRight(scrollLeft + clientWidth < scrollWidth - 2);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", update); ro.disconnect(); };
  }, [update]);

  // ── Keep active tab visible ───────────────────────────────
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const selector = activeCategoryId
      ? `[data-catid="${CSS.escape(activeCategoryId)}"]`
      : '[data-catid=""]';
    const btn = el.querySelector<HTMLElement>(selector);
    if (!btn) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const pad = 12;
    const btnLeft   = btn.offsetLeft;
    const btnRight  = btnLeft + btn.offsetWidth;
    const contLeft  = el.scrollLeft;
    const contRight = contLeft + el.clientWidth;
    if (btnLeft - pad < contLeft) {
      el.scrollTo({ left: Math.max(0, btnLeft - pad), behavior: reduced ? "auto" : "smooth" });
    } else if (btnRight + pad > contRight) {
      el.scrollTo({ left: btnRight + pad - el.clientWidth, behavior: reduced ? "auto" : "smooth" });
    }
  }, [activeCategoryId]);

  // ── Arrow click ───────────────────────────────────────────
  function handleArrow(dir: "left" | "right") {
    const el = scrollRef.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const amount  = Math.round(el.clientWidth * 0.6);
    el.scrollBy({ left: dir === "right" ? amount : -amount, behavior: reduced ? "auto" : "smooth" });
  }

  // ── Mouse drag ────────────────────────────────────────────
  function handleMouseDown(e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const el = scrollRef.current;
    if (!el) return;
    dragRef.current = { active: true, startX: e.clientX, scrollStart: el.scrollLeft, moved: 0 };
    didDragRef.current = false;
    // Do NOT add --grabbing here: the CSS rule sets pointer-events:none on tabs,
    // which causes mouseup to fire on the div instead of the button, breaking clicks.
    // The class is added in onMouseMove only after the drag threshold is exceeded.
  }

  useEffect(() => {
    function onMouseMove(e: MouseEvent) {
      const d = dragRef.current;
      if (!d.active) return;
      const el = scrollRef.current;
      if (!el) return;
      const delta = e.clientX - d.startX;
      d.moved = Math.abs(delta);
      el.scrollLeft = d.scrollStart - delta;
      // Add grabbing cursor/style only once the drag threshold is exceeded.
      if (d.moved > 4 && !el.classList.contains("rm-catbar-inner--grabbing")) {
        el.classList.add("rm-catbar-inner--grabbing");
      }
    }
    function onMouseUp() {
      const d = dragRef.current;
      if (!d.active) return;
      d.active = false;
      scrollRef.current?.classList.remove("rm-catbar-inner--grabbing");
      if (d.moved > 4) {
        didDragRef.current = true;
        // Reset after a tick: catches any browser-synthesized click that fires
        // right after mouseup, but ensures keyboard Enter works on the next focus.
        setTimeout(() => { didDragRef.current = false; }, 100);
      }
    }
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  // Suppress click on category tabs when mouse was dragged
  function handleClickCapture(e: React.MouseEvent) {
    if (didDragRef.current) {
      e.stopPropagation();
      didDragRef.current = false;
    }
  }

  // ── Wheel / trackpad ──────────────────────────────────────
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Captured as non-null for use inside closure (TypeScript can't narrow through closures)
    const strip: HTMLDivElement = el;
    function onWheel(e: WheelEvent) {
      // Horizontal trackpad gesture: overflow-x:auto handles it natively
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      // Shift+wheel → scroll row horizontally
      if (e.shiftKey) {
        e.preventDefault();
        strip.scrollLeft += e.deltaY;
        return;
      }
      // Vertical wheel: scroll row unless at the edge (let page continue)
      const delta = e.deltaY;
      const atStart = strip.scrollLeft <= 1;
      const atEnd   = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
      if ((delta < 0 && atStart) || (delta > 0 && atEnd)) return;
      e.preventDefault();
      strip.scrollLeft += delta;
    }
    strip.addEventListener("wheel", onWheel, { passive: false });
    return () => strip.removeEventListener("wheel", onWheel);
  }, []);

  const isScrollable = canLeft || canRight;

  return (
    <div className="rm-catbar-scroller container">
      {canLeft && (
        <button
          type="button"
          className="rm-catbar-arrow rm-catbar-arrow--left"
          onClick={() => handleArrow("left")}
          aria-label="Ver categorías anteriores"
        >
          <ChevronLeftIcon />
        </button>
      )}
      <div
        ref={scrollRef}
        className={`rm-catbar-inner${isScrollable ? " rm-catbar-inner--scrollable" : ""}`}
        onMouseDown={handleMouseDown}
        onClickCapture={handleClickCapture}
      >
        {children}
      </div>
      {canRight && (
        <button
          type="button"
          className="rm-catbar-arrow rm-catbar-arrow--right"
          onClick={() => handleArrow("right")}
          aria-label="Ver más categorías"
        >
          <ChevronRightIcon />
        </button>
      )}
    </div>
  );
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="16" height="16" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.35-4.35" />
    </svg>
  );
}

function CartIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" />
      <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
    </svg>
  );
}

function WaIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 448 512" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M380.9 97.1C339 55.1 283.2 32 223.9 32c-122.4 0-222 99.6-222 222 0 39.1 10.2 77.3 29.6 111L0 480l117.7-30.9c32.4 17.7 68.9 27 106.1 27h.1c122.3 0 224.1-99.6 224.1-222 0-59.3-25.2-115-67.1-157zm-157 341.6c-33.2 0-65.7-8.9-94-25.7l-6.7-4-69.8 18.3L72 359.2l-4.4-7c-18.5-29.4-28.2-63.3-28.2-98.2 0-101.7 82.8-184.5 184.6-184.5 49.3 0 95.6 19.2 130.4 54.1 34.8 34.9 56.2 81.2 56.1 130.5 0 101.8-84.9 184.6-186.6 184.6zm101.2-138.2c-5.5-2.8-32.8-16.2-37.9-18-5.1-1.9-8.8-2.8-12.5 2.8-3.7 5.6-14.3 18-17.6 21.8-3.2 3.7-6.5 4.2-12 1.4-32.6-16.3-54-29.1-75.5-66-5.7-9.8 5.7-9.1 16.3-30.3 1.8-3.7.9-6.9-.5-9.7-1.4-2.8-12.5-30.1-17.1-41.2-4.5-10.8-9.1-9.3-12.5-9.5-3.2-.2-6.9-.2-10.6-.2-3.7 0-9.7 1.4-14.8 6.9-5.1 5.6-19.4 19-19.4 46.3 0 27.3 19.9 53.7 22.6 57.4 2.8 3.7 39.1 59.7 94.8 83.8 35.2 15.2 49 16.5 66.6 13.9 10.7-1.6 32.8-13.4 37.4-26.4 4.6-13 4.6-24.1 3.2-26.4-1.3-2.5-5-3.9-10.5-6.6z"/>
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function InstagramIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/>
    </svg>
  );
}

function FacebookIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
    </svg>
  );
}

function TwitterXIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.744l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>
    </svg>
  );
}

// Renders social icon links; returns null when there are no configured links.
function SocialBar({
  links, hero = false,
}: {
  links: SocialLinks;
  hero?: boolean;
}) {
  const items: { href: string; label: string; icon: React.ReactNode }[] = [];
  if (links.instagram) items.push({ href: links.instagram, label: "Instagram",  icon: <InstagramIcon /> });
  if (links.facebook)  items.push({ href: links.facebook,  label: "Facebook",   icon: <FacebookIcon /> });
  if (links.twitter)   items.push({ href: links.twitter,   label: "X (Twitter)", icon: <TwitterXIcon /> });
  if (links.whatsapp)  items.push({ href: links.whatsapp,  label: "WhatsApp",   icon: <WaIcon /> });
  if (items.length === 0) return null;
  return (
    <div className={`rm-social-bar${hero ? " rm-social-bar--hero" : ""}`} aria-label="Redes sociales">
      {items.map(({ href, label, icon }) => (
        <a key={label} href={href} target="_blank" rel="noopener noreferrer"
          className="rm-social-btn" aria-label={label}>
          {icon}
        </a>
      ))}
    </div>
  );
}

function MapPinIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/>
      <circle cx="12" cy="10" r="3"/>
    </svg>
  );
}

function PhoneIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10"/>
      <polyline points="12 6 12 12 16 14"/>
    </svg>
  );
}

function CreditCardIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="1" y="4" width="22" height="16" rx="2" ry="2"/>
      <line x1="1" y1="10" x2="23" y2="10"/>
    </svg>
  );
}

// ── Footer helpers ────────────────────────────────────────────

const DAYS_ES = ["Domingo","Lunes","Martes","Miércoles","Jueves","Viernes","Sábado"];

function formatTime12(t: string): string {
  const [h, m] = t.split(":").map(Number);
  const h12  = h === 0 ? 12 : h > 12 ? h - 12 : h;
  const ampm = h >= 12 ? "p. m." : "a. m.";
  return m === 0 ? `${h12}:00 ${ampm}` : `${h12}:${String(m).padStart(2,"0")} ${ampm}`;
}

function groupHours(hours: PublicBusinessHour[]): { label: string; range: string }[] {
  const active = [...hours].filter(h => h.is_active).sort((a,b) => a.day_of_week - b.day_of_week);
  if (!active.length) return [];
  const groups: { days: number[]; opens: string; closes: string }[] = [];
  for (const h of active) {
    const last = groups[groups.length - 1];
    if (last && last.opens === h.opens_at && last.closes === h.closes_at && last.days[last.days.length-1] === h.day_of_week - 1) {
      last.days.push(h.day_of_week);
    } else {
      groups.push({ days: [h.day_of_week], opens: h.opens_at, closes: h.closes_at });
    }
  }
  return groups.map(g => {
    const n = g.days.length;
    const label = n === 1
      ? DAYS_ES[g.days[0]]
      : n === 2
      ? `${DAYS_ES[g.days[0]]} y ${DAYS_ES[g.days[1]]}`
      : `${DAYS_ES[g.days[0]]} a ${DAYS_ES[g.days[n-1]]}`;
    return { label, range: `${formatTime12(g.opens)} – ${formatTime12(g.closes)}` };
  });
}

function formatPhone(raw: string): string {
  const d = raw.replace(/\D/g, "");
  if (d.startsWith("58") && d.length >= 11) {
    return `+58 ${d.slice(2,5)}-${d.slice(5)}`;
  }
  return `+${d}`;
}

// ── CatalogInfoSection ────────────────────────────────────────
// Optional per-store informational section rendered after the product grid.
// Controlled by restaurant_config.catalog_info_section (migration 053).
// Only appears when the field is non-null; has no effect on other stores.

type InfoSection = NonNullable<import("@/lib/catalog-types").PublicRestaurantConfig["catalog_info_section"]>;

function CatalogInfoSection({
  section,
  primaryColor,
  assetBase,
  waDigits,
}: {
  section:      InfoSection;
  primaryColor: string;
  assetBase:    string;
  waDigits:     string;
}) {
  const waUrl = waDigits.length >= 7
    ? `https://wa.me/${waDigits}?text=${encodeURIComponent(
        "Hola, me gustaría consultar sobre la personalización de pulseras PAU 18K."
      )}`
    : null;

  return (
    <section className="cis-section container" aria-label={section.title}>
      <h2 className="cis-title" style={{ color: primaryColor }}>{section.title}</h2>
      <p className="cis-body">{section.body}</p>

      {section.guides && section.guides.length > 0 && (
        <div className="cis-guides">
          {section.guides.map((g) => (
            <details key={g.title} className="cis-guide">
              <summary className="cis-guide-trigger">
                <span>{g.title}</span>
                <span className="cis-guide-chevron" aria-hidden="true">▾</span>
              </summary>
              <div className="cis-guide-body">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`${assetBase}/${g.path}`}
                  alt={g.title}
                  className="cis-guide-img"
                  loading="lazy"
                />
              </div>
            </details>
          ))}
        </div>
      )}

      {section.wa_button && waUrl && (
        <a
          href={waUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="cis-wa-btn"
        >
          <svg width="18" height="18" viewBox="0 0 448 512" fill="currentColor" aria-hidden="true">
            <path d="M380.9 97.1C339 55.1 283.2 32 223.9 32c-122.4 0-222 99.6-222 222 0 39.1 10.2 77.3 29.6 111L0 480l117.7-30.9c32.4 17.7 68.9 27 106.1 27h.1c122.3 0 224.1-99.6 224.1-222 0-59.3-25.2-115-67.1-157zm-157 341.6c-33.2 0-65.7-8.9-94-25.7l-6.7-4-69.8 18.3L72 359.2l-4.4-7c-18.5-29.4-28.2-63.3-28.2-98.2 0-101.7 82.8-184.5 184.6-184.5 49.3 0 95.6 19.2 130.4 54.1 34.8 34.9 56.2 81.2 56.1 130.5 0 101.8-84.9 184.6-186.6 184.6zm101.2-138.2c-5.5-2.8-32.8-16.2-37.9-18-5.1-1.9-8.8-2.8-12.5 2.8-3.7 5.6-14.3 18-17.6 21.8-3.2 3.7-6.5 4.2-12 1.4-32.6-16.3-54-29.1-75.5-66-5.7-9.8 5.7-9.1 16.3-30.3 1.8-3.7.9-6.9-.5-9.7-1.4-2.8-12.5-30.1-17.1-41.2-4.5-10.8-9.1-9.3-12.5-9.5-3.2-.2-6.9-.2-10.6-.2-3.7 0-9.7 1.4-14.8 6.9-5.1 5.6-19.4 19-19.4 46.3 0 27.3 19.9 53.7 22.6 57.4 2.8 3.7 39.1 59.7 94.8 83.8 35.2 15.2 49 16.5 66.6 13.9 10.7-1.6 32.8-13.4 37.4-26.4 4.6-13 4.6-24.1 3.2-26.4-1.3-2.5-5-3.9-10.5-6.6z"/>
          </svg>
          Consultar por WhatsApp
        </a>
      )}
    </section>
  );
}

// ── CatalogFooter ─────────────────────────────────────────────

function CatalogFooter({
  restaurant, config, businessHours, paymentMethods, socialLinks,
  logoUrl, primaryColor,
}: {
  restaurant: Restaurant;
  config: PublicRestaurantConfig | null;
  businessHours: PublicBusinessHour[];
  paymentMethods: PublicPaymentMethod[];
  socialLinks: SocialLinks;
  logoUrl: string | null;
  primaryColor: string;
}) {
  const hasAddress  = !!config?.address?.trim();
  const hasPhone    = !!(config?.phone?.trim() || config?.whatsapp?.trim());
  const hasHours    = businessHours.length > 0;
  const hasPayments = paymentMethods.length > 0;
  const hasShipping = !!config?.pickup_notes?.trim();
  const hasSocials  = !!(socialLinks.instagram || socialLinks.facebook || socialLinks.twitter || socialLinks.whatsapp);

  const phoneDigits  = (config?.phone ?? config?.whatsapp ?? "").replace(/\D/g,"");
  const phoneDisplay = phoneDigits ? formatPhone(phoneDigits) : null;
  const phoneTel     = phoneDigits ? `tel:+${phoneDigits}` : null;

  const waDigits = (config?.whatsapp ?? "").replace(/\D/g,"");
  const waFooterUrl = waDigits.length >= 7
    ? `https://wa.me/${waDigits}?text=${encodeURIComponent(`Hola, quiero información sobre los productos de ${restaurant.name}.`)}`
    : null;

  const mapsLink = hasAddress
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(config!.address!)}`
    : null;

  const hourGroups = groupHours(businessHours);
  const initials   = restaurant.name.slice(0,2).toUpperCase();
  const year       = new Date().getFullYear();

  const hasRichContent = hasAddress || hasPhone || hasHours || hasPayments;

  return (
    <footer className={`rm-footer${hasRichContent ? " rm-footer--rich" : ""}`} style={{ "--rm-footer-accent": primaryColor } as React.CSSProperties}>

      {hasRichContent && (
        <div className="rm-fr-top">
          <div className="container rm-fr-grid">

            {/* Col 1 — Marca */}
            <div className="rm-fr-col rm-fr-col--brand">
              <div className="rm-fr-logo-wrap" aria-hidden="true">
                {logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={logoUrl} alt="" className="rm-fr-logo" />
                ) : (
                  <span className="rm-fr-initials">{initials}</span>
                )}
              </div>
              <p className="rm-fr-biz-name">{restaurant.name}</p>
              {config?.description && (
                <p className="rm-fr-desc">{config.description}</p>
              )}
              {hasSocials && (
                <div className="rm-fr-socials">
                  {socialLinks.instagram && (
                    <a href={socialLinks.instagram} target="_blank" rel="noopener noreferrer"
                      className="rm-fr-social-btn" aria-label="Instagram"
                      onClick={() => import("@/lib/analytics-client").then(({ trackInstagramClick }) =>
                        trackInstagramClick(restaurant.slug)).catch(() => {})}>
                      <InstagramIcon />
                    </a>
                  )}
                  {socialLinks.whatsapp && (
                    <a href={socialLinks.whatsapp} target="_blank" rel="noopener noreferrer"
                      className="rm-fr-social-btn" aria-label="WhatsApp">
                      <WaIcon />
                    </a>
                  )}
                  {socialLinks.facebook && (
                    <a href={socialLinks.facebook} target="_blank" rel="noopener noreferrer"
                      className="rm-fr-social-btn" aria-label="Facebook">
                      <FacebookIcon />
                    </a>
                  )}
                  {socialLinks.twitter && (
                    <a href={socialLinks.twitter} target="_blank" rel="noopener noreferrer"
                      className="rm-fr-social-btn" aria-label="X (Twitter)">
                      <TwitterXIcon />
                    </a>
                  )}
                </div>
              )}
            </div>

            {/* Col 2 — Ubicación */}
            {hasAddress && (
              <div className="rm-fr-col">
                <h3 className="rm-fr-col-title">
                  <MapPinIcon />
                  Dónde estamos
                </h3>
                <p className="rm-fr-address">{config!.address}</p>
                {mapsLink && (
                  <a href={mapsLink} target="_blank" rel="noopener noreferrer"
                    className="rm-fr-maps-link"
                    onClick={() => import("@/lib/analytics-client").then(({ trackMapsClick }) =>
                      trackMapsClick(restaurant.slug)).catch(() => {})}>
                    <MapPinIcon />
                    Cómo llegar
                  </a>
                )}
              </div>
            )}

            {/* Col 3 — Contacto y Horario */}
            {(hasPhone || hasHours) && (
              <div className="rm-fr-col">
                {hasPhone && (
                  <>
                    <h3 className="rm-fr-col-title">
                      <PhoneIcon />
                      Contacto
                    </h3>
                    {phoneDisplay && phoneTel && (
                      <a href={phoneTel} className="rm-fr-phone"
                        onClick={() => import("@/lib/analytics-client").then(({ trackPhoneClick }) =>
                          trackPhoneClick(restaurant.slug)).catch(() => {})}>
                        {phoneDisplay}
                      </a>
                    )}
                    {waFooterUrl && (
                      <a href={waFooterUrl} target="_blank" rel="noopener noreferrer"
                        className="rm-fr-wa-btn"
                        onClick={() => import("@/lib/analytics-client").then(({ trackWaClick }) =>
                          trackWaClick({ restaurantSlug: restaurant.slug, target: "footer" })).catch(() => {})}>
                        <WaIcon />
                        Escríbenos por WhatsApp
                      </a>
                    )}
                  </>
                )}
                {hasHours && (
                  <div className="rm-fr-hours-wrap">
                    <h3 className="rm-fr-col-title">
                      <ClockIcon />
                      Horario
                    </h3>
                    <ul className="rm-fr-hours-list" aria-label="Horario de atención">
                      {hourGroups.map((g,i) => (
                        <li key={i} className="rm-fr-hours-row">
                          <span className="rm-fr-hours-day">{g.label}</span>
                          <span className="rm-fr-hours-range">{g.range}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Pagos y envíos */}
      {(hasPayments || hasShipping) && (
        <div className="rm-fr-mid">
          <div className="container rm-fr-mid-inner">
            {hasPayments && (
              <p className="rm-fr-payments">
                <CreditCardIcon />
                <span>{paymentMethods.map(pm => pm.name).join(" · ")}</span>
              </p>
            )}
            {hasShipping && (
              <p className="rm-fr-shipping">{config!.pickup_notes}</p>
            )}
          </div>
        </div>
      )}

      {/* Barra inferior */}
      <div className="rm-fr-bar">
        <div className="container rm-fr-bar-inner">
          <span className="rm-fr-copy">
            © {year} {restaurant.name}. Todos los derechos reservados.
          </span>
          <span className="rm-fr-credit">
            Creado con{" "}
            <a href="https://wacatalogo.com/" target="_blank" rel="noopener noreferrer"
              className="rm-footer-brand">
              Wacatalog
            </a>
          </span>
        </div>
      </div>
    </footer>
  );
}

// ── Business header ───────────────────────────────────────────
// Replaces the separate hero + id-bar blocks.
// Always rendered: cover photo → primary-color gradient fallback.

function BizHeader({
  restaurantId,
  restaurantName,
  config,
  liveStatus,
  logoUrl,
  coverUrl,
  primaryColor,
  socialLinks,
  supabaseUrl,
  fontStyle,
  catalogOnly,
}: {
  restaurantId: string;
  restaurantName: string;
  config: PublicRestaurantConfig | null;
  liveStatus: BusinessOpenStatus | null;
  logoUrl: string | null;
  coverUrl: string | null;
  primaryColor: string;
  socialLinks: SocialLinks;
  supabaseUrl: string;
  fontStyle: React.CSSProperties;
  catalogOnly: boolean;
}) {
  void supabaseUrl; // passed for future use
  const initials = restaurantName.slice(0, 2).toUpperCase();
  const hasCover = !!coverUrl;
  const hasSocials = !!(socialLinks.instagram || socialLinks.facebook || socialLinks.twitter || socialLinks.whatsapp);

  const headerGradient = config?.header_gradient ?? null;
  const bgStyle: React.CSSProperties = hasCover
    ? { backgroundImage: `url(${coverUrl})` }
    : headerGradient
      ? { background: headerGradient }
      : { background: `linear-gradient(135deg,${darkenHex(primaryColor, 0.22)} 0%,${primaryColor} 55%,${lightenHex(primaryColor, 0.22)} 100%)` };

  let statusEl: React.ReactNode = null;
  if (liveStatus && liveStatus.status !== "temporarily_closed") {
    if (liveStatus.status === "open") {
      statusEl = (
        <span className="rm-bh-status rm-bh-status--open">
          <span className="rm-bh-dot rm-bh-dot--open" aria-hidden="true" />
          Abierto{liveStatus.closes_at ? ` · Cierra a las ${liveStatus.closes_at}` : ""}
        </span>
      );
    } else {
      statusEl = (
        <span className="rm-bh-status rm-bh-status--closed">
          <span className="rm-bh-dot rm-bh-dot--closed" aria-hidden="true" />
          Cerrado{liveStatus.opens_at ? ` · Abre a las ${liveStatus.opens_at}` : ""}
        </span>
      );
    }
  }

  const hasMeta = statusEl || hasSocials;

  void restaurantId; // used for live-status updates in parent

  return (
    <div
      className={`rm-bh${hasCover ? " rm-bh--photo" : " rm-bh--color"}`}
      style={bgStyle}
    >
      <div className="rm-bh-overlay" aria-hidden="true" />
      <div className="rm-bh-inner container">
        {/* Logo / initials */}
        <div className="rm-bh-logo-box" aria-hidden="true">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt="" className="rm-bh-logo-img" />
          ) : (
            <span className="rm-bh-initials">{initials}</span>
          )}
        </div>

        {/* Name, description, status, socials */}
        <div className="rm-bh-info" style={fontStyle}>
          <h1 className="rm-bh-name">{restaurantName}</h1>
          {config?.description && (
            <p className="rm-bh-desc">{config.description}</p>
          )}
          {hasMeta && (
            <div className="rm-bh-meta">
              {statusEl}
              {hasSocials && <SocialBar links={socialLinks} hero />}
            </div>
          )}
          {catalogOnly && (
            <a
              href="#catalog-main"
              className="rm-bh-cta"
              onClick={(e) => {
                e.preventDefault();
                document.querySelector("main")?.scrollIntoView({ behavior: "smooth" });
              }}
            >
              Ver colección ↓
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

function ImgPlaceholder() {
  return (
    <div className="pd-img-placeholder" aria-hidden="true">
      <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <polyline points="21 15 16 10 5 21" />
      </svg>
    </div>
  );
}

function CardImgPlaceholder() {
  return (
    <div className="mc-card-img-ph" aria-hidden="true">
      <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <polyline points="21 15 16 10 5 21" />
      </svg>
    </div>
  );
}

// ── Product Card — imagen cuadrada arriba, texto abajo ────────

// ── Info blocks de venta por peso ────────────────────────────────
// Solo se renderizan cuando el config del negocio tiene el texto configurado
// (weight_rules_note / delivery_schedule_note). Nunca muestran texto de TPE
// en tiendas que no lo hayan configurado explícitamente.

function WeightInfoBlock({ text, primaryColor }: { text: string; primaryColor: string }) {
  return (
    <div className="tpe-info-block">
      <p className="tpe-info-title" style={{ color: primaryColor }}>Compra por peso</p>
      <p className="tpe-info-body">Todos los precios son por kilogramo. {text}</p>
    </div>
  );
}

function DeliveryRouteBlock({ text, primaryColor }: { text: string; primaryColor: string }) {
  return (
    <div className="tpe-info-block">
      <p className="tpe-info-title" style={{ color: primaryColor }}>Delivery por rutas</p>
      <p className="tpe-info-body">{text}</p>
    </div>
  );
}

function ProductCard({
  product, imgBase, primaryColor, currency, ordersEnabled, showDesc, showPrices,
  productUrl, sellsByWeight, selectedPriceList, altCurrency, onOpen,
}: {
  product: AnonProduct;
  imgBase: string;
  primaryColor: string;
  currency: string;
  ordersEnabled: boolean;
  showDesc: boolean;
  showPrices: boolean;
  productUrl: string;
  sellsByWeight: boolean;
  selectedPriceList?: PriceList;
  altCurrency?: string;
  onOpen: () => void;
}) {
  const img = product.product_images?.[0];
  // Use thumbnail_path for the card (cropped 1:1); fall back to storage_path with CSS cover
  const cardImgPath = img?.thumbnail_path ?? img?.storage_path ?? null;
  const cardImgUrl  = cardImgPath ? `${imgBase}/${cardImgPath}` : null;
  // Dual price list: when active, show price from selected list
  const isEuroMode = selectedPriceList === 'euro';
  const activeDisplayCurrency = isEuroMode && altCurrency ? altCurrency : currency;
  const displayPrice = isEuroMode
    ? (product.alt_price_cents ?? null)  // null → "Consultar"
    : (product.product_variants?.[0]?.price_cents ?? product.base_price_cents);
  const hasPromo = !isEuroMode && product.promo_price_cents != null;
  // base_price_cents=0 with no variants means price not yet confirmed.
  const priceUnconfirmed = product.base_price_cents === 0
    && !product.promo_price_cents
    && (!product.product_variants || product.product_variants.length === 0);
  const euroPriceUnavailable = isEuroMode && product.alt_price_cents == null;
  // Description starts with this sentinel → price is provisional (US$1 reference).
  const isRefPrice = !!product.description?.startsWith("Precio de referencia");
  // If thumbnail_path exists the image is already 1:1; otherwise cover crops inline.
  // 'contain' override still available via image_fit field.
  const imgFit = product.image_fit === "contain" ? "contain" : "cover";
  // Hide + button for products that require WhatsApp consultation instead of cart add:
  // - null-price products (priceUnconfirmed already computed above)
  // - per-kg store products without weight variants configured
  const hasVariants = (product.product_variants?.length ?? 0) > 0;
  const hasOptionGroups = (product.option_groups?.length ?? 0) > 0;
  const needsConsult = priceUnconfirmed || (sellsByWeight && !hasVariants && !hasOptionGroups);
  const showAddButton = ordersEnabled && !needsConsult;

  return (
    <div className="mc-card">
      {/* <a> para rastreabilidad; onClick intercepta para abrir modal en lugar de navegar */}
      <a
        href={productUrl}
        className="mc-card-btn"
        onClick={(e) => { e.preventDefault(); onOpen(); }}
        aria-label={`Ver ${product.name}`}
      >
        <div className={`mc-card-img${imgFit === "contain" ? " mc-card-img--contain" : ""}`}>
          {cardImgUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={cardImgUrl} alt={img?.alt_text ?? product.name} loading="lazy" decoding="async"
              style={{ objectFit: imgFit }} />
          ) : (
            <CardImgPlaceholder />
          )}
        </div>
        <div className="mc-card-body">
          <p className="mc-card-name">{product.name}</p>
          {product.sku && (
            <p className="mc-card-sku">Cód. {product.sku}</p>
          )}
          {showDesc && product.description && (
            <p className="mc-card-desc">{product.description}</p>
          )}
        </div>
      </a>

      {/* Fila inferior: precio a la izquierda, botón "+" a la derecha */}
      <div className="mc-card-footer">
        <div className="mc-card-price-wrap">
          {showPrices && (
            priceUnconfirmed ? (
              <p className="mc-card-price-tbc">Precio por confirmar</p>
            ) : euroPriceUnavailable ? (
              <>
                <p className="mc-card-price-tbc">Consultar</p>
                {product.base_price_cents > 0 && (
                  <p style={{ fontSize: 10, color: 'var(--muted,#596B7D)', margin: '1px 0 0' }}>
                    {money(product.base_price_cents, currency)} en USD
                  </p>
                )}
              </>
            ) : (() => {
              // Para productos con variantes de peso en tienda sells_by_weight, mostrar precio/kg
              if (sellsByWeight && ordersEnabled && hasVariants && !isEuroMode) {
                const pkgCents = pricePerKgCents(product.product_variants);
                const sortedVars = [...product.product_variants]
                  .map(v => ({ ...v, kg: extractWeightKg(v.name) }))
                  .filter(v => v.kg !== null)
                  .sort((a, b) => (a.kg ?? 0) - (b.kg ?? 0));
                const minVar = sortedVars[0];
                if (pkgCents && minVar) {
                  return (
                    <>
                      <p className="mc-card-price" style={{ color: primaryColor }}>
                        {money(pkgCents, currency)}<span style={{ fontSize: 11, fontWeight: 400, color: "var(--muted,#717171)", marginLeft: 2 }}>/kg</span>
                      </p>
                      <p style={{ fontSize: 11, color: "var(--muted,#717171)", margin: "1px 0 0" }}>
                        Desde {minVar.name.split(' ').slice(0, 2).join(' ')} · {money(minVar.price_cents, currency)}
                      </p>
                    </>
                  );
                }
              }
              return (
                <>
                  <p className="mc-card-price" style={{ color: primaryColor }}>
                    {hasPromo ? (
                      <>
                        <span className="mc-card-price-orig">{money(displayPrice ?? 0, activeDisplayCurrency)}</span>
                        {money(product.promo_price_cents!, activeDisplayCurrency)}
                      </>
                    ) : money(displayPrice ?? 0, activeDisplayCurrency)}
                  </p>
                  {/* Dual price: show secondary price below when in EUR mode or when both exist */}
                  {selectedPriceList === 'euro' && product.base_price_cents > 0 && (
                    <p style={{ fontSize: 10, color: 'var(--muted,#596B7D)', margin: '1px 0 0' }}>
                      {money(product.base_price_cents, currency)} en USD
                    </p>
                  )}
                  {selectedPriceList === 'especial' && product.alt_price_cents != null && (
                    <p style={{ fontSize: 10, color: 'var(--muted,#596B7D)', margin: '1px 0 0' }}>
                      {money(product.alt_price_cents, altCurrency ?? 'EUR')} en {altCurrency ?? 'EUR'}
                    </p>
                  )}
                </>
              );
            })()
          )}
          {showPrices && isRefPrice && !priceUnconfirmed && (
            <p className="mc-card-price-ref">Precio de referencia</p>
          )}
          {!showPrices && (
            <p className="mc-card-wa-cta" style={{ color: primaryColor }}>
              Consultar por WhatsApp
            </p>
          )}
        </div>
        {showAddButton && (
          <button
            className="mc-add-btn"
            aria-label={`Agregar ${product.name} al carrito`}
            onClick={onOpen}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="3" strokeLinecap="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}

// ── Catalog Product Dialog (solo catálogo, sin carrito) ───────

function CatalogProductDialog({
  product, imgBase, primaryColor, currency, whatsapp, restaurantName,
  restaurantSlug, showPrices, catalogUrl, onClose,
}: {
  product: AnonProduct;
  imgBase: string;
  primaryColor: string;
  currency: string;
  whatsapp: string | null;
  restaurantName: string;
  restaurantSlug: string;
  showPrices: boolean;
  catalogUrl: string;
  onClose: () => void;
}) {
  const [variantId, setVariantId] = useState(
    product.product_variants.length > 0 ? product.product_variants[0].id : null,
  );
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [imgIdx, setImgIdx]     = useState(0);
  const [copied, setCopied]     = useState(false);
  const dialogRef    = useRef<HTMLDialogElement>(null);
  const touchStartX  = useRef(0);

  const productUrl = buildProductUrl(catalogUrl, product.id);
  const hasOptions = product.product_variants.length > 0 || product.option_groups.length > 0;

  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.showModal();
    return () => {
      document.body.style.overflow = prev;
      dialogRef.current?.close();
      trigger?.focus();
    };
  }, []);

  const images = product.product_images ?? [];
  const currentImg = images[imgIdx];
  const imgUrl = currentImg ? `${imgBase}/${currentImg.storage_path}` : null;
  const hasGallery = images.length > 1;

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!hasGallery) return;
    if (e.key === "ArrowLeft")  { e.preventDefault(); setImgIdx((i) => (i - 1 + images.length) % images.length); }
    if (e.key === "ArrowRight") { e.preventDefault(); setImgIdx((i) => (i + 1) % images.length); }
  }

  function toggleOption(groupId: string, optId: string, maxSel: number) {
    setSelected((prev) => {
      const cur = prev[groupId] ?? [];
      if (cur.includes(optId)) return { ...prev, [groupId]: cur.filter((id) => id !== optId) };
      if (cur.length >= maxSel) {
        if (maxSel === 1) return { ...prev, [groupId]: [optId] };
        return prev;
      }
      return { ...prev, [groupId]: [...cur, optId] };
    });
  }

  function buildWhatsAppUrl() {
    if (!whatsapp) return null;
    const number = whatsapp.replace(/\D/g, "");
    const variant = product.product_variants.find((v) => v.id === variantId);
    const opts = product.option_groups.flatMap((g) =>
      (selected[g.id] ?? []).map((id) => g.options.find((o) => o.id === id)?.name ?? ""),
    ).filter(Boolean);

    if (!showPrices) {
      // Price-hidden mode: inquiry message without any monetary reference
      const lines = [
        `Hola, me interesa el producto *${product.name}*.`,
      ];
      if (variant) lines.push(`Variante: ${variant.name}`);
      if (opts.length) lines.push(`Opciones: ${opts.join(", ")}`);
      lines.push(`Puedes verlo aquí: ${productUrl}`);
      return `https://wa.me/${number}?text=${encodeURIComponent(lines.join("\n"))}`;
    }

    // Price-visible mode: original behaviour with price included
    const priceCents = variant?.price_cents ?? product.promo_price_cents ?? product.base_price_cents;
    const optsDeltaCents = product.option_groups.flatMap((g) =>
      (selected[g.id] ?? []).map((id) => g.options.find((o) => o.id === id)?.price_delta_cents ?? 0),
    ).reduce((a, b) => a + b, 0);
    const totalCents = priceCents + optsDeltaCents;

    const priceUnconfirmed = product.base_price_cents === 0
      && !product.promo_price_cents
      && product.product_variants.length === 0;

    const isRefPriceWa = !!product.description?.startsWith("Precio de referencia");

    if (priceUnconfirmed) {
      const lines = [
        `Hola, me interesa el producto *${product.name}* de *${restaurantName}*.`,
        "Quisiera conocer su precio y las opciones de personalización.",
      ];
      if (opts.length) lines.push(`Opciones de interés: ${opts.join(", ")}`);
      lines.push(`Puedes verlo aquí: ${productUrl}`);
      return `https://wa.me/${number}?text=${encodeURIComponent(lines.join("\n"))}`;
    }

    const lines = [
      `Hola, me interesa este producto de *${restaurantName}*:`,
      "",
      `*${product.name}*`,
    ];
    if (variant) lines.push(`Variante: ${variant.name}`);
    if (opts.length) lines.push(`Opciones: ${opts.join(", ")}`);
    if (isRefPriceWa) {
      lines.push(`Precio de referencia: ${money(totalCents, currency)} (consultar precio final)`);
    } else {
      lines.push(`Precio: ${money(totalCents, currency)}`);
    }
    lines.push("", "¿Está disponible?");
    lines.push(`Puedes verlo aquí: ${productUrl}`);
    return `https://wa.me/${number}?text=${encodeURIComponent(lines.join("\n"))}`;
  }

  function handleCopyLink() {
    if (navigator?.clipboard) {
      navigator.clipboard.writeText(productUrl).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
      }).catch(() => {
        window.prompt("Copia este enlace:", productUrl);
      });
    } else {
      window.prompt("Copia este enlace:", productUrl);
    }
  }

  const waUrl = buildWhatsAppUrl();
  const displayPrice = product.product_variants.find((v) => v.id === variantId)?.price_cents
    ?? product.promo_price_cents
    ?? product.base_price_cents;

  // A product with base_price_cents=0 and no variants has no confirmed price yet.
  const priceUnconfirmed = product.base_price_cents === 0
    && !product.promo_price_cents
    && product.product_variants.length === 0;

  const catalogFooterContent = (
    <>
      {waUrl ? (
        <a href={waUrl} target="_blank" rel="noopener noreferrer"
          className="button full"
          style={{ background: "#25d366", borderColor: "#25d366", textDecoration: "none", gap: 10 }}
          onClick={() => import("@/lib/analytics-client").then(({ trackWaClick }) =>
            trackWaClick({ restaurantSlug, productId: product.id, target: "product" })).catch(() => {})}>
          <WaIcon />
          Consultar por WhatsApp
        </a>
      ) : (
        <p style={{ fontSize: 12, color: "var(--muted)", textAlign: "center", margin: 0 }}>
          Contacta al negocio para consultar disponibilidad.
        </p>
      )}
      <button
        type="button"
        onClick={handleCopyLink}
        style={{
          display: "block", width: "100%", marginTop: 8, padding: "8px 12px",
          background: "transparent", border: "1px solid var(--border, #e5e5e5)", borderRadius: 8,
          fontSize: 13, color: copied ? "#25d366" : "var(--muted, #777)",
          cursor: "pointer", textAlign: "center", transition: "color 0.2s",
        }}
        aria-label={copied ? "Enlace copiado al portapapeles" : "Copiar enlace del producto"}
      >
        {copied ? "✓ Enlace copiado" : "Copiar enlace"}
      </button>
    </>
  );

  return (
    <dialog
      ref={dialogRef}
      className="product-dialog pd-catalog"
      aria-labelledby="pd-name-catalog"
      style={{ '--pd-gallery-ratio': hasOptions ? '0.4' : '0.52' } as React.CSSProperties}
      onClick={(e) => { if (e.target === dialogRef.current) onClose(); }}
      onCancel={onClose}
      onKeyDown={handleKeyDown}
    >
      {/* Close button — absolute on dialog, always visible */}
      <button type="button" className="pd-close-btn" onClick={onClose} aria-label="Cerrar">
        <CloseIcon />
      </button>

      {/* Two-column on desktop, single column on mobile */}
      <div className="pd-layout">
        {/* Gallery column */}
        <div
          className="pd-gallery-col"
          onTouchStart={(e) => { touchStartX.current = e.touches[0].clientX; }}
          onTouchEnd={(e) => {
            const delta = e.changedTouches[0].clientX - touchStartX.current;
            if (!hasGallery) return;
            if (delta > 40)  setImgIdx((i) => (i - 1 + images.length) % images.length);
            if (delta < -40) setImgIdx((i) => (i + 1) % images.length);
          }}
        >
          <div className="pd-img-section">
            {imgUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                className={`pd-img${product.image_fit === "contain" ? " pd-img--contain" : ""}`}
                src={imgUrl}
                alt={currentImg?.alt_text || product.name}
              />
            ) : (
              <ImgPlaceholder />
            )}
            {hasGallery && (
              <>
                <span className="pd-gallery-counter" aria-live="polite" aria-atomic="true">
                  {imgIdx + 1} / {images.length}
                </span>
                <button type="button" className="pd-gallery-btn pd-gallery-prev"
                  onClick={() => setImgIdx((i) => (i - 1 + images.length) % images.length)}
                  aria-label="Imagen anterior">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><polyline points="15 18 9 12 15 6" /></svg>
                </button>
                <button type="button" className="pd-gallery-btn pd-gallery-next"
                  onClick={() => setImgIdx((i) => (i + 1) % images.length)}
                  aria-label="Imagen siguiente">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><polyline points="9 18 15 12 9 6" /></svg>
                </button>
                <div className="pd-thumbs" role="tablist" aria-label="Galería de imágenes">
                  {images.map((img, i) => {
                    const tSrc = `${imgBase}/${img.thumbnail_path ?? img.storage_path}`;
                    return (
                      <button key={img.id} type="button" role="tab"
                        className={`pd-thumb${i === imgIdx ? " pd-thumb--on" : ""}`}
                        onClick={() => setImgIdx(i)}
                        aria-label={`Imagen ${i + 1} de ${images.length}`}
                        aria-selected={i === imgIdx}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={tSrc} alt="" loading="lazy" />
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Info column — scrollable */}
        <div className="pd-info-col">
          <div className="pd-content">
            <h2 id="pd-name-catalog" className="pd-name">{product.name}</h2>
            {showPrices && (
              priceUnconfirmed ? (
                <p className="pd-price-tbc">Precio por confirmar</p>
              ) : (
                <p className="pd-price" style={{ color: primaryColor }}>{money(displayPrice, currency)}</p>
              )
            )}
            {product.description && (
              <p className="pd-desc">{product.description}</p>
            )}
          </div>

          {product.product_variants.length > 0 && (
            <fieldset>
              <legend>
                Variante{" "}
                {variantId === null && (
                  <span style={{ background: primaryTint(primaryColor, 0.12), color: primaryColor, borderRadius: 20, padding: "2px 8px", fontSize: 11 }}>
                    Selecciona
                  </span>
                )}
              </legend>
              {product.product_variants.map((v) => (
                <label key={v.id} className="option-row">
                  <span>
                    <input type="radio" name="catalog-variant" value={v.id}
                      checked={variantId === v.id} onChange={() => setVariantId(v.id)}
                      style={{ accentColor: primaryColor }} />
                    {v.name}
                  </span>
                  {showPrices && <span>{money(v.price_cents, currency)}</span>}
                </label>
              ))}
            </fieldset>
          )}

          {product.option_groups.map((g) => (
            <fieldset key={g.id}>
              <legend>
                {g.name}{" "}
                <span style={{ background: "#f5f5f5", color: "#777", borderRadius: 20, padding: "2px 8px", fontSize: 11 }}>
                  Opcional
                </span>
              </legend>
              {g.options.map((opt) => {
                const isSel = (selected[g.id] ?? []).includes(opt.id);
                return (
                  <label key={opt.id} className="option-row">
                    <span>
                      <input type={g.max_selections === 1 ? "radio" : "checkbox"}
                        name={`catalog-group-${g.id}`} checked={isSel}
                        onChange={() => toggleOption(g.id, opt.id, g.max_selections)}
                        style={{ accentColor: primaryColor }} />
                      {opt.name}
                    </span>
                    {showPrices && opt.price_delta_cents !== 0 && <span>+{money(opt.price_delta_cents, currency)}</span>}
                  </label>
                );
              })}
            </fieldset>
          ))}

          <div style={{ height: 8 }} />

          {/* Desktop footer — inside info scroll */}
          <div className="pd-footer pd-footer--desktop">{catalogFooterContent}</div>
        </div>
      </div>

      {/* Mobile footer — sticky at bottom, outside scroll */}
      <div className="pd-footer pd-footer--mobile">{catalogFooterContent}</div>
    </dialog>
  );
}

// ── Product Dialog (pedidos) ──────────────────────────────────

function ProductDialog({
  product, imgBase, primaryColor, currency, onClose, onAdd,
}: {
  product: AnonProduct;
  imgBase: string;
  primaryColor: string;
  currency: string;
  onClose: () => void;
  onAdd: (entry: CartEntry) => void;
}) {
  const hasVariants = product.product_variants.length > 0;
  const [variantId, setVariantId] = useState(hasVariants ? product.product_variants[0].id : null);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [qty, setQty] = useState(1);
  const [imgIdx, setImgIdx]     = useState(0);
  const [validationError, setValidationError] = useState<string | null>(null);
  const dialogRef   = useRef<HTMLDialogElement>(null);
  const touchStartX = useRef(0);

  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.showModal();
    return () => {
      document.body.style.overflow = prev;
      dialogRef.current?.close();
      trigger?.focus();
    };
  }, []);

  const variantPrice = hasVariants
    ? (product.product_variants.find((v) => v.id === variantId)?.price_cents ?? product.base_price_cents)
    : (product.promo_price_cents ?? product.base_price_cents);

  const optionTotal = Object.values(selected).flat().reduce((sum, optId) => {
    const delta = product.option_groups.flatMap((g) => g.options)
      .find((o) => o.id === optId)?.price_delta_cents ?? 0;
    return sum + delta;
  }, 0);

  const unitPrice = variantPrice + optionTotal;
  const total = unitPrice * qty;

  const images     = product.product_images ?? [];
  const currentImg = images[imgIdx];
  const imgUrl     = currentImg ? `${imgBase}/${currentImg.storage_path}` : null;
  const hasGallery = images.length > 1;

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!hasGallery) return;
    if (e.key === "ArrowLeft")  { e.preventDefault(); setImgIdx((i) => (i - 1 + images.length) % images.length); }
    if (e.key === "ArrowRight") { e.preventDefault(); setImgIdx((i) => (i + 1) % images.length); }
  }

  function toggleOption(groupId: string, optId: string, maxSel: number) {
    setSelected((prev) => {
      const cur = prev[groupId] ?? [];
      if (cur.includes(optId)) return { ...prev, [groupId]: cur.filter((id) => id !== optId) };
      if (cur.length >= maxSel) {
        if (maxSel === 1) return { ...prev, [groupId]: [optId] };
        return prev;
      }
      return { ...prev, [groupId]: [...cur, optId] };
    });
  }

  function handleAdd() {
    setValidationError(null);
    for (const g of product.option_groups) {
      const sel = selected[g.id] ?? [];
      if (sel.length < g.min_selections) {
        setValidationError(`Selecciona al menos ${g.min_selections} opción(es) en "${g.name}".`);
        return;
      }
      if (sel.length > g.max_selections) {
        setValidationError(`Máximo ${g.max_selections} opción(es) en "${g.name}".`);
        return;
      }
    }
    const options: CartOption[] = product.option_groups.flatMap((g) =>
      (selected[g.id] ?? []).map((optId) => {
        const opt = g.options.find((o) => o.id === optId)!;
        return {
          groupId: g.id, groupName: g.name, optionId: optId,
          optionName: opt.name, priceDeltaCents: opt.price_delta_cents,
        };
      }),
    );
    const key = cartKey(product.id, variantId, options);
    const variant = product.product_variants.find((v) => v.id === variantId) ?? null;
    onAdd({
      key, productId: product.id, productName: product.name,
      variantId, variantName: variant?.name ?? null, options, quantity: qty, unitPriceCents: unitPrice,
    });
    onClose();
  }

  const ordersFooterContent = (
    <>
      <button type="button" className="button full"
        style={{ background: primaryColor, borderColor: primaryColor }}
        onClick={handleAdd}>
        Agregar · {money(total, currency)}
      </button>
    </>
  );

  return (
    <dialog
      ref={dialogRef}
      className="product-dialog"
      aria-labelledby="pd-name-orders"
      onClick={(e) => { if (e.target === dialogRef.current) onClose(); }}
      onCancel={onClose}
      onKeyDown={handleKeyDown}
    >
      {/* Close button — absolute on dialog */}
      <button type="button" className="pd-close-btn" onClick={onClose} aria-label="Cerrar">
        <CloseIcon />
      </button>

      {/* Two-column on desktop, single column on mobile */}
      <div className="pd-layout">
        {/* Gallery column */}
        <div
          className="pd-gallery-col"
          onTouchStart={(e) => { touchStartX.current = e.touches[0].clientX; }}
          onTouchEnd={(e) => {
            const delta = e.changedTouches[0].clientX - touchStartX.current;
            if (!hasGallery) return;
            if (delta > 40)  setImgIdx((i) => (i - 1 + images.length) % images.length);
            if (delta < -40) setImgIdx((i) => (i + 1) % images.length);
          }}
        >
          <div className="pd-img-section">
            {imgUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="pd-img" src={imgUrl} alt={currentImg?.alt_text || product.name} />
            ) : (
              <ImgPlaceholder />
            )}
            {hasGallery && (
              <>
                <span className="pd-gallery-counter" aria-live="polite" aria-atomic="true">
                  {imgIdx + 1} / {images.length}
                </span>
                <button type="button" className="pd-gallery-btn pd-gallery-prev"
                  onClick={() => setImgIdx((i) => (i - 1 + images.length) % images.length)}
                  aria-label="Imagen anterior">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><polyline points="15 18 9 12 15 6" /></svg>
                </button>
                <button type="button" className="pd-gallery-btn pd-gallery-next"
                  onClick={() => setImgIdx((i) => (i + 1) % images.length)}
                  aria-label="Imagen siguiente">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><polyline points="9 18 15 12 9 6" /></svg>
                </button>
                <div className="pd-thumbs" role="tablist" aria-label="Galería de imágenes">
                  {images.map((img, i) => {
                    const tSrc = `${imgBase}/${img.thumbnail_path ?? img.storage_path}`;
                    return (
                      <button key={img.id} type="button" role="tab"
                        className={`pd-thumb${i === imgIdx ? " pd-thumb--on" : ""}`}
                        onClick={() => setImgIdx(i)}
                        aria-label={`Imagen ${i + 1} de ${images.length}`}
                        aria-selected={i === imgIdx}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={tSrc} alt="" loading="lazy" />
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Info column — scrollable */}
        <div className="pd-info-col">
          <div className="pd-content">
            <h2 id="pd-name-orders" className="pd-name">{product.name}</h2>
            <p className="pd-price" style={{ color: primaryColor }}>{money(unitPrice, currency)}</p>
            {product.description && (
              <p className="pd-desc">{product.description}</p>
            )}
          </div>

          {hasVariants && (
            <fieldset>
              <legend>
                Variante{" "}
                <span style={{ background: primaryTint(primaryColor, 0.12), color: primaryColor, borderRadius: 20, padding: "2px 8px", fontSize: 11 }}>
                  Obligatorio
                </span>
              </legend>
              {product.product_variants.map((v) => (
                <label key={v.id} className="option-row">
                  <span>
                    <input type="radio" name="variant" value={v.id}
                      checked={variantId === v.id} onChange={() => setVariantId(v.id)}
                      style={{ accentColor: primaryColor }} />
                    {v.name}
                  </span>
                  <span>{money(v.price_cents, currency)}</span>
                </label>
              ))}
            </fieldset>
          )}

          {product.option_groups.map((g) => (
            <fieldset key={g.id}>
              <legend>
                {g.name}{" "}
                <span style={{
                  background: g.min_selections > 0 ? primaryTint(primaryColor, 0.12) : "#f5f5f5",
                  color: g.min_selections > 0 ? primaryColor : "#777",
                  borderRadius: 20, padding: "2px 8px", fontSize: 11,
                }}>
                  {g.min_selections > 0 ? "Obligatorio" : "Opcional"}
                </span>
                {g.max_selections > 1 && (
                  <span style={{ fontSize: 11, color: "#777", marginLeft: 6 }}>Máx. {g.max_selections}</span>
                )}
              </legend>
              {g.options.map((opt) => {
                const isSel = (selected[g.id] ?? []).includes(opt.id);
                return (
                  <label key={opt.id} className="option-row">
                    <span>
                      <input type={g.max_selections === 1 ? "radio" : "checkbox"}
                        name={`group-${g.id}`} checked={isSel}
                        onChange={() => toggleOption(g.id, opt.id, g.max_selections)}
                        style={{ accentColor: primaryColor }} />
                      {opt.name}
                    </span>
                    {opt.price_delta_cents !== 0 && <span>+{money(opt.price_delta_cents, currency)}</span>}
                  </label>
                );
              })}
            </fieldset>
          ))}

          <div style={{ padding: "16px 24px 4px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <span style={{ fontSize: 13, fontWeight: 500 }}>Cantidad</span>
            <div className="pd-qty-row">
              <button type="button" className="pd-qty-btn"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                aria-label="Reducir cantidad" disabled={qty <= 1}>
                −
              </button>
              <span className="pd-qty-val" aria-live="polite">{qty}</span>
              <button type="button" className="pd-qty-btn"
                onClick={() => setQty((q) => Math.min(20, q + 1))}
                aria-label="Aumentar cantidad" disabled={qty >= 20}>
                +
              </button>
            </div>
          </div>

          {validationError && (
            <p className="error" style={{ padding: "0 24px 8px", margin: 0 }}>{validationError}</p>
          )}

          <div style={{ height: 8 }} />

          {/* Desktop footer — inside info scroll */}
          <div className="pd-footer pd-footer--desktop">{ordersFooterContent}</div>
        </div>
      </div>

      {/* Mobile footer — sticky at bottom, outside scroll */}
      <div className="pd-footer pd-footer--mobile">{ordersFooterContent}</div>
    </dialog>
  );
}

// ── Checkout Form ─────────────────────────────────────────────

function CheckoutForm({
  restaurant, config, cart, deliveryZones, paymentMethods, onBack,
}: {
  restaurant: Restaurant;
  config: PublicRestaurantConfig | null;
  cart: CartEntry[];
  deliveryZones: PublicDeliveryZone[];
  paymentMethods: PublicPaymentMethod[];
  onBack: () => void;
}) {
  const router = useRouter();
  const cur = restaurant.currency;
  const pickupOk = config?.pickup_enabled ?? false;
  const deliveryOk = config?.delivery_enabled ?? false;
  const defaultModality = pickupOk ? "pickup" : "delivery";

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [modality, setModality] = useState<"pickup" | "delivery">(defaultModality as "pickup" | "delivery");
  const [zoneId, setZoneId] = useState(deliveryZones[0]?.id ?? "");
  const [address, setAddress] = useState("");
  const [paymentId, setPaymentId] = useState(paymentMethods[0]?.id ?? "");
  const [notes, setNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [priceChanged, setPriceChanged] = useState<{ actual: number; sub: number; fee: number } | null>(null);
  const idempotencyKeyRef = useRef(generateIdempotencyKey());

  const subtotal = cart.reduce((s, it) => s + it.unitPriceCents * it.quantity, 0);
  const selectedZone = deliveryZones.find((z) => z.id === zoneId);
  const deliveryFee = modality === "delivery" ? (selectedZone?.fee_cents ?? 0) : 0;
  const total = subtotal + deliveryFee;

  async function handleSubmit(acknowledgedTotal: number) {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    setPriceChanged(null);

    const body: PlaceOrderRequest = {
      restaurantId: restaurant.id,
      idempotencyKey: idempotencyKeyRef.current,
      acknowledgedTotalCents: acknowledgedTotal,
      customerName: name.trim(),
      customerPhone: phone.trim(),
      modality,
      deliveryZoneId: modality === "delivery" ? zoneId : null,
      deliveryAddress: modality === "delivery" ? address.trim() : "",
      paymentMethodId: paymentId,
      notes: notes.trim(),
      items: cart.map((it) => ({
        productId: it.productId,
        variantId: it.variantId,
        options: it.options.map((o) => ({ optionGroupId: o.groupId, optionId: o.optionId })),
        quantity: it.quantity,
      })),
    };

    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json() as PlaceOrderResponse | PriceChangedResponse | { error: string };
      if (res.ok) {
        router.push((json as PlaceOrderResponse).redirectTo);
        return;
      }
      if (res.status === 422 && "priceChanged" in json && json.priceChanged) {
        const pc = json as PriceChangedResponse;
        setPriceChanged({ actual: pc.actualTotalCents, sub: pc.actualSubtotalCents, fee: pc.actualDeliveryFeeCents });
        setIsSubmitting(false);
        return;
      }
      setError(("error" in json ? json.error : null) ?? "Error al crear el pedido.");
    } catch {
      setError("Error de red. Verifica tu conexión e intenta de nuevo.");
    }
    setIsSubmitting(false);
  }

  function onConfirmPriceChange() {
    if (!priceChanged) return;
    idempotencyKeyRef.current = generateIdempotencyKey();
    handleSubmit(priceChanged.actual);
  }

  const canSubmit = name.trim().length >= 1 && phone.trim().length >= 5 && paymentId &&
    (modality === "pickup" || (zoneId && address.trim().length >= 5));

  return (
    <div style={{ maxWidth: 560, margin: "0 auto", padding: "24px 20px 64px" }}>
      <button type="button" onClick={onBack} className="text-link" style={{ marginBottom: 20, display: "block" }}>
        ← Volver al menú
      </button>
      <h1 style={{ fontSize: 22, letterSpacing: -0.5, marginBottom: 24 }}>Finalizar pedido</h1>

      <div className="dashboard-card" style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: 15, marginBottom: 16 }}>Datos de contacto</h2>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div className="field">
            <label>Nombre *</label>
            <input type="text" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="Tu nombre" />
          </div>
          <div className="field">
            <label>Teléfono *</label>
            <input type="tel" maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+58 412 000 0000" />
          </div>
        </div>
      </div>

      <div className="dashboard-card" style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: 15, marginBottom: 16 }}>Modalidad de entrega</h2>
        <div style={{ display: "flex", gap: 12, marginBottom: 16 }}>
          {pickupOk && (
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 14 }}>
              <input type="radio" value="pickup" checked={modality === "pickup"} onChange={() => setModality("pickup")} style={{ accentColor: "var(--menu-primary, var(--purple))" }} />
              Retiro en local
              {config?.pickup_address && <span style={{ color: "#777", fontSize: 12 }}>({config.pickup_address})</span>}
            </label>
          )}
          {deliveryOk && (
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 14 }}>
              <input type="radio" value="delivery" checked={modality === "delivery"} onChange={() => setModality("delivery")} style={{ accentColor: "var(--menu-primary, var(--purple))" }} />
              Delivery
            </label>
          )}
        </div>
        {modality === "delivery" && (
          <>
            {deliveryZones.length > 0 ? (
              <div className="field">
                <label>Zona de delivery *</label>
                <select value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
                  {deliveryZones.map((z) => (
                    <option key={z.id} value={z.id}>
                      {z.name} — {money(z.fee_cents, cur)}
                      {z.minimum_order_cents > 0 ? ` (mín. ${money(z.minimum_order_cents, cur)})` : ""}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <p style={{ fontSize: 13, color: "#777" }}>No hay zonas de delivery disponibles.</p>
            )}
            <div className="field">
              <label>Dirección de entrega *</label>
              <input type="text" maxLength={300} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Av. Principal, Edificio X, Apto 3" />
            </div>
          </>
        )}
      </div>

      <div className="dashboard-card" style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: 15, marginBottom: 16 }}>Medio de pago</h2>
        {paymentMethods.length === 0 ? (
          <p style={{ fontSize: 13, color: "#777" }}>No hay medios de pago configurados.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {paymentMethods.map((pm) => (
              <label key={pm.id} style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", fontSize: 14 }}>
                <input type="radio" value={pm.id} checked={paymentId === pm.id} onChange={() => setPaymentId(pm.id)} style={{ accentColor: "var(--menu-primary, var(--purple))" }} />
                {pm.name}
              </label>
            ))}
          </div>
        )}
        <p style={{ fontSize: 11, color: "#888", marginTop: 10 }}>
          Las instrucciones de pago se mostrarán en la confirmación del pedido.
        </p>
      </div>

      <div className="dashboard-card" style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: 15, marginBottom: 12 }}>Observaciones</h2>
        <textarea maxLength={500} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)}
          placeholder="Alergias, instrucciones especiales…"
          style={{ width: "100%", resize: "vertical", border: "1px solid var(--border)", borderRadius: 8, padding: "10px 12px", fontSize: 13, fontFamily: "inherit" }} />
      </div>

      <div className="dashboard-card" style={{ marginBottom: 20 }}>
        <h2 style={{ fontSize: 15, marginBottom: 12 }}>Resumen</h2>
        {cart.map((it) => (
          <div key={it.key} style={{ display: "flex", justifyContent: "space-between", gap: 12, marginBottom: 8, fontSize: 13 }}>
            <div>
              <span>{it.productName}</span>
              {it.variantName && <span style={{ color: "#777" }}> · {it.variantName}</span>}
              {it.options.map((o, oi) => (
                <span key={oi} style={{ color: "#777" }}> · {o.optionName}</span>
              ))}
              <span style={{ color: "#777" }}> × {it.quantity}</span>
            </div>
            <span style={{ flexShrink: 0 }}>{money(it.unitPriceCents * it.quantity, cur)}</span>
          </div>
        ))}
        <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10, marginTop: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
            <span style={{ color: "#777" }}>Subtotal</span><span>{money(subtotal, cur)}</span>
          </div>
          {modality === "delivery" && (
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 4 }}>
              <span style={{ color: "#777" }}>Delivery</span><span>{money(deliveryFee, cur)}</span>
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 16, borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 4 }}>
            <span>Total</span><span>{money(total, cur)}</span>
          </div>
        </div>
      </div>

      {priceChanged && (
        <div style={{ background: "#fff3cd", border: "1px solid #ffc107", borderRadius: 10, padding: "14px 18px", marginBottom: 16 }}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>Los precios cambiaron</div>
          <div style={{ fontSize: 13 }}>
            Subtotal: {money(priceChanged.sub, cur)} | Delivery: {money(priceChanged.fee, cur)} | <strong>Total: {money(priceChanged.actual, cur)}</strong>
          </div>
          <button type="button" className="button small" style={{ marginTop: 10 }} onClick={onConfirmPriceChange} disabled={isSubmitting}>
            Confirmar con el nuevo total
          </button>
        </div>
      )}

      {error && <p className="auth-error" role="alert">{error}</p>}

      <button type="button" className="button full" disabled={!canSubmit || isSubmitting}
        onClick={() => handleSubmit(total)} style={{ marginTop: 8 }}>
        {isSubmitting ? "Enviando pedido…" : `Confirmar pedido · ${money(total, cur)}`}
      </button>

      <p style={{ fontSize: 11, color: "#888", marginTop: 12, textAlign: "center" }}>
        Al confirmar, el restaurante recibirá tu pedido. La aceptación y el pago se verificarán por separado.
      </p>
    </div>
  );
}

// ── Side cart panel ───────────────────────────────────────────

function CartPanel({
  cart,
  imgBase,
  categories,
  primaryColor,
  currency,
  onClose,
  onChangeQty,
  onRemove,
  onClear,
  onCheckout,
}: {
  cart: CartEntry[];
  imgBase: string;
  categories: PublicCategory[];
  primaryColor: string;
  currency: string;
  onClose: () => void;
  onChangeQty: (key: string, delta: number) => void;
  onRemove: (key: string) => void;
  onClear: () => void;
  onCheckout: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  // Scroll lock + initial focus
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => { document.body.style.overflow = prev; };
  }, []);

  // Escape closes (unless clear-confirm is open)
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (showClearConfirm) { setShowClearConfirm(false); return; }
        onClose();
      }
    }
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose, showClearConfirm]);

  // Focus trap within panel
  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if (e.key !== "Tab" || showClearConfirm) return;
      const el = panelRef.current;
      if (!el) return;
      const nodes = el.querySelectorAll<HTMLElement>('button:not([disabled]),[href],[tabindex]:not([tabindex="-1"])');
      if (!nodes.length) return;
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (e.shiftKey) { if (document.activeElement === first) { e.preventDefault(); last.focus(); } }
      else            { if (document.activeElement === last)  { e.preventDefault(); first.focus(); } }
    }
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [showClearConfirm]);

  // Build product-image lookup from categories (uses thumbnail when available)
  const imageMap = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const cat of categories) {
      for (const p of (cat.products as AnonProduct[])) {
        const img = p.product_images?.[0];
        m.set(p.id, img?.thumbnail_path ?? img?.storage_path ?? null);
      }
    }
    return m;
  }, [categories]);

  const subtotal  = cart.reduce((s, it) => s + it.unitPriceCents * it.quantity, 0);
  const itemCount = cart.reduce((s, it) => s + it.quantity, 0);

  if (typeof document === "undefined") return null;
  return createPortal(
    <>
      {/* Overlay */}
      <div className="sc-overlay" onClick={onClose} aria-hidden="true" />

      {/* Panel */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Tu pedido"
        className="sc-panel"
        tabIndex={-1}
      >
        {/* ── Header ── */}
        <div className="sc-header">
          <h2 className="sc-title">Tu pedido</h2>
          <div className="sc-header-actions">
            {cart.length > 0 && (
              <button
                className="sc-clear-btn"
                onClick={() => setShowClearConfirm(true)}
                aria-label="Vaciar carrito"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
                  stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                  aria-hidden="true">
                  <polyline points="3 6 5 6 21 6"/>
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                  <path d="M10 11v6"/><path d="M14 11v6"/>
                  <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                </svg>
                Vaciar
              </button>
            )}
            <button
              ref={closeRef}
              className="sc-close-btn"
              onClick={onClose}
              aria-label="Cerrar carrito"
            >
              <CloseIcon />
            </button>
          </div>
        </div>

        {/* ── Body (scrollable) ── */}
        <div className="sc-body">
          {cart.length === 0 ? (
            <div className="sc-empty">
              <svg width="52" height="52" viewBox="0 0 24 24" fill="none"
                stroke="#D1D5DB" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"
                aria-hidden="true">
                <circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/>
                <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>
              </svg>
              <p className="sc-empty-title">Tu carrito está vacío</p>
              <p className="sc-empty-sub">Agrega productos para comenzar tu pedido.</p>
              <button
                className="sc-explore-btn"
                style={{ color: primaryColor, borderColor: primaryColor }}
                onClick={onClose}
              >
                Explorar productos
              </button>
            </div>
          ) : (
            cart.map((entry) => {
              const imgPath = imageMap.get(entry.productId);
              const imgSrc  = imgPath ? `${imgBase}/${imgPath}` : null;
              const lineTotal = entry.unitPriceCents * entry.quantity;
              return (
                <div key={entry.key} className="sc-item">
                  {/* Thumbnail */}
                  <div className="sc-item-img" aria-hidden="true">
                    {imgSrc
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={imgSrc} alt="" />
                      : <div className="sc-item-ph" />}
                  </div>

                  {/* Info */}
                  <div className="sc-item-body">
                    <p className="sc-item-name">{entry.productName}</p>
                    {(entry.variantName || entry.options.length > 0) && (
                      <p className="sc-item-extras">
                        {[
                          entry.variantName,
                          ...entry.options.map((o) =>
                            o.priceDeltaCents > 0
                              ? `${o.optionName} +${money(o.priceDeltaCents, currency)}`
                              : o.optionName
                          ),
                        ].filter(Boolean).join(" · ")}
                      </p>
                    )}
                    <div className="sc-item-row">
                      {/* Qty controls */}
                      <div className="sc-qty-ctrl" role="group"
                        aria-label={`Cantidad de ${entry.productName}`}>
                        <button
                          className="sc-qty-btn"
                          onClick={() => onChangeQty(entry.key, -1)}
                          aria-label="Reducir cantidad"
                        >−</button>
                        <span className="sc-qty-val" aria-live="polite" aria-atomic="true">
                          {entry.quantity}
                        </span>
                        <button
                          className="sc-qty-btn"
                          onClick={() => onChangeQty(entry.key, 1)}
                          aria-label="Aumentar cantidad"
                        >+</button>
                      </div>
                      <span className="sc-item-price">{money(lineTotal, currency)}</span>
                    </div>
                  </div>

                  {/* Remove */}
                  <button
                    className="sc-item-del"
                    onClick={() => onRemove(entry.key)}
                    aria-label={`Quitar ${entry.productName}`}
                  >×</button>
                </div>
              );
            })
          )}
        </div>

        {/* ── Footer ── */}
        {cart.length > 0 && (
          <div className="sc-footer">
            <div className="sc-subtotal-row">
              <span className="sc-subtotal-label">
                Subtotal
                <span className="sc-subtotal-count">
                  ({itemCount} {itemCount === 1 ? "producto" : "productos"})
                </span>
              </span>
              <span className="sc-subtotal-val">{money(subtotal, currency)}</span>
            </div>
            <p className="sc-subtotal-note">
              El costo de entrega y otros cargos se calculan al finalizar.
            </p>
            <button
              className="sc-checkout-btn"
              style={{ background: primaryColor }}
              onClick={onCheckout}
            >
              Continuar con el pedido
            </button>
          </div>
        )}
      </div>

      {/* ── Clear confirmation modal ── */}
      {showClearConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar vaciar carrito"
          className="sc-confirm-wrap"
        >
          <div className="sc-confirm">
            <p className="sc-confirm-title">¿Vaciar el carrito?</p>
            <p className="sc-confirm-desc">Se eliminarán todos los productos.</p>
            <div className="sc-confirm-actions">
              <button
                className="sc-confirm-cancel"
                onClick={() => setShowClearConfirm(false)}
              >
                Cancelar
              </button>
              <button
                className="sc-confirm-ok"
                onClick={() => { onClear(); setShowClearConfirm(false); }}
              >
                Vaciar
              </button>
            </div>
          </div>
        </div>
      )}
    </>,
    document.body
  );
}

// ── WhatsApp Simple Cart components (checkout_mode = whatsapp_simple) ────────

function AddedToast({
  productName, qty, priceCents, showPrices, currency, primaryColor,
  onViewCart, onDismiss,
}: {
  productName: string; qty: number; priceCents: number;
  showPrices: boolean; currency: string; primaryColor: string;
  onViewCart: () => void; onDismiss: () => void;
}) {
  useEffect(() => {
    const t = setTimeout(onDismiss, 3500);
    return () => clearTimeout(t);
  }, [onDismiss]);

  // Toast renders via createPortal (outside rm-catalog-root), so CSS vars like
  // --menu-primary are not available. Use inline style to inherit the store's color.
  return createPortal(
    <div className="wsc-toast" role="status" aria-live="polite" style={{ background: primaryColor }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,.85)"
        strokeWidth="2.5" strokeLinecap="round" aria-hidden="true" style={{ flexShrink: 0 }}>
        <polyline points="20 6 9 17 4 12" />
      </svg>
      <div className="wsc-toast-text">
        <p className="wsc-toast-title">Agregado al carrito</p>
        <p className="wsc-toast-sub">
          {productName}{qty > 1 ? ` ×${qty}` : ""}
          {showPrices ? ` · ${money(priceCents, currency)}` : ""}
        </p>
      </div>
      <button className="wsc-toast-view" onClick={onViewCart}>Ver carrito</button>
      <button className="wsc-toast-close" onClick={onDismiss} aria-label="Cerrar">×</button>
    </div>,
    document.body,
  );
}

// ── Color helpers for SimpleVariantPicker ────────────────────────────────────

const SVP_COLOR_HEX: Record<string, string> = {
  "rosado": "#F9A8C9", "rosa": "#F9A8C9", "fucsia": "#EC4899", "coral": "#FB7185", "salmon": "#FCA5A5",
  "menta": "#6EE7B7", "verde": "#10B981", "verde militar": "#4B5320", "verde-militar": "#4B5320",
  "oliva": "#65A30D", "khaki": "#C4A45A",
  "beige": "#D4B896", "crema": "#FEF3C7", "cafe": "#92400E", "marrón": "#7C4E2D", "marron": "#7C4E2D",
  "morado": "#8B5CF6", "violeta": "#7C3AED", "lila": "#C084FC",
  "borgoña": "#9F1239", "borgona": "#9F1239", "vino": "#7F1D1D",
  "azul": "#3B82F6", "celeste": "#7DD3FC", "turquesa": "#14B8A6", "navy": "#1E3A5F", "marino": "#1E3A5F",
  "negro": "#1F2937", "gris": "#9CA3AF", "gris oscuro": "#4B5563", "plateado": "#94A3B8",
  "blanco": "#F8FAFC", "blanco roto": "#F5F0EB",
  "rojo": "#EF4444", "naranja": "#F97316", "amarillo": "#FBBF24", "dorado": "#D97706",
};

function svpColorHex(name: string): string | null {
  return SVP_COLOR_HEX[name.toLowerCase().trim()] ?? null;
}

function svpIsLight(hex: string): boolean {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 155;
}

function svpIsColorGroup(name: string): boolean {
  const n = name.toLowerCase();
  return n.includes("color") || n === "colores" || n === "colour";
}

// ── SimpleVariantPicker v2 ────────────────────────────────────────────────────

function SimpleVariantPicker({
  product, imgBase, primaryColor, currency, showPrices, whatsapp, restaurantName, sellsByWeight,
  selectedPriceList, onAdd, onClose,
}: {
  product: AnonProduct; imgBase: string; primaryColor: string;
  currency: string; showPrices: boolean; sellsByWeight: boolean;
  whatsapp: string | null;
  restaurantName: string;
  selectedPriceList?: PriceList;
  onAdd: (entry: CartEntry) => void; onClose: () => void;
}) {
  const hasVariants     = product.product_variants.length > 0;
  const hasOptionGroups = product.option_groups.length > 0;
  const isWeightBased   = product.product_variants.some(v => /^[\d,]+\s*kg/i.test(v.name));

  // Weight rule computed synchronously (safe as useState initialiser)
  const weightRule = detectWeightRule(product.product_variants);
  const stepKg     = weightRule === 'filete' ? 1 : 0.5;
  const minKg      = weightRule === 'marisco' ? 0.5 : 1;

  // ── Weight stepper: custom weight state, independent of variant IDs ──────────
  // Uses product.base_price_cents as price/kg. No variant needed for every weight:
  // the picker stores the total selected weight and computes the price directly.
  // This removes the 20-kg hard limit and avoids generating hundreds of variants.
  const [customWeightKg, setCustomWeightKg] = useState<number>(minKg);

  // For non-weight products: variantId still drives selection
  const [variantId, setVariantId] = useState(
    hasVariants && !isWeightBased ? product.product_variants[0].id : null,
  );

  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [qty, setQty] = useState(1);
  const [validationErr, setValidationErr] = useState<string | null>(null);
  const [imgIdx, setImgIdx] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const addingRef = useRef(false);

  // No price confirmed → can't buy (zero base_price_cents AND no variants)
  const noPrice = !hasVariants && product.base_price_cents === 0;
  // Per-kg store + product has no weight variants configured → can't buy
  const noWeightConfig = sellsByWeight && !hasVariants && !hasOptionGroups;
  // Weight product with zero price/kg → can't compute a valid price
  const weightZeroPrice = isWeightBased && product.base_price_cents === 0;
  const priceUnconfirmedNoBuy = noPrice || noWeightConfig || weightZeroPrice;

  // Quick-select chips from existing anchor variants (first 6 by weight).
  // These don't limit the stepper — they're shortcuts only.
  const quickChips = useMemo(() =>
    [...product.product_variants]
      .map(v => ({ ...v, weightKg: extractWeightKg(v.name) }))
      .filter(v => v.weightKg !== null)
      .sort((a, b) => (a.weightKg!) - (b.weightKg!))
      .slice(0, 6),
    [product.product_variants],
  );

  // Price/kg from base_price_cents (the canonical per-kg price stored in DB)
  const pricePerKg = product.base_price_cents; // cents per kg

  function changeWeight(deltaKg: number) {
    setCustomWeightKg(prev => {
      const next = parseFloat((prev + deltaKg).toFixed(1));
      return Math.max(minKg, next);
    });
    setValidationErr(null);
  }


  const images = useMemo(
    () => [...(product.product_images ?? [])].sort((a, b) => a.position - b.position),
    [product.product_images],
  );

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.showModal();
    return () => { document.body.style.overflow = prev; dialogRef.current?.close(); };
  }, []);

  const img    = images[imgIdx];
  const imgUrl = img ? `${imgBase}/${img.thumbnail_path ?? img.storage_path}` : null;

  const allSamePrice = hasVariants &&
    product.product_variants.every(v => v.price_cents === product.product_variants[0].price_cents);

  // displayPrice: for weight products uses base_price_cents × customWeightKg
  const displayPrice = useMemo(() => {
    if (isWeightBased) return Math.round(pricePerKg * customWeightKg);
    const base = hasVariants
      ? (product.product_variants.find(v => v.id === variantId)?.price_cents ?? product.base_price_cents)
      : (product.promo_price_cents ?? product.base_price_cents);
    const delta = product.option_groups.reduce((s, g) =>
      s + (selected[g.id] ?? []).reduce((gs, oid) => {
        return gs + (g.options.find(o => o.id === oid)?.price_delta_cents ?? 0);
      }, 0), 0);
    return base + delta;
  }, [isWeightBased, pricePerKg, customWeightKg, hasVariants, variantId, product, selected]);

  const totalPrice = isWeightBased ? displayPrice : displayPrice * qty;

  function toggleOption(gid: string, oid: string, maxSel: number) {
    setValidationErr(null);
    setSelected(prev => {
      const cur = prev[gid] ?? [];
      if (cur.includes(oid)) return { ...prev, [gid]: cur.filter(id => id !== oid) };
      if (maxSel === 1) return { ...prev, [gid]: [oid] };
      if (cur.length >= maxSel) return prev;
      return { ...prev, [gid]: [...cur, oid] };
    });
  }

  function handleAdd() {
    if (addingRef.current) return;

    // ── Weight-based products: build cart entry from customWeightKg ──────────
    if (isWeightBased && !priceUnconfirmedNoBuy) {
      addingRef.current = true;
      const variantName = weightVariantName(customWeightKg, weightRule);
      const priceCents  = Math.round(pricePerKg * customWeightKg);
      onAdd({
        key: cartKey(product.id, `w:${customWeightKg.toFixed(1)}`, []),
        productId: product.id, productName: product.name,
        productSku: product.sku ?? null,
        variantId: null, variantName,
        unitPriceCents: priceCents,
        quantity: 1, options: [],
      });
      onClose();
      return;
    }

    // ── Non-weight products: original variant/options flow ───────────────────
    for (const g of product.option_groups) {
      if ((selected[g.id] ?? []).length < g.min_selections) {
        setValidationErr(`Selecciona al menos ${g.min_selections} opción en "${g.name}"`);
        return;
      }
    }
    if (hasVariants && !variantId) { setValidationErr("Selecciona una variante"); return; }
    addingRef.current = true;
    const variant = product.product_variants.find(v => v.id === variantId);
    const opts: CartOption[] = product.option_groups.flatMap(g =>
      (selected[g.id] ?? []).map(id => {
        const opt = g.options.find(o => o.id === id)!;
        return { groupId: g.id, groupName: g.name, optionId: id, optionName: opt.name, priceDeltaCents: opt.price_delta_cents };
      }),
    );
    const basePriceCents = variant?.price_cents ?? product.promo_price_cents ?? product.base_price_cents;
    // Dual price list: when EUR mode active and no variants, use alt_price_cents
    const isEuroMode = selectedPriceList === 'euro' && !hasVariants;
    const priceCents = isEuroMode
      ? (product.alt_price_cents ?? 0)
      : basePriceCents;
    const optsDelta  = opts.reduce((s, o) => s + o.priceDeltaCents, 0);
    const priceListMissing = isEuroMode && product.alt_price_cents == null;
    onAdd({
      key: cartKey(product.id, variantId, opts),
      productId: product.id, productName: product.name,
      productSku: product.sku ?? null,
      variantId, variantName: variant?.name ?? null,
      unitPriceCents: priceCents + optsDelta,
      quantity: qty, options: opts,
      priceListMissing,
    });
    onClose();
  }

  return (
    <dialog
      ref={dialogRef}
      className="wsc-vpick"
      style={{ "--svp-primary": primaryColor } as React.CSSProperties}
      onClick={e => { if (e.target === dialogRef.current) onClose(); }}
      onCancel={onClose}
    >
      {/* ── Header ───────────────────────────────────────────────── */}
      <div className="wsc-vpick-header">
        <div>
          <h2 className="wsc-vpick-title">{product.name}</h2>
          {product.sku && (
            <p style={{ fontSize: 11, color: 'var(--muted,#596B7D)', margin: '2px 0 0', fontFamily: 'monospace' }}>
              Cód. {product.sku}
            </p>
          )}
        </div>
        <button className="wsc-vpick-close" onClick={onClose} aria-label="Cerrar">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>

      {/* ── Gallery ──────────────────────────────────────────────── */}
      {imgUrl && (
        <div className="wsc-vpick-gallery">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imgUrl}
            alt={img?.alt_text ?? product.name}
            className="wsc-vpick-gallery-img"
            style={{
              objectFit:  product.image_fit === "contain" ? "contain" : "cover",
              background: product.image_fit === "contain" ? "#fff" : undefined,
            }}
          />
          {images.length > 1 && (
            <>
              <button type="button" className="wsc-vpick-nav wsc-vpick-nav--prev"
                onClick={() => setImgIdx(i => Math.max(0, i - 1))}
                disabled={imgIdx === 0} aria-label="Imagen anterior">‹</button>
              <button type="button" className="wsc-vpick-nav wsc-vpick-nav--next"
                onClick={() => setImgIdx(i => Math.min(images.length - 1, i + 1))}
                disabled={imgIdx === images.length - 1} aria-label="Imagen siguiente">›</button>
              <div className="wsc-vpick-dots" aria-hidden="true">
                {images.map((_, i) => (
                  <button key={i} type="button"
                    className={`wsc-vpick-dot${i === imgIdx ? " wsc-vpick-dot--on" : ""}`}
                    onClick={() => setImgIdx(i)} />
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* ── Scrollable body ──────────────────────────────────────── */}
      <div className="wsc-vpick-body">

        {/* Price — weight-based: price/kg + stepper; otherwise unit price */}
        {isWeightBased && !priceUnconfirmedNoBuy ? (
          <>
            {/* Price per kg */}
            {showPrices && pricePerKg > 0 && (
              <p className="svp-pkg-price" style={{ color: primaryColor }}>
                {money(pricePerKg, currency)}<span className="svp-pkg-unit">/kg</span>
              </p>
            )}

            {/* Weight stepper — no maximum; uses base_price_cents for price calculation */}
            <div className="svp-weight-ctrl" role="group" aria-label="Cantidad en kg">
              <button type="button" className="svp-wbtn" onClick={() => changeWeight(-stepKg)}
                disabled={customWeightKg <= minKg} aria-label={`Reducir ${stepKg} kg`}>−</button>
              <span className="svp-wval" aria-live="polite" aria-atomic="true">
                {weightVariantName(customWeightKg, weightRule)}
              </span>
              <button type="button" className="svp-wbtn" onClick={() => changeWeight(stepKg)}
                aria-label={`Aumentar ${stepKg} kg`}>+</button>
            </div>

            {/* Subtotal — always fresh from customWeightKg */}
            {showPrices && pricePerKg > 0 && (
              <p className="svp-subtotal">
                Subtotal: <strong style={{ color: primaryColor }}>
                  {money(Math.round(pricePerKg * customWeightKg), currency)}
                </strong>
              </p>
            )}

            {/* Variability note — only for pescados (not fixed packs) */}
            {weightRule === 'pescado' && (
              <p className="svp-weight-note">
                El peso final puede variar. Cualquier diferencia se confirma con el vendedor.
              </p>
            )}

            {/* Quick chips (anchor variants, shortcuts only) */}
            {quickChips.length > 0 && (
              <div className="wsc-vpick-chips svp-quick-chips" role="radiogroup" aria-label="Acceso rápido">
                {quickChips.map(v => {
                  const isOn = v.weightKg !== null && Math.abs(v.weightKg - customWeightKg) < 0.001;
                  return (
                    <button key={v.id} type="button" role="radio" aria-checked={isOn}
                      className={`wsc-vpick-chip${isOn ? " wsc-vpick-chip--on" : ""}`}
                      onClick={() => { setCustomWeightKg(v.weightKg!); setValidationErr(null); }}>
                      {fmtKg(v.weightKg!)} kg
                    </button>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <>
            {showPrices && !isWeightBased && displayPrice > 0 && (
              <p className="wsc-vpick-price" style={{ color: primaryColor }}>
                {money(displayPrice, currency)}
              </p>
            )}
            {showPrices && !hasVariants && product.base_price_cents === 0 && (
              <p className="wsc-vpick-price-tbc">Precio por confirmar</p>
            )}
          </>
        )}

        {/* Description */}
        {product.description && (
          <p className="wsc-vpick-desc">{product.description}</p>
        )}

        {/* Presentación / Talla — chip buttons (only for non-weight-based products).
            Suprimido cuando el nombre del producto ya contiene el nombre de la única
            variante (ej. "Orégano molido 30 g" + variante "30 g") para evitar
            repetir la información. La variante sigue pre-seleccionada internamente. */}
        {hasVariants && !isWeightBased && (() => {
          // Suprimir chips solo cuando hay exactamente una variante de peso y
          // su gramaje ya está expresado como sufijo exacto en el título.
          // "50 g" no suprime "150 g"; colores y otras opciones nunca se suprimen.
          const singleVariant = product.product_variants.length === 1
            ? product.product_variants[0]
            : null;
          const redundant = !!singleVariant &&
            isRedundantWeightVariant(product.name, singleVariant.name ?? null);
          if (redundant) return null;

          return (
            <div className="wsc-vpick-section">
              <p className="wsc-vpick-section-label">
                {variantId
                  ? `Presentación: ${product.product_variants.find(v => v.id === variantId)?.name ?? ""}`
                  : "Selecciona presentación"}
              </p>
              <div className="wsc-vpick-chips" role="radiogroup" aria-label="Presentación">
                {product.product_variants.map(v => {
                  const isOn = variantId === v.id;
                  return (
                    <button key={v.id} type="button" role="radio" aria-checked={isOn}
                      className={`wsc-vpick-chip${isOn ? " wsc-vpick-chip--on" : ""}`}
                      onClick={() => { setVariantId(v.id); setValidationErr(null); }}>
                      {v.name}
                      {!allSamePrice && showPrices && (
                        <span className="wsc-vpick-chip-price">
                          {money(v.price_cents, currency)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* Option groups */}
        {product.option_groups.map(g => {
          const isColor = svpIsColorGroup(g.name);
          const isMulti = g.max_selections > 1;
          const curSel  = selected[g.id] ?? [];
          const selOpt  = g.options.find(o => curSel.includes(o.id));

          return (
            <div key={g.id} className="wsc-vpick-section">
              <p className="wsc-vpick-section-label">
                {isColor && selOpt ? `Color: ${selOpt.name}` : g.name}
                {g.min_selections > 0 && (
                  <span className="wsc-vpick-required">Requerido</span>
                )}
              </p>

              {isColor ? (
                <div className="wsc-vpick-colors" role={isMulti ? "group" : "radiogroup"} aria-label={g.name}>
                  {g.options.map(opt => {
                    const isSel = curSel.includes(opt.id);
                    const hex   = svpColorHex(opt.name);
                    if (!hex) {
                      // Unknown color name → chip fallback
                      return (
                        <button key={opt.id} type="button" aria-pressed={isSel}
                          className={`wsc-vpick-chip${isSel ? " wsc-vpick-chip--on" : ""}`}
                          onClick={() => toggleOption(g.id, opt.id, g.max_selections)}>
                          {opt.name}
                        </button>
                      );
                    }
                    const light = svpIsLight(hex);
                    return (
                      <button key={opt.id} type="button"
                        className={`wsc-vpick-swatch${isSel ? " wsc-vpick-swatch--on" : ""}`}
                        style={{
                          background: hex,
                          boxShadow: isSel ? `0 0 0 2px #fff, 0 0 0 4px ${primaryColor}` : "0 0 0 1px rgba(0,0,0,.1)",
                        }}
                        onClick={() => toggleOption(g.id, opt.id, g.max_selections)}
                        aria-label={opt.name} aria-pressed={isSel} title={opt.name}>
                        {isSel && (
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
                            stroke={light ? "#1F2937" : "#fff"} strokeWidth="3.5"
                            strokeLinecap="round" aria-hidden="true">
                            <polyline points="20 6 9 17 4 12"/>
                          </svg>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                // Non-color: chip buttons (single or multi)
                <div className="wsc-vpick-chips" role={isMulti ? "group" : "radiogroup"} aria-label={g.name}>
                  {g.options.map(opt => {
                    const isSel = curSel.includes(opt.id);
                    return (
                      <button key={opt.id} type="button" aria-pressed={isSel}
                        className={`wsc-vpick-chip${isSel ? " wsc-vpick-chip--on" : ""}`}
                        onClick={() => toggleOption(g.id, opt.id, g.max_selections)}>
                        {opt.name}
                        {showPrices && opt.price_delta_cents > 0 && (
                          <span className="wsc-vpick-chip-price">
                            +{money(opt.price_delta_cents, currency)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {/* Quantity — hidden for weight-based products (weight is determined by variant) */}
        {!isWeightBased && !priceUnconfirmedNoBuy && (
          <div className="wsc-vpick-qty-row">
            <span className="wsc-vpick-qty-label">Cantidad</span>
            <div className="wsc-vpick-qty">
              <button type="button" onClick={() => setQty(q => Math.max(1, q - 1))}
                disabled={qty <= 1} aria-label="Reducir cantidad">−</button>
              <span aria-live="polite" aria-atomic="true">{qty}</span>
              <button type="button" onClick={() => setQty(q => Math.min(20, q + 1))}
                disabled={qty >= 20} aria-label="Aumentar cantidad">+</button>
            </div>
          </div>
        )}

        {validationErr && (
          <p className="wsc-vpick-err" role="alert">{validationErr}</p>
        )}
      </div>

      {/* ── Footer / CTA ─────────────────────────────────────────── */}
      <div className="wsc-vpick-footer">
        {priceUnconfirmedNoBuy ? (
          // Zero price + no variants → can't buy, offer WhatsApp consult
          whatsapp ? (
            <a
              href={`https://wa.me/${whatsapp.replace(/\D/g,"")}?text=${encodeURIComponent(`Hola, me interesa el producto *${product.name}* de *${restaurantName}*. ¿Podrías darme más información sobre precio y disponibilidad?`)}`}
              target="_blank" rel="noopener noreferrer"
              className="wsc-vpick-add-btn"
              style={{ background: "#25d366", textDecoration: "none", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}
            >
              <svg width="16" height="16" viewBox="0 0 448 512" fill="currentColor" aria-hidden="true"><path d="M380.9 97.1C339 55.1 283.2 32 223.9 32c-122.4 0-222 99.6-222 222 0 39.1 10.2 77.3 29.6 111L0 480l117.7-30.9c32.4 17.7 68.9 27 106.1 27h.1c122.3 0 224.1-99.6 224.1-222 0-59.3-25.2-115-67.1-157zm-157 341.6c-33.2 0-65.7-8.9-94-25.7l-6.7-4-69.8 18.3L72 359.2l-4.4-7c-18.5-29.4-28.2-63.3-28.2-98.2 0-101.7 82.8-184.5 184.6-184.5 49.3 0 95.6 19.2 130.4 54.1 34.8 34.9 56.2 81.2 56.1 130.5 0 101.8-84.9 184.6-186.6 184.6zm101.2-138.2c-5.5-2.8-32.8-16.2-37.9-18-5.1-1.9-8.8-2.8-12.5 2.8-3.7 5.6-14.3 18-17.6 21.8-3.2 3.7-6.5 4.2-12 1.4-32.6-16.3-54-29.1-75.5-66-5.7-9.8 5.7-9.1 16.3-30.3 1.8-3.7.9-6.9-.5-9.7-1.4-2.8-12.5-30.1-17.1-41.2-4.5-10.8-9.1-9.3-12.5-9.5-3.2-.2-6.9-.2-10.6-.2-3.7 0-9.7 1.4-14.8 6.9-5.1 5.6-19.4 19-19.4 46.3 0 27.3 19.9 53.7 22.6 57.4 2.8 3.7 39.1 59.7 94.8 83.8 35.2 15.2 49 16.5 66.6 13.9 10.7-1.6 32.8-13.4 37.4-26.4 4.6-13 4.6-24.1 3.2-26.4-1.3-2.5-5-3.9-10.5-6.6z"/></svg>
              Consultar por WhatsApp
            </a>
          ) : (
            <p style={{ textAlign: "center", fontSize: 13, color: "var(--muted,#717171)", margin: 0 }}>
              Sin precio confirmado — contacta al negocio para consultar.
            </p>
          )
        ) : (
          <button type="button" className="wsc-vpick-add-btn"
            style={{ background: primaryColor }} onClick={handleAdd}>
            Agregar al carrito{showPrices && totalPrice > 0 ? ` · ${money(totalPrice, currency)}` : ""}
          </button>
        )}
      </div>
    </dialog>
  );
}

function SimpleCartModal({
  cart, config, restaurant, showPrices, catalogUrl,
  productImageMap, primaryColor, currency,
  deliveryZones, paymentMethods, pickupEnabled,
  sellers, selectedPriceList, altCurrency,
  priceAlerts, priceCheckStatus, onDismissAlerts,
  onChangeQty, onRemove, onClearCart, onClose,
}: {
  cart: CartEntry[];
  config: PublicRestaurantConfig | null;
  restaurant: { name: string; slug: string; currency: string };
  showPrices: boolean;
  catalogUrl: string;
  productImageMap: Map<string, string>;
  primaryColor: string;
  currency: string;
  deliveryZones: PublicDeliveryZone[];
  paymentMethods: PublicPaymentMethod[];
  pickupEnabled: boolean;
  sellers: PublicSeller[];
  selectedPriceList: PriceList;
  altCurrency: string;
  priceAlerts: { changed: PriceChange[]; unavailable: CartEntry[] } | null;
  priceCheckStatus: "idle" | "checking" | "error";
  onDismissAlerts: () => void;
  onChangeQty: (key: string, delta: number) => void;
  onRemove: (key: string) => void;
  onClearCart: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  // Multi-vendor: required when sellers.length > 0
  const hasSellers = sellers.length > 0;
  const [selectedSellerId, setSelectedSellerId] = useState<string>(sellers[0]?.id ?? "");
  // Items that have no price in the selected list (EUR mode, alt_price_cents=null)
  const missingPriceItems = cart.filter(e => e.priceListMissing);
  const activeCurrency = selectedPriceList === 'euro' ? altCurrency : currency;
  // deliveryDate removed — cutoff info is computed fresh in render and in buildWaUrl
  // to avoid stale state when the user opens the cart before cutoff and sends after.

  const deliveryOk  = deliveryZones.length > 0;
  const hasPayments = paymentMethods.length > 0;
  const defaultMod  = pickupEnabled ? "pickup" : "delivery";
  const [phone,     setPhone]    = useState("");
  const [modality,  setModality] = useState<"delivery"|"pickup">(defaultMod as "delivery"|"pickup");
  const [zoneId,    setZoneId]   = useState(deliveryZones[0]?.id ?? "");
  const [address,   setAddress]  = useState("");
  const [reference, setReference] = useState("");
  const [paymentId, setPaymentId] = useState(paymentMethods[0]?.id ?? "");
  const confirmCancelRef = useRef<HTMLButtonElement>(null);
  const vaciarBtnRef     = useRef<HTMLButtonElement>(null);
  const dialogRef        = useRef<HTMLDialogElement>(null);
  const confirmAreaRef   = useRef<HTMLDivElement>(null);

  // Cutoff info — computed fresh each render (not stored in state) so the
  // display and WA message always reflect the current time, not mount time.
  const cutoffHour = config?.delivery_cutoff_hour ?? null;
  const cutoffInfo = cutoffHour !== null ? caracasCutoffInfo(cutoffHour) : null;

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.showModal();
    dialogRef.current?.querySelector<HTMLElement>(".wsc-cart-close")?.focus();
    return () => { document.body.style.overflow = prev; dialogRef.current?.close(); };
  }, []);

  // Focus trap — when confirmation is open, trap within its area only
  useEffect(() => {
    function trap(e: KeyboardEvent) {
      if (e.key !== "Tab") return;
      const root = confirmClear
        ? confirmAreaRef.current
        : dialogRef.current;
      if (!root) return;
      const nodes = root.querySelectorAll<HTMLElement>(
        'button:not([disabled]),input,textarea,[href],[tabindex]:not([tabindex="-1"])',
      );
      if (!nodes.length) return;
      const first = nodes[0]; const last = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    document.addEventListener("keydown", trap);
    return () => document.removeEventListener("keydown", trap);
  }, [confirmClear]);

  // Focus management for the confirmation overlay
  useEffect(() => {
    if (confirmClear) {
      // Open: move focus to "Cancelar"
      confirmCancelRef.current?.focus();
    } else {
      // Close: return focus to "Vaciar" if it exists (cart not empty)
      vaciarBtnRef.current?.focus();
    }
  }, [confirmClear]);

  const total = cart.reduce((s, it) => s + it.unitPriceCents * it.quantity, 0);
  const itemCount = cart.reduce((s, it) => s + it.quantity, 0);

  function buildWaUrl(): string | null {
    // Multi-vendor: use selected seller; fall back to config.whatsapp for single-WA stores
    let digits: string;
    if (hasSellers) {
      const seller = sellers.find(s => s.id === selectedSellerId);
      digits = seller ? seller.whatsapp.replace(/\D/g, "") : "";
    } else {
      digits = (config?.whatsapp ?? "").replace(/\D/g, "");
    }
    if (digits.length < 7 || cart.length === 0) return null;
    if (missingPriceItems.length > 0) return null; // block until missing-price items removed

    const listLabel = selectedPriceList === 'euro'
      ? `PRECIO € · ${altCurrency}`
      : `PRECIO ESPECIAL · ${currency}`;
    const selectedSeller = hasSellers ? sellers.find(s => s.id === selectedSellerId) : null;

    const lines: string[] = [`*Pedido — ${restaurant.name}*`, ""];

    // ── Productos ──────────────────────────────────────────────
    let hasVariableWeight = false;
    for (const item of cart) {
      const weightKg = extractWeightKg(item.variantName);
      const lineTotal = item.unitPriceCents * item.quantity;
      const skuLabel = item.productSku ? ` [${item.productSku}]` : "";

      if (weightKg !== null) {
        // Producto con variante de peso confirmada
        const totalWeightKg = weightKg * item.quantity;
        const pricePerKgCents = Math.round(item.unitPriceCents / weightKg);
        const qtyLabel = item.quantity > 1
          ? ` ×${item.quantity} = ${totalWeightKg.toLocaleString("es-VE", { maximumFractionDigits: 1 })} kg total`
          : "";
        lines.push(`• *${item.productName}*${skuLabel}`);
        lines.push(`  ${item.variantName}${qtyLabel}`);
        if (showPrices) {
          lines.push(`  Precio: ${money(pricePerKgCents, currency)}/kg`);
          lines.push(`  Subtotal: ${money(lineTotal, currency)}`);
        }
      } else {
        // Producto por unidades (no es venta por peso).
        // hasVariableWeight solo se activa en tiendas con sells_by_weight donde
        // el producto no tiene presentación de peso configurada.
        if (config?.sells_by_weight) hasVariableWeight = true;
        lines.push(`• *${item.productName}*${skuLabel}`);
        // Suprimir línea de variante solo si es peso puro ya en el título (sufijo exacto)
        if (item.variantName && !isRedundantWeightVariant(item.productName, item.variantName)) {
          lines.push(`  ${item.variantName}`);
        }
        if (showPrices && item.unitPriceCents > 0) {
          if (item.quantity > 1) {
            lines.push(`  ×${item.quantity} · ${money(item.unitPriceCents, activeCurrency)}/und`);
            lines.push(`  Subtotal: ${money(lineTotal, activeCurrency)}`);
          } else {
            lines.push(`  ${money(lineTotal, activeCurrency)}`);
          }
        } else if (item.quantity > 1) {
          lines.push(`  ×${item.quantity}`);
        }
        for (const opt of item.options) {
          const delta = showPrices && opt.priceDeltaCents > 0 ? ` (+${money(opt.priceDeltaCents, activeCurrency)})` : "";
          lines.push(`  – ${opt.optionName}${delta}`);
        }
      }
    }

    if (hasVariableWeight) {
      lines.push("", "⚠️ _El peso y precio final de los productos sin presentación fija requieren confirmación del negocio._");
    }

    // ── Totales ────────────────────────────────────────────────
    if (showPrices) {
      const selectedZone = deliveryZones.find(z => z.id === zoneId);
      const deliveryFee  = (deliveryOk && modality === "delivery" && selectedZone) ? selectedZone.fee_cents : 0;
      const grandTotal   = total + deliveryFee;
      lines.push("", `Subtotal: ${money(total, activeCurrency)}`);
      if (deliveryOk && modality === "delivery") {
        lines.push(`Delivery: ${money(deliveryFee, activeCurrency)}`);
      }
      lines.push(`*Total de productos: ${money(grandTotal, activeCurrency)}*`);
      if (hasSellers) {
        lines.push(`_Lista de precios: ${listLabel}_`);
        lines.push(`_Los precios no incluyen IVA. Entrega y costo por coordinar con el vendedor. Disponibilidad sujeta a confirmación._`);
      }
    }

    // ── Datos de entrega y contacto ────────────────────────────
    lines.push("", "─────────────────────");
    if (selectedSeller) lines.push(`Vendedor: ${selectedSeller.name}`);
    if (name.trim())  lines.push(`Nombre: ${name.trim()}`);
    if (phone.trim()) lines.push(`Teléfono: ${phone.trim()}`);

    if (deliveryOk || pickupEnabled) {
      if (modality === "delivery" && deliveryOk) {
        const zone = deliveryZones.find(z => z.id === zoneId);
        lines.push(`Modalidad: Delivery`);
        if (zone) lines.push(`Zona: ${zone.name}`);
        if (address.trim())   lines.push(`Dirección: ${address.trim()}`);
        if (reference.trim()) lines.push(`Referencia: ${reference.trim()}`);
        if (zone?.name.toLowerCase().includes("algunos")) {
          lines.push("⚠️ _Cobertura en Barcelona sujeta a confirmación._");
        }
      } else if (modality === "pickup") {
        lines.push(`Modalidad: Retiro en local`);
      }
    } else if (!hasSellers) {
      // No hay zonas de delivery ni retiro configuradas (y no es tienda Baruj-style).
      lines.push(`Entrega: por coordinar con el negocio (no incluida en el total)`);
    }

    const payment = paymentMethods.find(pm => pm.id === paymentId);
    if (payment) lines.push(`Método de pago: ${payment.name}`);
    if (note.trim()) lines.push(`Observaciones: ${note.trim()}`);

    // Fecha de entrega — solo cuando delivery_cutoff_hour está configurado.
    if (cutoffHour !== null) {
      const freshCutoff = caracasCutoffInfo(cutoffHour); // fresh call at send-time
      lines.push('', `Fecha de entrega solicitada: ${freshCutoff.dateLabel}`);
      if (!freshCutoff.canOrderToday) {
        lines.push('_(sujeta a confirmación de disponibilidad)_');
      }
      lines.push('', '─────────────────────');
      lines.push(`_El pedido y la fecha de entrega están sujetos a confirmación. El envío de este mensaje no confirma el pago. Delivery por rutas con salida aproximada desde las ${cutoffHour}:00 a. m._`);
    } else if (!hasSellers) {
      lines.push("", "_El pedido no equivale a pago confirmado. Despachos a confirmar con el negocio._");
    }

    return `https://wa.me/${digits}?text=${encodeURIComponent(lines.join("\n"))}`;
  }

  const waUrl = buildWaUrl();

  return (
    <dialog
      ref={dialogRef}
      className="wsc-cart-dialog"
      onClick={(e) => { if (e.target === dialogRef.current) onClose(); }}
      onCancel={(e) => { if (confirmClear) { e.preventDefault(); setConfirmClear(false); } else onClose(); }}
    >
      {/* Confirmation overlay — absolute, covers the modal */}
      {confirmClear && (
        <div
          ref={confirmAreaRef}
          className="wsc-cart-clear-confirm"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="wsc-clear-q"
        >
          <p id="wsc-clear-q" style={{ fontWeight: 700, fontSize: 16, textAlign: "center", marginBottom: 8, color: "var(--ink,#292234)" }}>
            ¿Vaciar el carrito?
          </p>
          <p style={{ color: "var(--muted)", fontSize: 13, textAlign: "center", marginBottom: 24 }}>
            Se eliminarán todos los productos.
          </p>
          <div style={{ display: "flex", gap: 10, width: "100%" }}>
            <button
              ref={confirmCancelRef}
              type="button"
              onClick={() => setConfirmClear(false)}
              style={{ flex: 1, padding: "12px", border: "1.5px solid var(--border)", borderRadius: 10, background: "#fff", fontSize: 14, fontWeight: 600, cursor: "pointer", color: "var(--ink,#292234)" }}
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => { onClearCart(); setConfirmClear(false); }}
              style={{ flex: 1, padding: "12px", border: "none", borderRadius: 10, background: "#fef2f2", color: "#ef4444", fontSize: 14, fontWeight: 600, cursor: "pointer" }}
            >
              Vaciar carrito
            </button>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="wsc-cart-header">
        <h2 className="wsc-cart-title">
          Tu carrito
          <span className="wsc-cart-count">({itemCount} {itemCount === 1 ? "producto" : "productos"})</span>
        </h2>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          {cart.length > 0 && (
            <button
              ref={vaciarBtnRef}
              type="button"
              className="wsc-cart-clear-btn"
              onClick={() => setConfirmClear(true)}
              aria-label="Vaciar carrito"
            >
              Vaciar
            </button>
          )}
          <button className="wsc-cart-close" onClick={onClose} aria-label="Cerrar carrito">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      {/* Price alerts — shown when prices changed or items became unavailable */}
      {priceCheckStatus === "error" && (
        <div role="alert" style={{
          margin: "0 16px 8px", padding: "10px 14px", borderRadius: 8,
          background: "#fef2f2", border: "1px solid #fca5a5", fontSize: 13, color: "#b91c1c",
          display: "flex", alignItems: "flex-start", gap: 8,
        }}>
          <span aria-hidden="true" style={{ flexShrink: 0 }}>⚠️</span>
          <span>
            No se pudieron verificar los precios con el servidor. Revisa tu conexión.{" "}
            <button type="button" onClick={onDismissAlerts}
              style={{ background: "none", border: "none", color: "#b91c1c", textDecoration: "underline", cursor: "pointer", padding: 0, fontSize: 13 }}>
              Continuar de todos modos
            </button>
          </span>
        </div>
      )}
      {priceCheckStatus === "checking" && (
        <div aria-live="polite" style={{
          margin: "0 16px 8px", padding: "8px 14px", borderRadius: 8,
          background: "#f0f9ff", border: "1px solid #bae6fd", fontSize: 12, color: "#0369a1",
          display: "flex", alignItems: "center", gap: 8,
        }}>
          <span aria-hidden="true" style={{ flexShrink: 0 }}>🔄</span>
          Verificando precios con el catálogo…
        </div>
      )}
      {priceAlerts && (priceAlerts.changed.length > 0 || priceAlerts.unavailable.length > 0) && (
        <div role="alert" style={{
          margin: "0 16px 8px", padding: "10px 14px", borderRadius: 8,
          background: "#fffbeb", border: "1px solid #fcd34d", fontSize: 13,
        }}>
          {priceAlerts.changed.length > 0 && (
            <div style={{ marginBottom: priceAlerts.unavailable.length > 0 ? 8 : 0 }}>
              <p style={{ fontWeight: 600, marginBottom: 4, color: "#92400e" }}>
                Precios actualizados desde que guardaste el carrito:
              </p>
              {priceAlerts.changed.map(c => (
                <p key={c.productId + (c.variantName ?? "")} style={{ margin: "2px 0", color: "#78350f", fontSize: 12 }}>
                  {c.productName}{c.variantName ? ` (${c.variantName})` : ""}: ${(c.oldPriceCents / 100).toFixed(2)} → ${(c.newPriceCents / 100).toFixed(2)}
                </p>
              ))}
            </div>
          )}
          {priceAlerts.unavailable.length > 0 && (
            <div>
              <p style={{ fontWeight: 600, marginBottom: 4, color: "#991b1b" }}>
                Estos productos ya no están disponibles. Elimínalos para continuar:
              </p>
              {priceAlerts.unavailable.map(item => (
                <p key={item.key} style={{ margin: "2px 0", color: "#7f1d1d", fontSize: 12 }}>
                  {item.productName}{item.variantName ? ` — ${item.variantName}` : ""}
                </p>
              ))}
            </div>
          )}
          <button type="button" onClick={onDismissAlerts}
            style={{
              marginTop: 8, background: "none", border: "none",
              color: "#78350f", textDecoration: "underline", cursor: "pointer",
              padding: 0, fontSize: 12,
            }}>
            Entendido
          </button>
        </div>
      )}

      {/* Items */}
      {cart.length === 0 ? (
        <div className="wsc-cart-empty">
          <div className="wsc-cart-empty-icon">🛒</div>
          <p style={{ marginBottom: 16 }}>Tu carrito está vacío</p>
          <button type="button" className="wsc-cart-keep-btn"
            style={{ background: "var(--border)", borderRadius: 8, padding: "10px 20px", color: "var(--ink,#292234)" }}
            onClick={onClose}>
            Seguir comprando
          </button>
        </div>
      ) : (
        <div className="wsc-cart-scroll-body">
        <div className="wsc-cart-items" role="list">
          {cart.map((item) => {
            const imgUrl = productImageMap.get(item.productId);
            return (
              <div key={item.key} className="wsc-cart-item" role="listitem">
                {imgUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={imgUrl} alt={item.productName} className="wsc-cart-img" />
                ) : (
                  <div className="wsc-cart-img-ph" aria-hidden="true">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
                      <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" />
                    </svg>
                  </div>
                )}
                <div className="wsc-cart-info">
                  <p className="wsc-cart-name">{item.productName}</p>
                  {item.productSku && (
                    <p style={{ fontSize: 10, color: 'var(--muted,#596B7D)', margin: '1px 0 2px', fontFamily: 'monospace' }}>
                      Cód. {item.productSku}
                    </p>
                  )}
                  {item.variantName && (() => {
                    // Suprimir solo si la variante es peso puro ya en el título (sufijo exacto).
                    // "50 g" no suprime "150 g"; colores/otras variantes siempre se muestran.
                    if (isRedundantWeightVariant(item.productName, item.variantName)) return null;

                    const itemKg = extractWeightKg(item.variantName);
                    const totalKgVal = itemKg !== null ? itemKg * item.quantity : null;
                    return (
                      <p className="wsc-cart-variant">
                        {totalKgVal !== null && item.quantity > 1
                          ? `${item.variantName} × ${item.quantity} = ${totalKgVal.toLocaleString('es-VE', { maximumFractionDigits: 1 })} kg total`
                          : item.variantName}
                      </p>
                    );
                  })()}
                  {item.options.length > 0 && (
                    <p className="wsc-cart-opts">
                      {item.options.map((o) => o.optionName).join(", ")}
                    </p>
                  )}
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
                    <div className="wsc-cart-controls">
                      <button type="button"
                        onClick={() => onChangeQty(item.key, -1)}
                        aria-label="Reducir cantidad">−</button>
                      <span aria-live="polite" aria-atomic="true">{item.quantity}</span>
                      <button type="button"
                        onClick={() => onChangeQty(item.key, 1)}
                        disabled={item.quantity >= 20}
                        aria-label="Aumentar cantidad">+</button>
                    </div>
                    <button type="button" className="wsc-cart-del"
                      onClick={() => onRemove(item.key)}
                      aria-label={`Eliminar ${item.productName}`}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                        strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                        <polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14H6L5 6" />
                        <path d="M10 11v6M14 11v6" /><path d="M9 6V4h6v2" />
                      </svg>
                    </button>
                  </div>
                  {showPrices && (
                    item.priceListMissing ? (
                      <p className="wsc-cart-price" style={{ color: '#c0392b', fontSize: 11 }}>
                        Precio no disponible en esta lista — quita o cambia de lista
                      </p>
                    ) : (
                      <p className="wsc-cart-price" style={{ color: primaryColor }}>
                        {money(item.unitPriceCents * item.quantity, activeCurrency)}
                      </p>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>

      {/* ── Checkout fields — same scroll-body as items ── */}
      <div className="wsc-cart-checkout">
          <p className="wsc-cart-checkout-title">Datos del pedido</p>

          <div className="field" style={{ marginBottom: 10 }}>
            <label style={{ fontSize: 12 }}>Nombre *</label>
            <input type="text" value={name} onChange={e => setName(e.target.value)}
              maxLength={80} placeholder="Tu nombre completo" style={{ fontSize: 13 }} />
          </div>

          <div className="field" style={{ marginBottom: 10 }}>
            <label style={{ fontSize: 12 }}>Teléfono *</label>
            <input type="tel" value={phone} onChange={e => setPhone(e.target.value)}
              maxLength={30} placeholder="+58 412 000 0000" style={{ fontSize: 13 }} />
          </div>

          {/* Selección de vendedor — requerida cuando la tienda tiene varios vendedores */}
          {hasSellers && (
            <div className="field" style={{ marginBottom: 10 }}>
              <label style={{ fontSize: 12 }}>Vendedor *</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4 }}>
                {sellers.map(seller => (
                  <label key={seller.id} style={{
                    display: 'flex', alignItems: 'center', gap: 8,
                    padding: '8px 10px', border: `1.5px solid ${selectedSellerId === seller.id ? primaryColor : 'var(--border)'}`,
                    borderRadius: 8, cursor: 'pointer', fontSize: 13,
                    background: selectedSellerId === seller.id ? primaryColor + '12' : 'transparent',
                  }}>
                    <input type="radio" name="seller" value={seller.id}
                      checked={selectedSellerId === seller.id}
                      onChange={() => setSelectedSellerId(seller.id)}
                      style={{ accentColor: primaryColor, width: 16, height: 16 }} />
                    {seller.name}
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Aviso de precios sin lista — solo cuando hay ítems sin precio en la lista activa */}
          {missingPriceItems.length > 0 && (
            <p style={{ fontSize: 11, color: '#c0392b', margin: '0 0 10px', lineHeight: 1.5, padding: '8px 10px', background: '#fdf0ee', borderRadius: 6 }}>
              {missingPriceItems.length === 1
                ? '1 producto no tiene precio en la lista €.'
                : `${missingPriceItems.length} productos no tienen precio en la lista €.`}{' '}
              Quítalos del carrito o cambia a la lista USD para continuar.
            </p>
          )}

          {/* Fecha de entrega — solo cuando delivery_cutoff_hour está configurado.
              Computed in render (not state) so it reflects current time, not mount time. */}
          {cutoffInfo && (
            <div className="field" style={{ marginBottom: 10 }}>
              <label style={{ fontSize: 12 }}>Fecha de entrega solicitada</label>
              <div style={{ padding: '8px 10px', border: '1.5px solid var(--border)', borderRadius: 8, fontSize: 13, background: '#fafafa', color: 'var(--ink, #292234)' }}>
                {cutoffInfo.dateLabel}
              </div>
              <p style={{ fontSize: 11, color: 'var(--muted,#717171)', margin: '4px 0 0' }}>
                {cutoffInfo.cutoffNote}
              </p>
            </div>
          )}

          {(deliveryOk || pickupEnabled) && (
            <div style={{ marginBottom: 10 }}>
              <p style={{ fontSize: 12, fontWeight: 500, color: "var(--muted,#717171)", marginBottom: 6 }}>Modalidad</p>
              <div style={{ display: "flex", gap: 12 }}>
                {deliveryOk && (
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, cursor: "pointer" }}>
                    <input type="radio" value="delivery" checked={modality === "delivery"}
                      onChange={() => setModality("delivery")}
                      style={{ accentColor: "var(--menu-primary, var(--purple))" }} />
                    Delivery
                  </label>
                )}
                {pickupEnabled && (
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, cursor: "pointer" }}>
                    <input type="radio" value="pickup" checked={modality === "pickup"}
                      onChange={() => setModality("pickup")}
                      style={{ accentColor: "var(--menu-primary, var(--purple))" }} />
                    Retiro en local
                  </label>
                )}
              </div>
            </div>
          )}

          {deliveryOk && modality === "delivery" && (
            <>
              <div className="field" style={{ marginBottom: 10 }}>
                <label style={{ fontSize: 12 }}>Zona *</label>
                <select value={zoneId} onChange={e => setZoneId(e.target.value)} style={{ fontSize: 13 }}>
                  {deliveryZones.map(z => (
                    <option key={z.id} value={z.id}>
                      {z.name} — {money(z.fee_cents, currency)}
                    </option>
                  ))}
                </select>
                {deliveryZones.find(z => z.id === zoneId)?.name.toLowerCase().includes("algunos") && (
                  <p style={{ fontSize: 11, color: "var(--muted,#717171)", marginTop: 4, marginBottom: 0 }}>
                    Cobertura en esta zona sujeta a confirmación.
                  </p>
                )}
              </div>
              <div className="field" style={{ marginBottom: 10 }}>
                <label style={{ fontSize: 12 }}>Dirección *</label>
                <input type="text" value={address} onChange={e => setAddress(e.target.value)}
                  maxLength={200} placeholder="Av., calle, sector, edificio, apto…" style={{ fontSize: 13 }} />
              </div>
              <div className="field" style={{ marginBottom: 10 }}>
                <label style={{ fontSize: 12 }}>Referencia</label>
                <input type="text" value={reference} onChange={e => setReference(e.target.value)}
                  maxLength={200} placeholder="Punto de referencia cercano" style={{ fontSize: 13 }} />
              </div>
            </>
          )}

          {hasPayments && (
            <div className="field" style={{ marginBottom: 10 }}>
              <label style={{ fontSize: 12 }}>Método de pago</label>
              <select value={paymentId} onChange={e => setPaymentId(e.target.value)} style={{ fontSize: 13 }}>
                {paymentMethods.map(pm => (
                  <option key={pm.id} value={pm.id}>{pm.name}</option>
                ))}
              </select>
            </div>
          )}

          <div className="field" style={{ marginBottom: 0 }}>
            <label style={{ fontSize: 12 }}>Nota (opcional)</label>
            <textarea value={note} onChange={e => setNote(e.target.value)}
              maxLength={300} rows={2} placeholder="Alguna indicación…"
              style={{ width: "100%", fontSize: 13, border: "1.5px solid var(--border)", borderRadius: 8, padding: "8px 10px", resize: "vertical", fontFamily: "inherit" }} />
          </div>
        </div>
        </div>
      )}

      {/* Footer */}
      <div className="wsc-cart-footer">
        {showPrices && cart.length > 0 && (
          <>
            <div className="wsc-cart-total">
              <span>Subtotal</span>
              <span style={{ color: primaryColor }}>{money(total, currency)}</span>
            </div>
            {deliveryOk && modality === "delivery" && (() => {
              const fee = deliveryZones.find(z => z.id === zoneId)?.fee_cents ?? 0;
              return fee > 0 ? (
                <div className="wsc-cart-total" style={{ fontSize: 13, opacity: 0.8 }}>
                  <span>Delivery</span>
                  <span>{money(fee, currency)}</span>
                </div>
              ) : null;
            })()}
            <div className="wsc-cart-total" style={{ fontWeight: 700 }}>
              <span>Total de productos</span>
              <span style={{ color: primaryColor }}>
                {money(total + (deliveryOk && modality === "delivery" ? (deliveryZones.find(z => z.id === zoneId)?.fee_cents ?? 0) : 0), activeCurrency)}
              </span>
            </div>
          </>
        )}
        {/* Aviso de delivery — solo cuando delivery_cutoff_hour está configurado */}
        {cutoffInfo && cart.length > 0 && (
          <p className="wsc-cart-delivery-note" style={{ fontSize: 11, color: 'var(--muted,#717171)', textAlign: 'center', margin: '0 0 8px', lineHeight: 1.5 }}>
            {cutoffInfo.cutoffNote}
          </p>
        )}
        {/* Aviso de entrega cuando no hay zonas ni retiro configurados */}
        {!deliveryOk && !pickupEnabled && cart.length > 0 && (
          <p style={{ fontSize: 11, color: 'var(--muted,#717171)', textAlign: 'center', margin: '0 0 8px', lineHeight: 1.5 }}>
            Entrega y costo por coordinar con el negocio. No incluidos en el total.
          </p>
        )}
        {cart.length > 0 && (() => {
          const selectedZoneForSend = deliveryZones.find(z => z.id === zoneId);
          const isPartialZone = deliveryOk && modality === "delivery" &&
            (selectedZoneForSend?.name.toLowerCase().includes("algunos") ?? false);
          // Block send if any unavailable item is still in the cart
          const hasUnavailable = (priceAlerts?.unavailable ?? []).some(
            u => cart.some(c => c.productId === u.productId),
          );
          const isChecking = priceCheckStatus === "checking";
          const hasMissingPrices = missingPriceItems.length > 0;
          const sellerSelected = !hasSellers || !!selectedSellerId;
          const canSend = cart.length > 0 && name.trim().length > 0 &&
            phone.trim().length >= 7 && !isPartialZone && !hasUnavailable && !isChecking &&
            !hasMissingPrices && sellerSelected;
          const sendLabel = isChecking
            ? "Verificando precios…"
            : hasUnavailable
            ? "Elimina los productos no disponibles"
            : hasMissingPrices
            ? "Elimina o cambia de lista los productos sin precio en €"
            : !sellerSelected
            ? "Selecciona un vendedor para continuar"
            : "Enviar pedido por WhatsApp";
          return (
            <>
            <a
              href={canSend ? (waUrl ?? undefined) : undefined}
              target="_blank"
              rel="noopener noreferrer"
              className="wsc-cart-wa-btn"
              aria-disabled={!canSend || !waUrl}
              aria-busy={isChecking}
              style={(!canSend || !waUrl) ? { opacity: .5, pointerEvents: "none" } : {}}
            >
              {!isChecking && (
                <svg width="18" height="18" viewBox="0 0 448 512" fill="currentColor" aria-hidden="true">
                  <path d="M380.9 97.1C339 55.1 283.2 32 223.9 32c-122.4 0-222 99.6-222 222 0 39.1 10.2 77.3 29.6 111L0 480l117.7-30.9c32.4 17.7 68.9 27 106.1 27h.1c122.3 0 224.1-99.6 224.1-222 0-59.3-25.2-115-67.1-157zm-157 341.6c-33.2 0-65.7-8.9-94-25.7l-6.7-4-69.8 18.3L72 359.2l-4.4-7c-18.5-29.4-28.2-63.3-28.2-98.2 0-101.7 82.8-184.5 184.6-184.5 49.3 0 95.6 19.2 130.4 54.1 34.8 34.9 56.2 81.2 56.1 130.5 0 101.8-84.9 184.6-186.6 184.6zm101.2-138.2c-5.5-2.8-32.8-16.2-37.9-18-5.1-1.9-8.8-2.8-12.5 2.8-3.7 5.6-14.3 18-17.6 21.8-3.2 3.7-6.5 4.2-12 1.4-32.6-16.3-54-29.1-75.5-66-5.7-9.8 5.7-9.1 16.3-30.3 1.8-3.7.9-6.9-.5-9.7-1.4-2.8-12.5-30.1-17.1-41.2-4.5-10.8-9.1-9.3-12.5-9.5-3.2-.2-6.9-.2-10.6-.2-3.7 0-9.7 1.4-14.8 6.9-5.1 5.6-19.4 19-19.4 46.3 0 27.3 19.9 53.7 22.6 57.4 2.8 3.7 39.1 59.7 94.8 83.8 35.2 15.2 49 16.5 66.6 13.9 10.7-1.6 32.8-13.4 37.4-26.4 4.6-13 4.6-24.1 3.2-26.4-1.3-2.5-5-3.9-10.5-6.6z" />
                </svg>
              )}
              {sendLabel}
            </a>
            {isPartialZone && (
              <p style={{ fontSize: 11, color: "#c0392b", textAlign: "center", margin: "6px 0 0", lineHeight: 1.4 }}>
                Esta zona requiere verificar cobertura antes de confirmar. Escríbenos primero por WhatsApp para confirmar que llegamos a tu dirección.
              </p>
            )}
          </>
          );
        })()}
        {cart.length > 0 && (
          <button type="button" className="wsc-cart-keep-btn" onClick={onClose}>
            Seguir comprando
          </button>
        )}
      </div>
    </dialog>
  );
}

// ── Main component ────────────────────────────────────────────

export function PublicMenuClient({
  restaurant, config, isOpen, openStatus, categories,
  deliveryZones, paymentMethods, businessHours, sellers, supabaseUrl, ordersEnabled,
  showPrices, socialLinks, catalogUrl,
}: Props) {
  // checkout_mode: 'whatsapp_simple' replaces full checkout for this business.
  const checkoutMode = config?.checkout_mode ?? "full";
  const isWaSimple   = checkoutMode === "whatsapp_simple";

  // Dual price list (Baruj): active only when sellers are configured.
  const hasSellers = sellers.length > 0;
  const hasAltPrices = hasSellers && (categories as unknown as { products: AnonProduct[] }[]).some(
    c => (c.products as AnonProduct[]).some(p => p.alt_price_cents != null),
  );
  const [selectedPriceList, setSelectedPriceList] = useState<PriceList>('especial');
  const altCurrency = categories.length > 0
    ? ((categories[0] as unknown as { products: AnonProduct[] }).products as AnonProduct[]).find(p => p.alt_price_currency)?.alt_price_currency ?? 'EUR'
    : 'EUR';

  const [activeCategory, setActiveCategory] = useState("");
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [dialogProduct, setDialogProduct] = useState<AnonProduct | null>(null);
  const [step, setStep] = useState<Step>("menu");
  const [cartOpen, setCartOpen] = useState(false);

  // ── WhatsApp Simple Cart extra state ───────────────────────────────────────
  const [variantPickerProduct, setVariantPickerProduct] = useState<AnonProduct | null>(null);
  const [addedToast, setAddedToast] = useState<{ productName: string; qty: number; priceCents: number } | null>(null);
  const addingRef = useRef(false);

  // ── Price sync state ────────────────────────────────────────────────────────
  // Tracks changes detected when validating cart prices against catalog data.
  const [priceAlerts, setPriceAlerts] = useState<{ changed: PriceChange[]; unavailable: CartEntry[] } | null>(null);
  const [priceCheckStatus, setPriceCheckStatus] = useState<"idle" | "checking" | "error">("idle");
  const priceCheckInFlight = useRef(false);

  // localStorage key for cart persistence (simple mode only)
  const cartStorageKey = `wca_cart_${restaurant.slug}`;

  // Load persisted cart on mount (simple mode only).
  // Immediately syncs prices against page-loaded catalog data to catch stale
  // localStorage from previous visits where prices may have changed.
  useEffect(() => {
    if (!isWaSimple) return;
    try {
      const stored = localStorage.getItem(cartStorageKey);
      if (stored) {
        const parsed = JSON.parse(stored) as CartEntry[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          const pageMap = buildProductPriceMap(categories);
          const result  = syncCartWithPriceMap(parsed, pageMap);
          setCart(result.cart);
          if (result.changed.length > 0 || result.unavailable.length > 0) {
            setPriceAlerts({ changed: result.changed, unavailable: result.unavailable });
          }
        }
      }
    } catch { /* ignore parse errors */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // intentionally runs once on mount

  // Persist cart changes (simple mode only)
  useEffect(() => {
    if (!isWaSimple) return;
    try { localStorage.setItem(cartStorageKey, JSON.stringify(cart)); }
    catch { /* ignore */ }
  }, [cart, isWaSimple, cartStorageKey]);

  // Recalculate cart when price list changes (dual price list mode only)
  useEffect(() => {
    if (!hasAltPrices || cart.length === 0) return;
    setCart(prev => recalcCartForPriceList(prev, selectedPriceList, categories));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPriceList]); // intentionally only on list change

  // Re-validate prices from the API each time the cart opens.
  // Catches price changes that happened while the page was already open,
  // in addition to the localStorage restore check above.
  useEffect(() => {
    if (!isWaSimple || !cartOpen || cart.length === 0) return;
    if (priceCheckInFlight.current) return;

    const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!publishableKey) {
      // No key available — fall back to page-loaded data only (already synced on restore).
      return;
    }

    const productIds = [...new Set(cart.map(it => it.productId))];
    priceCheckInFlight.current = true;
    setPriceCheckStatus("checking");

    fetchPriceMapFromApi(supabaseUrl, publishableKey, restaurant.id, productIds)
      .then(freshMap => {
        const result = syncCartWithPriceMap(cart, freshMap);
        if (result.changed.length > 0 || result.unavailable.length > 0) {
          setCart(result.cart);
          setPriceAlerts({ changed: result.changed, unavailable: result.unavailable });
        } else {
          setPriceAlerts(null);
        }
        setPriceCheckStatus("idle");
      })
      .catch(() => {
        setPriceCheckStatus("error");
      })
      .finally(() => {
        priceCheckInFlight.current = false;
      });
  // Re-runs each time cartOpen becomes true (not on every cart change).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartOpen]);

  // Build product image map for cart display
  const productImageMap = useMemo(() => {
    const map = new Map<string, string>();
    const base = `${supabaseUrl}/storage/v1/object/public/product-images`;
    for (const cat of categories) {
      for (const p of cat.products as AnonProduct[]) {
        const img = (p as AnonProduct).product_images?.[0];
        if (img) map.set(p.id, `${base}/${img.thumbnail_path ?? img.storage_path}`);
      }
    }
    return map;
  }, [categories, supabaseUrl]);

  // ── Analytics: catalog view (once per mount) ───────────────────────────────
  useEffect(() => {
    import("@/lib/analytics-client").then(({ trackCatalogView }) => {
      trackCatalogView(restaurant.slug);
    }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Analytics: product view (each time a product dialog opens) ─────────────
  useEffect(() => {
    if (!dialogProduct) return;
    import("@/lib/analytics-client").then(({ trackProductView }) => {
      trackProductView(restaurant.slug, dialogProduct.id);
    }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialogProduct?.id]);

  // Live status — refreshed every 60 s without full-page reload.
  const [liveStatus, setLiveStatus] = useState<BusinessOpenStatus | null>(openStatus ?? null);
  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!key) return;
    const refresh = async () => {
      try {
        const res = await fetch(`${supabaseUrl}/rest/v1/rpc/get_business_open_status`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: key,
            Authorization: `Bearer ${key}`,
          },
          body: JSON.stringify({ p_restaurant_id: restaurant.id }),
        });
        if (res.ok) setLiveStatus((await res.json()) as BusinessOpenStatus | null);
      } catch { /* silent — keep last known status */ }
    };
    const t = setInterval(refresh, 60_000);
    return () => clearInterval(t);
  }, [supabaseUrl, restaurant.id]);

  const catalogOnly = !ordersEnabled;
  const cur = restaurant.currency;

  const imgBase = `${supabaseUrl}/storage/v1/object/public/product-images`;
  const assetBase = `${supabaseUrl}/storage/v1/object/public/restaurant-assets`;
  const primaryColor = config?.primary_color ?? "#703BE6";
  const logoUrl = config?.logo_path ? `${assetBase}/${config.logo_path}` : null;
  const coverUrl = config?.cover_path ? `${assetBase}/${config.cover_path}` : null;
  const initials = restaurant.name.slice(0, 2).toUpperCase();

  const menuVars: React.CSSProperties = {
    "--menu-primary":       primaryColor,
    "--menu-card-photo-bg": `linear-gradient(135deg,${primaryTint(primaryColor, 0.13)},${primaryTint(primaryColor, 0.25)})`,
    "--menu-muted-icon":    primaryTint(primaryColor, 0.55),
    ...(config?.background_color ? {
      "--menu-bg":     config.background_color,
      "--menu-bar-bg": config.background_color,
    } : {}),
    ...(config?.catalog_columns ? {
      "--mc-grid-cols": String(config.catalog_columns),
    } : {}),
  } as React.CSSProperties;

  const fontFamilyStyle = config?.font_family === "Nunito"
    ? { fontFamily: "var(--font-nunito,'Nunito',Arial,sans-serif)" }
    : config?.font_family === "PlayfairDisplay"
    ? { fontFamily: "'Playfair Display',Georgia,serif" }
    : {};

  // hasCoverImg kept for any remaining internal logic (not used in render).
  const hasCoverImg = !!coverUrl;

  const cartCount = cart.reduce((s, it) => s + it.quantity, 0);
  const cartTotal = cart.reduce((s, it) => s + it.unitPriceCents * it.quantity, 0);

  const totalCount = categories.reduce((s, c) => s + (c.products as AnonProduct[]).length, 0);

  // WA contact link for topbar (catalog mode only)
  // Use the server-validated WhatsApp URL for the topbar contact button (catalog mode).
  const topbarWaUrl = catalogOnly ? socialLinks.whatsapp : null;
  const hasSocial = !!(socialLinks.instagram || socialLinks.facebook || socialLinks.twitter || socialLinks.whatsapp);

  const scrollingRef = useRef(false);
  const scrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function scrollToCategory(catId: string) {
    setActiveCategory(catId);
    scrollingRef.current = true;
    clearTimeout(scrollTimeoutRef.current);
    // .mc-section has scroll-margin-top:116px (globals.css) which accounts for the
    // sticky catbar (top:60px + ~48px height). scrollIntoView honours that CSS property.
    document.getElementById(`cat-${catId}`)?.scrollIntoView({ behavior: "smooth" });
    scrollTimeoutRef.current = setTimeout(() => { scrollingRef.current = false; }, 900);
  }

  function scrollToTop() {
    setActiveCategory("");
    scrollingRef.current = true;
    clearTimeout(scrollTimeoutRef.current);
    window.scrollTo({ top: 0, behavior: "smooth" });
    scrollTimeoutRef.current = setTimeout(() => { scrollingRef.current = false; }, 900);
  }

  // Track which section is visible via IntersectionObserver
  useEffect(() => {
    if (search) return;
    const ids = categories.map((c) => c.id);
    const visible = new Set<string>();

    const obs = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const id = entry.target.id.replace("cat-", "");
          if (entry.isIntersecting) visible.add(id);
          else visible.delete(id);
        });
        if (!scrollingRef.current) {
          const first = ids.find((id) => visible.has(id));
          if (first) setActiveCategory(first);
        }
      },
      { rootMargin: "-116px 0px -45% 0px", threshold: 0 },
    );

    ids.forEach((id) => {
      const el = document.getElementById(`cat-${id}`);
      if (el) obs.observe(el);
    });
    return () => obs.disconnect();
  }, [categories, search]);

  const addToCart = useCallback((entry: CartEntry) => {
    setCart((prev) => {
      const idx = prev.findIndex((e) => e.key === entry.key);
      if (idx >= 0) {
        const updated = [...prev];
        updated[idx] = { ...updated[idx], quantity: updated[idx].quantity + entry.quantity };
        return updated;
      }
      return [...prev, entry];
    });
  }, []);

  const removeFromCart = useCallback((key: string) => {
    setCart((prev) => prev.filter((e) => e.key !== key));
  }, []);

  const changeQty = useCallback((key: string, delta: number) => {
    setCart((prev) =>
      prev.map((e) => e.key === key ? { ...e, quantity: e.quantity + delta } : e)
          .filter((e) => e.quantity > 0),
    );
  }, []);

  const clearCart = useCallback(() => { setCart([]); setPriceAlerts(null); }, []);


  // ── Quick-add helpers for whatsapp_simple mode ─────────────────────────────

  function handleQuickAdd(product: AnonProduct) {
    if (addingRef.current) return;
    addingRef.current = true;
    setTimeout(() => { addingRef.current = false; }, 400);
    // Dual price list: use alt_price_cents when EUR mode active
    const basePriceCents = product.promo_price_cents ?? product.base_price_cents;
    const priceCents = hasAltPrices && selectedPriceList === 'euro'
      ? (product.alt_price_cents ?? 0)
      : basePriceCents;
    const priceListMissing = hasAltPrices && selectedPriceList === 'euro' && product.alt_price_cents == null;
    const entry: CartEntry = {
      key: cartKey(product.id, null, []),
      productId: product.id,
      productName: product.name,
      productSku: product.sku ?? null,
      variantId: null, variantName: null,
      unitPriceCents: priceCents, quantity: 1, options: [],
      priceListMissing,
    };
    addToCart(entry);
    setAddedToast({ productName: product.name, qty: 1, priceCents });
  }

  function handleFromPicker(entry: CartEntry) {
    addToCart(entry);
    setAddedToast({ productName: entry.productName, qty: entry.quantity, priceCents: entry.unitPriceCents * entry.quantity });
  }

  function handleAddFull(entry: CartEntry) {
    addToCart(entry);
    setAddedToast({ productName: entry.productName, qty: entry.quantity, priceCents: entry.unitPriceCents * entry.quantity });
  }

  const filtered = categories
    .map((cat) => ({
      ...cat,
      products: (cat.products as AnonProduct[]).filter((p) => {
        if (!search) return true;
        const q = search.toLowerCase();
        return (
          p.name.toLowerCase().includes(q) ||
          (p.description ?? "").toLowerCase().includes(q) ||
          // Search by commercial code (SKU), case-insensitive, preserving zeros
          (p.sku ? p.sku.toLowerCase().includes(q) : false)
        );
      }),
    }))
    .filter((cat) => cat.products.length > 0);

  const closedMessage = config?.is_temporarily_closed
    ? config.closed_message || "Cerrado temporalmente"
    : null;

  // "Todos" is active when no category ID is matched
  const todosActive = !categories.some((c) => c.id === activeCategory);

  if (step === "checkout") {
    return (
      <CheckoutForm
        restaurant={restaurant}
        config={config}
        cart={cart}
        deliveryZones={deliveryZones}
        paymentMethods={paymentMethods}
        onBack={() => setStep("menu")}
      />
    );
  }

  return (
    <div
      className={`rm-catalog-root${config?.font_family === "PlayfairDisplay" ? " rm-font-playfair" : ""}`}
      data-store-id={restaurant.id}
      style={{ ...menuVars, ...fontFamilyStyle }}
    >

      {/* Topbar — búsqueda sticky; logo/nombre viven en el banner */}
      <header className="rm-topbar">
        <div className="rm-topbar-inner container">
          <div className="rm-topbar-search">
            <SearchIcon className="rm-topbar-si" />
            <input
              className="rm-topbar-sinput"
              type="search"
              placeholder={catalogOnly ? "¿Qué estás buscando?" : "¿Qué te provoca hoy?"}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Buscar en el catálogo"
            />
            {search && (
              <button className="rm-topbar-sclear" onClick={() => setSearch("")} aria-label="Limpiar búsqueda">
                ✕
              </button>
            )}
          </div>

          {topbarWaUrl && (
            <div className="rm-topbar-actions">
              <a href={topbarWaUrl} target="_blank" rel="noopener noreferrer" className="rm-topbar-wa"
                aria-label="Contactar por WhatsApp"
                onClick={() => import("@/lib/analytics-client").then(({ trackWaClick }) =>
                  trackWaClick({ restaurantSlug: restaurant.slug, target: "business" })).catch(() => {})}>
                <WaIcon />
                <span>Contactar</span>
              </a>
            </div>
          )}
        </div>
      </header>

      {/* Business header — siempre visible; reemplaza hero + id-bar */}
      <BizHeader
        restaurantId={restaurant.id}
        restaurantName={restaurant.name}
        config={config}
        liveStatus={liveStatus}
        logoUrl={logoUrl}
        coverUrl={coverUrl}
        primaryColor={primaryColor}
        socialLinks={socialLinks}
        supabaseUrl={supabaseUrl}
        fontStyle={fontFamilyStyle}
        catalogOnly={catalogOnly}
      />

      {/* Aviso de IVA — inmediatamente después del banner, antes de categorías y productos */}
      {config?.iva_notice && (
        <div
          className="rm-iva-notice"
          role="note"
          aria-label="Aviso de impuestos"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" aria-hidden="true" style={{ flexShrink: 0 }}>
            <circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>
          </svg>
          {config.iva_notice}
        </div>
      )}

      {/* Aviso de cierre temporal */}
      {closedMessage && (
        <div role="alert" className="rm-closed-notice">
          {closedMessage}
        </div>
      )}

      {/* Bloques informativos — condicionados al texto configurado en restaurant_config,
          no al flag sells_by_weight. Esto evita que TPE-specific text aparezca en
          otras tiendas que en el futuro usen sells_by_weight=true. */}
      {(config?.weight_rules_note || config?.delivery_schedule_note) && (
        <div className="container" style={{ paddingTop: 12, paddingBottom: 0 }}>
          {config.weight_rules_note && (
            <WeightInfoBlock text={config.weight_rules_note} primaryColor={primaryColor} />
          )}
          {config.delivery_schedule_note && (
            <DeliveryRouteBlock text={config.delivery_schedule_note} primaryColor={primaryColor} />
          )}
        </div>
      )}

      {/* Barra de categorías — sticky */}
      <nav className="rm-catbar" aria-label="Categorías">
        <CatBarScroller activeCategoryId={activeCategory}>
          <button
            data-catid=""
            className={`rm-cat-tab${todosActive ? " rm-cat-tab--on" : ""}`}
            onClick={scrollToTop}
            aria-label={`Todos, ${totalCount} productos`}
          >
            Todos
            <span className="rm-cat-count">{totalCount}</span>
          </button>
          {categories.map((cat) => {
            const count = (cat.products as AnonProduct[]).length;
            return (
              <button
                key={cat.id}
                data-catid={cat.id}
                className={`rm-cat-tab${activeCategory === cat.id ? " rm-cat-tab--on" : ""}`}
                onClick={() => scrollToCategory(cat.id)}
                aria-label={`${cat.name}, ${count} productos`}
              >
                {cat.name}
                <span className="rm-cat-count">{count}</span>
              </button>
            );
          })}
        </CatBarScroller>
      </nav>

      {/* Selector de lista de precios — solo cuando hay vendedores y precios alternativos */}
      {hasAltPrices && showPrices && (
        <div className="container" style={{ paddingTop: 10, paddingBottom: 0 }}>
          <div style={{
            display: 'flex', gap: 8, alignItems: 'center',
            padding: '10px 12px', background: 'var(--bg-surface, #f8faff)',
            border: '1px solid var(--border)', borderRadius: 10, flexWrap: 'wrap',
          }}>
            <span style={{ fontSize: 12, color: 'var(--muted,#596B7D)', fontWeight: 500, flexShrink: 0 }}>
              Lista de precios:
            </span>
            {(['especial', 'euro'] as PriceList[]).map(list => {
              const label = list === 'especial' ? `PRECIO ESPECIAL · ${restaurant.currency}` : `PRECIO € · ${altCurrency}`;
              const active = selectedPriceList === list;
              return (
                <button
                  key={list}
                  type="button"
                  onClick={() => setSelectedPriceList(list)}
                  style={{
                    padding: '5px 12px', borderRadius: 20, border: `1.5px solid ${active ? primaryColor : 'var(--border)'}`,
                    background: active ? primaryColor : 'transparent',
                    color: active ? '#fff' : 'var(--ink, #142C48)',
                    fontSize: 12, fontWeight: active ? 600 : 400, cursor: 'pointer',
                    minHeight: 32,
                  }}
                  aria-pressed={active}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Catálogo */}
      <main className="container mc-main">
        {filtered.length === 0 && (
          <div className="rm-empty" role="status" aria-live="polite">
            <span className="rm-empty-icon" aria-hidden="true">🔍</span>
            <p className="rm-empty-text">
              {search
                ? `No encontramos «${search}» en el catálogo.`
                : "Este catálogo no tiene productos publicados."}
            </p>
            {search && (
              <button className="rm-empty-clear" onClick={() => setSearch("")}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
                Limpiar búsqueda
              </button>
            )}
          </div>
        )}
        {filtered.map((cat) => (
          <section key={cat.id} id={`cat-${cat.id}`} className="mc-section">
            <h2 className="mc-section-title">{cat.name}</h2>
            <div className="mc-grid">
              {(cat.products as AnonProduct[]).map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  imgBase={imgBase}
                  primaryColor={primaryColor}
                  currency={cur}
                  ordersEnabled={ordersEnabled}
                  showDesc={!catalogOnly}
                  showPrices={showPrices}
                  productUrl={buildProductUrl(catalogUrl, p.id)}
                  sellsByWeight={config?.sells_by_weight ?? false}
                  selectedPriceList={hasAltPrices ? selectedPriceList : undefined}
                  altCurrency={altCurrency}
                  onOpen={() => {
                    if (!catalogOnly && isWaSimple) {
                      // Simple cart mode: always open product picker (never skip modal)
                      setVariantPickerProduct(p);
                    } else {
                      // Catalog-only or full checkout: open product detail dialog
                      setDialogProduct(p);
                    }
                  }}
                />
              ))}
            </div>
          </section>
        ))}
      </main>

      {config?.catalog_info_section && (
        <CatalogInfoSection
          section={config.catalog_info_section}
          primaryColor={primaryColor}
          assetBase={assetBase}
          waDigits={(config.whatsapp ?? "").replace(/\D/g, "")}
        />
      )}

      <CatalogFooter
        restaurant={restaurant}
        config={config}
        businessHours={businessHours}
        paymentMethods={paymentMethods}
        socialLinks={socialLinks}
        logoUrl={logoUrl}
        primaryColor={primaryColor}
      />

      {/* FAB carrito — escritorio (opens side panel or simple cart modal) */}
      {!catalogOnly && cartCount > 0 && !cartOpen && (
        <button
          className="cart-fab"
          onClick={() => setCartOpen(true)}
          aria-label={isWaSimple
            ? `Ver carrito, ${cartCount} ${cartCount === 1 ? "producto" : "productos"}${showPrices ? `, total ${money(cartTotal, cur)}` : ""}`
            : `Ver pedido, ${cartCount} ${cartCount === 1 ? "producto" : "productos"}, subtotal ${money(cartTotal, cur)}`}
        >
          <CartIcon />
          <span className="cart-fab-label">{isWaSimple ? "Ver carrito" : "Ver pedido"}</span>
          <span className="cart-fab-total" aria-hidden="true">{money(cartTotal, cur)}</span>
          <span className="cart-fab-count" aria-hidden="true">{cartCount}</span>
        </button>
      )}

      {/* Barra carrito — móvil (opens side panel or simple cart modal) */}
      {!catalogOnly && cartCount > 0 && !cartOpen && (
        <div className="cart-bar" role="complementary"
          aria-label={isWaSimple ? "Resumen del carrito" : "Resumen del pedido"}>
          <span className="cart-bar-qty">
            {cartCount} {cartCount === 1 ? "producto" : "productos"}
          </span>
          <button className="cart-bar-btn" onClick={() => setCartOpen(true)}>
            {isWaSimple
              ? `Ver carrito${showPrices ? ` · ${money(cartTotal, cur)}` : ""}`
              : `Ver pedido · ${money(cartTotal, cur)}`}
          </button>
        </div>
      )}

      {/* Diálogos de producto — full mode */}
      {!isWaSimple && !catalogOnly && dialogProduct && (
        <ProductDialog
          product={dialogProduct}
          imgBase={imgBase}
          primaryColor={primaryColor}
          currency={cur}
          onClose={() => setDialogProduct(null)}
          onAdd={handleAddFull}
        />
      )}
      {/* CatalogProductDialog shown for catalog-only regardless of checkout_mode */}
      {catalogOnly && dialogProduct && (
        <CatalogProductDialog
          product={dialogProduct}
          imgBase={imgBase}
          primaryColor={primaryColor}
          currency={cur}
          whatsapp={config?.whatsapp ?? null}
          restaurantName={restaurant.name}
          restaurantSlug={restaurant.slug}
          showPrices={showPrices}
          catalogUrl={catalogUrl}
          onClose={() => setDialogProduct(null)}
        />
      )}

      {/* Panel de carrito lateral — full mode only */}
      {!isWaSimple && !catalogOnly && cartOpen && (
        <CartPanel
          cart={cart}
          imgBase={imgBase}
          categories={categories}
          primaryColor={primaryColor}
          currency={cur}
          onClose={() => setCartOpen(false)}
          onChangeQty={changeQty}
          onRemove={removeFromCart}
          onClear={clearCart}
          onCheckout={() => { setCartOpen(false); setStep("checkout"); }}
        />
      )}

      {/* WhatsApp Simple Cart — variant picker (only when cart is enabled) */}
      {isWaSimple && !catalogOnly && variantPickerProduct && (
        <SimpleVariantPicker
          product={variantPickerProduct}
          imgBase={imgBase}
          primaryColor={primaryColor}
          currency={cur}
          showPrices={showPrices}
          whatsapp={config?.whatsapp ?? null}
          restaurantName={restaurant.name}
          sellsByWeight={config?.sells_by_weight ?? false}
          selectedPriceList={selectedPriceList}
          onAdd={handleFromPicker}
          onClose={() => setVariantPickerProduct(null)}
        />
      )}

      {/* WhatsApp Simple Cart — modal */}
      {isWaSimple && cartOpen && (
        <SimpleCartModal
          cart={cart}
          config={config}
          restaurant={restaurant}
          showPrices={showPrices}
          catalogUrl={catalogUrl}
          productImageMap={productImageMap}
          primaryColor={primaryColor}
          currency={cur}
          deliveryZones={deliveryZones}
          paymentMethods={paymentMethods}
          pickupEnabled={config?.pickup_enabled ?? false}
          sellers={sellers}
          selectedPriceList={selectedPriceList}
          altCurrency={altCurrency}
          priceAlerts={priceAlerts}
          priceCheckStatus={priceCheckStatus}
          onDismissAlerts={() => { setPriceAlerts(null); setPriceCheckStatus("idle"); }}
          onChangeQty={changeQty}
          onRemove={removeFromCart}
          onClearCart={clearCart}
          onClose={() => setCartOpen(false)}
        />
      )}

      {/* Toast de confirmación — todos los modos con carrito habilitado */}
      {!catalogOnly && addedToast && (
        <AddedToast
          productName={addedToast.productName}
          qty={addedToast.qty}
          priceCents={addedToast.priceCents}
          showPrices={showPrices}
          currency={cur}
          primaryColor={primaryColor}
          onViewCart={() => { setAddedToast(null); setCartOpen(true); }}
          onDismiss={() => setAddedToast(null)}
        />
      )}
    </div>
  );
}
