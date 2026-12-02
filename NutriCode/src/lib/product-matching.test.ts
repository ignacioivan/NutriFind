import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  extractBarcodeKeys,
  matchProductAcrossStores,
  normalizeBrandKey,
  parseMeasure,
  type MatchableProduct,
} from "./product-matching.ts";

describe("product-matching", () => {
  it("normalizes brand casing and punctuation consistently", () => {
    assert.equal(normalizeBrandKey("NO+GLUTEN"), "no gluten");
    assert.equal(normalizeBrandKey("No + Gluten"), "no gluten");
    assert.equal(normalizeBrandKey("No+Gluten"), "no gluten");
    assert.equal(normalizeBrandKey("BARILLA"), "barilla");
    assert.equal(normalizeBrandKey("Barilla"), "barilla");
  });

  it("extracts matching barcode keys between Jumbo UPC-12 and Lider base SKU", () => {
    const jumboKeys = extractBarcodeKeys("614405791052");
    const liderKeys = extractBarcodeKeys(undefined, "00061440579105");
    assert.ok(jumboKeys.has("61440579105"));
    assert.ok(liderKeys.has("61440579105"));
  });

  it("parses weights and volumes into normalized base units", () => {
    assert.deepEqual(parseMeasure("400 gr"), { unit: "g", amount: 400 });
    assert.deepEqual(parseMeasure("1 kg"), { unit: "g", amount: 1000 });
    assert.deepEqual(parseMeasure("1,5 L"), { unit: "ml", amount: 1500 });
    assert.equal(parseMeasure("1 un"), null);
  });

  it("matches exact EAN across stores even when brand label differs (No+Gluten vs Nutrisa)", () => {
    const jumbo: MatchableProduct = {
      id: 220,
      name: "Premezcla Tres Harinas Sin Gluten 700 g",
      brand: "No+Gluten",
      price: 4890,
      store: "Jumbo",
      sourceUrl: "https://www.jumbo.cl/premezcla/p",
      size: "700 g",
      ean: "7803500110667",
    };
    const lider: MatchableProduct = {
      id: 252,
      name: "Mezcla de 3 harinas sin gluten Bolsa",
      brand: "Nutrisa",
      price: 4690,
      store: "Lider",
      sourceUrl: "https://www.lider.cl/ip/mezcla/00780350011066",
      ean: "7803500110667",
    };

    const cmp = matchProductAcrossStores(jumbo, [jumbo, lider]);
    assert.equal(cmp.availableCount, 2);
    assert.equal(cmp.isTie, false);
    assert.equal(cmp.bestOffers[0].store, "Lider");
    assert.equal(cmp.minPrice, 4690);
    assert.equal(cmp.maxSavings, 200);
    assert.deepEqual(cmp.unavailableStores, ["Tottus"]);
  });

  it("detects a best-price tie across two stores (Dilici Pizzeta Duo $4.990)", () => {
    const jumbo: MatchableProduct = {
      id: 216,
      name: "Pizzeta Duo Sin Gluten 280 g",
      brand: "Dilici",
      price: 4990,
      store: "Jumbo",
      sourceUrl: "https://www.jumbo.cl/pizzeta/p",
      size: "280 g",
      ean: "661596797660",
    };
    const lider: MatchableProduct = {
      id: 271,
      name: "Pre Pizzeta Dúo Sin Glúten 1 Un 280 g",
      brand: "Dilici",
      price: 4990,
      store: "Lider",
      sourceUrl: "https://www.lider.cl/ip/pizzeta/00066159679766",
      size: "280 g",
      sku: "00066159679766",
    };

    const cmp = matchProductAcrossStores(jumbo, [jumbo, lider]);
    assert.equal(cmp.availableCount, 2);
    assert.equal(cmp.isTie, true);
    assert.equal(cmp.bestOffers.length, 2);
    assert.equal(cmp.maxSavings, 0);
    assert.deepEqual(cmp.unavailableStores, ["Tottus"]);
  });

  it("matches Tottus products without EAN via normalized brand, name tokens, and compatible size", () => {
    const lider: MatchableProduct = {
      id: 251,
      name: "Fideo Pasta Sin Gluten Penne Rigate Caja 400 g",
      brand: "Barilla",
      price: 4490,
      store: "Lider",
      sourceUrl: "https://www.lider.cl/ip/barilla-penne/1",
      size: "400 g",
      ean: "8076809545457",
    };
    const tottus: MatchableProduct = {
      id: 292,
      name: "Pasta Penne Rigate Sin Gluten",
      brand: "BARILLA",
      price: 4590,
      store: "Tottus",
      sourceUrl: "https://www.tottus.cl/tottus-cl/articulo/barilla-penne",
      size: "400 gr",
    };
    const wrongShape: MatchableProduct = {
      id: 255,
      name: "Fideo Pasta Sin Gluten Spaghetti N°5 Caja 400 g",
      brand: "Barilla",
      price: 4790,
      store: "Tottus",
      sourceUrl: "https://www.tottus.cl/tottus-cl/articulo/barilla-spaghetti",
      size: "400 g",
    };

    const cmp = matchProductAcrossStores(lider, [lider, tottus, wrongShape]);
    assert.equal(cmp.availableCount, 2);
    assert.equal(cmp.offers[0].store, "Lider");
    assert.equal(cmp.offers[1].store, "Tottus");
    assert.equal(cmp.offers[1].productId, 292);
    assert.equal(cmp.maxSavings, 100);
  });

  it("rejects false positives from same brand with different product or incompatible weight", () => {
    const jumbo: MatchableProduct = {
      id: 215,
      name: "Queque Upfree de Limón 280 g",
      brand: "Upfree",
      price: 5790,
      store: "Jumbo",
      sourceUrl: "https://www.jumbo.cl/queque/p",
      size: "280 g",
      ean: "7804656200097",
    };
    const lider: MatchableProduct = {
      id: 249,
      name: "Galletas Limón Sin Glúten 1 Un 150 g",
      brand: "Upfree",
      price: 3890,
      store: "Lider",
      sourceUrl: "https://www.lider.cl/ip/galletas/1",
      size: "150 g",
      ean: "7804656200110",
    };

    const cmp = matchProductAcrossStores(jumbo, [jumbo, lider]);
    assert.equal(cmp.availableCount, 1);
    assert.equal(cmp.isTie, false);
    assert.deepEqual(cmp.unavailableStores, ["Lider", "Tottus"]);
  });
});
