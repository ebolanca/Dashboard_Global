# Estado del Proyecto: Dashboard_Global
> Última actualización: 2026-12-07 20:22 | Versión: v1.6.3 | Rama: main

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
- **Funcionando:** `v1.6.3` sincronizada en `main...origin/main` y desplegada en PM2 de OMEN (`dashboard-global`). Corregido el bucle de reinicios de Home Assistant cada 5 min en `AutoSync` (`/api/broadlink/sync`): ahora para `homeassistant` antes de escribir en `core.config_entries`, añade cooldown anti-bucle de 30 min y usa el nuevo token HA.
- **Errores conocidos / Deuda:** Ninguno registrado actualmente.

## 4. Próximos Pasos (Pendiente)
- [ ] Valorar si mostrar un bloque de actividad reciente leyendo `C:\Users\MSI Roberto\Documents\GitHub\BITACORA_DIARIA.md`.

## 5. Última Sesión (Contexto de Reanudación)
- **Hecho:**
  - `v1.6.3`: Arreglado bug crítico en `/api/broadlink/sync` de `server.js` (editaba `core.config_entries` con HA corriendo y al reiniciar HA sobrescribía la IP provocando reinicios cada 5 min); actualizado `HA_TOKEN` y añadido cooldown anti-bucle de 30 min. Sincronizado y reiniciado en OMEN.
- **Punto exacto donde se dejó:** Working tree limpio en `main` (`v1.6.3`) en MSI y OMEN.
