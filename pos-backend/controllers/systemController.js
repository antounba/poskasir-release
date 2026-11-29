// File: controllers/systemController.js
const db = require('../config/db');
const { ensureDefaultCustomer } = require('./customerController');
const { getMachineId } = require('../utils/machineId');
const fs = require('fs');
const path = require('path');

const BACKUP_DIR = path.join(__dirname, '../backups');
if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

const DEFAULT_EXCEPTIONS = [
    'settings',
    'nota_template',
    'barcode_templates',
    'users',
    'menu_access',
    'app_license',
    'app_update_config',
    'qris_accounts',
    'qris_notif_settings',
    'units',
    'categories',
    'brands'
];
const HIDDEN_TABLES = [
    'settings',
    'nota_template',
    'barcode_templates',
    'users',
    'menu_access',
    'app_license',
    'app_update_config',
    'qris_accounts',
    'qris_notif_settings',
    'units',
    'categories',
    'brands'
];
const BACKUP_FILENAME_PATTERN = /^(?:backup|autobackup|pre-restore|pre-reset)-\d+\.json$/;
const OPTIONAL_RESTORE_COLUMNS = {
    settings: {
        google_drive_refresh_token: null,
        google_drive_email: null,
        google_drive_auto_backup: 0,
        google_drive_folder_id: null,
        google_drive_last_backup_at: null
    }
};

// Ambil Daftar Tabel
exports.getTables = async (req, res) => {
    try {
        const [rows] = await db.query('SHOW TABLES');
        const allTables = rows.map(r => Object.values(r)[0]);

        // Saring tabel agar tabel pokok pengaturan tidak ditampilkan ke modal pilihan reset
        const tables = allTables.filter(t => !HIDDEN_TABLES.includes(t));

        res.json({
            success: true,
            tables,
            protectedTables: HIDDEN_TABLES,
            defaultExceptions: [] // Tabel tersembunyi tetap aman karena sudah difilter
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

// Helper: Bersihkan file jika lebih dari 10
const cleanupOldBackups = () => {
    if (!fs.existsSync(BACKUP_DIR)) return;
    const files = fs.readdirSync(BACKUP_DIR)
        .filter(f => f.endsWith('.json'))
        .map(f => ({ name: f, time: fs.statSync(path.join(BACKUP_DIR, f)).mtime.getTime() }))
        .sort((a, b) => b.time - a.time);

    if (files.length > 10) {
        files.slice(10).forEach(file => {
            fs.unlinkSync(path.join(BACKUP_DIR, file.name));
        });
    }
};

// Helper: Proses Inti Backup ke JSON
const performBackupData = async (prefix = 'backup') => {
    const connection = await db.getConnection();
    let transactionStarted = false;
    try {
        await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        await connection.beginTransaction();
        transactionStarted = true;

        const [tablesResult] = await connection.query('SHOW TABLES');
        const tables = tablesResult.map(row => Object.values(row)[0]);
        const backupPayload = {
            version: '1.0',
            timestamp: new Date().toISOString(),
            tables: {}
        };

        for (const table of tables) {
            const [rows] = await connection.query(`SELECT * FROM \`${table}\``);
            backupPayload.tables[table] = rows;
        }

        await connection.commit();
        transactionStarted = false;

        const fileName = `${prefix}-${Date.now()}.json`;
        const filePath = path.join(BACKUP_DIR, fileName);
        const temporaryPath = `${filePath}.tmp`;
        try {
            fs.writeFileSync(temporaryPath, JSON.stringify(backupPayload, null, 2), { flag: 'wx' });
            fs.renameSync(temporaryPath, filePath);
        } catch (err) {
            if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
            throw err;
        }
        cleanupOldBackups();
        return fileName;
    } catch (err) {
        if (transactionStarted) await connection.rollback();
        throw err;
    } finally {
        connection.release();
    }
};

// 1. Manual Backup (Simpan ke Server dengan prefix 'backup-')
exports.createBackup = async (req, res) => {
    try {
        const fileName = await performBackupData('backup');
        res.json({ success: true, message: 'Backup berhasil dibuat ke server!', fileName });
    } catch (err) {
        console.error('Backup Error:', err);
        res.status(500).json({ success: false, message: err.message });
    }
};

// 2. Ambil Daftar File Backup di Server
exports.getBackupList = async (req, res) => {
    try {
        if (!fs.existsSync(BACKUP_DIR)) {
            return res.json({ success: true, files: [] });
        }

        const files = fs.readdirSync(BACKUP_DIR)
            .filter(f => f.endsWith('.json'))
            .map(f => {
                const filePath = path.join(BACKUP_DIR, f);
                const stats = fs.statSync(filePath);
                return {
                    filename: f,
                    size: (stats.size / 1024).toFixed(2) + ' KB',
                    createdAt: stats.mtime
                };
            })
            .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

        res.json({ success: true, files });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

// 3. Download File Backup JSON
exports.downloadBackupFile = async (req, res) => {
    let filePath;
    try {
        filePath = getSafeBackupPath(req.params.filename);
    } catch (err) {
        return res.status(400).json({ success: false, message: err.message });
    }

    if (fs.existsSync(filePath)) {
        res.download(filePath);
    } else {
        res.status(404).json({ success: false, message: 'File backup tidak ditemukan.' });
    }
};

const getSafeBackupPath = (filename) => {
    if (typeof filename !== 'string' || !BACKUP_FILENAME_PATTERN.test(filename)) {
        throw new Error('Nama file backup tidak valid.');
    }
    return path.join(BACKUP_DIR, filename);
};

const ensureAllSchemasBeforeRestore = async () => {
    const tasks = [
        () => require('./authController').ensurePinColumn?.(),
        () => require('./notaTemplateController').ensureSchemaUpdates?.(),
        () => require('./depositController').ensureDepositTable?.(),
        () => require('./licenseController').ensureLicenseTable?.(),
        () => require('./qrisController').ensureQrisTable?.(),
        () => require('./updateController').ensureUpdateTable?.(),
        () => require('./googleDriveController').ensureSchema?.()
    ];
    await Promise.allSettled(tasks.map(fn => Promise.resolve().then(fn)));
};

const readAndValidateBackup = async (filePath) => {
    let backupData;
    try {
        backupData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (err) {
        throw new Error(`File backup tidak dapat dibaca sebagai JSON: ${err.message}`);
    }

    if (!backupData || backupData.version !== '1.0' || !backupData.tables ||
        typeof backupData.tables !== 'object' || Array.isArray(backupData.tables)) {
        throw new Error('Format atau versi file backup tidak didukung.');
    }

    await ensureAllSchemasBeforeRestore();

    const [tableRows] = await db.query('SHOW TABLES');
    const currentTables = tableRows.map(row => Object.values(row)[0]).sort();
    const backupTables = Object.keys(backupData.tables).sort();
    const tablesToRestore = currentTables.filter(table => backupTables.includes(table));
    if (tablesToRestore.length === 0) {
        throw new Error('Backup tidak cocok dengan database saat ini (tidak ada tabel yang sesuai). Data tidak diubah.');
    }

    const [columnRows] = await db.query(
        `SELECT TABLE_NAME, COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_DEFAULT
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()
         ORDER BY TABLE_NAME, ORDINAL_POSITION`
    );
    const columnsByTable = new Map();
    const columnTypesByTable = new Map();
    const columnMetaByTable = new Map();
    for (const row of columnRows) {
        const columns = columnsByTable.get(row.TABLE_NAME) || [];
        columns.push(row.COLUMN_NAME);
        columnsByTable.set(row.TABLE_NAME, columns);

        const columnTypes = columnTypesByTable.get(row.TABLE_NAME) || new Map();
        columnTypes.set(row.COLUMN_NAME, row.DATA_TYPE);
        columnTypesByTable.set(row.TABLE_NAME, columnTypes);

        const columnMeta = columnMetaByTable.get(row.TABLE_NAME) || new Map();
        columnMeta.set(row.COLUMN_NAME, {
            nullable: row.IS_NULLABLE === 'YES',
            hasDefault: row.COLUMN_DEFAULT !== null
        });
        columnMetaByTable.set(row.TABLE_NAME, columnMeta);
    }

    let existingSettingsRows = [];
    const availableOptionalSettingsColumns = Object.keys(OPTIONAL_RESTORE_COLUMNS.settings)
        .filter(column => columnsByTable.get('settings')?.includes(column));
    const needsCurrentSettings = Array.isArray(backupData.tables.settings) &&
        backupData.tables.settings.some(row =>
            row && availableOptionalSettingsColumns.some(column =>
                !Object.prototype.hasOwnProperty.call(row, column)
            )
        );
    if (needsCurrentSettings && availableOptionalSettingsColumns.length) {
        const [rows] = await db.query(
            `SELECT id, ${availableOptionalSettingsColumns.map(column => `\`${column}\``).join(', ')}
             FROM settings`
        );
        existingSettingsRows = rows;
    }

    const insertColumnsByTable = new Map();
    for (const table of tablesToRestore) {
        if (!/^[A-Za-z0-9_]+$/.test(table) || !Array.isArray(backupData.tables[table])) {
            throw new Error(`Data tabel "${table}" tidak valid.`);
        }

        const expectedColumns = columnsByTable.get(table) || [];
        const metaMap = columnMetaByTable.get(table) || new Map();
        const optionalColumns = OPTIONAL_RESTORE_COLUMNS[table] || {};
        const tableRowsData = backupData.tables[table];

        // Tentukan kolom yang tersedia di backup & target DB
        const sampleKeys = new Set();
        for (const [index, row] of tableRowsData.entries()) {
            if (!row || typeof row !== 'object' || Array.isArray(row)) {
                throw new Error(`Baris ${index + 1} pada tabel "${table}" tidak valid.`);
            }
            for (const k of Object.keys(row)) sampleKeys.add(k);
        }

        const activeColumns = expectedColumns.filter((column) => {
            if (tableRowsData.length === 0) return true;
            if (sampleKeys.has(column)) return true;
            if (Object.prototype.hasOwnProperty.call(optionalColumns, column)) return true;
            const meta = metaMap.get(column);
            if (meta && (meta.nullable || meta.hasDefault)) return false; // biarkan MySQL isi NULL/DEFAULT
            throw new Error(`Struktur kolom backup tabel "${table}" tidak cocok (kolom wajib "${column}" tidak ada). Data tidak diubah.`);
        });

        insertColumnsByTable.set(table, activeColumns);

        for (const row of tableRowsData) {
            const missingOptional = expectedColumns.filter(column =>
                !Object.prototype.hasOwnProperty.call(row, column) &&
                Object.prototype.hasOwnProperty.call(optionalColumns, column)
            );
            if (missingOptional.length) {
                const currentRow = existingSettingsRows.find(existing => existing.id === row.id) || existingSettingsRows[0];
                for (const column of missingOptional) {
                    row[column] = currentRow?.[column] ?? optionalColumns[column];
                }
            }
        }
    }

    return { backupData, tables: tablesToRestore, columnsByTable: insertColumnsByTable, columnTypesByTable };
};

const normalizeBackupValue = (value, dataType) => {
    const normalizedType = String(dataType || '').toLowerCase();
    if (typeof value !== 'string' || !['date', 'datetime', 'timestamp'].includes(normalizedType)) {
        return value;
    }

    const isoDate = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/;
    if (!isoDate.test(value)) return value;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    const datePart = [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')
    ].join('-');

    if (normalizedType === 'date') return datePart;
    const timePart = [
        String(date.getHours()).padStart(2, '0'),
        String(date.getMinutes()).padStart(2, '0'),
        String(date.getSeconds()).padStart(2, '0')
    ].join(':');
    return `${datePart} ${timePart}`;
};

const executeRestoreFromJsonPath = async (filePath) => {
    const validated = await readAndValidateBackup(filePath);
    const safetyBackup = await performBackupData('pre-restore');
    const currentMachineId = getMachineId();
    const connection = await db.getConnection();
    let transactionStarted = false;
    let foreignKeyChecksDisabled = false;

    try {
        await connection.beginTransaction();
        transactionStarted = true;
        await connection.query('SET FOREIGN_KEY_CHECKS = 0');
        foreignKeyChecksDisabled = true;

        // Cek apakah backup berasal dari mesin yang sama atau berbeda
        const backupLicenseRows = Array.isArray(validated.backupData.tables.app_license)
            ? validated.backupData.tables.app_license
            : [];
        const isSameMachineBackup = backupLicenseRows.some(
            row => String(row?.machine_id || '').trim() === currentMachineId
        );

        let hasCurrentLicense = false;
        if (validated.tables.includes('app_license')) {
            const [licRows] = await connection.query('SELECT COUNT(*) AS cnt FROM `app_license`');
            hasCurrentLicense = Number(licRows?.[0]?.cnt || 0) > 0;
        }

        // Lindungi lisensi (& config update server) jika restore dari mesin berbeda dan server tujuan sudah punya lisensi
        const skippedTables = new Set();
        if (!isSameMachineBackup && hasCurrentLicense) {
            skippedTables.add('app_license');
            if (validated.tables.includes('app_update_config')) {
                skippedTables.add('app_update_config');
            }
        }

        for (const table of validated.tables) {
            if (skippedTables.has(table)) continue;
            await connection.query(`DELETE FROM \`${table}\``);
        }

        for (const table of validated.tables) {
            if (skippedTables.has(table)) continue;
            const columns = validated.columnsByTable.get(table) || [];
            if (columns.length === 0) continue;
            const quotedColumns = columns.map(column => `\`${column}\``).join(', ');
            const placeholders = columns.map(() => '?').join(', ');
            const insertSql = `INSERT INTO \`${table}\` (${quotedColumns}) VALUES (${placeholders})`;
            const columnTypes = validated.columnTypesByTable.get(table) || new Map();

            for (const row of validated.backupData.tables[table]) {
                await connection.query(insertSql, columns.map(column =>
                    normalizeBackupValue(row[column], columnTypes.get(column))
                ));
            }
        }

        await connection.query('SET FOREIGN_KEY_CHECKS = 1');
        foreignKeyChecksDisabled = false;
        await connection.commit();
        transactionStarted = false;
        return safetyBackup;
    } catch (err) {
        if (transactionStarted) await connection.rollback();
        throw err;
    } finally {
        try {
            if (foreignKeyChecksDisabled) {
                await connection.query('SET FOREIGN_KEY_CHECKS = 1');
            }
        } finally {
            connection.release();
        }
    }
};

// 4. Restore dari Server
exports.restoreBackup = async (req, res) => {
    let filePath;
    try {
        filePath = getSafeBackupPath(req.params.filename);
    } catch (err) {
        return res.status(400).json({ success: false, message: err.message });
    }

    if (!fs.existsSync(filePath)) {
        return res.status(404).json({ success: false, message: 'File backup server tidak ditemukan.' });
    }

    try {
        const safetyBackup = await executeRestoreFromJsonPath(filePath);
        res.json({
            success: true,
            message: 'Database berhasil direstore. Backup otomatis database sebelum restore berhasil dibuat.',
            safetyBackup
        });
    } catch (err) {
        res.status(500).json({ success: false, message: 'Gagal restore database: ' + err.message });
    }
};

// 5. Restore dari Upload Luar
exports.restoreUpload = async (req, res) => {
    if (!req.file) {
        return res.status(400).json({ success: false, message: 'Tidak ada file json yang diunggah.' });
    }

    const filePath = req.file.path;
    try {
        const safetyBackup = await executeRestoreFromJsonPath(filePath);
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        res.json({
            success: true,
            message: 'Database berhasil direstore. Backup otomatis database sebelum restore berhasil dibuat.',
            safetyBackup
        });
    } catch (err) {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        res.status(500).json({ success: false, message: 'Gagal restore file upload: ' + err.message });
    }
};

// 6. Reset Data Selektif
exports.resetDatabase = async (req, res) => {
    const { excludedTables, confirmationText } = req.body;

    if (confirmationText !== 'RESET DATA') {
        return res.status(400).json({ success: false, message: 'Konfirmasi teks salah! Ketik "RESET DATA" dengan benar.' });
    }

    let safetyBackup;
    try {
        safetyBackup = await performBackupData('pre-reset');
    } catch (err) {
        console.error('Gagal membuat backup sebelum reset:', err);
        return res.status(500).json({
            success: false,
            message: `Reset dibatalkan karena backup pengaman gagal dibuat: ${err.message}`
        });
    }

    const connection = await db.getConnection();
    let transactionStarted = false;
    let foreignKeyChecksDisabled = false;
    try {
        const [tablesResult] = await connection.query('SHOW TABLES');
        const allTables = tablesResult.map(r => Object.values(r)[0]);

        const userExceptions = Array.isArray(excludedTables)
            ? excludedTables.filter(table => typeof table === 'string' && allTables.includes(table))
            : [];
        const safeExceptions = [...new Set([...DEFAULT_EXCEPTIONS, ...userExceptions])];

        const tablesToReset = allTables.filter(t => !safeExceptions.includes(t));

        await connection.beginTransaction();
        transactionStarted = true;
        await connection.query('SET FOREIGN_KEY_CHECKS = 0');
        foreignKeyChecksDisabled = true;

        const defaultCustomerId = await ensureDefaultCustomer(connection);
        for (const table of tablesToReset) {
            if (table === 'customers') {
                await connection.query(
                    'DELETE FROM `customers` WHERE id != ?',
                    [defaultCustomerId]
                );
            } else {
                await connection.query(`DELETE FROM \`${table}\``);
            }
        }

        await connection.query('SET FOREIGN_KEY_CHECKS = 1');
        foreignKeyChecksDisabled = false;
        await connection.commit();
        transactionStarted = false;

        res.json({
            success: true,
            message: 'Data transaksi berhasil direset. Users dan pelanggan CUST-001 tetap dipertahankan.',
            safetyBackup
        });
    } catch (err) {
        if (transactionStarted) await connection.rollback();
        res.status(500).json({ success: false, message: err.message });
    } finally {
        try {
            if (foreignKeyChecksDisabled) {
                await connection.query('SET FOREIGN_KEY_CHECKS = 1');
            }
        } finally {
            connection.release();
        }
    }
};

// 7. Auto-Backup Status & Background Job (Setiap 6 Jam)
exports.getAutoBackupStatus = async (req, res) => {
    try {
        const [rows] = await db.query('SELECT auto_backup FROM settings LIMIT 1');
        const isEnabled = rows.length > 0 ? Boolean(rows[0].auto_backup) : false;
        res.json({ success: true, enabled: isEnabled });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

exports.toggleAutoBackup = async (req, res) => {
    const enabledVal = req.body.enabled ? 1 : 0;
    try {
        const [rows] = await db.query('SELECT id FROM settings LIMIT 1');
        if (rows.length > 0) {
            await db.query('UPDATE settings SET auto_backup = ? WHERE id = ?', [enabledVal, rows[0].id]);
        } else {
            await db.query('INSERT INTO settings (auto_backup) VALUES (?)', [enabledVal]);
        }

        res.json({
            success: true,
            message: `Auto backup berhasil ${enabledVal ? 'diaktifkan' : 'dinonaktifkan'}.`
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

exports.performBackupData = performBackupData;

// Background Task: Jalankan Auto-Backup setiap 6 Jam jika diaktifkan
setInterval(async () => {
    try {
        const [rows] = await db.query('SELECT auto_backup FROM settings LIMIT 1');
        if (rows.length > 0 && rows[0].auto_backup) {
            await performBackupData('autobackup');
            console.log('📦 Auto-backup (tiap 6 jam) berhasil dijalankan.');
        }
    } catch (err) {
        console.error('Error background auto-backup:', err);
    }
}, 6 * 60 * 60 * 1000); // 6 Jam dalam milidetik