// File: controllers/customerController.js
const db = require('../config/db');

const DEFAULT_CUSTOMER_CODE = 'cust-001';
const DEFAULT_CUSTOMER_NAME = 'Cash / Umum';

const isDefaultCustomerCode = (code) =>
    String(code || '').replace(/[\s-]/g, '').toUpperCase() === 'CUST001';

const normalizeCustomerLevel = (level) => level === 'level_2' || level === 'level_3'
    ? 'level_2'
    : 'level_1';

const ensureDefaultCustomer = async (queryable = db) => {
    const [rows] = await queryable.query(
        `SELECT id, kode_pelanggan, nama, level_harga
         FROM customers
         WHERE UPPER(REPLACE(REPLACE(kode_pelanggan, '-', ''), ' ', '')) = ?
         ORDER BY CASE WHEN kode_pelanggan = ? THEN 0 ELSE 1 END, id ASC
         LIMIT 1`,
        ['CUST001', DEFAULT_CUSTOMER_CODE]
    );

    if (rows.length) {
        const customerId = rows[0].id;
        if (rows[0].kode_pelanggan !== DEFAULT_CUSTOMER_CODE ||
            rows[0].nama !== DEFAULT_CUSTOMER_NAME ||
            rows[0].level_harga !== 'level_1') {
            await queryable.query(
                `UPDATE customers
                 SET kode_pelanggan = ?, nama = ?, level_harga = 'level_1'
                 WHERE id = ?`,
                [DEFAULT_CUSTOMER_CODE, DEFAULT_CUSTOMER_NAME, customerId]
            );
        }
        return customerId;
    }

    try {
        const [result] = await queryable.query(
            `INSERT INTO customers
             (kode_pelanggan, nama, telepon, alamat, level_harga, limit_cashbon)
             VALUES (?, ?, '', '', 'level_1', 0)`,
            [DEFAULT_CUSTOMER_CODE, DEFAULT_CUSTOMER_NAME]
        );
        return result.insertId;
    } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error;
        const [existingRows] = await queryable.query(
            'SELECT id FROM customers WHERE kode_pelanggan = ? LIMIT 1',
            [DEFAULT_CUSTOMER_CODE]
        );
        if (!existingRows.length) throw error;
        return existingRows[0].id;
    }
};

// Get All Customers
exports.getAll = async (req, res) => {
    try {
        await ensureDefaultCustomer();
        const [rows] = await db.query(`
            SELECT * FROM customers 
            ORDER BY CASE WHEN UPPER(REPLACE(REPLACE(kode_pelanggan, '-', ''), ' ', '')) = 'CUST001' THEN 0 ELSE 1 END, id ASC
        `);
        res.json({
            success: true,
            data: rows.map(row => ({
                ...row,
                level_harga: normalizeCustomerLevel(row.level_harga)
            }))
        });
    } catch (err) {
        console.error('Gagal memuat data pelanggan:', err);
        res.status(500).json({ success: false, message: err.message });
    }
};

// Create Customer
exports.create = async (req, res) => {
    try {
        const { kode_pelanggan, nama, telepon, alamat, level_harga, limit_cashbon } = req.body;
        const code = String(kode_pelanggan || '').trim();

        if (!nama) {
            return res.status(400).json({ success: false, message: 'Nama pelanggan wajib diisi!' });
        }

        if (isDefaultCustomerCode(code)) {
            return res.status(400).json({ success: false, message: `${DEFAULT_CUSTOMER_CODE} disediakan untuk pelanggan ${DEFAULT_CUSTOMER_NAME}.` });
        }
        if (level_harga && !['level_1', 'level_2', 'level_3'].includes(level_harga)) {
            return res.status(400).json({ success: false, message: 'Level pelanggan harus Level 1 atau Level 2.' });
        }

        const level = normalizeCustomerLevel(level_harga || 'level_1');

        const [result] = await db.query(
            'INSERT INTO customers (kode_pelanggan, nama, telepon, alamat, level_harga, limit_cashbon) VALUES (?, ?, ?, ?, ?, ?)',
            [code, nama, telepon || '', alamat || '', level, limit_cashbon || 0]
        );

        res.json({ success: true, message: 'Pelanggan berhasil ditambahkan!', id: result.insertId });
    } catch (err) {
        console.error('Gagal menambahkan pelanggan:', err);
        res.status(500).json({ success: false, message: err.message });
    }
};

// Update Customer
exports.update = async (req, res) => {
    try {
        const { id } = req.params;
        const { kode_pelanggan, nama, telepon, alamat, level_harga, limit_cashbon } = req.body;
        const [existingRows] = await db.query(
            'SELECT kode_pelanggan FROM customers WHERE id = ?',
            [id]
        );
        if (!existingRows.length) {
            return res.status(404).json({ success: false, message: 'Pelanggan tidak ditemukan.' });
        }
        if (level_harga && !['level_1', 'level_2', 'level_3'].includes(level_harga)) {
            return res.status(400).json({ success: false, message: 'Level pelanggan harus Level 1 atau Level 2.' });
        }

        const isDefault = isDefaultCustomerCode(existingRows[0].kode_pelanggan);
        const code = isDefault ? DEFAULT_CUSTOMER_CODE : String(kode_pelanggan || '').trim();
        const customerName = isDefault ? DEFAULT_CUSTOMER_NAME : nama;
        const level = isDefault ? 'level_1' : normalizeCustomerLevel(level_harga || 'level_1');

        await db.query(
            'UPDATE customers SET kode_pelanggan = ?, nama = ?, telepon = ?, alamat = ?, level_harga = ?, limit_cashbon = ? WHERE id = ?',
            [code, customerName, telepon || '', alamat || '', level, limit_cashbon || 0, id]
        );

        res.json({ success: true, message: 'Data pelanggan berhasil diperbarui!' });
    } catch (err) {
        console.error('Gagal memperbarui pelanggan:', err);
        res.status(500).json({ success: false, message: err.message });
    }
};

// Delete Customer
exports.delete = async (req, res) => {
    try {
        const { id } = req.params;
        const [rows] = await db.query(
            'SELECT kode_pelanggan FROM customers WHERE id = ?',
            [id]
        );
        if (!rows.length) {
            return res.status(404).json({ success: false, message: 'Pelanggan tidak ditemukan.' });
        }
        if (isDefaultCustomerCode(rows[0].kode_pelanggan)) {
            return res.status(400).json({ success: false, message: `${DEFAULT_CUSTOMER_CODE} tidak dapat dihapus.` });
        }
        await db.query('DELETE FROM customers WHERE id = ?', [id]);
        res.json({ success: true, message: 'Pelanggan berhasil dihapus!' });
    } catch (err) {
        console.error('Gagal menghapus pelanggan:', err);
        res.status(500).json({ success: false, message: err.message });
    }
};

exports.ensureDefaultCustomer = ensureDefaultCustomer;
exports.isDefaultCustomerCode = isDefaultCustomerCode;