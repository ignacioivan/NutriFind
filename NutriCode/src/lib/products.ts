import { SUPABASE_URL, SUPABASE_ANON_KEY } from "astro:env/server";
import { type Filters, PAGE_SIZE, postgrestFilter, wordPattern } from "./search.ts";
import { extractSize } from "./format.ts";

// Only place that knows the table.
const TABLE = "productos_integrales";
const TIMEOUT_MS = 8000;

export const UPCOMING_STORES = ["Tottus", "Jumbo"] as const;

const STORE_DOMAINS: Array<[string, string]> = [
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

export type Product = {
  id: number;
  name: string;
  brand: string;
  price: number;
  store: string;
  images: string[];
  sourceUrl: string;
  size?: string;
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
  formato?: string | null;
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

export async function searchProducts(f: Filters): Promise<{ items: Product[]; total: number }> {
  const params = new URLSearchParams({ select: "*", order: "precio.asc,id.asc" });
  const filter = postgrestFilter(f.q);
  if (filter) params.set("and", filter);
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

const HISTORY_TABLE = "historial_precios";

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
