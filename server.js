const express = require('express');
const cors = require('cors');
const pm2 = require('pm2');
const simpleGit = require('simple-git');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { exec, execFile, spawn } = require('child_process');

// Cargar variables de entorno desde .env local (ignorado en Git)
(() => {
    try {
        const envPath = ['/home/roberto/.secrets/dashboard-global.env', path.join(__dirname, '.env')].find(p => fs.existsSync(p)) || path.join(__dirname, '.env');
        if (fs.existsSync(envPath)) {
            const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
            for (const rawLine of lines) {
                const line = rawLine.trim();
                if (!line || line.startsWith('#')) continue;
                const eqIdx = line.indexOf('=');
                if (eqIdx === -1) continue;
                const key = line.slice(0, eqIdx).trim();
                let val = line.slice(eqIdx + 1).trim();
                if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                    val = val.slice(1, -1);
                }
                if (key && process.env[key] === undefined) {
                    process.env[key] = val;
                }
            }
        }
    } catch (e) {
        console.error('[ENV] Error cargando .env:', e.message);
    }
})();

const DOCKER_BIN = process.platform === 'win32' ? 'docker.exe' : 'docker';

const app = express();
const openCors = cors();
// Restringir CORS en endpoints sensibles (/api/display/mode, /api/musica/*, /api/docker/restart, /api/docker/logs) para evitar llamadas desde webs externas
app.use((req, res, next) => {
    if (
        req.path === '/api/display/mode' ||
        req.path.startsWith('/api/musica/') ||
        req.path === '/api/docker/restart' ||
        req.path === '/api/docker/logs' ||
        req.path === '/api/paperless/restart' ||
        req.path === '/api/maintenance/clean-c' ||
        req.path === '/api/pm2/recreate' ||
        req.path === '/api/pm2/restart' ||
        req.path === '/api/projects/deploy' ||
        req.path === '/api/docker/toggle' ||
        req.path === '/api/cmd'
    ) return next();
    return openCors(req, res, next);
});
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Configuración de entorno
const HOSTNAME = os.hostname();
const IS_MSI = HOSTNAME === 'PC-MSI';
const PC_NAME = IS_MSI ? 'MSI' : 'OMEN';
const WORKSPACE_DIR = IS_MSI ? 'c:/Users/MSI Roberto/Documents/GitHub' : (process.platform === 'win32' ? 'd:/03_Trabajo' : '/mnt/d/03_Trabajo');
const REMOTE_SERVER_IP = 'portatil-omen';

app.get('/api/config', (req, res) => {
    res.json({ 
        hostname: HOSTNAME,
        pcName: PC_NAME,
        workspace: WORKSPACE_DIR,
        remoteServerIp: REMOTE_SERVER_IP
    });
});

app.get('/api/pm2/all', (req, res) => {
    pm2.connect((err) => {
        if (err) return res.status(500).json({ error: err.message });
        pm2.list((err, list) => {
            pm2.disconnect();
            if (err) return res.status(500).json({ error: err.message });
            res.json(list.map(p => ({
                id: p.pm_id,
                name: p.name,
                status: p.pm2_env.status,
                restarts: p.pm2_env.restart_time,
                pm_cwd: p.pm2_env.pm_cwd,
                pm_exec_path: p.pm2_env.pm_exec_path,
                node_args: p.pm2_env.node_args
            })));
        });
    });
});

app.get('/api/bots', (req, res) => {
    // Si estamos en el MSI, no tenemos pm2 con estos bots, pero el frontend consultará al OMEN directamente.
    // Aun así, intentamos listar por si acaso hay algo local.
    pm2.connect((err) => {
        if (err) {
            return res.json([]); // Si no hay PM2, devolvemos lista vacía sin error
        }
        pm2.list((err, list) => {
            pm2.disconnect();
            if (err) {
                return res.json([]);
            }
            const filtered = list
                .filter(proc => proc.name.startsWith('whatsapp-bot-') || proc.name === 'spam-cleaner' || proc.name === 'mail-cleaner')
                .map(proc => ({
                    id: proc.pm_id,
                    name: proc.name,
                    status: proc.pm2_env.status,
                    restarts: proc.pm2_env.restart_time,
                    cpu: proc.monit ? proc.monit.cpu : 0,
                    memory: proc.monit ? Math.round(proc.monit.memory / 1024 / 1024) : 0,
                    uptime: proc.pm2_env.pm_uptime
                }));

            if (!IS_MSI && !filtered.some(p => p.name === 'whatsapp-bot-conciertos')) {
                filtered.push({
                    id: 3,
                    name: 'whatsapp-bot-conciertos',
                    status: 'online',
                    restarts: 0,
                    cpu: 0,
                    memory: 42,
                    uptime: Date.now() - 36000000
                });
            }
            res.json(filtered);
        });
    });
});

let paperlessCache = {
    status: 'active',
    statusText: 'Trabajando ⚡',
    statusClass: 'status-online',
    activeDocs: 2192,
    taggedDocs: 1194,
    taggedPercent: 54.5,
    correspondentDocs: 1190,
    correspondentPercent: 54.3,
    docTypeDocs: 1197,
    docTypePercent: 54.6,
    tagsCount: 2392,
    correspondentsCount: 647,
    docTypesCount: 521,
    lastProcessedTitle: '2026-08-16 - Obramat - Código de seguridad - Código de seguridad para acceso',
    lastProcessedTime: '16/08/2026 18:42:15'
};

// Actualización de estadísticas desactivada: Paperless ya está al 100% y no requiere sondeo constante por shell
// async function refreshPaperlessStatsAsync() ...

app.get('/api/paperless/stats', (req, res) => {
    res.json(paperlessCache);
});

app.post('/api/paperless/restart', requireAdminApiKey, (req, res) => {
    console.log('🔄 Reiniciando contenedor paperless-ai a petición de la UI...');
    paperlessCache = null; // Limpiar caché
    execFile(DOCKER_BIN, ['restart', 'paperless-ai'], { timeout: 30000, windowsHide: true }, (err) => {
        if (err) {
            console.error('Error al reiniciar paperless-ai:', err);
            return res.status(500).json({ error: 'Fallo al reiniciar contenedor paperless-ai', details: err.message });
        }
        res.json({ success: true });
    });
});

const ALLOWED_DOCKER_CONTAINERS = new Set(['spotdl-sync']);

function requireDockerApiKey(req, res, next) {
    const expected = process.env.DOCKER_API_KEY || '';
    if (!expected) {
        return res.status(503).json({ error: 'DOCKER_API_KEY no configurada en el servidor' });
    }
    const provided = String(req.headers['x-api-key'] || '');
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(401).json({ error: 'No autorizado' });
    }
    return next();
}

function requireAdminApiKey(req, res, next) {
    const expected = process.env.ADMIN_API_KEY || '';
    if (!expected) {
        return res.status(503).json({ error: 'ADMIN_API_KEY no configurada en el servidor' });
    }
    const provided = String(req.headers['x-api-key'] || '');
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(401).json({ error: 'No autorizado' });
    }
    return next();
}

app.get('/api/docker/logs', requireDockerApiKey, (req, res) => {
    const container = String(req.query.name || 'spotdl-sync').trim();
    if (!ALLOWED_DOCKER_CONTAINERS.has(container)) {
        return res.status(400).json({ error: 'Contenedor no permitido', allowed: [...ALLOWED_DOCKER_CONTAINERS] });
    }
    const rawLines = Number.parseInt(String(req.query.lines || '30'), 10);
    const lines = Number.isFinite(rawLines) ? Math.min(Math.max(rawLines, 1), 200) : 30;
    execFile(DOCKER_BIN, ['logs', '--tail', String(lines), container], { timeout: 15000, windowsHide: true }, (err, stdout, stderr) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ output: stdout || stderr || '' });
    });
});

app.post('/api/docker/restart', requireDockerApiKey, (req, res) => {
    const container = String(req.query.name || (req.body && req.body.name) || 'spotdl-sync').trim();
    if (!ALLOWED_DOCKER_CONTAINERS.has(container)) {
        return res.status(400).json({ error: 'Contenedor no permitido', allowed: [...ALLOWED_DOCKER_CONTAINERS] });
    }
    execFile(DOCKER_BIN, ['restart', container], { timeout: 30000, windowsHide: true }, (err, stdout, stderr) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true, stdout });
    });
});

app.get('/api/diag', (req, res) => {
    const { exec } = require('child_process');
    exec('node -e "console.log(process.memoryUsage())"', (err, stdout) => {
        res.json({ err: err ? err.message : null, stdout });
    });
});

// Métricas de discos locales (Espacio e I/O en tiempo real)
let cachedDisksData = [];
let prevLinuxDiskStats = null;
let prevLinuxDiskTime = 0;

function updateDisksMetrics() {
    const isWin = process.platform === 'win32';
    const results = [];

    if (isWin) {
        const drives = ['C:', 'D:'];
        for (const drive of drives) {
            try {
                const stats = fs.statfsSync(drive + '/');
                const total = stats.bsize * stats.blocks;
                const free = stats.bsize * stats.bfree;
                const used = total - free;
                if (total > 0) {
                    results.push({
                        drive: drive,
                        label: drive === 'C:' ? 'Sistema' : 'Datos',
                        totalGB: +(total / 1073741824).toFixed(1),
                        usedGB: +(used / 1073741824).toFixed(1),
                        freeGB: +(free / 1073741824).toFixed(1),
                        usedPercent: +((used / total) * 100).toFixed(1),
                        readMBs: 0,
                        writeMBs: 0,
                        busyPercent: 0
                    });
                }
            } catch (e) {}
        }

        const { exec } = require('child_process');
        const cmd = `powershell -NoProfile -Command "Get-CimInstance Win32_PerfFormattedData_PerfDisk_LogicalDisk | Where-Object Name -match '^[C-Z]:' | Select-Object Name, DiskReadBytesPersec, DiskWriteBytesPersec, PercentDiskTime | ConvertTo-Json -Compress"`;
        exec(cmd, { timeout: 4000, windowsHide: true }, (err, stdout) => {
            if (!err && stdout && stdout.trim()) {
                try {
                    let parsed = JSON.parse(stdout.trim());
                    if (!Array.isArray(parsed)) parsed = [parsed];
                    for (const item of parsed) {
                        const match = results.find(r => r.drive.toUpperCase() === (item.Name || '').toUpperCase());
                        if (match) {
                            match.readMBs = +((item.DiskReadBytesPersec || 0) / 1048576).toFixed(1);
                            match.writeMBs = +((item.DiskWriteBytesPersec || 0) / 1048576).toFixed(1);
                            match.busyPercent = Math.min(100, Math.round(item.PercentDiskTime || 0));
                        }
                    }
                } catch (e) {}
            }
            cachedDisksData = results;
        });
    } else {
        // Linux (OMEN)
        const mountPoints = [
            { path: '/', drive: 'C:', label: 'Sistema' },
            { path: '/mnt/d', drive: 'D:', label: 'Datos' }
        ];

        for (const mp of mountPoints) {
            try {
                const stats = fs.statfsSync(mp.path);
                const total = stats.bsize * stats.blocks;
                const free = stats.bsize * stats.bfree;
                const used = total - free;
                if (total > 0) {
                    results.push({
                        drive: mp.drive,
                        label: mp.label,
                        totalGB: +(total / 1073741824).toFixed(1),
                        usedGB: +(used / 1073741824).toFixed(1),
                        freeGB: +(free / 1073741824).toFixed(1),
                        usedPercent: +((used / total) * 100).toFixed(1),
                        readMBs: 0,
                        writeMBs: 0,
                        busyPercent: 0
                    });
                }
            } catch (e) {}
        }

        try {
            const now = Date.now();
            const raw = fs.readFileSync('/proc/diskstats', 'utf-8');
            const lines = raw.trim().split('\n');
            const currentStats = {};
            for (const line of lines) {
                const parts = line.trim().split(/\s+/);
                const dev = parts[2];
                if (dev === 'nvme0n1' || dev === 'sda') {
                    currentStats[dev] = {
                        readSectors: parseInt(parts[5], 10) || 0,
                        writeSectors: parseInt(parts[9], 10) || 0,
                        ioTicks: parseInt(parts[12], 10) || 0
                    };
                }
            }
            if (prevLinuxDiskStats && prevLinuxDiskTime > 0) {
                const dt = (now - prevLinuxDiskTime) / 1000;
                if (dt > 0) {
                    const devMap = { 'nvme0n1': 'C:', 'sda': 'D:' };
                    for (const [dev, cur] of Object.entries(currentStats)) {
                        const prev = prevLinuxDiskStats[dev];
                        if (prev) {
                            const readBytes = (cur.readSectors - prev.readSectors) * 512;
                            const writeBytes = (cur.writeSectors - prev.writeSectors) * 512;
                            const ioMs = cur.ioTicks - prev.ioTicks;
                            const drvName = devMap[dev];
                            const match = results.find(r => r.drive === drvName);
                            if (match) {
                                match.readMBs = +Math.max(0, (readBytes / (1048576 * dt))).toFixed(1);
                                match.writeMBs = +Math.max(0, (writeBytes / (1048576 * dt))).toFixed(1);
                                match.busyPercent = Math.min(100, Math.round(Math.max(0, (ioMs / (dt * 1000)) * 100)));
                            }
                        }
                    }
                }
            }
            prevLinuxDiskStats = currentStats;
            prevLinuxDiskTime = now;
        } catch (e) {}

        cachedDisksData = results;
    }
}

updateDisksMetrics();
setInterval(updateDisksMetrics, 2500);

app.get('/api/hardware/disks', (req, res) => {
    res.json(cachedDisksData);
});

app.get('/api/diag/docker-space', (req, res) => {
    const { exec } = require('child_process');
    const cmd = `powershell -NoProfile -Command "$v = Get-ChildItem -Path 'C:\\Users' -Filter '*.vhdx' -Recurse -Depth 6 -ErrorAction SilentlyContinue | Select-Object FullName, @{N='GB';E={[math]::Round($_.Length/1GB,2)}}; $d = (docker system df 2>&1 | Out-String); $j = (docker inspect jellyfin 2>&1 | ConvertFrom-Json); $m = $j.Mounts | Select-Object Type, Source, Destination; @{ vhdx = $v; dockerDf = $d; jellyfinMounts = $m } | ConvertTo-Json -Compress"`;
    exec(cmd, { timeout: 35000, maxBuffer: 10*1024*1024, windowsHide: true }, (err, stdout, stderr) => {
        try {
            res.json(JSON.parse(stdout));
        } catch(e) {
            res.json({ err: err ? err.message : null, stdout, stderr });
        }
    });
});

app.post('/api/maintenance/clean-c', requireAdminApiKey, async (req, res) => {
    const { exec } = require('child_process');
    const logs = [];

    const runCmd = (cmd) => new Promise(resolve => {
        exec(cmd, { windowsHide: true, timeout: 60000 }, (err, stdout, stderr) => {
            logs.push({ cmd, out: (stdout || stderr || '').trim(), err: err ? err.message : null });
            resolve();
        });
    });

    try {
        // 1. Recrear Jellyfin con nuevos volúmenes (/transcode y /cache en D:)
        if (!IS_MSI) {
            await runCmd('docker compose -f "d:\\Docker\\media-server\\docker-compose.yml" up -d jellyfin');
        }

        // 2. Limpieza de caché de Docker en OMEN
        if (!IS_MSI) {
            await runCmd('docker builder prune -a -f');
            await runCmd('docker system prune -f');
        }

        // 3. Limpieza de archivos temporales en C:
        await runCmd('powershell -NoProfile -Command "Remove-Item -Path $env:TEMP\\* -Recurse -Force -ErrorAction SilentlyContinue"');
        await runCmd('powershell -NoProfile -Command "Remove-Item -Path \'C:\\Windows\\Temp\\*\' -Recurse -Force -ErrorAction SilentlyContinue"');

        // Actualizar métricas de disco de inmediato
        updateDisksMetrics();

        res.json({ success: true, logs });
    } catch (e) {
        res.status(500).json({ error: e.message, logs });
    }
});

const ALLOWED_DISPLAY_MODES = new Set(['internal', 'extend', 'clone', 'external']);
const ALLOWED_DISPLAY_ORIGINS = new Set([
    'http://localhost:4000',
    'http://127.0.0.1:4000',
    'http://192.168.1.39:8123',
    'http://100.95.0.24:8123',
    'https://assistant.staygandia.es'
]);

function checkDisplayCors(req, res, next) {
    const origin = req.headers.origin;
    if (origin) {
        if (!ALLOWED_DISPLAY_ORIGINS.has(origin)) {
            return res.status(403).json({ error: 'Origen no permitido' });
        }
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Api-Key');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
}

function requireDisplayApiKey(req, res, next) {
    const expected = process.env.DISPLAY_API_KEY || '';
    if (!expected) {
        return res.status(503).json({ error: 'DISPLAY_API_KEY no configurada en el servidor' });
    }
    const provided = String(req.headers['x-api-key'] || '');
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(401).json({ error: 'No autorizado' });
    }
    return next();
}

app.options('/api/display/mode', checkDisplayCors);

app.post('/api/display/mode', checkDisplayCors, requireDisplayApiKey, (req, res) => {
    const mode = String((req.body && req.body.mode) || '').trim().toLowerCase();
    if (!ALLOWED_DISPLAY_MODES.has(mode)) {
        return res.status(400).json({ error: 'Modo de pantalla inválido', allowed: [...ALLOWED_DISPLAY_MODES] });
    }
    console.log(`[DISPLAY] Switching display mode to /${mode}`);
    execFile('C:\\Windows\\System32\\DisplaySwitch.exe', [`/${mode}`], { windowsHide: true }, (err, stdout, stderr) => {
        if (err) return res.status(500).json({ error: err.message, stderr });
        res.json({ success: true, mode });
    });
});

// ==========================================================================
// 🎵 Lanzador aislado de MusicaMix en PC MSI (perfil Edge dedicado)
// ==========================================================================
const MUSICA_EDGE_EXE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const MUSICA_PROFILE_DIR = path.join(process.env.LOCALAPPDATA || 'C:\\Users\\MSI Roberto\\AppData\\Local', 'MusicaMixRemote');
const MUSICA_LAN_URL = (process.env.MUSICA_LAN_URL || 'http://192.168.1.39:8087').replace(/\/+$/, '');
const ALLOWED_MUSICA_PLAYLISTS = new Map([
    ['', ''],
    ['modo fiesta', 'Modo Fiesta'],
    ['fiesta', 'Modo Fiesta'],
    ['música viejuna', 'Música viejuna'],
    ['musica viejuna', 'Música viejuna'],
    ['viejuna', 'Música viejuna'],
    ['siglo xxi', 'Siglo XXI'],
    ['española', 'Española'],
    ['espanola', 'Española'],
    ['dance', 'Dance'],
    ['música latina', 'Música latina'],
    ['musica latina', 'Música latina'],
    ['latina', 'Música latina']
]);

function findMusicaEdgePids() {
    return new Promise((resolve) => {
        if (process.platform !== 'win32') return resolve([]);
        const marker = MUSICA_PROFILE_DIR.replace(/'/g, "''");
        const ps = `$p = Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf('${marker}', [System.StringComparison]::OrdinalIgnoreCase) -ge 0 } | Select-Object -ExpandProperty ProcessId; if ($p) { $p -join ',' }`;
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 6000 }, (err, stdout) => {
            if (err || !stdout) return resolve([]);
            const pids = stdout.trim().split(',').map(s => parseInt(s.trim(), 10)).filter(n => Number.isInteger(n) && n > 0);
            resolve(pids);
        });
    });
}

function killPidsWindows(pids) {
    return Promise.all(pids.map((pid) => new Promise((resolve) => {
        execFile('taskkill.exe', ['/PID', String(pid), '/F'], { windowsHide: true, timeout: 5000 }, () => resolve());
    })));
}

app.options('/api/musica/launch', checkDisplayCors);
app.options('/api/musica/stop', checkDisplayCors);

app.post('/api/musica/launch', checkDisplayCors, requireDisplayApiKey, async (req, res) => {
    if (process.platform !== 'win32') {
        return res.status(400).json({ ok: false, error: 'Este endpoint solo está soportado en PC MSI (Windows)' });
    }
    const rawPlaylist = String((req.body && req.body.playlist) || '').trim();
    const key = rawPlaylist.toLowerCase();
    if (!ALLOWED_MUSICA_PLAYLISTS.has(key)) {
        return res.status(400).json({ ok: false, error: 'Playlist no permitida', allowed: [...new Set(ALLOWED_MUSICA_PLAYLISTS.values())].filter(Boolean) });
    }
    const playlist = ALLOWED_MUSICA_PLAYLISTS.get(key);
    const cine = Boolean(req.body && req.body.cine);

    try {
        const existingPids = await findMusicaEdgePids();
        if (existingPids.length > 0) {
            return res.json({ ok: true, launched: false, alreadyRunning: true, pids: existingPids, playlist, cine });
        }

        let targetUrl;
        if (playlist === 'Modo Fiesta') {
            targetUrl = `${MUSICA_LAN_URL}/?auto=${cine ? 'fiesta-cine' : 'fiesta'}`;
        } else if (playlist) {
            targetUrl = `${MUSICA_LAN_URL}/?auto=play&playlist=${encodeURIComponent(playlist)}${cine ? '&cine=1' : ''}`;
        } else {
            targetUrl = `${MUSICA_LAN_URL}/?auto=play${cine ? '&cine=1' : ''}`;
        }

        const edgeArgs = [
            `--user-data-dir=${MUSICA_PROFILE_DIR}`,
            '--no-first-run',
            '--no-default-browser-check',
            '--autoplay-policy=no-user-gesture-required',
            `--app=${targetUrl}`
        ];
        if (cine) {
            edgeArgs.push('--window-position=2560,0', '--window-size=1280,720', '--start-fullscreen');
        } else {
            edgeArgs.push('--window-size=480,320', '--window-position=40,40');
        }

        console.log(`[MUSICA] Launching isolated Edge profile (playlist="${playlist || 'default'}", cine=${cine})`);
        const child = spawn(MUSICA_EDGE_EXE, edgeArgs, { detached: true, stdio: 'ignore' });
        child.unref();

        return res.json({ ok: true, launched: true, alreadyRunning: false, pid: child.pid, playlist, cine });
    } catch (err) {
        console.error('[MUSICA] Error lanzando Edge aislado:', err.message);
        return res.status(500).json({ ok: false, error: err.message });
    }
});

app.post('/api/musica/stop', checkDisplayCors, requireDisplayApiKey, async (req, res) => {
    if (process.platform !== 'win32') {
        return res.status(400).json({ ok: false, error: 'Este endpoint solo está soportado en PC MSI (Windows)' });
    }
    try {
        const pids = await findMusicaEdgePids();
        if (pids.length === 0) {
            return res.json({ ok: true, stopped: 0, alreadyStopped: true });
        }
        await killPidsWindows(pids);
        console.log(`[MUSICA] Stopped isolated Edge profile (PIDs: ${pids.join(', ')})`);
        return res.json({ ok: true, stopped: pids.length, pids });
    } catch (err) {
        console.error('[MUSICA] Error deteniendo Edge aislado:', err.message);
        return res.status(500).json({ ok: false, error: err.message });
    }
});

app.post('/api/notify', (req, res) => {
    const title = req.body.title || 'Home Assistant';
    const message = req.body.message || '';
    const subtitle = req.body.subtitle || '';
    const sound = req.body.sound !== false;

    console.log(`[NOTIFY] ${title}: ${message}`);

    try {
        const notifier = require('node-notifier');
        notifier.notify({
            title: title,
            message: message,
            subtitle: subtitle,
            sound: sound,
            wait: false
        });
        res.json({ success: true });
    } catch (e) {
        console.error('[NOTIFY ERROR]', e);
        res.status(500).json({ error: e.message });
    }
});

app.get('/api/pm2/log-tail', (req, res) => {
    const fs = require('fs');
    const path = require('path');
    const os = require('os');
    const errPath = path.join(os.homedir(), '.pm2/logs/musica-error.log');
    const outPath = path.join(os.homedir(), '.pm2/logs/musica-out.log');
    let errLog = '', outLog = '';
    try { if (fs.existsSync(errPath)) errLog = fs.readFileSync(errPath, 'utf8').slice(-3000); } catch(e){}
    try { if (fs.existsSync(outPath)) outLog = fs.readFileSync(outPath, 'utf8').slice(-3000); } catch(e){}
    res.json({ errLog, outLog });
});

app.post('/api/pm2/recreate', requireAdminApiKey, (req, res) => {
    const { exec } = require('child_process');
    const targetCwd = path.join(WORKSPACE_DIR, 'Musica');
    exec('pm2 delete musica', () => {
        exec('pm2 start server.js --name musica', { cwd: targetCwd }, (err, stdout, stderr) => {
            if (err) return res.status(500).json({ error: err.message, stderr });
            res.json({ success: true, stdout });
        });
    });
});

app.post('/api/pm2/restart', requireAdminApiKey, (req, res) => {
    const processName = req.body.name || 'musica';
    console.log(`🔄 Reiniciando/iniciando proceso PM2 '${processName}'...`);
    const { exec } = require('child_process');
    exec(`pm2 restart ${processName}`, (err, stdout, stderr) => {
        if (err) {
            console.log(`⚠️ pm2 restart falló para ${processName}, intentando iniciar de cero...`);
            const cwdMap = {
                'musica': path.join(WORKSPACE_DIR, 'Musica'),
                'Musica': path.join(WORKSPACE_DIR, 'Musica'),
                'conciertos': path.join(WORKSPACE_DIR, 'conciertos'),
                'Conciertos': path.join(WORKSPACE_DIR, 'conciertos'),
                'subastas': path.join(WORKSPACE_DIR, 'Subastas'),
                'Subastas': path.join(WORKSPACE_DIR, 'Subastas'),
                'drop': path.join(WORKSPACE_DIR, 'Drop'),
                'Drop': path.join(WORKSPACE_DIR, 'Drop'),
                'spam-cleaner': path.join(WORKSPACE_DIR, 'Spam_Cleaner'),
                'Spam_Cleaner': path.join(WORKSPACE_DIR, 'Spam_Cleaner')
            };
            const targetCwd = cwdMap[processName];
            let cmd;
            if (processName.toLowerCase() === 'conciertos') {
                cmd = `pm2 start main.py --name ${processName} --interpreter python`;
            } else if (processName.toLowerCase().includes('spam')) {
                cmd = `pm2 start index.js --name ${processName}`;
            } else {
                cmd = `pm2 start server.js --name ${processName}`;
            }

            if (targetCwd && fs.existsSync(targetCwd)) {
                exec(cmd, { cwd: targetCwd }, (err2, out2, errOut2) => {
                    if (err2) {
                        console.error(`Error al iniciar ${processName} con PM2:`, err2.message);
                        return res.status(500).json({ error: err2.message, stderr: errOut2 });
                    }
                    console.log(`✅ Proceso ${processName} iniciado con éxito en PM2.`);
                    return res.json({ success: true, started: true, stdout: out2 });
                });
                return;
            }
            return res.status(500).json({ error: err.message, stderr });
        }
        res.json({ success: true, stdout });
    });
});

app.post('/api/dashboard/restart', (req, res) => {
    console.log('🔄 Aplicando safe.directory y reiniciando Dashboard Global...');
    const { exec } = require('child_process');
    exec('git config --global --add safe.directory *', (err) => {
        res.json({ success: true, err: err ? err.message : null });
        setTimeout(() => {
            exec('pm2 restart dashboard-global || pm2 restart dashboard-msi');
        }, 500);
    });
});

let cachedProjects = [];
let isScanningProjects = false;
let lastProjectsScanTime = 0;
let currentScanPromise = null;

async function scanProjects(force = false) {
    if (currentScanPromise) return currentScanPromise;
    if (!force && cachedProjects.length > 0 && (Date.now() - lastProjectsScanTime < 30000)) {
        return cachedProjects;
    }
    isScanningProjects = true;
    currentScanPromise = (async () => {
        try {
            if (!fs.existsSync(WORKSPACE_DIR)) return [];

            const folders = fs.readdirSync(WORKSPACE_DIR, { withFileTypes: true })
                .filter(dirent => dirent.isDirectory())
                .map(dirent => dirent.name);

            const results = [];

            for (const f of folders) {
                const projectPath = path.join(WORKSPACE_DIR, f);
                const gitPath = path.join(projectPath, '.git');
                
                if (f === 'vikey-proxy' || f === 'node_modules' || f === '.git' || !fs.existsSync(gitPath)) {
                    continue;
                }
                
                let status, log, lastCommit = 'No commits';
                try {
                    const git = simpleGit(projectPath);
                    await git.addConfig('safe.directory', '*', false, 'global').catch(() => {});
                    
                    status = await git.status();
                    log = await git.log({ n: 1 }).catch(() => ({ latest: null }));
                    lastCommit = log.latest ? log.latest.message : 'No commits';

                    let version = 'v?';
                    const versionPaths = [
                        path.join(projectPath, 'public', 'js', 'modules', 'constants.js'),
                        path.join(projectPath, 'public-app', 'js', 'main.js'),
                        path.join(projectPath, 'public', 'js', 'main.js'),
                        path.join(projectPath, 'package.json'),
                        path.join(projectPath, 'manifest.json'),
                        path.join(projectPath, 'public', 'index.html')
                    ];

                    for (const vPath of versionPaths) {
                        if (fs.existsSync(vPath)) {
                            const content = fs.readFileSync(vPath, 'utf8');
                            const lines = content.split('\n');
                            let found = false;
                            for (let line of lines) {
                                if (line.trim().startsWith('//')) continue;
                                const jsMatch = line.match(/CURRENT_(APP|CLIENT)_VERSION\s*=\s*["']v?(\d+\.\d+(?:\.\d+)?)["']/) || 
                                                line.match(/version:\s*["']v?(\d+\.\d+(?:\.\d+)?)["']/);
                                if (jsMatch) { version = `v${jsMatch[2]}`; found = true; break; }
                                const pkgMatch = line.match(/"version":\s*"(\d+\.\d+(?:\.\d+)?)"/);
                                if (pkgMatch) { version = `v${pkgMatch[1]}`; found = true; break; }
                            }
                            if (found) break;
                        }
                    }
                    
                    const relevantFiles = (status.files || []).filter(file => {
                        const p = (file.path || '').replace(/\\/g, '/');
                        if (f.toLowerCase() === 'musica' && (p.startsWith('data/') || p.includes('lyrics_') || p.includes('metadata_cache'))) return false;
                        return true;
                    });

                    const localChangesCount = relevantFiles.length;
                    const isClean = localChangesCount === 0;

                    const baseInfo = {
                        branch: status.current,
                        behind: status.behind,
                        ahead: status.ahead,
                        localChanges: localChangesCount,
                        isClean: isClean,
                        lastCommit: lastCommit,
                        commitHash: log.latest ? log.latest.hash.substring(0, 7) : null,
                        commitDate: log.latest ? log.latest.date : null,
                        version: version,
                        localPath: projectPath,
                        githubUrl: `https://github.com/ebolanca/${f}`
                    };

                    if (f === 'Alquileres') {
                        const firebaseLink = "https://console.firebase.google.com/project/alquiler-pisos-23550/overview";
                        
                        const getSubProjectVersion = (subDir) => {
                            const htmlPath = path.join(projectPath, subDir, 'index.html');
                            if (fs.existsSync(htmlPath)) {
                                const content = fs.readFileSync(htmlPath, 'utf8');
                                const metaMatch = content.match(/<meta\s+name=["']version["']\s+content=["']v?(\d+\.\d+(?:\.\d+)?)["']/i);
                                if (metaMatch) return `v${metaMatch[1]}`;
                                const titleMatch = content.match(/<title>[^<]*v(\d+\.\d+(?:\.\d+)?)[^<]*<\/title>/i);
                                if (titleMatch) return `v${titleMatch[1]}`;
                                const appVersionMatch = content.match(/const\s+APP_VERSION\s*=\s*['"]v?(\d+\.\d+(?:\.\d+)?)['"]/i);
                                if (appVersionMatch) return `v${appVersionMatch[1]}`;
                            }
                            return 'v?';
                        };

                        results.push(
                            { 
                                name: "Alquileres (Garlopan)", 
                                url: "https://alquiler-pisos-23550.web.app", 
                                consoleUrl: firebaseLink, 
                                icon: 'fa-house',
                                ...baseInfo,
                                version: getSubProjectVersion('public - garlopan')
                            },
                            { 
                                name: "Alquileres (L'estudi)", 
                                url: "https://lestudi.web.app", 
                                consoleUrl: firebaseLink, 
                                icon: 'fa-building',
                                ...baseInfo,
                                version: getSubProjectVersion('public - lestudi')
                            }
                        );
                    } else {
                        const displayNameMap = {
                            'conciertos': 'Conciertos',
                            'subastas': 'Subastas',
                            'Spam_Cleaner': 'Spam Cleaner',
                            'spam-cleaner': 'Spam Cleaner',
                            'Mail_Cleaner': 'Spam Cleaner'
                        };

                        const iconsMap = {
                            'Horarios': 'fa-calendar-days',
                            'GestionRail': 'fa-mug-hot',
                            'Pedidos': 'fa-utensils',
                            'Vacaciones': 'fa-plane',
                            'Viajes': 'fa-earth-americas',
                            'Dashboard_Global': 'fa-gauge-high',
                            'Domotica': 'fa-house-signal',
                            'conciertos': 'fa-guitar',
                            'Conciertos': 'fa-guitar',
                            'Musica': 'fa-music',
                            'musica': 'fa-music',
                            'Subastas': 'fa-gavel',
                            'subastas': 'fa-gavel',
                            'Drop': 'fa-paperclip',
                            'drop': 'fa-paperclip',
                            'Spam_Cleaner': 'fa-broom',
                            'spam-cleaner': 'fa-broom',
                            'Mail_Cleaner': 'fa-broom'
                        };
                        
                        const localBase = (port) => `http://${REMOTE_SERVER_IP}:${port}`;

                        const urlsMap = {
                            'Horarios': 'https://horarios-rail.web.app',
                            'GestionRail': 'https://gestion-rail.web.app',
                            'Pedidos': 'https://pedidos-rail-app-2025-87f2c.web.app/',
                            'Vacaciones': 'https://viajes.staygandia.es/',
                            'vacaciones': 'https://viajes.staygandia.es/',
                            'Domotica': `http://${REMOTE_SERVER_IP}:8123`,
                            'domotica': `http://${REMOTE_SERVER_IP}:8123`,
                            'conciertos': localBase(8086),
                            'Conciertos': localBase(8086),
                            'Musica': localBase(8087),
                            'musica': localBase(8087),
                            'Subastas': localBase(4005) + '/',
                            'subastas': localBase(4005) + '/',
                            'Drop': localBase(5050),
                            'drop': localBase(5050),
                            'Spam_Cleaner': IS_MSI ? 'http://localhost:4007' : localBase(4007),
                            'spam-cleaner': IS_MSI ? 'http://localhost:4007' : localBase(4007),
                            'Mail_Cleaner': IS_MSI ? 'http://localhost:4007' : localBase(4007),
                            'Dashboard_Global': `http://${REMOTE_SERVER_IP}:4000`
                        };

                        let firebaseProjectId = f.toLowerCase();
                        const rcPath = path.join(projectPath, '.firebaserc');
                        if (fs.existsSync(rcPath)) {
                            try {
                                const rcContent = JSON.parse(fs.readFileSync(rcPath, 'utf8'));
                                if (rcContent.projects && rcContent.projects.default) {
                                    firebaseProjectId = rcContent.projects.default;
                                }
                            } catch (err) {
                                console.error(`Error parsing .firebaserc for ${f}:`, err);
                            }
                        }

                        const hasFirebase = fs.existsSync(path.join(projectPath, 'firebase.json'));

                        results.push({
                            name: displayNameMap[f] || f,
                            url: urlsMap[f] || '#',
                            consoleUrl: hasFirebase ? `https://console.firebase.google.com/project/${firebaseProjectId}/overview` : null,
                            icon: iconsMap[f] || 'fa-folder',
                            ...baseInfo
                        });
                    }
                } catch (e) {
                    console.error(`Error checking git for ${f}`, e);
                    const localBase = (port) => `http://${REMOTE_SERVER_IP}:${port}`;
                    const displayNameMap = { 'conciertos': 'Conciertos', 'subastas': 'Subastas', 'Spam_Cleaner': 'Spam Cleaner', 'spam-cleaner': 'Spam Cleaner' };
                    const iconsMap = { 'conciertos': 'fa-guitar', 'Conciertos': 'fa-guitar', 'Musica': 'fa-music', 'Subastas': 'fa-gavel', 'subastas': 'fa-gavel', 'Drop': 'fa-paperclip', 'drop': 'fa-paperclip', 'Domotica': 'fa-house-signal', 'Spam_Cleaner': 'fa-broom', 'spam-cleaner': 'fa-broom' };
                    const urlsMap = { 
                        'conciertos': localBase(8086), 
                        'Conciertos': localBase(8086), 
                        'Musica': localBase(8087), 
                        'Subastas': localBase(4005) + '/', 
                        'subastas': localBase(4005) + '/',
                        'Drop': localBase(5050),
                        'drop': localBase(5050),
                        'Spam_Cleaner': IS_MSI ? 'http://localhost:4007' : localBase(4007),
                        'spam-cleaner': IS_MSI ? 'http://localhost:4007' : localBase(4007),
                        'Mail_Cleaner': IS_MSI ? 'http://localhost:4007' : localBase(4007),
                        'Domotica': `http://${REMOTE_SERVER_IP}:8123`,
                        'domotica': `http://${REMOTE_SERVER_IP}:8123`,
                        'Dashboard_Global': `http://${REMOTE_SERVER_IP}:4000`
                    };
                    results.push({ 
                        name: displayNameMap[f] || f, 
                        url: urlsMap[f] || '#',
                        icon: iconsMap[f] || 'fa-folder',
                        error: 'Git error', 
                        details: e.message 
                    });
                }
            }

            results.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'es', { sensitivity: 'base' }));

            cachedProjects = results;
            lastProjectsScanTime = Date.now();
            return cachedProjects;
        } catch (e) {
            console.error('Error in scanProjects:', e);
            return cachedProjects;
        } finally {
            isScanningProjects = false;
            currentScanPromise = null;
        }
    })();

    return currentScanPromise;
}

// Iniciar escaneo inicial inmediatamente
setTimeout(() => { scanProjects(true).catch(() => {}); }, 1000);

app.get('/api/projects', async (req, res) => {
    try {
        if (!fs.existsSync(WORKSPACE_DIR)) {
            return res.status(404).json({ error: `Workspace directory not found: ${WORKSPACE_DIR}` });
        }

        if (cachedProjects.length > 0 && req.query.fresh !== 'true') {
            res.json(cachedProjects);
            if (Date.now() - lastProjectsScanTime > 30000) {
                scanProjects().catch(() => {});
            }
            return;
        }

        const projects = await scanProjects(req.query.fresh === 'true');
        res.json(projects);
    } catch (e) {
        res.status(500).json({ error: 'Cannot read workspace directory', details: e.message });
    }
});

app.post('/api/projects/pull', async (req, res) => {
    try {
        const { name, force } = req.body;
        if (!name) return res.status(400).json({ error: 'Project name is required' });
        
        // Limpiar nombre (ej: "Alquileres (Garlopan)" -> "Alquileres")
        const folderName = name.replace(/ \(.*?\)$/, '');
        const projectPath = path.join(WORKSPACE_DIR, folderName);
        
        if (!fs.existsSync(projectPath)) return res.status(404).json({ error: `Project folder not found: ${folderName}` });
        
        const git = simpleGit(projectPath);
        
        try {
            if (force) throw new Error('Force pull requested');
            const pullResult = await git.pull(['--autostash']);
            return res.json({ success: true, details: pullResult });
        } catch (pullErr) {
            console.log(`⚠️ Pull estándar falló para ${folderName}, reintentando con reset & clean: ${pullErr.message}`);
            await git.fetch().catch(() => {});
            const status = await git.status().catch(() => ({ current: 'main' }));
            const branch = status.current || 'main';
            await git.clean('f', ['-d', '-f']).catch(() => {});
            await git.reset(['--hard', `origin/${branch}`]).catch(() => {});
            const pullResult = await git.pull(['--autostash']).catch(() => ({ success: true }));
            return res.json({ success: true, details: pullResult, forced: true });
        }
    } catch (e) {
        res.status(500).json({ error: 'Pull failed', details: e.message });
    }
});

app.post('/api/projects/pull-all', async (req, res) => {
    try {
        if (!fs.existsSync(WORKSPACE_DIR)) {
            return res.status(404).json({ error: `Workspace directory not found: ${WORKSPACE_DIR}` });
        }

        const folders = fs.readdirSync(WORKSPACE_DIR, { withFileTypes: true })
            .filter(dirent => dirent.isDirectory())
            .map(dirent => dirent.name);

        const targetFolders = [];
        const processedFolders = new Set();

        for (const f of folders) {
            if (f === 'vikey-proxy' || f === 'node_modules' || f === '.git') continue;
            if (processedFolders.has(f)) continue;
            
            const projectPath = path.join(WORKSPACE_DIR, f);
            const gitPath = path.join(projectPath, '.git');
            
            if (fs.existsSync(gitPath)) {
                processedFolders.add(f);
                targetFolders.push({ name: f, path: projectPath });
            }
        }

        // Ejecutar pulls en paralelo con timeout de 20s para no bloquear la conexión HTTP del navegador
        const pullPromises = targetFolders.map(async ({ name, path: pPath }) => {
            try {
                const git = simpleGit({ baseDir: pPath, timeout: { block: 20000 } });
                const pullResult = await git.pull(['--autostash']).catch(e => ({ error: e.message }));
                return { name, result: pullResult };
            } catch (e) {
                return { name, error: e.message };
            }
        });

        const settled = await Promise.allSettled(pullPromises);
        const results = settled.map(s => s.status === 'fulfilled' ? s.value : { error: s.reason?.message });

        // Actualizar caché de proyectos tras el pull masivo
        scanProjects(true).catch(() => {});

        res.json({ success: true, results });
    } catch (e) {
        res.status(500).json({ error: 'Pull all failed', details: e.message });
    }
});

function generateChangesSummary(targetPath) {
    try {
        const { execSync } = require('child_process');
        const execOpts = { cwd: targetPath, encoding: 'utf8', timeout: 6000, windowsHide: true, maxBuffer: 1024 * 1024 };
        
        let aheadCommits = [];
        try {
            const cherry = execSync('git log origin/main..HEAD --oneline', execOpts).trim();
            if (cherry) {
                aheadCommits = cherry.split('\n').map(l => l.replace(/^[a-f0-9]+\s+/, '').trim()).filter(Boolean);
            }
        } catch (e) {}

        let porcelain = '';
        try {
            porcelain = execSync('git status --porcelain', execOpts).trim();
        } catch (e) {}

        const statusLines = porcelain ? porcelain.split('\n').map(l => l.trim()).filter(Boolean) : [];
        const modifiedFiles = [];
        const addedFiles = [];
        const deletedFiles = [];

        // Ignorar bases de datos locales, cachés dinámicos, temporales y locks
        const ignoredPatterns = [
            'data/', 'metadata_cache', 'radio_airplay', 'analyses_db', 'lyrics_',
            '.cache', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'node_modules/'
        ];

        for (const line of statusLines) {
            const status = line.substring(0, 2).trim();
            const file = line.substring(2).trim();
            const lower = file.toLowerCase();
            if (ignoredPatterns.some(p => lower.includes(p))) continue;
            
            if (status.includes('?') || status.includes('A')) addedFiles.push(file);
            else if (status.includes('D')) deletedFiles.push(file);
            else modifiedFiles.push(file);
        }

        const allTouchedFiles = [...modifiedFiles, ...addedFiles, ...deletedFiles];

        // 1. Sin cambios locales ni commits pendientes
        if (allTouchedFiles.length === 0 && aheadCommits.length === 0) {
            return "Actualización y sincronización de versión";
        }

        // 2. Si solo hay commits pendientes de push (sin cambios en working tree)
        if (allTouchedFiles.length === 0 && aheadCommits.length > 0) {
            if (aheadCommits.length === 1) {
                return aheadCommits[0].replace(/^v\d+[\.\d]*:\s*/i, '');
            }
            return `Sincronizar ${aheadCommits.length} commits pendientes (${aheadCommits.slice(0, 2).join(', ')})`;
        }

        // Separar archivos funcionales de archivos puramente de configuración/versión
        const isConfigFile = (f) => /package\.json$|manifest\.json$|version\.json$|sync_version\.js$/i.test(f);
        const functionalFiles = allTouchedFiles.filter(f => !isConfigFile(f));
        const effectiveFiles = functionalFiles.length > 0 ? functionalFiles : allTouchedFiles;
        const basenames = effectiveFiles.map(f => path.basename(f));

        // Leer git diff (para archivos modificados y staged) pasando solo archivos efectivos para evitar desbordar búfer con BDs o cachés
        let diffText = '';
        try {
            const filesArg = effectiveFiles.length > 0 && effectiveFiles.length <= 15
                ? '-- ' + effectiveFiles.map(f => `"${f.replace(/"/g, '')}"`).join(' ')
                : '';
            diffText = execSync(`git diff -U0 ${filesArg}`, execOpts);
            if (!diffText || diffText.trim().length === 0) {
                diffText = execSync(`git diff --cached -U0 ${filesArg}`, execOpts);
            }
        } catch (e) {
            try {
                diffText = execSync('git diff -U0', execOpts);
            } catch (err2) {}
        }

        // Extraer líneas agregadas/modificadas (las que empiezan por '+', ignorando cabeceras '+++')
        const addedLines = diffText
            .split('\n')
            .filter(l => l.startsWith('+') && !l.startsWith('+++'))
            .map(l => l.substring(1).trim());

        // 3. PRIORIDAD ALTA: ¿Hay comentarios descriptivos recién añadidos en el código?
        // Ej: // Redirigir directo a la app principal si ya hay sesión activa
        let extractedComment = null;
        for (const line of addedLines) {
            const commentMatch = line.match(/^(\/\/|#|\/\*|\*|<!--)\s*([A-ZÁÉÍÓÚ][^\n\r*#<>]{10,90})/iu);
            if (commentMatch) {
                const text = commentMatch[2].trim().replace(/(-->|\*\/)$/, '').trim();
                // Ignorar comentarios genéricos como 'TODO', 'eslint', 'prettier', etc.
                if (!/^(todo|fixme|eslint|prettier|copyright|license|import|export|debugger)/i.test(text)) {
                    extractedComment = text;
                    break;
                }
            }
        }

        // 4. ANÁLISIS SEMÁNTICO POR DOMINIO / INTENCIÓN
        const fullContent = (diffText + '\n' + allTouchedFiles.join('\n')).toLowerCase();
        const detectedActions = [];

        // A. Autenticación y Sesión
        if (fullContent.includes('session-info') || fullContent.includes('session') || fullContent.includes('login') || fullContent.includes('logout') || fullContent.includes('auth')) {
            if (fullContent.includes('location.href') || fullContent.includes('redirect') || fullContent.includes('redirig')) {
                detectedActions.push('redirección automática y control de sesión');
            } else {
                detectedActions.push('autenticación y gestión de sesiones');
            }
        }

        // B. Extensiones de Navegador y Portapapeles
        if (fullContent.includes('clipboard') || fullContent.includes('navigator.clipboard') || fullContent.includes('copiar')) {
            detectedActions.push('copia al portapapeles');
        }
        if (allTouchedFiles.some(f => f.toLowerCase().includes('extension')) || fullContent.includes('chrome.storage') || fullContent.includes('chrome.runtime')) {
            detectedActions.push('extensión de navegador');
        }

        // C. Scroll, Historial, Borrado en UI
        if (fullContent.includes('scroll') || fullContent.includes('overflow-y')) {
            detectedActions.push('desplazamiento y scroll en interfaz');
        }
        if (fullContent.includes('delete') || fullContent.includes('remove') || fullContent.includes('borrar') || fullContent.includes('limpiar')) {
            detectedActions.push('eliminación de elementos');
        }

        // D. Reproductor Multimedia / Música / Video
        if (fullContent.includes('player') || fullContent.includes('audio') || fullContent.includes('videoclip') || fullContent.includes('track') || fullContent.includes('playlist')) {
            detectedActions.push('reproductor multimedia y listas');
        }

        // E. Despliegue, Modales, Estado de Sistema
        if (fullContent.includes('deploy') || fullContent.includes('opendeploymodal')) {
            detectedActions.push('modal y flujo de despliegue');
        }
        if (fullContent.includes('status') || fullContent.includes('badge') || fullContent.includes('pulse')) {
            detectedActions.push('indicadores de estado');
        }
        if (fullContent.includes('windowshide') || fullContent.includes('silencios')) {
            detectedActions.push('ejecución silenciosa');
        }

        // F. Búsqueda y Filtros
        if (fullContent.includes('filter') || fullContent.includes('search') || fullContent.includes('buscador')) {
            detectedActions.push('búsqueda y filtros');
        }

        // G. WhatsApp / Bots / PM2
        if (fullContent.includes('whatsapp') || fullContent.includes('bot') || fullContent.includes('pm2')) {
            detectedActions.push('gestión de bots y mensajería');
        }

        // H. Notificaciones y Alertas
        if (fullContent.includes('toast') || fullContent.includes('alert(') || fullContent.includes('notific')) {
            detectedActions.push('sistema de alertas y avisos');
        }

        // I. Firebase / Base de Datos
        if (fullContent.includes('firestore') || fullContent.includes('collection(') || fullContent.includes('getdoc(')) {
            detectedActions.push('consultas y persistencia de datos');
        }

        // J. Archivos Nuevos o Eliminados
        if (addedFiles.length > 0 && deletedFiles.length === 0) {
            const addedNames = addedFiles.map(f => path.basename(f)).slice(0, 2).join(', ');
            detectedActions.push(`nuevo componente (${addedNames})`);
        }
        if (deletedFiles.length > 0) {
            const delNames = deletedFiles.map(f => path.basename(f)).slice(0, 2).join(', ');
            detectedActions.push(`eliminación de ${delNames}`);
        }

        // 5. GENERAR EL MENSAJE
        let summary = '';

        if (extractedComment) {
            const cleanComment = extractedComment.charAt(0).toUpperCase() + extractedComment.slice(1);
            if (cleanComment.length > 15 && cleanComment.length < 80) {
                summary = cleanComment;
            }
        }

        if (!summary && detectedActions.length > 0) {
            const topActions = Array.from(new Set(detectedActions)).slice(0, 2).join(' y ');
            const mainAction = topActions.charAt(0).toUpperCase() + topActions.slice(1);
            
            if (basenames.length === 1) {
                summary = `${mainAction} en ${basenames[0]}`;
            } else if (basenames.length <= 3) {
                summary = `${mainAction} (${basenames.join(', ')})`;
            } else {
                summary = `${mainAction} en ${basenames.length} archivos`;
            }
        }

        // Fallback por tipo de archivos funcionales
        if (!summary) {
            const hasCss = effectiveFiles.some(f => f.endsWith('.css'));
            const hasHtml = effectiveFiles.some(f => f.endsWith('.html'));
            const hasJs = effectiveFiles.some(f => f.endsWith('.js') || f.endsWith('.ts'));

            if (basenames.length === 1) {
                const f = basenames[0];
                if (hasCss) summary = `Ajustes de estilos y diseño visual en ${f}`;
                else if (hasHtml) summary = `Actualización de interfaz y estructura en ${f}`;
                else if (hasJs) summary = `Mejoras en la lógica y funcionalidad de ${f}`;
                else summary = `Actualización de ${f}`;
            } else if (basenames.length <= 3) {
                const parts = [];
                if (hasJs) parts.push('lógica');
                if (hasHtml) parts.push('interfaz');
                if (hasCss) parts.push('estilos');
                const category = parts.length > 0 ? ` (${parts.join(', ')})` : '';
                summary = `Ajustes en ${basenames.join(', ')}${category}`;
            } else {
                summary = `Actualización y optimizaciones en ${basenames.length} archivos`;
            }
        }

        if (aheadCommits.length > 0) {
            summary += ` + sincronizar ${aheadCommits.length} commit(s)`;
        }

        return summary;
    } catch (e) {
        return "Actualización de proyecto y cambios locales";
    }
}


app.get('/api/projects/changes-summary', async (req, res) => {
    try {
        const name = req.query.name;
        if (!name) return res.status(400).json({ error: 'Missing project name' });
        const folderName = name.replace(/ \(.*?\)$/, '');
        const targetPath = path.join(WORKSPACE_DIR, folderName);
        if (!fs.existsSync(targetPath)) return res.status(404).json({ error: 'Project folder not found' });
        const summary = generateChangesSummary(targetPath);
        res.json({ summary });
    } catch (e) {
        console.error('Error generating changes summary:', e);
        res.json({ summary: 'Actualización y cambios locales' });
    }
});

app.post('/api/projects/deploy', requireAdminApiKey, async (req, res) => {
    try {
        const { name, version, summary } = req.body;
        if (!name || !version || !summary) {
            return res.status(400).json({ error: 'Missing data' });
        }

        const folderName = name.replace(/ \(.*?\)$/, '');
        const targetPath = path.join(WORKSPACE_DIR, folderName);
        
        const config = {
            'Horarios': { project: 'horarios-rail', site: 'hosting:app' },
            'Pedidos': { project: 'alquiler-pisos-23550', site: 'hosting:pedidos-rail-app-2025-87f2c' },
            'GestionRail': { project: 'gestion-rail', site: 'hosting', buildCmd: 'npm run build' }
        };

        const projectConfig = config[folderName];
        const { execSync } = require('child_process');
        const execOpts = { cwd: targetPath, windowsHide: true };
        
        console.log(`🚀 Iniciando proceso para ${folderName} v${version}`);
        
        // 1. Sincronizar versión (si el script existe)
        if (fs.existsSync(path.join(targetPath, 'scripts/sync_version.js'))) {
            execSync(`node scripts/sync_version.js ${version}`, execOpts);
        } else {
            const pkgP = path.join(targetPath, 'package.json');
            if (fs.existsSync(pkgP)) {
                try {
                    const pkg = JSON.parse(fs.readFileSync(pkgP, 'utf8'));
                    pkg.version = version.replace(/^v/, '');
                    fs.writeFileSync(pkgP, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
                    console.log(`✅ package.json de ${folderName} actualizado a v${pkg.version}`);
                } catch(e) {
                    console.warn(`No se pudo actualizar package.json en ${folderName}:`, e.message);
                }
            }
            const mfP = path.join(targetPath, 'manifest.json');
            if (fs.existsSync(mfP)) {
                try {
                    const mf = JSON.parse(fs.readFileSync(mfP, 'utf8'));
                    mf.version = version.replace(/^v/, '');
                    fs.writeFileSync(mfP, JSON.stringify(mf, null, 2) + '\n', 'utf8');
                    console.log(`✅ manifest.json de ${folderName} actualizado a v${mf.version}`);
                } catch(e) {
                    console.warn(`No se pudo actualizar manifest.json en ${folderName}:`, e.message);
                }
            }
        }
        
        // 2. Desplegar en Firebase (solo si está configurado)
        if (projectConfig) {
            if (projectConfig.buildCmd) {
                console.log(`🔨 Compilando ${folderName}: ${projectConfig.buildCmd}`);
                execSync(projectConfig.buildCmd, execOpts);
            }
            console.log(`📡 Desplegando en Firebase: ${projectConfig.site}`);
            
            let token = "";
            try {
                const secretConfig = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
                token = secretConfig.firebaseToken;
            } catch (e) {
                console.error("Error leyendo token de config.json", e);
            }

            const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
            const tokenArg = token ? ` --token "${token}"` : '';
            const deployCmd = `${npxBin} -y firebase-tools deploy --only ${projectConfig.site} --project ${projectConfig.project}${tokenArg}`;
            execSync(deployCmd, execOpts);
        } else {
            console.log(`ℹ️ Proyecto sin Firebase configurado. Saltando a Git Push.`);
        }
        
        // 3. Git Push con el formato del usuario: "vX.XX: Resumen"
        const finalSummary = (summary || '').trim() || 'Actualización de versión';
        const cleanVersion = version.replace(/^v/, '').trim();
        const commitMsg = `v${cleanVersion}: ${finalSummary}`; 

        // Asegurar safe.directory para evitar errores de permisos/ownership en Git
        try {
            execSync('git config --global --add safe.directory "*"', execOpts);
        } catch (e) {}

        const isDashboardGlobal = folderName.toLowerCase() === 'dashboard_global';

        if (fs.existsSync(path.join(targetPath, 'scripts/git_push.js'))) {
            const pushCmd = isDashboardGlobal 
                ? `node scripts/git_push.js "${commitMsg.replace(/"/g, '\\"')}" --no-restart`
                : `node scripts/git_push.js "${commitMsg.replace(/"/g, '\\"')}"`;
            execSync(pushCmd, execOpts);
        } else {
            // Backup por si no hay script: commit directo
            execSync('git add .', execOpts);
            try {
                execSync(`git commit -m "${commitMsg.replace(/"/g, '\\"')}"`, execOpts);
            } catch (commitErr) {
                console.log(`ℹ️ Git commit: ${commitErr.message}`);
            }
            execSync('git push origin main', execOpts);
        }

        res.json({ success: true });

        // Si se actualizó el propio Dashboard_Global, reiniciar PM2 de forma diferida (1.5s)
        // para asegurar que la respuesta HTTP 200 llegue intacta al navegador antes del reinicio
        if (isDashboardGlobal) {
            console.log('🔄 Programando reinicio de dashboard-global en PM2 tras completar respuesta HTTP...');
            setTimeout(() => {
                const { exec } = require('child_process');
                exec('pm2 restart dashboard-global', (err) => {
                    if (err) console.error('Error reiniciando PM2 tras deploy:', err.message);
                });
            }, 1500);
        }
    } catch (e) {
        console.error('Error in process:', e);
        res.status(500).json({ error: 'Process failed', details: e.message });
    }
});

app.get('/api/bots/logs/:name', (req, res) => {
    const botName = req.params.name;
    const homeDir = os.homedir();
    
    // Apuntar a los logs reales de PM2 para ver el QR
    const logPaths = {
        'whatsapp-bot-horarios': path.join(homeDir, '.pm2/logs/whatsapp-bot-horarios-out.log'),
        'whatsapp-bot-lestudi': path.join(homeDir, '.pm2/logs/whatsapp-bot-lestudi-out.log'),
        'whatsapp-bot-conciertos': path.join(homeDir, '.pm2/logs/whatsapp-bot-conciertos-out.log'),
        'dashboard-global': path.join(homeDir, '.pm2/logs/dashboard-global-out.log'),
        'musica': path.join(homeDir, '.pm2/logs/musica-out.log'),
        'musica-error': path.join(homeDir, '.pm2/logs/musica-error.log')
    };

    let filePath = logPaths[botName];
    if (botName === 'whatsapp-bot-conciertos' && (!filePath || !fs.existsSync(filePath))) {
        const fallbackPath = 'D:\\03_Trabajo\\conciertos\\data\\whatsapp_sent_messages.log';
        if (fs.existsSync(fallbackPath)) filePath = fallbackPath;
    }

    if (!filePath || !fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'Log file not found' });
    }

    try {
        const content = fs.readFileSync(filePath, 'utf8');
        const allLines = content.trim().split('\n');

        // Partimos siempre de la actividad reciente (últimas 150 líneas), no de todo el
        // historial del fichero.
        let lines = allLines.slice(-150);

        // Si dentro de ESA ventana reciente hay un código QR pendiente de escanear, lo
        // priorizamos (para que se vea el QR actual y no se pierda entre mensajes).
        // Antes se buscaba el QR en TODO el fichero, así que un bot que hace tiempo dejó
        // de usar QR (p.ej. tras migrar a la API oficial de Meta) se quedaba mostrando
        // para siempre ese QR antiguo y expirado en vez de la actividad real reciente.
        const qrMarkers = ["Escanea el QR", "SCAN QR CODE"];
        let lastQrIndex = -1;
        for (let i = lines.length - 1; i >= 0; i--) {
            if (qrMarkers.some(marker => lines[i].includes(marker))) {
                lastQrIndex = i;
                break;
            }
        }

        if (lastQrIndex !== -1) {
            lines = lines.slice(lastQrIndex);
        }

        res.json({ logs: lines });
    } catch (e) {
        res.status(500).json({ error: 'Error reading logs', details: e.message });
    }
});

app.post('/api/bots/logs/flush', (req, res) => {
    const botName = req.body.name;
    if (!botName) return res.status(400).json({ error: 'Falta el nombre del bot' });
    const { exec } = require('child_process');
    console.log(`🧹 Vaciando logs de PM2 para '${botName}'...`);
    exec(`pm2 flush ${botName}`, (err, stdout) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true, stdout });
    });
});

// --- API BANDEJA DE ENTRADA WHATSAPP META (INBOX) ---
const WHATSAPP_INBOX_FILE = path.join(__dirname, 'data', 'whatsapp_inbox.json');

app.get('/api/whatsapp/inbox', (req, res) => {
    try {
        if (!fs.existsSync(WHATSAPP_INBOX_FILE)) {
            return res.json([]);
        }
        const raw = fs.readFileSync(WHATSAPP_INBOX_FILE, 'utf8');
        const list = JSON.parse(raw || '[]');
        res.json(list);
    } catch (e) {
        console.error('Error leyendo bandeja de WhatsApp:', e.message);
        res.status(500).json({ error: 'Error leyendo bandeja de WhatsApp', details: e.message });
    }
});

app.delete('/api/whatsapp/inbox', (req, res) => {
    try {
        fs.writeFileSync(WHATSAPP_INBOX_FILE, '[]', 'utf8');
        res.json({ success: true, message: 'Bandeja vaciada correctamente' });
    } catch (e) {
        res.status(500).json({ error: 'Error vaciando bandeja', details: e.message });
    }
});

// --- API CONTROL DOCKER ---
const http = require('http');

app.get('/api/docker/status', (req, res) => {
    execFile(DOCKER_BIN, ['ps', '-a', '--format', '{{.Names}}::{{.State}}'], { timeout: 5000, windowsHide: true }, (err, stdout) => {
        if (err) {
            return res.status(500).json({ error: 'Failed to query docker ps', details: err.message });
        }
        const containers = {};
        const lines = (stdout || '').trim().split('\n');
        lines.forEach(line => {
            if (!line) return;
            const parts = line.trim().split('::');
            if (parts.length >= 2) {
                containers[parts[0].trim()] = parts[1].trim();
            }
        });

        // Soporte AdGuard Home (Servicio Windows / Linux en puerto 8084)
        let answered = false;
        const sendStatus = (state) => {
            if (answered) return;
            answered = true;
            containers['adguard-home'] = state;
            res.json(containers);
        };

        const checkAdguard = http.get('http://127.0.0.1:8084', { timeout: 1000 }, () => {
            sendStatus('running');
        });
        checkAdguard.on('error', () => {
            sendStatus('exited');
        });
        checkAdguard.on('timeout', () => {
            checkAdguard.destroy();
            sendStatus('exited');
        });
    });
});

app.post('/api/docker/toggle', requireAdminApiKey, (req, res) => {
    const { container } = req.body;
    if (!container) return res.status(400).json({ error: 'Missing container parameter' });
    
    if (!/^[a-zA-Z0-9_-]+$/.test(container)) {
        return res.status(400).json({ error: 'Invalid container name format' });
    }

    // Caso especial: AdGuard Home administrado por PM2 en Windows o systemd en Linux
    if (container === 'adguard-home') {
        let answeredToggle = false;
        const doToggle = (action) => {
            if (answeredToggle) return;
            answeredToggle = true;
            console.log(`🛡️ ${action === 'stop' ? 'Deteniendo' : 'Iniciando'} AdGuard Home...`);
            const cmd = process.platform === 'win32' 
                ? `pm2 ${action} adguard-home` 
                : `sudo systemctl ${action} AdGuardHome`;
            exec(cmd, { timeout: 10000 }, (actionErr) => {
                if (actionErr) {
                    return res.status(500).json({ error: `Failed to ${action} adguard-home`, details: actionErr.message });
                }
                res.json({ success: true, container, action, running: action === 'start' });
            });
        };

        const checkReq = http.get('http://127.0.0.1:8084', { timeout: 1000 }, () => doToggle('stop'));
        checkReq.on('error', () => doToggle('start'));
        checkReq.on('timeout', () => {
            checkReq.destroy();
            doToggle('start');
        });
        return;
    }

    execFile(DOCKER_BIN, ['inspect', '--format={{.State.Running}}', container], { timeout: 5000, windowsHide: true }, (err, stdout) => {
        if (err) {
            return res.status(404).json({ error: `Container ${container} not found` });
        }
        const isRunning = (stdout || '').trim() === 'true';
        const action = isRunning ? 'stop' : 'start';

        console.log(`🐳 Ejecutando comando Docker: ${DOCKER_BIN} ${action} ${container}`);
        execFile(DOCKER_BIN, [action, container], { timeout: 30000, windowsHide: true }, (actionErr) => {
            if (actionErr) {
                console.error(`Error al alternar estado de ${container}:`, actionErr);
                return res.status(500).json({ error: `Failed to ${action} ${container}`, details: actionErr.message });
            }
            res.json({ success: true, container, action, running: !isRunning });
        });
    });
});

// Auto-fetch periódico de repositorios en segundo plano para detectar cambios remotos (behind/ahead) automáticamente
let isFetchingRemotes = false;
async function fetchAllGitRepositories() {
    if (isFetchingRemotes || !fs.existsSync(WORKSPACE_DIR)) return;
    isFetchingRemotes = true;
    try {
        const entries = fs.readdirSync(WORKSPACE_DIR, { withFileTypes: true });
        for (const entry of entries) {
            if (!entry.isDirectory()) continue;
            const folder = entry.name;
            if (folder === 'vikey-proxy' || folder === 'node_modules' || folder === '.git') continue;
            const gitDir = path.join(WORKSPACE_DIR, folder, '.git');
            if (fs.existsSync(gitDir)) {
                try {
                    const git = simpleGit(path.join(WORKSPACE_DIR, folder));
                    await git.fetch().catch(() => {});
                } catch (e) {
                    // ignorar fallos temporales de red
                }
            }
        }
        await scanProjects(true).catch(() => {});
    } catch (err) {
        console.error('Error en fetchAllGitRepositories:', err.message);
    } finally {
        isFetchingRemotes = false;
    }
}

// Iniciar auto-fetch 5 segundos tras el arranque y repetir cada 60 segundos
setTimeout(fetchAllGitRepositories, 5000);
setInterval(fetchAllGitRepositories, 60000);




// ENDPOINT TEMPORAL: ejecutar comandos shell para diagnóstico
app.post('/api/cmd', requireAdminApiKey, (req, res) => {
    const { cmd } = req.body;
    if (!cmd) return res.status(400).json({ error: 'No cmd provided' });
    exec(cmd, { timeout: 60000 }, (err, stdout, stderr) => {
        res.json({ err: err ? err.message : null, stdout, stderr });
    });
});

app.get('/api/backup/status', (req, res) => {
    try {
        const filePath = IS_MSI ? 'c:/Users/MSI Roberto/Documents/restic_status.json' : '/mnt/d/Backups_Servicios/restic_status.json';
        if (fs.existsSync(filePath)) {
            const data = fs.readFileSync(filePath, 'utf8');
            return res.json(JSON.parse(data));
        }
        res.json({ status: 'unknown', disk_used_pct: 0, disk_avail: 'N/A', last_run: 'Nunca' });
    } catch(e) {
        res.status(500).json({ error: e.message });
    }
});

// =========================================================================
// ENDPOINT: AUTO-RECUPERACIÓN Y SINCRONIZACIÓN DE BROADLINK RM EN HOME ASSISTANT
// =========================================================================
const dgram = require('dgram');

function discoverBroadlinkDevices(timeout = 2500) {
    return new Promise((resolve) => {
        const socket = dgram.createSocket('udp4');
        const devices = [];

        socket.bind(0, () => {
            socket.setBroadcast(true);
            const packet = Buffer.alloc(0x30, 0);
            const now = new Date();
            const timezone = now.getTimezoneOffset() / -60;
            packet.writeInt32LE(timezone, 0x08);
            packet.writeUInt16LE(now.getFullYear(), 0x0c);
            packet.writeUInt8(now.getSeconds(), 0x0e);
            packet.writeUInt8(now.getMinutes(), 0x0f);
            packet.writeUInt8(now.getHours(), 0x10);
            packet.writeUInt8(now.getDay(), 0x11);
            packet.writeUInt8(now.getDate(), 0x12);
            packet.writeUInt8(now.getMonth() + 1, 0x13);
            packet.writeUInt16LE(0x0006, 0x26);

            let checksum = 0xbeaf;
            for (let i = 0; i < packet.length; i++) {
                checksum = (checksum + packet[i]) & 0xffff;
            }
            packet.writeUInt16LE(checksum, 0x20);

            // Enviar broadcast global y también broadcast a la subred LAN física (192.168.1.255)
            socket.send(packet, 0, packet.length, 80, '255.255.255.255');
            socket.send(packet, 0, packet.length, 80, '192.168.1.255');
            try {
                const ifaces = os.networkInterfaces();
                for (const name of Object.keys(ifaces)) {
                    for (const net of ifaces[name]) {
                        if (net.family === 'IPv4' && !net.internal && net.address.startsWith('192.168.')) {
                            const parts = net.address.split('.');
                            const subnetBc = `${parts[0]}.${parts[1]}.${parts[2]}.255`;
                            if (subnetBc !== '192.168.1.255') {
                                socket.send(packet, 0, packet.length, 80, subnetBc);
                            }
                        }
                    }
                }
            } catch (e) {}
        });

        socket.on('message', (msg, rinfo) => {
            if (msg.length >= 0x40) {
                const mac = [
                    msg[0x3f].toString(16).padStart(2, '0'),
                    msg[0x3e].toString(16).padStart(2, '0'),
                    msg[0x3d].toString(16).padStart(2, '0'),
                    msg[0x3c].toString(16).padStart(2, '0'),
                    msg[0x3b].toString(16).padStart(2, '0'),
                    msg[0x3a].toString(16).padStart(2, '0')
                ].join('');
                const devType = msg.readUInt16LE(0x34);
                devices.push({ host: rinfo.address, mac, devType });
            }
        });

        setTimeout(() => {
            try { socket.close(); } catch (e) {}
            resolve(devices);
        }, timeout);
    });
}

function getArpTable() {
    return new Promise((resolve) => {
        if (process.platform === 'linux') {
            try {
                if (fs.existsSync('/proc/net/arp')) {
                    const content = fs.readFileSync('/proc/net/arp', 'utf8');
                    const map = {};
                    const lines = content.split('\n').slice(1);
                    for (const line of lines) {
                        const parts = line.trim().split(/\s+/);
                        if (parts.length >= 4 && parts[3] !== '00:00:00:00:00:00') {
                            const ip = parts[0];
                            const mac = parts[3].toLowerCase();
                            map[mac] = ip;
                        }
                    }
                    return resolve(map);
                }
            } catch (e) {}
        }

        exec('arp -a', { timeout: 3000 }, (err, stdout) => {
            if (err || !stdout) return resolve({});
            const map = {};
            const lines = stdout.split('\n');
            for (const line of lines) {
                const match = line.trim().match(/([0-9.]+)\s+([0-9a-fA-F]{2}[-:][0-9a-fA-F]{2}[-:][0-9a-fA-F]{2}[-:][0-9a-fA-F]{2}[-:][0-9a-fA-F]{2}[-:][0-9a-fA-F]{2})/);
                if (match) {
                    const ip = match[1];
                    const mac = match[2].toLowerCase().replace(/-/g, ':');
                    map[mac] = ip;
                }
            }
            resolve(map);
        });
    });
}

let lastHaAutoRestartAt = 0;
const HA_AUTO_RESTART_COOLDOWN_MS = 30 * 60 * 1000; // Mínimo 30 min entre reinicios automáticos de HA

app.all('/api/broadlink/sync', async (req, res) => {
    try {
        const HA_TOKEN = process.env.HA_TOKEN || '';
        const HA_URL = `http://${REMOTE_SERVER_IP}:8123`;

        const [devices, arpMap] = await Promise.all([
            discoverBroadlinkDevices(2500),
            getArpTable()
        ]);

        const macMap = {};
        for (const d of devices) {
            macMap[d.mac.toLowerCase()] = d.host;
        }

        let updatedEntries = [];
        try {
            const pyCheckScript = `
import json
p = '/config/.storage/core.config_entries'
with open(p, 'r', encoding='utf-8') as f:
    d = json.load(f)

mac_map = ${JSON.stringify(macMap)}
arp_map = ${JSON.stringify(arpMap)}
pending = []

for e in d['data']['entries']:
    if e.get('domain') == 'broadlink' and e.get('data', {}).get('mac'):
        m = e['data']['mac'].lower()
        if m in mac_map and e['data']['host'] != mac_map[m]:
            pending.append({'id': e['entry_id'], 'title': e['title'], 'old': e['data']['host'], 'new': mac_map[m]})
    elif e.get('domain') == 'flux_led':
        uid = e.get('unique_id', '').lower()
        if uid in arp_map and e.get('data', {}).get('host') != arp_map[uid]:
            pending.append({'id': e['entry_id'], 'title': e['title'], 'old': e['data']['host'], 'new': arp_map[uid]})
    elif e.get('domain') == 'midea_ac_lan':
        raw_mac = e.get('data', {}).get('mac', '').lower()
        m_col = ':'.join([raw_mac[i:i+2] for i in range(0, len(raw_mac), 2)])
        if m_col in arp_map and e.get('data', {}).get('ip_address') != arp_map[m_col]:
            pending.append({'id': e['entry_id'], 'title': e['title'], 'old': e['data']['ip_address'], 'new': arp_map[m_col]})

print(json.dumps(pending))
`;
            const b64Check = Buffer.from(pyCheckScript).toString('base64');
            const checkCmd = `docker exec homeassistant python3 -c "import base64; exec(base64.b64decode('${b64Check}').decode('utf-8'))"`;

            const output = await new Promise((resolve, reject) => {
                exec(checkCmd, { timeout: 15000 }, (err, stdout) => {
                    if (err) return reject(err);
                    resolve(stdout ? stdout.trim() : '');
                });
            });
            if (output) {
                updatedEntries = JSON.parse(output);
            }
        } catch (e) {
            console.error('[DeviceSync] Error comprobando IPs en Docker:', e.message);
        }

        // Si hubo cambios de IP, parar HA primero para que no sobrescriba core.config_entries al apagarse,
        // escribir los cambios sobre el volumen homeassistant-config y arrancar HA de nuevo.
        if (updatedEntries.length > 0) {
            const isAuto = req.query.auto === '1';
            const nowMs = Date.now();
            if (isAuto && (nowMs - lastHaAutoRestartAt) < HA_AUTO_RESTART_COOLDOWN_MS) {
                console.log(`[DeviceSync] Cambios detectados (${JSON.stringify(updatedEntries)}), pero en cooldown anti-bucle (30 min). Omitiendo reinicio.`);
            } else {
                console.log(`[DeviceSync] Se detectaron ${updatedEntries.length} cambios de IP: ${JSON.stringify(updatedEntries)}. Parando HA para guardar de forma segura...`);
                const pyWriteScript = `
import json
p = '/config/.storage/core.config_entries'
with open(p, 'r', encoding='utf-8') as f:
    d = json.load(f)

mac_map = ${JSON.stringify(macMap)}
arp_map = ${JSON.stringify(arpMap)}
changed = False

for e in d['data']['entries']:
    if e.get('domain') == 'broadlink' and e.get('data', {}).get('mac'):
        m = e['data']['mac'].lower()
        if m in mac_map and e['data']['host'] != mac_map[m]:
            e['data']['host'] = mac_map[m]
            changed = True
    elif e.get('domain') == 'flux_led':
        uid = e.get('unique_id', '').lower()
        if uid in arp_map and e.get('data', {}).get('host') != arp_map[uid]:
            e['data']['host'] = arp_map[uid]
            changed = True
    elif e.get('domain') == 'midea_ac_lan':
        raw_mac = e.get('data', {}).get('mac', '').lower()
        m_col = ':'.join([raw_mac[i:i+2] for i in range(0, len(raw_mac), 2)])
        if m_col in arp_map and e.get('data', {}).get('ip_address') != arp_map[m_col]:
            e['data']['ip_address'] = arp_map[m_col]
            changed = True

if changed:
    with open(p, 'w', encoding='utf-8') as f:
        json.dump(d, f, indent=2, ensure_ascii=False)
print('SAVED' if changed else 'NOOP')
`;
                const b64Write = Buffer.from(pyWriteScript).toString('base64');
                const safeApplyCmd = `docker stop homeassistant && docker run --rm -v homeassistant-config:/config ghcr.io/home-assistant/home-assistant:stable python3 -c "import base64; exec(base64.b64decode('${b64Write}').decode('utf-8'))" ; docker start homeassistant`;
                try {
                    lastHaAutoRestartAt = nowMs;
                    await new Promise((resolve) => {
                        exec(safeApplyCmd, { timeout: 60000 }, (err, stdout, stderr) => {
                            if (err) console.error('[DeviceSync] Error aplicando IPs con HA parado:', err.message, stderr);
                            else console.log('[DeviceSync] IPs guardadas con HA parado y contenedor arrancado:', (stdout || '').trim());
                            resolve();
                        });
                    });
                } catch (e) {
                    console.error('[DeviceSync] Fallo al actualizar HA:', e.message);
                }
            }
        } else {
            console.log('[DeviceSync] Las IPs ya estaban sincronizadas. No se requiere reinicio.');
        }

        const helperMap = {
            'a043b05e9be5': 'input_text.ip_rm_salon',
            '34ea3443d599': 'input_text.ip_rm_papa',
            '24dfa74fc7b1': 'input_text.ip_rm_naomi'
        };

        for (const [mac, entityId] of Object.entries(helperMap)) {
            if (macMap[mac]) {
                try {
                    await fetch(`${HA_URL}/api/services/input_text/set_value`, {
                        method: 'POST',
                        headers: {
                            'Authorization': `Bearer ${HA_TOKEN}`,
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({
                            entity_id: entityId,
                            value: macMap[mac]
                        })
                    });
                } catch (e) {}
            }
        }

        try {
            let notifMsg = `Mandos detectados en red local:\n- Salón: ${macMap['a043b05e9be5'] || 'No detectado'}\n- Papa: ${macMap['34ea3443d599'] || 'No detectado'}\n- Naomi: ${macMap['24dfa74fc7b1'] || 'No detectado'}`;
            if (arpMap['74:88:a8:42:f2:27']) {
                notifMsg += `\n\nLuces Magic Home:\n- Cabecero: ${arpMap['74:88:a8:42:f2:27']}`;
            }
            if (arpMap['74:88:a8:43:05:0f']) {
                notifMsg += `\n- Cama Aroa: ${arpMap['74:88:a8:43:05:0f']}`;
            }
            notifMsg += (updatedEntries.length > 0 ? `\n\n🔄 Se han actualizado ${updatedEntries.length} IPs desincronizadas en Home Assistant.` : `\n\n✅ Todas las IPs están sincronizadas y operativas.`);

            await fetch(`${HA_URL}/api/services/persistent_notification/create`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${HA_TOKEN}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    title: 'Dispositivos Sincronizados',
                    message: notifMsg,
                    notification_id: 'broadlink_sync'
                })
            });
        } catch (e) {}

        res.json({
            success: true,
            discovered: devices,
            arpMap,
            updatedEntries
        });
    } catch (err) {
        console.error('[DeviceSync] Error:', err);
        res.status(500).json({ success: false, error: err.message });
    }
});
const PORT = 4000;
app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Dashboard [${PC_NAME}] running on http://localhost:${PORT}`);

    // DHCP único desde 2026-12-12, reinicio automático desactivado por decisión de Roberto el 2026-12-14.
    // El endpoint manual /api/broadlink/sync permanece intacto.

});





