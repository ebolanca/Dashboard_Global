# Estado del Proyecto: Dashboard_Global
> Última actualización: 2026-12-07 21:00 | Versión: v1.6.4 | Rama: main

## 1. Resumen y Arquitectura (Estable)
- **Propósito:** Panel web centralizado para monitorizar proyectos, estado de servicios/bots PM2, enlaces rápidos web, sincronización Git masiva y backups entre PC-MSI y servidor OMEN.
- **Stack / Despliegue:** Node.js + Express 5 + `pm2` + `simple-git` + `node-notifier` + Frontend estático (`public/`). Corre en **puerto 4000** en MSI y **OMEN** (`http://100.95.217.45:4000/`), desplegado con Git + PM2 + `git pull` en `\\100.95.217.45\omen D\03_Trabajo\Dashboard_Global`.
- **Puntos clave:**
  - `server.js` (API Express, indicadores de estado, sincronización en paralelo y endpoint de backups).
  - `public/index.html`, `public/js/app.js`, `public/css/style.css` (interfaz del dashboard).
  - `scripts/sync_version.js` y `scripts/git_push.js` (versionado y automatización Git).

## 2. Decisiones Técnicas Vigentes
- 2026-11-26 (`v1.5.6`): Enlace de Vacaciones apuntando a `https://viajes.staygandia.es`; eliminadas referencias del proyecto Deberes.
- 2026-11-29 (`v1.6.0`): Sincronización masiva en paralelo y endpoint dedicado de backups en `server.js`.
- 2026-12-02 (`v1.6.1`–`v1.6.2`): Integrado proyecto `GestionRail` con acceso web, despliegue Firebase e icono `fa-mug-hot`.

## 3. Estado Actual (Prod / Local)
- **Funcionando:** `v1.6.4` sincronizada en `main...origin/main`, desplegada en PM2 de MSI (`dashboard-msi`) y OMEN (`dashboard-global`). Protegido `POST /api/display/mode` en `server.js` con cabecera `X-Api-Key` (`DISPLAY_API_KEY` en `.env` local ignorado en Git), lista blanca estricta `['internal', 'extend', 'clone', 'external']` y CORS restringido (verificados `401`, `403` y `400`). Clave activa en `/config/secrets.yaml` y `configuration.yaml` de HA en OMEN tras reinicio.
- **Errores conocidos / Deuda:** Ninguno registrado actualmente.

## 4. Próximos Pasos (Pendiente)
- [ ] Valorar si mostrar un bloque de actividad reciente leyendo `C:\Users\MSI Roberto\Documents\GitHub\BITACORA_DIARIA.md`.

## 5. Última Sesión (Contexto de Reanudación)
- **Hecho:**
  - `v1.6.4`: Protegido `/api/display/mode` con carga nativa de `.env`, `requireDisplayApiKey` (`timingSafeEqual`), lista blanca de modos y `checkDisplayCors`; sincronizado con `secrets.yaml` de HA (OMEN), subido a `main` y desplegado en MSI y OMEN.
- **Punto exacto donde se dejó:** Working tree limpio en `main` (`v1.6.4`) en MSI y OMEN.
