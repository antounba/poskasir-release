// File: pos-backend/controllers/updateController.js
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const db = require('../config/db');
const { performBackupData } = require('./systemController');
const { runMigrations, getMigrationStatus } = require('../utils/migrationRunner');

const BACKEND_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(BACKEND_ROOT, '..');
const DEFAULT_FRONTEND_DIST = path.resolve(REPO_ROOT, 'pos-app', 'dist');

const DEFAULT_RELEASE_REPO = 'antounba/poskasir-release';
const DEFAULT_MANIFEST_URL = 'https://raw.githubusercontent.com/antounba/poskasir-release/main/manifest.json';

const PROTECTED_TOP_DIRS = new Set(['uploads', 'backups', 'node_modules', 'data', '.git']);
const PROTECTED_FILES = new Set(['.env', '.env.local', '.env.production', 'config.js', 'licensePublicKey.js']);

const runExec = (cmd, args, cwd, timeout = 180000) => new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, windowsHide: true, maxBuffer: 20 * 1024 * 1024, timeout }, (error, stdout, stderr) => {
        if (error) {
            reject(new Error(String(stderr || stdout || error.message).trim()));
            return;
        }
        resolve(String(stdout || '').trim());
    });
});

const runNpm = (args, cwd, timeout = 180000) => {
    if (process.platform === 'win32') {
        return runExec('cmd.exe', ['/c', 'npm', ...args], cwd, timeout);
    }
    return runExec('npm', args, cwd, timeout);
};

async function ensureUpdateTable() {
    await db.query(`
        CREATE TABLE IF NOT EXISTS app_update_config (
            id INT PRIMARY KEY DEFAULT 1,
            manifest_url VARCHAR(500) NULL,
            github_repo VARCHAR(200) NULL,
            frontend_dist_path VARCHAR(500) NULL,
            last_updated_at DATETIME NULL,
            last_migration VARCHAR(255) NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
    `);
    const [colRows] = await db.query(
        `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_update_config' AND COLUMN_NAME = 'last_migration' LIMIT 1`
    );
    if (!colRows?.length) {
        await db.query('ALTER TABLE app_update_config ADD COLUMN last_migration VARCHAR(255) NULL AFTER last_updated_at');
    }

    const [rows] = await db.query('SELECT id, manifest_url, github_repo FROM app_update_config WHERE id = 1 LIMIT 1');
    const defaultManifest = process.env.UPDATE_MANIFEST_URL || DEFAULT_MANIFEST_URL;
    const defaultRepo = process.env.GITHUB_REPO || DEFAULT_RELEASE_REPO;

    if (!rows?.length) {
        await db.query(
            'INSERT INTO app_update_config (id, manifest_url, github_repo, frontend_dist_path) VALUES (1, ?, ?, ?)',
            [defaultManifest, defaultRepo, DEFAULT_FRONTEND_DIST]
        );
    } else if (!String(rows[0].manifest_url || '').trim() && !String(rows[0].github_repo || '').trim()) {
        await db.query(
            'UPDATE app_update_config SET manifest_url = ?, github_repo = ? WHERE id = 1',
            [defaultManifest, defaultRepo]
        );
    }
}

function getCurrentVersion() {
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(BACKEND_ROOT, 'package.json'), 'utf8'));
        return String(process.env.APP_VERSION || pkg.version || '1.2.0').trim();
    } catch {
        return String(process.env.APP_VERSION || '1.2.0').trim();
    }
}

function compareSemver(a, b) {
    const clean = (v) => String(v || '0.0.0').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const pa = clean(a);
    const pb = clean(b);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const da = pa[i] || 0;
        const dbv = pb[i] || 0;
        if (da > dbv) return 1;
        if (da < dbv) return -1;
    }
    return 0;
}

function appendCacheBuster(urlStr) {
    const sep = urlStr.includes('?') ? '&' : '?';
    return `${urlStr}${sep}t=${Date.now()}`;
}

async function fetchManifestUrl(manifestUrl) {
    // Jika URL adalah raw.githubusercontent.com, coba ambil via GitHub Contents API dulu
    // agar langsung real-time (bebas cache CDN 5 menit milik raw.githubusercontent.com).
    const rawMatch = String(manifestUrl || '').match(/^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/?#]+)\/(.+?)(?:[?#].*)?$/i);
    if (rawMatch) {
        const [, owner, repo, branch, filePath] = rawMatch;
        try {
            const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}?ref=${encodeURIComponent(branch)}`;
            const apiResp = await fetch(apiUrl, {
                headers: {
                    'Accept': 'application/vnd.github.raw+json',
                    'User-Agent': 'POSKasir-Updater/1.0',
                    'Cache-Control': 'no-cache'
                },
                signal: AbortSignal.timeout(10000)
            });
            if (apiResp.ok) {
                const remote = await apiResp.json();
                return {
                    source: 'github-contents',
                    latestVersion: String(remote.latest_version || remote.version || '').replace(/^v/i, '').trim(),
                    releaseNotes: remote.release_notes || remote.notes || '',
                    downloadUrl: remote.download_url || '',
                    sha256: remote.sha256 || ''
                };
            }
        } catch {
            // Fallback ke raw.githubusercontent.com di bawah
        }
    }

    const resp = await fetch(appendCacheBuster(manifestUrl), {
        headers: { 'User-Agent': 'POSKasir-Updater/1.0', 'Cache-Control': 'no-cache' },
        signal: AbortSignal.timeout(10000)
    });
    if (!resp.ok) throw new Error(`Gagal mengambil manifest update (HTTP ${resp.status}).`);
    const remote = await resp.json();
    return {
        source: 'manifest',
        latestVersion: String(remote.latest_version || remote.version || '').replace(/^v/i, '').trim(),
        releaseNotes: remote.release_notes || remote.notes || '',
        downloadUrl: remote.download_url || '',
        sha256: remote.sha256 || ''
    };
}

async function fetchRemoteReleaseInfo(config) {
    const manifestUrl = String(config.manifest_url || process.env.UPDATE_MANIFEST_URL || DEFAULT_MANIFEST_URL).trim();
    const githubRepo = String(config.github_repo || process.env.GITHUB_REPO || DEFAULT_RELEASE_REPO).trim();

    if (manifestUrl) {
        try {
            return await fetchManifestUrl(manifestUrl);
        } catch (manifestErr) {
            if (!githubRepo) throw manifestErr;
            // Fallback ke GitHub Repo bila manifestUrl gagal diakses
        }
    }

    if (githubRepo) {
        const cleanRepo = githubRepo.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
        const resp = await fetch(`https://api.github.com/repos/${cleanRepo}/releases/latest`, {
            headers: {
                'Accept': 'application/vnd.github+json',
                'User-Agent': 'POSKasir-Updater/1.0'
            },
            signal: AbortSignal.timeout(10000)
        });
        if (resp.ok) {
            const rel = await resp.json();
            const zipAsset = (rel.assets || []).find(a => String(a.name || '').toLowerCase().endsWith('.zip'));
            return {
                source: 'github-release',
                latestVersion: String(rel.tag_name || '').replace(/^v/i, '').trim(),
                releaseNotes: rel.body || rel.name || '',
                downloadUrl: zipAsset?.browser_download_url || rel.zipball_url || '',
                sha256: ''
            };
        }
        // Fallback ke manifest.json di branch main repo public
        return await fetchManifestUrl(`https://raw.githubusercontent.com/${cleanRepo}/main/manifest.json`);
    }

    return null;
}

function copySafeRecursive(srcDir, destDir, isRoot = true) {
    if (!fs.existsSync(srcDir)) return;
    fs.mkdirSync(destDir, { recursive: true });

    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (isRoot && PROTECTED_TOP_DIRS.has(entry.name)) continue;
        if (PROTECTED_FILES.has(entry.name)) continue;
        // Jangan timpa config/licensePublicKey.js jika sudah ada
        const srcPath = path.join(srcDir, entry.name);
        const destPath = path.join(destDir, entry.name);
        if (entry.name === 'licensePublicKey.js' && fs.existsSync(destPath)) continue;

        if (entry.isDirectory()) {
            copySafeRecursive(srcPath, destPath, false);
        } else {
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

async function extractZipFile(zipPath, extractDir) {
    fs.mkdirSync(extractDir, { recursive: true });
    if (process.platform === 'win32') {
        await runExec('powershell.exe', [
            '-NoProfile', '-NonInteractive', '-Command',
            `$ProgressPreference='SilentlyContinue'; Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`
        ], BACKEND_ROOT);
        return;
    }

    try {
        await runExec('unzip', ['-o', zipPath, '-d', extractDir], BACKEND_ROOT);
    } catch {
        await runExec('python3', ['-m', 'zipfile', '-e', zipPath, extractDir], BACKEND_ROOT);
    }
}

async function runFreshMigrations() {
    const runnerPath = path.join(BACKEND_ROOT, 'utils', 'migrationRunner.js');
    if (fs.existsSync(runnerPath)) {
        delete require.cache[require.resolve(runnerPath)];
        const freshRunner = require(runnerPath);
        return await freshRunner.runMigrations();
    }
    return await runMigrations();
}

exports.ensureUpdateTable = ensureUpdateTable;

exports.getVersionInfo = async (req, res) => {
    try {
        await ensureUpdateTable();
        const [rows] = await db.query('SELECT * FROM app_update_config WHERE id = 1 LIMIT 1');
        const config = rows?.[0] || {};
        const currentVersion = getCurrentVersion();
        const migrations = await getMigrationStatus().catch(() => null);

        const result = {
            success: true,
            appVersion: currentVersion,
            nodeVersion: process.version,
            platform: process.platform,
            hasUpdate: false,
            latestVersion: currentVersion,
            releaseNotes: 'Aplikasi berjalan pada versi stabil terbaru.',
            downloadUrl: '',
            sha256: '',
            migrations,
            config: {
                manifest_url: config.manifest_url || DEFAULT_MANIFEST_URL,
                github_repo: config.github_repo || DEFAULT_RELEASE_REPO,
                frontend_dist_path: config.frontend_dist_path || DEFAULT_FRONTEND_DIST,
                last_updated_at: config.last_updated_at || null,
                last_migration: config.last_migration || migrations?.lastApplied || null
            }
        };

        if (String(req.query?.check || '') === '1') {
            try {
                const remote = await fetchRemoteReleaseInfo(config);
                if (remote && remote.latestVersion) {
                    result.latestVersion = remote.latestVersion;
                    result.hasUpdate = compareSemver(remote.latestVersion, currentVersion) > 0;
                    result.releaseNotes = remote.releaseNotes || result.releaseNotes;
                    result.downloadUrl = remote.downloadUrl || '';
                    result.sha256 = remote.sha256 || '';
                    result.source = remote.source;
                }
            } catch (err) {
                result.checkError = err.message;
            }
        }

        return res.json(result);
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message || 'Gagal memeriksa versi aplikasi.' });
    }
};

exports.saveUpdateConfig = async (req, res) => {
    try {
        await ensureUpdateTable();
        const manifestUrl = String(req.body?.manifest_url || '').trim();
        const githubRepo = String(req.body?.github_repo || '').trim();
        const frontendDistPath = String(req.body?.frontend_dist_path || DEFAULT_FRONTEND_DIST).trim() || DEFAULT_FRONTEND_DIST;

        await db.query(
            'UPDATE app_update_config SET manifest_url = ?, github_repo = ?, frontend_dist_path = ? WHERE id = 1',
            [manifestUrl, githubRepo, frontendDistPath]
        );
        return res.json({
            success: true,
            message: 'Pengaturan sumber update berhasil disimpan.',
            data: { manifest_url: manifestUrl, github_repo: githubRepo, frontend_dist_path: frontendDistPath }
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message || 'Gagal menyimpan pengaturan update.' });
    }
};

exports.runDatabaseMigrations = async (_req, res) => {
    try {
        const result = await runFreshMigrations();
        const lastApplied = result.applied[result.applied.length - 1] || null;
        if (lastApplied) {
            await db.query('UPDATE app_update_config SET last_migration = ? WHERE id = 1', [lastApplied]).catch(() => {});
        }
        return res.json({
            success: true,
            message: result.applied.length
                ? `Berhasil menerapkan ${result.applied.length} migrasi database.`
                : 'Struktur database sudah mutakhir (tidak ada migrasi tertunda).',
            ...result
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message || 'Gagal menjalankan migrasi database.' });
    }
};

exports.applyUpdate = async (req, res) => {
    const mode = req.body?.mode === 'git' ? 'git' : 'zip';
    const tempDir = path.join(BACKEND_ROOT, 'backups', 'temp', `update-${Date.now()}`);

    try {
        await ensureUpdateTable();
        const [rows] = await db.query('SELECT * FROM app_update_config WHERE id = 1 LIMIT 1');
        const config = rows?.[0] || {};
        const frontendDest = String(req.body?.frontend_dist_path || config.frontend_dist_path || DEFAULT_FRONTEND_DIST).trim() || DEFAULT_FRONTEND_DIST;

        // 1. Backup pengaman database sebelum update
        const safetyBackup = await performBackupData('pre-update');

        if (mode === 'git') {
            if (!fs.existsSync(path.join(REPO_ROOT, '.git'))) {
                return res.status(400).json({
                    success: false,
                    message: 'Folder server ini bukan hasil git clone (.git tidak ditemukan). Gunakan mode Update Paket ZIP.'
                });
            }

            await runExec('git', ['fetch', 'origin'], REPO_ROOT);
            const gitOut = await runExec('git', ['pull', '--ff-only'], REPO_ROOT);
            await runNpm(['install', '--production'], BACKEND_ROOT).catch(err => {
                console.warn('npm install --production dilewati:', err.message);
            });

            const builtDist = path.join(REPO_ROOT, 'pos-app', 'dist');
            const hasFrontendSource = fs.existsSync(path.join(REPO_ROOT, 'pos-app', 'package.json'));

            if (!req.body?.skip_frontend_build && hasFrontendSource) {
                await runNpm(['install'], path.join(REPO_ROOT, 'pos-app'));
                await runNpm(['run', 'build'], path.join(REPO_ROOT, 'pos-app'));
            }

            // Salin dist ke folder hosting/domain jika path berbeda (berlaku untuk repo release prebuilt maupun full source)
            if (fs.existsSync(builtDist) && path.resolve(builtDist) !== path.resolve(frontendDest)) {
                copySafeRecursive(builtDist, frontendDest, false);
            }

            // 2. Jalankan migrasi database otomatis (penambahan tabel/kolom baru)
            const migrationResult = await runFreshMigrations();
            const lastApplied = migrationResult.applied[migrationResult.applied.length - 1] || config.last_migration || null;

            await db.query(
                'UPDATE app_update_config SET last_updated_at = NOW(), last_migration = ? WHERE id = 1',
                [lastApplied]
            );

            res.json({
                success: true,
                message: migrationResult.applied.length
                    ? `Update via Git berhasil (+${migrationResult.applied.length} migrasi DB)! Server backend akan restart otomatis...`
                    : 'Update via Git berhasil! Server backend akan restart otomatis...',
                restarting: true,
                safetyBackup,
                migrationsApplied: migrationResult.applied,
                gitOutput: gitOut
            });
            setTimeout(() => process.exit(0), 1200);
            return;
        }

        // Mode ZIP (Server Manifest / GitHub Release ZIP)
        let downloadUrl = String(req.body?.download_url || '').trim();
        let expectedSha = String(req.body?.sha256 || '').trim().toLowerCase();

        if (!downloadUrl) {
            const remote = await fetchRemoteReleaseInfo(config);
            if (!remote?.downloadUrl) {
                return res.status(400).json({
                    success: false,
                    message: 'URL file ZIP update belum tersedia. Atur Manifest URL atau GitHub Repo terlebih dahulu.'
                });
            }
            downloadUrl = remote.downloadUrl;
            if (!expectedSha && remote.sha256) expectedSha = String(remote.sha256).toLowerCase();
        }

        fs.mkdirSync(tempDir, { recursive: true });
        const zipPath = path.join(tempDir, 'package.zip');
        const extractDir = path.join(tempDir, 'extracted');

        const zipResp = await fetch(downloadUrl, {
            headers: { 'User-Agent': 'POSKasir-Updater/1.0' },
            signal: AbortSignal.timeout(120000)
        });
        if (!zipResp.ok) {
            throw new Error(`Gagal mengunduh paket update (HTTP ${zipResp.status}).`);
        }

        const zipBuf = Buffer.from(await zipResp.arrayBuffer());
        if (expectedSha) {
            const actualSha = crypto.createHash('sha256').update(zipBuf).digest('hex').toLowerCase();
            if (actualSha !== expectedSha) {
                throw new Error('Verifikasi checksum SHA-256 gagal! File update mungkin rusak.');
            }
        }
        fs.writeFileSync(zipPath, zipBuf);

        await extractZipFile(zipPath, extractDir);

        // Deteksi root folder hasil ekstrak
        let rootExtracted = extractDir;
        const topEntries = fs.readdirSync(extractDir, { withFileTypes: true }).filter(e => e.name !== '__MACOSX');
        if (topEntries.length === 1 && topEntries[0].isDirectory()) {
            const singleSub = path.join(extractDir, topEntries[0].name);
            if (fs.existsSync(path.join(singleSub, 'pos-backend')) || fs.existsSync(path.join(singleSub, 'pos-app'))) {
                rootExtracted = singleSub;
            }
        }

        const srcBackend = fs.existsSync(path.join(rootExtracted, 'pos-backend'))
            ? path.join(rootExtracted, 'pos-backend')
            : null;
        const srcFrontendDist = fs.existsSync(path.join(rootExtracted, 'pos-app', 'dist'))
            ? path.join(rootExtracted, 'pos-app', 'dist')
            : (fs.existsSync(path.join(rootExtracted, 'dist')) ? path.join(rootExtracted, 'dist') : null);

        if (!srcBackend && !srcFrontendDist) {
            throw new Error('Struktur ZIP tidak valid (harus berisi folder pos-backend dan/atau pos-app/dist).');
        }

        if (srcBackend) {
            copySafeRecursive(srcBackend, BACKEND_ROOT, true);
            if (fs.existsSync(path.join(srcBackend, 'package.json'))) {
                await runNpm(['install', '--production'], BACKEND_ROOT).catch(err => {
                    console.warn('npm install --production dilewati:', err.message);
                });
            }
        }

        if (srcFrontendDist) {
            copySafeRecursive(srcFrontendDist, frontendDest, true);
        }

        // Jalankan migrasi database otomatis setelah file backend terbaru disalin
        const migrationResult = await runFreshMigrations();
        const lastApplied = migrationResult.applied[migrationResult.applied.length - 1] || config.last_migration || null;

        await db.query(
            'UPDATE app_update_config SET last_updated_at = NOW(), last_migration = ? WHERE id = 1',
            [lastApplied]
        );
        try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}

        res.json({
            success: true,
            message: migrationResult.applied.length
                ? `Pembaruan Frontend & Backend berhasil (+${migrationResult.applied.length} migrasi DB)! Server akan restart otomatis...`
                : 'Pembaruan Frontend & Backend berhasil diterapkan! Server akan restart otomatis...',
            restarting: true,
            safetyBackup,
            migrationsApplied: migrationResult.applied
        });
        setTimeout(() => process.exit(0), 1200);
    } catch (error) {
        try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
        console.error('Error applyUpdate:', error);
        return res.status(500).json({ success: false, message: error.message || 'Gagal menerapkan pembaruan.' });
    }
};
