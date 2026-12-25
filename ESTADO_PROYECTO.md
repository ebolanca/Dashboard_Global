# Estado del Proyecto: Dashboard_Global

## 1. Identidad y Entorno Exacto
- **Estado:** Activo (`v1.7.6`)
- **Última actualización:** 2026-12-25
- **Propósito:** Panel web centralizado para monitorizar proyectos, estado de procesos PM2, enlaces rápidos del ecosistema, sincronización Git masiva en paralelo, backups y control de pantalla entre PC-MSI y OMEN.
- **Stack:** Node.js (CommonJS) + Express 5 + `pm2` + `simple-git` + `cors` + `node-notifier` + Frontend estático (`public/`).
- **Remoto GitHub:** `https://github.com/ebolanca/Dashboard_Global.git` (rama `main`)
- **Ruta local MSI:** `C:\Users\MSI Roberto\Documents\GitHub\Dashboard_Global`
- **Ruta exacta OMEN (`ssh omen`):** `/mnt/d/03_Trabajo/Dashboard_Global` (SMB: `\\100.95.0.24\omen D\03_Trabajo\Dashboard_Global`)
- **URLs operativas:** `http://100.95.0.24:4000/` (OMEN) y `http://localhost:4000/` (PC-MSI)
- **Procesos PM2:** OMEN `dashboard-global` (`/mnt/d/03_Trabajo/Dashboard_Global/server.js`, online) y MSI `dashboard-msi`.
- **Versionado:** `package.json` sincronizado vía `scripts/sync_version.js`.
- **Credenciales locales (NO versionar):** `.env` en MSI y `/home/roberto/.secrets/dashboard-global.env` (o `.env`) en OMEN con `DISPLAY_API_KEY`, `DOCKER_API_KEY`, `ADMIN_API_KEY` y `HA_TOKEN`.

## 2. Mapa de Arquitectura (Ficheros Clave)
| Ruta | Responsabilidad |
| :--- | :--- |
| `server.js` | Servidor Express 5: estado Git/PM2, sync Git en paralelo, backups, `POST /api/display/mode` y lanzador aislado `POST /api/musica/launch\|stop`. |
| `public/index.html` | Estructura HTML del panel global de proyectos y servicios. |
| `public/js/app.js` | Lógica cliente, tarjetas de proyectos (`GestionRail`, `Vacaciones`, etc.) y refresco en vivo. |
| `public/css/style.css` | Estilos visuales y tema del dashboard centralizado. |
| `scripts/sync_version.js` | Script de incremento y sincronización de versión (`package.json`). |
| `scripts/git_push.js` | Utilidad de automatización Git para subidas del repositorio. |
| `test_version.js` | Utilidad local de verificación de versión. |
| `package.json` | Dependencias (`express`, `pm2`, `simple-git`, `cors`, `node-notifier`) y versión activa (`1.7.6`). |
| `.gitignore` | Excluye `.env`, `node_modules/` y ficheros temporales locales. |

## 3. Contratos de Datos y Dependencias Cruzadas
| Colección / Tabla / Endpoint | Dueño de escritura | Quién lo lee | Regla de contrato |
| :--- | :--- | :--- | :--- |
| `GET /api/*` (estado repositorios Git) | `server.js` (`simple-git`) | `public/js/app.js` | Lectura en vivo del estado de repos en `GitHub\` (MSI) y `/mnt/d/03_Trabajo/` (OMEN). |
| `GET /api/*` (estado procesos PM2) | `server.js` (`pm2`) | `public/js/app.js` | Monitorización de procesos PM2 activos en MSI y OMEN sin reiniciar automáticamente. |
| `POST /api/display/mode` | `server.js` (display switch MSI) | Clientes autorizados en MSI | Exige cabecera `X-Api-Key` (`DISPLAY_API_KEY`) y modo en `['internal','extend','clone','external']`. |
| `POST /api/musica/launch`, `POST /api/musica/stop` | `server.js` (lanzador Edge MSI) | `Musica` OMEN / HA | Exige `X-Api-Key` (`DISPLAY_API_KEY`), lista blanca de playlists y perfil aislado `%LOCALAPPDATA%\MusicaMixRemote` sin duplicar ventanas. |
| `POST /api/docker/restart`, `GET /api/docker/logs` | `server.js` (`execFile` Docker) | `Musica` OMEN (`v2.6.1+`) / script local | Exige `X-Api-Key` (`DOCKER_API_KEY`, `503` si falta), CORS restringido y lista blanca `ALLOWED_DOCKER_CONTAINERS` (`['spotdl-sync']`). |
| Rutas admin (`paperless/restart`, `maintenance/clean-c`, `pm2/recreate\|restart`, `projects/deploy`, `docker/toggle`, `cmd`) | `server.js` (`POST /api/*`) | Clientes admin autorizados | Exigen `X-Api-Key` (`ADMIN_API_KEY` vía `requireAdminApiKey`, `503` si falta) y están excluidas de `openCors`. |
| Endpoints de sincronización Git masiva | `server.js` (`simple-git`) | `public/js/app.js` | Sincronización en paralelo respetando árboles locales con cambios sin commitear. |
| Endpoints de backups | `server.js` | `public/js/app.js` | Gestión de respaldos locales entre PC-MSI y OMEN. |
| Enlaces `Vacaciones`, `GestionRail` y ecosistema | `server.js`, `public/js/app.js` | Usuario final | `Vacaciones` → `https://viajes.staygandia.es`; `GestionRail` (`fa-mug-hot`); sin referencias a `Deberes` ni `Prompter`. |

## 4. Comandos Operativos Validados
### Validación sintáctica local (solo lectura)
```bash
node --check server.js && node --check public/js/app.js && node --check scripts/sync_version.js
```
### Versionado y subida Git (solo con árbol limpio o commits selectivos)
```bash
node scripts/sync_version.js
git status -sb
git push origin main
```
### Sincronización Git y verificación PM2 en OMEN
```bash
ssh omen "git -C /mnt/d/03_Trabajo/Dashboard_Global pull --ff-only"
ssh omen "pm2 list | grep dashboard-global"
ssh omen "pm2 logs dashboard-global --lines 30 --nostream"
# Solo tras cambios aprobados de código:
# ssh omen "pm2 restart dashboard-global" && pm2 restart dashboard-msi
```

## 5. Invariantes Críticas (Líneas Rojas)
- **Autenticación en rutas sensibles:** Validar `X-Api-Key` (`DISPLAY_API_KEY`, `DOCKER_API_KEY`, `ADMIN_API_KEY` con `timingSafeEqual`), excluirlas de `openCors` y usar `execFile` con lista blanca `ALLOWED_DOCKER_CONTAINERS` (`['spotdl-sync']`).
- **Lista blanca estricta de modos:** Permitir exclusivamente `['internal', 'extend', 'clone', 'external']`; prohibido aceptar argumentos libres ni exponer ejecución arbitraria de shell en endpoints HTTP.
- **Integridad del catálogo:** Mantener `Vacaciones` (`https://viajes.staygandia.es`) y `GestionRail`; no reintroducir referencias obsoletas (`Prompt_Architect`, `Prompter`, `Deberes`).
- **Cero secretos en Git:** Nunca versionar `.env`, claves API ni tokens locales.
- **Sin reinicios no solicitados:** No reiniciar `dashboard-global` (OMEN) ni `dashboard-msi` (MSI) salvo cambio de código aprobado.

## 6. Estado Actual y Deuda Técnica Abierta
- [x] **URL Tailscale Serve de `Spam_Cleaner` (`v1.7.6`, 2026-12-25):** Actualizada `spamCleanerLocalUrl` en `server.js` a `https://portatil-omen.taila21332.ts.net:4007` tras publicar `:4007` vía `tailscale serve`.
- [x] **Helper `getRemoteBaseUrl()` (`v1.7.5`, 2026-12-25):** Centralizadas las 9 llamadas directas a `http://${config.remoteServerIp}:4000` en `public/js/app.js` reutilizando `window.location.origin` en el mismo host y manteniendo compatibilidad MSI → OMEN.
- [x] **`TAILSCALE_HOST` y URL loopback de `Spam_Cleaner` (`v1.7.4`, 2026-12-25):** Unificado `TAILSCALE_HOST` (`process.env.TAILSCALE_HOST || process.env.REMOTE_SERVER_IP || 'portatil-omen'`) con `REMOTE_SERVER_IP` y extraído `buildProjectUrlsMap(localBase)` en `server.js` fijando `Spam_Cleaner` a `http://127.0.0.1:4007`.
- [x] **Orden alfabético proyectos/bots (`v1.7.3`, 2026-12-20):** Ordenación `localeCompare('es', { sensitivity: 'base' })` en `scanProjects` (`server.js`) y `fetchData` (`public/js/app.js`) para alinear OMEN (Linux) y MSI.
- [x] **Blindaje rutas admin y Docker (`v1.7.1–v1.7.2`, 2026-12-17):** `requireAdminApiKey` y `requireDockerApiKey` (`timingSafeEqual`, `503` si falta), exclusión de `openCors`, lista blanca `spotdl-sync` y `execFile` en `server.js`.
- [ ] Valorar integrar en la UI un bloque de actividad reciente leyendo `C:\Users\MSI Roberto\Documents\GitHub\BITACORA_DIARIA.md`.
- [ ] Verificar alineación de URLs de servicios OMEN tras la migración a Ubuntu Server (p. ej. `conciertos`, `Drop`).
