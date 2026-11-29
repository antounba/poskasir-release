// File: controllers/depositController.js
const fs = require('fs/promises');
const path = require('path');
const db = require('../config/db');

const legacyDepositFilePath = path.join(__dirname, '../data/customer-deposits.json');
let ensureTablePromise = null;

function toSqlDatetime(value) {
    const d = value ? new Date(value) : new Date();
    const safeDate = Number.isNaN(d.getTime()) ? new Date() : d;
    const pad = (n) => String(n).padStart(2, '0');
    return `${safeDate.getFullYear()}-${pad(safeDate.getMonth() + 1)}-${pad(safeDate.getDate())} ${pad(safeDate.getHours())}:${pad(safeDate.getMinutes())}:${pad(safeDate.getSeconds())}`;
}

async function migrateLegacyJsonIfNeeded() {
    try {
        const raw = await fs.readFile(legacyDepositFilePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length === 0) {
            await fs.unlink(legacyDepositFilePath).catch(() => {});
            return;
        }

        const [countRows] = await db.query('SELECT COUNT(*) AS cnt FROM `deposit`');
        if (Number(countRows[0]?.cnt || 0) === 0) {
            for (const item of parsed) {
                const nominal = Math.round(Number(item.nominal) || 0);
                if (!item.customer_id || nominal <= 0) continue;
                const tipe = ['TOPUP', 'POTONG_CASHBON', 'PENARIKAN'].includes(item.tipe) ? item.tipe : 'TOPUP';
                await db.query(
                    `INSERT INTO \`deposit\`
                    (no_referensi, customer_id, kode_pelanggan, nama_pelanggan, tipe, nominal, metode, tanggal, keterangan, no_faktur_terkait)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        String(item.no_referensi || `DEP-${Date.now().toString().slice(-6)}`).slice(0, 50),
                        Number(item.customer_id),
                        String(item.kode_pelanggan || '').trim().slice(0, 30),
                        String(item.nama_pelanggan || 'Pelanggan').trim().slice(0, 120),
                        tipe,
                        nominal,
                        String(item.metode || 'Tunai').trim().slice(0, 50),
                        toSqlDatetime(item.tanggal || item.created_at),
                        String(item.keterangan || '').trim(),
                        item.no_faktur_terkait ? String(item.no_faktur_terkait).slice(0, 80) : null
                    ]
                );
            }
        }
        // Hapus file JSON lama setelah migrasi agar data tidak muncul lagi setelah Reset Data
        await fs.unlink(legacyDepositFilePath).catch(() => {});
    } catch (err) {
        if (err.code !== 'ENOENT') {
            console.warn('Migrasi data deposit JSON ke tabel deposit dilewati:', err.message);
        }
    }
}

async function ensureDepositTable() {
    if (!ensureTablePromise) {
        ensureTablePromise = (async () => {
            await db.query(`
                CREATE TABLE IF NOT EXISTS \`deposit\` (
                    \`id\` int NOT NULL AUTO_INCREMENT,
                    \`no_referensi\` varchar(50) COLLATE utf8mb4_general_ci NOT NULL,
                    \`customer_id\` int NOT NULL,
                    \`kode_pelanggan\` varchar(30) COLLATE utf8mb4_general_ci DEFAULT NULL,
                    \`nama_pelanggan\` varchar(120) COLLATE utf8mb4_general_ci NOT NULL,
                    \`tipe\` enum('TOPUP','POTONG_CASHBON','PENARIKAN') COLLATE utf8mb4_general_ci NOT NULL DEFAULT 'TOPUP',
                    \`nominal\` decimal(14,2) NOT NULL DEFAULT '0.00',
                    \`metode\` varchar(50) COLLATE utf8mb4_general_ci DEFAULT 'Tunai',
                    \`tanggal\` datetime DEFAULT CURRENT_TIMESTAMP,
                    \`keterangan\` text COLLATE utf8mb4_general_ci,
                    \`no_faktur_terkait\` varchar(80) COLLATE utf8mb4_general_ci DEFAULT NULL,
                    \`created_at\` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
                    \`updated_at\` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                    PRIMARY KEY (\`id\`),
                    KEY \`idx_deposit_customer\` (\`customer_id\`),
                    KEY \`idx_deposit_ref\` (\`no_referensi\`)
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci
            `);
            await migrateLegacyJsonIfNeeded();
        })().catch((err) => {
            ensureTablePromise = null;
            throw err;
        });
    }
    return ensureTablePromise;
}

exports.ensureDepositTable = ensureDepositTable;

exports.getAllDeposits = async (req, res) => {
    try {
        await ensureDepositTable();
        const [rows] = await db.query(
            `SELECT d.*, COALESCE(c.nama, d.nama_pelanggan) AS nama_pelanggan_aktif,
                    COALESCE(c.kode_pelanggan, d.kode_pelanggan) AS kode_pelanggan_aktif
             FROM \`deposit\` d
             LEFT JOIN \`customers\` c ON c.id = d.customer_id
             ORDER BY COALESCE(d.tanggal, d.created_at) DESC, d.id DESC`
        );

        const data = (rows || []).map(row => ({
            id: row.id,
            no_referensi: row.no_referensi,
            customer_id: Number(row.customer_id || 0),
            kode_pelanggan: row.kode_pelanggan_aktif || row.kode_pelanggan || '',
            nama_pelanggan: row.nama_pelanggan_aktif || row.nama_pelanggan || '',
            tipe: row.tipe,
            nominal: Math.round(Number(row.nominal || 0)),
            metode: row.metode || 'Tunai',
            tanggal: row.tanggal || row.created_at,
            keterangan: row.keterangan || '',
            no_faktur_terkait: row.no_faktur_terkait || null,
            created_at: row.created_at,
            updated_at: row.updated_at
        }));

        return res.json({ success: true, data });
    } catch (error) {
        console.error('Error getAllDeposits:', error);
        return res.status(500).json({ success: false, message: 'Gagal memuat data deposit pelanggan.' });
    }
};

exports.createDeposit = async (req, res) => {
    try {
        await ensureDepositTable();
        const {
            no_referensi,
            customer_id,
            kode_pelanggan,
            nama_pelanggan,
            tipe, // 'TOPUP' | 'POTONG_CASHBON' | 'PENARIKAN'
            nominal,
            metode,
            tanggal,
            keterangan,
            no_faktur_terkait
        } = req.body || {};

        const cleanNominal = Math.round(Number(nominal) || 0);
        const cleanCustomerId = Number(customer_id || 0);
        const cleanCustomerName = String(nama_pelanggan || '').trim();

        if ((!cleanCustomerId && !cleanCustomerName) || cleanNominal <= 0) {
            return res.status(400).json({
                success: false,
                message: 'Pelanggan dan nominal deposit (lebih dari 0) wajib diisi.'
            });
        }

        const safeTipe = ['TOPUP', 'POTONG_CASHBON', 'PENARIKAN'].includes(tipe) ? tipe : 'TOPUP';
        const safeRef = String(no_referensi || `DEP-${Date.now().toString().slice(-6)}`).trim().slice(0, 50);
        const safeCode = String(kode_pelanggan || '').trim().slice(0, 30);
        const safeName = (cleanCustomerName || 'Pelanggan').slice(0, 120);
        const safeMetode = String(metode || 'Tunai').trim().slice(0, 50);
        const safeTanggal = toSqlDatetime(tanggal);
        const safeKet = String(keterangan || '').trim();
        const safeFaktur = no_faktur_terkait ? String(no_faktur_terkait).trim().slice(0, 80) : null;

        const [result] = await db.query(
            `INSERT INTO \`deposit\`
            (no_referensi, customer_id, kode_pelanggan, nama_pelanggan, tipe, nominal, metode, tanggal, keterangan, no_faktur_terkait)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [safeRef, cleanCustomerId, safeCode, safeName, safeTipe, cleanNominal, safeMetode, safeTanggal, safeKet, safeFaktur]
        );

        const [rows] = await db.query('SELECT * FROM `deposit` WHERE id = ? LIMIT 1', [result.insertId]);
        const inserted = rows[0] || {
            id: result.insertId,
            no_referensi: safeRef,
            customer_id: cleanCustomerId,
            kode_pelanggan: safeCode,
            nama_pelanggan: safeName,
            tipe: safeTipe,
            nominal: cleanNominal,
            metode: safeMetode,
            tanggal: safeTanggal,
            keterangan: safeKet,
            no_faktur_terkait: safeFaktur
        };

        return res.json({
            success: true,
            message: 'Data deposit pelanggan berhasil disimpan ke database.',
            data: {
                ...inserted,
                nominal: Math.round(Number(inserted.nominal || cleanNominal))
            }
        });
    } catch (error) {
        console.error('Error createDeposit:', error);
        return res.status(500).json({ success: false, message: 'Gagal menyimpan data deposit pelanggan.' });
    }
};

exports.updateDeposit = async (req, res) => {
    try {
        await ensureDepositTable();
        const targetId = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(targetId) || targetId <= 0) {
            return res.status(400).json({ success: false, message: 'ID transaksi deposit tidak valid.' });
        }

        const {
            no_referensi,
            customer_id,
            kode_pelanggan,
            nama_pelanggan,
            tipe,
            nominal,
            metode,
            tanggal,
            keterangan
        } = req.body || {};

        const cleanNominal = Math.round(Number(nominal) || 0);
        if (!customer_id || cleanNominal <= 0) {
            return res.status(400).json({
                success: false,
                message: 'Pelanggan dan nominal deposit wajib valid.'
            });
        }

        const [existingRows] = await db.query('SELECT * FROM `deposit` WHERE id = ? LIMIT 1', [targetId]);
        if (!existingRows.length) {
            return res.status(404).json({ success: false, message: 'Data transaksi deposit tidak ditemukan.' });
        }
        const prev = existingRows[0];

        const safeRef = String(no_referensi || prev.no_referensi).trim().slice(0, 50);
        const safeCode = kode_pelanggan !== undefined ? String(kode_pelanggan).trim().slice(0, 30) : prev.kode_pelanggan;
        const safeName = nama_pelanggan !== undefined ? String(nama_pelanggan).trim().slice(0, 120) : prev.nama_pelanggan;
        const safeTipe = ['TOPUP', 'POTONG_CASHBON', 'PENARIKAN'].includes(tipe) ? tipe : prev.tipe;
        const safeMetode = metode ? String(metode).trim().slice(0, 50) : prev.metode;
        const safeTanggal = tanggal ? toSqlDatetime(tanggal) : toSqlDatetime(prev.tanggal);
        const safeKet = keterangan !== undefined ? String(keterangan).trim() : prev.keterangan;

        await db.query(
            `UPDATE \`deposit\`
             SET no_referensi = ?, customer_id = ?, kode_pelanggan = ?, nama_pelanggan = ?,
                 tipe = ?, nominal = ?, metode = ?, tanggal = ?, keterangan = ?
             WHERE id = ?`,
            [safeRef, Number(customer_id), safeCode, safeName, safeTipe, cleanNominal, safeMetode, safeTanggal, safeKet, targetId]
        );

        const [updatedRows] = await db.query('SELECT * FROM `deposit` WHERE id = ? LIMIT 1', [targetId]);
        const updated = updatedRows[0] || {};

        return res.json({
            success: true,
            message: 'Data deposit pelanggan berhasil diperbarui.',
            data: {
                ...updated,
                nominal: Math.round(Number(updated.nominal || cleanNominal))
            }
        });
    } catch (error) {
        console.error('Error updateDeposit:', error);
        return res.status(500).json({ success: false, message: 'Gagal memperbarui data deposit pelanggan.' });
    }
};

exports.deleteDeposit = async (req, res) => {
    try {
        await ensureDepositTable();
        const targetId = Number.parseInt(req.params.id, 10);
        if (!Number.isInteger(targetId) || targetId <= 0) {
            return res.status(400).json({ success: false, message: 'ID transaksi deposit tidak valid.' });
        }

        await db.query('DELETE FROM `deposit` WHERE id = ?', [targetId]);

        return res.json({
            success: true,
            message: 'Data transaksi deposit berhasil dihapus.'
        });
    } catch (error) {
        console.error('Error deleteDeposit:', error);
        return res.status(500).json({ success: false, message: 'Gagal menghapus data deposit pelanggan.' });
    }
};
