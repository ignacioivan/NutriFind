export const ACTIVE_STORES = ["Lider", "Jumbo", "Tottus"] as const;
export type StoreName = (typeof ACTIVE_STORES)[number];

export const STORE_SHORT: Record<StoreName, string> = {
  Lider: "L",
  Jumbo: "J",
  Tottus: "T",
};

export type MatchableProduct = {
  id: number;
  name: string;
  brand: string;
  price: number;
  store: string;
  sourceUrl: string;
  size?: string;
  category?: string;
  ean?: string;
  sku?: string;
  updatedAt?: string;
};

export type StoreOffer = {
  store: StoreName;
  productId: number;
  name: string;
  price: number;
  sourceUrl: string;
  category?: string;
  updatedAt?: string;
  isCurrent: boolean;
  isBestPrice: boolean;
  diffFromBest: number;
  matchType: "self" | "barcode" | "brand-name";
};

export type StoreSlot =
  | { store: StoreName; available: true; offer: StoreOffer }
  | { store: StoreName; available: false };

export type StoreComparison = {
  offers: StoreOffer[];
  bestOffers: StoreOffer[];
  unavailableStores: StoreName[];
  slots: StoreSlot[];
  minPrice: number;
  maxPrice: number;
  maxSavings: number;
  savingsPct: number;
  isTie: boolean;
  availableCount: number;
  totalStores: number;
};

const STOP_WORDS = new Set([
  "sin",
  "gluten",
  "libre",
  "free",
  "de",
  "del",
  "la",
  "las",
  "el",
  "los",
  "en",
  "con",
  "para",
  "por",
  "un",
  "una",
  "und",
  "unid",
  "unidades",
  "bolsa",
  "caja",
  "paquete",
  "envase",
  "frasco",
  "pack",
  "fideo",
  "fideos",
  "pasta",
  "pan",
  "vegano",
  "vegana",
  "g",
  "gr",
  "kg",
  "ml",
  "cc",
  "l",
  "n",
]);

function stripAccents(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function normalizeBrandKey(brand: string): string {
  return stripAccents(brand)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function isActiveStore(store: string): store is StoreName {
  return (ACTIVE_STORES as readonly string[]).includes(store);
}

/**
 * Extracts normalized GTIN/EAN/UPC keys (including 11/12-digit barcode bases without check digit,
 * which Lider embeds in its numeric SKU / URL identifier).
 */
export function extractBarcodeKeys(ean?: string, sku?: string): Set<string> {
  const keys = new Set<string>();
  const addDigits = (raw?: string) => {
    if (!raw) return;
    const digits = raw.replace(/\D/g, "").replace(/^0+/, "");
    if (digits.length === 13 || digits.length === 12) {
      keys.add(digits);
      // Store without check digit so a 11/12-digit base SKU from Lider matches Jumbo's full EAN/UPC.
      keys.add(digits.slice(0, -1));
    } else if (digits.length === 11) {
      keys.add(digits);
    }
  };
  addDigits(ean);
  addDigits(sku);
  return keys;
}

type Measure = { unit: "g" | "ml"; amount: number };

export function parseMeasure(text?: string): Measure | null {
  if (!text) return null;
  const m = text.match(/(\d+(?:[.,]\d+)?)\s*(kg|gr|g|ml|cc|l)\b/i);
  if (!m) return null;
  const raw = Number(m[1].replace(",", "."));
  if (!Number.isFinite(raw) || raw <= 0) return null;
  const u = m[2].toLowerCase();
  if (u === "kg") return { unit: "g", amount: raw * 1000 };
  if (u === "g" || u === "gr") return { unit: "g", amount: raw };
  if (u === "l") return { unit: "ml", amount: raw * 1000 };
  return { unit: "ml", amount: raw };
}

function measuresCompatible(a: Measure | null, b: Measure | null): boolean {
  if (!a || !b) return true;
  if (a.unit !== b.unit) return false;
  const max = Math.max(a.amount, b.amount);
  const diffRatio = Math.abs(a.amount - b.amount) / max;
  return diffRatio <= 0.15;
}

function meaningfulTokens(name: string, brandKey: string): Set<string> {
  const brandWords = new Set(brandKey.split(" ").filter(Boolean));
  const cleaned = stripAccents(name)
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:kg|gr|g|ml|cc|l|un\.?|unid\.?)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ");

  const tokens = new Set<string>();
  for (const raw of cleaned.split(" ")) {
    if (!raw || raw.length < 3 || /^\d+$/.test(raw)) continue;
    if (STOP_WORDS.has(raw) || brandWords.has(raw)) continue;
    // Light plural normalization (galletas -> galleta, tortillas -> tortilla)
    const stem = raw.length > 5 && raw.endsWith("s") && !raw.endsWith("is") ? raw.slice(0, -1) : raw;
    tokens.add(stem);
  }
  return tokens;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) {
    if (b.has(t)) inter++;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function matchProductAcrossStores(
  target: MatchableProduct,
  candidates: MatchableProduct[],
): StoreComparison {
  const targetStore: StoreName = isActiveStore(target.store) ? target.store : "Lider";
  const targetBarcodes = extractBarcodeKeys(target.ean, target.sku);
  const targetBrand = normalizeBrandKey(target.brand);
  const targetMeasure = parseMeasure(target.size) ?? parseMeasure(target.name);
  const targetTokens = meaningfulTokens(target.name, targetBrand);

  const bestByStore = new Map<StoreName, { item: MatchableProduct; matchType: "self" | "barcode" | "brand-name"; score: number }>();
  bestByStore.set(targetStore, { item: target, matchType: "self", score: 2 });

  for (const cand of candidates) {
    if (cand.id === target.id) continue;
    if (!isActiveStore(cand.store) || cand.store === targetStore) continue;

    let matchType: "barcode" | "brand-name" | null = null;
    let score = 0;

    // Tier 1: Deterministic barcode match (EAN / UPC / Lider base SKU)
    if (targetBarcodes.size > 0) {
      const candBarcodes = extractBarcodeKeys(cand.ean, cand.sku);
      for (const key of candBarcodes) {
        if (targetBarcodes.has(key)) {
          matchType = "barcode";
          score = 1.5;
          break;
        }
      }
    }

    // Tier 2: Same normalized brand + compatible format + high name token overlap
    if (!matchType && targetBrand && targetBrand !== "sin marca") {
      const candBrand = normalizeBrandKey(cand.brand);
      if (candBrand === targetBrand) {
        const candMeasure = parseMeasure(cand.size) ?? parseMeasure(cand.name);
        if (measuresCompatible(targetMeasure, candMeasure)) {
          const candTokens = meaningfulTokens(cand.name, candBrand);
          const sim = jaccard(targetTokens, candTokens);
          if (sim >= 0.6) {
            matchType = "brand-name";
            score = sim;
          }
        }
      }
    }

    if (!matchType) continue;

    const existing = bestByStore.get(cand.store);
    if (!existing || score > existing.score || (score === existing.score && cand.price < existing.item.price)) {
      bestByStore.set(cand.store, { item: cand, matchType, score });
    }
  }

  const rawOffers = Array.from(bestByStore.entries())
    .map(([store, entry]) => ({
      store,
      productId: entry.item.id,
      name: entry.item.name,
      price: entry.item.price,
      sourceUrl: entry.item.sourceUrl,
      category: entry.item.category,
      updatedAt: entry.item.updatedAt,
      isCurrent: entry.item.id === target.id,
      matchType: entry.matchType,
    }))
    .sort((a, b) => a.price - b.price || ACTIVE_STORES.indexOf(a.store) - ACTIVE_STORES.indexOf(b.store));

  const minPrice = rawOffers[0]?.price ?? target.price;
  const maxPrice = rawOffers[rawOffers.length - 1]?.price ?? target.price;
  const maxSavings = Math.max(0, maxPrice - minPrice);
  const savingsPct = maxPrice > 0 && maxSavings > 0 ? Math.round((maxSavings / maxPrice) * 100) : 0;

  const offers: StoreOffer[] = rawOffers.map((o) => ({
    ...o,
    isBestPrice: o.price === minPrice,
    diffFromBest: Math.max(0, o.price - minPrice),
  }));

  const bestOffers = offers.filter((o) => o.isBestPrice);
  const availableSet = new Set(offers.map((o) => o.store));
  const unavailableStores = ACTIVE_STORES.filter((s) => !availableSet.has(s));

  const slots: StoreSlot[] = [
    ...offers.map((offer): StoreSlot => ({ store: offer.store, available: true, offer })),
    ...unavailableStores.map((store): StoreSlot => ({ store, available: false })),
  ];

  return {
    offers,
    bestOffers,
    unavailableStores,
    slots,
    minPrice,
    maxPrice,
    maxSavings,
    savingsPct,
    isTie: bestOffers.length > 1,
    availableCount: offers.length,
    totalStores: ACTIVE_STORES.length,
  };
}
