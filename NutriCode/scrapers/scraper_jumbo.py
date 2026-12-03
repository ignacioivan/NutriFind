import json
import os
import re
import sys
import time
import unicodedata
from datetime import datetime, timezone

import cloudscraper
from bs4 import BeautifulSoup
from dotenv import load_dotenv
from supabase import create_client, Client

load_dotenv()

TABLA = "productos_integrales"
ON_CONFLICT = "url_origen"
SOLO_SIN_GLUTEN = True
MARCAS_SIN_GLUTEN = {"no+gluten", "noglut", "schar"}

BUSQUEDAS_JUMBO = [
    ("https://www.jumbo.cl/busqueda?ft=sin+gluten", True),
    ("https://www.jumbo.cl/busqueda?ft=libre+de+gluten", True),
    ("https://www.jumbo.cl/busqueda?ft=pasta+sin+gluten", False),
    ("https://www.jumbo.cl/busqueda?ft=pan+sin+gluten", False),
    ("https://www.jumbo.cl/busqueda?ft=galletas+sin+gluten", False),
    ("https://www.jumbo.cl/busqueda?ft=harina+sin+gluten", False),
    ("https://www.jumbo.cl/busqueda?ft=cereal+sin+gluten", False),
    ("https://www.jumbo.cl/busqueda?ft=schar", False),
]


def get_supabase() -> Client:
    url = os.getenv("SUPABASE_URL")
    key = os.getenv("SUPABASE_KEY")
    if not url or not key:
        raise RuntimeError(
            "Faltan SUPABASE_URL o SUPABASE_KEY en NutriCode/scrapers/.env"
        )
    return create_client(url, key)


def sin_acentos(texto):
    return "".join(
        c for c in unicodedata.normalize("NFD", str(texto).lower())
        if unicodedata.category(c) != "Mn"
    )


def detectar_formato(nombre):
    m = re.search(r"(\d+(?:[.,]\d+)?)\s*(kg|gr|g|ml|cc|l|un\.?|unid\.?)\b", nombre, re.I)
    return f"{m.group(1)} {m.group(2).lower()}" if m else None


def es_sin_gluten(texto, marca=""):
    t = sin_acentos(texto)
    if re.search(r"\b(sin|libre de)\s+gluten\b|gluten[\s-]*free|\bno\s*\+?\s*gluten\b", t):
        return True
    if sin_acentos(marca) in MARCAS_SIN_GLUTEN:
        return True
    return None


def limpiar_ean(valor):
    if not valor:
        return None
    ean = re.sub(r"\D", "", str(valor))  # solo dígitos
    return ean if len(ean) in (8, 12, 13, 14) else None


def crear_scraper():
    return cloudscraper.create_scraper(
        browser={"browser": "chrome", "platform": "windows", "desktop": True}
    )


# ---------- LISTADO ----------
def extraer_jumbo(scraper, url):
    r = scraper.get(url)
    if r.status_code != 200:
        print(f"Error {r.status_code}.")
        return []

    ahora = datetime.now(timezone.utc).isoformat()
    productos, urls_vistas = [], set()
    soup = BeautifulSoup(r.text, "html.parser")

    for tag in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(tag.string)
        except (TypeError, json.JSONDecodeError):
            continue
        if not isinstance(data, dict) or data.get("@type") != "ItemList":
            continue

        for el in data.get("itemListElement", []):
            item = el.get("item", {})
            link = item.get("url") or el.get("url")
            if not link or link in urls_vistas:
                continue

            oferta = item.get("offers") or {}
            if isinstance(oferta, list):
                oferta = oferta[0] if oferta else {}
            precio = oferta.get("price")
            if precio is None:
                continue
            precio = int(float(precio))

            precio_normal = precio
            for spec in oferta.get("priceSpecification", []):
                if "Strikethrough" in str(spec.get("priceType", "")):
                    precio_normal = int(float(spec["price"]))

            marca = item.get("brand") or {}
            marca = marca.get("name") if isinstance(marca, dict) else marca
            nombre = str(item.get("name", "")).strip()
            imagen = item.get("image")

            marca_limpia = (marca or "Sin marca").strip()
            sg = es_sin_gluten(nombre, marca_limpia)

            urls_vistas.add(link)
            productos.append({
                "nombre": nombre,
                "marca": marca_limpia,
                "precio": precio,
                "precio_normal": precio_normal,
                "moneda": oferta.get("priceCurrency", "CLP"),
                "url_origen": link,
                "disponible": str(oferta.get("availability", "")).endswith("InStock"),
                "imagenes": [imagen] if imagen else [],
                "formato": detectar_formato(nombre),
                "sin_gluten": sg,
                "scraped_at": ahora,
            })

    print(f"Extraídos del listado: {len(productos)}")
    return productos


# ---------- DETALLE ----------
def buscar_faq(faq, palabra):
    for pregunta, respuesta in faq.items():
        if palabra in sin_acentos(pregunta):
            return respuesta
    return None


def extraer_detalle(scraper, url):
    r = scraper.get(url)
    if r.status_code != 200:
        print(f"   Detalle falló ({r.status_code}): {url}")
        return {}

    soup = BeautifulSoup(r.text, "html.parser")
    producto, migas = None, None

    for tag in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(tag.string)
        except (TypeError, json.JSONDecodeError):
            continue
        for obj in (data if isinstance(data, list) else [data]):
            if not isinstance(obj, dict):
                continue
            if obj.get("@type") == "Product":
                producto = obj
            elif obj.get("@type") == "BreadcrumbList":
                migas = obj

    if not producto:
        return {}

    # FAQ -> {pregunta: respuesta}
    sujeto = producto.get("subjectOf") or {}
    if isinstance(sujeto, list):
        sujeto = sujeto[0] if sujeto else {}
    faq = {
        q.get("name", ""): (q.get("acceptedAnswer") or {}).get("text")
        for q in sujeto.get("mainEntity", [])
    }

    props = {p.get("name"): p.get("value") for p in producto.get("additionalProperty", [])}

    # sin_gluten solo con datos explícitos del sitio
    condiciones = sin_acentos(props.get("alimentaryConditions", ""))
    celiaco = sin_acentos(buscar_faq(faq, "celiaco") or "")
    if "libre de gluten" in condiciones or "sin gluten" in condiciones or celiaco.startswith("si"):
        sin_gluten = True
    elif celiaco.startswith("no"):
        sin_gluten = False
    else:
        sin_gluten = None

    # categoría desde el breadcrumb (sin "Home" ni el producto final)
    categoria = None
    if migas:
        niveles = [i["name"] for i in migas.get("itemListElement", []) if i.get("item")][1:]
        categoria = " > ".join(niveles) or None

    imagenes = producto.get("image")
    if isinstance(imagenes, str):
        imagenes = [imagenes]

    info = {
        "ingredientes": buscar_faq(faq, "ingredientes"),
        "pais_origen": buscar_faq(faq, "pais de origen"),
        "apto_vegetarianos": buscar_faq(faq, "vegetarianos"),
    }
    info = {k: v for k, v in info.items() if v}

    return {
        "sku": producto.get("sku"),
        "ean": limpiar_ean(producto.get("gtin") or producto.get("gtin13")),
        "descripcion": producto.get("description"),
        "categoria": categoria,
        "imagenes": imagenes,
        "formato": props.get("Contenido Neto"),
        "sin_gluten": sin_gluten,
        "info_nutricional": info or None,
        "_nombre_detalle": producto.get("name"),
    }


def enriquecer(scraper, productos):
    for i, p in enumerate(productos, 1):
        print(f"[{i}/{len(productos)}] {p['nombre']}")
        detalle = extraer_detalle(scraper, p["url_origen"])

        nombre_det = detalle.pop("_nombre_detalle", None)
        if nombre_det and nombre_det.strip() != p["nombre"]:
            print(f"   ⚠ El nombre del detalle difiere: {nombre_det}")

        for k, v in detalle.items():
            if v is None or v == [] or v == "" or v == {}:
                continue  # conserva el valor del listado
            p[k] = v
        time.sleep(1)
    return productos


# ---------- SUBIDA ----------
def subir(productos, dry_run=False):
    if not productos:
        print("No hay productos para subir.")
        return

    datos = list({p["url_origen"]: p for p in productos}.values())
    print(f"Después de quitar duplicados: {len(datos)}")

    if SOLO_SIN_GLUTEN:
        antes = len(datos)
        datos = [p for p in datos if p.get("sin_gluten") is True]
        print(f"Filtro SOLO_SIN_GLUTEN: {len(datos)} válidos (descartados {antes - len(datos)})")

    if not datos:
        print("No quedaron productos sin gluten para subir.")
        return

    if dry_run:
        print(f"[DRY-RUN] Listos para subir: {len(datos)} productos (no se escribió en Supabase).")
        for p in datos[:10]:
            print(f"  - {p['nombre']} | {p['marca']} | ${p['precio']} | ean={p.get('ean')}")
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
    scraper = crear_scraper()
    por_url = {}
    for url, enriquecer_todos in BUSQUEDAS_JUMBO:
        print(f"\nBuscando en Jumbo: {url}")
        lote = extraer_jumbo(scraper, url)
        agregados = 0
        for p in lote:
            if p["url_origen"] in por_url:
                continue
            if not enriquecer_todos and p.get("sin_gluten") is not True:
                continue
            por_url[p["url_origen"]] = p
            agregados += 1
        print(f"  Nuevos candidatos únicos agregados: {agregados}")
        time.sleep(1)

    productos = list(por_url.values())
    print(f"\nTotal candidatos únicos a enriquecer: {len(productos)}")
    productos = enriquecer(scraper, productos)
    subir(productos, dry_run=dry_run)