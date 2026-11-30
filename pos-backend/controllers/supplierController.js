// File: controllers/supplierController.js
const db = require('../config/db');

exports.getAll = async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM suppliers ORDER BY nama ASC');
        res.json({ success: true, data: rows });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.create = async (req, res) => {
    try {
        const { nama, telepon, alamat } = req.body;
        const [result] = await db.query(
            'INSERT INTO suppliers (nama, telepon, alamat) VALUES (?, ?, ?)',
            [String(nama || '').trim(), String(telepon || '').trim(), String(alamat || '').trim()]
        );
        res.json({ success: true, id: result.insertId, message: 'Supplier berhasil ditambahkan!' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

// TAMBAHKAN FUNGSI UPDATE DI SINI
exports.update = async (req, res) => {
    try {
        const { id } = req.params;
        const { nama, telepon, alamat } = req.body;
        await db.query('UPDATE suppliers SET nama = ?, telepon = ?, alamat = ? WHERE id = ?', [nama, telepon, alamat, id]);
        res.json({ success: true, message: 'Supplier berhasil diperbarui!' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.delete = async (req, res) => {
    try {
        await db.query('DELETE FROM suppliers WHERE id = ?', [req.params.id]);
        res.json({ success: true, message: 'Supplier berhasil dihapus!' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};