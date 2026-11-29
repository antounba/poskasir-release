// File: controllers/categoryController.js
const db = require('../config/db');

exports.getAll = async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM categories ORDER BY nama_kategori ASC');
        res.json({ success: true, data: rows });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.create = async (req, res) => {
    try {
        const { nama_kategori, keterangan } = req.body;
        await db.query('INSERT INTO categories (nama_kategori, keterangan) VALUES (?, ?)', [nama_kategori, keterangan || '']);
        res.json({ success: true, message: 'Kategori berhasil ditambahkan!' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.update = async (req, res) => {
    try {
        const { nama_kategori, keterangan } = req.body;
        await db.query('UPDATE categories SET nama_kategori = ?, keterangan = ? WHERE id = ?', [nama_kategori, keterangan || '', req.params.id]);
        res.json({ success: true, message: 'Kategori berhasil diperbarui!' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.delete = async (req, res) => {
    try {
        await db.query('DELETE FROM categories WHERE id = ?', [req.params.id]);
        res.json({ success: true, message: 'Kategori berhasil dihapus!' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};