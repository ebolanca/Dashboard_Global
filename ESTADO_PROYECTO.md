# Estado del Proyecto: Dashboard_Global

## 1. Identidad y Entorno Exacto

- **Estado:** Activo (`v1.6.9`)
- **Última actualización:** 2026-12-14
- **Propósito:** Panel web centralizado para monitorizar proyectos, estado de procesos PM2, enlaces rápidos del ecosistema, sincronización Git masiva en paralelo, backups y control de pantalla entre PC-MSI y OMEN.
- **Stack:** Node.js (CommonJS) + Express 5 + `pm2` + `simple-git` + `cors` + `node-notifier` + Frontend estático (`public/`).
- **Remoto GitHub:** `https://github.com/ebolanca/Dashboard_Global.git` (rama `main`)
- **Ruta local MSI:** `C:\Users\MSI Roberto\Documents\GitHub\Dashboard_Global`
- **Ruta exacta OMEN (`ssh omen`):** `/mnt/d/03_Trabajo/Dashboard_Global` (SMB: `\\100.95.217.45\omen D\03_Trabajo\Dashboard_Global`)
- **URLs operativas:** `http://100.95.217.45:4000/` (OMEN) y `http://localhost:4000/` (PC-MSI)
- **Procesos PM2:** OMEN `dashboard-global` (`/mnt/d/03_Trabajo/Dashboard_Global/server.js`, online) y MSI `dashboard-msi`.
- **Versionado:** `package.json` sincronizado vía `scripts/sync_version.js`.
- **Credenciales locales (NO versionar):** `.env` en MSI y OMEN con `DISPLAY_API_KEY` para autenticar el endpoint `POST /api/display/mode`.

## 2. Mapa de Arquitectura (Ficheros Clave)

| Ruta | Responsabilidad |
| :--- | :--- |
| `server.js` | Servidor Express 5: estado Git/PM2, sync Git en paralelo, backups, `POST /api/display/mode` y lanzador aislado `POST /api/musica/launch\|stop`. |
| `public/index.html` | Estructura HTML del panel global de proyectos y servicios. |
| `public/js/app.js` | Lógica cliente, tarjetas de proyectos (`Prompter`, `GestionRail`, `Vacaciones`, etc.) y refresco en vivo. |
| `public/css/style.css` | Estilos visuales y tema del dashboard centralizado. |
| `scripts/sync_version.js` | Script de incremento y sincronización de versión (`v1.6.8`). |
| `scripts/git_push.js` | Utilidad de automatización Git para subidas del repositorio. |
| `test_version.js` | Utilidad local de verificación de versión. |
| `package.json` | Dependencias (`express`, `pm2`, `simple-git`, `cors`, `node-notifier`) y versión activa. |
| `.gitignore` | Excluye `.env`, `node_modules/` y ficheros temporales locales. |

## 3. Contratos de Datos y Dependencias Cruzadas

| Colección / Tabla / Endpoint | Dueño de escritura | Quién lo lee | Regla de contrato |
| :--- | :--- | :--- | :--- |
| `GET /api/*` (estado repositorios Git) | `server.js` (`simple-git`) | `public/js/app.js` | Lectura en vivo del estado de repos en `GitHub\` (MSI) y `/mnt/d/03_Trabajo/` (OMEN). |
| `GET /api/*` (estado procesos PM2) | `server.js` (`pm2`) | `public/js/app.js` | Monitorización de procesos PM2 activos en MSI y OMEN sin reiniciar automáticamente. |
| `POST /api/display/mode` | `server.js` (display switch MSI) | Clientes autorizados en MSI | Exige cabecera `X-Api-Key` (`DISPLAY_API_KEY`) y modo en `['internal','extend','clone','external']`. |
| `POST /api/musica/launch`, `POST /api/musica/stop` | `server.js` (lanzador Edge MSI) | `Musica` OMEN / HA | Exige `X-Api-Key` (`DISPLAY_API_KEY`), lista blanca de playlists y perfil aislado `%LOCALAPPDATA%\MusicaMixRemote` sin duplicar ventanas. |
| Endpoints de sincronización Git masiva | `server.js` (`simple-git`) | `public/js/app.js` | Sincronización en paralelo respetando árboles locales con cambios sin commitear. |
| Endpoints de backups | `server.js` | `public/js/app.js` | Gestión de respaldos locales entre PC-MSI y OMEN. |
| Enlace `Prompter` (`http://portatil-omen:8088`) | `server.js`, `public/js/app.js` | Usuario final | Renombrado desde `Prompt_Architect` con icono `fa-wand-magic-sparkles`. |
| Enlaces `Vacaciones`, `GestionRail` y ecosistema | `server.js`, `public/js/app.js` | Usuario final | `Vacaciones` → `https://viajes.staygandia.es`; `GestionRail` (`fa-mug-hot`); sin referencias a `Deberes`. |

## 4. Comandos Operativos Validados

### Validación sintáctica local (solo lectura)

```bash
node --check server.js
node --check public/js/app.js
node --check scripts/sync_version.js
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

- **Autenticación en `/api/display/mode`:** Validar siempre la cabecera `X-Api-Key` contra `DISPLAY_API_KEY` (`.env`) y mantener CORS restringido.
- **Lista blanca estricta de modos:** Permitir exclusivamente `['internal', 'extend', 'clone', 'external']`; prohibido aceptar argumentos libres ni exponer ejecución arbitraria de shell en endpoints HTTP.
- **Integridad del catálogo:** Mantener `Prompter` (`http://portatil-omen:8088`), `Vacaciones` (`https://viajes.staygandia.es`) y `GestionRail`; no reintroducir referencias obsoletas (`Prompt_Architect`, `Deberes`).
- **Cero secretos en Git:** Nunca versionar `.env`, claves API ni tokens locales.
- **Sin reinicios no solicitados:** No reiniciar `dashboard-global` (OMEN) ni `dashboard-msi` (MSI) salvo cambio de código aprobado.

## 6. Estado Actual y Deuda Técnica Abierta

- [x] **AutoSync HA (OMEN `server.js`, 2026-12-14):** Desactivado el `setInterval` automático cada 5 min (`DHCP único desde 2026-12-12`, backup `0600` `/home/roberto/ha_backups/dashboard_global_server.js.bak.20261214_194510`, SHA-256 `5640b7bf...`); el endpoint manual `/api/broadlink/sync` y la lógica de sincronización permanecen intactos.
- [x] `v1.6.8` online en PM2 de MSI (`dashboard-msi`) y OMEN (`dashboard-global`): añadidos `POST /api/musica/launch` y `POST /api/musica/stop` con perfil aislado `%LOCALAPPDATA%\MusicaMixRemote`, lista blanca estricta y verificación en vivo desde OMEN.
- [ ] Valorar integrar en la UI un bloque de actividad reciente leyendo `C:\Users\MSI Roberto\Documents\GitHub\BITACORA_DIARIA.md`.
- [ ] Verificar alineación de URLs de servicios OMEN tras la migración a Ubuntu Server (p. ej. `conciertos`, `Drop`, `Prompter`).
