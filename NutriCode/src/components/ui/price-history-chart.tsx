import { useMemo, useState } from "react";
import { formatCLP } from "../../lib/format.ts";
import {
  buildTimelineWithCarryForward,
  resolveStackedLabelYs,
} from "../../lib/price-history-series.ts";
import {
  ACTIVE_STORES,
  STORE_SHORT,
  type StoreComparison,
  type StoreName,
  type StoreOffer,
} from "../../lib/product-matching.ts";
import type { PriceHistoryPoint, StorePriceHistory } from "../../lib/products.ts";

interface PriceHistoryChartProps {
  comparison: StoreComparison;
  historyByStore: StorePriceHistory;
  updatedAt: string;
}

type HistoryTab = "General" | StoreName;

const STORE_META: Record<
  StoreName,
  { color: string; tintFill: string; dash?: string; badgeClass: string }
> = {
  Lider: {
    color: "#1d4ed8",
    tintFill: "#dbeafe",
    badgeClass: "bg-[#dbeafe] text-[#1e3a8a]",
  },
  Jumbo: {
    color: "#15803d",
    tintFill: "#dcfce7",
    badgeClass: "bg-[#dcfce7] text-[#14532d]",
  },
  Tottus: {
    color: "#c2410c",
    tintFill: "#ffedd5",
    dash: "6 3",
    badgeClass: "bg-[#ffedd5] text-[#7c2d12]",
  },
};

function joinStoreNames(names: StoreName[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} y ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

function computeBounds(values: number[]) {
  if (values.length === 0) return { top: 1000, mid: 500, bottom: 0 };
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) {
    const pad = Math.max(400, Math.round((min * 0.08) / 100) * 100);
    return { top: max + pad, mid: min, bottom: Math.max(0, min - pad) };
  }
  const pad = Math.max(120, Math.round(((max - min) * 0.14) / 10) * 10);
  const top = max + pad;
  const bottom = Math.max(0, min - pad);
  const mid = Math.round((top + bottom) / 20) * 10;
  return { top, mid, bottom };
}

function badgeWidthFor(label: string): number {
  return Math.max(78, Math.min(126, Math.round(label.length * 7.2 + 22)));
}

export default function PriceHistoryChart({
  comparison,
  historyByStore,
  updatedAt,
}: PriceHistoryChartProps) {
  const offerByStore = useMemo(() => {
    const map = new Map<StoreName, StoreOffer>();
    for (const offer of comparison.offers) {
      map.set(offer.store, offer);
    }
    return map;
  }, [comparison.offers]);

  const availableStores = useMemo<StoreName[]>(
    () => ACTIVE_STORES.filter((s) => offerByStore.has(s)),
    [offerByStore],
  );

  const canShowGeneral = availableStores.length >= 2;
  const defaultTab: HistoryTab = canShowGeneral ? "General" : (availableStores[0] ?? "Lider");

  const [activeTab, setActiveTab] = useState<HistoryTab>(defaultTab);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  const effectiveTab: HistoryTab =
    activeTab === "General"
      ? canShowGeneral
        ? "General"
        : (availableStores[0] ?? "Lider")
      : offerByStore.has(activeTab)
        ? activeTab
        : defaultTab;

  const isGeneral = effectiveTab === "General" && canShowGeneral;

  // Historial real normalizado por tienda disponible
  const activeSeriesByStore = useMemo(() => {
    const map = new Map<StoreName, PriceHistoryPoint[]>();
    for (const store of availableStores) {
      const offer = offerByStore.get(store)!;
      const existing = historyByStore[store];
      if (existing && existing.length > 0) {
        map.set(store, existing);
      } else {
        map.set(store, [
          {
            id: 0,
            productId: offer.productId,
            store,
            price: offer.price,
            capturedAt: offer.updatedAt || updatedAt,
          },
        ]);
      }
    }
    return map;
  }, [availableStores, historyByStore, offerByStore, updatedAt]);

  const visibleStores = useMemo<StoreName[]>(
    () => (isGeneral ? availableStores : [effectiveTab as StoreName].filter((s) => offerByStore.has(s))),
    [availableStores, effectiveTab, isGeneral, offerByStore],
  );

  // Línea temporal unificada con carry-forward de precio vigente
  const { timeline, lines } = useMemo(() => {
    const built = buildTimelineWithCarryForward(visibleStores, activeSeriesByStore);
    return {
      timeline: built.timeline,
      lines: built.series.map((s) => ({
        ...s,
        color: STORE_META[s.store].color,
        tintFill: STORE_META[s.store].tintFill,
        dash: STORE_META[s.store].dash,
      })),
    };
  }, [activeSeriesByStore, visibleStores]);

  const count = timeline.length;
  const focusIdx =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < count
      ? selectedIdx
      : Math.max(0, count - 1);

  const allValues = useMemo(
    () => lines.flatMap((l) => l.capturedPoints.map((p) => p.price)),
    [lines],
  );

  const bounds = useMemo(() => computeBounds(allValues), [allValues]);

  // Cálculo de los 3 KPIs superiores
  const kpis = useMemo(() => {
    if (lines.length === 0 || allValues.length === 0) {
      return {
        c1: { label: "Precio actual", value: "—", sub: "Sin datos" },
        c2: { label: "Mínimo registrado", value: "—", sub: "—" },
        c3: { label: "Variación", value: "0,0%", sub: "Sin capturas", highlight: false },
      };
    }

    if (isGeneral) {
      const latestEntries = lines
        .map((l) => {
          const last = l.capturedPoints[l.capturedPoints.length - 1];
          return last ? { store: l.store, price: last.price } : null;
        })
        .filter((e): e is { store: StoreName; price: number } => e !== null)
        .sort((a, b) => a.price - b.price);

      const bestNow = latestEntries[0];
      const tiedBest = latestEntries.filter((e) => e.price === bestNow.price);

      let minVal = Infinity;
      let minStore: StoreName = bestNow.store;
      let minLabel = timeline[count - 1]?.label ?? "Hoy";
      let maxVal = -Infinity;

      for (const l of lines) {
        for (const pt of l.capturedPoints) {
          if (pt.price < minVal) {
            minVal = pt.price;
            minStore = l.store;
            minLabel = pt.label;
          }
          if (pt.price > maxVal) maxVal = pt.price;
        }
      }

      const diffPct =
        maxVal > 0 && count > 1
          ? (((bestNow.price - maxVal) / maxVal) * 100).toFixed(1).replace(".", ",")
          : "0,0";

      return {
        c1: {
          label: "Mejor actual",
          value: formatCLP(bestNow.price),
          sub: `${joinStoreNames(tiedBest.map((t) => t.store))} · Vigente`,
        },
        c2: {
          label: "Mínimo histórico",
          value: formatCLP(minVal),
          sub: `${minStore} · ${minLabel}`,
        },
        c3: {
          label: count === 1 ? "Cobertura" : "Máximo global",
          value: count === 1 ? `${availableStores.length}/${ACTIVE_STORES.length} tiendas` : formatCLP(maxVal),
          sub: count === 1 ? "1ª captura oficial" : `${diffPct}% vs. pico`,
          highlight: count > 1 && bestNow.price < maxVal,
        },
      };
    }

    const singleLine = lines[0];
    const pts = singleLine.capturedPoints;
    const latest = pts[pts.length - 1];
    let minPt = pts[0];
    let maxPrice = pts[0].price;

    for (const pt of pts) {
      if (pt.price < minPt.price) minPt = pt;
      if (pt.price > maxPrice) maxPrice = pt.price;
    }

    const diffPct =
      maxPrice > 0 && count > 1
        ? (((latest.price - maxPrice) / maxPrice) * 100).toFixed(1).replace(".", ",")
        : "0,0";

    return {
      c1: {
        label: `Actual (${singleLine.store})`,
        value: formatCLP(latest.price),
        sub: `${latest.label} · Vigente`,
      },
      c2: {
        label: "Mínimo registrado",
        value: formatCLP(minPt.price),
        sub: minPt.label,
      },
      c3: {
        label: count === 1 ? "Variación" : "Máximo registrado",
        value: count === 1 ? "0,0%" : formatCLP(maxPrice),
        sub: count === 1 ? "1ª captura oficial" : `${diffPct}% vs. máximo`,
        highlight: count > 1 && latest.price < maxPrice,
      },
    };
  }, [allValues.length, availableStores.length, count, isGeneral, lines, timeline]);

  // Geometría SVG contenida dentro de viewBox="0 0 520 190" (estética C · Etiqueta)
  const chartLeft = 68;
  const chartRight = 494;
  const chartTop = 24;
  const midY = 81;
  const chartBottom = 138;
  const baselineY = 152;
  const startX = 108;
  const endX = 454;
  const spanX = endX - startX;
  const priceSpan = Math.max(1, bounds.top - bounds.bottom);

  const singleLineMode = !isGeneral;
  const singleDateMarkerX = lines.length === 1 ? 414 : 378;

  const xAt = (idx: number) => {
    if (count <= 1) return singleDateMarkerX;
    return Math.round(startX + (idx / (count - 1)) * spanX);
  };

  const yAt = (price: number) => {
    if (count <= 1 && lines.length === 1) return midY;
    const ratio = (bounds.top - price) / priceSpan;
    return Math.round(chartTop + ratio * (chartBottom - chartTop));
  };

  // Posiciones verticales anti-colisión para etiquetas en modo General de 1 sola fecha
  const multiSingleDateLabelYs = useMemo(() => {
    if (count > 1 || lines.length <= 1) return new Map<string, number>();
    const items = lines
      .map((line) => {
        const pt = line.capturedPoints[0];
        if (!pt) return null;
        return { id: line.store, y: yAt(pt.price) };
      })
      .filter((x): x is { id: StoreName; y: number } => x !== null);
    return resolveStackedLabelYs(items, 24, chartTop - 2, chartBottom + 2);
  }, [count, lines, bounds.top, priceSpan]);

  const hasCarriedSegments = lines.some((l) => l.segments.some((s) => s.kind === "carried"));
  const focusSlot = timeline[focusIdx];
  const colWidth = count > 1 ? Math.max(44, Math.round(spanX / (count - 1))) : 80;

  const capturesLabel = `${count} ${count === 1 ? "captura" : "capturas"}`;

  return (
    <section
      className={[
        "flex min-w-0 flex-1 flex-col border-2 border-ink bg-white",
        !mobileOpen ? "shadow-[3px_3px_0_#111111] lg:shadow-none" : "",
      ].join(" ")}
      aria-label="Historial de precios"
    >
      {/* Cabecera móvil desplegable (< lg): cerrada por defecto para no generar ruido visual */}
      <button
        type="button"
        onClick={() => setMobileOpen((v) => !v)}
        aria-expanded={mobileOpen}
        aria-controls="price-history-panel"
        className={[
          "flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-3 text-left transition-colors lg:hidden",
          mobileOpen
            ? "border-b-8 border-ink bg-white"
            : "bg-[#fcfaf5] hover:bg-paper",
        ].join(" ")}
      >
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="square"
              strokeLinejoin="miter"
              aria-hidden="true"
              className="shrink-0 text-ink"
            >
              <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" />
              <polyline points="16 7 22 7 22 13" />
            </svg>
            <span className="font-display text-[15px] font-black uppercase leading-tight tracking-tight text-ink">
              Historial de precios
            </span>
          </span>
          <span className="mt-1 block font-mono text-[10.5px] text-muted">
            {mobileOpen ? (
              <>{capturesLabel} · Toca para ocultar</>
            ) : (
              <>
                Mín. <strong className="font-bold text-best-price">{kpis.c2.value}</strong> · {capturesLabel} · Toca para ver
              </>
            )}
          </span>
        </span>

        <span
          aria-hidden="true"
          className={[
            "inline-grid size-7 shrink-0 place-items-center border-2 border-ink font-mono text-base font-bold leading-none transition-colors",
            mobileOpen ? "bg-ink text-paper" : "bg-gold text-ink",
          ].join(" ")}
        >
          {mobileOpen ? "−" : "+"}
        </span>
      </button>

      {/* Cabecera desktop (>= lg): siempre abierta y visible */}
      <div className="hidden items-center justify-between gap-2 border-b-8 border-ink px-3.5 py-3 lg:flex">
        <div className="flex min-w-0 items-center gap-2">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="square"
            strokeLinejoin="miter"
            aria-hidden="true"
            className="shrink-0 text-ink"
          >
            <polyline points="22 7 13.5 15.5 8.5 10.5 2 17" />
            <polyline points="16 7 22 7 22 13" />
          </svg>
          <h2 className="font-display text-lg font-black uppercase leading-tight tracking-tight">
            Historial de precios
          </h2>
        </div>

        <span className="shrink-0 whitespace-nowrap border-[1.5px] border-ink bg-paper px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-ink">
          {capturesLabel}
        </span>
      </div>

      {/* Contenido desplegable en móvil, siempre visible en desktop */}
      <div
        id="price-history-panel"
        className={mobileOpen ? "flex min-w-0 flex-1 flex-col" : "hidden min-w-0 flex-1 flex-col lg:flex"}
      >

      {/* Mini-pestañas por supermercado (Opción C Híbrida) */}
      <div
        className="flex items-stretch border-b-2 border-ink bg-paper"
        role="tablist"
        aria-label="Filtrar historial por supermercado"
      >
        {canShowGeneral && (
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === "General"}
            onClick={() => {
              setActiveTab("General");
              setSelectedIdx(null);
            }}
            className={[
              "inline-flex min-h-10 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 border-r-[1.5px] border-ink px-1.5 py-2 font-mono text-[10px] font-bold uppercase transition-colors sm:gap-1.5 sm:px-2.5 sm:text-[11px]",
              effectiveTab === "General"
                ? "bg-ink text-paper"
                : "bg-transparent text-ink hover:bg-[#ebe6db]",
            ].join(" ")}
          >
            <span
              aria-hidden="true"
              className={[
                "inline-flex size-4 shrink-0 items-center justify-center border bg-gold font-mono text-[9px] font-bold leading-none text-ink sm:size-[17px] sm:text-[10px]",
                effectiveTab === "General" ? "border-paper" : "border-ink",
              ].join(" ")}
            >
              ★
            </span>
            <span className="truncate">General</span>
          </button>
        )}

        {ACTIVE_STORES.map((store, idx) => {
          const offer = offerByStore.get(store);
          const hasStore = Boolean(offer);
          const isSelected = effectiveTab === store;
          const isLast = idx === ACTIVE_STORES.length - 1;

          return (
            <button
              key={store}
              type="button"
              role="tab"
              aria-selected={isSelected}
              disabled={!hasStore}
              title={offer ? `${store}: ${formatCLP(offer.price)}` : `${store}: no disponible`}
              onClick={() => {
                setActiveTab(store);
                setSelectedIdx(null);
              }}
              style={
                !hasStore
                  ? {
                      backgroundImage:
                        "repeating-linear-gradient(-45deg, transparent, transparent 5px, rgba(17,17,17,0.05) 5px, rgba(17,17,17,0.05) 10px)",
                    }
                  : undefined
              }
              className={[
                "inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-1 px-1.5 py-2 font-mono text-[10px] font-bold uppercase transition-colors sm:gap-1.5 sm:px-2.5 sm:text-[11px]",
                isLast ? "" : "border-r-[1.5px] border-ink",
                !hasStore
                  ? "cursor-not-allowed text-ink opacity-45"
                  : isSelected
                    ? "cursor-pointer bg-ink text-paper"
                    : "cursor-pointer bg-transparent text-ink hover:bg-[#ebe6db]",
              ].join(" ")}
            >
              <span
                aria-hidden="true"
                className={[
                  "inline-flex size-4 shrink-0 items-center justify-center border font-mono text-[9px] font-bold leading-none sm:size-[17px] sm:text-[10px]",
                  STORE_META[store].badgeClass,
                  isSelected ? "border-paper" : "border-ink",
                ].join(" ")}
              >
                {STORE_SHORT[store]}
              </span>
              <span className="truncate">{store}</span>
            </button>
          );
        })}
      </div>

      {/* 3 Celdas KPI */}
      <div className="grid grid-cols-3 border-b-2 border-ink">
        <div className="min-w-0 border-r border-ink p-2.5 sm:p-3">
          <span className="block font-mono text-[10px] font-bold uppercase text-muted">
            {kpis.c1.label}
          </span>
          <span className="mt-0.5 block font-display text-base font-black tabular-nums leading-tight sm:text-xl">
            {kpis.c1.value}
          </span>
          <span className="mt-0.5 block font-mono text-[10px] text-muted">{kpis.c1.sub}</span>
        </div>

        <div
          className={[
            "min-w-0 border-r border-ink p-2.5 sm:p-3",
            count > 1 ? "bg-[#edf7f0]" : "bg-white",
          ].join(" ")}
        >
          <span
            className={[
              "block font-mono text-[10px] font-bold uppercase",
              count > 1 ? "text-best-price" : "text-muted",
            ].join(" ")}
          >
            {kpis.c2.label}
          </span>
          <span
            className={[
              "mt-0.5 block font-display text-base font-black tabular-nums leading-tight sm:text-xl",
              count > 1 ? "text-best-price" : "text-ink",
            ].join(" ")}
          >
            {kpis.c2.value}
          </span>
          <span
            className={[
              "mt-0.5 block font-mono text-[10px]",
              count > 1 ? "text-best-price" : "text-muted",
            ].join(" ")}
          >
            {kpis.c2.sub}
          </span>
        </div>

        <div className="min-w-0 bg-[#fcfaf5] p-2.5 sm:p-3">
          <span className="block font-mono text-[10px] font-bold uppercase text-muted">
            {kpis.c3.label}
          </span>
          <span className="mt-0.5 block font-display text-base font-black tabular-nums leading-tight sm:text-xl">
            {kpis.c3.value}
          </span>
          <span
            className={[
              "mt-0.5 block font-mono text-[10px]",
              kpis.c3.highlight ? "font-semibold text-best-price" : "text-muted",
            ].join(" ")}
          >
            {kpis.c3.sub}
          </span>
        </div>
      </div>

      {/* Leyenda multi-tienda cuando está en modo General */}
      {isGeneral && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink bg-[#fcfaf5] px-3.5 py-2 font-mono text-[10px]">
          <div className="flex flex-wrap items-center gap-3">
            {ACTIVE_STORES.map((store) => {
              const has = offerByStore.has(store);
              const meta = STORE_META[store];
              return (
                <span
                  key={store}
                  className={[
                    "inline-flex items-center gap-1.5 font-semibold",
                    has ? "text-ink" : "text-muted line-through opacity-45",
                  ].join(" ")}
                >
                  <span
                    aria-hidden="true"
                    className="inline-block h-1 w-3.5"
                    style={{
                      backgroundColor: has ? meta.color : "#999999",
                      borderTop: has && meta.dash ? "2px dashed #ffffff" : undefined,
                    }}
                  />
                  {store}
                  {!has && " (N/D)"}
                </span>
              );
            })}
          </div>
          <span className="text-muted">Pasa o toca una fecha</span>
        </div>
      )}

      {/* Gráfico SVG (100% contenido en viewBox, cero desborde) */}
      <div className="flex flex-1 items-center bg-white px-3 pt-3.5 pb-2.5 sm:px-3.5">
        <svg
          viewBox="0 0 520 190"
          className="block h-auto w-full"
          role="img"
          aria-label={
            isGeneral
              ? `Historial comparativo de precios en ${joinStoreNames(availableStores)}`
              : `Historial de precios en ${effectiveTab}`
          }
        >
          {/* Guías horizontales uniformes y suaves */}
          <line
            x1={chartLeft}
            y1={chartTop}
            x2={chartRight}
            y2={chartTop}
            stroke="#d8d3c8"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
          <line
            x1={chartLeft}
            y1={midY}
            x2={chartRight}
            y2={midY}
            stroke="#d8d3c8"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
          <line
            x1={chartLeft}
            y1={chartBottom}
            x2={chartRight}
            y2={chartBottom}
            stroke="#d8d3c8"
            strokeWidth="1"
            strokeDasharray="3 3"
          />

          {/* Eje Y ($ CLP) */}
          <text
            x="60"
            y={chartTop + 4}
            textAnchor="end"
            fontFamily="IBM Plex Mono, monospace"
            fontSize="10"
            fill="#5c5c5c"
          >
            {formatCLP(bounds.top)}
          </text>
          <text
            x="60"
            y={midY + 4}
            textAnchor="end"
            fontFamily="IBM Plex Mono, monospace"
            fontSize="10"
            fontWeight="600"
            fill="#111111"
          >
            {formatCLP(bounds.mid)}
          </text>
          <text
            x="60"
            y={chartBottom + 4}
            textAnchor="end"
            fontFamily="IBM Plex Mono, monospace"
            fontSize="10"
            fontWeight="600"
            fill="#15803d"
          >
            {formatCLP(bounds.bottom)}
          </text>

          {/* Eje X base */}
          <line
            x1={chartLeft}
            y1={baselineY}
            x2={chartRight}
            y2={baselineY}
            stroke="#111111"
            strokeWidth="2"
          />

          {count <= 1 ? (
            <>
              {/* Guía vertical limpia hasta el eje X */}
              {count > 0 && (
                <line
                  x1={singleDateMarkerX}
                  y1={lines.length === 1 ? midY + 7 : chartTop - 6}
                  x2={singleDateMarkerX}
                  y2={baselineY}
                  stroke="#111111"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                  opacity="0.5"
                />
              )}

              <text
                x="136"
                y="172"
                textAnchor="middle"
                fontFamily="IBM Plex Mono, monospace"
                fontSize="10"
                fill="#8a8a8a"
              >
                Sin registros previos
              </text>
              <text
                x="284"
                y="172"
                textAnchor="middle"
                fontFamily="IBM Plex Mono, monospace"
                fontSize="10"
                fill="#8a8a8a"
              >
                Inicio seguimiento
              </text>
              <text
                x={singleDateMarkerX}
                y="172"
                textAnchor="middle"
                fontFamily="IBM Plex Mono, monospace"
                fontSize="10"
                fontWeight="700"
                fill="#111111"
              >
                {timeline[0]?.label ?? "Hoy"}
              </text>

              {lines.map((line) => {
                const pt = line.capturedPoints[0];
                if (!pt) return null;
                const py = lines.length === 1 ? midY : yAt(pt.price);
                const strokeCol = singleLineMode ? "#111111" : line.color;
                const labelText = `${STORE_SHORT[line.store]}: ${formatCLP(pt.price)}`;
                const bw = badgeWidthFor(labelText);

                if (lines.length === 1) {
                  // 1 sola tienda: etiqueta editorial blanca con borde negro ENCIMA del nodo
                  const bx = Math.max(
                    chartLeft + 4,
                    Math.min(chartRight - bw - 2, Math.round(singleDateMarkerX - bw / 2)),
                  );
                  const by = 43;
                  return (
                    <g key={line.store}>
                      <line
                        x1={chartLeft}
                        y1={py}
                        x2={singleDateMarkerX}
                        y2={py}
                        stroke={strokeCol}
                        strokeWidth="2.2"
                        strokeDasharray="6 4"
                      />
                      <rect x={bx + 2} y={by + 2} width={bw} height="22" fill="#111111" />
                      <rect
                        x={bx}
                        y={by}
                        width={bw}
                        height="22"
                        fill="#ffffff"
                        stroke="#111111"
                        strokeWidth="1.6"
                      />
                      <text
                        x={bx + bw / 2}
                        y={by + 14.5}
                        textAnchor="middle"
                        fontFamily="IBM Plex Mono, monospace"
                        fontSize="10.5"
                        fontWeight="700"
                        fill="#111111"
                      >
                        {labelText}
                      </text>
                      <rect
                        x={singleDateMarkerX - 7}
                        y={py - 7}
                        width="14"
                        height="14"
                        fill="#d19d38"
                        stroke="#111111"
                        strokeWidth="2.2"
                      />
                    </g>
                  );
                }

                // Multi-tienda en una misma única fecha: etiquetas apiladas a la derecha dentro del viewBox
                const labelCenterY = multiSingleDateLabelYs.get(line.store) ?? py;
                const bh = 20;
                const by = Math.round(labelCenterY - bh / 2);
                const clampedBw = Math.min(bw, chartRight - (singleDateMarkerX + 16));
                const bx = singleDateMarkerX + 14;

                return (
                  <g key={line.store}>
                    <line
                      x1={chartLeft}
                      y1={py}
                      x2={singleDateMarkerX}
                      y2={py}
                      stroke={strokeCol}
                      strokeWidth="2.2"
                      strokeDasharray={line.dash ?? "6 4"}
                      opacity="0.85"
                    />
                    <rect
                      x={singleDateMarkerX - 6}
                      y={py - 6}
                      width="12"
                      height="12"
                      fill={line.color}
                      stroke="#111111"
                      strokeWidth="2"
                    />
                    <rect
                      x={bx}
                      y={by}
                      width={clampedBw}
                      height={bh}
                      fill="#ffffff"
                      stroke={line.color}
                      strokeWidth="1.5"
                    />
                    <text
                      x={bx + clampedBw / 2}
                      y={by + 13.5}
                      textAnchor="middle"
                      fontFamily="IBM Plex Mono, monospace"
                      fontSize="9.5"
                      fontWeight="700"
                      fill="#111111"
                    >
                      {labelText}
                    </text>
                  </g>
                );
              })}
            </>
          ) : (
            <>
              {/* Guía vertical en fecha enfocada */}
              {count > 0 && (
                <line
                  x1={xAt(focusIdx)}
                  y1={chartTop - 10}
                  x2={xAt(focusIdx)}
                  y2={baselineY}
                  stroke="#111111"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                  opacity="0.55"
                />
              )}

              {/* Área bajo curva solo en vista individual con 2+ capturas reales */}
              {singleLineMode && lines[0] && lines[0].capturedPoints.length > 1 && (
                <polygon
                  points={`${lines[0].capturedPoints
                    .map((p) => `${xAt(p.idx)},${yAt(p.price)}`)
                    .join(" ")} ${xAt(lines[0].capturedPoints[lines[0].capturedPoints.length - 1].idx)},${baselineY} ${xAt(lines[0].capturedPoints[0].idx)},${baselineY}`}
                  fill="#d19d38"
                  fillOpacity="0.16"
                />
              )}

              {/* Guías horizontales tenues para tiendas con única captura en fecha reciente */}
              {lines.map((line) => {
                if (!line.referenceGuide) return null;
                const ry = yAt(line.referenceGuide.price);
                return (
                  <line
                    key={`ref-${line.store}`}
                    x1={chartLeft}
                    y1={ry}
                    x2={xAt(line.referenceGuide.toIdx)}
                    y2={ry}
                    stroke={singleLineMode ? "#111111" : line.color}
                    strokeWidth="1.8"
                    strokeDasharray="3 4"
                    opacity="0.45"
                  />
                );
              })}

              {/* Segmentos de historia real y carry-forward de precio vigente */}
              {lines.map((line) =>
                line.segments.map((seg, sIdx) => (
                  <line
                    key={`seg-${line.store}-${sIdx}`}
                    x1={xAt(seg.fromIdx)}
                    y1={yAt(seg.fromPrice)}
                    x2={xAt(seg.toIdx)}
                    y2={yAt(seg.toPrice)}
                    stroke={singleLineMode ? "#111111" : line.color}
                    strokeWidth={
                      seg.kind === "carried" ? "2.4" : singleLineMode ? "3" : "2.6"
                    }
                    strokeDasharray={
                      seg.kind === "carried"
                        ? (line.dash ?? "6 4")
                        : !singleLineMode
                          ? line.dash
                          : undefined
                    }
                    opacity={seg.kind === "carried" ? "0.85" : "1"}
                  />
                )),
              )}

              {/* Fechas eje X */}
              {timeline.map((slot, idx) => {
                const isFocus = idx === focusIdx;
                return (
                  <text
                    key={slot.key}
                    x={xAt(idx)}
                    y="172"
                    textAnchor="middle"
                    fontFamily="IBM Plex Mono, monospace"
                    fontSize="10"
                    fontWeight={isFocus ? "700" : "500"}
                    fill={isFocus ? "#111111" : "#5c5c5c"}
                  >
                    {slot.label}
                  </text>
                );
              })}

              {/* Nodos de captura real */}
              {lines.map((line) => {
                const minPrice = Math.min(...line.capturedPoints.map((p) => p.price));
                return line.capturedPoints.map((pt) => {
                  const cx = xAt(pt.idx);
                  const cy = yAt(pt.price);
                  const isFocus = pt.idx === focusIdx;
                  const isMin = pt.price === minPrice;
                  const isLatest = pt.idx === count - 1;
                  const size = isFocus ? 12 : isMin && singleLineMode ? 11 : 10;
                  const fill = singleLineMode
                    ? isLatest
                      ? "#d19d38"
                      : isMin
                        ? "#15803d"
                        : "#ffffff"
                    : isFocus
                      ? line.color
                      : "#ffffff";

                  return (
                    <rect
                      key={`${line.store}-${pt.idx}`}
                      x={cx - size / 2}
                      y={cy - size / 2}
                      width={size}
                      height={size}
                      fill={fill}
                      stroke={singleLineMode || isFocus ? "#111111" : line.color}
                      strokeWidth="2"
                    />
                  );
                });
              })}

              {/* Nodos vigentes (carry-forward en la fecha final) */}
              {lines.map((line) => {
                const ep = line.carriedEndPoint;
                if (!ep) return null;
                const cx = xAt(ep.idx);
                const cy = yAt(ep.price);
                const isFocus = ep.idx === focusIdx;
                const size = isFocus ? 9 : 8;
                return (
                  <rect
                    key={`carried-${line.store}`}
                    x={cx - size / 2}
                    y={cy - size / 2}
                    width={size}
                    height={size}
                    fill={line.tintFill}
                    stroke={line.color}
                    strokeWidth="2"
                  />
                );
              })}

              {/* Zonas interactivas por fecha (mouse, touch y teclado) */}
              {timeline.map((slot, idx) => (
                <rect
                  key={`hit-${slot.key}`}
                  x={Math.max(chartLeft, xAt(idx) - colWidth / 2)}
                  y={chartTop - 10}
                  width={Math.min(colWidth, chartRight - Math.max(chartLeft, xAt(idx) - colWidth / 2))}
                  height={baselineY - chartTop + 30}
                  fill="transparent"
                  className="cursor-pointer focus:outline-none"
                  tabIndex={0}
                  role="button"
                  aria-label={`Inspeccionar precios del ${slot.label}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => setSelectedIdx(idx)}
                  onFocus={() => setSelectedIdx(idx)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedIdx(idx);
                    }
                  }}
                />
              ))}
            </>
          )}
        </svg>
      </div>

      {/* Barra inspectora inferior (legible en desktop y móvil 360px sin recortes) */}
      {focusSlot && (
        <div className="mx-3.5 mb-3.5 flex flex-wrap items-center justify-between gap-2 border-[1.5px] border-ink bg-[#fcfaf5] px-3 py-2 font-mono text-[11px] shadow-[3px_3px_0_#111111]">
          <span className="bg-ink px-1.5 py-0.5 text-[10px] font-bold uppercase text-gold">
            {focusIdx === count - 1 ? "Actual" : "Captura"} · {focusSlot.label}
          </span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {visibleStores.map((store) => {
              const eff = focusSlot.effective[store];
              return (
                <span key={store} className="inline-flex items-center gap-1.5 font-bold tabular-nums text-ink">
                  <span
                    aria-hidden="true"
                    className="inline-block size-2 border border-ink"
                    style={{
                      backgroundColor: singleLineMode ? "#d19d38" : STORE_META[store].color,
                    }}
                  />
                  {store}:{" "}
                  {eff ? (
                    <>
                      {formatCLP(eff.price)}
                      {eff.isCarried && (
                        <span className="font-normal text-[10px] text-muted">
                          ({eff.originLabel})
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="font-normal text-muted">Sin registro</span>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Pie informativo */}
      <div className="mt-auto border-t border-dashed border-ink bg-paper px-3.5 py-2 font-mono text-[11px] text-muted">
        <span>
          {count <= 1
            ? "Se añadirá un punto nuevo con cada barrido automático"
            : isGeneral && hasCarriedSegments
              ? "Línea punteada = precio vigente desde última captura"
              : isGeneral
                ? `Comparando evolución en ${joinStoreNames(availableStores)}`
                : `Evolución exclusiva de ${effectiveTab} (${count} capturas)`}
        </span>
      </div>
      </div>
    </section>
  );
}
