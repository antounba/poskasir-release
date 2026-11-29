// File: controllers/userController.js
const db = require('../config/db');
const bcrypt = require('bcryptjs');

// 1. Ambil Daftar Pengguna
exports.getUsers = async (req, res) => {
    try {
        const [rows] = await db.query('SELECT id, username, name, role, created_at FROM users');
        res.json({ success: true, data: rows });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

// 2. Tambah Pengguna Baru
exports.createUser = async (req, res) => {
    try {
        const { username, name, password, role } = req.body;
        if (!username || !name || !password) {
            return res.status(400).json({ success: false, message: 'Username, Nama, dan Password wajib diisi!' });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        await db.query(
            'INSERT INTO users (username, name, password, role) VALUES (?, ?, ?, ?)',
            [username, name, hashedPassword, role || 'kasir']
        );

        res.json({ success: true, message: 'User berhasil ditambahkan!' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

// 3. Edit Data Pengguna
exports.updateUser = async (req, res) => {
    try {
        const { id } = req.params;
        const { username, name, role } = req.body;

        await db.query(
            'UPDATE users SET username = ?, name = ?, role = ? WHERE id = ?',
            [username, name, role, id]
        );

        res.json({ success: true, message: 'Data user berhasil diperbarui!' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

// 4. Reset Password oleh Admin
exports.resetUserPassword = async (req, res) => {
    try {
        const { id } = req.params;
        const { newPassword } = req.body;

        if (!newPassword) {
            return res.status(400).json({ success: false, message: 'Password baru tidak boleh kosong!' });
        }

        const hashedPassword = await bcrypt.hash(newPassword, 10);
        await db.query('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, id]);

        res.json({ success: true, message: 'Password user berhasil direset!' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

// 5. Ganti Password Profil Sendiri (Melalui Navbar)
exports.changeOwnPassword = async (req, res) => {
    try {
        const { userId, username, oldPassword, newPassword } = req.body;

        if (!oldPassword || !newPassword) {
            return res.status(400).json({ success: false, message: 'Password lama dan password baru wajib diisi!' });
        }

        // Cari user berdasarkan ID terlebih dahulu, jika gagal gunakan Username
        let rows = [];
        if (userId) {
            [rows] = await db.query('SELECT * FROM users WHERE id = ?', [userId]);
        }
        if (rows.length === 0 && username) {
            [rows] = await db.query('SELECT * FROM users WHERE username = ?', [username]);
        }

        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Akun pengguna tidak ditemukan!' });
        }

        const userAccount = rows[0];

        // Bandingkan password lama dengan hash database
        const isMatch = await bcrypt.compare(oldPassword, userAccount.password);
        if (!isMatch) {
            return res.status(400).json({ success: false, message: 'Password saat ini (lama) salah!' });
        }

        // Hash password baru dan update ke database
        const hashedPassword = await bcrypt.hash(newPassword, 10);
        await db.query('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, userAccount.id]);

        res.json({ success: true, message: 'Password Anda berhasil diperbarui!' });
    } catch (err) {
        console.error('Error Ganti Password:', err);
        res.status(500).json({ success: false, message: 'Gagal mengubah password: ' + err.message });
    }
};

// 6. Hapus Pengguna
exports.deleteUser = async (req, res) => {
    try {
        const { id } = req.params;
        await db.query('DELETE FROM users WHERE id = ?', [id]);
        res.json({ success: true, message: 'User berhasil dihapus!' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};