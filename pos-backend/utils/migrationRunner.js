// File: pos-backend/utils/migrationRunner.js
// Runner migrasi database otomatis (aman & idempotent) saat update aplikasi maupun startup server.
// Mendukung file .js (export async up({ db, helpers })) dan .sql di folder pos-backend/migrations/.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../config/db');

const MIGRATIONS_DIR = path.resolve(__dirname, '..', 'migrations');

// Kode error MariaDB/MySQL yang aman diabaikan untuk DDL idempotent
const SAFE_IDEMPOTENT_CODES = new Set([
    'ER_TABLE_EXISTS_ERROR', // 1050: Table already exists
    'ER_DUP_FIELDNAME',      // 1060: Duplicate column name
    'ER_DUP_KEYNAME',        // 1061: Duplicate key/index name
]);

function quoteIdent(name) {
    return '`' + String(name || '').replace(/`/g, '') + '`';
}

const helpers = {
    async tableExists(tableName) {
        const [rows] = await db.query(
            `SELECT 1 FROM INFORMATION_SCHEMA.TABLES
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? LIMIT 1`,
            [tableName]
        );
        return rows.length > 0;
    },

    async columnExists(tableName, columnName) {
        const [rows] = await db.query(
            `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
            [tableName, columnName]
        );
        return rows.length > 0;
    },

    async indexExists(tableName, indexName) {
        const [rows] = await db.query(
            `SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
            [tableName, indexName]
        );
        return rows.length > 0;
    },

    async ensureTable(createTableSql) {
        await db.query(createTableSql);
    },

    async ensureColumn(tableName, columnName, columnDefinition) {
        const exists = await helpers.columnExists(tableName, columnName);
        if (exists) return false;
        try {
            await db.query(
                `ALTER TABLE ${quoteIdent(tableName)} ADD COLUMN ${quoteIdent(columnName)} ${columnDefinition}`
            );
            return true;
        } catch (err) {
            if (err.code === 'ER_DUP_FIELDNAME') return false;
            throw err;
        }
    },

    async ensureIndex(tableName, indexName, columnsSql, unique = false) {
        const exists = await helpers.indexExists(tableName, indexName);
        if (exists) return false;
        const kind = unique ? 'UNIQUE INDEX' : 'INDEX';
        try {
            await db.query(
                `ALTER TABLE ${quoteIdent(tableName)} ADD ${kind} ${quoteIdent(indexName)} (${columnsSql})`
            );
            return true;
        } catch (err) {
            if (err.code === 'ER_DUP_KEYNAME') return false;
            throw err;
        }
    }
};

async function ensureMigrationsTable() {
    await db.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            id INT AUTO_INCREMENT PRIMARY KEY,
            filename VARCHAR(255) NOT NULL UNIQUE,
            checksum VARCHAR(64) NOT NULL,
            applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);
}

function splitSqlStatements(sqlText) {
    const cleaned = String(sqlText || '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split(/\r?\n/)
        .filter((line) => !line.trim().startsWith('--'))
        .join('\n');

    return cleaned
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);
}

function listMigrationFiles() {
    if (!fs.existsSync(MIGRATIONS_DIR)) return [];
    return fs
        .readdirSync(MIGRATIONS_DIR)
        .filter((f) => /^\d+_.*\.(js|sql)$/i.test(f))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

async function runMigrations() {
    await ensureMigrationsTable();
    const files = listMigrationFiles();
    const [rows] = await db.query('SELECT filename FROM schema_migrations');
    const appliedSet = new Set((rows || []).map((r) => r.filename));

    const applied = [];
    const skipped = [];

    for (const filename of files) {
        if (appliedSet.has(filename)) {
            skipped.push(filename);
            continue;
        }

        const fullPath = path.join(MIGRATIONS_DIR, filename);
        const content = fs.readFileSync(fullPath, 'utf8');
        const checksum = crypto.createHash('sha256').update(content).digest('hex');

        if (filename.toLowerCase().endsWith('.js')) {
            // Hapus cache require agar jika file baru hasil update terbaca fresh
            delete require.cache[require.resolve(fullPath)];
            const mod = require(fullPath);
            if (typeof mod.up !== 'function') {
                throw new Error(`Migrasi ${filename} tidak memiliki fungsi export "up".`);
            }
            await mod.up({ db, helpers });
        } else if (filename.toLowerCase().endsWith('.sql')) {
            const statements = splitSqlStatements(content);
            for (const stmt of statements) {
                try {
                    await db.query(stmt);
                } catch (err) {
                    if (SAFE_IDEMPOTENT_CODES.has(err.code)) {
                        continue;
                    }
                    throw new Error(`Gagal menjalankan SQL di ${filename}: ${err.message}`);
                }
            }
        }

        await db.query(
            'INSERT INTO schema_migrations (filename, checksum) VALUES (?, ?)',
            [filename, checksum]
        );
        applied.push(filename);
        console.log(`✅ [Migration] Berhasil menerapkan: ${filename}`);
    }

    return {
        applied,
        skipped,
        totalFiles: files.length
    };
}

async function getMigrationStatus() {
    await ensureMigrationsTable();
    const files = listMigrationFiles();
    const [rows] = await db.query(
        'SELECT filename, applied_at FROM schema_migrations ORDER BY id DESC'
    );
    const appliedMap = new Map((rows || []).map((r) => [r.filename, r.applied_at]));
    const pending = files.filter((f) => !appliedMap.has(f));

    return {
        totalFiles: files.length,
        appliedCount: rows.length,
        pendingCount: pending.length,
        pending,
        lastApplied: rows[0]?.filename || null,
        lastAppliedAt: rows[0]?.applied_at || null
    };
}

module.exports = {
    MIGRATIONS_DIR,
    helpers,
    ensureMigrationsTable,
    runMigrations,
    getMigrationStatus
};
