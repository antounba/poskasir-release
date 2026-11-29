const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('../config/db');
const { performBackupData } = require('./systemController');

const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GOOGLE_STATE_TTL = 10 * 60 * 1000;
const googleStates = new Map();
let schemaPromise = null;
let schedulerStarted = false;

const GOOGLE_COLUMNS = {
    google_drive_refresh_token: 'TEXT NULL',
    google_drive_email: 'VARCHAR(255) NULL',
    google_drive_auto_backup: "TINYINT(1) NOT NULL DEFAULT '0'",
    google_drive_folder_id: 'VARCHAR(255) NULL',
    google_drive_last_backup_at: 'DATETIME NULL',
    google_client_id: 'VARCHAR(255) NULL',
    google_client_secret: 'TEXT NULL',
    google_redirect_uri: 'VARCHAR(500) NULL',
    google_frontend_url: 'VARCHAR(500) NULL',
    google_token_encryption_key: 'VARCHAR(255) NULL'
};

const ensureSchema = async () => {
    if (!schemaPromise) {
        schemaPromise = (async () => {
            for (const [column, definition] of Object.entries(GOOGLE_COLUMNS)) {
                const [rows] = await db.query(
                    `SELECT 1
                     FROM information_schema.COLUMNS
                     WHERE TABLE_SCHEMA = DATABASE()
                       AND TABLE_NAME = 'settings'
                       AND COLUMN_NAME = ?
                     LIMIT 1`,
                    [column]
                );
                if (rows.length === 0) {
                    try {
                        await db.query(`ALTER TABLE settings ADD COLUMN \`${column}\` ${definition}`);
                    } catch (error) {
                        if (error.code !== 'ER_DUP_FIELDNAME') throw error;
                    }
                }
            }
        })().catch(error => {
            schemaPromise = null;
            throw error;
        });
    }
    return schemaPromise;
};

const getSettings = async (executor = db) => {
    const [rows] = await executor.query(
        `SELECT id, google_drive_refresh_token, google_drive_email,
                google_drive_auto_backup, google_drive_folder_id,
                google_drive_last_backup_at,
                google_client_id, google_client_secret,
                google_redirect_uri, google_frontend_url,
                google_token_encryption_key,
                DATE_FORMAT(google_drive_last_backup_at, '%Y-%m-%d') AS last_backup_date
         FROM settings LIMIT 1`
    );
    return rows[0] || null;
};

const getFrontendOrigin = (request, settings = null) => {
    const configuredUrl = settings?.google_frontend_url || process.env.FRONTEND_URL;
    const origin = configuredUrl || request.get('origin') || 'http://localhost:5173';
    return new URL(origin).origin;
};

const resolveEncryptionKey = (settings = null) => {
    const envKey = String(process.env.GOOGLE_TOKEN_ENCRYPTION_KEY || '').trim();
    if (envKey.length >= 32) return envKey;
    const dbKey = String(settings?.google_token_encryption_key || '').trim();
    if (dbKey.length >= 32) return dbKey;
    return '';
};

const ensureEncryptionKey = async (settings = null) => {
    const existing = resolveEncryptionKey(settings);
    if (existing) return existing;
    const generated = crypto.randomBytes(32).toString('hex');
    const row = settings || (await getSettings());
    if (row) {
        await db.query('UPDATE settings SET google_token_encryption_key = ? WHERE id = ?', [generated, row.id]);
    } else {
        await db.query('INSERT INTO settings (google_token_encryption_key) VALUES (?)', [generated]);
    }
    return generated;
};

const getOAuthConfig = (settings = null, requireEncryptionKey = true) => {
    const clientId = String(settings?.google_client_id || process.env.GOOGLE_CLIENT_ID || '').trim();
    const clientSecret = String(settings?.google_client_secret || process.env.GOOGLE_CLIENT_SECRET || '').trim();
    const redirectUri = String(settings?.google_redirect_uri || process.env.GOOGLE_REDIRECT_URI || '').trim();
    const encryptionKey = resolveEncryptionKey(settings);

    if (!clientId || !clientSecret || !redirectUri) {
        throw new Error('Lengkapi Google Client ID, Client Secret, dan Redirect URI pada pengaturan Google Drive atau file .env backend.');
    }
    if (requireEncryptionKey && (!encryptionKey || encryptionKey.length < 32)) {
        throw new Error('Kunci enkripsi token Google belum tersedia (minimal 32 karakter). Simpan ulang konfigurasi OAuth Google Drive.');
    }
    return { clientId, clientSecret, redirectUri, encryptionKey };
};

const encryptRefreshToken = async (token, settings = null) => {
    const secret = await ensureEncryptionKey(settings);
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(secret, salt, 32);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return `v1:${salt.toString('hex')}:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${ciphertext.toString('hex')}`;
};

const decryptRefreshToken = (encryptedToken, settings = null) => {
    const [version, saltHex, ivHex, tagHex, ciphertextHex] = String(encryptedToken || '').split(':');
    if (version !== 'v1' || !saltHex || !ivHex || !tagHex || !ciphertextHex) {
        throw new Error('Token Google Drive tersimpan dalam format yang tidak valid.');
    }
    const secret = resolveEncryptionKey(settings);
    if (!secret) {
        throw new Error('Kunci enkripsi token Google Drive tidak ditemukan.');
    }
    const key = crypto.scryptSync(
        secret,
        Buffer.from(saltHex, 'hex'),
        32
    );
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([
        decipher.update(Buffer.from(ciphertextHex, 'hex')),
        decipher.final()
    ]).toString('utf8');
};

const saveAccount = async ({ refreshToken, email }) => {
    const existing = await getSettings();
    const encryptedToken = await encryptRefreshToken(refreshToken, existing);
    if (existing) {
        await db.query(
            'UPDATE settings SET google_drive_refresh_token = ?, google_drive_email = ? WHERE id = ?',
            [encryptedToken, email || null, existing.id]
        );
    } else {
        await db.query(
            'INSERT INTO settings (google_drive_refresh_token, google_drive_email) VALUES (?, ?)',
            [encryptedToken, email || null]
        );
    }
};

const getAccessToken = async (encryptedRefreshToken, settings = null) => {
    const currentSettings = settings || (await getSettings());
    const config = getOAuthConfig(currentSettings);
    const body = new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        refresh_token: decryptRefreshToken(encryptedRefreshToken, currentSettings),
        grant_type: 'refresh_token'
    });
    const response = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body
    });
    const tokenData = await response.json();
    if (!response.ok || !tokenData.access_token) {
        throw new Error(tokenData.error_description || tokenData.error || 'Gagal memperoleh token Google Drive.');
    }
    return tokenData.access_token;
};

const uploadBackupToDrive = async (fileName, folderId, encryptedRefreshToken, settings = null) => {
    const accessToken = await getAccessToken(encryptedRefreshToken, settings);
    const filePath = path.join(__dirname, '../backups', fileName);
    const boundary = `poskasir_${crypto.randomBytes(12).toString('hex')}`;
    const metadata = { name: fileName, mimeType: 'application/json' };
    if (folderId) metadata.parents = [folderId];
    const fileContents = fs.readFileSync(filePath);
    const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`),
        Buffer.from(`--${boundary}\r\nContent-Type: application/json\r\n\r\n`),
        fileContents,
        Buffer.from(`\r\n--${boundary}--`)
    ]);
    const response = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
            'Content-Length': String(body.length)
        },
        body
    });
    const result = await response.json();
    if (!response.ok) {
        throw new Error(result.error?.message || 'Google Drive gagal menyimpan file backup.');
    }
    return result;
};

exports.ensureSchema = ensureSchema;

exports.getStatus = async (req, res) => {
    try {
        await ensureSchema();
        const settings = await getSettings();
        let configured = false;
        try {
            getOAuthConfig(settings, false);
            configured = true;
        } catch {
            configured = false;
        }
        res.json({
            success: true,
            configured,
            connected: Boolean(settings?.google_drive_refresh_token),
            email: settings?.google_drive_email || null,
            autoBackup: Boolean(settings?.google_drive_auto_backup),
            folderId: settings?.google_drive_folder_id || '',
            lastBackupAt: settings?.google_drive_last_backup_at || null,
            oauth: {
                clientId: String(settings?.google_client_id || process.env.GOOGLE_CLIENT_ID || '').trim(),
                hasClientSecret: Boolean(String(settings?.google_client_secret || process.env.GOOGLE_CLIENT_SECRET || '').trim()),
                redirectUri: String(settings?.google_redirect_uri || process.env.GOOGLE_REDIRECT_URI || '').trim(),
                frontendUrl: String(settings?.google_frontend_url || process.env.FRONTEND_URL || '').trim(),
                hasEncryptionKey: Boolean(resolveEncryptionKey(settings))
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

exports.saveOAuthConfig = async (req, res) => {
    try {
        await ensureSchema();
        const settings = await getSettings();

        const clientId = String(req.body?.clientId || '').trim();
        const incomingSecret = String(req.body?.clientSecret || '').trim();
        const existingSecret = String(settings?.google_client_secret || process.env.GOOGLE_CLIENT_SECRET || '').trim();
        const clientSecret = incomingSecret || existingSecret;

        const redirectUri = String(req.body?.redirectUri || '').trim();
        const frontendUrl = String(req.body?.frontendUrl || '').trim();
        const incomingEncKey = String(req.body?.encryptionKey || '').trim();

        if (!clientId) {
            return res.status(400).json({ success: false, message: 'Google Client ID wajib diisi.' });
        }
        if (!clientSecret) {
            return res.status(400).json({ success: false, message: 'Google Client Secret wajib diisi.' });
        }
        if (!redirectUri) {
            return res.status(400).json({ success: false, message: 'Redirect URI wajib diisi.' });
        }
        try {
            const parsedRedirect = new URL(redirectUri);
            if (!['http:', 'https:'].includes(parsedRedirect.protocol)) {
                throw new Error('Protocol harus http atau https');
            }
        } catch {
            return res.status(400).json({ success: false, message: 'Format Redirect URI tidak valid (harus diawali http:// atau https://).' });
        }
        if (frontendUrl) {
            try {
                const parsedFe = new URL(frontendUrl);
                if (!['http:', 'https:'].includes(parsedFe.protocol)) {
                    throw new Error('Protocol harus http atau https');
                }
            } catch {
                return res.status(400).json({ success: false, message: 'Format Frontend URL tidak valid (harus diawali http:// atau https://).' });
            }
        }
        if (incomingEncKey && incomingEncKey.length < 32) {
            return res.status(400).json({ success: false, message: 'Encryption Key minimal 32 karakter (atau kosongkan agar dibuat otomatis).' });
        }

        const encryptionKey = incomingEncKey || resolveEncryptionKey(settings) || crypto.randomBytes(32).toString('hex');

        if (settings) {
            await db.query(
                `UPDATE settings
                 SET google_client_id = ?, google_client_secret = ?, google_redirect_uri = ?,
                     google_frontend_url = ?, google_token_encryption_key = ?
                 WHERE id = ?`,
                [clientId, clientSecret, redirectUri, frontendUrl || null, encryptionKey, settings.id]
            );
        } else {
            await db.query(
                `INSERT INTO settings (google_client_id, google_client_secret, google_redirect_uri, google_frontend_url, google_token_encryption_key)
                 VALUES (?, ?, ?, ?, ?)`,
                [clientId, clientSecret, redirectUri, frontendUrl || null, encryptionKey]
            );
        }

        return res.json({
            success: true,
            message: 'Konfigurasi OAuth Google Drive berhasil disimpan ke server.'
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

exports.connect = async (req, res) => {
    try {
        await ensureSchema();
        const settings = await getSettings();
        await ensureEncryptionKey(settings);
        const config = getOAuthConfig(settings, false);
        const state = crypto.randomBytes(32).toString('hex');
        googleStates.set(state, {
            expiresAt: Date.now() + GOOGLE_STATE_TTL,
            frontendOrigin: getFrontendOrigin(req, settings)
        });
        for (const [key, value] of googleStates) {
            if (value.expiresAt < Date.now()) googleStates.delete(key);
        }

        const authorizationUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        authorizationUrl.search = new URLSearchParams({
            client_id: config.clientId,
            redirect_uri: config.redirectUri,
            response_type: 'code',
            scope: `openid email profile ${DRIVE_FILE_SCOPE}`,
            access_type: 'offline',
            prompt: 'consent',
            state
        }).toString();
        res.json({ success: true, authorizationUrl: authorizationUrl.toString() });
    } catch (error) {
        res.status(400).json({ success: false, message: error.message });
    }
};

exports.oauthCallback = async (req, res) => {
    const state = googleStates.get(String(req.query.state || ''));
    if (!state || state.expiresAt < Date.now()) {
        return res.status(400).send('Sesi koneksi Google tidak valid atau telah kedaluwarsa. Mulai kembali dari Pengaturan > Update & Cloud.');
    }
    googleStates.delete(String(req.query.state));

    const returnUrl = new URL('/', state.frontendOrigin);
    try {
        if (req.query.error) throw new Error(String(req.query.error));
        if (!req.query.code) throw new Error('Google tidak mengirim kode otorisasi.');
        await ensureSchema();
        const settings = await getSettings();
        const config = getOAuthConfig(settings, false);
        const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                code: String(req.query.code),
                client_id: config.clientId,
                client_secret: config.clientSecret,
                redirect_uri: config.redirectUri,
                grant_type: 'authorization_code'
            })
        });
        const tokens = await tokenResponse.json();
        if (!tokenResponse.ok) {
            throw new Error(tokens.error_description || tokens.error || 'Google menolak koneksi akun.');
        }
        if (!tokens.refresh_token) {
            throw new Error('Google tidak memberikan refresh token. Cabut akses aplikasi pada akun Google lalu hubungkan kembali.');
        }

        const userResponse = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
            headers: { Authorization: `Bearer ${tokens.access_token}` }
        });
        const user = await userResponse.json();
        if (!userResponse.ok) throw new Error(user.error?.message || 'Tidak dapat membaca akun Google.');
        await saveAccount({ refreshToken: tokens.refresh_token, email: user.email });
        returnUrl.searchParams.set('googleDrive', 'connected');
        res.redirect(returnUrl.toString());
    } catch (error) {
        console.error('Koneksi Google Drive gagal:', error.message);
        returnUrl.searchParams.set('googleDrive', 'error');
        res.redirect(returnUrl.toString());
    }
};

exports.saveConfig = async (req, res) => {
    try {
        await ensureSchema();
        const enabled = req.body?.enabled === true || req.body?.enabled === 1 || req.body?.enabled === 'true';
        const folderId = String(req.body?.folderId || '').trim();
        if (folderId.length > 255) {
            return res.status(400).json({ success: false, message: 'ID folder Google Drive terlalu panjang.' });
        }

        const settings = await getSettings();
        if (enabled && !settings?.google_drive_refresh_token) {
            return res.status(400).json({ success: false, message: 'Hubungkan akun Google Drive sebelum mengaktifkan backup harian.' });
        }
        if (settings) {
            await db.query(
                'UPDATE settings SET google_drive_auto_backup = ?, google_drive_folder_id = ? WHERE id = ?',
                [enabled ? 1 : 0, folderId || null, settings.id]
            );
        } else {
            await db.query(
                'INSERT INTO settings (google_drive_auto_backup, google_drive_folder_id) VALUES (?, ?)',
                [enabled ? 1 : 0, folderId || null]
            );
        }
        res.json({ success: true, message: 'Pengaturan Google Drive berhasil disimpan.' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

exports.backupNow = async (req, res) => {
    try {
        await ensureSchema();
        const settings = await getSettings();
        if (!settings?.google_drive_refresh_token) {
            return res.status(400).json({ success: false, message: 'Hubungkan akun Google Drive sebelum membuat backup.' });
        }
        const fileName = await performBackupData('backup');
        const uploaded = await uploadBackupToDrive(
            fileName,
            settings.google_drive_folder_id,
            settings.google_drive_refresh_token,
            settings
        );
        await db.query('UPDATE settings SET google_drive_last_backup_at = NOW() WHERE id = ?', [settings.id]);
        res.json({
            success: true,
            message: 'Backup database berhasil disimpan ke Google Drive.',
            fileName: uploaded.name,
            webViewLink: uploaded.webViewLink || null
        });
    } catch (error) {
        console.error('Backup Google Drive gagal:', error.message);
        res.status(500).json({ success: false, message: error.message });
    }
};

const localDateString = (date = new Date()) => [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
].join('-');

const runDailyBackup = async () => {
    await ensureSchema();
    const connection = await db.getConnection();
    let lockAcquired = false;
    try {
        const [lockRows] = await connection.query("SELECT GET_LOCK('poskasir-google-drive-daily-backup', 0) AS acquired");
        lockAcquired = Number(lockRows[0]?.acquired) === 1;
        if (!lockAcquired) return;

        const settings = await getSettings(connection);
        if (!settings?.google_drive_auto_backup || !settings.google_drive_refresh_token) return;
        if (settings.last_backup_date === localDateString()) return;

        const fileName = await performBackupData('autobackup');
        await uploadBackupToDrive(
            fileName,
            settings.google_drive_folder_id,
            settings.google_drive_refresh_token,
            settings
        );
        await connection.query('UPDATE settings SET google_drive_last_backup_at = NOW() WHERE id = ?', [settings.id]);
        console.log(`Backup harian Google Drive berhasil: ${fileName}`);
    } finally {
        if (lockAcquired) {
            await connection.query("SELECT RELEASE_LOCK('poskasir-google-drive-daily-backup')");
        }
        connection.release();
    }
};

exports.startDailyBackupScheduler = () => {
    if (schedulerStarted) return;
    schedulerStarted = true;
    const timer = setInterval(() => {
        runDailyBackup().catch(error => {
            console.error('Backup harian Google Drive gagal:', error.message);
        });
    }, 15 * 60 * 1000);
    timer.unref();
    runDailyBackup().catch(error => {
        console.error('Pemeriksaan backup harian Google Drive gagal:', error.message);
    });
};
