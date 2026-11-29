// File: pos-backend/routes/licenseRoutes.js
const express = require('express');
const router = express.Router();
const licenseController = require('../controllers/licenseController');

router.get('/status', licenseController.getLicenseStatus);
router.post('/activate', licenseController.activateLicense);
router.post('/sync', licenseController.syncOnlineLicense);

module.exports = router;
