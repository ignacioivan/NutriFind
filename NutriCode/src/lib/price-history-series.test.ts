import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTimelineWithCarryForward,
  resolveStackedLabelYs,
  type HistoryInputPoint,
} from "./price-history-series.ts";
import type { StoreName } from "./product-matching.ts";

describe("buildTimelineWithCarryForward", () => {
  it("extiende precio vigente (carry-forward) y agrega guía a tienda nueva en fechas desfasadas", () => {
    const stores: StoreName[] = ["Lider", "Jumbo", "Tottus"];
    const map = new Map<StoreName, HistoryInputPoint[]>([
      ["Lider", [{ price: 4490, capturedAt: "2026-11-29T15:00:00Z" }]],
      ["Tottus", [{ price: 4619, capturedAt: "2026-11-29T15:05:00Z" }]],
      ["Jumbo", [{ price: 4930, capturedAt: "2026-12-02T15:00:00Z" }]],
    ]);

    const { timeline, series } = buildTimelineWithCarryForward(stores, map);

    assert.equal(timeline.length, 2);
    assert.equal(timeline[0].key, "2026-11-29");
    assert.equal(timeline[1].key, "2026-12-02");

    // En la primera fecha Jumbo aún no tiene registro
    assert.equal(timeline[0].effective.Lider?.price, 4490);
    assert.equal(timeline[0].effective.Lider?.isCarried, false);
    assert.equal(timeline[0].effective.Jumbo, undefined);
    assert.equal(timeline[0].effective.Tottus?.price, 4619);

    // En la segunda fecha Lider y Tottus arrastran su precio vigente, Jumbo es captura directa
    assert.equal(timeline[1].effective.Lider?.price, 4490);
    assert.equal(timeline[1].effective.Lider?.isCarried, true);
    assert.equal(timeline[1].effective.Lider?.originLabel, timeline[0].label);
    assert.equal(timeline[1].effective.Tottus?.price, 4619);
    assert.equal(timeline[1].effective.Tottus?.isCarried, true);
    assert.equal(timeline[1].effective.Jumbo?.price, 4930);
    assert.equal(timeline[1].effective.Jumbo?.isCarried, false);

    const lider = series.find((s) => s.store === "Lider")!;
    const jumbo = series.find((s) => s.store === "Jumbo")!;
    const tottus = series.find((s) => s.store === "Tottus")!;

    assert.equal(lider.segments.length, 1);
    assert.equal(lider.segments[0].kind, "carried");
    assert.equal(lider.carriedEndPoint?.idx, 1);
    assert.equal(lider.referenceGuide, null);

    assert.equal(tottus.segments.length, 1);
    assert.equal(tottus.segments[0].kind, "carried");

    assert.equal(jumbo.segments.length, 0);
    assert.deepEqual(jumbo.referenceGuide, { toIdx: 1, price: 4930 });
  });

  it("dibuja segmentos reales entre capturas consecutivas y carry-forward solo al final", () => {
    const stores: StoreName[] = ["Lider", "Jumbo"];
    const map = new Map<StoreName, HistoryInputPoint[]>([
      [
        "Lider",
        [
          { price: 4490, capturedAt: "2026-11-29T15:00:00Z" },
          { price: 4290, capturedAt: "2026-12-01T15:00:00Z" },
        ],
      ],
      ["Jumbo", [{ price: 4930, capturedAt: "2026-12-02T15:00:00Z" }]],
    ]);

    const { timeline, series } = buildTimelineWithCarryForward(stores, map);
    assert.equal(timeline.length, 3);

    const lider = series.find((s) => s.store === "Lider")!;
    assert.equal(lider.segments.length, 2);
    assert.deepEqual(lider.segments[0], {
      fromIdx: 0,
      toIdx: 1,
      fromPrice: 4490,
      toPrice: 4290,
      kind: "captured",
    });
    assert.deepEqual(lider.segments[1], {
      fromIdx: 1,
      toIdx: 2,
      fromPrice: 4290,
      toPrice: 4290,
      kind: "carried",
    });
  });
});

describe("resolveStackedLabelYs", () => {
  it("separa etiquetas con precios iguales o cercanos manteniéndolas dentro del rango", () => {
    const map = resolveStackedLabelYs(
      [
        { id: "Lider", y: 78 },
        { id: "Jumbo", y: 80 },
        { id: "Tottus", y: 81 },
      ],
      24,
      16,
      138,
    );

    const ys = [map.get("Lider")!, map.get("Jumbo")!, map.get("Tottus")!].sort((a, b) => a - b);
    assert.ok(ys[0] >= 16);
    assert.ok(ys[2] <= 138);
    assert.ok(ys[1] - ys[0] >= 24);
    assert.ok(ys[2] - ys[1] >= 24);
  });
});
