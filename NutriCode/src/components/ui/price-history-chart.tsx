import { useMemo, useState } from "react";
import { formatCLP } from "../../lib/format.ts";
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
  { color: string; dash?: string; badgeClass: string }
> = {
  Lider: {
    color: "#1d4ed8",
    badgeClass: "bg-[#dbeafe] text-[#1e3a8a]",
  },
  Jumbo: {
    color: "#15803d",
    badgeClass: "bg-[#dcfce7] text-[#14532d]",
  },
  Tottus: {
    color: "#c2410c",
    dash: "6 3",
    badgeClass: "bg-[#ffedd5] text-[#7c2d12]",
  },
};

function dateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10) || "actual";
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "America/Santiago",
  }).format(d);
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Reciente";
  return new Intl.DateTimeFormat("es-CL", {
    day: "2-digit",
    month: "short",
    timeZone: "America/Santiago",
  })
    .format(d)
    .replace(".", "");
}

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

  // Alinea puntos de todas las tiendas visibles en una sola línea temporal por fecha
  const timeline = useMemo(() => {
    const bucketMap = new Map<
      string,
      { key: string; iso: string; label: string; prices: Partial<Record<StoreName, number>> }
    >();

    for (const store of visibleStores) {
      const pts = activeSeriesByStore.get(store) ?? [];
      for (const pt of pts) {
        const key = dateKey(pt.capturedAt);
        let bucket = bucketMap.get(key);
        if (!bucket) {
          bucket = {
            key,
            iso: pt.capturedAt,
            label: shortDate(pt.capturedAt),
            prices: {},
          };
          bucketMap.set(key, bucket);
        }
        bucket.prices[store] = pt.price;
      }
    }

    const sorted = Array.from(bucketMap.values()).sort((a, b) => a.key.localeCompare(b.key));
    return sorted;
  }, [activeSeriesByStore, visibleStores]);

  const count = timeline.length;
  const focusIdx =
    selectedIdx !== null && selectedIdx >= 0 && selectedIdx < count
      ? selectedIdx
      : Math.max(0, count - 1);

  const lines = useMemo(
    () =>
      visibleStores.map((store) => ({
        store,
        color: STORE_META[store].color,
        dash: STORE_META[store].dash,
        points: timeline
          .map((slot, idx) =>
            slot.prices[store] !== undefined
              ? { idx, price: slot.prices[store]!, label: slot.label }
              : null,
          )
          .filter((p): p is { idx: number; price: number; label: string } => p !== null),
      })),
    [timeline, visibleStores],
  );

  const allValues = useMemo(
    () => lines.flatMap((l) => l.points.map((p) => p.price)),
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
          const last = l.points[l.points.length - 1];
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
        for (const pt of l.points) {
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
          sub: `${joinStoreNames(tiedBest.map((t) => t.store))} · Hoy`,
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
    const pts = singleLine.points;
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

  // Geometría SVG (estética C · Etiqueta)
  const chartLeft = 68;
  const chartRight = 498;
  const chartTop = 22;
  const chartBottom = 136;
  const baselineY = 150;
  const startX = chartLeft + 20;
  const spanX = chartRight - chartLeft - 40;
  const priceSpan = Math.max(1, bounds.top - bounds.bottom);

  const xAt = (idx: number) => {
    if (count <= 1) return 424;
    return Math.round(startX + (idx / (count - 1)) * spanX);
  };

  const yAt = (price: number) => {
    if (count <= 1 && lines.length === 1) return 79;
    const ratio = (bounds.top - price) / priceSpan;
    return Math.round(chartTop + ratio * (chartBottom - chartTop));
  };

  const singleLineMode = !isGeneral;
  const focusSlot = timeline[focusIdx];
  const colWidth = count > 1 ? Math.max(36, Math.round(spanX / (count - 1))) : 80;

  return (
    <section
      className="flex flex-1 flex-col border-2 border-ink bg-white"
      aria-labelledby="price-history-heading"
    >
      {/* Cabecera */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-8 border-ink px-3.5 py-3">
        <div className="flex items-center gap-2">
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
          <h2
            id="price-history-heading"
            className="font-display text-lg font-black uppercase tracking-tight"
          >
            Historial de precios
          </h2>
        </div>

        <span className="border-[1.5px] border-ink bg-paper px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-ink">
          {count} {count === 1 ? "captura" : "capturas"}
        </span>
      </div>

      {/* Mini-pestañas por supermercado (Opción C Híbrida) */}
      <div
        className="flex flex-wrap items-stretch border-b-2 border-ink bg-paper"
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
              "inline-flex min-h-10 min-w-[82px] flex-1 cursor-pointer items-center justify-center gap-1.5 border-r-[1.5px] border-ink px-2.5 py-2 font-mono text-[11px] font-bold uppercase transition-colors",
              effectiveTab === "General"
                ? "bg-ink text-paper"
                : "bg-transparent text-ink hover:bg-[#ebe6db]",
            ].join(" ")}
          >
            <span
              aria-hidden="true"
              className={[
                "inline-flex size-[17px] shrink-0 items-center justify-center border bg-gold font-mono text-[10px] font-bold leading-none text-ink",
                effectiveTab === "General" ? "border-paper" : "border-ink",
              ].join(" ")}
            >
              ★
            </span>
            <span>General</span>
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
                "inline-flex min-h-10 min-w-[78px] flex-1 items-center justify-center gap-1.5 px-2.5 py-2 font-mono text-[11px] font-bold uppercase transition-colors",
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
                  "inline-flex size-[17px] shrink-0 items-center justify-center border font-mono text-[10px] font-bold leading-none",
                  STORE_META[store].badgeClass,
                  isSelected ? "border-paper" : "border-ink",
                ].join(" ")}
              >
                {STORE_SHORT[store]}
              </span>
              <span>{store}</span>
            </button>
          );
        })}
      </div>

      {/* 3 Celdas KPI */}
      <div className="grid grid-cols-3 border-b-2 border-ink">
        <div className="border-r border-ink p-3">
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
            "border-r border-ink p-3",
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

        <div className="bg-[#fcfaf5] p-3">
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

      {/* Gráfico SVG */}
      <div className="flex flex-1 items-center bg-white px-3.5 pt-3.5 pb-2.5">
        <svg
          viewBox="0 0 520 186"
          className="block h-auto w-full overflow-visible"
          role="img"
          aria-label={
            isGeneral
              ? `Historial comparativo de precios en ${joinStoreNames(availableStores)}`
              : `Historial de precios en ${effectiveTab}`
          }
        >
          {/* Guías horizontales */}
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
            y1={79}
            x2={chartRight}
            y2={79}
            stroke={count <= 1 ? "#111111" : "#d8d3c8"}
            strokeWidth={count <= 1 ? "1.3" : "1"}
            strokeDasharray="4 3"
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
            y="83"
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

          {/* Guía vertical en fecha enfocada */}
          {count > 0 && (
            <line
              x1={xAt(focusIdx)}
              y1={chartTop - 6}
              x2={xAt(focusIdx)}
              y2={baselineY}
              stroke="#111111"
              strokeWidth="1"
              strokeDasharray="2 2"
              opacity="0.55"
            />
          )}

          {count <= 1 ? (
            <>
              <text
                x="132"
                y="170"
                textAnchor="middle"
                fontFamily="IBM Plex Mono, monospace"
                fontSize="10"
                fill="#8a8a8a"
              >
                Sin registros previos
              </text>
              <text
                x="286"
                y="170"
                textAnchor="middle"
                fontFamily="IBM Plex Mono, monospace"
                fontSize="10"
                fill="#8a8a8a"
              >
                Inicio seguimiento
              </text>
              <text
                x="424"
                y="170"
                textAnchor="middle"
                fontFamily="IBM Plex Mono, monospace"
                fontSize="10"
                fontWeight="700"
                fill="#111111"
              >
                {timeline[0]?.label ?? "Hoy"}
              </text>

              {lines.map((line) => {
                const pt = line.points[0];
                if (!pt) return null;
                const py = lines.length === 1 ? 79 : yAt(pt.price);
                const strokeCol = singleLineMode ? "#111111" : line.color;
                return (
                  <g key={line.store}>
                    <line
                      x1={chartLeft}
                      y1={py}
                      x2={424}
                      y2={py}
                      stroke={strokeCol}
                      strokeWidth="2"
                      strokeDasharray={line.dash ?? "5 4"}
                      opacity="0.7"
                    />
                    <rect
                      x={417}
                      y={py - 7}
                      width="14"
                      height="14"
                      fill={singleLineMode ? "#d19d38" : line.color}
                      stroke="#111111"
                      strokeWidth="2"
                    />
                    <text
                      x="438"
                      y={py + 4}
                      fontFamily="IBM Plex Mono, monospace"
                      fontSize="10"
                      fontWeight="700"
                      fill="#111111"
                    >
                      {STORE_SHORT[line.store]}: {formatCLP(pt.price)}
                    </text>
                  </g>
                );
              })}
            </>
          ) : (
            <>
              {/* Área bajo curva solo en vista individual */}
              {singleLineMode && lines[0] && lines[0].points.length > 1 && (
                <polygon
                  points={`${lines[0].points
                    .map((p) => `${xAt(p.idx)},${yAt(p.price)}`)
                    .join(" ")} ${xAt(lines[0].points[lines[0].points.length - 1].idx)},${baselineY} ${xAt(lines[0].points[0].idx)},${baselineY}`}
                  fill="#d19d38"
                  fillOpacity="0.16"
                />
              )}

              {/* Polilíneas */}
              {lines.map((line) => {
                if (line.points.length < 2) return null;
                const pts = line.points.map((p) => `${xAt(p.idx)},${yAt(p.price)}`).join(" ");
                return (
                  <polyline
                    key={line.store}
                    fill="none"
                    stroke={singleLineMode ? "#111111" : line.color}
                    strokeWidth={singleLineMode ? "3" : "2.6"}
                    strokeLinejoin="miter"
                    strokeDasharray={!singleLineMode ? line.dash : undefined}
                    points={pts}
                  />
                );
              })}

              {/* Fechas eje X */}
              {timeline.map((slot, idx) => {
                const isFocus = idx === focusIdx;
                return (
                  <text
                    key={slot.key}
                    x={xAt(idx)}
                    y="170"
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

              {/* Nodos */}
              {lines.map((line) => {
                const minPrice = Math.min(...line.points.map((p) => p.price));
                return line.points.map((pt) => {
                  const cx = xAt(pt.idx);
                  const cy = yAt(pt.price);
                  const isFocus = pt.idx === focusIdx;
                  const isMin = pt.price === minPrice;
                  const isLatest = pt.idx === count - 1;
                  const size = isFocus ? 12 : isMin && singleLineMode ? 11 : 9;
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
                      stroke={singleLineMode ? "#111111" : line.color}
                      strokeWidth="2"
                    />
                  );
                });
              })}

              {/* Zonas interactivas por fecha (mouse, touch y teclado) */}
              {timeline.map((slot, idx) => (
                <rect
                  key={`hit-${slot.key}`}
                  x={xAt(idx) - colWidth / 2}
                  y={chartTop - 10}
                  width={colWidth}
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

      {/* Barra inspectora inferior (legible en desktop y móvil 375px sin recortes) */}
      {focusSlot && (
        <div className="mx-3.5 mb-3.5 flex flex-wrap items-center justify-between gap-2 border-[1.5px] border-ink bg-[#fcfaf5] px-3 py-2 font-mono text-[11px] shadow-[3px_3px_0_#111111]">
          <span className="bg-ink px-1.5 py-0.5 text-[10px] font-bold uppercase text-gold">
            {focusIdx === count - 1 ? "Actual" : "Captura"} · {focusSlot.label}
          </span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {visibleStores.map((store) => {
              const price = focusSlot.prices[store];
              return (
                <span key={store} className="inline-flex items-center gap-1.5 font-bold tabular-nums text-ink">
                  <span
                    aria-hidden="true"
                    className="inline-block size-2 border border-ink"
                    style={{
                      backgroundColor: singleLineMode ? "#d19d38" : STORE_META[store].color,
                    }}
                  />
                  {store}: {price !== undefined ? formatCLP(price) : "Sin dato"}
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
            : isGeneral
              ? `Comparando evolución en ${joinStoreNames(availableStores)}`
              : `Evolución exclusiva de ${effectiveTab} (${count} capturas)`}
        </span>
      </div>
    </section>
  );
}
