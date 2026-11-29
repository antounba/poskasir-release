// File: controllers/authController.js
const db = require('../config/db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const JWT_SECRET = () => process.env.JWT_SECRET || 'secret_key_pos';
const TOKEN_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '1d';
const BCRYPT_ROUNDS = 10;
const PIN_REGEX = /^\d{6}$/;

const isBcryptHash = value => /^\$2[aby]\$\d{2}\$/.test(String(value || ''));

// Pastikan kolom pin_code cukup panjang untuk menyimpan hash bcrypt (60 karakter).
// Disetujui user: ALTER users.pin_code VARCHAR(6) -> VARCHAR(255) NULL (tanpa menghapus data).
let pinColumnReady = null;
const ensurePinColumn = async () => {
    if (pinColumnReady) return pinColumnReady;
    pinColumnReady = (async () => {
        const [cols] = await db.query(
            `SELECT CHARACTER_MAXIMUM_LENGTH AS len
             FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'pin_code'`
        );
        const len = Number(cols?.[0]?.len || 0);
        if (len > 0 && len < 60) {
            await db.query('ALTER TABLE users MODIFY pin_code VARCHAR(255) COLLATE utf8mb4_general_ci NULL DEFAULT NULL');
            console.log('✅ Kolom users.pin_code diperbesar ke VARCHAR(255) untuk hash PIN.');
        }
        return true;
    })().catch(err => {
        pinColumnReady = null;
        throw err;
    });
    return pinColumnReady;
};

const hashPin = async pin => {
    await ensurePinColumn();
    return bcrypt.hash(pin, BCRYPT_ROUNDS);
};

// Verifikasi PIN: mendukung hash bcrypt dan PIN lama (plain text) yang otomatis di-upgrade ke hash.
const verifyPin = async (user, pin) => {
    const stored = user.pin_code ? String(user.pin_code).trim() : '';
    if (!stored) return false;
    if (isBcryptHash(stored)) {
        return bcrypt.compare(pin, stored);
    }
    if (stored === pin) {
        try {
            const hashed = await hashPin(pin);
            await db.query('UPDATE users SET pin_code = ? WHERE id = ?', [hashed, user.id]);
        } catch (err) {
            console.error('⚠️ Gagal auto-hash PIN lama:', err.message);
        }
        return true;
    }
    return false;
};

const verifyPassword = async (user, password) => {
    let isMatch = false;
    if (isBcryptHash(user.password)) {
        isMatch = await bcrypt.compare(password, user.password);
    }
    // Fallback password plain text lama -> auto-hash
    if (!isMatch && password === user.password) {
        isMatch = true;
        try {
            const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);
            await db.query('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, user.id]);
        } catch (hashErr) {
            console.error('⚠️ Gagal auto-hash password:', hashErr.message);
        }
    }
    return isMatch;
};

const buildSessionResponse = (user, hasPin) => {
    const token = jwt.sign(
        { id: user.id, username: user.username, role: user.role },
        JWT_SECRET(),
        { expiresIn: TOKEN_EXPIRES_IN }
    );
    const decoded = jwt.decode(token);
    return {
        id: user.id,
        name: user.name,
        username: user.username,
        role: user.role,
        has_pin: Boolean(hasPin),
        token,
        token_expires_at: decoded?.exp ? decoded.exp * 1000 : null
    };
};

exports.login = async (req, res) => {
    try {
        const username = req.body.username ? String(req.body.username).trim() : '';
        const password = req.body.password ? String(req.body.password).trim() : '';
        const pinInput = req.body.pin || req.body.newPinInput;
        const pin = pinInput ? String(pinInput).trim() : '';

        if (!username || !password) {
            return res.status(400).json({ success: false, message: 'Username dan password wajib diisi!' });
        }
        if (pin && !PIN_REGEX.test(pin)) {
            return res.status(400).json({ success: false, message: 'PIN harus 6 digit angka!' });
        }

        const [users] = await db.query('SELECT * FROM users WHERE username = ?', [username]);
        if (!users || users.length === 0) {
            return res.status(401).json({ success: false, message: 'Username atau password salah!' });
        }

        const user = users[0];
        if (!(await verifyPassword(user, password))) {
            return res.status(401).json({ success: false, message: 'Username atau password salah!' });
        }

        let hasPin = Boolean(user.pin_code);
        // Simpan / update PIN dalam bentuk hash bcrypt
        if (pin) {
            const hashedPin = await hashPin(pin);
            await db.query('UPDATE users SET pin_code = ? WHERE id = ?', [hashedPin, user.id]);
            hasPin = true;
        }

        return res.json({
            success: true,
            message: 'Login berhasil!',
            data: buildSessionResponse(user, hasPin)
        });
    } catch (err) {
        console.error('💥 Error Login:', err);
        return res.status(500).json({ success: false, message: 'Terjadi kesalahan pada server: ' + err.message });
    }
};

// Set / ganti PIN wajib verifikasi password akun
exports.setPin = async (req, res) => {
    try {
        const username = req.body.username ? String(req.body.username).trim() : '';
        const password = req.body.password ? String(req.body.password).trim() : '';
        const pin = req.body.pin ? String(req.body.pin).trim() : '';

        if (!username || !password) {
            return res.status(400).json({ success: false, message: 'Username dan password wajib diisi!' });
        }
        if (!PIN_REGEX.test(pin)) {
            return res.status(400).json({ success: false, message: 'PIN harus 6 digit angka!' });
        }

        const [users] = await db.query('SELECT * FROM users WHERE username = ?', [username]);
        if (!users || users.length === 0 || !(await verifyPassword(users[0], password))) {
            return res.status(401).json({ success: false, message: 'Username atau password salah!' });
        }

        const hashedPin = await hashPin(pin);
        await db.query('UPDATE users SET pin_code = ? WHERE id = ?', [hashedPin, users[0].id]);

        return res.json({ success: true, message: 'PIN berhasil diperbarui!' });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
    }
};

exports.loginPin = async (req, res) => {
    try {
        const username = req.body.username ? String(req.body.username).trim() : '';
        const pin = req.body.pin ? String(req.body.pin).trim() : '';

        if (!username || !pin) {
            return res.status(400).json({ success: false, message: 'Username dan PIN wajib diisi!' });
        }
        if (!PIN_REGEX.test(pin)) {
            return res.status(400).json({ success: false, message: 'PIN harus 6 digit angka!' });
        }

        const [users] = await db.query('SELECT * FROM users WHERE username = ?', [username]);
        if (!users || users.length === 0) {
            return res.status(401).json({ success: false, message: 'User atau PIN tidak valid!' });
        }

        const user = users[0];
        if (!user.pin_code) {
            return res.status(400).json({ success: false, code: 'PIN_NOT_SET', message: 'PIN belum didaftarkan untuk akun ini!' });
        }

        if (!(await verifyPin(user, pin))) {
            return res.status(401).json({ success: false, message: 'PIN yang Anda masukkan salah!' });
        }

        return res.json({
            success: true,
            message: 'Login PIN berhasil!',
            data: buildSessionResponse(user, true)
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
    }
};

// Cek status PIN di database untuk daftar akun Quick PIN (hanya boolean, tanpa membocorkan PIN)
exports.pinStatus = async (req, res) => {
    try {
        const rawList = Array.isArray(req.body.usernames) ? req.body.usernames : [];
        const usernames = [...new Set(rawList.map(u => String(u || '').trim()).filter(Boolean))].slice(0, 50);
        if (usernames.length === 0) {
            return res.json({ success: true, data: [] });
        }

        const placeholders = usernames.map(() => '?').join(', ');
        const [rows] = await db.query(
            `SELECT username, name, role, (pin_code IS NOT NULL AND pin_code <> '') AS has_pin
             FROM users WHERE username IN (${placeholders})`,
            usernames
        );

        return res.json({
            success: true,
            data: rows.map(row => ({
                username: row.username,
                name: row.name,
                role: row.role,
                has_pin: Boolean(Number(row.has_pin))
            }))
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
    }
};

exports.ensurePinColumn = ensurePinColumn;
