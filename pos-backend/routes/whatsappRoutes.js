// File: pos-backend/routes/whatsappRoutes.js
const express = require('express');
const router = express.Router();
const whatsappController = require('../controllers/whatsappController');
const { verifyAuthenticatedUser, verifyAdminUser } = require('../middleware/authMiddleware');

router.get('/settings', verifyAuthenticatedUser, verifyAdminUser, whatsappController.getSettings);
router.put('/settings', verifyAuthenticatedUser, verifyAdminUser, whatsappController.saveSettings);
router.post('/test', verifyAuthenticatedUser, verifyAdminUser, whatsappController.sendTestMessage);

module.exports = router;
