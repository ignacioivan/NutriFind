import { SUPABASE_URL, SUPABASE_ANON_KEY } from "astro:env/server";
import {
  type Filters,
  normalizeBrandSlug,
  PAGE_SIZE,
  postgrestFilter,
  wordPattern,
} from "./search.ts";
import { extractSize } from "./format.ts";
import {
  ACTIVE_STORES,
  matchProductAcrossStores,
  type StoreComparison,
  type StoreName,
  type StoreOffer,
} from "./product-matching.ts";

export { ACTIVE_STORES, type StoreComparison, type StoreName, type StoreOffer };

// Only place that knows the table.
const TABLE = "productos_integrales";
const TIMEOUT_MS = 8000;

const STORE_DOMAINS: Array<[string, StoreName]> = [
  ["jumbo.cl", "Jumbo"],
  ["tottus.cl", "Tottus"],
  ["lider.cl", "Lider"],
];

function resolveStore(store: string | null | undefined, sourceUrl: string | null): string {
  const clean = store?.trim();
  if (clean) return clean;
  if (sourceUrl) {
    try {
      const host = new URL(sourceUrl).hostname.toLowerCase();
      const match = STORE_DOMAINS.find(([domain]) => host === domain || host.endsWith(`.${domain}`));
      if (match) return match[1];
    } catch {
      // Ignore malformed source URLs and fall back below.
    }
  }
  return "Lider";
}

function resolveImages(imagenes: string[] | null | undefined, legacyUrl: string | null | undefined): string[] {
  if (Array.isArray(imagenes)) {
    const valid = imagenes.filter((u): u is string => typeof u === "string" && u.trim().length > 0);
    if (valid.length > 0) return valid;
  }
  return legacyUrl ? [legacyUrl] : [];
}

function formatCategory(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const segments = raw
    .split(">")
    .map((s) => s.trim())
    .filter(Boolean);
  const leaf = segments[segments.length - 1];
  if (!leaf) return undefined;
  return leaf.charAt(0).toUpperCase() + leaf.slice(1);
}

export type Product = {
  id: number;
  name: string;
  brand: string;
  price: number;
  store: string;
  images: string[];
  sourceUrl: string;
  size?: string;
  category?: string;
  ean?: string;
  sku?: string;
  updatedAt: string;
};

export type PriceHistoryPoint = {
  id: number;
  productId: number;
  store: string;
  price: number;
  capturedAt: string;
};

type PriceHistoryRow = {
  id_historial: number;
  product_id: number;
  tienda: string | null;
  precio_registrado: number;
  disponible: boolean;
  fecha_captura: string;
};

type Row = {
  id: number;
  nombre: string;
  precio: number | string;
  supermercado?: string | null;
  imagenes?: string[] | null;
  imagen_url?: string | null;
  marca: string | null;
  categoria?: string | null;
  formato?: string | null;
  ean?: string | null;
  sku?: string | null;
  url_origen: string | null;
  scraped_at?: string | null;
  created_at: string;
};

export class DataError extends Error {}

function toProduct(r: Row): Product {
  return {
    id: r.id,
    name: r.nombre,
    brand: r.marca?.replaceAll("_", " ").trim() || "Sin marca",
    price: Math.round(Number(r.precio)),
    store: resolveStore(r.supermercado, r.url_origen),
    images: resolveImages(r.imagenes, r.imagen_url),
    sourceUrl: r.url_origen ?? "",
    size: r.formato?.trim() || extractSize(r.nombre),
    category: formatCategory(r.categoria),
    ean: r.ean?.trim() || undefined,
    sku: r.sku?.trim() || undefined,
    updatedAt: r.scraped_at || r.created_at,
  };
}

async function query(params: URLSearchParams, range?: [number, number]) {
  if (!params.has("sin_gluten")) {
    params.set("sin_gluten", "is.true");
  }
  const headers: Record<string, string> = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
  };
  if (range) {
    headers.Range = `${range[0]}-${range[1]}`;
    headers.Prefer = "count=exact";
  }
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/${TABLE}?${params}`, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new DataError(`No connection to Supabase: ${(e as Error).message}`);
  }
  // 416: page out of range with count=exact; not a data error.
  if (!res.ok && res.status !== 416) {
    throw new DataError(`Supabase responded ${res.status}`);
  }
  let rows: Row[] = [];
  if (res.status !== 416) {
    try {
      rows = await res.json();
    } catch (e) {
      throw new DataError(`Invalid Supabase response: ${(e as Error).message}`);
    }
  }
  const total = Number(res.headers.get("content-range")?.split("/")[1] ?? rows.length);
  return { items: rows.map(toProduct), total: Number.isFinite(total) ? total : rows.length };
}

export type BrandOption = {
  slug: string;
  label: string;
  count: number;
  rawValues: string[];
};

function formatBrandLabel(variants: Map<string, number>): string {
  const entries = Array.from(variants.entries()).sort((a, b) => b[1] - a[1]);
  const mixed = entries.find(([v]) => {
    const clean = v.replaceAll("_", " ").trim();
    return clean !== clean.toUpperCase() && clean !== clean.toLowerCase();
  });
  if (mixed) return mixed[0].replaceAll("_", " ").trim();

  const fallback = entries[0]?.[0].replaceAll("_", " ").trim() ?? "";
  if (fallback && fallback === fallback.toUpperCase()) {
    return fallback.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
  }
  return fallback;
}

function quotePostgrestValue(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

export async function getAvailableBrands(): Promise<BrandOption[]> {
  const params = new URLSearchParams({
    select: "marca",
    sin_gluten: "is.true",
    limit: "1000",
  });
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/rest/v1/${TABLE}?${params}`, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw new DataError(`No connection to Supabase: ${(e as Error).message}`);
  }
  if (!res.ok) {
    throw new DataError(`Supabase responded ${res.status}`);
  }
  const rows = (await res.json()) as Array<{ marca: string | null }>;
  const grouped = new Map<string, { count: number; variants: Map<string, number> }>();

  for (const row of rows) {
    const raw = row.marca?.trim();
    if (!raw) continue;
    const slug = normalizeBrandSlug(raw);
    if (!slug) continue;
    const entry = grouped.get(slug) ?? { count: 0, variants: new Map<string, number>() };
    entry.count += 1;
    entry.variants.set(raw, (entry.variants.get(raw) ?? 0) + 1);
    grouped.set(slug, entry);
  }

  return Array.from(grouped.entries())
    .map(([slug, entry]) => ({
      slug,
      label: formatBrandLabel(entry.variants),
      count: entry.count,
      rawValues: Array.from(entry.variants.keys()),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "es"));
}

export async function searchProducts(
  f: Filters,
  preloadedBrands?: BrandOption[],
): Promise<{ items: Product[]; total: number }> {
  const order = f.sort === "precio_desc" ? "precio.desc,id.asc" : "precio.asc,id.asc";
  const params = new URLSearchParams({ select: "*", order });
  const filter = postgrestFilter(f.q);
  if (filter) params.set("and", filter);
  if (f.brand) {
    const brands = preloadedBrands ?? (await getAvailableBrands());
    const matched = brands.find((b) => b.slug === f.brand);
    if (!matched || matched.rawValues.length === 0) {
      return { items: [], total: 0 };
    }
    params.set("marca", `in.(${matched.rawValues.map(quotePostgrestValue).join(",")})`);
  }
  if (f.minPrice !== undefined) params.append("precio", `gte.${f.minPrice}`);
  if (f.maxPrice !== undefined) params.append("precio", `lte.${f.maxPrice}`);
  const from = (f.page - 1) * PAGE_SIZE;
  return query(params, [from, from + PAGE_SIZE - 1]);
}

export async function getProduct(id: number): Promise<Product | null> {
  const { items } = await query(new URLSearchParams({ select: "*", id: `eq.${id}` }));
  return items[0] ?? null;
}

export async function getProductsByIds(ids: number[]): Promise<Product[]> {
  const cleanIds = Array.from(new Set(ids.filter((n) => Number.isSafeInteger(n) && n > 0))).slice(0, 100);
  if (cleanIds.length === 0) return [];
  const params = new URLSearchParams({
    select: "*",
    id: `in.(${cleanIds.join(",")})`,
  });
  const { items } = await query(params);
  const byId = new Map(items.map((p) => [p.id, p]));
  return cleanIds.map((id) => byId.get(id)).filter((p): p is Product => Boolean(p));
}

export async function featuredProducts(n = 8): Promise<Product[]> {
  const params = new URLSearchParams({ select: "*", order: "created_at.desc,id.desc", limit: String(n) });
  return (await query(params)).items;
}

const IGNORED_WORDS = new Set(["sin", "gluten", "pack", "con"]);

export async function similarProducts(p: Product, n = 4): Promise<Product[]> {
  const keyword = p.name
    .toLowerCase()
    .split(/\s+/)
    .find((w) => w.length >= 4 && !IGNORED_WORDS.has(w));
  const pattern = keyword ? wordPattern(keyword) : null;
  let similar: Product[] = [];
  if (pattern) {
    const params = new URLSearchParams({
      select: "*",
      nombre: `ilike.%${pattern}%`,
      id: `neq.${p.id}`,
      limit: String(n),
    });
    similar = (await query(params)).items;
  }
  if (similar.length < n) {
    const seen = new Set([p.id, ...similar.map((s) => s.id)]);
    const filler = (await featuredProducts(n + seen.size)).filter((d) => !seen.has(d.id));
    similar = similar.concat(filler.slice(0, n - similar.length));
  }
  return similar;
}

export async function getStoreComparison(product: Product): Promise<StoreComparison> {
  try {
    const params = new URLSearchParams({
      select: "id,nombre,marca,categoria,precio,url_origen,formato,ean,sku,scraped_at,created_at",
      disponible: "not.is.false",
      limit: "500",
    });
    const { items } = await query(params);
    return matchProductAcrossStores(product, items);
  } catch {
    return matchProductAcrossStores(product, [product]);
  }
}

export type StorePriceHistory = Partial<Record<StoreName, PriceHistoryPoint[]>>;

const HISTORY_TABLE = "historial_precios";

function fallbackHistoryPoint(offer: StoreOffer): PriceHistoryPoint {
  return {
    id: 0,
    productId: offer.productId,
    store: offer.store,
    price: offer.price,
    capturedAt: offer.updatedAt ?? new Date().toISOString(),
  };
}

export async function getMultiStorePriceHistory(
  comparison: StoreComparison,
): Promise<StorePriceHistory> {
  const result: StorePriceHistory = {};
  if (comparison.offers.length === 0) return result;

  for (const offer of comparison.offers) {
    result[offer.store] = [fallbackHistoryPoint(offer)];
  }

  const ids = Array.from(
    new Set(comparison.offers.map((o) => o.productId).filter((n) => Number.isSafeInteger(n) && n > 0)),
  );
  if (ids.length === 0) return result;

  const storeByProductId = new Map<number, StoreOffer>(
    comparison.offers.map((o) => [o.productId, o]),
  );

  const params = new URLSearchParams({
    select: "id_historial,product_id,tienda,precio_registrado,disponible,fecha_captura",
    product_id: `in.(${ids.join(",")})`,
    order: "fecha_captura.asc,id_historial.asc",
    limit: "120",
  });

  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${HISTORY_TABLE}?${params}`, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!res.ok) return result;

    const rows = (await res.json()) as PriceHistoryRow[];
    if (!Array.isArray(rows) || rows.length === 0) return result;

    const grouped = new Map<StoreName, PriceHistoryPoint[]>();
    for (const r of rows) {
      const offer = storeByProductId.get(Number(r.product_id));
      if (!offer) continue;
      const list = grouped.get(offer.store) ?? [];
      list.push({
        id: r.id_historial,
        productId: Number(r.product_id),
        store: offer.store,
        price: Math.round(Number(r.precio_registrado)),
        capturedAt: r.fecha_captura,
      });
      grouped.set(offer.store, list);
    }

    for (const offer of comparison.offers) {
      const points = grouped.get(offer.store);
      if (points && points.length > 0) {
        result[offer.store] = points;
      }
    }

    return result;
  } catch {
    return result;
  }
}

export async function getProductPriceHistory(product: Product): Promise<PriceHistoryPoint[]> {
  const fallbackPoint: PriceHistoryPoint = {
    id: 0,
    productId: product.id,
    store: product.store,
    price: product.price,
    capturedAt: product.updatedAt,
  };

  const params = new URLSearchParams({
    select: "id_historial,product_id,tienda,precio_registrado,disponible,fecha_captura",
    product_id: `eq.${product.id}`,
    order: "fecha_captura.asc,id_historial.asc",
    limit: "30",
  });

  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${HISTORY_TABLE}?${params}`, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!res.ok) return [fallbackPoint];

    const rows = (await res.json()) as PriceHistoryRow[];
    if (!Array.isArray(rows) || rows.length === 0) return [fallbackPoint];

    return rows.map((r) => ({
      id: r.id_historial,
      productId: Number(r.product_id),
      store: r.tienda || product.store,
      price: Number(r.precio_registrado),
      capturedAt: r.fecha_captura,
    }));
  } catch {
    return [fallbackPoint];
  }
}
