// File: middleware/authMiddleware.js

const jwt = require('jsonwebtoken');

const verifyApiKey = (req, res, next) => {
    const apiKey = req.headers['x-api-key'];
    // Dibaca di dalam fungsi agar dipastikan membaca file .env yang aktif
    const validKey = process.env.API_SECRET_KEY || 'Allahuakbar1';

    if (!apiKey || apiKey !== validKey) {
        return res.status(401).json({
            success: false,
            message: 'Akses Ditolak! API Key / Password Server Salah.'
        });
    }
    next();
};

const verifyAuthenticatedUser = (req, res, next) => {
    const authorization = req.headers.authorization || '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!token) {
        return res.status(401).json({ success: false, code: 'SESSION_REQUIRED', message: 'Sesi login diperlukan.' });
    }

    try {
        req.authenticatedUser = jwt.verify(token, process.env.JWT_SECRET || 'secret_key_pos');
        return next();
    } catch (error) {
        const code = error?.name === 'TokenExpiredError' ? 'SESSION_EXPIRED' : 'SESSION_INVALID';
        return res.status(401).json({ success: false, code, message: 'Sesi login tidak valid atau sudah berakhir.' });
    }
};

const verifyAdminUser = (req, res, next) => {
    const role = String(req.authenticatedUser?.role || '').toLowerCase();
    if (!['admin', 'superadmin', 'administrator', 'owner'].includes(role)) {
        return res.status(403).json({ success: false, message: 'Hanya admin yang dapat mengubah konfigurasi menu.' });
    }
    return next();
};

module.exports = { verifyApiKey, verifyAuthenticatedUser, verifyAdminUser };