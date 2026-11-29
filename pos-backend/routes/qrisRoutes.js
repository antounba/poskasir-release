// File: pos-backend/routes/qrisRoutes.js
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const qrisController = require('../controllers/qrisController');
const { verifyAuthenticatedUser, verifyAdminUser } = require('../middleware/authMiddleware');

const qrisUploadDir = path.join(__dirname, '..', 'uploads', 'qris');
fs.mkdirSync(qrisUploadDir, { recursive: true });

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, qrisUploadDir),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname || '.png') || '.png';
        cb(null, `qris-${Date.now()}-${Math.random().toString(36).slice(2, 7)}${ext}`);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 }
});

router.get('/transactions', qrisController.getQrisTransactions);
router.get('/tarik', qrisController.getTarikHistory);
router.post('/tarik', qrisController.createTarikHistory);
router.patch('/tarik/:id/wa-sent', qrisController.markTarikWaSent);
router.delete('/tarik/:id', verifyAuthenticatedUser, verifyAdminUser, qrisController.deleteTarikHistory);

router.get('/', qrisController.getAllQris);
router.get('/notif-settings', qrisController.getNotifSettings);
router.put('/notif-settings', qrisController.saveNotifSettings);
router.post('/dana/sandbox-create-order', verifyAuthenticatedUser, qrisController.sandboxCreateDanaOrder);
router.post('/', upload.single('qris_image'), qrisController.createQris);
router.put('/:id', upload.single('qris_image'), qrisController.updateQris);
router.post('/:id/default', qrisController.setDefaultQris);
router.delete('/:id', qrisController.deleteQris);

module.exports = router;
