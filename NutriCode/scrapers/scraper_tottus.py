import json
import os
import re
import shutil
import sys
import time
import unicodedata
from datetime import datetime, timezone

from dotenv import load_dotenv
from playwright.sync_api import sync_playwright
from supabase import create_client, Client

load_dotenv()

TABLA = "productos_integrales"
ON_CONFLICT = "url_origen"

MAX_PAGINAS = 1
PAUSA = 2
TRAER_DETALLE = False         # entra a la ficha de cada producto (categoría y disponibilidad)
LIMITE_PRUEBA = None          # prueba primero con 3; luego pon None para procesar todos

# True = sube solo productos cuyo nombre dice sin gluten / libre de gluten,
# o de marcas especializadas (ver MARCAS_SIN_GLUTEN). Descarta jamón, pan rallado, etc.
SOLO_SIN_GLUTEN = True
MARCAS_SIN_GLUTEN = {"no+gluten", "noglut", "schar"}
EXCLUIR_CATEGORIAS = set()   # ej: {"J0102020201"} para excluir cervezas

URLS_LISTADO = [
    "https://www.tottus.cl/tottus-cl/buscar?Ntt=sin+gluten",
    "https://www.tottus.cl/tottus-cl/buscar?Ntt=libre+de+gluten",
    "https://www.tottus.cl/tottus-cl/buscar?Ntt=pasta+sin+gluten",
    "https://www.tottus.cl/tottus-cl/buscar?Ntt=pan+sin+gluten",
    "https://www.tottus.cl/tottus-cl/buscar?Ntt=galletas+sin+gluten",
    "https://www.tottus.cl/tottus-cl/buscar?Ntt=harina+sin+gluten",
    "https://www.tottus.cl/tottus-cl/buscar?Ntt=schar",
]
_pagina = None
BLOQUEOS = ("robot or human", "just a moment", "access denied", "attention required")


def get_supabase() -> Client:
    url = os.getenv("SUPABASE_URL")
    key = os.getenv("SUPABASE_KEY")
    if not url or not key:
        raise RuntimeError(
            "Faltan SUPABASE_URL o SUPABASE_KEY en NutriCode/scrapers/.env"
        )
    return create_client(url, key)


# ---------- UTILIDADES ----------
def sin_acentos(texto):
    return "".join(
        c for c in unicodedata.normalize("NFD", str(texto).lower())
        if unicodedata.category(c) != "Mn"
    )


def a_entero(valor):
    if isinstance(valor, list):
        valor = valor[0] if valor else None
    if valor in (None, ""):
        return None
    if isinstance(valor, (int, float)):
        return int(valor)
    digitos = re.sub(r"\D", "", str(valor).split(",")[0])   # "1.690" -> 1690
    return int(digitos) if digitos else None


def texto_limpio(valor):
    if not valor:
        return None
    t = re.sub(r"<[^>]+>", " ", str(valor))
    t = re.sub(r"\s+", " ", t).strip()
    return t or None


def nombre_dice_sin_gluten(nombre):
    t = sin_acentos(nombre)
    return bool(re.search(r"\b(sin|libre de)\s+gluten\b|gluten[\s-]*free|\bno\s*\+?\s*gluten\b", t))


# ---------- NAVEGADOR ----------
def abrir(url, espera=3000):
    resp = _pagina.goto(url, wait_until="domcontentloaded")
    _pagina.wait_for_timeout(espera)
    titulo = _pagina.title()
    print(f"   HTTP {resp.status if resp else '?'} | {titulo} | {url}")
    if any(b in titulo.lower() for b in BLOQUEOS):
        print("   Verificación anti-bot. Detengo aquí.")
        return False
    return True


def leer_next_data(url):
    if not abrir(url):
        return None
    try:
        texto = _pagina.locator("script#__NEXT_DATA__").inner_text(timeout=8000)
        return json.loads(texto)
    except Exception as e:
        print(f"   No se pudo leer __NEXT_DATA__: {e}")
        return None


# ---------- LISTADO ----------
def elegir_precios(prices):
    actual, normal = None, None
    for p in prices or []:
        valor = a_entero(p.get("price"))
        if not valor:
            continue
        if p.get("crossed"):
            normal = normal or valor
        elif p.get("type") == "internetPrice":
            actual = valor
        elif actual is None:
            actual = valor
    return actual, normal


def parsear_item(it, ahora):
    nombre = str(it.get("displayName") or "").strip()
    url = it.get("url")
    precio, normal = elegir_precios(it.get("prices"))
    if not nombre or not url or not precio:
        return None
    if it.get("merchantCategoryId") in EXCLUIR_CATEGORIAS:
        return None

    marca = str(it.get("brand") or "Sin marca").strip()
    explicito = nombre_dice_sin_gluten(nombre)
    marca_especial = sin_acentos(marca) in MARCAS_SIN_GLUTEN

    if SOLO_SIN_GLUTEN and not (explicito or marca_especial):
        return None

    if not normal or normal < precio:
        normal = precio

    formato = (it.get("measurements") or {}).get("format")
    imagenes = [u for u in (it.get("mediaUrls") or []) if isinstance(u, str)]

    return {
        "nombre": nombre,
        "marca": marca,
        "categoria": None,
        "precio": precio,
        "precio_normal": normal,
        "moneda": "CLP",
        "descripcion": None,
        "url_origen": url.strip(),
        "disponible": True,
        "imagenes": imagenes,
        "formato": str(formato).lower() if formato else None,
        "sin_gluten": True if (explicito or marca_especial) else None,
        "sku": str(it.get("skuId") or it.get("productId") or "") or None,
        "ean": None,
        "info_nutricional": None,
        "scraped_at": ahora,
    }


def extraer_tottus(url_base):
    print(f"\nExtrayendo listado: {url_base}")
    ahora = datetime.now(timezone.utc).isoformat()
    todos, vistos = [], set()

    for pagina in range(1, MAX_PAGINAS + 1):
        sep = "&" if "?" in url_base else "?"
        url = url_base if pagina == 1 else f"{url_base}{sep}page={pagina}"   # parámetro sin verificar
        datos = leer_next_data(url)
        if datos is None:
            break

        try:
            resultados = datos["props"]["pageProps"]["results"]
        except (KeyError, TypeError):
            print("   La estructura cambió: no encontré props.pageProps.results")
            break

        nuevos = 0
        for it in resultados:
            p = parsear_item(it, ahora)
            if p and p["url_origen"] not in vistos:
                vistos.add(p["url_origen"])
                todos.append(p)
                nuevos += 1

        print(f"Página {pagina}: {len(resultados)} en el JSON, {nuevos} pasan el filtro")
        if len(resultados) == 0:
            break
        time.sleep(PAUSA)

    return todos


# ---------- DETALLE ----------
def extraer_detalle(url):
    if not abrir(url, espera=2000):
        return None   # None = bloqueo: se detiene el enriquecimiento

    textos = _pagina.eval_on_selector_all(
        'script[type="application/ld+json"]', "els => els.map(e => e.textContent)"
    )
    bloques = []
    for t in textos:
        try:
            data = json.loads(t)
        except (TypeError, json.JSONDecodeError):
            continue
        bloques += data if isinstance(data, list) else [data]

    producto = next((b for b in bloques if isinstance(b, dict) and b.get("@type") == "Product"), None)
    migas = next((b for b in bloques if isinstance(b, dict) and b.get("@type") == "BreadcrumbList"), None)

    resultado = {}

    # categoría desde el breadcrumb
    if migas:
        nombres = []
        for el in migas.get("itemListElement", []):
            n = el.get("name")
            if n and sin_acentos(n) not in ("home", "inicio", "tottus"):
                nombres.append(n)
        resultado["categoria"] = " > ".join(nombres) or None

    if producto:
        # disponibilidad
        ofertas = producto.get("offers") or []
        if isinstance(ofertas, dict):
            ofertas = [ofertas]
        estados = [str(o.get("availability", "")) for o in ofertas
                   if isinstance(o, dict) and o.get("availability")]
        if estados:
            resultado["disponible"] = any(e.endswith("InStock") for e in estados)

        # descripción: Tottus suele repetir el nombre, eso no aporta
        desc = texto_limpio(producto.get("description"))
        nombre_prod = producto.get("name") or ""
        if desc and sin_acentos(desc) != sin_acentos(nombre_prod):
            resultado["descripcion"] = desc

    return resultado


def enriquecer(productos):
    for i, p in enumerate(productos, 1):
        print(f"[{i}/{len(productos)}] {p['nombre']}")
        detalle = extraer_detalle(p["url_origen"])
        if detalle is None:
            print("   Detengo el enriquecimiento; se sube lo que ya se tiene.")
            break
        for k, v in detalle.items():
            if v not in (None, "", [], {}):
                p[k] = v
        time.sleep(PAUSA)
    return productos


# ---------- SUBIDA ----------
def subir(productos, dry_run=False):
    if not productos:
        print("No hay productos para subir.")
        return

    datos = list({p["url_origen"]: p for p in productos}.values())
    print(f"Después de quitar duplicados: {len(datos)}")

    if dry_run:
        print(f"[DRY-RUN] Listos para subir: {len(datos)} productos (no se escribió en Supabase).")
        for p in datos[:10]:
            print(f"  - {p['nombre']} | {p['marca']} | ${p['precio']}")
        return

    supabase = get_supabase()
    try:
        resp = supabase.table(TABLA).upsert(datos, on_conflict=ON_CONFLICT).execute()
        print(f"Subidos correctamente: {len(resp.data)} de {len(datos)}")
        return
    except Exception as e:
        print(f"Falló el lote ({e}). Probando fila por fila...")

    ok, fallidos = 0, []
    for p in datos:
        try:
            supabase.table(TABLA).upsert(p, on_conflict=ON_CONFLICT).execute()
            ok += 1
        except Exception as e:
            fallidos.append((p["nombre"], p.get("ean"), str(e)[:120]))

    print(f"Subidos: {ok} de {len(datos)}")
    for nombre, ean, err in fallidos:
        print(f"  ✗ {nombre} (ean={ean}): {err}")


if __name__ == "__main__":
    dry_run = "--dry-run" in sys.argv
    headless = "--headless" in sys.argv or os.getenv("SCRAPER_HEADLESS") == "1"

    with sync_playwright() as pw:
        exe = shutil.which("chromium") or shutil.which("google-chrome-stable")
        try:
            navegador = pw.chromium.launch(headless=headless)
        except Exception:
            if not exe:
                raise
            navegador = pw.chromium.launch(headless=headless, executable_path=exe)
        _pagina = navegador.new_page()

        por_url = {}
        for enlace in URLS_LISTADO:
            lote = extraer_tottus(enlace)
            if not lote:
                print("Sin resultados o bloqueo detectado; corto consultas adicionales de Tottus.")
                break
            for p in lote:
                por_url.setdefault(p["url_origen"], p)

        productos = list(por_url.values())
        if LIMITE_PRUEBA:
            productos = productos[:LIMITE_PRUEBA]
        if TRAER_DETALLE:
            productos = enriquecer(productos)

        navegador.close()

    print(f"\nTotal productos únicos válidos de Tottus: {len(productos)}")
    subir(productos, dry_run=dry_run)