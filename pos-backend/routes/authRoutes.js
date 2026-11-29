// File: routes/authRoutes.js
const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');

// Rute Login Standard
router.post('/login', authController.login);

// Rute Pengaturan PIN Database
router.post('/set-pin', authController.setPin);

// Rute Quick Login via PIN Database
router.post('/login-pin', authController.loginPin);

// Cek apakah akun Quick PIN sudah memiliki PIN di database
router.post('/pin-status', authController.pinStatus);

module.exports = router;