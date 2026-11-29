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

MAX_PAGINAS = 1           # Lider bloquea después de la primera página
PAUSA = 3                 # segundos entre peticiones
CALCULAR_EAN = True       # hipótesis: id = EAN-13 sin dígito verificador
TRAER_DETALLE = False     # el detalle dispara el anti-bot
LIMITE_PRUEBA = None      # None = procesar todos los del listado

URL_BASE = "https://www.lider.cl"
_pagina = None


# ---------- UTILIDADES ----------
def sin_acentos(texto):
    return "".join(
        c for c in unicodedata.normalize("NFD", str(texto).lower())
        if unicodedata.category(c) != "Mn"
    )


def a_entero(valor):
    if valor in (None, ""):
        return None
    if isinstance(valor, (int, float)):
        return int(valor)
    digitos = re.sub(r"\D", "", str(valor).split(",")[0])   # "$4.190" -> 4190
    return int(digitos) if digitos else None


def detectar_formato(nombre):
    m = re.search(r"(\d+(?:[.,]\d+)?)\s*(kg|gr|g|ml|cc|l)\b", nombre, re.I)
    if not m:
        m = re.search(r"(\d+)\s*(un\.?|unid\.?|unidades)\b", nombre, re.I)
    return f"{m.group(1)} {m.group(2).lower()}" if m else None


def ean_desde_id(valor):
    """Hipótesis: el id de Lider es el EAN-13 sin dígito verificador, con ceros a la izquierda."""
    d = re.sub(r"\D", "", str(valor or "")).lstrip("0")
    if len(d) == 13:
        return d
    if len(d) == 12:
        impares = sum(int(x) for x in d[0::2])
        pares = sum(int(x) for x in d[1::2]) * 3
        return d + str((10 - (impares + pares) % 10) % 10)
    return None


def texto_limpio(valor):
    if not valor:
        return None
    t = re.sub(r"<[^>]+>", " ", str(valor))
    t = re.sub(r"\s+", " ", t).strip()
    return t or None


# ---------- NAVEGADOR ----------
def leer_next_data(url):
    resp = _pagina.goto(url, wait_until="domcontentloaded")
    _pagina.wait_for_timeout(3000)
    titulo = _pagina.title()
    print(f"   HTTP {resp.status if resp else '?'} | {titulo} | {url}")

    if "Robot or human" in titulo:
        print("   Lider mostró la verificación anti-bot. Detengo aquí.")
        return None
    try:
        texto = _pagina.locator("script#__NEXT_DATA__").inner_text(timeout=5000)
        return json.loads(texto)
    except Exception as e:
        print(f"   No se pudo leer __NEXT_DATA__: {e}")
        return None


def leer_ld_json(url):
    resp = _pagina.goto(url, wait_until="domcontentloaded")
    _pagina.wait_for_timeout(2000)
    titulo = _pagina.title()
    print(f"   HTTP {resp.status if resp else '?'} | {titulo} | {url}")

    if "Robot or human" in titulo:
        print("   Lider mostró la verificación anti-bot. Detengo aquí.")
        return None

    textos = _pagina.eval_on_selector_all(
        'script[type="application/ld+json"]',
        "els => els.map(e => e.textContent)",
    )
    bloques = []
    for t in textos:
        try:
            data = json.loads(t)
        except (TypeError, json.JSONDecodeError):
            continue
        bloques += data if isinstance(data, list) else [data]
    return bloques


# ---------- LISTADO ----------
def parsear_item(it, ahora):
    if it.get("__typename") != "Product":
        return None

    nombre = str(it.get("name") or "").strip()
    precio = a_entero(it.get("price"))
    canonical = it.get("canonicalUrl")
    if not nombre or not precio or not canonical:
        return None

    info = it.get("priceInfo") or {}
    normal = a_entero(info.get("wasPrice"))
    if not normal or normal < precio:
        normal = precio

    ruta = (it.get("category") or {}).get("path") or []
    categoria = " > ".join(n["name"] for n in ruta if n.get("name")) or None

    estado = (it.get("availabilityStatusV2") or {}).get("value")
    imagen = it.get("image") or (it.get("imageInfo") or {}).get("thumbnailUrl")

    return {
        "nombre": nombre,
        "marca": str(it.get("brand") or "Sin marca").strip(),
        "categoria": categoria,
        "precio": precio,
        "precio_normal": normal,
        "moneda": "CLP",
        "descripcion": texto_limpio(it.get("shortDescription") or it.get("description")),
        "url_origen": URL_BASE + canonical,
        "disponible": estado == "IN_STOCK" if estado else None,
        "imagenes": [imagen] if imagen else [],
        "formato": detectar_formato(nombre),
        "sin_gluten": True if "sin gluten" in sin_acentos(nombre) else None,
        "sku": str(it.get("usItemId") or it.get("id") or "") or None,
        "ean": ean_desde_id(it.get("usItemId") or it.get("id")) if CALCULAR_EAN else None,
        "info_nutricional": None,
        "scraped_at": ahora,
    }


def extraer_lider(url_base):
    print(f"\nExtrayendo listado: {url_base}")
    ahora = datetime.now(timezone.utc).isoformat()
    todos, vistos = [], set()

    for pagina in range(1, MAX_PAGINAS + 1):
        sep = "&" if "?" in url_base else "?"
        datos = leer_next_data(f"{url_base}{sep}page={pagina}")
        if datos is None:
            break

        try:
            stacks = datos["props"]["pageProps"]["initialData"]["searchResult"]["itemStacks"]
        except (KeyError, TypeError):
            print("   La estructura del JSON cambió: no encontré searchResult.itemStacks")
            break

        nuevos = 0
        for stack in stacks:
            for it in stack.get("items") or []:
                p = parsear_item(it, ahora)
                if p and p["url_origen"] not in vistos:
                    vistos.add(p["url_origen"])
                    todos.append(p)
                    nuevos += 1

        print(f"Página {pagina}: {nuevos} productos nuevos")
        if nuevos == 0:
            break
        time.sleep(PAUSA)

    return todos


# ---------- DETALLE ----------
def campo_descripcion(texto, etiqueta):
    m = re.search(rf"{etiqueta}:\s*([^.]+)\.", texto, re.I)
    return m.group(1).strip() if m else None


def extraer_detalle(url):
    bloques = leer_ld_json(url)
    if not bloques:
        return {}

    producto = next((b for b in bloques if isinstance(b, dict) and b.get("@type") == "Product"), None)
    if not producto:
        return {}

    texto = texto_limpio(producto.get("description")) or ""

    contenido = campo_descripcion(texto, "Contenido neto")
    info = {
        "tipo_producto": campo_descripcion(texto, "Tipo de producto"),
        "presentacion": campo_descripcion(texto, r"Presentaci[oó]n"),
        "tipo_envase": campo_descripcion(texto, "Tipo de envase"),
        "conservacion": campo_descripcion(texto, r"Conservaci[oó]n"),
    }
    info = {k: v for k, v in info.items() if v}

    return {
        "descripcion": texto or None,
        "formato": contenido.lower() if contenido else None,   # "225 gr"
        "info_nutricional": info or None,
    }


def enriquecer(productos):
    for i, p in enumerate(productos, 1):
        print(f"[{i}/{len(productos)}] {p['nombre']}")
        detalle = extraer_detalle(p["url_origen"])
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
    urls_lider = ["https://www.lider.cl/search?q=sin+gluten"]

    with sync_playwright() as pw:
        navegador = pw.chromium.launch(headless=False)
        _pagina = navegador.new_page()

        productos = []
        for enlace in urls_lider:
            productos += extraer_lider(enlace)

        if LIMITE_PRUEBA:
            productos = productos[:LIMITE_PRUEBA]
        if TRAER_DETALLE:
            productos = enriquecer(productos)

        navegador.close()

    for p in productos:
        print({k: p.get(k) for k in ("nombre", "precio", "precio_normal", "sku", "ean", "categoria", "formato", "sin_gluten")})

    subir(productos)