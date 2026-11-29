import subprocess
import sys
import time
from pathlib import Path

CARPETA = Path(__file__).resolve().parent

# (nombre, archivo). Cambia el orden o comenta una línea para omitir una tienda.
SCRAPERS = [
    ("Tottus", "scraper_tottus.py"),
    ("Lider", "scraper_lider.py"),
    ("Jumbo", "scraper_jumbo.py"),

]
PAUSA_ENTRE_TIENDAS = 10      # segundos
TIMEOUT_POR_SCRAPER = 15 * 60  # 15 minutos máximo por tienda


def correr(nombre, archivo):
    ruta = CARPETA / archivo
    if not ruta.exists():
        print(f"✗ No encuentro {ruta}")
        return "NO ENCONTRADO", 0

    print(f"\n{'=' * 60}\n▶ {nombre} ({archivo})\n{'=' * 60}")
    inicio = time.time()
    try:
        # sys.executable = el python de tu venv; cwd = carpeta scrapers
        res = subprocess.run(
            [sys.executable, str(ruta)],
            cwd=CARPETA,
            timeout=TIMEOUT_POR_SCRAPER,
        )
        estado = "OK" if res.returncode == 0 else f"ERROR (código {res.returncode})"
    except subprocess.TimeoutExpired:
        estado = "TIMEOUT"
    return estado, time.time() - inicio


def main():
    # Opcional: python ejecutar_todos.py jumbo tottus  -> corre solo esas
    pedidos = [a.lower() for a in sys.argv[1:]]
    lista = [s for s in SCRAPERS if not pedidos or s[0].lower() in pedidos]

    resumen = []
    for i, (nombre, archivo) in enumerate(lista):
        estado, seg = correr(nombre, archivo)
        resumen.append((nombre, estado, seg))
        if i < len(lista) - 1:
            print(f"\n(pausa de {PAUSA_ENTRE_TIENDAS}s antes de la siguiente tienda)")
            time.sleep(PAUSA_ENTRE_TIENDAS)

    print(f"\n{'=' * 60}\nRESUMEN\n{'=' * 60}")
    for nombre, estado, seg in resumen:
        print(f"{nombre:<8} {estado:<22} {seg:6.1f}s")


if __name__ == "__main__":
    main()