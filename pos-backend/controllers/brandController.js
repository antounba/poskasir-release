// File: controllers/brandController.js
const db = require('../config/db');

exports.getAll = async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM brands ORDER BY nama_merek ASC');
        res.json({ success: true, data: rows });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.create = async (req, res) => {
    try {
        const { nama_merek } = req.body;
        await db.query('INSERT INTO brands (nama_merek) VALUES (?)', [nama_merek]);
        res.json({ success: true, message: 'Merek berhasil ditambahkan!' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.update = async (req, res) => {
    try {
        const { nama_merek } = req.body;
        await db.query('UPDATE brands SET nama_merek = ? WHERE id = ?', [nama_merek, req.params.id]);
        res.json({ success: true, message: 'Merek berhasil diperbarui!' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.delete = async (req, res) => {
    try {
        await db.query('DELETE FROM brands WHERE id = ?', [req.params.id]);
        res.json({ success: true, message: 'Merek berhasil dihapus!' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};