import json
import os
import re
import time
import unicodedata
from datetime import datetime, timezone

from dotenv import load_dotenv
from playwright.sync_api import sync_playwright
from supabase import create_client, Client

load_dotenv()
supabase: Client = create_client(os.getenv("SUPABASE_URL"), os.getenv("SUPABASE_KEY"))

TABLA = "productos_integrales"
ON_CONFLICT = "url_origen"

MAX_PAGINAS = 1
PAUSA = 2
TRAER_DETALLE = False         # entra a la ficha de cada producto (categoría y disponibilidad)
LIMITE_PRUEBA = None           # prueba primero con 3; luego pon None para procesar todos

# True = sube solo productos cuyo nombre dice sin gluten / libre de gluten,
# o de marcas especializadas (ver MARCAS_SIN_GLUTEN). Descarta jamón, pan rallado, etc.
SOLO_SIN_GLUTEN = True
# Marcas cuyo nombre sugiere que son sin gluten (suposición mía). Se suben, pero sin_gluten queda en NULL.
MARCAS_SIN_GLUTEN = {"no+gluten", "noglut"}
EXCLUIR_CATEGORIAS = set()   # ej: {"J0102020201"} para excluir cervezas

URL_LISTADO = "https://www.tottus.cl/tottus-cl/buscar?Ntt=sin+gluten"
_pagina = None
BLOQUEOS = ("robot or human", "just a moment", "access denied", "attention required")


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
    return bool(re.search(r"\b(sin|libre de)\s+gluten\b|gluten[\s-]*free", t))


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
        "sin_gluten": True if explicito else None,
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
def subir(productos):
    if not productos:
        print("No hay productos para subir.")
        return

    datos = list({p["url_origen"]: p for p in productos}.values())
    print(f"Después de quitar duplicados: {len(datos)}")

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
    with sync_playwright() as pw:
        navegador = pw.chromium.launch(headless=False)
        _pagina = navegador.new_page()

        productos = extraer_tottus(URL_LISTADO)

        if LIMITE_PRUEBA:
            productos = productos[:LIMITE_PRUEBA]
        if TRAER_DETALLE:
            productos = enriquecer(productos)

        navegador.close()

    for p in productos:
        print({k: p.get(k) for k in ("nombre", "marca", "precio", "categoria", "disponible", "formato", "sin_gluten")})

    subir(productos)