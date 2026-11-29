// File: pos-backend/config/db.js
const mysql = require('mysql2/promise');
require('dotenv').config(); // Pastikan file .env berada di root folder backend

const db = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || 'allah', // Sesuaikan dengan .env Anda
    database: process.env.DB_NAME || 'pos_kasir', // Ubah default fallback ke pos_kasir
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

// Cek koneksi
async function testConnection() {
    try {
        const conn = await db.getConnection();
        console.log('✅ Berhasil terhubung ke database MySQL:', process.env.DB_NAME || 'pos_kasir');
        conn.release();
    } catch (err) {
        console.error('❌ Gagal terhubung ke MySQL:', err.message);
        console.error('👉 Pastikan XAMPP/MySQL sudah RUNNING & database "pos_kasir" sudah ada!');
    }
}

testConnection();

module.exports = db;