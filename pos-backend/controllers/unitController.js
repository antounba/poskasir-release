// File: controllers/unitController.js
const db = require('../config/db');

exports.getAll = async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM units ORDER BY nama_satuan ASC');
        res.json({ success: true, data: rows });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.create = async (req, res) => {
    try {
        const { nama_satuan } = req.body;
        await db.query('INSERT INTO units (nama_satuan) VALUES (?)', [nama_satuan]);
        res.json({ success: true, message: 'Satuan berhasil ditambahkan!' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.update = async (req, res) => {
    try {
        const { nama_satuan } = req.body;
        await db.query('UPDATE units SET nama_satuan = ? WHERE id = ?', [nama_satuan, req.params.id]);
        res.json({ success: true, message: 'Satuan berhasil diperbarui!' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};

exports.delete = async (req, res) => {
    try {
        await db.query('DELETE FROM units WHERE id = ?', [req.params.id]);
        res.json({ success: true, message: 'Satuan berhasil dihapus!' });
    } catch (err) { res.status(500).json({ success: false, message: err.message }); }
};