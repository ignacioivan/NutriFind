# Contenedores Docker y Entornos de Despliegue

Esta carpeta concentra la configuración de contenedores Docker de **NutriFind**, conforme a la estructura de entrega de la asignatura.

## Archivos incluidos

- **`Dockerfile`**: Imagen basada en `node:24-slim` (Debian con `glibc` y `ca-certificates` requeridos por `workerd` para hablar vía HTTPS con Supabase) que levanta el servidor Astro SSR en el puerto `4321`.
- **`compose.yaml`**: Orquestación lista para ejecutar el proyecto con volúmenes aislados para `node_modules` y caché `.astro`, montando `NutriCode/` y sus variables de entorno (`NutriCode/.env`).

*(Los mismos manifiestos permanecen también en `NutriCode/Dockerfile` y `NutriCode/compose.yaml` para ejecución directa desde la carpeta del código fuente.)*

## Ejecución local con Docker

```bash
# Desde esta carpeta (maquinasVirtuales/)
docker compose up --build

# O desde la carpeta del código fuente (NutriCode/)
cd ../NutriCode && docker compose up --build
```

La aplicación queda disponible en `http://localhost:4321`.

## Despliegue en la Nube (Producción y Staging)

En producción, **NutriFind** no depende de una máquina virtual dedicada: corre en arquitectura serverless sobre **Cloudflare Workers** + **Supabase Cloud (PostgreSQL)**:

- **Producción (`main`):** https://prod.200369.xyz
- **Staging / Pruebas (`dev`):** https://dev.200369.xyz (protegido por Dev Gate HTTP 401)
