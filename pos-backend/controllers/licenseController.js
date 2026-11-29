// File: pos-backend/controllers/licenseController.js
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const os = require('os');
const db = require('../config/db');
const PUBLIC_KEY = require('../config/licensePublicKey');
const { getMachineId } = require('../utils/machineId');

const DEFAULT_TRIAL_DAYS = Math.max(0, Number(process.env.LICENSE_TRIAL_DAYS ?? 14));

async function ensureLicenseTable() {
    await db.query(`
        CREATE TABLE IF NOT EXISTS app_license (
            id INT AUTO_INCREMENT PRIMARY KEY,
            license_key TEXT NULL,
            serial_key VARCHAR(120) NULL,
            machine_id VARCHAR(64) NOT NULL,
            store_name VARCHAR(150) NULL,
            plan VARCHAR(50) NOT NULL DEFAULT 'trial',
            mode VARCHAR(30) NOT NULL DEFAULT 'hybrid',
            status VARCHAR(30) NOT NULL DEFAULT 'trial',
            trial_started_at DATETIME NULL,
            expires_at DATE NULL,
            last_online_check DATETIME NULL,
            payload_json TEXT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
    `);
}

function verifySignedLicenseKey(licenseKey, currentMachineId) {
    const raw = String(licenseKey || '').trim();
    const parts = raw.split('.');
    if (parts.length !== 3 || parts[0] !== 'POSLIC') {
        throw new Error('Format License Key tidak valid (harus diawali POSLIC.).');
    }

    const [, payloadB64, signatureB64] = parts;
    const isValidSig = crypto.verify(
        null,
        Buffer.from(payloadB64, 'utf8'),
        PUBLIC_KEY,
        Buffer.from(signatureB64, 'base64url')
    );

    if (!isValidSig) {
        throw new Error('Tanda tangan License Key tidak valid atau telah dimodifikasi.');
    }

    let payload;
    try {
        payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    } catch {
        throw new Error('Isi payload License Key rusak.');
    }

    const targetMachine = String(payload.machine_id || '*').trim().toUpperCase();
    if (targetMachine !== '*' && targetMachine !== String(currentMachineId).toUpperCase()) {
        throw new Error(`License Key ini terdaftar untuk Machine ID "${targetMachine}", bukan perangkat ini ("${currentMachineId}").`);
    }

    if (payload.expires_at) {
        const expEnd = new Date(`${payload.expires_at}T23:59:59`);
        if (Number.isNaN(expEnd.getTime())) {
            throw new Error('Tanggal kedaluwarsa lisensi tidak valid.');
        }
        if (expEnd.getTime() < Date.now()) {
            throw new Error(`License Key sudah kedaluwarsa sejak ${payload.expires_at}.`);
        }
    }

    return payload;
}

function postJsonRemote(targetUrl, bodyObj, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
        try {
            const parsed = new URL(targetUrl);
            const isHttps = parsed.protocol === 'https:';
            const client = isHttps ? https : http;
            const postData = JSON.stringify(bodyObj);

            const req = client.request({
                hostname: parsed.hostname,
                port: parsed.port || (isHttps ? 443 : 80),
                path: `${parsed.pathname}${parsed.search}`,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(postData)
                },
                timeout: timeoutMs
            }, (res) => {
                let raw = '';
                res.on('data', chunk => { raw += chunk; });
                res.on('end', () => {
                    try {
                        resolve({ statusCode: res.statusCode, data: JSON.parse(raw) });
                    } catch {
                        resolve({ statusCode: res.statusCode, data: { message: raw } });
                    }
                });
            });

            req.on('error', reject);
            req.on('timeout', () => {
                req.destroy();
                reject(new Error('Koneksi ke server lisensi pusat timeout.'));
            });
            req.write(postData);
            req.end();
        } catch (err) {
            reject(err);
        }
    });
}

async function evaluateLicenseState() {
    await ensureLicenseTable();
    const machineId = getMachineId();

    const [rows] = await db.query('SELECT * FROM app_license ORDER BY id DESC LIMIT 1');
    let row = rows?.[0];

    // Buat record trial otomatis saat pertama kali aplikasi dijalankan
    if (!row) {
        const trialExpiry = DEFAULT_TRIAL_DAYS > 0
            ? new Date(Date.now() + DEFAULT_TRIAL_DAYS * 86400000).toISOString().slice(0, 10)
            : new Date(Date.now() - 86400000).toISOString().slice(0, 10);

        await db.query(
            `INSERT INTO app_license (machine_id, store_name, plan, mode, status, trial_started_at, expires_at)
             VALUES (?, ?, 'trial', 'hybrid', ?, NOW(), ?)`,
            [machineId, os.hostname(), DEFAULT_TRIAL_DAYS > 0 ? 'trial' : 'expired', trialExpiry]
        );
        const [createdRows] = await db.query('SELECT * FROM app_license ORDER BY id DESC LIMIT 1');
        row = createdRows?.[0];
    }

    // Jika ada license_key bertanda tangan, selalu verifikasi ulang signature-nya
    if (row.license_key) {
        try {
            const payload = verifySignedLicenseKey(row.license_key, machineId);
            if (row.status === 'suspended') {
                return {
                    valid: false,
                    status: 'suspended',
                    machine_id: machineId,
                    store_name: payload.store_name || row.store_name,
                    plan: payload.plan || row.plan,
                    mode: payload.mode || row.mode,
                    expires_at: payload.expires_at || null,
                    days_remaining: 0,
                    message: 'Lisensi dinonaktifkan oleh penyedia.'
                };
            }
            const daysRemaining = payload.expires_at
                ? Math.max(0, Math.ceil((new Date(`${payload.expires_at}T23:59:59`).getTime() - Date.now()) / 86400000))
                : null;

            return {
                valid: true,
                status: 'active',
                machine_id: machineId,
                store_name: payload.store_name || row.store_name,
                plan: payload.plan || row.plan,
                mode: payload.mode || row.mode,
                serial_key: row.serial_key || payload.id || null,
                expires_at: payload.expires_at || null,
                days_remaining: daysRemaining,
                last_online_check: row.last_online_check,
                online_server_configured: Boolean(process.env.LICENSE_SERVER_URL),
                message: 'Lisensi aktif.'
            };
        } catch (err) {
            return {
                valid: false,
                status: 'expired',
                machine_id: machineId,
                store_name: row.store_name,
                plan: row.plan,
                mode: row.mode,
                expires_at: row.expires_at,
                days_remaining: 0,
                online_server_configured: Boolean(process.env.LICENSE_SERVER_URL),
                message: err.message
            };
        }
    }

    // Mode Trial
    const expDate = row.expires_at ? new Date(`${new Date(row.expires_at).toISOString().slice(0, 10)}T23:59:59`) : null;
    const isTrialValid = expDate ? expDate.getTime() >= Date.now() : false;
    const daysRemaining = expDate
        ? Math.max(0, Math.ceil((expDate.getTime() - Date.now()) / 86400000))
        : 0;

    return {
        valid: isTrialValid,
        status: isTrialValid ? 'trial' : 'expired',
        machine_id: machineId,
        store_name: row.store_name,
        plan: 'trial',
        mode: 'hybrid',
        expires_at: row.expires_at ? new Date(row.expires_at).toISOString().slice(0, 10) : null,
        days_remaining: daysRemaining,
        online_server_configured: Boolean(process.env.LICENSE_SERVER_URL),
        message: isTrialValid
            ? `Masa uji coba aktif (${daysRemaining} hari tersisa).`
            : 'Masa uji coba telah berakhir. Silakan masukkan License Key.'
    };
}

exports.ensureLicenseTable = ensureLicenseTable;
exports.evaluateLicenseState = evaluateLicenseState;

exports.getLicenseStatus = async (req, res) => {
    try {
        const state = await evaluateLicenseState();
        return res.json({ success: true, data: state });
    } catch (error) {
        console.error('Error getLicenseStatus:', error);
        return res.status(500).json({ success: false, message: error.message || 'Gagal memeriksa status lisensi.' });
    }
};

exports.activateLicense = async (req, res) => {
    try {
        await ensureLicenseTable();
        const machineId = getMachineId();
        const inputKey = String(req.body?.license_key || '').trim();
        if (!inputKey) {
            return res.status(400).json({ success: false, message: 'Masukkan License Key atau Serial Key terlebih dahulu.' });
        }

        let signedLicenseKey = inputKey;
        let serialKey = null;

        // Jika bukan token offline POSLIC.*, coba aktivasi online ke LICENSE_SERVER_URL
        if (!inputKey.startsWith('POSLIC.')) {
            const serverUrl = String(process.env.LICENSE_SERVER_URL || '').trim().replace(/\/+$/, '');
            if (!serverUrl) {
                return res.status(400).json({
                    success: false,
                    message: 'Format key harus diawali "POSLIC." untuk aktivasi offline, atau atur LICENSE_SERVER_URL di .env untuk Serial Key online.'
                });
            }

            serialKey = inputKey.toUpperCase();
            const remote = await postJsonRemote(`${serverUrl}/api/licenses/activate`, {
                serial_key: serialKey,
                machine_id: machineId,
                hostname: os.hostname()
            });

            if (!remote.data?.success || !remote.data?.license_key) {
                return res.status(remote.statusCode || 400).json({
                    success: false,
                    message: remote.data?.message || 'Aktivasi online ke server lisensi gagal.'
                });
            }
            signedLicenseKey = remote.data.license_key;
        }

        const payload = verifySignedLicenseKey(signedLicenseKey, machineId);
        const [existing] = await db.query('SELECT id FROM app_license ORDER BY id DESC LIMIT 1');

        if (existing?.[0]?.id) {
            await db.query(
                `UPDATE app_license
                 SET license_key = ?, serial_key = ?, machine_id = ?, store_name = ?, plan = ?, mode = ?, status = 'active',
                     expires_at = ?, last_online_check = NOW(), payload_json = ?
                 WHERE id = ?`,
                [
                    signedLicenseKey,
                    serialKey || payload.id || null,
                    machineId,
                    payload.store_name || os.hostname(),
                    payload.plan || 'yearly',
                    payload.mode || 'hybrid',
                    payload.expires_at || null,
                    JSON.stringify(payload),
                    existing[0].id
                ]
            );
        } else {
            await db.query(
                `INSERT INTO app_license (license_key, serial_key, machine_id, store_name, plan, mode, status, expires_at, last_online_check, payload_json)
                 VALUES (?, ?, ?, ?, ?, ?, 'active', ?, NOW(), ?)`,
                [
                    signedLicenseKey,
                    serialKey || payload.id || null,
                    machineId,
                    payload.store_name || os.hostname(),
                    payload.plan || 'yearly',
                    payload.mode || 'hybrid',
                    payload.expires_at || null,
                    JSON.stringify(payload)
                ]
            );
        }

        const state = await evaluateLicenseState();
        return res.json({
            success: true,
            message: `Lisensi berhasil diaktifkan untuk "${state.store_name}" (${state.plan}).`,
            data: state
        });
    } catch (error) {
        console.error('Error activateLicense:', error);
        return res.status(400).json({ success: false, message: error.message || 'Gagal mengaktifkan lisensi.' });
    }
};

exports.syncOnlineLicense = async (req, res) => {
    try {
        const serverUrl = String(process.env.LICENSE_SERVER_URL || '').trim().replace(/\/+$/, '');
        if (!serverUrl) {
            return res.status(400).json({ success: false, message: 'LICENSE_SERVER_URL belum dikonfigurasi pada server ini (berjalan dalam mode offline).' });
        }

        await ensureLicenseTable();
        const machineId = getMachineId();
        const [rows] = await db.query('SELECT * FROM app_license ORDER BY id DESC LIMIT 1');
        const row = rows?.[0];
        if (!row?.serial_key && !row?.license_key) {
            return res.status(400).json({ success: false, message: 'Belum ada lisensi yang diaktifkan.' });
        }

        const remote = await postJsonRemote(`${serverUrl}/api/licenses/verify`, {
            serial_key: row.serial_key || '',
            machine_id: machineId
        });

        if (remote.statusCode === 403 || remote.data?.active === false) {
            await db.query("UPDATE app_license SET status = 'suspended', last_online_check = NOW() WHERE id = ?", [row.id]);
            const state = await evaluateLicenseState();
            return res.status(403).json({ success: false, message: remote.data?.message || 'Lisensi dinonaktifkan.', data: state });
        }

        await db.query("UPDATE app_license SET status = 'active', last_online_check = NOW() WHERE id = ?", [row.id]);
        const state = await evaluateLicenseState();
        return res.json({ success: true, message: 'Sinkronisasi lisensi online berhasil.', data: state });
    } catch (error) {
        return res.status(503).json({ success: false, message: error.message || 'Server lisensi pusat tidak dapat dihubungi (mode offline grace tetap berjalan).' });
    }
};

exports.verifyLicenseMiddleware = async (req, res, next) => {
    try {
        // Izinkan endpoint auth, system status, dan license tetap berjalan
        const reqPath = req.path || '';
        if (
            reqPath.startsWith('/auth') ||
            reqPath.startsWith('/system/status') ||
            reqPath.startsWith('/system/menu-access') ||
            reqPath.startsWith('/license')
        ) {
            return next();
        }

        const state = await evaluateLicenseState();
        if (!state.valid) {
            return res.status(402).json({
                success: false,
                code: 'LICENSE_REQUIRED',
                message: state.message || 'Lisensi aplikasi belum aktif atau sudah kedaluwarsa.',
                data: state
            });
        }
        return next();
    } catch (error) {
        console.error('Error verifyLicenseMiddleware:', error);
        return next();
    }
};
