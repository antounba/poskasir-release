// File: routes/systemRoutes.js
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const net = require('net');
const systemController = require('../controllers/systemController');
const updateController = require('../controllers/updateController');
const googleDriveController = require('../controllers/googleDriveController');
const menuAccessController = require('../controllers/menuAccessController');
const { verifyAuthenticatedUser, verifyAdminUser } = require('../middleware/authMiddleware');

const uploadDirectory = path.join(__dirname, '../backups/temp/');
fs.mkdirSync(uploadDirectory, { recursive: true });
const upload = multer({
    dest: uploadDirectory,
    limits: { fileSize: 100 * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        if (path.extname(file.originalname).toLowerCase() !== '.json') {
            return callback(new Error('File restore harus berformat .json.'));
        }
        callback(null, true);
    }
});

router.get('/system/auth-check', (req, res) => res.json({ success: true, status: 'authorized' }));
router.get('/system/check-port', async (req, res) => {
    const targetPort = parseInt(req.query?.port, 10);
    if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
        return res.status(400).json({ success: false, message: 'Nomor port tidak valid (1-65535).' });
    }
    const currentPort = Number(process.env.PORT) || 5000;
    if (targetPort === currentPort) {
        return res.json({
            success: true,
            port: targetPort,
            available: false,
            usedBySelf: true,
            message: `Port ${targetPort} sedang dipakai oleh server POSKasir ini.`
        });
    }
    const checkResult = await new Promise((resolve) => {
        const tester = net.createServer()
            .once('error', (err) => resolve({ available: false, code: err.code }))
            .once('listening', () => tester.close(() => resolve({ available: true })))
            .listen(targetPort, '127.0.0.1');
    });
    return res.json({
        success: true,
        port: targetPort,
        available: checkResult.available,
        usedBySelf: false,
        message: checkResult.available
            ? `Port ${targetPort} kosong dan siap dipakai.`
            : `Port ${targetPort} sudah dipakai aplikasi lain (${checkResult.code || 'EADDRINUSE'}).`
    });
});
router.get('/system/version', updateController.getVersionInfo);
router.put('/system/update-config', verifyAuthenticatedUser, verifyAdminUser, updateController.saveUpdateConfig);
router.post('/system/apply-update', verifyAuthenticatedUser, verifyAdminUser, updateController.applyUpdate);
router.post('/system/run-migrations', verifyAuthenticatedUser, verifyAdminUser, updateController.runDatabaseMigrations);
router.get('/system/menu-access', verifyAuthenticatedUser, menuAccessController.getMenuAccess);
router.post('/system/menu-access', verifyAuthenticatedUser, verifyAdminUser, menuAccessController.saveMenuAccess);
router.get('/system/tables', systemController.getTables);

// Backup & Server Files (.json)
router.get('/system/backup', systemController.createBackup);
router.get('/system/backups/list', systemController.getBackupList);
router.get('/system/backups/download/:filename', systemController.downloadBackupFile);
router.post('/system/backups/restore/:filename', systemController.restoreBackup);
router.post('/system/backups/upload-restore', (req, res, next) => {
    upload.single('sqlFile')(req, res, (err) => {
        if (err) {
            return res.status(400).json({ success: false, message: err.message });
        }
        next();
    });
}, systemController.restoreUpload);

// Auto Backup Switch
router.get('/system/autobackup', systemController.getAutoBackupStatus);
router.post('/system/autobackup', systemController.toggleAutoBackup);
router.get('/system/google-drive/status', googleDriveController.getStatus);
router.put('/system/google-drive/oauth-config', verifyAuthenticatedUser, verifyAdminUser, googleDriveController.saveOAuthConfig);
router.post('/system/google-drive/connect', googleDriveController.connect);
router.post('/system/google-drive/config', googleDriveController.saveConfig);
router.post('/system/google-drive/backup', googleDriveController.backupNow);

router.post('/system/reset', systemController.resetDatabase);

module.exports = router;