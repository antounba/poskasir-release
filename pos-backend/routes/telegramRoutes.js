// File: pos-backend/routes/telegramRoutes.js
const express = require('express');
const router = express.Router();
const telegramController = require('../controllers/telegramController');
const { verifyAuthenticatedUser, verifyAdminUser } = require('../middleware/authMiddleware');

router.get('/settings', verifyAuthenticatedUser, verifyAdminUser, telegramController.getSettings);
router.put('/settings', verifyAuthenticatedUser, verifyAdminUser, telegramController.saveSettings);
router.post('/register-webhook', verifyAuthenticatedUser, verifyAdminUser, telegramController.registerWebhook);
router.post('/test', verifyAuthenticatedUser, verifyAdminUser, telegramController.sendTestMessage);

module.exports = router;
