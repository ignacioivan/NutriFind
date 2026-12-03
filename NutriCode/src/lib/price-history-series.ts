import type { StoreName } from "./product-matching.ts";

export interface HistoryInputPoint {
  price: number;
  capturedAt: string;
}

export interface EffectiveStorePrice {
  price: number;
  isCarried: boolean;
  originLabel: string;
}

export interface TimelineSlot {
  key: string;
  iso: string;
  label: string;
  captured: Partial<Record<StoreName, number>>;
  effective: Partial<Record<StoreName, EffectiveStorePrice>>;
}

export interface ChartPoint {
  idx: number;
  price: number;
  label: string;
}

export interface CarriedEndpoint extends ChartPoint {
  originLabel: string;
}

export interface ChartSegment {
  fromIdx: number;
  toIdx: number;
  fromPrice: number;
  toPrice: number;
  kind: "captured" | "carried";
}

export interface StoreChartSeries {
  store: StoreName;
  capturedPoints: ChartPoint[];
  carriedEndPoint: CarriedEndpoint | null;
  segments: ChartSegment[];
  referenceGuide: { toIdx: number; price: number } | null;
}

export function dateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10) || "actual";
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "America/Santiago",
  }).format(d);
}

export function shortDate(iso: string): string {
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

export function buildTimelineWithCarryForward(
  visibleStores: readonly StoreName[],
  seriesByStore: ReadonlyMap<StoreName, readonly HistoryInputPoint[]>,
): { timeline: TimelineSlot[]; series: StoreChartSeries[] } {
  const bucketMap = new Map<
    string,
    { key: string; iso: string; label: string; captured: Partial<Record<StoreName, number>> }
  >();

  for (const store of visibleStores) {
    const pts = seriesByStore.get(store) ?? [];
    for (const pt of pts) {
      const key = dateKey(pt.capturedAt);
      let bucket = bucketMap.get(key);
      if (!bucket) {
        bucket = {
          key,
          iso: pt.capturedAt,
          label: shortDate(pt.capturedAt),
          captured: {},
        };
        bucketMap.set(key, bucket);
      }
      bucket.captured[store] = pt.price;
    }
  }

  const sortedBuckets = Array.from(bucketMap.values()).sort((a, b) => a.key.localeCompare(b.key));
  const lastKnown = new Map<StoreName, { price: number; originLabel: string }>();

  const timeline: TimelineSlot[] = sortedBuckets.map((bucket) => {
    const effective: Partial<Record<StoreName, EffectiveStorePrice>> = {};
    for (const store of visibleStores) {
      const direct = bucket.captured[store];
      if (direct !== undefined) {
        lastKnown.set(store, { price: direct, originLabel: bucket.label });
        effective[store] = {
          price: direct,
          isCarried: false,
          originLabel: bucket.label,
        };
      } else {
        const prev = lastKnown.get(store);
        if (prev) {
          effective[store] = {
            price: prev.price,
            isCarried: true,
            originLabel: prev.originLabel,
          };
        }
      }
    }
    return {
      key: bucket.key,
      iso: bucket.iso,
      label: bucket.label,
      captured: bucket.captured,
      effective,
    };
  });

  const lastSlotIdx = timeline.length - 1;
  const series: StoreChartSeries[] = visibleStores.map((store) => {
    const capturedPoints: ChartPoint[] = [];
    for (let idx = 0; idx < timeline.length; idx++) {
      const price = timeline[idx].captured[store];
      if (price !== undefined) {
        capturedPoints.push({ idx, price, label: timeline[idx].label });
      }
    }

    const segments: ChartSegment[] = [];
    for (let i = 0; i < capturedPoints.length - 1; i++) {
      const a = capturedPoints[i];
      const b = capturedPoints[i + 1];
      segments.push({
        fromIdx: a.idx,
        toIdx: b.idx,
        fromPrice: a.price,
        toPrice: b.price,
        kind: "captured",
      });
    }

    let carriedEndPoint: CarriedEndpoint | null = null;
    const lastCaptured = capturedPoints[capturedPoints.length - 1];
    if (lastCaptured && lastSlotIdx > lastCaptured.idx) {
      segments.push({
        fromIdx: lastCaptured.idx,
        toIdx: lastSlotIdx,
        fromPrice: lastCaptured.price,
        toPrice: lastCaptured.price,
        kind: "carried",
      });
      carriedEndPoint = {
        idx: lastSlotIdx,
        price: lastCaptured.price,
        label: timeline[lastSlotIdx].label,
        originLabel: lastCaptured.label,
      };
    }

    const referenceGuide =
      timeline.length >= 2 &&
      capturedPoints.length === 1 &&
      segments.length === 0 &&
      lastCaptured
        ? { toIdx: lastCaptured.idx, price: lastCaptured.price }
        : null;

    return {
      store,
      capturedPoints,
      carriedEndPoint,
      segments,
      referenceGuide,
    };
  });

  return { timeline, series };
}

export function resolveStackedLabelYs(
  items: ReadonlyArray<{ id: string; y: number }>,
  minGap: number,
  minY: number,
  maxY: number,
): Map<string, number> {
  const result = new Map<string, number>();
  if (items.length === 0) return result;

  const sorted = items
    .map((item) => ({
      id: item.id,
      y: Math.min(maxY, Math.max(minY, item.y)),
    }))
    .sort((a, b) => a.y - b.y);

  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].y - sorted[i - 1].y < minGap) {
      sorted[i].y = sorted[i - 1].y + minGap;
    }
  }

  const last = sorted[sorted.length - 1];
  if (last.y > maxY) {
    const overflow = last.y - maxY;
    last.y = maxY;
    for (let i = sorted.length - 2; i >= 0; i--) {
      sorted[i].y = Math.max(minY, Math.min(sorted[i].y, sorted[i + 1].y - minGap));
    }
    if (sorted[0].y < minY) {
      sorted[0].y = minY;
      for (let i = 1; i < sorted.length; i++) {
        sorted[i].y = Math.min(maxY, Math.max(sorted[i].y, sorted[i - 1].y + minGap));
      }
    }
    void overflow;
  }

  for (const item of sorted) {
    result.set(item.id, Math.round(item.y));
  }
  return result;
}
