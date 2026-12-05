# NutriFind

> Plataforma web de búsqueda, indexación y comparación de precios de alimentos sin gluten en supermercados chilenos (Lider, Jumbo y Tottus).

[![Production](https://img.shields.io/badge/Production-prod.200369.xyz-15803D?style=flat-square&logo=cloudflare&logoColor=white)](https://prod.200369.xyz)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Astro](https://img.shields.io/badge/Astro-7.4%20(SSR)-BC52EE?style=flat-square&logo=astro&logoColor=white)](https://astro.build)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4.0-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL%20%2B%20RLS-3ECF8E?style=flat-square&logo=supabase&logoColor=white)](https://supabase.com)
[![Python](https://img.shields.io/badge/Python-3.12%20(uv%20%2B%20Playwright)-3776AB?style=flat-square&logo=python&logoColor=white)](https://python.org)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white)](./maquinasVirtuales)

**Proyecto Capstone (APT122)** · Escuela de Informática y Telecomunicaciones, Duoc UC — Sede Alameda  
**Docente:** Felipe Krauss · **Producción:** [https://prod.200369.xyz](https://prod.200369.xyz)

---

## Descripción del Proyecto

**NutriFind** optimiza la búsqueda y comparación de precios de productos **sin gluten** en supermercados de Chile para personas con enfermedad celíaca, intolerancias alimentarias o dietas especializadas.

En Chile, el **92,8%** de las personas con restricciones alimentarias identifica el precio como una barrera crítica y el **67,8%** sufre falta de filtros claros de alérgenos en compras online (SERNAC & INTA U. de Chile), mientras una canasta sin gluten llega a costar **+89%** y los panificados hasta **+270%** (Fundación Convivir / INTA, 2024). NutriFind centraliza el catálogo de **Lider, Jumbo y Tottus**, cruza ofertas por código EAN y similitud, registra historial de precios y permite guardar listas de compra con cuentas de usuario.

---

## Tecnologías Utilizadas

<div align="left">
  <a href="https://skillicons.dev">
    <img src="https://skillicons.dev/icons?i=ts,py,html,css,astro,react,tailwind,postgres,supabase,cloudflare,docker&theme=light" alt="Stack tecnológico NutriFind" />
  </a>
</div>

- **Lenguajes:** **TypeScript (modo estricto)** como base transversal del frontend, lógica de dominio (`src/lib/*`), rutas `/api/*`, validación de entorno (`astro:env`) y contratos de datos; **Python 3.12** para scraping/ETL; **SQL**, HTML5 y CSS3.
- **Frontend y API SSR:** Astro 7.4 (`output: 'server'`), React 19 (islas interactivas: buscador en vivo, gráfico de historial de precios y listas), Tailwind CSS v4 (`@tailwindcss/vite`).
- **Extracción de Datos (Scraping & ETL):** Python gestionado con `uv`, Playwright (Tottus y Lider), `cloudscraper` + `BeautifulSoup4` (Jumbo) y `supabase-py`.
- **Base de Datos y Autenticación:** Supabase Cloud (PostgreSQL relacional, `JSONB`, Supabase Auth, políticas RLS y tablas `productos_integrales`, `historial_precios`, `profiles` y `listas_compras`).
- **Cloud, Contenedores y Calidad:** Cloudflare Workers + KV (entornos separados `prod.200369.xyz` y `dev.200369.xyz`), Docker (`maquinasVirtuales/` y `NutriCode/`), verificación estricta de tipos con `npx astro check` y suite de **32 pruebas unitarias en TypeScript** (`npm test`).

---

## Integrantes del Equipo y Roles

| Integrante | Rol | Foco Principal |
| :--- | :--- | :--- |
| **Pedro Mallea** | Jefe de Proyecto & Modelado de Datos | Gestión ágil Scrum, documentación y actas, modelado relacional en Supabase (`productos_integrales`, `historial_precios`, `profiles`) y políticas RLS. |
| **Martín Muñoz** | Data Engineer | Pipeline de web scraping multi-tienda (`scraper_lider.py`, `scraper_jumbo.py`, `scraper_tottus.py`, `ejecutar_todos.py`), limpieza y carga ETL en Python. |
| **Iván Sepúlveda** | Full-Stack Developer & UI/UX | Arquitectura web en Astro SSR + React 19 + Tailwind v4, sistema visual "Etiqueta", API Routes, autenticación/listas, QA móvil, pruebas unitarias y despliegue en Cloudflare Workers (`prod` / `dev`). |

---

## Metodología de Trabajo

El proyecto se ejecutó bajo la metodología ágil **Scrum** en **5 Sprints completados (60/60 puntos Fibonacci, 9/9 Historias de Usuario HU-001 a HU-009)**:

- **Documentación y Trazabilidad:** Product Vision, Product Backlog (MoSCoW + Fibonacci), Definition of Done dual, Documento de Diseño UML y Actas de Control de Avance por fase (`Fase 1/`, `Fase 2/`, `Fase 3/`).
- **Aseguramiento de Calidad (DoD):** Verificación estricta de tipos (`npx astro check`), **32 pruebas unitarias** (`npm test`), pruebas de interfaz móvil/desktop, accesibilidad WCAG 2.2 AA y entornos separados de pruebas (`dev`) y producción (`prod`).

---

## Arquitectura de la Solución

**NutriFind** opera bajo una arquitectura en **tres capas en la nube** alimentadas por un pipeline independiente de extracción ETL en Python:

```text
[ Usuario Web / Móvil ]
          │ HTTPS
          ▼
┌───────────────────────────────────────────┐
│  Capa 1 · Frontend SSR + Islas React 19   │  Cloudflare Workers (prod / dev)
│  Astro 7.4 · Tailwind v4 · Mobile-first   │
├───────────────────────────────────────────┤
│  Capa 2 · API SSR + Edge (/api/*)         │  TypeScript · Auth · Rate Limit KV
└─────────────────────┬─────────────────────┘
                      │ PostgREST + RLS
                      ▼
┌───────────────────────────────────────────┐      ┌──────────────────────────────────┐
│  Capa 3 · Base de Datos (Supabase Cloud)  │◄─────│  Pipeline Scraping & ETL Python  │
│  PostgreSQL · productos_integrales        │Upsert│  Playwright · BS4 · Cloudscraper │
│  historial_precios · profiles · listas    │      │  Lider · Jumbo · Tottus (uv)     │
└───────────────────────────────────────────┘      └──────────────────────────────────┘
```

### Decisiones de Arquitectura Relevantes
- **Astro SSR + PostgREST en lugar de FastAPI:** Se eliminó el microservicio intermedio inicialmente proyectado; Astro SSR expone los endpoints `/api/*` directo en el Edge de Cloudflare Workers, reduciendo latencia y costo operativo.
- **Cloudflare Workers en lugar de Pages:** Adopción del adaptador `@astrojs/cloudflare` v14 sobre Workers con entornos aislados (`prod.200369.xyz` y `dev.200369.xyz` con Dev Gate).
- **Scraping híbrido:** `Playwright` para sitios con renderizado dinámico (Lider y Tottus) y `cloudscraper` + `BeautifulSoup4` para extracción rápida en Jumbo, consolidados en `ejecutar_todos.py` con upsert por `url_origen`.

---

## Estructura del Repositorio

> **Nota sobre el código fuente:** El código completo de la aplicación web, API SSR y scrapers vive en **`NutriCode/`** (`NutriCode/src/` para frontend + backend SSR de Astro y `NutriCode/scrapers/` para extracción en Python). Los archivos Docker están disponibles tanto en **`maquinasVirtuales/`** como en `NutriCode/`.

```text
NutriFind/
├── Fase 1/                         # Evidencias Grupales e Individuales (Definición)
├── Fase 2/                         # Evidencias Grupales, Proyecto (Docs 01-05, Actas) e Individuales
├── Fase 3/                         # Presentación final y Diarios de Reflexión de cierre
├── Video Avance/                   # Vídeos de control de avance por semana
├── maquinasVirtuales/              # Configuración Docker (Dockerfile, compose.yaml y guía)
├── NutriCode/                      # Código fuente completo del sistema
│   ├── src/                        # Frontend Astro + Islas React 19 + API Routes (/api/*)
│   │   ├── components/             # Componentes UI, tarjetas, comparador, gráfico historial y listas
│   │   ├── layouts/                # Layout base accesible y responsive
│   │   ├── lib/                    # Acceso a Supabase, matching multi-tienda (EAN), auth y filtros
│   │   ├── pages/                  # Rutas SSR (/, /buscar, /producto/[id], /listas, /api/*)
│   │   └── styles/                 # Tokens de diseño en Tailwind CSS v4 (global.css)
│   ├── scrapers/                   # Pipeline Python con uv (Lider, Jumbo, Tottus + ejecutar_todos.py)
│   ├── docs/sql/                   # Migraciones SQL de Supabase (auth, listas, historial de precios)
│   ├── Dockerfile                  # Imagen Docker para desarrollo local
│   ├── compose.yaml                # Orquestación Docker Compose
│   └── wrangler.jsonc              # Configuración de despliegue en Cloudflare Workers
├── license                         # Licencia del repositorio
└── README.md                       # Documentación principal del proyecto
```

---

## Instrucciones para Ejecutar Localmente

### Prerrequisitos
- Node.js `>= 22.12.0`
- Python `>= 3.12` y [`uv`](https://docs.astral.sh/uv/) (para scrapers)
- Docker / Docker Compose (opcional)

### 1. Configurar variables de entorno (`NutriCode/.env`)
```env
SUPABASE_URL="https://tu-proyecto.supabase.co"
SUPABASE_ANON_KEY="tu-anon-key-publica"
```

### 2. Iniciar la aplicación web (Astro SSR + API)
```bash
cd NutriCode
npm install
npm run dev
# Disponible en http://localhost:4321
```

### 3. Ejecutar con Docker (opcional)
```bash
cd maquinasVirtuales
docker compose up --build
```

### 4. Ejecutar el pipeline de scraping (Lider, Jumbo y Tottus)
Configura `SUPABASE_URL` y `SUPABASE_KEY` en `NutriCode/scrapers/.env` y ejecuta:
```bash
cd NutriCode/scrapers
uv run ejecutar_todos.py          # Ejecuta Tottus, Lider y Jumbo
uv run ejecutar_todos.py --dry-run # Prueba sin escribir en base de datos
```

### 5. Verificación de tipos, pruebas unitarias y build
```bash
cd NutriCode
npx astro check   # Validación estricta de TypeScript y componentes Astro
npm test          # 32 pruebas unitarias (matching, filtros, formato y seguridad)
npm run build     # Compilación de producción para Cloudflare Workers
```
